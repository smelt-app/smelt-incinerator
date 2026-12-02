import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Flame } from 'lucide-react'
import { usePortfolio } from '../hooks/usePortfolio'
import { useScans } from '../store/scans'
import { useExecution } from '../store/execution'
import { useActivity } from '../store/activity'
import { Button, EmptyState, Note, Segmented, TokenIcon } from '../components/ui'
import { Dialog } from '../components/Dialog'
import { useSettings } from '../store/settings'
import { metaIcons } from '../lib/tokenIcon'
import { AccountTable } from '../features/flow/AccountTable'
import { CnftList } from '../features/flow/CnftList'
import { ActivityList } from '../features/activity/ActivityList'
import { Disclosure, Hero, WalletScope } from '../features/flow/hero'
import { useWalletScope } from '../features/flow/useWalletScope'
import { opsFromSelection, selectionSummary } from '../features/flow/ops'
import { assetName, eligibility } from '../lib/classify'
import { formatFiat, formatSol } from '../lib/format'
import type { TokenAccountEntry } from '../lib/types'
import { EXPLORER_NAME } from '../config/env'

type Tab = 'tokens' | 'nfts' | 'cnfts'

export default function Incinerator() {
  const all = usePortfolio()
  const signing = all.wallets.filter((v) => v.wallet.kind !== 'watch')
  const scope = useWalletScope(signing)
  const [tab, setTab] = useState<Tab>('tokens')
  // Burning is permanent, so nothing is ever preselected.
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const ex = useExecution()
  const inFlight = useScans((s) => s.inFlight)
  const pricing = useScans((s) => s.pricing)
  const entries = useActivity((s) => s.entries)
  const threshold = useSettings((s) => s.dustThresholdUsd)
  const [confirming, setConfirming] = useState(false)

  const p = usePortfolio(scope.chosen)
  const rows = useMemo(() => {
    const out: Record<'tokens' | 'nfts', TokenAccountEntry[]> = { tokens: [], nfts: [] }
    for (const s of p.scans)
      for (const a of s.accounts) {
        if (a.assetClass === 'native' || (eligibility(a).status === 'closable' && a.amountRaw === 0n)) continue
        if (a.assetClass === 'fungible') out.tokens.push(a)
        else out.nfts.push(a)
      }
    return out
  }, [p.scans])
  const cnfts = useMemo(() => p.scans.flatMap((s) => s.compressed.filter((c) => !c.burnt)), [p.scans])
  const ops = useMemo(() => opsFromSelection(selected, p.accounts, cnfts), [selected, p.accounts, cnfts])
  const sum = selectionSummary(ops)
  const names = new Map(all.wallets.map((v) => [v.wallet.address, v.wallet.name]))
  const scopeSet = new Set(scope.chosen)
  // Anything worth at least the dust threshold needs a second, explicit yes before it is destroyed.
  const valuable = [...selected].map((k) => p.accounts.get(k)).filter((a): a is TokenAccountEntry => !!a && (a.valueUsd ?? 0) >= threshold)
  const burn = () => {
    setConfirming(false)
    void ex.start('incinerator', ops, p.accounts)
  }
  const history = entries.filter((e) => scopeSet.has(e.wallet) && (e.type === 'token-burn' || e.type === 'nft-burn'))

  if (!signing.length) {
    return (
      <div className="mx-auto max-w-xl pt-10">
        <EmptyState icon={<Flame size={18} />} title="Add a wallet that can sign" body="Burning needs a connected extension or an imported keystore. Watch-only wallets can be tracked but not burned from." />
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-4xl">
      <Hero pill="Burn" title="Burn what you don't want" body="Destroy spam tokens and unwanted NFTs for good, and get back the rent their accounts were holding.">
        <WalletScope signing={signing} scope={scope} onChange={() => setSelected(new Set())} />
      </Hero>

      <div className="mt-10 mb-3 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'tokens', label: 'Tokens', count: rows.tokens.length },
            { value: 'nfts', label: 'NFTs', count: rows.nfts.length },
            { value: 'cnfts', label: 'Compressed', count: cnfts.length },
          ]}
        />
        {selected.size > 0 && (
          <button className="text-xs text-muted hover:text-fg" onClick={() => setSelected(new Set())}>
            Clear {selected.size} selected
          </button>
        )}
      </div>

      {tab === 'tokens' && (
        <Note tone="warn" className="mb-3">
          Some of these may be worth something. Check the value first; small balances can be <Link to="/dust" className="underline underline-offset-2">converted to SOL</Link> instead.
        </Note>
      )}

      {tab === 'cnfts' ? (
        <CnftList cnfts={cnfts} selected={selected} onChange={setSelected} names={names} das={p.scans.some((s) => s.dasAvailable)} />
      ) : (
        <AccountTable
          rows={rows[tab]}
          wallets={p.wallets.map((v) => v.wallet)}
          selected={selected}
          onChange={setSelected}
          inFlight={inFlight}
          loading={p.loading}
          showWallet={scope.chosen.length > 1}
          primary="value"
          bulkMaxUsd={threshold}
          emptyText={tab === 'nfts' ? 'No NFTs in these wallets.' : 'No tokens in these wallets.'}
        />
      )}

      <Dialog
        open={confirming}
        onOpenChange={setConfirming}
        width="sm"
        title="Burn tokens with real value?"
        description="Burning destroys them for good. Nobody gets this value, you included."
        footer={
          <>
            <Link to="/dust" className="mr-auto text-sm text-accent hover:underline">
              Convert to SOL instead
            </Link>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Keep them
            </Button>
            <Button variant="danger" icon={<Flame size={14} />} onClick={burn}>
              Burn anyway
            </Button>
          </>
        }
      >
        <div className="flex items-start gap-2.5 rounded-md border border-warn/25 bg-warn/6 px-3.5 py-3 text-sm text-warn">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <span>
            {valuable.length === 1 ? 'This token is' : `These ${valuable.length} tokens are`} worth about {formatFiat(valuable.reduce((n, a) => n + (a.valueUsd ?? 0), 0))}.
          </span>
        </div>
        <ul className="mt-3 divide-y divide-line rounded-md border border-line">
          {valuable.map((a) => (
            <li key={a.address} className="flex items-center gap-3 px-3.5 py-2.5 text-sm">
              <TokenIcon src={metaIcons(a.meta)} mint={a.mint} label={assetName(a)} size={22} />
              <span className="min-w-0 flex-1 truncate">{assetName(a)}</span>
              <span className="num text-warn">{formatFiat(a.valueUsd)}</span>
            </li>
          ))}
        </ul>
      </Dialog>

      {/* Floating action bar, above the tab bar on phones */}
      <div className="sticky bottom-24 z-20 mt-5 flex justify-center lg:bottom-6">
        <div className="panel flex w-full max-w-xl items-center gap-4 rounded-full py-2 pr-2 pl-6 shadow-[0_20px_60px_-20px_rgba(0,0,0,0.8)]">
          <div className="min-w-0 flex-1 text-sm">
            {sum.count ? (
              <>
                <span className="num text-fg">+{formatSol(sum.rentLamports)} SOL</span>
                <span className="text-faint"> back</span>
                {sum.burnValueUsd > 0 && <span className="num text-warn"> · destroys ≈ {formatFiat(sum.burnValueUsd)}</span>}
              </>
            ) : (
              <span className="text-faint">Pick what to burn</span>
            )}
          </div>
          <Button
            variant="primary"
            icon={<Flame size={15} />}
            disabled={!sum.count || ex.phase !== 'idle' || pricing}
            loading={ex.phase === 'planning'}
            onClick={() => (valuable.length ? setConfirming(true) : burn())}
          >
            {ex.phase === 'planning' ? 'Simulating…' : pricing ? 'Pricing…' : `Burn ${sum.count || ''}`.trim()}
          </Button>
        </div>
      </div>
      {ex.planError && <div className="mt-3 text-center text-sm text-danger">{ex.planError}</div>}
      <p className="mt-3 text-center text-xs text-faint">Permanent and irreversible. Simulated before you sign; past transfers stay in Solana's public history.</p>

      <Disclosure label="Burn history" count={history.length} className="mt-10">
        <div className="panel">
          {history.length ? (
            <ActivityList entries={history.slice(0, 20)} names={names} />
          ) : (
            <EmptyState icon={<Flame size={18} />} title="Nothing burned yet" body={`Confirmed burns are listed here with links to ${EXPLORER_NAME}.`} />
          )}
        </div>
      </Disclosure>
    </div>
  )
}
