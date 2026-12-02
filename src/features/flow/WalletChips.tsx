import { Check } from 'lucide-react'
import { cx } from '../../components/cx'
import { formatSol } from '../../lib/format'
import type { WalletView } from '../../hooks/usePortfolio'

/** Toggleable wallet pills with an optional per-wallet amount (lamports). */
export function WalletChips({
  wallets,
  selected,
  onChange,
  metric,
  className,
}: {
  wallets: WalletView[]
  selected: string[]
  onChange: (next: string[]) => void
  metric?: (v: WalletView) => number | null
  className?: string
}) {
  const set = new Set(selected)
  return (
    <div className={cx('flex max-w-2xl flex-wrap justify-center gap-2', className)}>
      {wallets.map((v) => {
        const on = set.has(v.wallet.address)
        const m = metric?.(v)
        return (
          <button
            key={v.wallet.address}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? selected.filter((a) => a !== v.wallet.address) : [...selected, v.wallet.address])}
            className={cx(
              'inline-flex h-8 items-center gap-2 rounded-full border px-3 text-xs transition',
              on ? 'border-accent/40 bg-accent-soft text-fg' : 'border-line text-muted hover:border-line-strong hover:text-fg',
            )}
          >
            <span className={cx('flex size-3.5 items-center justify-center rounded-full border', on ? 'border-accent bg-accent text-accent-fg' : 'border-line-strong')}>
              {on && <Check size={9} strokeWidth={3.5} />}
            </span>
            {v.wallet.name}
            {m != null && <span className="num text-faint">{formatSol(m)}</span>}
          </button>
        )
      })}
    </div>
  )
}
