import { useEffect, useState, type ReactNode } from 'react'
import { ArrowUpRight, Check, ExternalLink, EyeOff, Eye, KeyRound, Lock, RefreshCw, ShieldCheck, FlaskConical } from 'lucide-react'
import { usePortfolio } from '../hooks/usePortfolio'
import { useProxyHealth } from '../hooks/useRpcInfo'
import { useActivity } from '../store/activity'
import { useSession } from '../store/session'
import { usePrivacy } from '../store/privacy'
import { useScans } from '../store/scans'
import { Button, Checkbox, EmptyState, ErrorNote, Note, Skeleton, Toggle } from '../components/ui'
import { cx } from '../components/cx'
import { ConfirmDialog, Dialog } from '../components/Dialog'
import { BigNumber, Disclosure, Hero } from '../features/flow/hero'
import { WalletChips } from '../features/flow/WalletChips'
import { ActivityList } from '../features/activity/ActivityList'
import { ExposureScan } from '../features/privacy/ExposureScan'
import { UnlockDialog } from '../features/wallets/UnlockDialog'
import { AddWalletDialog } from '../features/wallets/AddWalletDialog'
import { isValidAddress } from '../store/wallets'
import { describeError } from '../lib/solana/rpc'
import { formatFiat, formatSol, shortAddress } from '../lib/format'
import { env, EXPLORER_NAME, solscanTx } from '../config/env'
import { FEE_RESERVE_LAMPORTS } from '../lib/privacy/shield'

/** Small enough to be cheap, large enough to be a real deposit. */
const TEST_LAMPORTS = 2_000_000

const loadRings = () => import('../lib/privacy/rings')

