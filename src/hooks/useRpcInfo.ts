import { useEffect, useState } from 'react'
import { useSettings } from '../store/settings'
import { isProxyRpc, isPublicRpc } from '../config/env'
import { proxyHealth, type ProxyHealth } from '../lib/proxyHealth'

/** True when requests end up on a public, rate-limited RPC without a DAS index. */
export function useIsPublicRpc(): boolean {
  const url = useSettings((s) => s.rpcUrl)
  const [health, setHealth] = useState<ProxyHealth | null>(null)
  const viaProxy = isProxyRpc(url)
  useEffect(() => {
    if (!viaProxy) return
    let live = true
    void proxyHealth().then((h) => live && setHealth(h))
    return () => {
      live = false
    }
  }, [viaProxy])
  if (isPublicRpc(url)) return true
  return viaProxy && health?.rpc === 'public'
}

/** The app server's capabilities; null while loading or when there is no server. */
export function useProxyHealth(): ProxyHealth | null {
  const [health, setHealth] = useState<ProxyHealth | null>(null)
  useEffect(() => {
    let live = true
    void proxyHealth().then((h) => live && setHealth(h))
    return () => {
      live = false
    }
  }, [])
  return health
}
