import { PublicKey, type ParsedTransactionWithMeta } from '@solana/web3.js'
import { chunk, getConnection } from '../solana/rpc'
import type { WalletScan } from '../types'

export interface Counterparty {
  address: string
  count: number
  /** True if this is another wallet in your own list. */
  yours: boolean
}

export interface Exposure {
  wallet: string
  txCount: number
  txCountCapped: boolean
  firstSeen: number | null
  lastSeen: number | null
  sampled: number
  counterparties: Counterparty[]
  linkedWallets: string[]
  visibleTokens: number
  visibleNfts: number
  visibleValueUsd: number
}

export interface ScoreFactor {
  label: string
  detail: string
  cost: number
}

const SAMPLE = 40

function counterpartiesOf(tx: ParsedTransactionWithMeta, wallet: string): string[] {
  const out = new Set<string>()
  for (const ix of tx.transaction.message.instructions) {
    if (!('parsed' in ix) || typeof ix.parsed !== 'object' || !ix.parsed) continue
    const info = (ix.parsed as { info?: Record<string, unknown> }).info
    if (!info) continue
    const src = typeof info.source === 'string' ? info.source : null
    const dst = typeof info.destination === 'string' ? info.destination : null
    if (ix.program === 'system' && (ix.parsed as { type?: string }).type === 'transfer') {
      if (src === wallet && dst) out.add(dst)
      if (dst === wallet && src) out.add(src)
    }
  }
  // Token transfers reference token accounts; use the owners whose balances moved.
  const pre = tx.meta?.preTokenBalances ?? []
  const post = tx.meta?.postTokenBalances ?? []
  const touchesMe = [...pre, ...post].some((b) => b.owner === wallet)
  if (touchesMe) {
    for (const b of post) {
      if (!b.owner || b.owner === wallet) continue
      const before = pre.find((x) => x.accountIndex === b.accountIndex)
      if ((before?.uiTokenAmount.amount ?? '0') !== b.uiTokenAmount.amount) out.add(b.owner)
    }
  }
  return [...out]
}

/**
 * Public footprint of one wallet: history size and direct counterparties from
 * its most recent transactions. Only direct transfers count as evidence of a
 * link; no timing or amount heuristics are used.
 */
export async function analyzeExposure(scan: WalletScan, myWallets: string[], solPriceUsd: number | null): Promise<Exposure> {
  const conn = getConnection()
  const wallet = scan.wallet
  const sigs = await conn.getSignaturesForAddress(new PublicKey(wallet), { limit: 1000 })
  const recent = sigs.slice(0, SAMPLE).filter((s) => !s.err)
  const parsed: (ParsedTransactionWithMeta | null)[] = []
  for (const group of chunk(recent.map((s) => s.signature), 10)) {
    parsed.push(...(await conn.getParsedTransactions(group, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' })))
  }
  const counts = new Map<string, number>()
  for (const tx of parsed) if (tx) for (const c of counterpartiesOf(tx, wallet)) counts.set(c, (counts.get(c) ?? 0) + 1)
  const mine = new Set(myWallets.filter((w) => w !== wallet))
  const counterparties = [...counts.entries()].map(([address, count]) => ({ address, count, yours: mine.has(address) })).sort((a, b) => b.count - a.count)
  const holdings = scan.accounts.filter((a) => a.amountRaw > 0n)
  const tokensValue = holdings.reduce((s, a) => s + (a.valueUsd ?? 0), 0)
  return {
    wallet,
    txCount: sigs.length,
    txCountCapped: sigs.length >= 1000,
    firstSeen: sigs.at(-1)?.blockTime ? sigs.at(-1)!.blockTime! * 1000 : null,
    lastSeen: sigs[0]?.blockTime ? sigs[0].blockTime * 1000 : null,
    sampled: parsed.filter(Boolean).length,
    counterparties,
    linkedWallets: counterparties.filter((c) => c.yours).map((c) => c.address),
    visibleTokens: holdings.filter((a) => a.assetClass === 'fungible' || a.assetClass === 'native').length,
    visibleNfts: holdings.filter((a) => a.assetClass !== 'fungible' && a.assetClass !== 'native').length + scan.compressed.filter((c) => !c.burnt).length,
    visibleValueUsd: tokensValue + (solPriceUsd != null ? (scan.solLamports / 1e9) * solPriceUsd : 0),
  }
}

/** Transparent score: 100 minus listed costs. Every cost is shown to the user. */
export function exposureScore(e: Exposure): { score: number; factors: ScoreFactor[] } {
  const f: ScoreFactor[] = []
  if (e.linkedWallets.length)
    f.push({ label: 'Linked to your other wallets', detail: `${e.linkedWallets.length} of your wallets transacted directly with this one, so anyone can tell they share an owner.`, cost: Math.min(35, 20 + e.linkedWallets.length * 5) })
  if (e.visibleValueUsd >= 10_000) f.push({ label: 'High visible balance', detail: 'Holdings over $10k are visible to anyone with this address, which can make it a target.', cost: 15 })
  else if (e.visibleValueUsd >= 1_000) f.push({ label: 'Visible balance', detail: 'Holdings over $1k are visible to anyone with this address.', cost: 5 })
  if (e.txCountCapped || e.txCount > 500) f.push({ label: 'Long public history', detail: `${e.txCountCapped ? '1,000+' : e.txCount} transactions give a detailed picture of your habits and timing.`, cost: 15 })
  else if (e.txCount > 100) f.push({ label: 'Substantial history', detail: `${e.txCount} public transactions.`, cost: 8 })
  const top = e.counterparties[0]
  if (top && e.sampled >= 10 && top.count / e.sampled >= 0.3 && !top.yours)
    f.push({ label: 'One frequent counterparty', detail: `${Math.round((top.count / e.sampled) * 100)}% of recent transfers involve the same address, which reveals a relationship.`, cost: 10 })
  if (e.visibleNfts > 0) f.push({ label: 'NFTs on display', detail: `${e.visibleNfts} NFTs can tie this wallet to communities, events or a public profile.`, cost: Math.min(10, 3 + e.visibleNfts) })
  const cost = f.reduce((s, x) => s + x.cost, 0)
  return { score: Math.max(0, 100 - cost), factors: f }
}

export function recommendations(e: Exposure): string[] {
  const r: string[] = []
  if (e.linkedWallets.length) r.push('Avoid sending SOL or tokens directly between wallets you want to keep unlinked. Each direct transfer is a permanent public link.')
  if (e.visibleValueUsd >= 1_000) r.push('Keep long-term holdings in a wallet you never connect to dApps or share publicly.')
  if (e.visibleNfts > 0) r.push('Hold NFTs that identify you (domains, POAPs, community passes) in a separate wallet from your funds.')
  if (e.txCount > 100) r.push('Use a fresh wallet for new activity you want to keep separate from this history.')
  r.push('Burning tokens or closing accounts does not hide past activity: Solana history stays public forever.')
  return r
}
