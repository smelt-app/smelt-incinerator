import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Ban, Coins, Flame, Image as ImageIcon, KeyRound, Orbit, RotateCcw, Waves } from 'lucide-react'
import { Segmented, Toggle } from '../../components/ui'
import { cx } from '../../components/cx'
import { defaultSweep, setSweep, useSettings, type SweepConfig } from '../../store/settings'
import { usePrivacy } from '../../store/privacy'

type Counts = Record<'convert' | 'empty' | 'burn' | 'revoke' | 'nfts', number>

/** Everything a full sweep does, one switch per job. Choices are saved for next time. */
export function SweepSettings({ counts, canConvert, onChange }: { counts: Counts; canConvert: boolean; onChange: () => void }) {
  const s = useSettings()
  const cfg = s.sweep
  const priv = usePrivacy()
  const set = (patch: Partial<SweepConfig>) => {
    setSweep(patch)
    onChange()
  }
  const money = (v: number, key: 'dustThresholdUsd' | 'minConvertUsd') => (
    <span className="inline-flex items-center rounded-md border border-line bg-raised/60 px-1.5">
      $
      <input
        type="number"
        min={0}
        step={key === 'dustThresholdUsd' ? 0.5 : 0.01}
        value={v}
        onChange={(e) => {
          const n = Number(e.target.value)
          if (!Number.isFinite(n) || n < 0) return
          s.set(key === 'dustThresholdUsd' ? { dustThresholdUsd: Math.max(n, s.minConvertUsd) } : { minConvertUsd: Math.min(n, s.dustThresholdUsd) })
          onChange()
        }}
        className="num w-14 bg-transparent py-0.5 text-fg outline-none"
        aria-label={key === 'dustThresholdUsd' ? 'Dust threshold in USD' : 'Minimum value worth converting in USD'}
      />
    </span>
  )
  const isDefault = JSON.stringify(cfg) === JSON.stringify(defaultSweep)

  return (
    <div className="panel mt-6 w-full max-w-xl divide-y divide-line text-left">
      <Row
        icon={Waves}
        title="Convert dust to SOL"
        count={counts.convert}
        on={cfg.convert && canConvert}
        disabled={!canConvert}
        onToggle={(v) => set({ convert: v })}
        body={
          canConvert ? (
            <>
              Balances worth {money(s.minConvertUsd, 'minConvertUsd')} to {money(s.dustThresholdUsd, 'dustThresholdUsd')} are swapped through Jupiter, then their accounts are closed.
            </>
          ) : (
            'Jupiter has no devnet, so conversion only runs on mainnet.'
          )
        }
      />
      <Row icon={Coins} title="Close empty accounts" count={counts.empty} on={cfg.empty} onToggle={(v) => set({ empty: v })} body="Gives back the rent each empty token account holds." />
      <Row
        icon={Flame}
        title="Burn junk"
        count={counts.burn}
        on={cfg.burn}
        onToggle={(v) => set({ burn: v })}
        body={
          <>
            <div>Balances worth less than {money(s.minConvertUsd, 'minConvertUsd')}, where a swap would cost more than it returns.</div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              Tokens with no price:
              <Segmented
                size="sm"
                value={cfg.unpriced}
                onChange={(v) => set({ unpriced: v })}
                options={[
                  { value: 'scam', label: 'Scam names' },
                  { value: 'all', label: 'All' },
                  { value: 'none', label: 'Never' },
                ]}
              />
            </div>
          </>
        }
      />
      <Row icon={KeyRound} title="Revoke approvals" count={counts.revoke} on={cfg.revoke} onToggle={(v) => set({ revoke: v })} body="Removes permissions that let another address spend your tokens. You keep the tokens." />
      <Row icon={ImageIcon} title="Burn NFTs" count={counts.nfts} on={cfg.nfts} onToggle={(v) => set({ nfts: v })} warn body="Burns every NFT that isn't protected. Off unless you want it; pick them one by one below instead." />
      <Row
        icon={Orbit}
        title="Shield what comes back"
        on={priv.shieldByDefault}
        onToggle={priv.setShieldByDefault}
        body={
          <>
            Deposits the SOL into Privacy Rings once everything confirms.{' '}
            <Link to="/privacy" className="text-accent hover:underline">
              Setup
            </Link>
          </>
        }
      />
      <div className="flex items-center justify-between px-4 py-2.5 text-2xs text-faint">
        <span className="inline-flex items-center gap-1.5">
          <Ban size={11} /> Protected tokens are never burned or converted. Choices are saved for next time.
        </span>
        <button
          disabled={isDefault}
          onClick={() => set({ ...defaultSweep })}
          className="inline-flex items-center gap-1 text-muted hover:text-fg disabled:opacity-40"
        >
          <RotateCcw size={11} /> Defaults
        </button>
      </div>
    </div>
  )
}

function Row({
  icon: Icon,
  title,
  body,
  count,
  on,
  onToggle,
  disabled,
  warn,
}: {
  icon: typeof Coins
  title: string
  body: ReactNode
  count?: number
  on: boolean
  onToggle: (v: boolean) => void
  disabled?: boolean
  warn?: boolean
}) {
  return (
    <div className={cx('flex items-start gap-3 px-4 py-3.5', disabled && 'opacity-50')}>
      <span className={cx('mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full border', warn ? 'border-warn/30 text-warn' : 'border-accent/20 bg-accent-soft text-accent')}>
        <Icon size={13} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-[13px] font-medium">
          {title}
          {count != null && <span className="num text-2xs font-normal text-faint">{count} found</span>}
        </div>
        <div className="mt-0.5 text-xs leading-relaxed text-muted">{body}</div>
      </div>
      <Toggle on={on} onChange={(v) => !disabled && onToggle(v)} label={title} />
    </div>
  )
}
