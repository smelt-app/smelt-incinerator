import * as RCheckbox from '@radix-ui/react-checkbox'
import * as RTooltip from '@radix-ui/react-tooltip'
import { Check, Copy, ExternalLink, Minus } from 'lucide-react'
import { forwardRef, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { EXPLORER_NAME, solscanAccount } from '../config/env'
import { shortAddress } from '../lib/format'
import { iconCandidates, isSolMint } from '../lib/tokenIcon'
import { cx } from './cx'


type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline'
type Size = 'sm' | 'md' | 'lg'

const VARIANTS: Record<Variant, string> = {
  primary: 'btn-glow text-accent-fg font-semibold hover:brightness-105 active:scale-[0.98]',
  secondary: 'bg-raised text-fg border border-line-strong hover:bg-hover hover:border-accent/30',
  outline: 'border border-line text-fg hover:bg-hover hover:border-line-strong',
  ghost: 'text-muted hover:text-fg hover:bg-hover',
  danger: 'bg-danger/12 text-danger border border-danger/25 hover:bg-danger/18',
}
const SIZES: Record<Size, string> = {
  sm: 'h-7.5 px-3 text-xs gap-1.5 rounded-full',
  md: 'h-9.5 px-4 text-sm gap-2 rounded-full',
  lg: 'h-12 px-6 text-[15px] gap-2.5 rounded-full',
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  loading?: boolean
  icon?: ReactNode
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, icon, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cx(
        'inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap transition-all duration-150 disabled:pointer-events-none disabled:opacity-40',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner /> : icon}
      {children}
    </button>
  )
})

export function Spinner({ className }: { className?: string }) {
  return <span className={cx('inline-block size-3.5 animate-spin rounded-full border-[1.5px] border-current border-r-transparent', className)} aria-hidden />
}

type Tone = 'neutral' | 'accent' | 'ok' | 'warn' | 'danger' | 'info'
const TONES: Record<Tone, string> = {
  neutral: 'bg-raised text-muted border-line',
  accent: 'bg-accent-soft text-accent border-accent/25',
  ok: 'bg-ok/10 text-ok border-ok/20',
  warn: 'bg-warn/10 text-warn border-warn/20',
  danger: 'bg-danger/10 text-danger border-danger/20',
  info: 'bg-info/10 text-info border-info/20',
}

