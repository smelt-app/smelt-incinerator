import { useMemo } from 'react'
import { PieChart } from 'lucide-react'
import type { WalletScan } from '../../lib/types'
import { formatFiat } from '../../lib/format'
import { EmptyState, Skeleton } from '../../components/ui'

const SHADES = ['var(--accent)', '#7cc7ff', 'var(--accent-deep)', '#f5c451', '#b9a6ff', '#ff8f7a']

/** Allocation as one stacked bar plus a ranked list: easier to read than a pie. */
export function Allocation({ scans, solPriceUsd, loading }: { scans: WalletScan[]; solPriceUsd: number | null; loading: boolean }) {
  const items = useMemo(() => {
    const by = new Map<string, { id: string; label: string; usd: number }>()
    const solUsd = solPriceUsd != null ? scans.reduce((s, x) => s + x.solLamports, 0) / 1e9 * solPriceUsd : 0
    if (solUsd > 0) by.set('SOL', { id: 'SOL', label: 'SOL', usd: solUsd })
    for (const s of scans)
      for (const a of s.accounts) {
        if (a.amountRaw === 0n || a.valueUsd == null || a.valueUsd <= 0) continue
        const key = a.assetClass === 'native' ? 'SOL' : a.mint
        const cur = by.get(key) ?? { id: key, label: a.assetClass === 'native' ? 'SOL' : a.meta?.symbol || a.mint.slice(0, 4), usd: 0 }
        cur.usd += a.valueUsd
        by.set(key, cur)
      }
    const sorted = [...by.values()].sort((a, b) => b.usd - a.usd)
    const total = sorted.reduce((s, i) => s + i.usd, 0)
    const top = sorted.slice(0, 5)
    const rest = sorted.slice(5).reduce((s, i) => s + i.usd, 0)
    if (rest > 0) top.push({ id: 'other', label: `Other (${sorted.length - 5})`, usd: rest })
    return { list: top.map((i) => ({ ...i, pct: total ? (i.usd / total) * 100 : 0 })), total }
  }, [scans, solPriceUsd])

  return (
    <div className="panel h-full px-4 py-3.5">
      <div className="text-sm font-medium">Allocation</div>
      <div className="mt-0.5 text-xs text-faint">Priced assets only</div>
      {loading && !items.list.length ? (
        <div className="mt-5 space-y-3">
          <Skeleton className="h-2 w-full" />
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-4 w-full" />
          ))}
        </div>
      ) : !items.list.length ? (
        <EmptyState className="py-8" icon={<PieChart size={16} />} title="No priced assets" body="Allocation appears once wallets with priced tokens are scanned." />
      ) : (
        <>
          <div className="mt-5 flex h-2 overflow-hidden rounded-full bg-raised">
            {items.list.map((i, idx) => (
              <div key={i.id} style={{ width: `${i.pct}%`, background: SHADES[idx % SHADES.length] }} className="h-full first:rounded-l-full last:rounded-r-full" />
            ))}
          </div>
          <ul className="mt-4 space-y-2.5">
            {items.list.map((i, idx) => (
              <li key={i.id} className="flex items-center gap-2.5 text-[13px]">
                <span className="size-2 rounded-full" style={{ background: SHADES[idx % SHADES.length] }} />
                <span className="min-w-0 flex-1 truncate text-muted">{i.label}</span>
                <span className="num text-xs text-faint">{i.pct.toFixed(1)}%</span>
                <span className="num w-20 text-right">{formatFiat(i.usd, { compact: true })}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
