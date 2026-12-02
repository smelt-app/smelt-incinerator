import { VersionedTransaction } from '@solana/web3.js'
import { env } from '../config/env'
import { chunk, getConnection, sleep } from './solana/rpc'
import { proxyHealth } from './proxyHealth'

/**
 * Jupiter client: prices (price/v3), token metadata (tokens/v2) and swaps
 * (swap/v1 quote + swap). Keyless access is rate-limited to roughly 0.5-1
 * request/second, so every call goes through one paced queue. To use a key,
 * point VITE_JUPITER_URL at the proxy, which adds `x-api-key` server-side.
 */

export class JupiterError extends Error {
  readonly kind: 'no-route' | 'rate-limit' | 'unavailable' | 'bad-request'
  constructor(kind: JupiterError['kind'], message: string) {
    super(message)
    this.name = 'JupiterError'
    this.kind = kind
  }
}

/** Keyless lite-api allows about one request per second; a keyed proxy allows far more. */
const KEYLESS_GAP_MS = 1100
const KEYED_GAP_MS = 150
let gapMs = KEYLESS_GAP_MS
if (env.jupiterUrl.startsWith('/')) void proxyHealth().then((h) => h?.jupiterKey && (gapMs = KEYED_GAP_MS))
let chain: Promise<unknown> = Promise.resolve()
let lastAt = 0

function paced<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    const wait = lastAt + gapMs - Date.now()
    if (wait > 0) await sleep(wait)
    lastAt = Date.now()
    return fn()
  })
  chain = run.catch(() => undefined)
  return run
}

async function jupFetch<T>(path: string, init?: RequestInit): Promise<T> {
  let delay = 1500
  for (let attempt = 0; ; attempt++) {
    let res: Response
    try {
      res = await paced(() => fetch(`${env.jupiterUrl}${path}`, init))
    } catch {
      throw new JupiterError('unavailable', 'Jupiter could not be reached. Check your connection and try again.')
    }
    if (res.status === 429) {
      if (attempt >= 3) throw new JupiterError('rate-limit', 'Jupiter is rate-limiting requests. Wait a few seconds and try again.')
      await sleep(delay)
      delay *= 2
      continue
    }
    const body = await res.json().catch(() => null)
    if (!res.ok) {
      const msg = (body as { error?: string; errorCode?: string } | null)?.error ?? `HTTP ${res.status}`
      if (/route|liquidity|COULD_NOT_FIND/i.test(msg)) throw new JupiterError('no-route', 'No swap route has enough liquidity for this token.')
      throw new JupiterError(res.status >= 500 ? 'unavailable' : 'bad-request', `Jupiter: ${msg}`)
    }
    return body as T
  }
}

export interface PriceEntry {
  usdPrice: number
  priceChange24h: number | null
}

/** USD prices for mints. Missing mints simply have no price (illiquid or unknown). */
/**
 * Runs one request per batch and keeps every batch that succeeds: with 1,000+
 * tokens, one rate-limited batch must not throw away the other 19. Throws only
 * if every batch failed; `onError` hears about partial failures.
 */
async function eachBatch(ids: string[], run: (batch: string[]) => Promise<void>, onError?: (e: unknown) => void) {
  const batches = chunk(ids, 50)
  let failed = 0
  let last: unknown
  for (const b of batches) {
    try {
      await run(b)
    } catch (e) {
      failed++
      last = e
      onError?.(e)
    }
  }
  if (batches.length && failed === batches.length) throw last
}

export async function fetchPrices(mints: string[], onError?: (e: unknown) => void): Promise<Map<string, PriceEntry>> {
  const out = new Map<string, PriceEntry>()
  await eachBatch(
    [...new Set(mints)],
    async (ids) => {
      const data = await jupFetch<Record<string, { usdPrice?: number; priceChange24h?: number } | null>>(`/price/v3?ids=${ids.join(',')}`)
      for (const [mint, v] of Object.entries(data)) {
        if (v?.usdPrice != null && Number.isFinite(v.usdPrice)) out.set(mint, { usdPrice: v.usdPrice, priceChange24h: v.priceChange24h ?? null })
      }
    },
    onError,
  )
  return out
}

export interface JupToken {
  id: string
  name: string
  symbol: string
  icon: string | null
  decimals: number
  isVerified: boolean
  tags: string[]
  organicScoreLabel: string | null
  usdPrice: number | null
  audit: {
    isSus?: boolean
    mintAuthorityDisabled?: boolean
    freezeAuthorityDisabled?: boolean
    topHoldersPercentage?: number
  } | null
}

