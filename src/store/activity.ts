import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { ActivityEntry } from '../lib/types'

/**
 * Local activity log. Entries with `recoveredLamports` are written only after
 * the transaction is confirmed on-chain, so "recovered" always means confirmed.
 */
interface ActivityStore {
  entries: ActivityEntry[]
  log: (e: Omit<ActivityEntry, 'id' | 'at'> & { at?: number }) => void
  clear: () => void
}

const MAX_ENTRIES = 2000

export const useActivity = create<ActivityStore>()(
  persist(
    (set, get) => ({
      entries: [],
      log: (e) => {
        const entry: ActivityEntry = { ...e, id: crypto.randomUUID(), at: e.at ?? Date.now() }
        set({ entries: [entry, ...get().entries].slice(0, MAX_ENTRIES) })
      },
      clear: () => set({ entries: [] }),
    }),
    { name: 'inc.activity', version: 1 },
  ),
)

export function confirmedRecovery(entries: ActivityEntry[], wallets?: Set<string>): number {
  return entries.reduce((sum, e) => (e.ok && (!wallets || wallets.has(e.wallet)) ? sum + e.recoveredLamports : sum), 0)
}
