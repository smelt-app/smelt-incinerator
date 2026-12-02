import { PublicKey, type VersionedTransaction } from '@solana/web3.js'
import { buildSwap, getQuote, JupiterError, type Quote } from './jupiter'
import { checkExternalTx, sendSigned, verifySigned, type TxSigner } from './solana/pipeline'
import { getConnection } from './solana/rpc'
import { getSettings } from '../store/settings'
import type { TokenAccountEntry } from './types'

export interface QuoteResult {
  key: string
  account: TokenAccountEntry
  quote: Quote | null
  error: string | null
  /** Expected output in target-token base units. */
  outAmount: bigint
  minOut: bigint
  priceImpactPct: number | null
  route: string
}

/** The DEXes a quote goes through, in order. */
function routeDexes(quote: Quote): string[] {
  return [...new Set(quote.routePlan.map((r) => r.swapInfo.label).filter((l): l is string => !!l))]
}

export function routeLabel(quote: Quote): string {
  return routeDexes(quote).join(' → ') || 'Jupiter'
}

/** Quotes every selected balance (paced for Jupiter's rate limit). Failures are per item. */
export async function quoteAll(
  items: TokenAccountEntry[],
  target: string,
  slippageBps: number,
  onProgress?: (done: number, total: number) => void,
): Promise<QuoteResult[]> {
  const out: QuoteResult[] = []
  let done = 0
  for (const a of items) {
    try {
      if (a.mint === target) throw new JupiterError('bad-request', 'Already the target token.')
      const quote = await getQuote({ inputMint: a.mint, outputMint: target, amount: a.amountRaw, slippageBps })
      out.push({
        key: a.address,
        account: a,
        quote,
        error: null,
        outAmount: BigInt(quote.outAmount),
        minOut: BigInt(quote.otherAmountThreshold),
        priceImpactPct: Number.isFinite(Number(quote.priceImpactPct)) ? Number(quote.priceImpactPct) * 100 : null,
        route: routeLabel(quote),
      })
    } catch (e) {
      out.push({ key: a.address, account: a, quote: null, error: e instanceof Error ? e.message : String(e), outAmount: 0n, minOut: 0n, priceImpactPct: null, route: '' })
    }
    onProgress?.(++done, items.length)
  }
  return out
}

export interface PreparedSwap {
  key: string
  tx: VersionedTransaction
  lastValidBlockHeight: number
  solChange: number | null
  error: string | null
  /** The quote it was built from, so it can be rebuilt if it sits unsigned until its blockhash expires. */
  quote?: Quote
  /** Set when the first route failed and another one was found. */
  route?: string
  /** DEXes that failed this swap's simulation; a rebuild keeps avoiding them. */
  avoid?: string[]
}

/** Other routes tried after a route fails simulation, each avoiding every DEX that failed so far. */
const REROUTES = 2

