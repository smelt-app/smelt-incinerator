import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Lock, Search, Shield, ShieldCheck } from 'lucide-react'
import { Badge, Checkbox, Skeleton, Tip, TokenIcon } from '../../components/ui'
import { metaIcons } from '../../lib/tokenIcon'
import { cx } from '../../components/cx'
import { assetName, eligibility, rentOf, type Eligibility } from '../../lib/classify'
import { formatAmount, formatFiat, formatSol, shortAddress } from '../../lib/format'
import type { TokenAccountEntry, WalletRecord } from '../../lib/types'
import { toggleProtected, useSettings } from '../../store/settings'

type SortKey = 'value' | 'rent' | 'name' | 'amount'

const ACTION: Record<string, { label: string; tone: 'neutral' | 'accent' | 'warn' | 'danger' | 'info' }> = {
  close: { label: 'Close', tone: 'accent' },
  'burn-close': { label: 'Burn + close', tone: 'warn' },
  'nft-burn': { label: 'Burn NFT', tone: 'warn' },
}

type Sort = { key: SortKey; dir: 1 | -1 }

function SortHead({ k, sort, setSort, children }: { k: SortKey; sort: Sort; setSort: (fn: (s: Sort) => Sort) => void; children: string }) {
  return (
    <button
      className={cx('inline-flex items-center gap-1 hover:text-fg', sort.key === k && 'text-muted')}
      onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? (s.dir === 1 ? -1 : 1) : -1 }))}
    >
      {children}
      {sort.key === k && (sort.dir === -1 ? <ArrowDown size={10} /> : <ArrowUp size={10} />)}
    </button>
  )
}

export function EligibilityBadge({ e }: { e: Eligibility }) {
  if (e.status === 'blocked') {
    return (
      <Tip content={e.reason}>
        <span className="inline-flex cursor-help items-center gap-1 text-xs text-faint">
          <Lock size={11} /> Can't close
        </span>
      </Tip>
    )
  }
  const a = ACTION[e.op]
  const badge = <Badge tone={a.tone}>{a.label}</Badge>
  return e.note ? (
    <Tip content={e.note}>
      <span className="cursor-help">{badge}</span>
    </Tip>
  ) : (
    badge
  )
}

