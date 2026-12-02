import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowDownToLine, CheckCircle2, CircleDashed, ExternalLink, Loader2, RotateCcw, ShieldCheck, XCircle } from 'lucide-react'
import { Dialog } from '../../components/Dialog'
import { Badge, Button, ErrorNote, Note } from '../../components/ui'
import { cx } from '../../components/cx'
import { useExecution, type ExecSource } from '../../store/execution'
import { useWallets } from '../../store/wallets'
import { useSignerResolver } from '../../hooks/useSigner'
import { formatFiat, formatSol, shortAddress } from '../../lib/format'
import { EXPLORER_NAME, solscanTx } from '../../config/env'
import { useScans } from '../../store/scans'
import { isPayoutKey, txForwarded, type TxStatus } from '../../lib/execution'
import type { WalletRecord } from '../../lib/types'
import { useSession } from '../../store/session'
import { UnlockDialog } from '../wallets/UnlockDialog'
import { ShareButton } from '../../components/ShareButton'

const COPY: Record<ExecSource, { title: string; verb: string }> = {
  cleanup: { title: 'Review cleanup', verb: 'Clean up' },
  incinerator: { title: 'Review burn', verb: 'Burn & close' },
  rent: { title: 'Review rent recovery', verb: 'Recover' },
  security: { title: 'Review revocations', verb: 'Revoke' },
  sweep: { title: 'Full sweep · step 2 of 2', verb: 'Sweep' },
}

const OP_LABEL = {
  close: 'Close account',
  'burn-close': 'Burn + close',
  'nft-burn': 'Burn NFT',
  'cnft-burn': 'Burn cNFT',
  revoke: 'Revoke approval',
} as const

function TxIcon({ s }: { s: TxStatus | undefined }) {
  if (!s || s.state === 'ready') return <CircleDashed size={14} className="text-faint" />
  if (s.state === 'confirmed') return <CheckCircle2 size={14} className="text-ok" />
  if (s.state === 'failed') return <XCircle size={14} className="text-danger" />
  return <Loader2 size={14} className="animate-spin text-accent" />
}

function txLabel(s: TxStatus | undefined): string {
  if (!s || s.state === 'ready') return 'Ready'
  if (s.state === 'signing') return 'Waiting for signature'
  if (s.state === 'sending') return 'Confirming on-chain'
  if (s.state === 'confirmed') return 'Confirmed'
  return 'Failed'
}

/**
 * Preview → sign → per-wallet status → results. Nothing is reported as
 * recovered until its transaction is confirmed on-chain.
 */