/** Builds and simulates each swap for one wallet. Nothing is signed here. */
export async function prepareSwaps(wallet: string, quotes: QuoteResult[], maxPriorityLamports: number): Promise<PreparedSwap[]> {
  const payer = new PublicKey(wallet)
  const out: PreparedSwap[] = []
  for (const q of quotes) {
    if (!q.quote) continue
    try {
      out.push(await buildWithReroutes(q.key, q.quote, wallet, payer, maxPriorityLamports))
    } catch (e) {
      out.push({ key: q.key, tx: null as unknown as VersionedTransaction, lastValidBlockHeight: 0, solChange: null, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return out
}

/**
 * Builds and simulates a swap. A multi-hop route can fail in one of its DEXes
 * (stale pool, program error), so on a failed simulation it asks Jupiter for
 * another route that avoids those DEXes and sticks to common intermediate tokens.
 * Gives up after REROUTES tries and reports the first failure.
 */
async function buildWithReroutes(key: string, first: Quote, wallet: string, payer: PublicKey, maxPriorityLamports: number, avoid: string[] = []): Promise<PreparedSwap> {
  let quote = first
  const avoided = new Set(avoid)
  let firstError: string | null = null
  for (let attempt = 0; ; attempt++) {
    const built = await buildSwap(quote, wallet, maxPriorityLamports)
    const check = await checkExternalTx(built.tx, payer)
    const prepared: PreparedSwap = {
      key,
      tx: built.tx,
      lastValidBlockHeight: built.lastValidBlockHeight,
      solChange: check.solChange,
      error: check.ok ? null : (firstError ?? check.error),
      quote,
      route: quote === first ? undefined : routeLabel(quote),
      avoid: [...avoided],
    }
    if (check.ok || attempt >= REROUTES) return prepared
    firstError ??= check.error
    for (const dex of routeDexes(quote)) avoided.add(dex)
    try {
      quote = await getQuote({ inputMint: first.inputMint, outputMint: first.outputMint, amount: BigInt(first.inAmount), slippageBps: first.slippageBps, excludeDexes: [...avoided], safeRoute: true })
    } catch {
      return prepared // no other route: keep the original failure
    }
  }
}

export type SwapEvent =
  | { key: string; state: 'sending'; signature: string | null }
  | { key: string; state: 'confirmed'; signature: string; feeLamports: number; netLamports: number }
  | { key: string; state: 'failed'; signature: string | null; error: string }

// About 25 s of blocks: less than this left and a swap may expire while the wallet prompt is open.
const EXPIRY_MARGIN_BLOCKS = 60

/**
 * Swaps are built one at a time while quotes are paced, so the first ones can sit
 * unsigned long enough for their blockhash to expire. Re-quotes and rebuilds any
 * close to expiry; one that can't be rebuilt comes back with an error.
 */
export async function refreshExpiring(wallet: string, swaps: PreparedSwap[]): Promise<PreparedSwap[]> {
  const height = await getConnection().getBlockHeight('confirmed')
  const payer = new PublicKey(wallet)
  return Promise.all(
    swaps.map(async (s) => {
      if (s.error || !s.quote || s.lastValidBlockHeight - height > EXPIRY_MARGIN_BLOCKS) return s
      try {
        const q = s.quote
        const fresh = await getQuote({ inputMint: q.inputMint, outputMint: q.outputMint, amount: BigInt(q.inAmount), slippageBps: q.slippageBps, excludeDexes: s.avoid, safeRoute: !!s.avoid?.length })
        return await buildWithReroutes(s.key, fresh, wallet, payer, getSettings().maxPriorityLamports, s.avoid)
      } catch (e) {
        return { ...s, error: `Expired while waiting and couldn't be rebuilt: ${e instanceof Error ? e.message : String(e)}` }
      }
    }),
  )
}

/** One wallet prompt for all of a wallet's swaps, then send + confirm each. */
export async function executeSwaps(wallet: string, swaps: PreparedSwap[], signer: TxSigner, onEvent: (e: SwapEvent) => void): Promise<void> {
  const payer = new PublicKey(wallet)
  const refreshed = await refreshExpiring(wallet, swaps.filter((s) => !s.error))
  for (const s of refreshed) if (s.error) onEvent({ key: s.key, state: 'failed', signature: null, error: s.error })
  const ready = refreshed.filter((s) => !s.error)
  if (!ready.length) return
  const originals = ready.map((s) => s.tx)
  // Keep untouched copies to verify the wallet didn't alter anything.
  const copies = originals.map((t) => t.message.serialize())
  const signed = await signer.signAll(originals)
  signed.forEach((tx, i) => {
    const before = copies[i]
    const after = tx.message.serialize()
    if (before.length !== after.length || before.some((v, j) => v !== after[j])) throw new Error('The wallet changed a swap before signing. Nothing was sent.')
    verifySigned(tx, tx, payer)
  })
  await Promise.all(
    signed.map(async (tx, i) => {
      const key = ready[i].key
      onEvent({ key, state: 'sending', signature: null })
      const res = await sendSigned(tx, ready[i].lastValidBlockHeight, payer)
      // If the chain's figures can't be read back, use the simulated SOL change rather than 0.
      if (res.ok) onEvent({ key, state: 'confirmed', signature: res.signature, feeLamports: res.feeLamports, netLamports: res.estimated ? (ready[i].solChange ?? 0) : res.netLamports })
      else onEvent({ key, state: 'failed', signature: res.signature, error: res.error })
    }),
  )
}
