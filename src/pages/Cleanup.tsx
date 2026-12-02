import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowRight, KeyRound, RefreshCw, SlidersHorizontal, Sparkles } from 'lucide-react'
import { usePortfolio } from '../hooks/usePortfolio'
import { useScans } from '../store/scans'
import { setSweep, useSettings, WSOL_MINT } from '../store/settings'
import { useExecution } from '../store/execution'
import { MAX_CONVERT, useSweep } from '../store/sweep'
import { Address, Badge, Button, Checkbox, CountUp, EmptyState, ErrorNote, Note, Segmented, Skeleton, Tip } from '../components/ui'
import { cx } from '../components/cx'
import { AccountTable } from '../features/flow/AccountTable'
import { CnftList } from '../features/flow/CnftList'
import { BigNumber, Disclosure, Hero, WalletScope } from '../features/flow/hero'
import { useWalletScope } from '../features/flow/useWalletScope'
import { SweepConvertDialog } from '../features/flow/SweepConvertDialog'
import { SweepSettings } from '../features/flow/SweepSettings'
import { PayoutPicker } from '../features/flow/PayoutPicker'
import { usePayoutTo } from '../hooks/usePayoutTo'
import { useProxyHealth } from '../hooks/useRpcInfo'
import { usePrivacy } from '../store/privacy'
import { useWallets } from '../store/wallets'
import { summarize, sweepCandidates, type SweepAction, type SweepItem, type SweepPart, type SweepParts } from '../lib/sweep'
import { eligibility } from '../lib/classify'
import { formatFiat, formatSol, shortAddress } from '../lib/format'
import { env } from '../config/env'
import type { TokenAccountEntry } from '../lib/types'

type Category = 'convert' | 'close' | 'burn' | 'nfts' | 'revoke' | 'blocked'

const CAN_CONVERT = env.cluster !== 'devnet' // Jupiter has no devnet

