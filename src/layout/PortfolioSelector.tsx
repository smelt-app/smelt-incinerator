import * as DM from '@radix-ui/react-dropdown-menu'
import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, ChevronsUpDown, Eye, KeyRound, Layers, Plug, Plus, Settings2 } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { walletGroups, useWallets } from '../store/wallets'
import { usePortfolio } from '../hooks/usePortfolio'
import { formatFiat, shortAddress } from '../lib/format'
import { Skeleton } from '../components/ui'
import { cx } from '../components/cx'
import type { WalletKind } from '../lib/types'

const KIND_ICON: Record<WalletKind, typeof Eye> = { watch: Eye, keystore: KeyRound, adapter: Plug }
const KIND_LABEL: Record<WalletKind, string> = { watch: 'Watch-only', keystore: 'Keystore', adapter: 'Extension' }

const item = 'flex cursor-default items-center gap-2.5 rounded-md px-2.5 outline-none data-[highlighted]:bg-hover'

/**
 * Every wallet at a glance. The top half picks what the app shows (all wallets
 * or one group); the list below opens any single wallet's overview.
 */
export function PortfolioSelector({ onAdd, wide }: { onAdd: () => void; wide?: boolean }) {
  const { wallets, activeGroup, setActiveGroup } = useWallets(
    useShallow((s) => ({ wallets: s.wallets, activeGroup: s.activeGroup, setActiveGroup: s.setActiveGroup })),
  )
  const navigate = useNavigate()
  const scoped = usePortfolio()
  const everyAddress = useMemo(() => wallets.map((w) => w.address), [wallets])
  const all = usePortfolio(everyAddress)
  const groups = walletGroups(wallets)
  const label = activeGroup ?? 'All wallets'
  const count = activeGroup ? wallets.filter((w) => w.group === activeGroup).length : wallets.length
  const byValue = [...all.wallets].sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1))

  return (
    <DM.Root>
      <DM.Trigger
        className={cx(
          'group flex items-center gap-2.5 border text-left outline-none transition hover:bg-surface data-[state=open]:border-line data-[state=open]:bg-surface',
          wide ? 'h-12 w-full rounded-xl border-line bg-surface/50 px-2.5' : 'h-9 rounded-full border-transparent pl-1.5 pr-3 hover:border-line',
        )}
      >
        <span className="flex size-6.5 shrink-0 items-center justify-center rounded-full border border-line bg-raised text-accent">
          <Layers size={12} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium leading-tight">{label}</span>
          <span className="block text-2xs leading-tight text-faint">
            {count} wallet{count === 1 ? '' : 's'}
            {count > 0 && (
              <>
                {' · '}
                {scoped.loading && scoped.totalUsd == null ? (
                  <Skeleton className="inline-block h-2 w-10 align-middle" />
                ) : (
                  <span className="num">{formatFiat(scoped.totalUsd, { compact: true })}</span>
                )}
              </>
            )}
          </span>
        </span>
        <ChevronsUpDown size={13} className={cx('text-faint', wide ? 'ml-auto' : 'ml-1')} />
      </DM.Trigger>
      <DM.Portal>
        <DM.Content
          align={wide ? 'start' : 'end'}
          sideOffset={6}
          collisionPadding={12}
          className="z-50 flex max-h-[min(560px,calc(100dvh-90px))] w-80 animate-fade-in flex-col rounded-xl border border-line-strong bg-raised p-1.5 shadow-xl shadow-black/40"
        >
          <DM.Label className="eyebrow px-2.5 pb-1 pt-1.5">Show</DM.Label>
          {[null, ...groups].map((g) => {
            const n = g ? wallets.filter((w) => w.group === g).length : wallets.length
            return (
              <DM.Item key={g ?? '__all'} onSelect={() => setActiveGroup(g)} className={cx(item, 'h-9 text-[13px]', activeGroup === g ? 'text-fg' : 'text-muted')}>
                <Layers size={13} className="text-faint" />
                <span className="flex-1 truncate">{g ?? 'All wallets'}</span>
                <span className="num text-2xs text-faint">{n}</span>
                <Check size={13} className={cx('text-accent', activeGroup !== g && 'invisible')} />
              </DM.Item>
            )
          })}

          <DM.Separator className="my-1.5 h-px bg-line" />
          <DM.Label className="eyebrow flex items-center justify-between px-2.5 pb-1 pt-0.5">
            <span>Wallets</span>
            <span className="num normal-case tracking-normal">{formatFiat(all.totalUsd, { compact: true })}</span>
          </DM.Label>
          <div className="-mx-0.5 min-h-0 flex-1 overflow-y-auto px-0.5">
            {byValue.map((v) => {
              const Icon = KIND_ICON[v.wallet.kind]
              return (
                <DM.Item key={v.wallet.address} onSelect={() => navigate(`/wallets/${v.wallet.address}`)} className={cx(item, 'py-2')}>
                  <span title={KIND_LABEL[v.wallet.kind]} className="flex size-7 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-muted">
                    <Icon size={12} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] leading-tight text-fg">{v.wallet.name}</span>
                    <span className="block text-2xs leading-tight text-faint">
                      {shortAddress(v.wallet.address)}
                      {v.wallet.kind === 'watch' && ' · watch-only'}
                      {v.wallet.group && ` · ${v.wallet.group}`}
                    </span>
                  </span>
                  <span className="num text-xs text-muted">
                    {v.valueUsd != null ? formatFiat(v.valueUsd, { compact: true }) : v.error ? <span className="text-warn">Error</span> : <Skeleton className="h-2.5 w-10" />}
                  </span>
                </DM.Item>
              )
            })}
            {!wallets.length && <div className="px-2.5 py-3 text-xs text-faint">No wallets yet.</div>}
          </div>

          <DM.Separator className="my-1.5 h-px bg-line" />
          <div className="grid grid-cols-2 gap-1">
            <DM.Item onSelect={onAdd} className={cx(item, 'h-9 justify-center text-[13px] text-fg')}>
              <Plus size={13} /> Add wallet
            </DM.Item>
            <DM.Item onSelect={() => navigate('/wallets')} className={cx(item, 'h-9 justify-center text-[13px] text-muted')}>
              <Settings2 size={13} /> Manage
            </DM.Item>
          </div>
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  )
}
