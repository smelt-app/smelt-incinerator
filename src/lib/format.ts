export const LAMPORTS_PER_SOL = 1_000_000_000

export function lamportsToSol(lamports: number): number {
  return lamports / LAMPORTS_PER_SOL
}

/** SOL with sensible precision: small amounts keep more digits. */
export function formatSol(lamports: number, opts: { sign?: boolean; unmasked?: boolean } = {}): string {
  if (masked && !opts.unmasked) return '••••'
  const sol = lamportsToSol(lamports)
  const abs = Math.abs(sol)
  const digits = abs === 0 ? 2 : abs < 0.001 ? 6 : abs < 0.1 ? 5 : abs < 1 ? 4 : abs < 1000 ? 3 : 2
  const s = abs.toLocaleString('en-US', { minimumFractionDigits: Math.min(digits, 2), maximumFractionDigits: digits })
  const sign = sol < 0 ? '−' : opts.sign && sol > 0 ? '+' : ''
  return `${sign}${s}`
}

let displayMode: 'USD' | 'SOL' = 'USD'
let solPriceUsd: number | null = null
let masked = false

/** Values are always computed in USD; this only changes how they are shown. */
export function setDisplay(mode: 'USD' | 'SOL', solPrice: number | null, hide: boolean) {
  displayMode = mode
  solPriceUsd = solPrice
  masked = hide
}

export function isMasked(): boolean {
  return masked
}

export function formatFiat(usd: number | null | undefined, opts: { compact?: boolean; unmasked?: boolean } = {}): string {
  if (usd == null || !Number.isFinite(usd)) return '—'
  if (masked && !opts.unmasked) return '••••'
  if (displayMode === 'SOL' && solPriceUsd) return `◎${formatSol((usd / solPriceUsd) * LAMPORTS_PER_SOL, { unmasked: true })}`
  const abs = Math.abs(usd)
  if (abs > 0 && abs < 0.01) return '<$0.01'
  return usd.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: opts.compact && abs >= 100_000 ? 'compact' : 'standard',
    maximumFractionDigits: abs >= 1000 ? 0 : 2,
  })
}

/** A unit price: memecoins cost fractions of a cent, so keep three significant digits instead of "<$0.01". */
export function formatPrice(usd: number | null | undefined): string {
  if (usd == null || !Number.isFinite(usd)) return '—'
  if (displayMode === 'SOL' || Math.abs(usd) >= 0.01 || usd === 0) return formatFiat(usd, { unmasked: true })
  return `$${Number(usd.toPrecision(3)).toLocaleString('en-US', { maximumSignificantDigits: 3, maximumFractionDigits: 20 })}`
}

export function formatAmount(n: number, opts: { unmasked?: boolean } = {}): string {
  if (!Number.isFinite(n)) return '—'
  if (masked && !opts.unmasked) return '••••'
  const abs = Math.abs(n)
  if (abs === 0) return '0'
  if (abs < 0.0001) return n.toExponential(2)
  if (abs >= 1_000_000) return n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 2 })
  return n.toLocaleString('en-US', { maximumFractionDigits: abs < 1 ? 6 : abs < 1000 ? 4 : 2 })
}

export function shortAddress(address: string, chars = 4): string {
  if (address.length <= chars * 2 + 1) return address
  return `${address.slice(0, chars)}…${address.slice(-chars)}`
}

export function timeAgo(ts: number, now = Date.now()): string {
  const s = Math.round((now - ts) / 1000)
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.round(h / 24)
  if (d < 30) return `${d}d ago`
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

export function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function pluralize(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
}
