import { create } from 'zustand'
import type { Keypair } from '@solana/web3.js'

/**
 * Unlocked keystore keypairs. Memory only: never persisted, never serialised,
 * cleared on lock, on tab close and after the auto-lock timeout.
 */
interface SessionStore {
  unlocked: Map<string, Keypair>
  lastActivity: number
  unlock: (address: string, kp: Keypair) => void
  lock: (address?: string) => void
  touch: () => void
}

export const useSession = create<SessionStore>()((set, get) => ({
  unlocked: new Map(),
  lastActivity: Date.now(),
  unlock: (address, kp) => {
    const next = new Map(get().unlocked)
    next.set(address, kp)
    set({ unlocked: next, lastActivity: Date.now() })
  },
  lock: (address) => {
    const next = new Map(get().unlocked)
    for (const [addr, kp] of next) {
      if (address && addr !== address) continue
      kp.secretKey.fill(0) // best-effort wipe of the in-memory copy
      next.delete(addr)
    }
    set({ unlocked: next })
  },
  touch: () => set({ lastActivity: Date.now() }),
}))

export function startAutoLock(getMinutes: () => number): () => void {
  const id = window.setInterval(() => {
    const { unlocked, lastActivity, lock } = useSession.getState()
    if (unlocked.size && Date.now() - lastActivity > getMinutes() * 60_000) lock()
  }, 15_000)
  const onUnload = () => useSession.getState().lock()
  window.addEventListener('pagehide', onUnload)
  return () => {
    window.clearInterval(id)
    window.removeEventListener('pagehide', onUnload)
  }
}
