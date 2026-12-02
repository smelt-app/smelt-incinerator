import {
  ComputeBudgetProgram,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
  type TransactionInstruction,
} from '@solana/web3.js'
import { packGroups, type Packed } from './pack'
import { describeError, getConnection, sleep } from './rpc'
import type { PriorityLevel } from '../../store/settings'
import { EXPLORER_NAME } from '../../config/env'

export const TX_SIZE_LIMIT = 1232
const DUMMY_BLOCKHASH = '11111111111111111111111111111111'
const MAX_CU = 1_400_000
const POLL_MS = 1500
const REBROADCAST_MS = 2500

export interface FeeConfig {
  priority: PriorityLevel
  customMicroLamports: number
  maxPriorityLamports: number
}

export interface TxSigner {
  address: string
  /** Signs every transaction or throws. Must not send. */
  signAll: (txs: VersionedTransaction[]) => Promise<VersionedTransaction[]>
}

function budgetIxs(units: number, microLamports: number): TransactionInstruction[] {
  const ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units })]
  if (microLamports > 0) ixs.push(ComputeBudgetProgram.setComputeUnitPrice({ microLamports }))
  return ixs
}

function compile(payer: PublicKey, ixs: TransactionInstruction[], blockhash: string): VersionedTransaction {
  const message = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message()
  return new VersionedTransaction(message)
}

/** True if the instructions (plus compute-budget instructions) fit in one transaction. */
export function fitsInTx(payer: PublicKey, ixs: TransactionInstruction[]): boolean {
  try {
    const tx = compile(payer, [...budgetIxs(MAX_CU, 1), ...ixs], DUMMY_BLOCKHASH)
    return tx.serialize().length <= TX_SIZE_LIMIT
  } catch {
    return false // compile throws when too many accounts or bytes
  }
}

export function packForWallet(
  payer: PublicKey,
  groups: { key: string; instructions: TransactionInstruction[] }[],
  maxGroups = 12,
): Packed<TransactionInstruction>[] {
  return packGroups(groups, { fits: (ixs) => fitsInTx(payer, ixs), maxGroups })
}

/** Priority fee in micro-lamports per CU, from recent fees on the touched accounts. */
export async function priorityMicroLamports(cfg: FeeConfig, accounts: PublicKey[]): Promise<number> {
  if (cfg.priority === 'none') return 0
  if (cfg.priority === 'custom') return Math.max(0, Math.floor(cfg.customMicroLamports))
  try {
    const fees = await getConnection().getRecentPrioritizationFees({ lockedWritableAccounts: accounts.slice(0, 128) })
    const values = fees.map((f) => f.prioritizationFee).sort((a, b) => a - b)
    if (!values.length) return 1000
    const pct = cfg.priority === 'low' ? 0.5 : cfg.priority === 'medium' ? 0.75 : 0.9
    return Math.max(1000, values[Math.min(values.length - 1, Math.floor(values.length * pct))])
  } catch {
    return 5000
  }
}

export interface PreparedTx {
  keys: string[]
  instructions: TransactionInstruction[]
  units: number
  microLamports: number
  /** Base + priority fee in lamports. */
  feeLamports: number
  simError: string | null
  logs: string[]
}