const tokenCache = new Map<string, JupToken | null>()

/** Token metadata for mints (cached for the session). */
export async function fetchTokens(mints: string[], onError?: (e: unknown) => void): Promise<Map<string, JupToken>> {
  const missing = [...new Set(mints)].filter((m) => !tokenCache.has(m))
  await eachBatch(missing, async (ids) => {
    const data = await jupFetch<Array<Partial<JupToken> & { id: string }>>(`/tokens/v2/search?query=${ids.join(',')}`)
    const byId = new Map(data.map((t) => [t.id, t]))
    for (const id of ids) {
      const t = byId.get(id)
      tokenCache.set(
        id,
        t
          ? {
              id,
              name: t.name ?? '',
              symbol: t.symbol ?? '',
              icon: t.icon ?? null,
              decimals: t.decimals ?? 0,
              isVerified: !!t.isVerified,
              tags: t.tags ?? [],
              organicScoreLabel: t.organicScoreLabel ?? null,
              usdPrice: t.usdPrice ?? null,
              audit: t.audit ?? null,
            }
          : null,
      )
    }
  }, onError)
  const out = new Map<string, JupToken>()
  for (const m of mints) {
    const t = tokenCache.get(m)
    if (t) out.set(m, t)
  }
  return out
}

export interface Quote {
  inputMint: string
  outputMint: string
  inAmount: string
  outAmount: string
  otherAmountThreshold: string
  slippageBps: number
  priceImpactPct: string
  routePlan: { swapInfo: { label?: string } }[]
  swapUsdValue?: string
  [k: string]: unknown
}

/**
 * `excludeDexes` skips DEXes (by route label) that failed before; `safeRoute` keeps
 * hops to well-known intermediate tokens, which fail far less often.
 */
export async function getQuote(p: { inputMint: string; outputMint: string; amount: bigint; slippageBps: number; excludeDexes?: string[]; safeRoute?: boolean }): Promise<Quote> {
  const q = new URLSearchParams({
    inputMint: p.inputMint,
    outputMint: p.outputMint,
    amount: p.amount.toString(),
    slippageBps: String(p.slippageBps),
    swapMode: 'ExactIn',
  })
  if (p.excludeDexes?.length) q.set('excludeDexes', p.excludeDexes.join(','))
  if (p.safeRoute) q.set('restrictIntermediateTokens', 'true')
  const quote = await jupFetch<Quote>(`/swap/v1/quote?${q}`)
  if (!quote.routePlan?.length || quote.outAmount === '0') throw new JupiterError('no-route', 'No swap route has enough liquidity for this token.')
  return quote
}

export interface BuiltSwap {
  tx: VersionedTransaction
  lastValidBlockHeight: number
  priorityLamports: number
}

/** Builds (does not send) the swap transaction for a quote. */
export async function buildSwap(quote: Quote, user: string, maxPriorityLamports: number): Promise<BuiltSwap> {
  const res = await jupFetch<{ swapTransaction: string; lastValidBlockHeight: number; prioritizationFeeLamports?: number; simulationError?: unknown }>(
    '/swap/v1/swap',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        quoteResponse: quote,
        userPublicKey: user,
        wrapAndUnwrapSol: true,
        dynamicComputeUnitLimit: true,
        prioritizationFeeLamports: { priorityLevelWithMaxLamports: { maxLamports: maxPriorityLamports, priorityLevel: 'medium' } },
      }),
    },
  )
  // On the local mainnet fork Jupiter's own simulation runs against real mainnet, where the
  // fork's test balances don't exist; the app simulates every swap against the fork itself.
  if (res.simulationError && !env.fork) throw new JupiterError('bad-request', `Jupiter's simulation of this swap failed: ${JSON.stringify(res.simulationError)}`)
  const bytes = Uint8Array.from(atob(res.swapTransaction), (c) => c.charCodeAt(0))
  const tx = VersionedTransaction.deserialize(bytes)
  let lastValidBlockHeight = res.lastValidBlockHeight
  if (env.fork) {
    // Still unsigned, so it can take the fork's blockhash (and expiry) instead of mainnet's.
    const latest = await getConnection().getLatestBlockhash('confirmed')
    tx.message.recentBlockhash = latest.blockhash
    lastValidBlockHeight = latest.lastValidBlockHeight
  }
  return { tx, lastValidBlockHeight, priorityLamports: res.prioritizationFeeLamports ?? 0 }
}
