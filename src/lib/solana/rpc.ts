import { Connection } from '@solana/web3.js'
import { getSettings } from '../../store/settings'
import { isProxyRpc, isPublicRpc } from '../../config/env'
import { proxyHealth } from '../proxyHealth'

/** Errors the UI can explain to users instead of showing raw RPC text. */
export class RpcError extends Error {
  readonly kind: 'rate-limit' | 'timeout' | 'network' | 'rpc' | 'unsupported'
  constructor(kind: RpcError['kind'], message: string) {
    super(message)
    this.name = 'RpcError'
    this.kind = kind
  }
}

const TIMEOUT_MS = 30_000
const DAS_PROBE_MS = 6_000

async function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    return await fetch(input, { ...init, signal: ctrl.signal })
  } catch {
    if (ctrl.signal.aborted) throw new RpcError('timeout', 'The RPC did not respond in time.')
    throw new RpcError('network', 'Could not reach the RPC endpoint. Check your connection or RPC URL.')
  } finally {
    clearTimeout(timer)
  }
}

let cached: { url: string; conn: Connection } | null = null

export function getConnection(): Connection {
  const url = getSettings().rpcUrl
  if (cached?.url === url) return cached.conn
  // web3.js retries 429s with backoff on its own (disableRetryOnRateLimit: false).
  const conn = new Connection(url, { commitment: 'confirmed', fetch: fetchWithTimeout, disableRetryOnRateLimit: false })
  cached = { url, conn }
  return conn
}

let rpcId = 0

/** Raw JSON-RPC call (used for DAS methods web3.js doesn't wrap). Retries 429s. */
export async function rpcCall<T>(method: string, params: unknown, url = getSettings().rpcUrl): Promise<T> {
  let delay = 500
  for (let attempt = 0; ; attempt++) {
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
    })
    if (res.status === 429) {
      if (attempt >= 4) throw new RpcError('rate-limit', 'The RPC is rate-limiting requests. Wait a moment or use a dedicated RPC in Settings.')
      await sleep(delay)
      delay *= 2
      continue
    }
    let body: { result?: T; error?: { code: number; message: string } }
    try {
      body = await res.json()
    } catch {
      throw new RpcError('rpc', `The RPC returned an unreadable response (HTTP ${res.status}).`)
    }
    if (body.error) {
      if (body.error.code === -32601 || /method not found|not supported/i.test(body.error.message)) {
        throw new RpcError('unsupported', `This RPC does not support ${method}.`)
      }
      throw new RpcError('rpc', body.error.message)
    }
    return body.result as T
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

const dasSupport = new Map<string, Promise<boolean>>()

/** Detects DAS (Digital Asset Standard) support once per RPC URL. */
export function hasDas(url = getSettings().rpcUrl): Promise<boolean> {
  let p = dasSupport.get(url)
  if (!p && isPublicRpc(url)) p = Promise.resolve(false)
  if (!p && isProxyRpc(url)) {
    // The public RPC accepts the probe but stalls on real DAS queries: trust the proxy's report instead.
    p = proxyHealth().then((h) => (h?.rpc === 'public' ? false : probeDas(url)))
    remember(url, p)
  }
  if (!p) {
    p = probeDas(url)
    remember(url, p)
  }
  return p
}

// A "no" can be one slow response: forget it after a while instead of for the whole session.
const DAS_NO_TTL_MS = 120_000

function remember(url: string, p: Promise<boolean>) {
  dasSupport.set(url, p)
  p.then(
    (ok) => {
      if (!ok) setTimeout(() => dasSupport.get(url) === p && dasSupport.delete(url), DAS_NO_TTL_MS)
    },
    () => dasSupport.delete(url), // transient failure: re-probe next time
  )
}

function probeDas(url: string): Promise<boolean> {
  const probe = rpcCall('getAssetsByOwner', { ownerAddress: '11111111111111111111111111111111', page: 1, limit: 1 }, url)
    .then(() => true)
    .catch((e) => (e instanceof RpcError && (e.kind === 'unsupported' || e.kind === 'rpc') ? false : Promise.reject(e)))
  // RPCs without a DAS index can sit on this call instead of refusing it; treat slow as unsupported.
  return Promise.race([probe, sleep(DAS_PROBE_MS).then(() => false)])
}

/** Runs async work over items with a concurrency cap (keeps public RPCs happy). */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  })
  await Promise.all(workers)
  return out
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** The Privacy Rings SDK throws coded errors (WALLET_SYNC -> CLIENT_INDEXER -> API_HTTP) with no message text. */
function sprCodes(e: unknown): string[] {
  const codes: string[] = []
  let c: unknown = e
  for (let i = 0; i < 8 && c && typeof c === 'object'; i++) {
    const code = (c as { code?: unknown }).code
    if (typeof code === 'string' && /^[A-Z]+(_[A-Z0-9]+)+$/.test(code)) codes.push(code)
    c = (c as { cause?: unknown }).cause
  }
  return codes
}

function describeSpr(codes: string[]): string {
  const has = (re: RegExp) => codes.some((c) => re.test(c))
  const trail = codes.join(' → ')
  if (has(/TEE|ATTEST|POLICY/)) return `Could not verify Helius' prover enclave, so nothing was sent to it (${trail}).`
  if (has(/^API_HTTP$/)) return `The Privacy Rings service refused the request. Check HELIUS_API_KEY on the server; Helius may also be down or rate-limiting (${trail}).`
  if (has(/TIMEOUT/)) return `The Privacy Rings service timed out. Try again in a moment (${trail}).`
  if (has(/INSUFFICIENT|BALANCE/)) return `Not enough private balance for that (${trail}).`
  return `Privacy Rings error (${trail}).`
}

export function describeError(e: unknown): string {
  if (e instanceof RpcError) return e.message
  const codes = sprCodes(e)
  if (codes.length && e instanceof Error && codes.includes(e.message)) return describeSpr(codes)
  const text = e instanceof Error ? e.message : typeof e === 'string' ? e : ''
  if (/\b403\b|Access forbidden/i.test(text) && !/Method not allowed/i.test(text))
    return "The RPC refused the request (403). The public mainnet RPC blocks browsers; use the app's default RPC or your own in Settings."
  if (/data allowance/i.test(text))
    return 'The public Solana RPC has cut off this connection for now (data allowance used up). Set RPC_URL on the server to a dedicated RPC such as Helius, or try again later.'
  if (/Method not allowed by proxy/i.test(text)) return "The app's RPC proxy does not allow this request. " + text
  if (/\b429\b|Too many requests/i.test(text)) return 'The RPC is rate-limiting requests. Wait a moment or use a dedicated RPC in Settings.'
  if (e instanceof Error) {
    if (/User rejected|rejected the request/i.test(e.message)) return 'You declined the request in your wallet.'
    if (/blockhash not found|block height exceeded/i.test(e.message)) return 'The transaction expired before it confirmed. It is safe to retry.'
    if (/insufficient (funds|lamports)/i.test(e.message)) return 'Not enough SOL to pay the network fee.'
    return e.message
  }
  return String(e)
}
