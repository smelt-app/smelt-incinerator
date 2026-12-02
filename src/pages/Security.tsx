import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, FileSearch, ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react'
import { usePortfolio } from '../hooks/usePortfolio'
import { useScans } from '../store/scans'
import { useExecution } from '../store/execution'
import { Address, Badge, Button, Checkbox, EmptyState, ErrorNote, Note, PageHeader, Segmented, SectionTitle } from '../components/ui'
import { cx } from '../components/cx'
import { KindIcon } from '../features/flow/ScopePicker'
import { analyzeAccount, SEVERITY_RANK, walletSecurityScore, type Finding, type Severity } from '../lib/security'
import { decodeTransaction, inspectTransaction, type Inspection } from '../lib/inspect'
import { formatSol, shortAddress } from '../lib/format'
import type { PlannedOp } from '../lib/types'

const SEV: Record<Severity, { label: string; tone: 'danger' | 'warn' | 'neutral'; icon: typeof ShieldAlert }> = {
  high: { label: 'High', tone: 'danger', icon: ShieldAlert },
  medium: { label: 'Medium', tone: 'warn', icon: AlertTriangle },
  low: { label: 'Low', tone: 'neutral', icon: ShieldOff },
}

export default function Security() {
  const p = usePortfolio()
  const tokens = useScans((s) => s.tokens)
  const inFlight = useScans((s) => s.inFlight)
  const ex = useExecution()
  const [sev, setSev] = useState<'all' | Severity>('all')
  const [revokeSel, setRevokeSel] = useState<Set<string>>(new Set())
  const [tab, setTab] = useState<'findings' | 'inspector'>('findings')

  const findings = useMemo(() => {
    const out: Finding[] = []
    for (const s of p.scans) for (const a of s.accounts) out.push(...analyzeAccount(a, tokens.get(a.mint)))
    return out.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])
  }, [p.scans, tokens])

  const byWallet = useMemo(() => {
    const m = new Map<string, Finding[]>()
    for (const f of findings) m.set(f.wallet, [...(m.get(f.wallet) ?? []), f])
    return m
  }, [findings])

  const shown = sev === 'all' ? findings : findings.filter((f) => f.severity === sev)
  const counts = { high: findings.filter((f) => f.severity === 'high').length, medium: findings.filter((f) => f.severity === 'medium').length, low: findings.filter((f) => f.severity === 'low').length }
  const signingSet = new Set(p.wallets.filter((v) => v.wallet.kind !== 'watch').map((v) => v.wallet.address))
  const revocable = findings.filter((f) => f.action === 'revoke' && signingSet.has(f.wallet) && !inFlight.has(f.account))

  const startRevoke = () => {
    const ops: PlannedOp[] = revocable
      .filter((f) => revokeSel.has(f.account))
      .map((f) => ({ key: f.account, wallet: f.wallet, kind: 'revoke', mint: f.mint, label: f.label, rentLamports: 0, burnValueUsd: null }))
    void ex.start('security', ops, p.accounts)
  }

  return (
    <div>
      <PageHeader
        title="Security"
        description="Checks every token you hold for risky permissions, approvals and scam patterns, in plain language. Paste any transaction into the inspector to see what it would do before you sign it elsewhere."
        actions={<Segmented value={tab} onChange={setTab} options={[{ value: 'findings', label: 'Wallet checks', count: findings.length }, { value: 'inspector', label: 'Transaction inspector' }]} />}
      />

      {tab === 'inspector' ? (
        <Inspector myWallets={p.wallets.map((v) => v.wallet.address)} />
      ) : (
        <>
          {/* Wallet overview */}
          <div className="mb-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {p.wallets.map((v) => {
              const fs = byWallet.get(v.wallet.address) ?? []
              const score = walletSecurityScore(fs)
              const high = fs.filter((f) => f.severity === 'high').length
              return (
                <div key={v.wallet.address} className="panel flex items-center gap-4 px-4 py-3.5">
                  <div className={cx('relative flex size-12 shrink-0 items-center justify-center rounded-full border-2', !v.scan ? 'border-line' : score >= 80 ? 'border-ok/60' : score >= 50 ? 'border-warn/60' : 'border-danger/60')}>
                    <span className="num text-sm">{v.scan ? score : '–'}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-[13px]">
                      <KindIcon kind={v.wallet.kind} /> <span className="truncate">{v.wallet.name}</span>
                    </div>
                    <div className="mt-0.5 text-xs text-faint">
                      {!v.scan ? (v.error ? 'Scan failed' : 'Scanning…') : fs.length ? `${high ? `${high} high · ` : ''}${fs.length} finding${fs.length === 1 ? '' : 's'}` : 'No issues found'}
                    </div>
                  </div>
                  {v.scan && !fs.length && <CheckCircle2 size={16} className="text-ok" />}
                </div>
              )
            })}
          </div>

          {revocable.length > 0 && (
            <div className="mb-6 rounded-lg border border-danger/25 bg-danger/5 px-4 py-3.5">
              <div className="flex flex-wrap items-center gap-3">
                <ShieldAlert size={16} className="text-danger" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{revocable.length} active token approval{revocable.length === 1 ? '' : 's'}</div>
                  <div className="text-xs text-muted">Approvals let another address spend your tokens. Select the ones to revoke; revoking costs only the network fee.</div>
                </div>
                <Button variant="danger" disabled={!revokeSel.size || ex.phase !== 'idle'} loading={ex.phase === 'planning'} onClick={startRevoke}>
                  Revoke {revokeSel.size || ''}
                </Button>
              </div>
              <ul className="mt-3 divide-y divide-danger/10">
                {revocable.map((f) => (
                  <li key={f.id} className="flex items-center gap-3 py-2 text-xs">
                    <Checkbox
                      checked={revokeSel.has(f.account)}
                      onChange={() => {
                        const next = new Set(revokeSel)
                        if (next.has(f.account)) next.delete(f.account)
                        else next.add(f.account)
                        setRevokeSel(next)
                      }}
                      label={`Revoke ${f.label}`}
                    />
                    <span className="min-w-0 flex-1 truncate">{f.explain}</span>
                    <span className="text-faint">{p.wallets.find((v) => v.wallet.address === f.wallet)?.wallet.name}</span>
                  </li>
                ))}
              </ul>
              {ex.planError && <div className="mt-2 text-xs text-danger">{ex.planError}</div>}
            </div>
          )}

          <SectionTitle
            aside={
              <Segmented
                size="sm"
                value={sev}
                onChange={setSev}
                options={[
                  { value: 'all', label: 'All', count: findings.length },
                  { value: 'high', label: 'High', count: counts.high },
                  { value: 'medium', label: 'Medium', count: counts.medium },
                  { value: 'low', label: 'Low', count: counts.low },
                ]}
              />
            }
          >
            Findings
          </SectionTitle>
          <div className="panel">
            {p.loading && !p.scans.length ? (
              <div className="px-4 py-10 text-center text-sm text-muted">Scanning wallets…</div>
            ) : !shown.length ? (
              <EmptyState icon={<ShieldCheck size={16} />} title={findings.length ? 'Nothing at this level' : 'No issues found'} body="No risky approvals, authorities or scam tokens were detected in the scanned wallets." />
            ) : (
              <ul className="divide-y divide-line">
                {shown.map((f) => {
                  const s = SEV[f.severity]
                  return (
                    <li key={f.id} className="flex items-start gap-3 px-4 py-3">
                      <s.icon size={15} className={cx('mt-0.5 shrink-0', f.severity === 'high' ? 'text-danger' : f.severity === 'medium' ? 'text-warn' : 'text-faint')} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-[13px]">
                          {f.title}
                          <Badge tone={s.tone}>{s.label}</Badge>
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-muted">{f.explain}</p>
                        <div className="mt-1.5 flex items-center gap-3 text-2xs text-faint">
                          <span>{p.wallets.find((v) => v.wallet.address === f.wallet)?.wallet.name ?? shortAddress(f.wallet)}</span>
                          <Address address={f.mint} />
                        </div>
                      </div>
                      {f.action === 'burn' && signingSet.has(f.wallet) && (
                        <Link to="/incinerator">
                          <Button size="sm">Burn</Button>
                        </Link>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  )
}

function Inspector({ myWallets }: { myWallets: string[] }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<Inspection | null>(null)

  const run = async () => {
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      setResult(await inspectTransaction(decodeTransaction(text), myWallets))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
      <div>
        <div className="panel p-4">
          <label className="mb-2 block text-sm font-medium">Serialized transaction</label>
          <textarea className="input h-48 resize-none py-2 font-mono text-xs" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste base64 or base58 transaction bytes" />
          <Button variant="primary" className="mt-3 w-full" icon={<FileSearch size={14} />} disabled={!text.trim()} loading={busy} onClick={() => void run()}>
            Inspect & simulate
          </Button>
          <p className="mt-3 text-xs leading-relaxed text-faint">Nothing is signed or sent. The transaction is decoded locally and simulated against current chain state through your RPC.</p>
        </div>
        {error && <div className="mt-3"><ErrorNote message={error} /></div>}
      </div>
      <div>
        {!result ? (
          <div className="panel">
            <EmptyState icon={<FileSearch size={16} />} title="See before you sign" body="Shows every program the transaction calls, flags approvals and authority changes, and simulates how your wallets' SOL would change." />
          </div>
        ) : (
          <div className="space-y-4">
            {result.warnings.length > 0 ? (
              result.warnings.map((w) => (
                <Note key={w} tone="warn">
                  {w}
                </Note>
              ))
            ) : (
              <Note tone="accent">No risky instructions detected.</Note>
            )}
            {result.sim && (
              <div className="panel px-4 py-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">Simulation</span>
                  {result.sim.ok ? <Badge tone="ok">Would succeed</Badge> : <Badge tone="danger">Would fail</Badge>}
                </div>
                {result.sim.error && <div className="mt-2 font-mono text-xs text-danger">{result.sim.error}</div>}
                {result.sim.solChanges.length > 0 ? (
                  <ul className="mt-3 space-y-1.5">
                    {result.sim.solChanges.map((c) => (
                      <li key={c.address} className="flex items-center justify-between text-xs">
                        <span className="font-mono text-muted">{shortAddress(c.address, 6)}</span>
                        <span className={cx('num', c.change < 0 ? 'text-danger' : c.change > 0 ? 'text-ok' : 'text-faint')}>{formatSol(c.change, { sign: true })} SOL</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="mt-2 text-xs text-faint">None of your wallets are involved.</div>
                )}
                {result.sim.units != null && <div className="mt-2 text-2xs text-faint">{result.sim.units.toLocaleString()} compute units</div>}
              </div>
            )}
            <div className="panel">
              <div className="border-b border-line px-4 py-2.5 text-sm font-medium">
                Instructions <span className="text-xs font-normal text-faint">· fee payer {shortAddress(result.feePayer)}</span>
              </div>
              <ol className="divide-y divide-line">
                {result.instructions.map((ix, i) => (
                  <li key={i} className="px-4 py-2.5 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="num text-faint">{i + 1}</span>
                      <span className="text-fg">{ix.programName ?? shortAddress(ix.program, 6)}</span>
                      {ix.action && <span className="text-muted">· {ix.action}</span>}
                    </div>
                    {ix.risky && <div className="mt-1 pl-5 text-warn">{ix.risky}</div>}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
