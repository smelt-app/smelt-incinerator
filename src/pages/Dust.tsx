import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CheckCircle2, ExternalLink, Loader2, ShieldCheck, Waves, XCircle } from 'lucide-react'
import { usePortfolio } from '../hooks/usePortfolio'
import { useScans } from '../store/scans'
import { useSettings, USDC_MINT, WSOL_MINT } from '../store/settings'
import { useWallets } from '../store/wallets'
import { useActivity } from '../store/activity'
import { useSignerResolver } from '../hooks/useSigner'
import { Badge, Button, Checkbox, CountUp, EmptyState, ErrorNote, Note, Segmented, Skeleton, Tip, TokenIcon } from '../components/ui'
import { metaIcons } from '../lib/tokenIcon'
import { cx } from '../components/cx'
import { Dialog } from '../components/Dialog'
import { useCelebration } from '../components/celebrationStore'
import { ShareButton } from '../components/ShareButton'
import { BigNumber, Disclosure, Hero, WalletScope } from '../features/flow/hero'
import { useWalletScope } from '../features/flow/useWalletScope'
import { dustVerdict, type DustVerdict, assetName } from '../lib/classify'
import { executeSwaps, prepareSwaps, quoteAll, type PreparedSwap, type QuoteResult } from '../lib/dust'
import { describeError } from '../lib/solana/rpc'
import { gateFor, shieldProceeds, type Gate, type ShieldResult } from '../lib/privacy/shield'
import { formatAmount, formatFiat, formatSol, shortAddress } from '../lib/format'
import { solscanTx } from '../config/env'
import type { TokenAccountEntry } from '../lib/types'
import { UnlockDialog } from '../features/wallets/UnlockDialog'
import { useSession } from '../store/session'

const TARGETS = [
  { mint: WSOL_MINT, label: 'SOL', decimals: 9 },
  { mint: USDC_MINT, label: 'USDC', decimals: 6 },
]

const VERDICT: Record<DustVerdict, { label: string; tone: 'accent' | 'warn' | 'neutral' }> = {
  convertible: { label: '', tone: 'accent' },
  uneconomical: { label: 'Costs more than it returns', tone: 'warn' },
  'no-price': { label: 'No price', tone: 'neutral' },
  'not-dust': { label: '', tone: 'neutral' },
}

/** Quotes are paced (about 1 s each without a Jupiter key), so one run converts at most this many. */
const MAX_BATCH = 40

type RunState = Record<string, { state: 'pending' | 'sending' | 'confirmed' | 'failed'; signature?: string | null; error?: string; net?: number }>