export default function Cleanup() {
  const [params] = useSearchParams()
  const all = usePortfolio()
  const signing = all.wallets.filter((v) => v.wallet.kind !== 'watch')
  const scope = useWalletScope(signing)
  // A link from a wallet page preselects just that wallet.
  const [preset, setPreset] = useState(params.get('wallet'))
  const chosen = preset && signing.some((v) => v.wallet.address === preset) ? [preset] : scope.chosen
  const settings = useSettings()
  // The saved sweep config; conversion is forced off where Jupiter isn't available.
  const cfg = settings.sweep
  const parts: SweepParts = { convert: cfg.convert && CAN_CONVERT, empty: cfg.empty, burn: cfg.burn, nfts: cfg.nfts, revoke: cfg.revoke }
  const [customizing, setCustomizing] = useState(false)
  const [cat, setCat] = useState<Category>(CAN_CONVERT ? 'convert' : 'close')
  /** null = derived from the toggles above. */
  const [manual, setManual] = useState<Set<string> | null>(null)
  const ex = useExecution()
  const sweep = useSweep()
  const inFlight = useScans((s) => s.inFlight)
  const pricing = useScans((s) => s.pricing)
  const payoutTo = usePayoutTo()
  const health = useProxyHealth()
  const shielding = usePrivacy((s) => s.shieldByDefault) && !!health?.spr
  const payoutName = useWallets((s) => s.wallets.find((w) => w.address === payoutTo)?.name)

  const p = usePortfolio(chosen)
  const first = p.loading && !p.scans.length

  const cand = useMemo(
    () =>
      sweepCandidates(p.scans, parts, {
        dust: { dustThresholdUsd: settings.dustThresholdUsd, minConvertUsd: settings.minConvertUsd },
        protectedMints: new Set(settings.protectedMints),
        inFlight,
        canConvert: CAN_CONVERT,
        targetMint: WSOL_MINT,
        unpriced: cfg.unpriced,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.scans, cfg, settings.dustThresholdUsd, settings.minConvertUsd, settings.protectedMints, inFlight],
  )
  const selected = manual ?? cand.auto
  const sum = summarize(cand.items, selected)
  const total = sum.convert + sum.close + sum.burn + sum.nft + sum.revoke
  const burning = sum.burn + sum.nft > 0
  // One run converts at most MAX_CONVERT balances (most valuable first), so estimate only those.
  const converting = cand.items.filter((i) => i.action === 'convert' && selected.has(i.key)).sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0))
  const convertUsd = converting.slice(0, MAX_CONVERT).reduce((n, i) => n + (i.valueUsd ?? 0), 0)
  const convertLamports = p.solPriceUsd ? Math.round((convertUsd / p.solPriceUsd) * 1e9) : 0
  const busy = sweep.stage !== 'idle' || ex.phase !== 'idle'

  const by = (a: SweepAction | SweepAction[]) => cand.items.filter((i) => (Array.isArray(a) ? a.includes(i.action) : i.action === a))
  const count = (a: SweepAction | SweepAction[]) => by(a).length
  const blocked = useMemo(() => p.scans.flatMap((s) => s.accounts).filter((a) => eligibility(a).status === 'blocked'), [p.scans])

  const toggle = (k: SweepPart) => {
    setSweep({ [k]: !cfg[k] })
    setManual(null)
  }

  const go = () => {
    const keys = cand.items.filter((i) => selected.has(i.key))
    void sweep.begin({
      wallets: [...new Set(keys.map((i) => i.wallet))],
      convert: keys.filter((i) => i.action === 'convert' && i.account).map((i) => i.account as TokenAccountEntry),
      rest: keys.filter((i) => i.action !== 'convert').map((i) => i.key),
      payout: payoutTo,
    })
  }

  if (!signing.length) {
    return (
      <div className="mx-auto max-w-xl pt-10">
        <EmptyState icon={<Sparkles size={18} />} title="Add a wallet that can sign" body="Sweeping swaps, burns and closes accounts, so it needs a connected extension or an imported keystore. Watch-only wallets stay read-only." />
      </div>
    )
  }

  const PARTS: { k: SweepPart; label: string; n: number; off?: string }[] = [
    { k: 'convert', label: 'Convert dust', n: count('convert'), off: CAN_CONVERT ? undefined : 'Jupiter has no devnet, so conversion only runs on mainnet.' },
    { k: 'empty', label: 'Close empty', n: count('close') },
    { k: 'burn', label: 'Burn junk', n: count('burn') },
    { k: 'revoke', label: 'Revoke approvals', n: count('revoke') },
    { k: 'nfts', label: 'Burn NFTs', n: count(['nft', 'cnft']) },
  ]

  const buttonLabel =
    sweep.stage === 'quoting' || sweep.stage === 'handoff'
      ? sweep.progress || 'Preparing…'
      : ex.phase === 'planning'
        ? ex.progress || 'Simulating…'
        : burning && pricing
          ? 'Loading prices…'
          : total
            ? `Sweep ${total} item${total === 1 ? '' : 's'}`
            : 'Nothing to sweep'

  return (
    <div className="mx-auto max-w-4xl">
      <Hero pill="Full sweep" title="Clean every wallet at once" body="Turns dust into SOL, burns the junk, closes empty accounts to claim their rent back, and revokes risky approvals, across all your wallets in one pass. Everything is simulated before you sign.">
        {preset ? (
          <button className="mt-7 rounded-full border border-line px-3 py-1 text-xs text-muted hover:text-fg" onClick={() => setPreset(null)}>
            One wallet only · show all
          </button>
        ) : (
          <WalletScope signing={signing} scope={scope} metric={(v) => v.totals?.recoverableNowLamports ?? null} onChange={() => setManual(null)} />
        )}

        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {PARTS.map((x) => {
            const chip = (
              <button
                key={x.k}
                type="button"
                aria-pressed={parts[x.k]}
                disabled={!!x.off}
                onClick={() => toggle(x.k)}
                className={cx(
                  'inline-flex h-8 items-center gap-2 rounded-full border px-3.5 text-xs transition disabled:cursor-not-allowed disabled:opacity-45',
                  parts[x.k] && !x.off ? 'border-accent/40 bg-accent-soft text-fg' : 'border-line text-muted hover:border-line-strong hover:text-fg',
                )}
              >
                {x.label} <span className="num text-faint">{x.n}</span>
              </button>
            )
            return x.off ? (
              <Tip key={x.k} content={x.off}>
                <span>{chip}</span>
              </Tip>
            ) : (
              chip
            )
          })}
          <button
            type="button"
            aria-expanded={customizing}
            onClick={() => setCustomizing((x) => !x)}
            className={cx('inline-flex h-8 items-center gap-1.5 rounded-full border px-3.5 text-xs transition', customizing ? 'border-line-strong text-fg' : 'border-dashed border-line text-muted hover:text-fg')}
          >
            <SlidersHorizontal size={12} /> Customize
          </button>
        </div>
        {customizing && (
          <SweepSettings
            canConvert={CAN_CONVERT}
            onChange={() => setManual(null)}
            counts={{ convert: count('convert'), empty: count('close'), burn: count('burn'), revoke: count('revoke'), nfts: count(['nft', 'cnft']) }}
          />
        )}

        <BigNumber unit={<>SOL back{p.solPriceUsd != null && <span className="num text-faint"> · ≈ {formatFiat(((sum.rentLamports + convertLamports) / 1e9) * p.solPriceUsd)}</span>}</>}>
          {first ? <Skeleton className="h-16 w-64" /> : <CountUp value={sum.rentLamports + convertLamports} format={(n) => formatSol(Math.round(n))} />}
        </BigNumber>
        <div className="mt-3 text-sm text-faint">
          {[
            sum.convert && `${sum.convert} convert`,
            sum.close && `${sum.close} close`,
            sum.burn && `${sum.burn} burn`,
            sum.revoke && `${sum.revoke} revoke`,
            sum.nft && `${sum.nft} NFT`,
          ]
            .filter(Boolean)
            .join(' · ') || 'Nothing selected'}
          {' · '}
          {sum.wallets} wallet{sum.wallets === 1 ? '' : 's'}
          {sum.burnValueUsd > 0 && <span className="text-warn"> · destroys ≈ {formatFiat(sum.burnValueUsd)}</span>}
          {manual && (
            <button className="ml-2 text-accent hover:underline" onClick={() => setManual(null)}>
              reset
            </button>
          )}
        </div>

        <PayoutPicker disabled={busy} />

        <Button
          variant="primary"
          size="lg"
          className="mt-6 w-full max-w-sm"
          icon={<Sparkles size={17} />}
          disabled={!total || busy || (burning && pricing)}
          loading={sweep.stage === 'quoting' || sweep.stage === 'handoff' || ex.phase === 'planning'}
          onClick={go}
        >
          {buttonLabel}
        </Button>
        {converting.length > MAX_CONVERT && <div className="mt-2 text-xs text-faint">Converts the {MAX_CONVERT} most valuable balances this run; sweep again for the other {converting.length - MAX_CONVERT}.</div>}
        {(sweep.error && sweep.stage === 'idle') || ex.planError ? <div className="mt-3 text-sm text-danger">{sweep.stage === 'idle' && sweep.error ? sweep.error : ex.planError}</div> : null}

        <div className="mt-5 flex flex-wrap items-center justify-center gap-1.5 text-2xs text-faint">
          <Step n={1} on={sum.convert > 0}>Convert</Step>
          <ArrowRight size={10} />
          <Step n={2} on={sum.close + sum.burn + sum.nft + sum.revoke > 0 || sum.convert > 0}>{payoutName ? `Burn, close & send to ${payoutName}` : 'Burn, close & revoke'}</Step>
          {shielding && (
            <>
              <ArrowRight size={10} />
              <Step n={3} on>
                Shield
              </Step>
            </>
          )}
        </div>

        <button
          className="mt-4 inline-flex items-center gap-1.5 text-xs text-faint hover:text-fg disabled:opacity-50"
          disabled={p.scanning}
          onClick={() => {
            setManual(null)
            void useScans.getState().scan(chosen)
          }}
        >
          <RefreshCw size={11} className={p.scanning ? 'animate-spin' : ''} /> {p.scanning ? 'Scanning…' : 'Rescan'}
        </button>
      </Hero>

      {p.wallets
        .filter((v) => v.error)
        .map((v) => (
          <div key={v.wallet.address} className="mt-4">
            <ErrorNote title={`${v.wallet.name}: scan failed`} message={v.error ?? ''} />
          </div>
        ))}

      <Disclosure label="Review and pick items" count={cand.items.length} className="mt-10">
        <div className="mb-3">
          <Segmented
            value={cat}
            onChange={setCat}
            options={[
              ...(CAN_CONVERT ? [{ value: 'convert' as const, label: 'Convert', count: count('convert') }] : []),
              { value: 'close', label: 'Empty', count: count('close') },
              { value: 'burn', label: 'Burn', count: count('burn') },
              { value: 'revoke', label: 'Approvals', count: count('revoke') },
              { value: 'nfts', label: 'NFTs', count: count(['nft', 'cnft']) },
              { value: 'blocked', label: "Can't close", count: blocked.length },
            ]}
          />
        </div>
        {cat === 'convert' && <Note className="mb-3">Swapped to SOL through Jupiter first, then the emptied accounts are closed for their rent too.</Note>}
        {cat === 'burn' && <Note tone="warn" className="mb-3">Burning destroys the balance. Picked by default: balances worth less than a swap costs, and unpriced tokens whose name looks like a scam.</Note>}
        {cat === 'revoke' && <Note className="mb-3">Each approval lets another address move that token without asking you. Revoking keeps the token and its account.</Note>}
        {cat === 'blocked' && <Note className="mb-3">These accounts can't be closed right now. Hover the status for the reason.</Note>}
        {cat === 'revoke' ? (
          <ApprovalList items={by('revoke')} selected={selected} onChange={setManual} names={new Map(p.wallets.map((v) => [v.wallet.address, v.wallet.name]))} />
        ) : cat === 'nfts' ? (
          <>
            <AccountTable rows={rowsOf(by('nft'))} wallets={p.wallets.map((v) => v.wallet)} selected={selected} onChange={setManual} inFlight={inFlight} loading={p.loading} showWallet={p.scans.length > 1} primary="value" emptyText="No NFTs." />
            {count('cnft') > 0 && (
              <div className="mt-4">
                <CnftList cnfts={by('cnft').map((i) => i.cnft!)} selected={selected} onChange={setManual} names={new Map(p.wallets.map((v) => [v.wallet.address, v.wallet.name]))} das={p.scans.some((s) => s.dasAvailable)} />
              </div>
            )}
          </>
        ) : (
          <AccountTable
            rows={cat === 'blocked' ? blocked : rowsOf(by(cat))}
            wallets={p.wallets.map((v) => v.wallet)}
            selected={selected}
            onChange={setManual}
            inFlight={inFlight}
            loading={p.loading}
            showWallet={p.scans.length > 1}
            primary={cat === 'convert' || cat === 'burn' ? 'value' : 'rent'}
            emptyText={cat === 'close' ? 'No empty accounts. Nice and tidy.' : cat === 'blocked' ? 'Nothing is blocked.' : 'Nothing found.'}
          />
        )}
      </Disclosure>

      <SweepConvertDialog />
    </div>
  )
}

