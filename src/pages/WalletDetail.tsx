import { useMemo, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, Coins, Eye, Flame, Image as ImageIcon, KeyRound, Orbit, RefreshCw, ShieldAlert, ShieldOff, Sparkles, Waves } from 'lucide-react'
import { usePortfolio } from '../hooks/usePortfolio'
import { useWallets } from '../store/wallets'
import { useScans } from '../store/scans'
import { useSession } from '../store/session'
import { usePrivacy } from '../store/privacy'
import { useSettings } from '../store/settings'
import { confirmedRecovery, useActivity } from '../store/activity'
import { Address, Badge, Button, CountUp, EmptyState, ErrorNote, Segmented, Skeleton } from '../components/ui'
import { cx } from '../components/cx'
import { KindBadge } from '../features/flow/ScopePicker'
import { UnlockDialog } from '../features/wallets/UnlockDialog'
import { ActivityList } from '../features/activity/ActivityList'
import { ValueChart } from '../features/overview/ValueChart'
import { Holdings } from '../features/overview/Holdings'
import { sweepCandidates, summarize } from '../lib/sweep'
import { analyzeAccount, SEVERITY_RANK, walletSecurityScore, type Finding } from '../lib/security'
import { assetName } from '../lib/classify'
import { formatFiat, formatSol, timeAgo } from '../lib/format'
import { env } from '../config/env'
import { WSOL_MINT } from '../store/settings'

type Tab = 'holdings' | 'nfts' | 'risks' | 'activity'

