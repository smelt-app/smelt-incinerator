import { PublicKey, SystemProgram } from '@solana/web3.js'
import { packForWallet, prepare, signAndSend, type FeeConfig, type PreparedTx, type TxSigner } from './solana/pipeline'
import { GroupTooLargeError } from './solana/pack'
import { getConnection } from './solana/rpc'
import type { ActivityType, OpKind, PlannedOp, TokenAccountEntry } from './types'

export interface WalletPlan {
  wallet: string
  ops: PlannedOp[]
  txs: PreparedTx[]
  /** Ops that could not be built or simulated, with the reason. */
  skipped: { key: string; label: string; error: string }[]
  feeLamports: number
  rentLamports: number
  solBalance: number
  /** Lamports each op (or the payout transfer) moves to the payout wallet when its transaction confirms. */
  forwarded: Record<string, number>
}

/** Where a sweep sends everything, and the SOL step 1 already converted per wallet. */
export interface Payout {
  to: string
  bonus: Record<string, number>
}

/** Key of the transfer that moves a wallet's converted SOL to the payout wallet. */
export const payoutKey = (wallet: string) => `payout:${wallet}`
export const isPayoutKey = (key: string) => key.startsWith('payout:')

/** Rent-exempt minimum for a plain wallet: it must keep at least this or hold nothing. */
const WALLET_RENT_MIN = 890_880

/**
 * How much converted SOL a wallet can send on: never more than step 1 gave it, and
 * always leaving the rent-exempt minimum plus fees for this run's transactions.
 */
export function payoutAmount(bonus: number, balance: number, groups: number, maxPriorityLamports: number): number {
  const txs = Math.ceil(groups / 6) + 1
  const keep = WALLET_RENT_MIN + txs * (5_000 + maxPriorityLamports)
  return Math.max(0, Math.min(bonus, balance - keep))
}

export interface ExecutionPlan {
  wallets: WalletPlan[]
  feeLamports: number
  rentLamports: number
  opCount: number
}

/**
 * Builds and simulates everything for the selected ops. Nothing is signed.
 * Accounts that no longer exist on-chain are dropped (already closed).
 */
export async function planExecution(
  ops: PlannedOp[],
  accounts: Map<string, TokenAccountEntry>,
  fees: FeeConfig,
  onProgress?: (msg: string) => void,
  payout?: Payout,
): Promise<ExecutionPlan> {
  const byWallet = new Map<string, PlannedOp[]>()
  for (const op of ops) byWallet.set(op.wallet, [...(byWallet.get(op.wallet) ?? []), op])
  // A wallet whose only gain was step 1's conversion still sends it on.
  for (const [w, v] of Object.entries(payout?.bonus ?? {})) if (v > 0 && w !== payout?.to && !byWallet.has(w)) byWallet.set(w, [])
  const conn = getConnection()
  const plans: WalletPlan[] = []
  for (const [wallet, walletOps] of byWallet) {
    onProgress?.(walletOps.length ? `Preparing ${walletOps.length} operations for ${wallet.slice(0, 4)}…` : `Preparing the transfer from ${wallet.slice(0, 4)}…`)
    const payer = new PublicKey(wallet)
    const accountOps = walletOps.filter((o) => o.kind !== 'cnft-burn')
    const live = new Set<string>()
    for (let i = 0; i < accountOps.length; i += 100) {
      const slice = accountOps.slice(i, i + 100)
      const infos = await conn.getMultipleAccountsInfo(slice.map((o) => new PublicKey(o.key)))
      slice.forEach((o, j) => infos[j] && live.add(o.key))
    }
    const current = walletOps.filter((o) => o.kind === 'cnft-burn' || live.has(o.key))
    const gone = walletOps.filter((o) => !current.includes(o))
    // Metaplex/Umi code is large; load it only when something is actually being built.
    const { buildGroups } = await import('./solana/builders')
    const payoutTo = payout && payout.to !== wallet ? payout.to : undefined
    const { groups, failures, forwarded } = await buildGroups(current, accounts, { payoutTo })
    const solBalance = await conn.getBalance(payer)
    if (payoutTo) {
      const amount = payoutAmount(payout?.bonus[wallet] ?? 0, solBalance, groups.length, fees.maxPriorityLamports)
      if (amount > 0) {
        groups.push({ key: payoutKey(wallet), instructions: [SystemProgram.transfer({ fromPubkey: payer, toPubkey: new PublicKey(payoutTo), lamports: amount })] })
        forwarded[payoutKey(wallet)] = amount
      }
    }
    const skipped = [
      ...gone.map((o) => ({ key: o.key, label: o.label, error: 'Already closed on-chain.' })),
      ...failures.map((f) => ({ key: f.key, label: labelOf(walletOps, f.key), error: f.error })),
    ]
    // Drop each operation that can't fit in one transaction (e.g. cNFTs with long proofs), then pack the rest.
    let txs: PreparedTx[] = []
    let fitting = groups
    for (;;) {
      try {
        txs = await prepare(payer, packForWallet(payer, fitting), fees)
        break
      } catch (e) {
        if (!(e instanceof GroupTooLargeError)) throw e
        const key = e.key
        skipped.push({ key, label: labelOf(walletOps, key), error: 'Too large for one transaction.' })
        fitting = fitting.filter((g) => g.key !== key)
      }
    }
    const okTxs = txs.filter((t) => !t.simError)
    for (const t of txs.filter((t) => t.simError)) {
      for (const k of t.keys) skipped.push({ key: k, label: labelOf(walletOps, k), error: t.simError ?? 'Simulation failed' })
    }
    const included = new Set(okTxs.flatMap((t) => t.keys))
    const planned = walletOps.filter((o) => included.has(o.key))
    plans.push({
      wallet,
      ops: planned,
      txs: okTxs,
      skipped,
      feeLamports: okTxs.reduce((s, t) => s + t.feeLamports, 0),
      rentLamports: planned.reduce((s, o) => s + o.rentLamports, 0),
      solBalance,
      forwarded: Object.fromEntries(Object.entries(forwarded).filter(([k]) => included.has(k))),
    })
  }
  return {
    wallets: plans,
    feeLamports: plans.reduce((s, p) => s + p.feeLamports, 0),
    rentLamports: plans.reduce((s, p) => s + p.rentLamports, 0),
    opCount: plans.reduce((s, p) => s + p.ops.length, 0),
  }
}

