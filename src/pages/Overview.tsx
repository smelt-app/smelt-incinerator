import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Eye, History, Info, KeyRound, Plug, RefreshCw, Sparkles } from 'lucide-react'
import { usePortfolio } from '../hooks/usePortfolio'
import { useWallets } from '../store/wallets'
import { useScans } from '../store/scans'
import { confirmedRecovery, useActivity } from '../store/activity'
import { Button, CountUp, EmptyState, ErrorNote, Skeleton, Tip } from '../components/ui'
import { cx } from '../components/cx'
import { formatFiat, formatSol } from '../lib/format'
import { ValueChart } from '../features/overview/ValueChart'
import { Allocation } from '../features/overview/Allocation'
import { Holdings } from '../features/overview/Holdings'
import { WalletTable } from '../features/wallets/WalletTable'
import { ActivityList } from '../features/activity/ActivityList'
import { AddWalletDialog } from '../features/wallets/AddWalletDialog'
import { useIsPublicRpc } from '../hooks/useRpcInfo'

function Onboarding() {
  const [tab, setTab] = useState<'connect' | 'keystore' | 'watch' | null>(null)
  const options = [
    { k: 'connect' as const, icon: Plug, title: 'Connect a wallet', body: 'Phantom, Solflare, Backpack and other extensions. Signing stays in the extension.' },
    { k: 'keystore' as const, icon: KeyRound, title: 'Import keystores', body: 'CLI keypairs or secret keys, encrypted and kept only in this browser.' },
    { k: 'watch' as const, icon: Eye, title: 'Watch addresses', body: 'Track any public address. Watch-only wallets can never sign.' },
  ]
  return (
    <div className="mx-auto max-w-4xl pt-4 text-center sm:pt-14">
      <img src="/logo.png" alt="" className="mx-auto size-24 animate-flicker drop-shadow-[0_0_40px_var(--glow)]" />
      <h1 className="mt-6 text-4xl font-semibold leading-[1.05] tracking-[-0.04em] sm:text-6xl">
        <span className="glow-text">Burn the clutter.</span>
        <br />
        <span className="text-gradient">Keep the SOL.</span>
      </h1>
      <p className="mx-auto mt-5 max-w-xl text-base leading-relaxed text-muted">
        Every Solana wallet in one place. Claim the rent locked in empty accounts, burn what you don't want and turn dust into SOL. Everything is simulated before you sign.
      </p>
      <div className="stagger mt-10 grid gap-3 text-left sm:grid-cols-3">
        {options.map((o) => (
          <button key={o.k} onClick={() => setTab(o.k)} className="panel group p-5 text-left transition duration-300 hover:-translate-y-0.5 hover:border-accent/30 hover:shadow-[0_20px_50px_-20px_var(--glow)]">
            <span className="flex size-9 items-center justify-center rounded-full border border-accent/20 bg-accent-soft text-accent">
              <o.icon size={16} />
            </span>
            <div className="mt-4 text-[15px] font-semibold">{o.title}</div>
            <div className="mt-1 text-xs leading-relaxed text-muted">{o.body}</div>
            <div className="mt-4 flex items-center gap-1 text-xs font-medium text-faint transition group-hover:text-accent">
              Add <ArrowRight size={12} className="transition group-hover:translate-x-0.5" />
            </div>
          </button>
        ))}
      </div>
      <p className="mt-8 text-xs text-faint">No sign-up, no login. Keys never leave this browser.</p>
      {tab && <AddWalletDialog key={tab} open onOpenChange={() => setTab(null)} initialTab={tab} />}
    </div>
  )
}

