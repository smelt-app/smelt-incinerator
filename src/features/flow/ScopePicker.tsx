import { Eye, KeyRound, Plug } from 'lucide-react'
import type { WalletView } from '../../hooks/usePortfolio'
import { Badge, Checkbox, Segmented, Skeleton, Tip } from '../../components/ui'
import { cx } from '../../components/cx'
import { formatSol, shortAddress } from '../../lib/format'
import type { WalletKind } from '../../lib/types'

export type ScopeMode = 'all' | 'select' | 'one'

export function KindIcon({ kind, size = 13 }: { kind: WalletKind; size?: number }) {
  const Icon = kind === 'watch' ? Eye : kind === 'keystore' ? KeyRound : Plug
  const label = kind === 'watch' ? 'Watch-only: cannot sign' : kind === 'keystore' ? 'Keystore: signs locally' : 'Extension wallet'
  return (
    <Tip content={label}>
      <span className="inline-flex text-faint" aria-label={label}>
        <Icon size={size} />
      </span>
    </Tip>
  )
}

export function KindBadge({ kind }: { kind: WalletKind }) {
  if (kind === 'watch') return <Badge tone="neutral">Watch-only</Badge>
  if (kind === 'keystore') return <Badge tone="info">Keystore</Badge>
  return <Badge tone="accent">Signing</Badge>
}

/**
 * Step 1 of every multi-wallet flow: all eligible wallets, a chosen set, or one.
 * `metric` renders the per-wallet number the page cares about.
 */
export function ScopePicker({
  mode,
  onMode,
  wallets,
  selected,
  onSelected,
  metric,
  metricLabel,
}: {
  mode: ScopeMode
  onMode: (m: ScopeMode) => void
  wallets: WalletView[]
  selected: string[]
  onSelected: (s: string[]) => void
  metric: (v: WalletView) => number | null
  metricLabel: string
}) {
  const signing = wallets.filter((v) => v.wallet.kind !== 'watch')
  const watch = wallets.filter((v) => v.wallet.kind === 'watch')
  const toggle = (addr: string) => {
    if (mode === 'one') onSelected([addr])
    else onSelected(selected.includes(addr) ? selected.filter((a) => a !== addr) : [...selected, addr])
  }
  const allChecked = signing.length > 0 && signing.every((v) => selected.includes(v.wallet.address))

  return (
    <div className="panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <Segmented
          value={mode}
          onChange={(m) => {
            onMode(m)
            if (m === 'all') onSelected(signing.map((v) => v.wallet.address))
            if (m === 'one') onSelected(selected.slice(0, 1).length ? selected.slice(0, 1) : signing.slice(0, 1).map((v) => v.wallet.address))
          }}
          options={[
            { value: 'all', label: 'All wallets', count: signing.length },
            { value: 'select', label: 'Select wallets' },
            { value: 'one', label: 'One wallet' },
          ]}
        />
        {mode === 'select' && signing.length > 1 && (
          <button className="text-xs text-muted hover:text-fg" onClick={() => onSelected(allChecked ? [] : signing.map((v) => v.wallet.address))}>
            {allChecked ? 'Clear selection' : 'Select all'}
          </button>
        )}
      </div>
      <div className={cx('grid max-h-72 overflow-y-auto', mode === 'all' && 'opacity-90')}>
        {signing.map((v) => {
          const on = selected.includes(v.wallet.address)
          const value = metric(v)
          return (
            <label
              key={v.wallet.address}
              className={cx(
                'flex h-12 cursor-pointer items-center gap-3 border-b border-line px-4 transition-colors last:border-b-0 hover:bg-hover/60',
                mode === 'all' && 'pointer-events-none',
              )}
            >
              {mode === 'one' ? (
                <input type="radio" className="size-4 accent-[var(--accent)]" checked={on} onChange={() => toggle(v.wallet.address)} />
              ) : (
                <Checkbox checked={on} onChange={() => toggle(v.wallet.address)} label={`Select ${v.wallet.name}`} />
              )}
              <KindIcon kind={v.wallet.kind} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px]">{v.wallet.name}</span>
                <span className="block font-mono text-2xs text-faint">{shortAddress(v.wallet.address)}</span>
              </span>
              <span className="text-right">
                {v.scan ? (
                  <>
                    <span className="num block text-[13px]">{value == null ? '—' : formatSol(value)}</span>
                    <span className="block text-2xs text-faint">{metricLabel}</span>
                  </>
                ) : v.error ? (
                  <span className="text-xs text-danger">Scan failed</span>
                ) : (
                  <Skeleton className="h-4 w-16" />
                )}
              </span>
            </label>
          )
        })}
        {!signing.length && <div className="px-4 py-6 text-sm text-muted">No signing wallets yet. Connect an extension or import a keystore to act on wallets.</div>}
      </div>
      {watch.length > 0 && (
        <div className="flex items-center gap-2 border-t border-line px-4 py-2.5 text-xs text-faint">
          <Eye size={12} /> {watch.length} watch-only wallet{watch.length === 1 ? ' is' : 's are'} excluded because {watch.length === 1 ? 'it' : 'they'} cannot sign.
        </div>
      )}
    </div>
  )
}
