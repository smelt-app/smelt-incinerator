import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { scopedWallets, useWallets } from '../store/wallets'
import { latestScan, useScans, walletValueUsd } from '../store/scans'
import { useSettings } from '../store/settings'
import { totalsFor, type ScanTotals } from '../lib/classify'
import type { TokenAccountEntry, WalletRecord, WalletScan } from '../lib/types'

export interface WalletView {
  wallet: WalletRecord
  scan: WalletScan | null
  scanning: boolean
  error: string | null
  valueUsd: number | null
  totals: ScanTotals | null
}

export interface Portfolio {
  wallets: WalletView[]
  scans: WalletScan[]
  totals: ScanTotals
  /** Totals over wallets that can sign: what can actually be claimed (watch-only wallets can't). */
  signingTotals: ScanTotals
  totalUsd: number | null
  solPriceUsd: number | null
  /** True until every wallet in scope has a first scan. */
  loading: boolean
  scanning: boolean
  pricingError: string | null
  accounts: Map<string, TokenAccountEntry>
}

/** The single read model for every page. `only` narrows to specific addresses. */
export function usePortfolio(only?: string[] | null): Portfolio {
  const { wallets, activeGroup } = useWallets(useShallow((s) => ({ wallets: s.wallets, activeGroup: s.activeGroup })))
  const status = useScans((s) => s.status)
  const solPriceUsd = useScans((s) => s.solPriceUsd)
  const pricingError = useScans((s) => s.pricingError)
  const dustThresholdUsd = useSettings((s) => s.dustThresholdUsd)
  const minConvertUsd = useSettings((s) => s.minConvertUsd)
  const onlyKey = only?.join(',')

  return useMemo(() => {
    const dust = { dustThresholdUsd, minConvertUsd }
    const inScope = only ? wallets.filter((w) => only.includes(w.address)) : scopedWallets(wallets, activeGroup)
    const views: WalletView[] = inScope.map((w) => {
      const st = status[w.address]
      const scan = latestScan(st)
      return {
        wallet: w,
        scan,
        scanning: st?.state === 'scanning',
        error: st?.state === 'error' ? st.message : null,
        valueUsd: scan ? walletValueUsd(scan, solPriceUsd) : null,
        totals: scan ? totalsFor([scan], dust) : null,
      }
    })
    const scans = views.map((v) => v.scan).filter((s): s is WalletScan => !!s)
    const accounts = new Map<string, TokenAccountEntry>()
    for (const s of scans) for (const a of s.accounts) accounts.set(a.address, a)
    const valued = views.filter((v) => v.valueUsd != null)
    return {
      wallets: views,
      scans,
      totals: totalsFor(scans, dust),
      signingTotals: totalsFor(views.filter((v) => v.scan && v.wallet.kind !== 'watch').map((v) => v.scan as WalletScan), dust),
      totalUsd: solPriceUsd != null && valued.length ? valued.reduce((s, v) => s + (v.valueUsd ?? 0), 0) : null,
      solPriceUsd,
      loading: views.some((v) => !v.scan && !v.error),
      scanning: views.some((v) => v.scanning),
      pricingError,
      accounts,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallets, activeGroup, status, solPriceUsd, pricingError, dustThresholdUsd, minConvertUsd, onlyKey])
}
