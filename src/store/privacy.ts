import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Cluster } from '../config/env'

export interface RoundTrip {
  at: number
  deposit: string
  withdraw: string
  lamports: number
}

interface PrivacyStore {
  /** Send claimed SOL into Privacy Rings once it is available. On by default. */
  shieldByDefault: boolean
  /** Owners who confirmed they hold a backup of the keystore (shielded funds depend on it). */
  backedUp: Record<string, boolean>
  /** A deposit -> sync -> withdraw test that completed on this cluster. Activation needs one. */
  verified: Partial<Record<Cluster, RoundTrip>>
  setShieldByDefault: (on: boolean) => void
  setBackedUp: (owner: string, on: boolean) => void
  recordRoundTrip: (cluster: Cluster, r: RoundTrip) => void
}

export const usePrivacy = create<PrivacyStore>()(
  persist(
    (set, get) => ({
      shieldByDefault: true,
      backedUp: {},
      verified: {},
      setShieldByDefault: (on) => set({ shieldByDefault: on }),
      setBackedUp: (owner, on) => set({ backedUp: { ...get().backedUp, [owner]: on } }),
      recordRoundTrip: (cluster, r) => set({ verified: { ...get().verified, [cluster]: r } }),
    }),
    // Storage key kept from the old name so saved privacy settings survive the rename.
    { name: 'brazier-privacy', version: 1 },
  ),
)
