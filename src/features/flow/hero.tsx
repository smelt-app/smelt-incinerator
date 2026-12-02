import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { Segmented } from '../../components/ui'
import { cx } from '../../components/cx'
import type { WalletView } from '../../hooks/usePortfolio'
import { WalletChips } from './WalletChips'
import type { WalletScopeState } from './useWalletScope'

/** Centered page intro shared by the action pages: pill, glowing title, one line of copy. */
export function Hero({ pill, title, body, children }: { pill: string; title: string; body: ReactNode; children?: ReactNode }) {
  return (
    <section className="stagger flex flex-col items-center pt-2 text-center">
      <div className="inline-flex rounded-full border border-accent/25 bg-accent-soft px-3 py-1 text-xs font-medium text-accent">{pill}</div>
      <h1 className="glow-text mt-4 text-4xl font-semibold tracking-[-0.04em] sm:text-5xl">{title}</h1>
      <p className="mt-3 max-w-md text-[15px] leading-relaxed text-muted">{body}</p>
      {children}
    </section>
  )
}

/** The one big number on an action page. */
export function BigNumber({ children, unit }: { children: ReactNode; unit?: ReactNode }) {
  return (
    <>
      <div className="num text-gradient mt-8 text-6xl font-semibold leading-none tracking-[-0.04em] sm:text-7xl" style={{ filter: 'drop-shadow(0 0 32px var(--glow))' }}>
        {children}
      </div>
      {unit && <div className="mt-2 text-lg text-muted">{unit}</div>}
    </>
  )
}

/** Detail that stays out of the way until asked for. */
export function Disclosure({ label, count, children, className }: { label: string; count?: number; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <section className={cx('mt-6', className)}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between rounded-xl border border-line px-5 py-3.5 text-sm text-muted transition hover:border-line-strong hover:text-fg"
        aria-expanded={open}
      >
        <span>
          {label} {count != null && <span className="num text-faint">({count})</span>}
        </span>
        <ChevronDown size={15} className={cx('transition', open && 'rotate-180')} />
      </button>
      {open && <div className="mt-3 animate-rise">{children}</div>}
    </section>
  )
}

export function WalletScope({
  signing,
  scope,
  metric,
  onChange,
}: {
  signing: WalletView[]
  scope: WalletScopeState
  metric?: (v: WalletView) => number | null
  onChange?: () => void
}) {
  if (signing.length < 2) return null
  return (
    <>
      <Segmented
        className="mt-7"
        value={scope.mode}
        onChange={(v) => {
          scope.setMode(v)
          if (v === 'pick' && !scope.picked.length) scope.setPicked(signing.map((s) => s.wallet.address))
          onChange?.()
        }}
        options={[
          { value: 'all', label: 'All wallets', count: signing.length },
          { value: 'pick', label: 'Choose wallets' },
        ]}
      />
      {scope.mode === 'pick' && (
        <WalletChips
          className="mt-4"
          wallets={signing}
          selected={scope.picked}
          onChange={(next) => {
            scope.setPicked(next)
            onChange?.()
          }}
          metric={metric}
        />
      )}
    </>
  )
}