export function Badge({ tone = 'neutral', children, className, dot }: { tone?: Tone; children: ReactNode; className?: string; dot?: boolean }) {
  return (
    <span className={cx('inline-flex h-5 items-center gap-1 whitespace-nowrap rounded-full border px-2 text-2xs font-medium', TONES[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  )
}

export function Checkbox({
  checked,
  onChange,
  disabled,
  label,
  className,
}: {
  checked: boolean | 'indeterminate'
  onChange: (v: boolean) => void
  disabled?: boolean
  label?: string
  className?: string
}) {
  return (
    <RCheckbox.Root
      checked={checked}
      onCheckedChange={(v) => onChange(v === true)}
      disabled={disabled}
      aria-label={label}
      onClick={(e) => e.stopPropagation()}
      className={cx(
        'flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-line-strong bg-bg transition-colors hover:border-muted disabled:opacity-30 data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=indeterminate]:border-accent data-[state=indeterminate]:bg-accent',
        className,
      )}
    >
      <RCheckbox.Indicator className="text-accent-fg">
        {checked === 'indeterminate' ? <Minus size={11} strokeWidth={3} /> : <Check size={11} strokeWidth={3} />}
      </RCheckbox.Indicator>
    </RCheckbox.Root>
  )
}

export function Tip({ content, children, side = 'top' }: { content: ReactNode; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <RTooltip.Root delayDuration={250}>
      <RTooltip.Trigger asChild>{children}</RTooltip.Trigger>
      <RTooltip.Portal>
        <RTooltip.Content
          side={side}
          sideOffset={6}
          className="z-50 max-w-72 animate-fade-in rounded-md border border-line-strong bg-raised px-2.5 py-1.5 text-xs leading-relaxed text-fg shadow-lg shadow-black/30"
        >
          {content}
        </RTooltip.Content>
      </RTooltip.Portal>
    </RTooltip.Root>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('skeleton', className)} aria-hidden />
}

export function EmptyState({ icon, title, body, action, className }: { icon: ReactNode; title: string; body: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-col items-center px-6 py-14 text-center', className)}>
      <div className="mb-4 flex size-12 items-center justify-center rounded-full border border-accent/20 bg-accent-soft text-accent shadow-[0_0_30px_-6px_var(--glow)]">{icon}</div>
      <h3 className="text-base font-semibold text-fg">{title}</h3>
      <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-muted">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

export function ErrorNote({ title = 'Something went wrong', message, action }: { title?: string; message: string; action?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-md border border-danger/25 bg-danger/6 px-3.5 py-3 text-sm">
      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-danger" />
      <div className="min-w-0 flex-1">
        <div className="font-medium text-fg">{title}</div>
        <div className="mt-0.5 text-muted">{message}</div>
      </div>
      {action}
    </div>
  )
}

export function Note({ tone = 'info', children, className }: { tone?: 'info' | 'warn' | 'accent'; children: ReactNode; className?: string }) {
  const c = tone === 'warn' ? 'border-warn/25 bg-warn/6' : tone === 'accent' ? 'border-accent/25 bg-accent-soft' : 'border-line bg-raised/60'
  const d = tone === 'warn' ? 'bg-warn' : tone === 'accent' ? 'bg-accent' : 'bg-info'
  return (
    <div className={cx('flex gap-3 rounded-md border px-3.5 py-3 text-sm leading-relaxed text-muted', c, className)}>
      <span className={cx('mt-2 size-1.5 shrink-0 rounded-full', d)} />
      <div className="min-w-0">{children}</div>
    </div>
  )
}

export function Address({ address, chars = 4, link = true, className }: { address: string; chars?: number; link?: boolean; className?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <span className={cx('group/addr inline-flex items-center gap-1 font-mono text-xs text-muted', className)}>
      <span>{shortAddress(address, chars)}</span>
      <button
        type="button"
        aria-label="Copy address"
        onClick={(e) => {
          e.stopPropagation()
          void navigator.clipboard.writeText(address).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1200)
          })
        }}
        className="rounded p-0.5 text-faint opacity-0 transition hover:text-fg group-hover/addr:opacity-100 focus-visible:opacity-100"
      >
        {copied ? <Check size={11} /> : <Copy size={11} />}
      </button>
      {link && (
        <a
          href={solscanAccount(address)}
          target="_blank"
          rel="noreferrer noopener"
          onClick={(e) => e.stopPropagation()}
          aria-label={`View on ${EXPLORER_NAME}`}
          className="rounded p-0.5 text-faint opacity-0 transition hover:text-fg group-hover/addr:opacity-100 focus-visible:opacity-100"
        >
          <ExternalLink size={11} />
        </a>
      )}
    </span>
  )
}

/** The Solana logomark on a black disc, as wallets and explorers show SOL. */
export function SolIcon({ size = 28, className }: { size?: number; className?: string }) {
  const id = 'sol' + useId().replace(/[^\w-]/g, '')
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} role="img" aria-label="SOL" className={cx('shrink-0', className)}>
      <defs>
        <linearGradient id={id} x1="360.9" y1="351.5" x2="141.2" y2="-69.3" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#00FFA3" />
          <stop offset="1" stopColor="#DC1FFF" />
        </linearGradient>
      </defs>
      <circle cx="32" cy="32" r="32" fill="#000" />
      <g transform="translate(15.5 19) scale(0.083)" fill={`url(#${id})`}>
        <path d="M64.6 237.9c2.4-2.4 5.7-3.8 9.2-3.8h317.4c5.8 0 8.7 7 4.6 11.1l-62.7 62.7c-2.4 2.4-5.7 3.8-9.2 3.8H6.5c-5.8 0-8.7-7-4.6-11.1l62.7-62.7z" />
        <path d="M64.6 3.8C67.1 1.4 70.4 0 73.8 0h317.4c5.8 0 8.7 7 4.6 11.1l-62.7 62.7c-2.4 2.4-5.7 3.8-9.2 3.8H6.5c-5.8 0-8.7-7-4.6-11.1L64.6 3.8z" />
        <path d="M333.1 120.1c-2.4-2.4-5.7-3.8-9.2-3.8H6.5c-5.8 0-8.7 7-4.6 11.1l62.7 62.7c2.4 2.4 5.7 3.8 9.2 3.8h317.4c5.8 0 8.7-7 4.6-11.1l-62.7-62.7z" />
      </g>
    </svg>
  )
}

/**
 * A token's logo. SOL and wSOL get the Solana mark; anything else tries each image
 * URL in turn (CDN copy, Jupiter, raw metadata, other IPFS gateways) before falling
 * back to its letters.
 */
const ICON_TIMEOUT_MS = 6000

