import { create } from 'zustand'
import { scanWallets } from '../lib/solana/scan'
import { describeError } from '../lib/solana/rpc'
import type { JupToken } from '../lib/jupiter'
import type { ScanStatus, WalletScan } from '../lib/types'
import { useSnapshots } from './snapshots'
import { getSettings } from './settings'

interface ScansStore {
  status: Record<string, ScanStatus>
  solPriceUsd: number | null
  tokens: Map<string, JupToken>
  pricingError: string | null
  /** True while token prices are still loading after balances arrived. */
  pricing: boolean
  /** Account keys currently being processed; locked against duplicate submission. */
  inFlight: Set<string>
  scan: (wallets: string[]) => Promise<void>
  lock: (keys: string[]) => string[]
  unlock: (keys: string[]) => void
  drop: (wallet: string) => void
}

/**
 * Each scan of a wallet gets a new generation number. Results from an older scan
 * (say one still pricing when a claim triggers a rescan) or for a wallet removed
 * meanwhile are dropped, so stale balances never overwrite fresh ones.
 */
const generation = new Map<string, number>()
let pricingRuns = 0

export const useScans = create<ScansStore>()((set, get) => ({
  status: {},
  solPriceUsd: null,
  tokens: new Map(),
  pricingError: null,
  pricing: false,
  inFlight: new Set(),
  scan: async (wallets) => {
    const todo = wallets.filter((w) => get().status[w]?.state !== 'scanning')
    if (!todo.length) return
    set({
      status: {
        ...get().status,
        ...Object.fromEntries(todo.map((w) => [w, { state: 'scanning', previous: latestScan(get().status[w]) ?? undefined } as ScanStatus])),
      },
    })
    const mine = new Map(todo.map((w) => [w, (generation.get(w) ?? 0) + 1]))
    for (const [w, g] of mine) generation.set(w, g)
    const current = (w: string) => generation.get(w) === mine.get(w)
    pricingRuns++
    set({ pricing: true })
    try {
      const res = await scanWallets(todo, (wallet, r) => {
        if (!current(wallet)) return
        const prev = get().status[wallet]
        const previous = latestScan(prev) ?? undefined
        set({
          status: {
            ...get().status,
            [wallet]: r.ok ? { state: 'done', scan: r.priced ? r.scan : keepPrices(r.scan, previous) } : { state: 'error', message: describeError(r.error), previous },
          },
        })
      })
      set({ solPriceUsd: res.solPriceUsd ?? get().solPriceUsd, tokens: new Map([...get().tokens, ...res.tokens]), pricingError: res.pricingError, pricing: --pricingRuns > 0 })
      if (getSettings().recordSnapshots && res.solPriceUsd != null && !res.pricingError) {
        for (const w of todo.filter(current)) {
          const s = get().status[w]
          if (s?.state === 'done') useSnapshots.getState().record({ wallet: w, at: s.scan.scannedAt, usd: walletValueUsd(s.scan, res.solPriceUsd), solLamports: s.scan.solLamports })
        }
      }
    } catch (e) {
      const msg = describeError(e)
      set({ pricing: --pricingRuns > 0 })
      set({ status: { ...get().status, ...Object.fromEntries(todo.filter((w) => current(w) && get().status[w]?.state === 'scanning').map((w) => [w, { state: 'error', message: msg } as ScanStatus])) } })
    }
  },
  lock: (keys) => {
    const inFlight = new Set(get().inFlight)
    const granted = keys.filter((k) => !inFlight.has(k))
    for (const k of granted) inFlight.add(k)
    set({ inFlight })
    return granted
  },
  unlock: (keys) => {
    const inFlight = new Set(get().inFlight)
    for (const k of keys) inFlight.delete(k)
    set({ inFlight })
  },
  drop: (wallet) => {
    // Any scan still running for it is now stale.
    generation.set(wallet, (generation.get(wallet) ?? 0) + 1)
    const status = { ...get().status }
    delete status[wallet]
    set({ status })
  },
}))

export function walletValueUsd(scan: WalletScan, solPriceUsd: number | null): number {
  const sol = solPriceUsd != null ? (scan.solLamports / 1e9) * solPriceUsd : 0
  return sol + scan.accounts.reduce((s, a) => s + (a.amountRaw > 0n ? (a.valueUsd ?? 0) : 0), 0)
}

/** Latest usable scan for a wallet (keeps showing the previous scan if a rescan failed). */
export function latestScan(s: ScanStatus | undefined): WalletScan | null {
  if (!s) return null
  if (s.state === 'done') return s.scan
  if (s.state === 'idle') return null
  return s.previous ?? null
}

/** While fresh prices load, show the last known ones instead of blanking values. */
function keepPrices(scan: WalletScan, previous: WalletScan | undefined): WalletScan {
  if (!previous) return scan
  const known = new Map(previous.accounts.map((a) => [a.address, a]))
  return {
    ...scan,
    accounts: scan.accounts.map((a) => {
      const old = known.get(a.address)
      if (!old || old.mint !== a.mint || old.priceUsd == null || a.priceUsd != null) return a
      return { ...a, meta: a.meta ?? old.meta, priceUsd: old.priceUsd, valueUsd: a.uiAmount * old.priceUsd }
    }),
  }
}