export default function Privacy() {
  const all = usePortfolio()
  const keystores = all.wallets.filter((v) => v.wallet.kind === 'keystore')
  const unlockedMap = useSession((s) => s.unlocked)
  const priv = usePrivacy()
  const health = useProxyHealth()
  const solPrice = useScans((s) => s.solPriceUsd)
  const entries = useActivity((s) => s.entries)
  const [pickedOwner, setOwner] = useState('')
  const owner = keystores.some((v) => v.wallet.address === pickedOwner) ? pickedOwner : (keystores[0]?.wallet.address ?? '')
  const record = keystores.find((v) => v.wallet.address === owner)?.wallet
  const unlocked = !!owner && unlockedMap.has(owner)
  const serverReady = !!health?.spr
  const verified = priv.verified[env.cluster]
  const backedUp = !!priv.backedUp[owner]

  const [balance, setBalance] = useState<{ owner: string; lamports: bigint } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [unlockOpen, setUnlockOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [testOpen, setTestOpen] = useState(false)
  const [withdrawOpen, setWithdrawOpen] = useState(false)
  const shown = balance?.owner === owner ? balance.lamports : null
  const canUse = serverReady && unlocked

  const session = async () => {
    const kp = useSession.getState().unlocked.get(owner)
    if (!kp) throw new Error('Unlock the keystore first.')
    const { openSession } = await loadRings()
    return openSession(owner, kp.secretKey)
  }

  const refresh = async () => {
    setBusy('Syncing private balance…')
    setError(null)
    try {
      const s = await session()
      setBalance({ owner, lamports: await s.sync() })
    } catch (e) {
      setError(describeError(e))
    } finally {
      setBusy(null)
    }
  }

  // Sync once whenever a usable wallet comes into view.
  useEffect(() => {
    if (!canUse) return
    let live = true
    void (async () => {
      try {
        const kp = useSession.getState().unlocked.get(owner)
        if (!kp) return
        const { openSession } = await loadRings()
        const s = await openSession(owner, kp.secretKey)
        const lamports = await s.sync()
        if (live) setBalance({ owner, lamports })
      } catch (e) {
        if (live) setError(describeError(e))
      }
    })()
    return () => {
      live = false
    }
  }, [canUse, owner])

  /** Deposit -> sync -> withdraw back to the same wallet. Turns private routing on for this cluster. */
  const runTest = async () => {
    setTestOpen(false)
    setError(null)
    try {
      const s = await session()
      setBusy('Checking indexer and prover…')
      await s.probe() // costs nothing; catches a broken setup before any SOL moves
      setBusy('Test 1/3 · depositing 0.002 SOL…')
      const dep = await s.deposit(BigInt(TEST_LAMPORTS))
      setBusy('Test 2/3 · waiting for the private balance…')
      const bal = await s.sync(dep.slot)
      if (bal < BigInt(TEST_LAMPORTS)) throw new Error(`The deposit confirmed (${dep.signature.slice(0, 8)}…) but the private balance shows ${formatSol(Number(bal))} SOL. Try Refresh in a minute, then withdraw manually.`)
      setBusy('Test 3/3 · withdrawing it back…')
      const wd = await s.withdraw(BigInt(TEST_LAMPORTS), owner).catch((e: unknown) => {
        setBalance({ owner, lamports: s.balance() })
        throw new Error(`The test deposit is in your private balance, but withdrawing it failed: ${describeError(e)} Use Withdraw to try again.`)
      })
      priv.recordRoundTrip(env.cluster, { at: Date.now(), deposit: dep.signature, withdraw: wd.signature, lamports: TEST_LAMPORTS })
      for (const [sig, title] of [
        [dep.signature, 'Privacy Rings test: deposit'],
        [wd.signature, 'Privacy Rings test: withdrawal'],
      ] as const)
        useActivity.getState().log({ type: 'privacy', wallet: owner, title, detail: `${formatSol(TEST_LAMPORTS)} SOL`, signature: sig, recoveredLamports: 0, feeLamports: 0, ok: true })
      setBalance({ owner, lamports: s.balance() })
      void useScans.getState().scan([owner])
    } catch (e) {
      setError(describeError(e))
    } finally {
      setBusy(null)
    }
  }

  const privacyEntries = entries.filter((e) => e.type === 'privacy' || e.title.includes('not shielded'))
  const names = new Map(all.wallets.map((v) => [v.wallet.address, v.wallet.name]))
  const active = priv.shieldByDefault && serverReady && !!verified

  return (
    <div className="mx-auto max-w-3xl">
      <Hero pill="Privacy Rings" title="Your private balance" body="Claimed rent and converted dust go into Helius' shielded pool by default. Inside it, amounts are hidden.">
        {keystores.length > 1 && (
          <WalletChips className="mt-7" wallets={keystores} selected={owner ? [owner] : []} onChange={(next) => setOwner(next.find((a) => a !== owner) ?? owner)} />
        )}
        <BigNumber unit={<>SOL{shown != null && solPrice != null && <span className="num text-faint"> · ≈ {formatFiat((Number(shown) / 1e9) * solPrice)}</span>}</>}>
          {shown != null ? formatSol(Number(shown)) : canUse && !error ? <Skeleton className="h-16 w-56" /> : '—'}
        </BigNumber>
        <div className="mt-3 text-sm text-faint">
          {!keystores.length ? 'Needs a keystore wallet' : !serverReady ? 'Not set up on this server yet' : !unlocked ? `Unlock ${record?.name ?? 'the keystore'} to see it` : record?.name}
        </div>
        <div className="mt-7 flex w-full max-w-sm gap-2">
          <Button variant="primary" size="lg" className="flex-1" icon={<ArrowUpRight size={17} />} disabled={!canUse || !shown || !!busy} onClick={() => setWithdrawOpen(true)}>
            Withdraw
          </Button>
          <Button size="lg" icon={<RefreshCw size={15} className={busy ? 'animate-spin' : ''} />} disabled={!canUse || !!busy} onClick={() => void refresh()} aria-label="Refresh private balance" />
        </div>
        {busy && <div className="mt-3 text-sm text-accent">{busy}</div>}
        {error && (
          <div className="mt-3 w-full max-w-md text-left">
            <ErrorNote message={error} />
          </div>
        )}
      </Hero>

      {/* Setup: everything that must hold before claims are shielded */}
      <section className="panel mt-10 overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <div>
            <div className="text-sm font-semibold">Shield claims by default</div>
            <div className="text-xs text-faint">{active ? 'On. New claims and SOL dust conversions are deposited after they confirm.' : priv.shieldByDefault ? 'Turns on once every step below is done.' : 'Off. Claims stay in your public wallet.'}</div>
          </div>
          <Toggle on={priv.shieldByDefault} onChange={priv.setShieldByDefault} label="Shield claims by default" />
        </div>
        <ul className="divide-y divide-line">
          <Step done={serverReady} title="Server connected" body={serverReady ? 'Indexer and prover reachable through this app.' : 'Add HELIUS_API_KEY to the server .env and restart it.'} />
          <Step
            done={!!keystores.length}
            title="Keystore wallet"
            body="Shielded keys are derived from the wallet seed. Extension wallets aren't supported here yet."
            action={!keystores.length && <Button size="sm" icon={<KeyRound size={12} />} onClick={() => setAddOpen(true)}>Import</Button>}
          />
          <Step
            done={backedUp}
            title="Backup confirmed"
            body={
              <label className={cx('flex items-start gap-2', owner ? 'cursor-pointer' : 'opacity-50')}>
                <Checkbox checked={backedUp} disabled={!owner} onChange={(v) => owner && priv.setBackedUp(owner, v)} label="Keystore backup confirmed" className="mt-px" />
                <span>I have a backup of this keystore's secret key. Shielded SOL can only be recovered with it.</span>
              </label>
            }
          />
          <Step
            done={unlocked}
            title="Unlocked"
            body="Needed to sync, deposit and withdraw. Locks again automatically."
            action={!!keystores.length && !unlocked && <Button size="sm" icon={<Lock size={12} />} onClick={() => setUnlockOpen(true)}>Unlock</Button>}
          />
          <Step
            done={!!verified}
            title={`One-time test on ${env.cluster === 'devnet' ? 'devnet' : 'mainnet'}`}
            body={
              verified ? (
                <span>
                  Passed {new Date(verified.at).toLocaleDateString()} ·{' '}
                  <a className="text-accent hover:underline" href={solscanTx(verified.deposit)} target="_blank" rel="noreferrer noopener">deposit</a> ·{' '}
                  <a className="text-accent hover:underline" href={solscanTx(verified.withdraw)} target="_blank" rel="noreferrer noopener">withdrawal</a>
                </span>
              ) : (
                'Deposits 0.002 SOL, checks it arrives privately, then withdraws it back. Proves the whole path works before real proceeds use it.'
              )
            }
            action={
              !verified && (
                <Button size="sm" icon={<FlaskConical size={12} />} disabled={!canUse || !backedUp || !!busy} onClick={() => setTestOpen(true)}>
                  Run test
                </Button>
              )
            }
          />
        </ul>
      </section>

      {/* Honest scope */}
      <section className="mt-6 grid gap-3 sm:grid-cols-2">
        <Facts icon={<EyeOff size={13} />} tone="ok" title="Hidden" items={['How much you hold inside the ring', 'Amounts of transfers inside the ring']} />
        <Facts
          icon={<Eye size={13} />}
          tone="warn"
          title="Still public"
          items={[
            'Each deposit: your wallet and the amount',
            'Each withdrawal: the receiving address and amount',
            'Your wallet signs and pays for its own withdrawals, which links them to you',
            "Helius' indexer and prover see your requests",
          ]}
        />
      </section>
      <Note className="mt-3">
        Privacy Rings is an alpha protocol by Helius (zero-knowledge pool, not ring signatures). Treat it as reducing what's visible, not as anonymity.{' '}
        <a className="inline-flex items-center gap-0.5 underline underline-offset-2" href="https://www.helius.dev/docs/privacy" target="_blank" rel="noreferrer noopener">
          Docs <ExternalLink size={10} />
        </a>
      </Note>

      <Disclosure label="Privacy activity" count={privacyEntries.length} className="mt-8">
        <div className="panel">
          {privacyEntries.length ? (
            <ActivityList entries={privacyEntries.slice(0, 30)} names={names} />
          ) : (
            <EmptyState icon={<ShieldCheck size={18} />} title="Nothing shielded yet" body="Deposits and withdrawals show up here with their public signatures." />
          )}
        </div>
      </Disclosure>
      <Disclosure label="Public exposure scan">
        <ExposureScan />
      </Disclosure>

      <ConfirmDialog
        open={testOpen}
        onOpenChange={setTestOpen}
        title="Run the Privacy Rings test?"
        body={
          <div className="space-y-2">
            <p>
              {record?.name ?? 'This wallet'} deposits {formatSol(TEST_LAMPORTS)} SOL into Privacy Rings, then withdraws the same amount back to itself. Network fees of roughly 0.00002 SOL apply.
            </p>
            <p className="text-faint">{env.cluster === 'devnet' ? 'This runs on devnet.' : 'This runs on mainnet with real SOL.'} Both transactions are public.</p>
          </div>
        }
        confirmLabel="Run test"
        onConfirm={() => void runTest()}
      />
      {withdrawOpen && shown != null && <WithdrawDialog owner={owner} ownerName={record?.name ?? shortAddress(owner)} balance={shown} onClose={() => setWithdrawOpen(false)} onDone={(lamports) => setBalance({ owner, lamports })} session={session} />}
      {record && <UnlockDialog wallets={[record]} open={unlockOpen} onOpenChange={setUnlockOpen} />}
      {addOpen && <AddWalletDialog open onOpenChange={setAddOpen} initialTab="keystore" />}
    </div>
  )
}

function Step({ done, title, body, action }: { done: boolean; title: string; body: ReactNode; action?: ReactNode }) {
  return (
    <li className="flex items-start gap-3 px-5 py-3.5">
      <span className={cx('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border', done ? 'border-accent bg-accent text-accent-fg' : 'border-line-strong text-transparent')}>
        <Check size={11} strokeWidth={3.5} />
      </span>
      <div className="min-w-0 flex-1">
        <div className={cx('text-sm', done ? 'text-muted' : 'font-medium text-fg')}>{title}</div>
        <div className="mt-0.5 text-xs leading-relaxed text-faint">{body}</div>
      </div>
      {action}
    </li>
  )
}

function Facts({ icon, tone, title, items }: { icon: ReactNode; tone: 'ok' | 'warn'; title: string; items: string[] }) {
  return (
    <div className="panel px-5 py-4">
      <div className={cx('mb-2 flex items-center gap-1.5 text-xs font-medium', tone === 'ok' ? 'text-ok' : 'text-warn')}>
        {icon} {title}
      </div>
      <ul className="space-y-1.5 text-xs leading-relaxed text-muted">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  )
}

function WithdrawDialog({
  owner,
  ownerName,
  balance,
  onClose,
  onDone,
  session,
}: {
  owner: string
  ownerName: string
  balance: bigint
  onClose: () => void
  onDone: (lamports: bigint) => void
  session: () => Promise<{ withdraw: (l: bigint, to: string) => Promise<{ signature: string }>; balance: () => bigint }>
}) {
  const exact = lamportsText(balance)
  const [amount, setAmount] = useState(exact)
  const [toOther, setToOther] = useState(false)
  const [recipient, setRecipient] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sig, setSig] = useState<string | null>(null)
  const lamports = toLamports(amount)
  const to = toOther ? recipient.trim() : owner
  const valid = lamports > 0 && BigInt(lamports) <= balance && isValidAddress(to)

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      const s = await session()
      const r = await s.withdraw(BigInt(lamports), to)
      setSig(r.signature)
      onDone(s.balance())
      useActivity.getState().log({ type: 'privacy', wallet: owner, title: `Withdrew ${formatSol(lamports)} SOL`, detail: `to ${to === owner ? ownerName : shortAddress(to, 6)} · amount and recipient are public`, signature: r.signature, recoveredLamports: 0, feeLamports: 0, ok: true })
      void useScans.getState().scan([owner])
    } catch (e) {
      setError(describeError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      dismissable={!busy}
      title={sig ? 'Withdrawn' : 'Withdraw from Privacy Rings'}
      description={sig ? undefined : 'The receiving address and the amount are public. Fees are paid from the public balance of the wallet.'}
      footer={
        sig ? (
          <Button variant="primary" onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button variant="primary" loading={busy} disabled={!valid} onClick={() => void submit()}>
              Withdraw {lamports > 0 ? `${formatSol(lamports)} SOL` : ''}
            </Button>
          </>
        )
      }
    >
      {sig ? (
        <div className="text-sm text-muted">
          Confirmed on-chain.{' '}
          <a className="text-accent hover:underline" href={solscanTx(sig)} target="_blank" rel="noreferrer noopener">View on {EXPLORER_NAME}</a>
        </div>
      ) : (
        <div className="space-y-4">
          <label className="block">
            <span className="mb-1.5 flex justify-between text-xs text-muted">
              Amount (SOL)
              <button className="text-accent hover:underline" onClick={() => setAmount(exact)}>Max {exact}</button>
            </span>
            <input className="input num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} />
            {lamports > 0 && BigInt(lamports) > balance && <span className="mt-1 block text-xs text-danger">More than your private balance.</span>}
          </label>
          <div className="space-y-2 text-sm">
            <label className="flex cursor-pointer items-center gap-2">
              <input type="radio" checked={!toOther} onChange={() => setToOther(false)} /> Back to {ownerName}
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input type="radio" checked={toOther} onChange={() => setToOther(true)} /> Another address
            </label>
            {toOther && <input className="input font-mono text-xs" placeholder="Solana address" value={recipient} onChange={(e) => setRecipient(e.target.value)} />}
            {toOther && recipient && !isValidAddress(recipient.trim()) && <div className="text-xs text-danger">Not a valid Solana address.</div>}
          </div>
          <Note>Your wallet signs and pays this withdrawal, so it is publicly linked to {ownerName} either way. Keep about {formatSol(FEE_RESERVE_LAMPORTS)} SOL in the wallet for fees.</Note>
          {error && <ErrorNote message={error} />}
        </div>
      )}
    </Dialog>
  )
}

/** Exact SOL text for a lamport amount (no rounding), e.g. 1234500000n -> "1.2345". */
function lamportsText(l: bigint): string {
  const frac = (l % 1_000_000_000n).toString().padStart(9, '0').replace(/0+$/, '')
  return `${l / 1_000_000_000n}${frac ? `.${frac}` : ''}`
}

/** Parses typed SOL into lamports without float rounding; 0 when invalid. */
function toLamports(text: string): number {
  const m = /^(\d*)(?:\.(\d{0,9}))?$/.exec(text.trim())
  if (!m || (!m[1] && !m[2])) return 0
  return Number(m[1] || '0') * 1e9 + Number((m[2] ?? '').padEnd(9, '0'))
}