function labelOf(ops: PlannedOp[], key: string): string {
  if (isPayoutKey(key)) return 'the transfer to your payout wallet'
  return ops.find((o) => o.key === key)?.label ?? key.slice(0, 6)
}

export type TxStatus =
  | { state: 'ready' }
  | { state: 'signing' }
  | { state: 'sending'; signature: string }
  | { state: 'confirmed'; signature: string; feeLamports: number; recoveredLamports: number }
  | { state: 'failed'; signature: string | null; error: string }

export function activityTypeFor(kinds: OpKind[]): ActivityType | 'revoke' {
  if (kinds.length && kinds.every((k) => k === 'revoke')) return 'revoke'
  if (kinds.includes('nft-burn') || kinds.includes('cnft-burn')) return 'nft-burn'
  if (kinds.includes('burn-close')) return 'token-burn'
  return 'account-close'
}

/**
 * Signs and sends one wallet's prepared transactions. Status callbacks fire
 * per transaction; "confirmed" fires only after on-chain confirmation.
 */
/**
 * Rent a transaction's ops can return. Closing a wSOL account also unwraps its
 * balance, but that SOL was already the user's: it is not "recovered" and must
 * never be counted or shielded as proceeds.
 */
export function txRent(plan: WalletPlan, index: number): number {
  const keys = new Set(plan.txs[index]?.keys ?? [])
  return plan.ops.filter((o) => keys.has(o.key)).reduce((n, o) => n + o.rentLamports, 0)
}

/** Lamports a transaction moves to the payout wallet (redirected rent plus the converted-SOL transfer). */
export function txForwarded(plan: WalletPlan, index: number): number {
  return (plan.txs[index]?.keys ?? []).reduce((n, k) => n + (plan.forwarded[k] ?? 0), 0)
}

/**
 * Rent a confirmed transaction recovered, from the payer's balance change. SOL it
 * forwarded to the payout wallet left the payer on purpose, so it is added back.
 * Without the chain's figures (`effect` null) the planned rent is used.
 */
export function recoveredLamports(rent: number, forwarded: number, effect: { netLamports: number; feeLamports: number } | null): number {
  if (!effect) return rent
  return Math.min(rent, Math.max(0, effect.netLamports + effect.feeLamports + forwarded))
}

export async function runWallet(plan: WalletPlan, signer: TxSigner, onTx: (index: number, s: TxStatus) => void, opts: { preflight?: boolean } = {}): Promise<void> {
  const payer = new PublicKey(plan.wallet)
  if (signer.address !== plan.wallet) throw new Error('The signer does not match this wallet.')
  await signAndSend(
    payer,
    plan.txs,
    signer,
    (e) => {
      if (e.type === 'signing') plan.txs.forEach((_, i) => onTx(i, { state: 'signing' }))
      else if (e.type === 'sending') onTx(e.index, { state: 'sending', signature: e.signature })
      else if (e.type === 'confirmed') {
        const recovered = recoveredLamports(txRent(plan, e.index), txForwarded(plan, e.index), e.estimated ? null : e)
        onTx(e.index, { state: 'confirmed', signature: e.signature, feeLamports: e.feeLamports, recoveredLamports: recovered })
      } else onTx(e.index, { state: 'failed', signature: e.signature, error: e.error })
    },
    opts,
  )
}