/** Everything about one wallet: value, what can be cleaned, risks, holdings and history. */
export default function WalletDetail() {
  const { address = '' } = useParams()
  const wallet = useWallets((s) => s.wallets.find((w) => w.address === address))
  const p = usePortfolio(wallet ? [address] : [])
  const unlocked = useSession((s) => s.unlocked.has(address))
  const tokens = useScans((s) => s.tokens)
  const entries = useActivity((s) => s.entries)
  const settings = useSettings()
  const privacy = usePrivacy()
  const [tab, setTab] = useState<Tab>('holdings')
  const [unlocking, setUnlocking] = useState(false)
  const v = p.wallets[0]
  const scan = v?.scan
  const t = v?.totals
  const watch = wallet?.kind === 'watch'

  const nfts = useMemo(() => (scan?.accounts ?? []).filter((a) => a.assetClass !== 'fungible' && a.assetClass !== 'native' && a.amountRaw > 0n), [scan])
  const cnfts = (scan?.compressed ?? []).filter((c) => !c.burnt)
  const walletEntries = entries.filter((e) => e.wallet === address)
  const findings = useMemo(() => {
    const out: Finding[] = []
    for (const a of scan?.accounts ?? []) out.push(...analyzeAccount(a, tokens.get(a.mint)))
    return out.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])
  }, [scan, tokens])
  // What a full sweep with the default parts would do here.
  const sweep = useMemo(() => {
    const cfg = settings.sweep
    const c = sweepCandidates(scan ? [scan] : [], { convert: cfg.convert && env.cluster !== 'devnet', empty: cfg.empty, burn: cfg.burn, nfts: cfg.nfts, revoke: cfg.revoke }, {
      dust: { dustThresholdUsd: settings.dustThresholdUsd, minConvertUsd: settings.minConvertUsd },
      protectedMints: new Set(settings.protectedMints),
      inFlight: new Set(),
      canConvert: env.cluster !== 'devnet',
      targetMint: WSOL_MINT,
      unpriced: cfg.unpriced,
    })
    return summarize(c.items, c.auto)
  }, [scan, settings.sweep, settings.dustThresholdUsd, settings.minConvertUsd, settings.protectedMints])

  if (!wallet) {
    return (
      <EmptyState
        icon={<KeyRound size={16} />}
        title="Wallet not found"
        body="This wallet isn't in your list. It may have been removed."
        action={
          <Link to="/wallets">
            <Button>Back to wallets</Button>
          </Link>
        }
      />
    )
  }

  const score = walletSecurityScore(findings)
  const high = findings.filter((f) => f.severity === 'high').length
  const approvals = findings.filter((f) => f.kind === 'delegate').length
  const sweepItems = sweep.convert + sweep.close + sweep.burn + sweep.revoke
  const solUsd = p.solPriceUsd
  const convertLamports = solUsd ? Math.round((sweep.convertUsd / solUsd) * 1e9) : 0
  const shielding = wallet.kind === 'keystore' && !!privacy.verified[env.cluster] && !!privacy.backedUp[address] && privacy.shieldByDefault

  return (
    <div className="stagger">
      <Link to="/wallets" className="mb-5 inline-flex items-center gap-1.5 text-xs text-muted hover:text-fg">
        <ArrowLeft size={13} /> Wallets
      </Link>

      {/* Identity + value */}
      <section className="mb-6 grid gap-5 lg:grid-cols-[1fr_360px] lg:items-end">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[22px] font-semibold tracking-tight">{wallet.name}</h1>
            <KindBadge kind={wallet.kind} />
            {wallet.group && <Badge>{wallet.group}</Badge>}
          </div>
          <Address address={wallet.address} chars={8} className="mt-1.5" />
          <div className="num glow-text mt-5 text-5xl font-semibold leading-none tracking-[-0.04em]">
            {!scan ? <Skeleton className="h-12 w-56" /> : v.valueUsd != null ? <CountUp value={v.valueUsd} format={(n) => formatFiat(n)} /> : '—'}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted">
            <span>
              <span className="num text-fg">{formatSol(scan?.solLamports ?? 0)}</span> SOL
            </span>
            <span>
              {t?.tokenCount ?? 0} token{t?.tokenCount === 1 ? '' : 's'} · {(t?.nftCount ?? 0) + (t?.cnftCount ?? 0)} NFT{(t?.nftCount ?? 0) + (t?.cnftCount ?? 0) === 1 ? '' : 's'}
            </span>
            {scan && <span className="text-faint">scanned {timeAgo(scan.scannedAt)}</span>}
            <button
              onClick={() => void useScans.getState().scan([address])}
              disabled={v?.scanning}
              className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs text-muted transition hover:border-line-strong hover:text-fg disabled:opacity-50"
            >
              <RefreshCw size={11} className={v?.scanning ? 'animate-spin' : ''} /> {v?.scanning ? 'Scanning' : 'Rescan'}
            </button>
          </div>
        </div>

        {/* Sweep card */}
        <div className="panel relative overflow-hidden p-5">
          <div className="pointer-events-none absolute -right-16 -top-16 size-48 rounded-full bg-accent/15 blur-3xl" />
          <div className="relative">
            <div className="eyebrow">Full sweep would return</div>
            <div className="num text-gradient mt-2 text-3xl font-semibold tracking-tight">{!scan ? <Skeleton className="h-9 w-36" /> : `${formatSol(sweep.rentLamports + convertLamports)} SOL`}</div>
            <div className="mt-1 text-xs text-muted">
              {sweepItems ? `${sweepItems} item${sweepItems === 1 ? '' : 's'} to clean` : 'Nothing to clean'}
              {solUsd != null && sweep.rentLamports + convertLamports > 0 && <span className="text-faint"> · ≈ {formatFiat(((sweep.rentLamports + convertLamports) / 1e9) * solUsd)}</span>}
            </div>
            {watch ? (
              <div className="mt-4 flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-xs text-muted">
                <Eye size={13} /> Watch-only: connect or import this wallet to clean it.
              </div>
            ) : (
              <div className="mt-4 flex gap-2">
                <Link to={`/cleanup?wallet=${address}`} className="flex-1">
                  <Button variant="primary" className="w-full" icon={<Sparkles size={14} />} disabled={!sweepItems}>
                    Sweep this wallet
                  </Button>
                </Link>
                {wallet.kind === 'keystore' && !unlocked && (
                  <Button icon={<KeyRound size={13} />} onClick={() => setUnlocking(true)}>
                    Unlock
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {v?.error && (
        <div className="mb-4">
          <ErrorNote title="Scan failed" message={v.error} action={<Button size="sm" onClick={() => void useScans.getState().scan([address])}>Retry</Button>} />
        </div>
      )}

      {/* What can be done, one card per job */}
      <section className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <ActionCard to="/rent" icon={Coins} label="Claimable rent" value={`${formatSol(t?.recoverableNowLamports ?? 0)} SOL`} sub={`${t?.emptyAccounts ?? 0} empty accounts`} loading={!scan} hot={(t?.recoverableNowLamports ?? 0) > 0} />
        <ActionCard to="/dust" icon={Waves} label="Dust" value={formatFiat(t?.dustUsd ?? 0)} sub={`${t?.dustCount ?? 0} small balances`} loading={!scan} hot={(t?.dustCount ?? 0) > 0} />
        <ActionCard to="/incinerator" icon={Flame} label="Junk to burn" value={String(sweep.burn)} sub={sweep.burn ? `+${formatSol(t?.recoverableAfterRemovalLamports ?? 0)} SOL locked` : 'Nothing worthless'} loading={!scan} hot={sweep.burn > 0} />
        <ActionCard
          to="/security"
          icon={high ? ShieldAlert : score >= 80 ? CheckCircle2 : AlertTriangle}
          label="Safety"
          value={scan ? `${score}/100` : '–'}
          sub={approvals ? `${approvals} open approval${approvals === 1 ? '' : 's'}` : findings.length ? `${findings.length} finding${findings.length === 1 ? '' : 's'}` : 'No issues'}
          loading={!scan}
          tone={!scan ? undefined : score >= 80 ? 'ok' : score >= 50 ? 'warn' : 'danger'}
        />
        <ActionCard to="/privacy" icon={Orbit} label="Privacy Rings" value={shielding ? 'Shielding' : wallet.kind === 'keystore' ? 'Not set up' : 'Keystore only'} sub={`${formatSol(confirmedRecovery(walletEntries))} SOL claimed so far`} hot={shielding} />
      </section>

      <div className="mb-8">
        <ValueChart wallets={[address]} />
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'holdings', label: 'Holdings', count: (t?.tokenCount ?? 0) + (scan && scan.solLamports > 0 ? 1 : 0) },
            { value: 'nfts', label: 'NFTs', count: nfts.length + cnfts.length },
            { value: 'risks', label: 'Risks', count: findings.length },
            { value: 'activity', label: 'Activity', count: walletEntries.length },
          ]}
        />
      </div>

      {tab === 'holdings' && <Holdings scans={scan ? [scan] : []} solPriceUsd={solUsd} loading={!scan} names={new Map([[address, wallet.name]])} />}

      {tab === 'nfts' &&
        (!scan ? (
          <Skeleton className="h-40 w-full" />
        ) : !nfts.length && !cnfts.length ? (
          <div className="panel">
            <EmptyState icon={<ImageIcon size={16} />} title="No NFTs" body={scan.dasAvailable ? 'This wallet holds no NFTs.' : 'No NFTs found. Compressed NFTs need a DAS-capable RPC (set one in Settings).'} />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {[...nfts.map((n) => ({ id: n.address, name: n.meta?.name || assetName(n), image: n.meta?.logo, tag: n.assetClass === 'pnft' ? 'pNFT' : 'NFT' })), ...cnfts.map((c) => ({ id: c.id, name: c.name, image: c.image, tag: 'cNFT' }))].map((n) => (
              <div key={n.id} className="panel overflow-hidden">
                <div className="aspect-square bg-raised">
                  {n.image ? <img src={n.image} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" /> : <div className="flex size-full items-center justify-center text-faint"><ImageIcon size={18} /></div>}
                </div>
                <div className="flex items-center gap-2 px-3 py-2">
                  <span className="min-w-0 flex-1 truncate text-xs">{n.name}</span>
                  <Badge>{n.tag}</Badge>
                </div>
              </div>
            ))}
          </div>
        ))}

      {tab === 'risks' && (
        <div className="panel">
          {!findings.length ? (
            <EmptyState icon={<CheckCircle2 size={16} />} title="No risks found" body="No approvals, scam tokens or risky token permissions in this wallet." />
          ) : (
            <ul className="divide-y divide-line">
              {findings.map((f) => (
                <li key={f.id} className="flex items-start gap-3 px-4 py-3">
                  {f.severity === 'high' ? <ShieldAlert size={15} className="mt-0.5 text-danger" /> : f.severity === 'medium' ? <AlertTriangle size={15} className="mt-0.5 text-warn" /> : <ShieldOff size={15} className="mt-0.5 text-faint" />}
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px]">{f.title}</div>
                    <div className="mt-0.5 text-xs leading-relaxed text-muted">{f.explain}</div>
                  </div>
                  {f.action === 'revoke' && !watch && (
                    <Link to={`/cleanup?wallet=${address}`} className="shrink-0 text-xs text-accent hover:underline">
                      Revoke in sweep
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === 'activity' && (
        <div className="panel">
          {walletEntries.length ? (
            <ActivityList entries={walletEntries.slice(0, 50)} names={new Map([[address, wallet.name]])} />
          ) : (
            <EmptyState icon={<Sparkles size={16} />} title="No activity yet" body="Confirmed actions for this wallet will appear here." />
          )}
        </div>
      )}

      {unlocking && <UnlockDialog wallets={[wallet]} open onOpenChange={setUnlocking} />}
    </div>
  )
}

function ActionCard({
  to,
  icon: Icon,
  label,
  value,
  sub,
  loading,
  hot,
  tone,
}: {
  to: string
  icon: typeof Coins
  label: string
  value: ReactNode
  sub: string
  loading?: boolean
  hot?: boolean
  tone?: 'ok' | 'warn' | 'danger'
}) {
  return (
    <Link to={to} className={cx('panel group flex flex-col p-4 transition hover:-translate-y-0.5 hover:border-accent/30', hot && 'border-accent/25')}>
      <div className="flex items-center justify-between">
        <span className={cx('flex size-7 items-center justify-center rounded-full border', tone === 'danger' ? 'border-danger/30 text-danger' : tone === 'warn' ? 'border-warn/30 text-warn' : 'border-accent/20 bg-accent-soft text-accent')}>
          <Icon size={13} />
        </span>
        <ArrowRight size={12} className="text-faint transition group-hover:translate-x-0.5 group-hover:text-accent" />
      </div>
      <div className="eyebrow mt-3">{label}</div>
      {loading ? <Skeleton className="mt-2 h-6 w-20" /> : <div className="num mt-1 truncate text-lg text-fg">{value}</div>}
      <div className="mt-0.5 truncate text-2xs text-faint">{sub}</div>
    </Link>
  )
}