function Stat({ label, value, sub, tip, loading }: { label: string; value: string | number; sub?: string; tip?: string; loading?: boolean }) {
  const body = (
    <div className="min-w-0 px-5 py-4">
      <div className={cx('eyebrow', tip && 'cursor-help')}>{label}</div>
      {loading ? <Skeleton className="mt-2 h-6 w-20" /> : <div className="num mt-1.5 truncate text-xl text-fg">{value}</div>}
      {sub && !loading && <div className="mt-0.5 truncate text-xs text-faint">{sub}</div>}
    </div>
  )
  return tip ? <Tip content={tip}>{body}</Tip> : body
}

export default function Overview() {
  const p = usePortfolio()
  const walletCount = useWallets((s) => s.wallets.length)
  const entries = useActivity((s) => s.entries)
  const pricing = useScans((s) => s.pricing)
  const publicRpc = useIsPublicRpc()
  const addresses = useMemo(() => p.wallets.map((v) => v.wallet.address), [p.wallets])
  const names = useMemo(() => new Map(p.wallets.map((v) => [v.wallet.address, v.wallet.name])), [p.wallets])
  const scoped = useMemo(() => new Set(addresses), [addresses])
  const recent = entries.filter((e) => scoped.has(e.wallet)).slice(0, 6)
  const recovered = confirmedRecovery(entries, scoped)

  if (!walletCount) return <Onboarding />

  const t = p.totals
  // A failed rescan matters even with an older scan on screen: its numbers may be stale.
  const failed = p.wallets.filter((v) => v.error)
  const first = p.loading && !p.scans.length
  // Only wallets that can sign can claim: watch-only balances are shown, never offered.
  const claimTotals = p.signingTotals
  const claimable = claimTotals.recoverableNowLamports

  return (
    <div className="stagger">
      {/* Hero: what you have, and what you can take back right now */}
      <section className="mb-8 grid gap-5 lg:grid-cols-[1fr_400px] lg:items-stretch">
        <div className="flex flex-col justify-end py-2">
          <div className="flex items-center gap-2">
            <span className="eyebrow">Portfolio value</span>
            {pricing && <span className="text-2xs text-faint">· pricing tokens…</span>}
          </div>
          <div className="num glow-text mt-3 text-5xl font-semibold leading-none tracking-[-0.04em] sm:text-6xl">
            {first || (pricing && p.totalUsd == null) ? <Skeleton className="h-14 w-64" /> : p.totalUsd != null ? <CountUp value={p.totalUsd} format={(n) => formatFiat(n)} /> : "—"}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted">
            <span>
              <span className="num text-fg">{formatSol(t.solLamports)}</span> SOL · {p.wallets.length} wallet{p.wallets.length === 1 ? '' : 's'}
            </span>
            {p.solPriceUsd != null && <span className="num text-faint">SOL {formatFiat(p.solPriceUsd, { unmasked: true })}</span>}
            <button
              onClick={() => void useScans.getState().scan(addresses)}
              disabled={p.scanning}
              className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs text-muted transition hover:border-line-strong hover:text-fg disabled:opacity-50"
            >
              <RefreshCw size={11} className={p.scanning ? 'animate-spin' : ''} />
              {p.scanning ? 'Scanning' : 'Rescan'}
            </button>
            {(publicRpc || p.pricingError) && (
              <Tip
                content={
                  p.pricingError
                    ? `Prices are unavailable right now (${p.pricingError}). Balances are exact; values fill in on the next scan.`
                    : 'Scans use the public Solana RPC: slow, rate-limited and without an NFT index. Set RPC_URL on the server or add your own RPC in Settings.'
                }
              >
                <span className="inline-flex cursor-help items-center gap-1 rounded-full border border-warn/25 bg-warn/8 px-2.5 py-1 text-xs text-warn">
                  <Info size={11} /> {p.pricingError ? 'No prices' : 'Public RPC'}
                </span>
              </Tip>
            )}
          </div>
        </div>

        {/* Claim card */}
        <div className="panel relative overflow-hidden p-6">
          <div className="pointer-events-none absolute -right-16 -top-16 size-56 rounded-full bg-accent/15 blur-3xl" />
          <div className="relative">
            <div className="eyebrow">Claimable now</div>
            <div className="num text-gradient mt-2 text-4xl font-semibold tracking-tight">
              {first ? <Skeleton className="h-10 w-40" /> : <CountUp value={claimable} format={(n) => `${formatSol(Math.round(n))} SOL`} />}
            </div>
            <div className="mt-1 text-sm text-muted">
              {claimTotals.emptyAccounts} empty account{claimTotals.emptyAccounts === 1 ? '' : 's'}
              {claimTotals.recoverableAfterRemovalLamports > 0 && <span className="text-faint"> · +{formatSol(claimTotals.recoverableAfterRemovalLamports)} after burning</span>}
            </div>
            <div className="mt-6 flex gap-2">
              <Link to="/cleanup" className="flex-1">
                <Button variant="primary" size="lg" className="w-full" icon={<Sparkles size={15} />}>
                  Full sweep
                </Button>
              </Link>
              <Link to="/rent">
                <Button size="lg" disabled={claimable <= 0}>
                  Claim rent
                </Button>
              </Link>
            </div>
            <div className="mt-2.5 text-2xs text-faint">Full sweep claims this rent too, and also converts dust, burns junk and revokes risky approvals.</div>
          </div>
        </div>
      </section>

      {failed.length > 0 && (
        <div className="mb-6">
          <ErrorNote
            title={`${failed.length} wallet${failed.length === 1 ? '' : 's'} could not be scanned`}
            message={failed[0].error ?? ''}
            action={
              <Button size="sm" onClick={() => void useScans.getState().scan(failed.map((f) => f.wallet.address))}>
                Retry
              </Button>
            }
          />
        </div>
      )}

      {/* Stat strip */}
      <section className="panel mb-8 grid grid-cols-2 divide-line sm:grid-cols-4 sm:divide-x [&>*:nth-child(n+3)]:border-t [&>*:nth-child(n+3)]:border-line sm:[&>*:nth-child(n+3)]:border-t-0">
        <Stat label="Tokens" value={t.tokenCount} loading={first} />
        <Stat label="NFTs" value={t.nftCount + t.cnftCount} sub={t.cnftCount ? `${t.cnftCount} compressed` : undefined} loading={first} />
        <Stat label="Dust" value={formatFiat(t.dustUsd)} sub={`${t.dustCount} small balances`} loading={first} />
        <Stat label="Claimed" value={`${formatSol(recovered)} SOL`} sub="confirmed on-chain" tip="SOL returned by confirmed closures made with this app." />
      </section>

      <section className="mb-10 grid gap-4 lg:grid-cols-[1fr_320px]">
        <ValueChart wallets={addresses} />
        <Allocation scans={p.scans} solPriceUsd={p.solPriceUsd} loading={p.loading} />
      </section>

      <section className="mb-10">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold tracking-tight">Holdings</h2>
          <span className="text-xs text-faint">
            across {p.wallets.length} wallet{p.wallets.length === 1 ? '' : 's'}
            {p.wallets.length > 1 ? ' · click a token for the split' : ''}
          </span>
        </div>
        <Holdings scans={p.scans} solPriceUsd={p.solPriceUsd} loading={p.loading} names={names} limit={12} />
      </section>

      <section className="mb-10">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold tracking-tight">Wallets</h2>
          <Link to="/wallets" className="text-xs text-muted hover:text-fg">
            Manage
          </Link>
        </div>
        <WalletTable views={p.wallets} />
      </section>

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold tracking-tight">Recent activity</h2>
          <Link to="/activity" className="text-xs text-muted hover:text-fg">
            All activity
          </Link>
        </div>
        <div className="panel">
          {recent.length ? (
            <ActivityList entries={recent} names={names} />
          ) : (
            <EmptyState icon={<History size={18} />} title="Nothing yet" body="Claims, burns and swaps show up here once they confirm on-chain." />
          )}
        </div>
      </section>
    </div>
  )
}