export default function Dust() {
  const all = usePortfolio()
  const signing = all.wallets.filter((v) => v.wallet.kind !== 'watch')
  const settings = useSettings()
  const wallets = useWallets((s) => s.wallets)
  const inFlight = useScans((s) => s.inFlight)
  const pricing = useScans((s) => s.pricing)
  const resolve = useSignerResolver()
  const navigate = useNavigate()
  const scope = useWalletScope(signing)
  const [manual, setManual] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [target, setTarget] = useState(settings.dustTarget === USDC_MINT ? USDC_MINT : WSOL_MINT)
  const [slippage, setSlippage] = useState(settings.slippageBps)
  const [quotes, setQuotes] = useState<QuoteResult[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [prepared, setPrepared] = useState<Record<string, PreparedSwap[]>>({})
  const [run, setRun] = useState<RunState>({})
  const [walletMsg, setWalletMsg] = useState<Record<string, string>>({})
  const [unlocking, setUnlocking] = useState<string | null>(null)
  const unlocked = useSession((s) => s.unlocked)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [shieldPlan, setShieldPlan] = useState<Record<string, Gate>>({})
  const [shielded, setShielded] = useState<Record<string, ShieldResult | { state: 'running' }>>({})

  const p = usePortfolio(scope.chosen)
  const targetInfo = TARGETS.find((t) => t.mint === target)!
  const first = (p.loading && !p.scans.length) || pricing

  const rows = useMemo(() => {
    const dust = { dustThresholdUsd: settings.dustThresholdUsd, minConvertUsd: settings.minConvertUsd }
    const out: { a: TokenAccountEntry; v: DustVerdict }[] = []
    const guarded = new Set(settings.protectedMints)
    for (const s of p.scans)
      for (const a of s.accounts) {
        if (a.mint === target || guarded.has(a.mint)) continue
        const v = dustVerdict(a, dust)
        if (v !== 'not-dust') out.push({ a, v })
      }
    return out.sort((x, y) => (y.a.valueUsd ?? -1) - (x.a.valueUsd ?? -1))
  }, [p.scans, target, settings.dustThresholdUsd, settings.minConvertUsd, settings.protectedMints])

  // Default: every convertible balance. Manual: what the user ticked.
  const auto = useMemo(() => new Set(rows.filter((r) => r.v === 'convertible' && !inFlight.has(r.a.address)).map((r) => r.a.address)), [rows, inFlight])
  const selected = manual ? new Set([...picked].filter((k) => rows.some((r) => r.a.address === k && r.v !== 'no-price'))) : auto
  const chosenRows = rows.filter((r) => selected.has(r.a.address))
  // Highest value first (rows are sorted), so a capped run converts what matters most.
  const selRows = chosenRows.slice(0, MAX_BATCH)
  const capped = chosenRows.length > selRows.length
  const selUsd = selRows.reduce((s, r) => s + (r.a.valueUsd ?? 0), 0)
  const selWallets = new Set(selRows.map((r) => r.a.owner)).size
  const uneconomical = rows.filter((r) => r.v === 'uneconomical').length

  const resetRun = () => {
    setQuotes(null)
    setPrepared({})
    setRun({})
    setWalletMsg({})
    setError(null)
    setShieldPlan({})
    setShielded({})
  }

  const toggle = (key: string) => {
    const next = new Set(selected)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setManual(true)
    setPicked(next)
    resetRun()
  }

  /** One button: quote every balance, build and simulate each swap, then open the review. */
  const convert = async () => {
    resetRun()
    try {
      setBusy(`Finding routes 0/${selRows.length}`)
      const qs = await quoteAll(
        selRows.map((r) => r.a),
        target,
        slippage,
        (d, t) => setBusy(`Finding routes ${d}/${t}`),
      )
      setQuotes(qs)
      const ok = qs.filter((q) => q.quote)
      if (!ok.length) {
        setError('No swap route was found for these balances. Illiquid tokens can only be burned.')
        return
      }
      setBusy('Simulating swaps…')
      const byWallet = new Map<string, QuoteResult[]>()
      for (const q of ok) byWallet.set(q.account.owner, [...(byWallet.get(q.account.owner) ?? []), q])
      const next: Record<string, PreparedSwap[]> = {}
      for (const [w, list] of byWallet) next[w] = await prepareSwaps(w, list, settings.maxPriorityLamports)
      // Only SOL proceeds can be shielded (Privacy Rings here holds SOL).
      const plan: Record<string, Gate> = {}
      if (target === WSOL_MINT) for (const w of byWallet.keys()) {
        const rec = wallets.find((x) => x.address === w)
        if (rec) plan[w] = await gateFor(rec)
      }
      setShieldPlan(plan)
      setPrepared(next)
    } catch (e) {
      setError(describeError(e))
    } finally {
      setBusy(null)
    }
  }

  const preparedList = Object.values(prepared).flat()

  const execute = async () => {
    if (running) return
    // Every wallet with swaps must be able to sign before anything is sent; otherwise say why and wait.
    const blocked: Record<string, string> = {}
    for (const [w, swaps] of Object.entries(prepared)) {
      const rec = wallets.find((x) => x.address === w)
      if (!rec || !swaps.some((s) => !s.error && run[s.key]?.state !== 'confirmed')) continue
      const r = resolve(rec)
      if (!r.ok) blocked[w] = r.message
    }
    setWalletMsg(blocked)
    if (Object.keys(blocked).length) return
    setRunning(true)
    let netLamports = 0
    let failures = 0
    const netBy = new Map<string, number>()
    // Lock accounts so the same balance can't be swapped and burned at once.
    const granted = new Set(useScans.getState().lock(preparedList.map((s) => s.key)))
    for (const [w, allSwaps] of Object.entries(prepared)) {
      // Never resend a swap that already confirmed.
      const swaps = allSwaps.filter((s) => granted.has(s.key) && run[s.key]?.state !== 'confirmed')
      const rec = wallets.find((x) => x.address === w)
      if (!rec) continue
      const r = resolve(rec)
      if (!r.ok) {
        failures++
        setWalletMsg((m) => ({ ...m, [w]: r.message }))
        continue
      }
      try {
        await executeSwaps(w, swaps, r.signer, (e) => {
          setRun((cur) => ({ ...cur, [e.key]: { state: e.state, signature: e.signature, error: e.state === 'failed' ? e.error : undefined, net: e.state === 'confirmed' ? e.netLamports : undefined } }))
          if (e.state === 'confirmed') {
            netLamports += e.netLamports
            netBy.set(w, (netBy.get(w) ?? 0) + e.netLamports)
          }
          if (e.state === 'failed') failures++
          if (e.state === 'confirmed' || e.state === 'failed') {
            const q = quotes?.find((x) => x.key === e.key)
            useActivity.getState().log({
              type: e.state === 'confirmed' ? 'dust-conversion' : 'failed',
              wallet: w,
              title: e.state === 'confirmed' ? `Converted ${q ? assetName(q.account) : 'dust'} to ${targetInfo.label}` : `Dust conversion failed`,
              detail: e.state === 'confirmed' ? `${q ? formatAmount(q.account.uiAmount) : ''} ${q ? assetName(q.account) : ''}` : e.error,
              signature: e.signature,
              recoveredLamports: 0,
              feeLamports: e.state === 'confirmed' ? e.feeLamports : 0,
              ok: e.state === 'confirmed',
            })
          }
        })
      } catch (e) {
        failures++
        setWalletMsg((m) => ({ ...m, [w]: describeError(e) }))
      }
      void useScans.getState().scan([w])
    }
    useScans.getState().unlock([...granted])
    // Shield each wallet's confirmed SOL gain. A failure here never undoes the swaps.
    let shieldedLamports = 0
    for (const [w, net] of netBy) {
      const rec = wallets.find((x) => x.address === w)
      if (!rec || net <= 0 || !shieldPlan[w]?.ok) continue
      setShielded((m) => ({ ...m, [w]: { state: 'running' } }))
      const r = await shieldProceeds(rec, net, 'Dust conversion')
      if (r.state === 'shielded') shieldedLamports += r.lamports
      setShielded((m) => ({ ...m, [w]: r }))
      void useScans.getState().scan([w])
    }
    setRunning(false)
    // SOL target only: the confirmed balance change is real SOL. USDC has no lamport figure to show.
    if (!failures && target === WSOL_MINT && netLamports > 0) {
      useCelebration.getState().fire({
        lamports: netLamports,
        solPriceUsd: p.solPriceUsd,
        title: 'Dust converted',
        detail: shieldedLamports > 0 ? `${formatSol(shieldedLamports)} SOL moved into Privacy Rings.` : undefined,
        verb: 'dust',
      })
    }
  }

  const reviewOpen = Object.keys(prepared).length > 0
  const confirmedCount = Object.values(run).filter((r) => r.state === 'confirmed').length
  const dustNet = Object.values(run).reduce((n, r) => n + (r.state === 'confirmed' ? Math.max(0, r.net ?? 0) : 0), 0)
  const skipped = quotes?.filter((q) => q.error).length ?? 0

  if (!signing.length) {
    return (
      <div className="mx-auto max-w-xl pt-10">
        <EmptyState icon={<Waves size={18} />} title="Add a wallet that can sign" body="Converting dust needs a connected extension or an imported keystore. Watch-only wallets can be tracked but not swapped from." />
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-3xl">
      <Hero pill="Convert dust" title={`Turn dust into ${targetInfo.label}`} body={`Every balance under ${formatFiat(settings.dustThresholdUsd, { unmasked: true })}, swapped through Jupiter in one go.`}>
        <WalletScope
          signing={signing}
          scope={scope}
          onChange={() => {
            setManual(false)
            resetRun()
          }}
        />
        <BigNumber
          unit={
            <span className="inline-flex items-center gap-2">
              of dust into
              <Segmented
                size="sm"
                value={target}
                onChange={(t) => {
                  setTarget(t)
                  resetRun()
                }}
                options={TARGETS.map((t) => ({ value: t.mint, label: t.label }))}
              />
            </span>
          }
        >
          {first ? <Skeleton className="h-16 w-64" /> : <CountUp value={selUsd} format={(n) => formatFiat(n, { unmasked: true })} />}
        </BigNumber>
        <div className="mt-3 text-sm text-faint">
          {selRows.length}
          {capped && ` of ${chosenRows.length}`} balance{selRows.length === 1 ? '' : 's'} · {selWallets} wallet{selWallets === 1 ? '' : 's'} · fee ≈ <span className="num">{formatSol(selRows.length * 10_000)}</span> SOL
          {manual && (
            <button
              className="ml-2 text-accent hover:underline"
              onClick={() => {
                setManual(false)
                resetRun()
              }}
            >
              reset to all
            </button>
          )}
        </div>

        <Button variant="primary" size="lg" className="mt-7 w-full max-w-sm" icon={<Waves size={17} />} disabled={!selRows.length || !!busy || running} loading={!!busy} onClick={() => void convert()}>
          {busy ?? (pricing ? 'Loading prices…' : selRows.length ? `Convert ${selRows.length} balance${selRows.length === 1 ? '' : 's'}` : 'No dust to convert')}
        </Button>
        {error && (
          <div className="mt-3 w-full max-w-md text-left">
            <ErrorNote message={error} />
          </div>
        )}
        <div className="mt-4 flex items-center gap-2 text-xs text-faint">
          Max slippage
          <Segmented
            size="sm"
            value={String(slippage)}
            onChange={(v) => {
              setSlippage(Number(v))
              resetRun()
            }}
            options={['50', '100', '300'].map((v) => ({ value: v, label: `${Number(v) / 100}%` }))}
          />
        </div>
        {capped && <p className="mt-3 max-w-md text-xs text-faint">Converts the {MAX_BATCH} most valuable balances per run; run it again for the rest.</p>}
        <p className="mt-3 max-w-md text-xs text-faint">Each swap is simulated before you sign, and you approve once per wallet. Quotes can move before you sign.</p>
      </Hero>

      {uneconomical > 0 && (
        <section className="panel mt-10 flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1 text-sm text-muted">
            <span className="num text-fg">{uneconomical}</span> balance{uneconomical === 1 ? ' is' : 's are'} worth less than {formatFiat(settings.minConvertUsd, { unmasked: true })} and would cost more in fees than they return.
          </div>
          <Link to="/incinerator">
            <Button size="sm">Burn instead</Button>
          </Link>
        </section>
      )}

      <Disclosure label="Review balances" count={rows.length}>
        {quotes && skipped > 0 && (
          <Note tone="warn" className="mb-3">
            {skipped} balance{skipped === 1 ? ' has' : 's have'} no usable route and will be skipped. Illiquid tokens can only be burned.
          </Note>
        )}
        <div className="panel overflow-hidden">
          <ul className="max-h-[520px] divide-y divide-line overflow-y-auto">
            {first && <li className="px-4 py-8 text-center text-sm text-muted">Scanning…</li>}
            {!first && !rows.length && (
              <li>
                <EmptyState icon={<Waves size={18} />} title="No dust found" body="No small balances match your threshold. Adjust it in Settings." />
              </li>
            )}
            {rows.map(({ a, v }) => {
              const on = selected.has(a.address)
              const disabled = v === 'no-price'
              const q = quotes?.find((x) => x.key === a.address)
              const r = run[a.address]
              return (
                <li
                  key={a.address}
                  onClick={() => !disabled && toggle(a.address)}
                  className={cx('flex items-center gap-3 px-4 py-2.5 transition-colors', disabled ? 'opacity-55' : 'cursor-pointer hover:bg-hover/60', on && 'bg-accent-soft/40')}
                >
                  <Checkbox checked={on} disabled={disabled} onChange={() => undefined} label={`Select ${assetName(a)}`} className="pointer-events-none" />
                  <TokenIcon src={metaIcons(a.meta)} mint={a.mint} label={assetName(a)} size={26} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[13px]">
                      {assetName(a)}
                      {VERDICT[v].label && <Badge tone={VERDICT[v].tone}>{VERDICT[v].label}</Badge>}
                    </div>
                    <div className="truncate text-2xs text-faint">
                      {formatAmount(a.uiAmount)} · {all.wallets.find((x) => x.wallet.address === a.owner)?.wallet.name ?? shortAddress(a.owner)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="num text-[13px]">{formatFiat(a.valueUsd)}</div>
                    {q?.error && (
                      <Tip content={q.error}>
                        <span className="cursor-help text-2xs text-danger">No route</span>
                      </Tip>
                    )}
                    {q?.quote && !r && (
                      <div className="num text-2xs text-faint">
                        → {formatAmount(Number(q.outAmount) / 10 ** targetInfo.decimals)} {targetInfo.label}
                      </div>
                    )}
                    {r && <RunBadge r={r} />}
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      </Disclosure>

      <Dialog
        open={reviewOpen}
        onOpenChange={(o) => !o && !running && resetRun()}
        dismissable={!running}
        width="lg"
        title={confirmedCount && !running ? 'Conversion results' : 'Review swaps'}
        description="Each swap was built by Jupiter and simulated against current chain state. Only confirmed swaps are counted."
        footer={
          <>
            <Button
              variant="ghost"
              disabled={running}
              onClick={() => {
                resetRun()
                setManual(false)
              }}
            >
              {Object.keys(run).length ? 'Done' : 'Cancel'}
            </Button>
            {confirmedCount > 0 && !running && target === WSOL_MINT && dustNet > 0 && (
              <ShareButton kind="dust" lamports={dustNet} usd={p.solPriceUsd != null ? (dustNet / 1e9) * p.solPriceUsd : null} items={confirmedCount} />
            )}
            {confirmedCount > 0 && !running && (
              <Button
                variant="primary"
                onClick={() => {
                  resetRun()
                  setManual(false)
                  navigate('/rent')
                }}
              >
                Claim the emptied accounts
              </Button>
            )}
            {!Object.keys(run).length && (
              <Button variant="primary" loading={running} disabled={!preparedList.some((s) => !s.error)} onClick={() => void execute()}>
                Sign & convert {preparedList.filter((s) => !s.error).length}
              </Button>
            )}
          </>
        }
      >
        <ShieldLine plan={shieldPlan} done={shielded} name={(a) => wallets.find((x) => x.address === a)?.name ?? shortAddress(a)} />
        <div className="space-y-3">
          {Object.entries(prepared).map(([w, swaps]) => (
            <div key={w} className="rounded-xl border border-line">
              <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5 text-[13px]">
                <span>{wallets.find((x) => x.address === w)?.name ?? shortAddress(w)}</span>
                <span className="num text-xs text-muted">
                  {swaps.length} swap{swaps.length === 1 ? '' : 's'}
                </span>
              </div>
              {walletMsg[w] && (
                <div className="flex items-center gap-3 border-b border-line bg-warn/5 px-3.5 py-2 text-xs text-warn">
                  <span className="min-w-0 flex-1">{walletMsg[w]}</span>
                  {wallets.find((x) => x.address === w)?.kind === 'keystore' && !unlocked.has(w) && (
                    <Button size="sm" onClick={() => setUnlocking(w)}>
                      Unlock
                    </Button>
                  )}
                </div>
              )}
              <ul className="divide-y divide-line">
                {swaps.map((s) => {
                  const q = quotes?.find((x) => x.key === s.key)
                  const r = run[s.key]
                  return (
                    <li key={s.key} className="flex items-center gap-3 px-3.5 py-2 text-xs">
                      <span className="min-w-0 flex-1 truncate">
                        {q ? `${formatAmount(q.account.uiAmount)} ${assetName(q.account)}` : s.key} <span className="text-faint">via {s.route ?? q?.route}</span>
                      </span>
                      {s.error ? (
                        <span className="text-danger">{s.error}</span>
                      ) : r ? (
                        <RunBadge r={r} />
                      ) : (
                        <span className="num text-faint">
                          {q && `→ ${formatAmount(Number(q.outAmount) / 10 ** targetInfo.decimals)} ${targetInfo.label}`}
                          {target === WSOL_MINT && s.solChange != null && ` (sim ${formatSol(s.solChange, { sign: true })})`}
                        </span>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </div>
      </Dialog>
      {unlocking && (
        <UnlockDialog
          wallets={wallets.filter((x) => x.address === unlocking)}
          open
          onOpenChange={(o) => {
            if (o) return
            const w = unlocking
            setUnlocking(null)
            // Carry on by itself once the keystore is unlocked.
            if (useSession.getState().unlocked.has(w)) void execute()
          }}
        />
      )}
    </div>
  )
}

function RunBadge({ r }: { r: RunState[string] }) {
  if (r.state === 'confirmed')
    return (
      <span className="inline-flex items-center gap-1 text-2xs text-ok">
        <CheckCircle2 size={11} /> Confirmed
        {r.signature && (
          <a href={solscanTx(r.signature)} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className="text-faint hover:text-fg">
            <ExternalLink size={10} />
          </a>
        )}
      </span>
    )
  if (r.state === 'failed')
    return (
      <Tip content={r.error ?? 'Failed'}>
        <span className="inline-flex cursor-help items-center gap-1 text-2xs text-danger">
          <XCircle size={11} /> Failed
        </span>
      </Tip>
    )
  return (
    <span className="inline-flex items-center gap-1 text-2xs text-accent">
      <Loader2 size={11} className="animate-spin" /> Confirming
    </span>
  )
}

function ShieldLine({ plan, done, name }: { plan: Record<string, Gate>; done: Record<string, ShieldResult | { state: 'running' }>; name: (a: string) => string }) {
  const entries = Object.entries(plan)
  if (!entries.length) return null
  const on = entries.filter(([, g]) => g.ok).map(([a]) => a)
  const off = entries.find(([, g]) => !g.ok)?.[1]
  return (
    <div className={cx('mb-4 rounded-xl border px-4 py-3 text-xs leading-relaxed', on.length ? 'border-accent/25 bg-accent-soft/40' : 'border-line')}>
      {on.map((a) => {
        const s = done[a]
        return (
          <div key={a} className="flex items-center gap-2 text-muted">
            {s?.state === 'running' ? <Loader2 size={13} className="animate-spin text-accent" /> : <ShieldCheck size={13} className={s?.state === 'shielded' ? 'text-ok' : 'text-accent'} />}
            <span className="text-fg">{name(a)}</span>
            {!s
              ? '· the SOL this returns is then deposited into Privacy Rings (the deposit is public)'
              : s.state === 'running'
                ? '· depositing into Privacy Rings…'
                : s.state === 'shielded'
                  ? `· shielded ${formatSol(s.lamports)} SOL`
                  : s.state === 'skipped'
                    ? `· not shielded: ${s.reason}`
                    : `· converted, not shielded: ${s.error}`}
          </div>
        )
      })}
      {off && !off.ok && <div className={cx('text-muted', on.length > 0 && 'mt-1')}>Proceeds stay public: {off.reason}</div>}
    </div>
  )
}
