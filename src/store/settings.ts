import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { blocksBrowsers, env } from '../config/env'

export type Theme = 'dark' | 'light' | 'system'
export type DisplayCurrency = 'USD' | 'SOL'
export type PriorityLevel = 'none' | 'low' | 'medium' | 'high' | 'custom'

export const WSOL_MINT = 'So11111111111111111111111111111111111111112'
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

export interface SweepConfig {
  convert: boolean
  empty: boolean
  burn: boolean
  revoke: boolean
  nfts: boolean
  /** Which unpriced tokens count as junk: none, only scam-looking names, or all of them. */
  unpriced: 'none' | 'scam' | 'all'
}

export const defaultSweep: SweepConfig = { convert: true, empty: true, burn: true, revoke: true, nfts: false, unpriced: 'scam' }

export interface Settings {
  theme: Theme
  currency: DisplayCurrency
  hideBalances: boolean
  rpcUrl: string
  priority: PriorityLevel
  customMicroLamports: number
  /** Ceiling on priority fee per transaction, in lamports. */
  maxPriorityLamports: number
  slippageBps: number
  dustThresholdUsd: number
  minConvertUsd: number
  dustTarget: string
  cleanup: {
    closeEmpty: boolean
    burnDust: boolean
    includeNfts: boolean
  }
  /** What a full sweep does by default. Remembered between visits. */
  sweep: SweepConfig
  /** Wallet that receives every swept wallet's proceeds; null = each wallet keeps its own. */
  payoutTo: string | null
  /** Ask before every signature request, even for keystore wallets. */
  confirmEveryBatch: boolean
  autoLockMinutes: number
  recordSnapshots: boolean
  /** Mints that are never burned or converted, whatever is selected. */
  protectedMints: string[]
}

interface SettingsStore extends Settings {
  set: (patch: Partial<Settings>) => void
  reset: () => void
}

export const defaultSettings: Settings = {
  theme: 'dark',
  currency: 'USD',
  hideBalances: false,
  rpcUrl: env.defaultRpcUrl,
  priority: 'low',
  customMicroLamports: 10_000,
  maxPriorityLamports: 200_000,
  slippageBps: 100,
  dustThresholdUsd: 1,
  minConvertUsd: 0.05,
  dustTarget: WSOL_MINT,
  cleanup: { closeEmpty: true, burnDust: false, includeNfts: false },
  sweep: defaultSweep,
  payoutTo: null,
  confirmEveryBatch: true,
  autoLockMinutes: 15,
  recordSnapshots: true,
  protectedMints: [],
}

export const useSettings = create<SettingsStore>()(
  persist(
    (set) => ({
      ...defaultSettings,
      set: (patch) => set(patch),
      // Protected tokens are a safety list, so a settings reset keeps them.
      reset: () => set((s) => ({ ...defaultSettings, protectedMints: s.protectedMints })),
    }),
    {
      name: 'inc.settings',
      version: 3,
      // v1 defaulted to the public mainnet RPC, which now refuses browser requests.
      migrate: (persisted, version) => {
        const s = persisted as Partial<Settings>
        if (version < 2 && s.rpcUrl && blocksBrowsers(s.rpcUrl)) s.rpcUrl = env.defaultRpcUrl
        // v3 adds the full-sweep config; carry over the old cleanup choices.
        if (version < 3) s.sweep = { ...defaultSweep, empty: s.cleanup?.closeEmpty ?? true, nfts: s.cleanup?.includeNfts ?? false }
        return s as SettingsStore
      },
    },
  ),
)

export function toggleProtected(mint: string): void {
  const list = getSettings().protectedMints
  useSettings.getState().set({ protectedMints: list.includes(mint) ? list.filter((m) => m !== mint) : [...list, mint] })
}

export function setSweep(patch: Partial<SweepConfig>): void {
  useSettings.getState().set({ sweep: { ...getSettings().sweep, ...patch } })
}

export function getSettings(): Settings {
  return useSettings.getState()
}