export function ExecutionDialog() {
  const ex = useExecution()
  const wallets = useWallets((s) => s.wallets)
  const resolve = useSignerResolver()
  const solPrice = useScans((s) => s.solPriceUsd)
  const open = ex.phase === 'preview' || ex.phase === 'running' || ex.phase === 'done'
  const unlocked = useSession((s) => s.unlocked)
  const [unlocking, setUnlocking] = useState<WalletRecord | null>(null)
  const running = ex.phase === 'running'

  const confirmed = useMemo(() => {
    let recovered = 0
    let fees = 0
    let count = 0
    for (const list of Object.values(ex.tx))
      for (const s of list)
        if (s.state === 'confirmed') {
          recovered += s.recoveredLamports
          fees += s.feeLamports
          count++
        }
    return { recovered, fees, count }
  }, [ex.tx])

  if (!ex.plan) return null
  const plan = ex.plan
  const { title, verb } = COPY[ex.source ?? 'cleanup']
  const failedCount = Object.values(ex.tx)
    .flat()
    .filter((s) => s.state === 'failed').length
  const anyStarted = Object.values(ex.tx)
    .flat()
    .some((s) => s.state !== 'ready')
  const net = plan.rentLamports - plan.feeLamports
  const converted = Object.values(ex.bonus).reduce((n, v) => n + v, 0)
  const gained = confirmed.recovered + converted
  const txCount = plan.wallets.reduce((s, w) => s + w.txs.length, 0)
  const payoutName = ex.payout ? (wallets.find((w) => w.address === ex.payout)?.name ?? shortAddress(ex.payout)) : ''

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(o) => !o && ex.reset()}
        dismissable={!running}
        width="lg"
        title={ex.phase === 'done' ? 'Results' : title}
        description={ex.phase === 'done' ? 'Only transactions confirmed on-chain are counted.' : 'Every transaction below was simulated against the current chain state. Review before signing.'}
        footer={
          ex.phase === 'done' ? (
            <>
              {gained > 0 && <ShareButton kind={ex.source ?? 'cleanup'} lamports={gained} usd={solPrice != null ? (gained / 1e9) * solPrice : null} items={plan.opCount} />}
              <Button variant="primary" onClick={() => ex.reset()}>
                Done
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" disabled={running} onClick={() => ex.reset()}>
                {anyStarted ? 'Close' : 'Cancel'}
              </Button>
              <Button variant="primary" loading={running} disabled={!txCount || anyStarted} onClick={() => void ex.runAll(wallets, resolve)}>
                {verb} · sign {txCount} tx
              </Button>
            </>
          )
        }
      >
        {/* Summary strip */}
        <div className="mb-5 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-4">
          {(ex.phase === 'done'
            ? [
                { k: 'Confirmed tx', v: String(confirmed.count) },
                {
                  k: converted > 0 ? 'SOL back (incl. dust)' : 'SOL recovered',
                  v: formatSol(gained),
                  accent: true,
                },
                { k: 'Fees paid', v: formatSol(confirmed.fees) },
                { k: 'Failed', v: String(failedCount) },
              ]
            : [
                { k: 'Operations', v: String(plan.opCount) },
                {
                  k: 'Est. rent back',
                  v: `${formatSol(plan.rentLamports)} SOL`,
                },
                { k: 'Est. fees', v: `${formatSol(plan.feeLamports)} SOL` },
                {
                  k: 'Est. net',
                  v: `${formatSol(net, { sign: true })} SOL`,
                  accent: net > 0,
                },
              ]
          ).map((m) => (
            <div key={m.k} className="bg-surface px-3.5 py-3">
              <div className="eyebrow">{m.k}</div>
              <div className={cx('num mt-1 text-[15px]', m.accent ? 'text-accent' : 'text-fg')}>{m.v}</div>
            </div>
          ))}
        </div>
        {ex.phase !== 'done' && solPrice != null && plan.rentLamports > 0 && (
          <div className="-mt-3 mb-4 text-right text-xs text-faint">≈ {formatFiat((net / 1e9) * solPrice)} net at current SOL price</div>
        )}

        {converted > 0 && (
          <div className="-mt-2 mb-4 flex items-center gap-2 text-xs text-muted">
            <CheckCircle2 size={13} className="text-ok" /> Step 1 converted dust into {formatSol(converted)} SOL (confirmed).
          </div>
        )}

        {ex.stepError && <ErrorNote title="Step 2 couldn't start" message={`${ex.stepError} The SOL from step 1 is already in your wallet; run the sweep again for the rest.`} />}

        {ex.payout && (
          <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-line px-4 py-3 text-xs leading-relaxed">
            <ArrowDownToLine size={14} className="mt-px shrink-0 text-accent" />
            <div className="min-w-0 text-muted">
              <span className="text-fg">Everything goes to {payoutName}</span>
              <div className="mt-0.5 break-all font-mono text-2xs text-faint">{ex.payout}</div>
              <div className="mt-1">Closed accounts pay their rent straight to this wallet, and each wallet's converted SOL is sent here in the same signing. NFT rent and a small fee reserve stay where they are.</div>
            </div>
          </div>
        )}

        <ShieldSummary />

        {!txCount && ex.phase !== 'done' && <ErrorNote title="Nothing can be executed" message="Every selected operation failed preparation. See the reasons below." />}

        <div className="space-y-3">
          {plan.wallets.map((wp) => {
            const w = wallets.find((x) => x.address === wp.wallet)
            const st = ex.wallet[wp.wallet]
            const list = ex.tx[wp.wallet] ?? []
            const lowBalance = wp.solBalance < wp.feeLamports
            return (
              <div key={wp.wallet} className="rounded-md border border-line">
                <div className="flex flex-wrap items-center gap-3 border-b border-line px-3.5 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium">{w?.name ?? shortAddress(wp.wallet)}</div>
                    <div className="font-mono text-2xs text-faint">{shortAddress(wp.wallet, 6)}</div>
                  </div>
                  <div className="num text-right text-xs text-muted">
                    {wp.ops.length} ops · {formatSol(wp.rentLamports)} back · {formatSol(wp.feeLamports)} fees
                    {ex.payout && ex.payout !== wp.wallet && (
                      <div className="text-faint">→ {formatSol(wp.txs.reduce((n, _, i) => n + txForwarded(wp, i), 0))} SOL to {payoutName}</div>
                    )}
                  </div>
                  {st?.state === 'done' && <Badge tone="ok">Complete</Badge>}
                  {st?.state === 'error' && <Badge tone="danger">Partly failed</Badge>}
                  {st?.state === 'running' && <Badge tone="accent">Running</Badge>}
                </div>

                {lowBalance && wp.txs.length > 0 && (
                  <div className="border-b border-line px-3.5 py-2">
                    <Note tone="warn">This wallet holds {formatSol(wp.solBalance)} SOL, less than the estimated fees. Transactions may fail.</Note>
                  </div>
                )}
                {st?.state === 'needs-signer' && w && (
                  <div className="flex flex-wrap items-center gap-3 border-b border-line bg-warn/5 px-3.5 py-2.5 text-xs text-warn">
                    <AlertTriangle size={14} />
                    <span className="min-w-0 flex-1">{st.message}</span>
                    {w.kind === 'keystore' && !unlocked.has(w.address) ? (
                      <Button size="sm" onClick={() => setUnlocking(w)}>
                        Unlock
                      </Button>
                    ) : (
                      <Button size="sm" onClick={() => void ex.runOne(w, resolve)}>
                        Continue
                      </Button>
                    )}
                  </div>
                )}

                <div className="divide-y divide-line">
                  {wp.txs.map((t, i) => {
                    const s = list[i]
                    const ops = wp.ops.filter((o) => t.keys.includes(o.key))
                    const transfer = t.keys.find(isPayoutKey)
                    return (
                      <div key={i} className="flex items-center gap-3 px-3.5 py-2 text-xs">
                        <TxIcon s={s} />
                        <span className="min-w-0 flex-1 truncate text-muted">
                          <span className="text-fg">Tx {i + 1}</span>
                          {ops.length > 0 && (
                            <>
                              {' '}
                              · {ops.length} × {[...new Set(ops.map((o) => OP_LABEL[o.kind]))].join(', ')} ·{' '}
                              {ops
                                .map((o) => o.label)
                                .slice(0, 3)
                                .join(', ')}
                              {ops.length > 3 && ` +${ops.length - 3}`}
                            </>
                          )}
                          {transfer && ` · send ${formatSol(wp.forwarded[transfer] ?? 0)} converted SOL to ${payoutName}`}
                        </span>
                        <span className={cx('whitespace-nowrap', s?.state === 'failed' ? 'text-danger' : s?.state === 'confirmed' ? 'text-ok' : 'text-faint')}>{txLabel(s)}</span>
                        {s && 'signature' in s && s.signature && (
                          <a href={solscanTx(s.signature)} target="_blank" rel="noreferrer noopener" className="text-faint hover:text-fg" aria-label={`View on ${EXPLORER_NAME}`}>
                            <ExternalLink size={12} />
                          </a>
                        )}
                      </div>
                    )
                  })}
                  {list.map((s, i) =>
                    s.state === 'failed' ? (
                      <div key={`e${i}`} className="px-3.5 py-1.5 text-xs text-danger/90">
                        Tx {i + 1}: {s.error}
                      </div>
                    ) : null,
                  )}
                  {wp.skipped.map((sk) => (
                    <div key={sk.key} className="flex items-start gap-3 px-3.5 py-2 text-xs">
                      <span className="mt-1 size-1.5 shrink-0 rounded-full bg-faint" />
                      <span className="min-w-0 flex-1 text-faint">
                        <span className="text-muted">Skipped {sk.label}:</span> {sk.error}
                      </span>
                    </div>
                  ))}
                </div>

                {st?.state === 'error' && w && !running && (
                  <div className="flex items-center justify-between gap-3 border-t border-line px-3.5 py-2">
                    <span className="text-xs text-faint">Failed transactions made no changes; only their network fee may have been charged.</span>
                    <Button size="sm" icon={<RotateCcw size={12} />} onClick={() => void ex.retryFailed(w, resolve)}>
                      Retry failed
                    </Button>
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {ex.phase !== 'done' && (
          <p className="mt-4 text-xs leading-relaxed text-faint">
            Extension wallets show one approval for all of a wallet's transactions. For several extension accounts, you will be asked to switch accounts between wallets. Burned assets are destroyed
            permanently; burning does not erase public transaction history.
          </p>
        )}
      </Dialog>
      {unlocking && (
        <UnlockDialog
          wallets={[unlocking]}
          open
          onOpenChange={(o) => {
            if (o) return
            const w = unlocking
            setUnlocking(null)
            // Signing continues on its own once the keystore is unlocked.
            if (useSession.getState().unlocked.has(w.address)) void ex.runOne(w, resolve)
          }}
        />
      )}
    </>
  )
}

/** Before signing: where the proceeds go. After: what was shielded. */
function ShieldSummary() {
  const ex = useExecution()
  const wallets = useWallets((s) => s.wallets)
  const entries = Object.entries(ex.shieldPlan)
  if (!entries.length) return null
  const name = (a: string) => wallets.find((w) => w.address === a)?.name ?? shortAddress(a)
  const on = entries.filter(([, g]) => g.ok).map(([a]) => a)
  const off = entries.filter(([, g]) => !g.ok)
  const reason = off.length ? (off[0][1] as Extract<(typeof off)[0][1], { ok: false }>).reason : ''

  if (ex.phase === 'done' && on.length) {
    return (
      <div className="mb-4 space-y-1.5 rounded-xl border border-accent/25 bg-accent-soft/40 px-4 py-3 text-xs">
        {on.map((a) => {
          const s = ex.shield[a]
          return (
            <div key={a} className="flex items-center gap-2">
              {!s || s.state === 'running' ? (
                <Loader2 size={13} className="animate-spin text-accent" />
              ) : s.state === 'shielded' ? (
                <ShieldCheck size={13} className="text-ok" />
              ) : (
                <AlertTriangle size={13} className="text-warn" />
              )}
              <span className="min-w-0 flex-1 text-muted">
                <span className="text-fg">{name(a)}</span>
                {' · '}
                {!s || s.state === 'running'
                  ? 'Depositing into Privacy Rings…'
                  : s.state === 'shielded'
                    ? `Shielded ${formatSol(s.lamports)} SOL`
                    : s.state === 'skipped'
                      ? `Not shielded: ${s.reason}`
                      : `Claimed, not shielded: ${s.error}`}
              </span>
              {s?.state === 'shielded' && (
                <a href={solscanTx(s.signature)} target="_blank" rel="noreferrer noopener" className="text-faint hover:text-fg" aria-label={`View deposit on ${EXPLORER_NAME}`}>
                  <ExternalLink size={12} />
                </a>
              )}
            </div>
          )
        })}
      </div>
    )
  }
  if (ex.phase === 'done') return null

  return (
    <div className={cx('mb-4 flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs leading-relaxed', on.length ? 'border-accent/25 bg-accent-soft/40' : 'border-line')}>
      <ShieldCheck size={14} className={cx('mt-px shrink-0', on.length ? 'text-accent' : 'text-faint')} />
      <div className="text-muted">
        {on.length > 0 && (
          <div>
            <span className="text-fg">Then shielded:</span> once confirmed, the SOL that comes back to {on.map(name).join(', ')} is deposited into Privacy Rings (a few SOL-thousandths stay for fees).
            The deposit itself is public on-chain.
          </div>
        )}
        {off.length > 0 && (
          <div className={on.length ? 'mt-1' : ''}>
            <span className="text-fg">{on.length ? `${off.map(([a]) => name(a)).join(', ')} stays public:` : 'Proceeds stay public:'}</span> {reason}{' '}
            <Link to="/privacy" onClick={() => ex.reset()} className="text-accent hover:underline">
              Privacy
            </Link>
          </div>
        )}
      </div>
    </div>
  )
}
