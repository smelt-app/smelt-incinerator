import * as DM from '@radix-ui/react-dropdown-menu'
import { useConnectedWallet } from '../hooks/useConnectedWallet'
import { LogOut, Plus, RefreshCw } from 'lucide-react'
import { Button } from '../components/ui'
import { cx } from '../components/cx'
import { shortAddress } from '../lib/format'
import { useScans } from '../store/scans'

/** Header control: shows the extension-connected account, or a connect button. */
export function WalletControl({ onAdd, wide }: { onAdd: () => void; wide?: boolean }) {
  const { connected, address, name, icon, disconnect, connecting, openModal } = useConnectedWallet()

  if (!connected || !address) {
    return (
      // With Reown on, Connect opens its modal (QR for phone wallets plus installed wallets).
      <Button variant="primary" size="md" className={wide ? 'w-full' : undefined} loading={connecting} icon={!connecting && <Plus size={14} />} onClick={openModal ?? onAdd}>
        {connecting ? 'Connecting' : 'Connect'}
      </Button>
    )
  }

  return (
    <DM.Root>
      <DM.Trigger className={cx('flex h-9.5 items-center gap-2 rounded-full border border-line-strong bg-surface pl-1.5 pr-3.5 text-[13px] outline-none transition hover:border-line-strong', wide && 'w-full')}>
        {icon ? <img src={icon} alt="" className="size-6 rounded-full" /> : <span className="size-6 rounded-full bg-raised" />}
        <span className="num text-xs">{shortAddress(address)}</span>
        {wide && <span className="min-w-0 flex-1 truncate text-left text-xs text-muted">{name ?? 'Wallet'}</span>}
        <span className="size-1.5 rounded-full bg-ok" aria-label="Connected" />
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align={wide ? 'start' : 'end'} side={wide ? 'top' : 'bottom'} sideOffset={6} className="z-50 w-60 animate-fade-in rounded-lg border border-line-strong bg-raised p-1 shadow-xl shadow-black/40">
          <div className="px-2.5 py-2">
            <div className="text-xs text-faint">Connected via {name ?? 'wallet'}</div>
            <div className="num mt-0.5 break-all text-xs text-muted">{address}</div>
          </div>
          <DM.Separator className="my-1 h-px bg-line" />
          {[
            { label: 'Add another wallet', icon: Plus, onSelect: onAdd },
            { label: 'Rescan this wallet', icon: RefreshCw, onSelect: () => void useScans.getState().scan([address]) },
            { label: 'Disconnect wallet', icon: LogOut, onSelect: () => void disconnect() },
          ].map((i) => (
            <DM.Item key={i.label} onSelect={i.onSelect} className={cx('flex h-8 cursor-default items-center gap-2.5 rounded-md px-2.5 text-[13px] text-muted outline-none data-[highlighted]:bg-hover data-[highlighted]:text-fg')}>
              <i.icon size={14} /> {i.label}
            </DM.Item>
          ))}
          <div className="px-2.5 pb-1.5 pt-1 text-2xs leading-relaxed text-faint">Disconnecting keeps the wallet in your list. Remove it on the Wallets page.</div>
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  )
}