export function TokenIcon({
  src,
  mint,
  label,
  size = 28,
  className,
}: {
  src: string | null | undefined | (string | null | undefined)[]
  mint?: string
  label: string
  size?: number
  className?: string
}) {
  const urls = iconCandidates(Array.isArray(src) ? src : [src])
  const key = urls.join('|')
  const [state, setState] = useState({ key, tried: 0, loaded: false })
  const cur = state.key === key ? state : { key, tried: 0, loaded: false }
  const url = isSolMint(mint) ? undefined : urls[cur.tried]
  const next = () => setState({ key, tried: cur.tried + 1, loaded: false })
  // A dead IPFS host can hang instead of failing: give each image a few seconds, then try the next.
  useEffect(() => {
    if (!url || cur.loaded) return
    const t = setTimeout(() => setState((s) => (s.key === key && s.tried === cur.tried && !s.loaded ? { ...s, tried: s.tried + 1 } : s)), ICON_TIMEOUT_MS)
    return () => clearTimeout(t)
  }, [url, key, cur.tried, cur.loaded])
  if (isSolMint(mint)) return <SolIcon size={size} className={cx('rounded-full ring-1 ring-white/10', className)} />
  const letter = (label || '?').replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase() || '?'
  return (
    <span
      style={{ width: size, height: size, fontSize: size * 0.34 }}
      className={cx('relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-raised font-medium text-muted', className)}
    >
      {!cur.loaded && letter}
      {url && (
        <img
          key={url}
          src={url}
          alt=""
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setState({ key, tried: cur.tried, loaded: true })}
          onError={next}
          className={cx('absolute inset-0 size-full object-cover', !cur.loaded && 'opacity-0')}
        />
      )}
    </span>
  )
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  size = 'md',
  className,
}: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: ReactNode; count?: number }[]
  size?: 'sm' | 'md'
  className?: string
}) {
  return (
    <div role="tablist" className={cx('inline-flex rounded-full border border-line bg-surface p-0.5', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          type="button"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'inline-flex items-center gap-1.5 rounded-full font-medium transition-all',
            size === 'sm' ? 'h-6 px-2.5 text-xs' : 'h-8 px-3.5 text-xs',
            value === o.value ? 'bg-fg text-bg' : 'text-muted hover:text-fg',
          )}
        >
          {o.label}
          {o.count != null && <span className={cx('num text-2xs', value === o.value ? 'opacity-60' : 'text-faint')}>{o.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function PageHeader({ title, description, actions, eyebrow }: { title: string; description?: ReactNode; actions?: ReactNode; eyebrow?: string }) {
  return (
    <div className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <div className="mb-3 inline-flex rounded-full border border-accent/25 bg-accent-soft px-2.5 py-0.5 text-2xs font-medium text-accent">{eyebrow}</div>}
        <h1 className="glow-text text-3xl font-semibold tracking-[-0.03em] text-fg sm:text-4xl">{title}</h1>
        {description && <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function SectionTitle({ children, aside, className }: { children: ReactNode; aside?: ReactNode; className?: string }) {
  return (
    <div className={cx('mb-3 flex items-center justify-between gap-3', className)}>
      <h2 className="text-sm font-medium text-fg">{children}</h2>
      {aside}
    </div>
  )
}

/** A label/value pair. The workhorse of every summary strip. */
export function Metric({
  label,
  value,
  sub,
  tip,
  loading,
  emphasis,
  className,
}: {
  label: string
  value: ReactNode
  sub?: ReactNode
  tip?: ReactNode
  loading?: boolean
  emphasis?: boolean
  className?: string
}) {
  const labelEl = <div className={cx('eyebrow', tip && 'cursor-help underline decoration-line-strong decoration-dotted underline-offset-4')}>{label}</div>
  return (
    <div className={cx('min-w-0', className)}>
      {tip ? <Tip content={tip}>{labelEl}</Tip> : labelEl}
      {loading ? (
        <Skeleton className="mt-2 h-6 w-24" />
      ) : (
        <div className={cx('num mt-1.5 truncate', emphasis ? 'glow-text text-2xl font-semibold text-accent' : 'text-lg text-fg')}>{value}</div>
      )}
      {sub && !loading && <div className="mt-0.5 truncate text-xs text-faint">{sub}</div>}
    </div>
  )
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line bg-raised px-1 font-mono text-2xs text-faint">{children}</kbd>
}

/**
 * Counts from the previous value to the new one. Used for figures that change
 * after something confirms, so the change is visible. Respects reduced motion.
 */
export function CountUp({ value, format, duration = 900, className }: { value: number; format: (n: number) => string; duration?: number; className?: string }) {
  const [shown, setShown] = useState(value)
  const from = useRef(value)
  useEffect(() => {
    const start = from.current
    if (start === value || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      from.current = value
      const id = requestAnimationFrame(() => setShown(value))
      return () => cancelAnimationFrame(id)
    }
    const t0 = performance.now()
    let raf = 0
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / duration)
      const eased = 1 - Math.pow(1 - p, 4)
      setShown(start + (value - start) * eased)
      if (p < 1) raf = requestAnimationFrame(tick)
      else from.current = value
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value, duration])
  return <span className={className}>{format(shown)}</span>
}

/** On/off switch. */
export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={cx('relative h-6 w-11 shrink-0 rounded-full border transition', on ? 'border-accent bg-accent shadow-[0_0_16px_var(--glow)]' : 'border-line-strong bg-hover')}
    >
      <span className={cx('absolute top-0.5 size-4.5 rounded-full transition-all', on ? 'left-[22px] bg-accent-fg' : 'left-0.5 bg-muted')} />
    </button>
  )
}