/** Simulates each packed transaction to size compute and catch failures before signing. */
export async function prepare(payer: PublicKey, packed: Packed<TransactionInstruction>[], cfg: FeeConfig): Promise<PreparedTx[]> {
  const conn = getConnection()
  const out: PreparedTx[] = []
  for (const p of packed) {
    const writable = [...new Set(p.instructions.flatMap((ix) => ix.keys.filter((k) => k.isWritable).map((k) => k.pubkey.toBase58())))]
    const micro = await priorityMicroLamports(cfg, writable.map((w) => new PublicKey(w)))
    const simTx = compile(payer, [...budgetIxs(MAX_CU, micro), ...p.instructions], DUMMY_BLOCKHASH)
    let units = 200_000
    let simError: string | null = null
    let logs: string[] = []
    try {
      const sim = await conn.simulateTransaction(simTx, { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' })
      logs = sim.value.logs ?? []
      if (sim.value.err) simError = explainSimError(sim.value.err, logs)
      if (sim.value.unitsConsumed) units = Math.min(MAX_CU, Math.ceil(sim.value.unitsConsumed * 1.15) + 1_000)
    } catch (e) {
      simError = `Simulation unavailable: ${e instanceof Error ? e.message : String(e)}`
    }
    let priorityLamports = Math.ceil((units * micro) / 1_000_000)
    let finalMicro = micro
    if (priorityLamports > cfg.maxPriorityLamports) {
      finalMicro = Math.floor((cfg.maxPriorityLamports * 1_000_000) / units)
      priorityLamports = Math.ceil((units * finalMicro) / 1_000_000)
    }
    const sigs = 1
    out.push({
      keys: p.keys,
      instructions: p.instructions,
      units,
      microLamports: finalMicro,
      feeLamports: 5000 * sigs + priorityLamports,
      simError,
      logs,
    })
  }
  return out
}

function explainSimError(err: unknown, logs: string[]): string {
  const joined = logs.join('\n')
  if (/insufficient lamports|insufficient funds/i.test(joined) || JSON.stringify(err).includes('InsufficientFundsForFee')) {
    return 'Not enough SOL in this wallet to pay the network fee.'
  }
  if (/Non-native account can only be closed if its balance is zero/i.test(joined)) return 'The account still holds tokens, so it cannot be closed yet.'
  if (/Account is frozen/i.test(joined)) return 'The account is frozen by the token issuer.'
  if (/owner does not match|OwnerMismatch/i.test(joined)) return 'This wallet is not the owner of the account.'
  if (JSON.stringify(err).includes('AccountNotFound')) return 'This wallet has no SOL on this network to pay fees.'
  const custom = /custom program error: (0x[0-9a-f]+)/i.exec(joined)
  return custom ? `The program rejected the transaction (error ${custom[1]}).` : `Simulation failed: ${JSON.stringify(err)}`
}

export type SendEvent =
  | { type: 'signing' }
  | { type: 'sending'; index: number; signature: string }
  /** `estimated`: confirmed, but the chain's figures couldn't be read back, so these are the simulated ones. */
  | { type: 'confirmed'; index: number; signature: string; feeLamports: number; netLamports: number; estimated: boolean }
  | { type: 'failed'; index: number; signature: string | null; error: string }

/**
 * Signs all prepared transactions in one wallet prompt, then sends and
 * confirms each. Success is reported only after on-chain confirmation, with
 * the real fee and the wallet's real balance change read back from the chain.
 */
export async function signAndSend(
  payer: PublicKey,
  prepared: PreparedTx[],
  signer: TxSigner,
  onEvent: (e: SendEvent) => void,
  opts: { preflight?: boolean } = {},
): Promise<void> {
  const conn = getConnection()
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed')
  const txs = prepared.map((p) => compile(payer, [...budgetIxs(p.units, p.microLamports), ...p.instructions], blockhash))
  onEvent({ type: 'signing' })
  const signed = await signer.signAll(txs)
  if (signed.length !== txs.length) throw new Error('The wallet returned the wrong number of signed transactions.')
  for (let i = 0; i < signed.length; i++) {
    verifySigned(signed[i], txs[i], payer)
  }

  await Promise.all(
    signed.map(async (tx, index) => {
      const raw = tx.serialize()
      let signature: string | null = null
      try {
        // Retries simulate first (preflight), so a transaction whose accounts already changed is
        // rejected before it lands, without a fee.
        signature = await conn.sendRawTransaction(raw, { skipPreflight: !opts.preflight, maxRetries: 0, preflightCommitment: 'confirmed' })
        onEvent({ type: 'sending', index, signature })
        const ok = await confirmWithRebroadcast(raw, signature, lastValidBlockHeight)
        if (!ok.confirmed) {
          onEvent({ type: 'failed', index, signature, error: ok.error })
          return
        }
        const effect = await readEffect(signature, payer)
        onEvent({ type: 'confirmed', index, signature, ...(effect ?? { feeLamports: prepared[index].feeLamports, netLamports: -prepared[index].feeLamports }), estimated: !effect })
      } catch (e) {
        onEvent({ type: 'failed', index, signature, error: e instanceof Error ? e.message : String(e) })
      }
    }),
  )
}

/** Guards against a wallet altering the transaction it was asked to sign. */
export function verifySigned(signed: VersionedTransaction, original: VersionedTransaction, payer: PublicKey) {
  const a = signed.message.serialize()
  const b = original.message.serialize()
  if (a.length !== b.length || a.some((v, i) => v !== b[i])) {
    throw new Error('The wallet changed the transaction before signing. Nothing was sent.')
  }
  const payerIndex = signed.message.staticAccountKeys.findIndex((k) => k.equals(payer))
  const sig = signed.signatures[payerIndex]
  if (!sig || sig.every((v) => v === 0)) throw new Error('The wallet did not sign the transaction.')
}

export async function confirmWithRebroadcast(
  raw: Uint8Array,
  signature: string,
  lastValidBlockHeight: number,
): Promise<{ confirmed: true } | { confirmed: false; error: string }> {
  // Polls over plain HTTP (no WebSocket subscription), so it works through the
  // app's /api/rpc proxy and any RPC.
  const conn = getConnection()
  let lastSend = Date.now()
  let transientErrors = 0
  for (;;) {
    await sleep(POLL_MS)
    try {
      const status = (await conn.getSignatureStatuses([signature])).value[0]
      if (status?.err) return { confirmed: false, error: `Failed on-chain: ${JSON.stringify(status.err)}` }
      if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') return { confirmed: true }
      const height = await conn.getBlockHeight('confirmed')
      if (height > lastValidBlockHeight) {
        // Expired. Check history once in case it landed between polls.
        const final = (await conn.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0]
        if (final?.err) return { confirmed: false, error: `Failed on-chain: ${JSON.stringify(final.err)}` }
        if (final && (final.confirmationStatus === 'confirmed' || final.confirmationStatus === 'finalized')) return { confirmed: true }
        return { confirmed: false, error: 'Expired before confirming. It never landed, so nothing changed and no fee was charged; it is safe to retry.' }
      }
      transientErrors = 0
    } catch (e) {
      // A flaky RPC must not be reported as a failed transaction: keep polling for a while.
      if (++transientErrors >= 8) return { confirmed: false, error: `Could not confirm: ${describeError(e)} Check the signature on ${EXPLORER_NAME} before retrying.` }
    }
    if (Date.now() - lastSend >= REBROADCAST_MS) {
      lastSend = Date.now()
      conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => undefined)
    }
  }
}

export interface ExternalTxCheck {
  ok: boolean
  error: string | null
  /** Simulated change in the payer's SOL balance (lamports), when the RPC reports it. */
  solChange: number | null
  units: number | null
}

/**
 * Validates a transaction built elsewhere (e.g. by Jupiter) before it is
 * signed: the payer must be this wallet, it must fit, and it must simulate.
 */
export async function checkExternalTx(tx: VersionedTransaction, payer: PublicKey): Promise<ExternalTxCheck> {
  const feePayer = tx.message.staticAccountKeys[0]
  if (!feePayer?.equals(payer)) return { ok: false, error: 'The transaction is not paid by this wallet.', solChange: null, units: null }
  if (tx.serialize().length > TX_SIZE_LIMIT) return { ok: false, error: 'The transaction is too large.', solChange: null, units: null }
  const conn = getConnection()
  const before = await conn.getBalance(payer)
  const sim = await conn.simulateTransaction(tx, {
    sigVerify: false,
    replaceRecentBlockhash: true,
    commitment: 'confirmed',
    accounts: { encoding: 'base64', addresses: [payer.toBase58()] },
  })
  if (sim.value.err) return { ok: false, error: explainSimError(sim.value.err, sim.value.logs ?? []), solChange: null, units: sim.value.unitsConsumed ?? null }
  const after = sim.value.accounts?.[0]?.lamports
  return { ok: true, error: null, solChange: after != null ? after - before : null, units: sim.value.unitsConsumed ?? null }
}

/** Sends an already-signed transaction and waits for real confirmation. */
export async function sendSigned(
  tx: VersionedTransaction,
  lastValidBlockHeight: number,
  payer: PublicKey,
): Promise<{ ok: true; signature: string; feeLamports: number; netLamports: number; estimated: boolean } | { ok: false; signature: string | null; error: string }> {
  const conn = getConnection()
  const raw = tx.serialize()
  let signature: string | null = null
  try {
    signature = await conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 })
    const res = await confirmWithRebroadcast(raw, signature, lastValidBlockHeight)
    if (!res.confirmed) return { ok: false, signature, error: res.error }
    const effect = await readEffect(signature, payer)
    return { ok: true, signature, ...(effect ?? { feeLamports: 0, netLamports: 0 }), estimated: !effect }
  } catch (e) {
    return { ok: false, signature, error: e instanceof Error ? e.message : String(e) }
  }
}

/**
 * Reads the confirmed fee and the payer's net balance change. Never throws: the
 * transaction already confirmed, so a slow or failing RPC here returns null and
 * the caller falls back to its simulated estimate instead of reporting a failure.
 */
export async function readEffect(signature: string, payer: PublicKey): Promise<{ feeLamports: number; netLamports: number } | null> {
  const conn = getConnection()
  for (let attempt = 0; attempt < 5; attempt++) {
    const tx = await conn.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }).catch(() => null)
    if (tx?.meta) {
      const keys = tx.transaction.message.staticAccountKeys
      const i = keys.findIndex((k) => k.equals(payer))
      const net = i >= 0 ? tx.meta.postBalances[i] - tx.meta.preBalances[i] : 0
      return { feeLamports: tx.meta.fee, netLamports: net }
    }
    await sleep(1200)
  }
  // Confirmed, but the RPC has not indexed details yet (or is failing).
  return null
}
