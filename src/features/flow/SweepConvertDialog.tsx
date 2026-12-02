import { useState } from 'react'
import { CheckCircle2, CircleDashed, ExternalLink, Loader2, XCircle } from 'lucide-react'
import { Dialog } from '../../components/Dialog'
import { Badge, Button, ErrorNote, Note, TokenIcon } from '../../components/ui'
import { useSweep, type SwapRun } from '../../store/sweep'
import { useWallets } from '../../store/wallets'
import { useSignerResolver } from '../../hooks/useSigner'
import { useSession } from '../../store/session'
import { UnlockDialog } from '../wallets/UnlockDialog'
import { assetName } from '../../lib/classify'
import { metaIcons } from '../../lib/tokenIcon'
import { formatAmount, formatFiat, formatSol, shortAddress } from '../../lib/format'
import { EXPLORER_NAME, solscanTx } from '../../config/env'

function RunIcon({ r }: { r: SwapRun | undefined }) {
  if (!r || r.state === 'pending') return <CircleDashed size={14} className="text-faint" />
  if (r.state === 'confirmed') return <CheckCircle2 size={14} className="text-ok" />
  if (r.state === 'failed') return <XCircle size={14} className="text-danger" />
  return <Loader2 size={14} className="animate-spin text-accent" />
}

/** Full sweep, step 1: review and sign the dust swaps (or skip them). */
export function SweepConvertDialog() {
  const s = useSweep()
  const wallets = useWallets((x) => x.wallets)
  const resolve = useSignerResolver()
  const unlocked = useSession((x) => x.unlocked)
  const [unlocking, setUnlocking] = useState<string | null>(null)
  const open = s.stage === 'review' || s.stage === 'converting'
  const converting = s.stage === 'converting'

  const prepared = Object.entries(s.prepared)
  const ready = prepared.flatMap(([, list]) => list.filter((x) => !x.error))
  const noRoute = s.quotes.filter((q) => !q.quote)
  const failedSim = prepared.flatMap(([, list]) => list.filter((x) => x.error))
  const estOut = s.quotes.filter((q) => ready.some((r) => r.key === q.key)).reduce((n, q) => n + Number(q.outAmount), 0)
  const name = (a: string) => wallets.find((w) => w.address === a)?.name ?? shortAddress(a)

  const unlockWallet = wallets.find((x) => x.address === unlocking)
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(o) => !o && s.cancel()}
        dismissable={!converting}
        width="lg"
        title="Full sweep · step 1 of 2"
        description="Convert dust to SOL. Step 2 then burns, closes and revokes, including the accounts these swaps empty."
        footer={
          <>
            <Button variant="ghost" disabled={converting} onClick={() => s.cancel()}>
              Cancel
            </Button>
            <Button disabled={converting} onClick={() => void s.skip()}>
              {ready.length ? 'Skip conversion' : 'Continue without converting'}
            </Button>
            {ready.length > 0 && (
              <Button variant="primary" loading={converting} onClick={() => void s.confirm(resolve)}>
                Convert {ready.length} · sign
              </Button>
            )}
          </>
        }
      >
        {s.error && <ErrorNote title="Couldn't prepare the swaps" message={s.error} />}
        {ready.length > 0 && (
          <div className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line">
            <div className="bg-surface px-3.5 py-3">
              <div className="eyebrow">Swaps</div>
              <div className="num mt-1 text-[15px]">{ready.length}</div>
            </div>
            <div className="bg-surface px-3.5 py-3">
              <div className="eyebrow">Est. SOL out</div>
              <div className="num mt-1 text-[15px] text-accent">{formatSol(estOut)}</div>
            </div>
          </div>
        )}
        {prepared.map(([w, list]) => (
          <div key={w} className="mb-3 rounded-xl border border-line">
            <div className="flex items-center justify-between border-b border-line px-4 py-2.5 text-[13px]">
              <span>{name(w)}</span>
              {s.walletMsg[w] && (
                <span className="flex items-center gap-2 text-xs text-warn">
                  {s.walletMsg[w]}
                  {wallets.find((x) => x.address === w)?.kind === 'keystore' && !unlocked.has(w) && (
                    <Button size="sm" onClick={() => setUnlocking(w)}>
                      Unlock
                    </Button>
                  )}
                </span>
              )}
            </div>
            <div className="divide-y divide-line">
              {list.map((x) => {
                const q = s.quotes.find((y) => y.key === x.key)
                const r = s.run[x.key]
                if (!q) return null
                return (
                  <div key={x.key} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
                    <RunIcon r={x.error ? { state: 'failed' } : r} />
                    <TokenIcon src={metaIcons(q.account.meta)} mint={q.account.mint} label={assetName(q.account)} size={22} />
                    <span className="min-w-0 flex-1 truncate">
                      {formatAmount(q.account.uiAmount)} {assetName(q.account)}
                      <span className="text-faint"> · {formatFiat(q.account.valueUsd, { unmasked: true })}</span>
                    </span>
                    {x.error ? <Badge tone="warn">{x.error.length > 40 ? 'Simulation failed' : x.error}</Badge> : <span className="num text-muted">≈ {formatSol(Number(q.outAmount))} SOL</span>}
                    {r?.signature && (
                      <a href={solscanTx(r.signature)} target="_blank" rel="noreferrer noopener" className="text-faint hover:text-fg" aria-label={`View on ${EXPLORER_NAME}`}>
                        <ExternalLink size={12} />
                      </a>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        ))}
        {(noRoute.length > 0 || failedSim.length > 0) && (
          <Note className="mt-3">
            {noRoute.length + failedSim.length} balance{noRoute.length + failedSim.length === 1 ? '' : 's'} can't be swapped right now (no route or the simulation failed). They are left alone, not
            burned.
          </Note>
        )}
      </Dialog>
      {unlockWallet && (
        <UnlockDialog
          wallets={[unlockWallet]}
          open
          onOpenChange={(o) => {
            if (o) return
            setUnlocking(null)
            // Carry on once every wallet can sign.
            if (useSession.getState().unlocked.has(unlockWallet.address)) void s.confirm(resolve)
          }}
        />
      )}
    </>
  )
}
