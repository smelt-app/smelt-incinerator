import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Coins, Flame, History, Waves } from 'lucide-react'
import { usePortfolio } from '../hooks/usePortfolio'
import { useScans } from '../store/scans'
import { useExecution } from '../store/execution'
import { useActivity } from '../store/activity'
import { Button, CountUp, EmptyState, Note, Segmented, Skeleton } from '../components/ui'
import { AccountTable } from '../features/flow/AccountTable'
import { ActivityList } from '../features/activity/ActivityList'
import { BigNumber, Disclosure, Hero, WalletScope } from '../features/flow/hero'
import { useWalletScope } from '../features/flow/useWalletScope'
import { opsFromSelection, selectionSummary } from '../features/flow/ops'
import { eligibility, rentOf } from '../lib/classify'
import { formatFiat, formatSol } from '../lib/format'
import type { TokenAccountEntry } from '../lib/types'

type View = 'eligible' | 'removal' | 'blocked'

export default function RentRecovery() {
  const all = usePortfolio()
  const signing = all.wallets.filter((v) => v.wallet.kind !== 'watch')
  const scope = useWalletScope(signing)
  const chosen = scope.chosen
  const [manual, setManual] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [view, setView] = useState<View>('eligible')
  const ex = useExecution()
  const inFlight = useScans((s) => s.inFlight)
  const entries = useActivity((s) => s.entries)

  const p = usePortfolio(chosen)
  const groups = useMemo(() => {
    const g: Record<View, TokenAccountEntry[]> = { eligible: [], removal: [], blocked: [] }
    for (const s of p.scans)
      for (const a of s.accounts) {
        const e = eligibility(a)
        if (e.status === 'closable') g.eligible.push(a)
        else if (e.status === 'needs-removal') g.removal.push(a)
        else g.blocked.push(a)
      }
    return g
  }, [p.scans])

  // Default: every eligible, unlocked account. Manual: what the user ticked.
  const autoSelection = useMemo(() => new Set(groups.eligible.filter((a) => !inFlight.has(a.address)).map((a) => a.address)), [groups.eligible, inFlight])
  const effective = useMemo(() => (manual ? new Set([...selected].filter((k) => autoSelection.has(k))) : autoSelection), [manual, selected, autoSelection])
  const ops = useMemo(() => opsFromSelection(effective, p.accounts), [effective, p.accounts])
  const sum = selectionSummary(ops)
  const lockedRent = groups.removal.reduce((s, a) => s + rentOf(a), 0)

  const chosenSet = new Set(chosen)
  const claims = entries.filter((e) => e.ok && e.recoveredLamports > 0 && chosenSet.has(e.wallet))
  const claimedTotal = claims.reduce((s, e) => s + e.recoveredLamports, 0)
  const names = new Map(all.wallets.map((v) => [v.wallet.address, v.wallet.name]))
  const first = p.loading && !p.scans.length

  if (!signing.length) {
    return (
      <div className="mx-auto max-w-xl pt-10">
        <EmptyState
          icon={<Coins size={18} />}
          title="Add a wallet that can sign"
          body="Claiming closes accounts, so it needs a connected extension or an imported keystore. Watch-only wallets can be tracked but not claimed from."
        />
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-3xl">
      <Hero pill="Claim rent" title="Take back your rent" body="Every token account locks about 0.002 SOL. Close the empty ones and it comes straight back to the wallet.">
        <WalletScope signing={signing} scope={scope} metric={(v) => v.totals?.recoverableNowLamports ?? null} onChange={() => setManual(false)} />
        <BigNumber unit={<>SOL{p.solPriceUsd != null && <span className="num text-faint"> · ≈ {formatFiat((sum.rentLamports / 1e9) * p.solPriceUsd)}</span>}</>}>
          {first ? <Skeleton className="h-16 w-72" /> : <CountUp value={sum.rentLamports} format={(n) => formatSol(Math.round(n))} />}
        </BigNumber>
        <div className="mt-3 text-sm text-faint">
          {ops.length} empty account{ops.length === 1 ? '' : 's'} · {sum.wallets} wallet{sum.wallets === 1 ? '' : 's'} · fee ≈ <span className="num">{formatSol(sum.estFeeLamports)}</span> SOL
          {manual && (
            <button className="ml-2 text-accent hover:underline" onClick={() => setManual(false)}>
              reset to all
            </button>
          )}
        </div>

        <Button
          variant="primary"
          size="lg"
          className="mt-7 w-full max-w-sm"
          icon={<Coins size={17} />}
          disabled={!ops.length || ex.phase !== 'idle'}
          loading={ex.phase === 'planning'}
          onClick={() => void ex.start('rent', ops, p.accounts)}
        >
          {ex.phase === 'planning' ? 'Simulating…' : ops.length ? `Claim ${ops.length} account${ops.length === 1 ? '' : 's'}` : 'Nothing to claim'}
        </Button>
        {ex.planError && <div className="mt-3 text-sm text-danger">{ex.planError}</div>}
        <p className="mt-3 text-xs text-faint">Simulated before you sign. Nothing counts as claimed until it confirms on-chain.</p>
      </Hero>

      {lockedRent > 0 && (
        <section className="panel mt-10 flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1 text-sm">
            <span className="num text-fg">{formatSol(lockedRent)} SOL</span> <span className="text-muted">more is locked in {groups.removal.length} accounts that still hold tokens.</span>
          </div>
          <div className="flex gap-2">
            <Link to="/incinerator">
              <Button size="sm" icon={<Flame size={13} />}>Burn</Button>
            </Link>
            <Link to="/dust">
              <Button size="sm" icon={<Waves size={13} />}>Convert</Button>
            </Link>
          </div>
        </section>
      )}

      <Disclosure label="Review accounts" count={groups.eligible.length + groups.removal.length + groups.blocked.length}>
        <Segmented
          className="mb-3"
          value={view}
          onChange={setView}
          options={[
            { value: 'eligible', label: 'Empty', count: groups.eligible.length },
            { value: 'removal', label: 'Holding tokens', count: groups.removal.length },
            { value: 'blocked', label: "Can't close", count: groups.blocked.length },
          ]}
        />
        {view === 'blocked' && <Note className="mb-3">These can't be closed by you right now. Hover the status for the reason.</Note>}
        <AccountTable
          rows={groups[view]}
          wallets={p.wallets.map((v) => v.wallet)}
          selected={view === 'eligible' ? effective : new Set()}
          onChange={(s) => {
            if (view !== 'eligible') return
            setManual(true)
            setSelected(s)
          }}
          inFlight={inFlight}
          loading={p.loading}
          showWallet={chosen.length > 1}
          emptyText={view === 'eligible' ? 'No empty accounts. Nothing to claim right now.' : view === 'removal' ? 'No accounts are holding tokens.' : 'Nothing is blocked.'}
        />
      </Disclosure>

      <section className="mt-10">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-lg font-semibold tracking-tight">Claimed so far</h2>
          <span className="num text-sm text-accent">{formatSol(claimedTotal)} SOL</span>
        </div>
        <div className="panel">
          {claims.length ? (
            <ActivityList entries={claims.slice(0, 8)} names={names} />
          ) : (
            <EmptyState icon={<History size={18} />} title="No claims yet" body="Each confirmed claim is recorded with the exact SOL it returned, read from the chain." />
          )}
        </div>
      </section>
    </div>
  )
}