export function AccountTable({
  rows,
  wallets,
  selected,
  onChange,
  loading,
  showWallet = true,
  inFlight,
  emptyText = 'Nothing here.',
  primary = 'rent',
  bulkMaxUsd,
}: {
  rows: TokenAccountEntry[]
  wallets: WalletRecord[]
  selected: Set<string>
  onChange: (next: Set<string>) => void
  loading?: boolean
  showWallet?: boolean
  inFlight?: Set<string>
  emptyText?: string
  /** Which number leads: rent recovered, or value destroyed. */
  primary?: 'rent' | 'value'
  /** "Select all" skips rows worth this much or more (they can still be ticked one by one). */
  bulkMaxUsd?: number
}) {
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<Sort>({ key: primary, dir: -1 })
  const names = useMemo(() => new Map(wallets.map((w) => [w.address, w.name])), [wallets])
  const protectedList = useSettings((s) => s.protectedMints)
  const guarded = useMemo(() => new Set(protectedList), [protectedList])
  const isGuarded = (r: TokenAccountEntry) => r.amountRaw > 0n && guarded.has(r.mint)

  const view = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const filtered = needle
      ? rows.filter((r) => [r.meta?.name, r.meta?.symbol, r.mint, r.address, names.get(r.owner)].some((s) => s?.toLowerCase().includes(needle)))
      : rows
    const val = (r: TokenAccountEntry): number | string =>
      sort.key === 'value' ? (r.valueUsd ?? -1) : sort.key === 'rent' ? rentOf(r) : sort.key === 'amount' ? r.uiAmount : assetName(r).toLowerCase()
    return [...filtered].sort((a, b) => {
      const x = val(a)
      const y = val(b)
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir
    })
  }, [rows, q, sort, names])

  const selectable = view.filter((r) => eligibility(r).status !== 'blocked' && !inFlight?.has(r.address) && !isGuarded(r))
  // Bulk selection never sweeps up something valuable by accident.
  const bulk = bulkMaxUsd == null ? selectable : selectable.filter((r) => (r.valueUsd ?? 0) < bulkMaxUsd)
  const selCount = selectable.filter((r) => selected.has(r.address)).length
  const bulkCount = bulk.filter((r) => selected.has(r.address)).length
  const head: boolean | 'indeterminate' = selCount === 0 ? false : bulk.length && bulkCount === bulk.length && selCount === bulkCount ? true : 'indeterminate'

  const toggle = (addr: string) => {
    const next = new Set(selected)
    if (next.has(addr)) next.delete(addr)
    else next.add(addr)
    onChange(next)
  }
  const toggleAll = () => {
    const next = new Set(selected)
    if (head === true) bulk.forEach((r) => next.delete(r.address))
    else bulk.forEach((r) => next.add(r.address))
    onChange(next)
  }

  return (
    <div className="panel overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line px-4 py-2.5">
        <Search size={14} className="text-faint" />
        <input
          className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
          placeholder="Search token, mint or wallet"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <span className="num text-xs text-faint">
          {selCount}/{selectable.length} selected
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-2xs uppercase tracking-wider text-faint">
              <th className="w-10 py-2.5 pl-4">
                <Checkbox checked={head} onChange={toggleAll} disabled={!bulk.length} label={bulkMaxUsd == null ? 'Select all eligible' : 'Select all junk (skips anything with real value)'} />
              </th>
              <th className="py-2.5 font-medium">
                <SortHead k="name" sort={sort} setSort={setSort}>Asset</SortHead>
              </th>
              {showWallet && <th className="py-2.5 font-medium">Wallet</th>}
              <th className="py-2.5 text-right font-medium">
                <SortHead k="amount" sort={sort} setSort={setSort}>Balance</SortHead>
              </th>
              <th className="py-2.5 text-right font-medium">
                <SortHead k="value" sort={sort} setSort={setSort}>Value</SortHead>
              </th>
              <th className="py-2.5 text-right font-medium">
                <SortHead k="rent" sort={sort} setSort={setSort}>Rent</SortHead>
              </th>
              <th className="py-2.5 pr-4 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody>
            {loading &&
              !rows.length &&
              Array.from({ length: 5 }).map((_, i) => (
                <tr key={i} className="border-b border-line">
                  <td className="py-3 pl-4" colSpan={showWallet ? 7 : 6}>
                    <Skeleton className="h-5 w-full" />
                  </td>
                </tr>
              ))}
            {!loading && !view.length && (
              <tr>
                <td colSpan={showWallet ? 7 : 6} className="px-4 py-10 text-center text-sm text-muted">
                  {q ? 'No matches.' : emptyText}
                </td>
              </tr>
            )}
            {view.map((r) => {
              const e = eligibility(r)
              const busy = inFlight?.has(r.address)
              const keep = isGuarded(r)
              const disabled = e.status === 'blocked' || busy || keep
              const on = selected.has(r.address)
              return (
                <tr
                  key={r.address}
                  onClick={() => !disabled && toggle(r.address)}
                  className={cx('table-row group', disabled && !keep ? 'opacity-55' : !disabled && 'cursor-pointer', on && !disabled && 'bg-accent-soft/40')}
                >
                  <td className="py-2.5 pl-4">
                    <Checkbox checked={on && !disabled} disabled={disabled} onChange={() => toggle(r.address)} label={`Select ${assetName(r)}`} />
                  </td>
                  <td className="py-2.5">
                    <div className="flex items-center gap-2.5">
                      <TokenIcon src={metaIcons(r.meta)} mint={r.mint} label={assetName(r)} size={26} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 truncate text-[13px]">
                          {assetName(r)}
                          {r.program === 'token2022' && <Badge>2022</Badge>}
                          {r.assetClass === 'pnft' && <Badge tone="info">pNFT</Badge>}
                          {r.amountRaw > 0n && (
                            <Tip content={keep ? 'Protected: never burned or converted. Click to unprotect.' : 'Protect: never burn or convert this token.'}>
                              <button
                                type="button"
                                aria-label={keep ? `Unprotect ${assetName(r)}` : `Protect ${assetName(r)}`}
                                aria-pressed={keep}
                                onClick={(ev) => {
                                  ev.stopPropagation()
                                  if (!keep && on) toggle(r.address)
                                  toggleProtected(r.mint)
                                }}
                                className={cx('pointer-events-auto rounded p-0.5 transition', keep ? 'text-accent' : 'text-faint opacity-0 group-hover:opacity-100 hover:text-fg focus:opacity-100')}
                              >
                                {keep ? <ShieldCheck size={12} /> : <Shield size={12} />}
                              </button>
                            </Tip>
                          )}
                        </div>
                        <div className="truncate font-mono text-2xs text-faint">{r.meta?.name && r.meta.symbol ? r.meta.name : shortAddress(r.mint)}</div>
                      </div>
                    </div>
                  </td>
                  {showWallet && <td className="py-2.5 text-xs text-muted">{names.get(r.owner) ?? shortAddress(r.owner)}</td>}
                  <td className="num py-2.5 text-right text-[13px]">{r.amountRaw === 0n ? <span className="text-faint">0</span> : formatAmount(r.uiAmount)}</td>
                  <td className="num py-2.5 text-right text-[13px] text-muted">{r.amountRaw === 0n ? '—' : formatFiat(r.valueUsd)}</td>
                  <td className="num py-2.5 text-right text-[13px]">{formatSol(rentOf(r))}</td>
                  <td className="py-2.5 pr-4 text-right">{busy ? <Badge tone="accent">In progress</Badge> : keep ? <Badge tone="accent">Protected</Badge> : <EligibilityBadge e={e} />}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