const rowsOf = (items: SweepItem[]) => items.map((i) => i.account).filter((a): a is TokenAccountEntry => !!a)

function Step({ n, on, children }: { n: number; on: boolean; children: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1', on ? 'border-accent/30 text-muted' : 'border-line opacity-50')}>
      <span className="num text-accent">{n}</span> {children}
    </span>
  )
}

function ApprovalList({ items, selected, onChange, names }: { items: SweepItem[]; selected: Set<string>; onChange: (s: Set<string>) => void; names: Map<string, string> }) {
  if (!items.length) return <EmptyState icon={<KeyRound size={16} />} title="No open approvals" body="No other address can spend your tokens." />
  return (
    <div className="panel divide-y divide-line">
      {items.map((i) => {
        const a = i.account!
        const on = selected.has(i.key)
        return (
          <label key={i.key} className="flex cursor-pointer items-center gap-3 px-4 py-3 text-[13px] hover:bg-raised/40">
            <Checkbox
              checked={on}
              onChange={() => {
                const next = new Set(selected)
                if (on) next.delete(i.key)
                else next.add(i.key)
                onChange(next)
              }}
              label={`Revoke ${a.meta?.symbol ?? shortAddress(a.mint)}`}
            />
            <span className="min-w-0 flex-1">
              <span className="text-fg">{a.meta?.symbol || a.meta?.name || shortAddress(a.mint)}</span>
              <span className="text-faint"> · spender </span>
              <Address address={a.delegate ?? ''} link={false} />
            </span>
            {a.amountRaw > 0n ? <Badge tone="danger">Can move your balance</Badge> : <Badge>Empty</Badge>}
            <span className="hidden text-xs text-faint sm:inline">{names.get(a.owner) ?? shortAddress(a.owner)}</span>
          </label>
        )
      })}
    </div>
  )
}

