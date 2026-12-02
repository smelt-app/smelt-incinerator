/**
 * Build-time configuration. Anything prefixed VITE_ is bundled into the
 * frontend and is public: never put secret API keys here. Keyed RPC or Jupiter
 * access belongs in the proxy (server/proxy.mjs), which reads them server-side.
 */

/** Product name, used everywhere it is shown. */
export const APP_NAME = 'Smelt'

export type Cluster = 'mainnet-beta' | 'devnet'

const raw = import.meta.env

function cluster(): Cluster {
  return raw.VITE_SOLANA_CLUSTER === 'devnet' ? 'devnet' : 'mainnet-beta'
}

function absolute(url: string): string {
  if (/^https?:\/\//.test(url)) return url
  return new URL(url, globalThis.location?.origin ?? 'http://localhost').toString()
}

const PUBLIC_RPC: Record<Cluster, string> = {
  'mainnet-beta': 'https://api.mainnet-beta.solana.com',
  devnet: 'https://api.devnet.solana.com',
}

/** Name of the block explorer links open in (fork transactions only exist locally, so not Solscan there). */
export const EXPLORER_NAME = raw.MODE === 'fork' ? 'Solana Explorer' : 'Solscan'

/** Local Surfpool fork of mainnet (`npm run dev:fork`): real tokens and prices, fake SOL. */
const FORK_RPC = 'http://127.0.0.1:8899'

export const env = {
  cluster: cluster(),
  /** Running against a local mainnet fork: nothing touches the real chain. */
  fork: raw.MODE === 'fork',
  /**
   * Default RPC: the app's own /api/rpc proxy. The public mainnet RPC refuses
   * browser requests (403), so the proxy calls it (or RPC_URL) server-side.
   * Users can override it in Settings.
   */
  defaultRpcUrl: absolute(raw.VITE_RPC_URL || '/api/rpc'),
  publicRpcUrl: PUBLIC_RPC[cluster()],
  /** Jupiter base URL. Point at the proxy (/api/jup) to attach an API key server-side. */
  jupiterUrl: (raw.VITE_JUPITER_URL || 'https://lite-api.jup.ag').replace(/\/$/, ''),
  explorer: 'https://solscan.io',
  /** X (Twitter) handle that shared claims mention, without the @. Empty = no mention. */
  xHandle: xHandle(raw.VITE_X_HANDLE),
  /** Public site link added to shared claims. Empty = no link. */
  appUrl: publicUrl(raw.VITE_APP_URL),
  /**
   * Reown (WalletConnect) project ID from dashboard.reown.com. Public by design:
   * Reown limits it to the domains listed there. Empty = the built-in extension list.
   */
  reownProjectId: /^[0-9a-f]{32}$/i.test((raw.VITE_REOWN_PROJECT_ID ?? '').trim()) ? (raw.VITE_REOWN_PROJECT_ID ?? '').trim() : '',
}

function xHandle(v: string | undefined): string {
  const h = (v ?? '').trim().replace(/^@/, '')
  return /^[A-Za-z0-9_]{1,15}$/.test(h) ? h : ''
}

function publicUrl(v: string | undefined): string {
  const u = (v ?? '').trim()
  return /^https:\/\/[^\s]+$/.test(u) ? u : ''
}

export function isPublicRpc(url: string): boolean {
  return Object.values(PUBLIC_RPC).some((u) => url.startsWith(u))
}

/** The public mainnet RPC rejects requests from browsers, so it can't be used directly. */
export function blocksBrowsers(url: string): boolean {
  return url.startsWith(PUBLIC_RPC['mainnet-beta'])
}

/** True when the URL is this app's own server-side proxy. */
export function isProxyRpc(url: string): boolean {
  try {
    const u = new URL(url)
    return u.origin === globalThis.location?.origin && u.pathname === '/api/rpc'
  } catch {
    return false
  }
}

// Fork transactions exist only locally: Solana Explorer can read them from the local RPC, Solscan can't.
const forkExplorer = (path: string) => `https://explorer.solana.com/${path}?cluster=custom&customUrl=${encodeURIComponent(FORK_RPC)}`

export function solscanTx(signature: string, c: Cluster = env.cluster): string {
  if (env.fork) return forkExplorer(`tx/${signature}`)
  return `${env.explorer}/tx/${signature}${c === 'devnet' ? '?cluster=devnet' : ''}`
}

export function solscanAccount(address: string, c: Cluster = env.cluster): string {
  if (env.fork) return forkExplorer(`address/${address}`)
  return `${env.explorer}/account/${address}${c === 'devnet' ? '?cluster=devnet' : ''}`
}
