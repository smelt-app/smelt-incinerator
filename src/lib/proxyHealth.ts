/** What the app's own /api server forwards to. Contains no secrets. */
export interface ProxyHealth {
  cluster: string
  rpc: 'public' | 'custom'
  jupiterKey: boolean
  /** Privacy Rings indexer/prover reachable through /api/spr (server has a Helius key). */
  spr?: boolean
}

let cached: Promise<ProxyHealth | null> | null = null

/** Fetched once per page load; null when the app runs without its server (static hosting). */
export function proxyHealth(): Promise<ProxyHealth | null> {
  cached ??= fetch('/api/health')
    .then((r) => (r.ok ? (r.json() as Promise<ProxyHealth>) : null))
    .catch(() => null)
  return cached
}
