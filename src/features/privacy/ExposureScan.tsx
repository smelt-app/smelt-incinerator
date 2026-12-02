import { useMemo, useState } from 'react'
import { Link2, Radar, ScanSearch } from 'lucide-react'
import { usePortfolio } from '../../hooks/usePortfolio'
import { Address, Badge, Button, EmptyState, ErrorNote, Metric, Note, Tip } from '../../components/ui'
import { cx } from '../../components/cx'
import { WalletFilter } from '../flow/WalletFilter'
import { analyzeExposure, exposureScore, recommendations, type Exposure } from '../../lib/privacy/exposure'
import { describeError } from '../../lib/solana/rpc'
import { formatFiat, timeAgo } from '../../lib/format'

/** What ordinary public Solana activity reveals about a wallet. Unrelated to Privacy Rings. */
export function ExposureScan() {
  const p = usePortfolio()
  const [walletAddr, setWalletAddr] = useState(p.wallets[0]?.wallet.address ?? '')
  const [result, setResult] = useState<Exposure | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const view = p.wallets.find((v) => v.wallet.address === walletAddr)
  const names = useMemo(() => new Map(p.wallets.map((v) => [v.wallet.address, v.wallet.name])), [p.wallets])

  const run = async () => {
    if (!view?.scan) return
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      setResult(await analyzeExposure(view.scan, p.wallets.map((v) => v.wallet.address), p.solPriceUsd))
    } catch (e) {
      setError(describeError(e))
    } finally {
      setBusy(false)
    }
  }

  const scored = result ? exposureScore(result) : null

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <WalletFilter views={p.wallets} value={walletAddr} onChange={(v) => { setWalletAddr(v); setResult(null) }} allLabel="Choose a wallet" />
        <Button variant="primary" icon={<ScanSearch size={14} />} loading={busy} disabled={!view?.scan} onClick={() => void run()}>
          Scan public exposure
        </Button>
        <span className="text-xs text-faint">Reads public data only: balances, holdings and the 40 most recent transactions.</span>
      </div>
      {error && <ErrorNote message={error} />}
      {!result ? (
        <div className="panel">
          <EmptyState
            icon={<Radar size={16} />}
            title="What can strangers learn from this wallet?"
            body="Everything on Solana is public. The scan shows what this wallet's balances, holdings and history reveal, which of your wallets are visibly linked, and how to reduce that. It does not reflect Privacy Rings, which is separate."
          />
        </div>
      ) : (
        scored && (
          <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
            <div className="space-y-4">
              <div className="panel px-5 py-5 text-center">
                <div className="eyebrow">Public privacy score</div>
                <div className={cx('num mt-3 text-5xl font-medium', scored.score >= 75 ? 'text-ok' : scored.score >= 45 ? 'text-warn' : 'text-danger')}>{scored.score}</div>
                <div className="mt-1 text-xs text-faint">out of 100 · higher reveals less</div>
                <div className="mt-5 grid grid-cols-2 gap-4 border-t border-line pt-4 text-left">
                  <Metric label="Transactions" value={result.txCountCapped ? '1,000+' : result.txCount} />
                  <Metric label="Visible value" value={formatFiat(result.visibleValueUsd, { compact: true })} />
                  <Metric label="Tokens shown" value={result.visibleTokens} />
                  <Metric label="NFTs shown" value={result.visibleNfts} />
                </div>
                {result.firstSeen && <div className="mt-4 text-xs text-faint">Active since {new Date(result.firstSeen).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}{result.lastSeen ? ` · last ${timeAgo(result.lastSeen)}` : ''}</div>}
              </div>
              <div className="panel px-4 py-3.5">
                <div className="mb-2 text-sm font-medium">How the score is calculated</div>
                {scored.factors.length ? (
                  <ul className="space-y-3">
                    {scored.factors.map((f) => (
                      <li key={f.label} className="text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-fg">{f.label}</span>
                          <span className="num text-danger">−{f.cost}</span>
                        </div>
                        <div className="mt-0.5 leading-relaxed text-muted">{f.detail}</div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="text-xs text-muted">Nothing notable was found. Starts at 100.</div>
                )}
              </div>
            </div>
            <div className="space-y-4">
              <div className="panel">
                <div className="border-b border-line px-4 py-3">
                  <div className="text-sm font-medium">Direct counterparties</div>
                  <div className="text-xs text-faint">From {result.sampled} recent transactions. Only direct transfers count as evidence.</div>
                </div>
                {result.counterparties.length ? (
                  <ul className="divide-y divide-line">
                    {result.counterparties.slice(0, 10).map((c) => (
                      <li key={c.address} className="flex items-center gap-3 px-4 py-2.5 text-xs">
                        {c.yours ? (
                          <Tip content="This is one of your wallets. The direct transfer publicly links them.">
                            <Link2 size={13} className="text-warn" />
                          </Tip>
                        ) : (
                          <span className="size-[13px]" />
                        )}
                        <span className="min-w-0 flex-1">{c.yours ? <span className="text-fg">{names.get(c.address)}</span> : <Address address={c.address} chars={6} />}</span>
                        {c.yours && <Badge tone="warn">Your wallet</Badge>}
                        <span className="num text-faint">{c.count}×</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="px-4 py-6 text-center text-xs text-muted">No direct transfers in the sampled transactions.</div>
                )}
              </div>
              <div className="panel px-4 py-3.5">
                <div className="mb-2 text-sm font-medium">Recommendations</div>
                <ul className="space-y-2">
                  {recommendations(result).map((r) => (
                    <li key={r} className="flex gap-2.5 text-xs leading-relaxed text-muted">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-accent" />
                      {r}
                    </li>
                  ))}
                </ul>
              </div>
              <Note>This scan covers ordinary public Solana activity. It is unrelated to Privacy Rings, which protects only what happens inside its own pool.</Note>
            </div>
          </div>
        )
      )}
    </div>
  )
}
