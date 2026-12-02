import { create } from 'zustand'
import type { ShareKind } from '../lib/share'

export interface Moment {
  id: number
  /** Confirmed on-chain amount. Never an estimate. */
  lamports: number
  solPriceUsd: number | null
  title: string
  detail?: string
  /** 'pot' is the full-sweep animation; 'embers' everything else. */
  variant?: 'embers' | 'pot'
  /** How many things were cleaned (drives the pot's flying items and the share text). */
  items?: number
  /** What was claimed, for the share text. */
  verb?: ShareKind
}

interface CelebrationStore {
  moment: Moment | null
  fire: (m: Omit<Moment, 'id'>) => void
  clear: () => void
}

export const useCelebration = create<CelebrationStore>()((set) => ({
  moment: null,
  fire: (m) => set({ moment: { ...m, id: Date.now() } }),
  clear: () => set({ moment: null }),
}))

