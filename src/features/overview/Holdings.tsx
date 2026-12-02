import { Fragment, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, Coins, Search } from 'lucide-react'
import { Badge, Checkbox, EmptyState, Skeleton, TokenIcon } from '../../components/ui'
import { cx } from '../../components/cx'
import { aggregateHoldings, SOL_ID } from '../../lib/holdings'
import { formatAmount, formatFiat, formatPrice, shortAddress } from '../../lib/format'
import type { WalletScan } from '../../lib/types'

/**
 * Every token across the given wallets, merged by mint. With more than one
 * wallet, a row expands into how much each wallet holds.
 */
export function Holdings({ scans, solPriceUsd, loading, names, limit }: { scans: WalletScan[]; solPriceUsd: number | null; loading: boolean; names: Map<string, string>; limit?: number }) {
  const [q, setQ] = useState('')
  const [hideSmall, setHideSmall] = useState(true)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [all, setAll] = useState(false)
  const holdings = useMemo(() => aggregateHoldings(scans, solPriceUsd), [scans, solPriceUsd])
  const multi = scans.length > 1

  const filtered = holdings.filter((h) => {
    if (q && !`${h.symbol} ${h.name} ${h.mint}`.toLowerCase().includes(q.toLowerCase())) return false
    if (hideSmall && h.mint !== SOL_ID && (h.valueUsd ?? 0) < 1) return false
    return true
  })
  const hidden = holdings.length - filtered.length
  const shown = limit && !all ? filtered.slice(0, limit) : filtered

  if (loading && !scans.length) {
    return <div className="panel space-y-3 p-4">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}</div>
  }
  if (!holdings.length) return <div className="panel"><EmptyState icon={<Coins size={16} />} title="No tokens" body="No SOL or token balances yet." /></div>

  const toggle = (mint: string) => {
    const next = new Set(open)
    if (next.has(mint)) next.delete(mint)
    else next.add(mint)
    setOpen(next)
  }

  return (
    <div className="panel overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5">
        <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
          <Search size={13} className="text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tokens" className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-faint" />
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
          <Checkbox checked={hideSmall} onChange={setHideSmall} label="Hide balances under $1" /> Hide under $1{hidden > 0 && hideSmall ? <span className="text-faint">({hidden})</span> : null}
        </label>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-2xs uppercase tracking-wider text-faint">
              <th className="py-2.5 pl-4 font-medium">Token</th>
              <th className="py-2.5 text-right font-medium">Price</th>
              <th className="py-2.5 text-right font-medium">Balance</th>
              <th className="py-2.5 text-right font-medium">Value</th>
              <th className="w-36 py-2.5 pr-4 pl-6 font-medium">Share</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((h) => {
              const expandable = multi && h.wallets.length > 0
              const isOpen = open.has(h.mint)
              return (
                <Fragment key={h.mint}>
                  <tr className={cx('table-row', expandable && 'cursor-pointer')} onClick={() => expandable && toggle(h.mint)}>
                    <td className="py-2.5 pl-4">
                      <div className="flex items-center gap-2.5">
                        {expandable && <ChevronRight size={12} className={cx('-ml-1 text-faint transition', isOpen && 'rotate-90')} />}
                        <TokenIcon src={h.logos} mint={h.mint} label={h.symbol} size={26} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-[13px]">
                            {h.symbol}
                            {h.verified && h.mint !== SOL_ID && <Badge tone="ok">Verified</Badge>}
                            {multi && h.wallets.length > 1 && <span className="text-2xs text-faint">{h.wallets.length} wallets</span>}
                          </div>
                          <div className="max-w-[220px] truncate text-2xs text-faint">{h.name}</div>
                        </div>
                      </div>
                    </td>
                    <td className="num py-2.5 text-right text-[13px] text-muted">{formatPrice(h.priceUsd)}</td>
                    <td className="num py-2.5 text-right text-[13px]">{formatAmount(h.amount)}</td>
                    <td className="num py-2.5 text-right text-[13px]">{formatFiat(h.valueUsd)}</td>
                    <td className="py-2.5 pr-4 pl-6">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-raised">
                          <div className="h-full rounded-full bg-accent/70" style={{ width: `${Math.max(h.share * 100, h.share > 0 ? 2 : 0)}%` }} />
                        </div>
                        <span className="num w-10 text-right text-2xs text-faint">{h.share > 0 ? `${(h.share * 100).toFixed(h.share < 0.1 ? 1 : 0)}%` : '—'}</span>
                      </div>
                    </td>
                  </tr>
                  {isOpen &&
                    h.wallets.map((w) => (
                      <tr key={`${h.mint}:${w.wallet}`} className="bg-raised/30 text-[12px]">
                        <td className="py-2 pl-14">
                          <Link to={`/wallets/${w.wallet}`} className="text-muted hover:text-fg">
                            {names.get(w.wallet) ?? shortAddress(w.wallet)}
                          </Link>
                        </td>
                        <td />
                        <td className="num py-2 text-right text-muted">{formatAmount(w.amount)}</td>
                        <td className="num py-2 text-right text-muted">{formatFiat(w.valueUsd)}</td>
                        <td className="py-2 pr-4 pl-6 text-2xs text-faint">{h.amount > 0 ? `${Math.round((w.amount / h.amount) * 100)}% of ${h.symbol}` : ''}</td>
                      </tr>
                    ))}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      {limit && filtered.length > limit && (
        <button onClick={() => setAll((x) => !x)} className="w-full border-t border-line py-2.5 text-xs text-muted hover:text-fg">
          {all ? 'Show less' : `Show all ${filtered.length}`}
        </button>
      )}
    </div>
  )
}
