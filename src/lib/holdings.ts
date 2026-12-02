import { shortAddress } from './format'
import { metaIcons } from './tokenIcon'
import type { WalletScan } from './types'

export const SOL_ID = 'SOL'

export interface HoldingSlice {
  wallet: string
  amount: number
  valueUsd: number | null
}

export interface Holding {
  /** Mint address, or SOL_ID for native SOL. */
  mint: string
  symbol: string
  name: string
  /** Icon URLs, best first. */
  logos: string[]
  verified: boolean
  priceUsd: number | null
  amount: number
  valueUsd: number | null
  /** Share of the priced total, 0..1. */
  share: number
  /** Per wallet, largest first. */
  wallets: HoldingSlice[]
}

/**
 * Every fungible balance across the given scans, merged by mint, with native
 * SOL first. NFTs are left out (they have no meaningful "amount").
 */
export function aggregateHoldings(scans: WalletScan[], solPriceUsd: number | null): Holding[] {
  const byMint = new Map<string, Holding>()
  const seen = new Set<string>()
  const solSlices: HoldingSlice[] = []
  for (const s of scans) {
    if (s.solLamports > 0) {
      const amount = s.solLamports / 1e9
      solSlices.push({ wallet: s.wallet, amount, valueUsd: solPriceUsd != null ? amount * solPriceUsd : null })
    }
    for (const a of s.accounts) {
      if (seen.has(a.address) || a.amountRaw <= 0n || (a.assetClass !== 'fungible' && a.assetClass !== 'native')) continue
      seen.add(a.address)
      let h = byMint.get(a.mint)
      if (!h) {
        h = {
          mint: a.mint,
          symbol: a.meta?.symbol || shortAddress(a.mint),
          name: a.meta?.name || '',
          logos: metaIcons(a.meta).filter((u): u is string => !!u),
          verified: !!a.meta?.verified,
          priceUsd: a.priceUsd,
          amount: 0,
          valueUsd: null,
          share: 0,
          wallets: [],
        }
        byMint.set(a.mint, h)
      }
      h.amount += a.uiAmount
      if (a.valueUsd != null) h.valueUsd = (h.valueUsd ?? 0) + a.valueUsd
      h.priceUsd ??= a.priceUsd
      const slice = h.wallets.find((w) => w.wallet === a.owner)
      if (slice) {
        slice.amount += a.uiAmount
        if (a.valueUsd != null) slice.valueUsd = (slice.valueUsd ?? 0) + a.valueUsd
      } else h.wallets.push({ wallet: a.owner, amount: a.uiAmount, valueUsd: a.valueUsd })
    }
  }
  const out: Holding[] = []
  if (solSlices.length) {
    const amount = solSlices.reduce((n, x) => n + x.amount, 0)
    out.push({ mint: SOL_ID, symbol: 'SOL', name: 'Solana', logos: [], verified: true, priceUsd: solPriceUsd, amount, valueUsd: solPriceUsd != null ? amount * solPriceUsd : null, share: 0, wallets: solSlices })
  }
  out.push(...[...byMint.values()].sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1) || b.amount - a.amount))
  const total = out.reduce((n, h) => n + (h.valueUsd ?? 0), 0)
  for (const h of out) {
    h.share = total > 0 && h.valueUsd != null ? h.valueUsd / total : 0
    h.wallets.sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1) || b.amount - a.amount)
  }
  return out
}
