import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/**
 * Portfolio value history, built from this app's own scans. There is no free
 * source of historical wallet value, so history starts when the user first
 * scans and only shows real observations.
 */
export interface Snapshot {
  wallet: string
  at: number
  usd: number
  solLamports: number
}

interface SnapshotStore {
  points: Snapshot[]
  record: (s: Snapshot) => void
  forget: (wallet: string) => void
  clear: () => void
}

const MIN_GAP_MS = 10 * 60_000
const MAX_POINTS = 5000

export const useSnapshots = create<SnapshotStore>()(
  persist(
    (set, get) => ({
      points: [],
      record: (s) => {
        const points = get().points
        const last = points.findLast((p) => p.wallet === s.wallet)
        // Replace a very recent point instead of stacking near-duplicates.
        const kept = last && s.at - last.at < MIN_GAP_MS ? points.filter((p) => p !== last) : points
        set({ points: [...kept, s].slice(-MAX_POINTS) })
      },
      forget: (wallet) => set({ points: get().points.filter((p) => p.wallet !== wallet) }),
      clear: () => set({ points: [] }),
    }),
    { name: 'inc.snapshots', version: 1 },
  ),
)

export interface SeriesPoint {
  at: number
  usd: number
}

/**
 * Combined value over time for a set of wallets: at each observation, sum the
 * latest known value of every wallet seen so far.
 */
export function combinedSeries(points: Snapshot[], wallets: Set<string>, sinceMs: number): SeriesPoint[] {
  const relevant = points.filter((p) => wallets.has(p.wallet)).sort((a, b) => a.at - b.at)
  const latest = new Map<string, number>()
  const out: SeriesPoint[] = []
  for (const p of relevant) {
    latest.set(p.wallet, p.usd)
    if (p.at < sinceMs) continue
    let total = 0
    for (const v of latest.values()) total += v
    const prev = out.at(-1)
    if (prev && p.at - prev.at < 60_000) prev.usd = total
    else out.push({ at: p.at, usd: total })
  }
  return out
}
