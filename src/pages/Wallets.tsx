import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import * as DM from '@radix-ui/react-dropdown-menu'
import { useConnectedWallet } from '../hooks/useConnectedWallet'
import { Download, FolderInput, KeyRound, Lock, MoreHorizontal, Pencil, Plus, RefreshCw, Search, Trash2, Wallet } from 'lucide-react'
import { usePortfolio } from '../hooks/usePortfolio'
import { useWallets, walletGroups } from '../store/wallets'
import { useScans } from '../store/scans'
import { useSession } from '../store/session'
import { useSnapshots } from '../store/snapshots'
import { useActivity } from '../store/activity'
import { Address, Badge, Button, Checkbox, EmptyState, PageHeader, Segmented, Skeleton } from '../components/ui'
import { cx } from '../components/cx'
import { ConfirmDialog, Dialog } from '../components/Dialog'
import { toast } from '../components/toast'
import { AddWalletDialog } from '../features/wallets/AddWalletDialog'
import { UnlockDialog } from '../features/wallets/UnlockDialog'
import { KindBadge } from '../features/flow/ScopePicker'
import { formatFiat, formatSol, timeAgo } from '../lib/format'
import type { WalletRecord } from '../lib/types'

type Filter = 'all' | 'signing' | 'watch'

function exportKeystore(w: WalletRecord) {
  if (!w.keystore) return
  const blob = new Blob([JSON.stringify({ ...w.keystore, address: w.address }, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `${w.name.replace(/[^a-z0-9-_]+/gi, '_')}.keystore.json`
  a.click()
  URL.revokeObjectURL(a.href)
}

export default function Wallets() {
  const nav = useNavigate()
  const { wallets, rename, setGroup, remove } = useWallets()
  // The Wallets page always lists every wallet, regardless of the active portfolio group.
  const p = usePortfolio(wallets.map((w) => w.address))
  const unlocked = useSession((s) => s.unlocked)
  const lock = useSession((s) => s.lock)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [adding, setAdding] = useState(false)
  const [renaming, setRenaming] = useState<WalletRecord | null>(null)
  const [grouping, setGrouping] = useState<string[] | null>(null)
  const [removing, setRemoving] = useState<WalletRecord[] | null>(null)
  const [unlocking, setUnlocking] = useState<WalletRecord[] | null>(null)
  const groups = walletGroups(wallets)

  const views = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return p.wallets.filter((v) => {
      if (filter === 'signing' && v.wallet.kind === 'watch') return false
      if (filter === 'watch' && v.wallet.kind !== 'watch') return false
      if (!needle) return true
      return [v.wallet.name, v.wallet.address, v.wallet.group].some((s) => s?.toLowerCase().includes(needle))
    })
  }, [p.wallets, q, filter])

  const allOn = views.length > 0 && views.every((v) => selected.has(v.wallet.address))
  const selRecords = wallets.filter((w) => selected.has(w.address))

  const adapter = useConnectedWallet()
  const doRemove = (list: WalletRecord[]) => {
    for (const w of list) {
      lock(w.address)
      remove(w.address)
      useScans.getState().drop(w.address)
      useSnapshots.getState().forget(w.address)
      useActivity.getState().log({ type: 'wallet-removed', wallet: w.address, title: 'Wallet removed', detail: w.name, signature: null, recoveredLamports: 0, feeLamports: 0, ok: true })
      // Otherwise the extension auto-connects on the next load and the wallet comes straight back.
      if (w.kind === 'adapter' && adapter.address === w.address) void adapter.disconnect().catch(() => undefined)
    }
    setSelected(new Set())
    toast.ok(`Removed ${list.length} wallet${list.length === 1 ? '' : 's'}`)
  }

  if (!wallets.length) {
    return (
      <>
        <PageHeader title="Wallets" description="Connected, imported and watch-only wallets." />
        <div className="panel">
          <EmptyState
            icon={<Wallet size={16} />}
            title="No wallets yet"
            body="Connect a wallet extension, import keystores, or watch public addresses."
            action={
              <Button variant="primary" icon={<Plus size={14} />} onClick={() => setAdding(true)}>
                Add wallets
              </Button>
            }
          />
        </div>
        <AddWalletDialog open={adding} onOpenChange={setAdding} />
      </>
    )
  }

  return (
    <div>
      <PageHeader
        title="Wallets"
        description="Signing wallets can clean up and recover rent. Watch-only wallets are tracked from public data and never sign."
        actions={
          <>
            <Button icon={<RefreshCw size={13} className={p.scanning ? 'animate-spin' : ''} />} disabled={p.scanning} onClick={() => void useScans.getState().scan(p.wallets.map((v) => v.wallet.address))}>
              Rescan
            </Button>
            <Button variant="primary" icon={<Plus size={14} />} onClick={() => setAdding(true)}>
              Add wallets
            </Button>
          </>
        }
      />

      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
          <input className="input pl-9" placeholder="Search name, address or group" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All', count: p.wallets.length },
            { value: 'signing', label: 'Signing', count: p.wallets.filter((v) => v.wallet.kind !== 'watch').length },
            { value: 'watch', label: 'Watch-only', count: p.wallets.filter((v) => v.wallet.kind === 'watch').length },
          ]}
        />
      </div>

      {selected.size > 0 && (
        <div className="mb-3 flex animate-fade-in flex-wrap items-center gap-2 rounded-md border border-line-strong bg-raised px-3 py-2">
          <span className="mr-2 text-xs text-muted">{selected.size} selected</span>
          <Button size="sm" icon={<FolderInput size={12} />} onClick={() => setGrouping([...selected])}>
            Group
          </Button>
          <Button size="sm" icon={<RefreshCw size={12} />} onClick={() => void useScans.getState().scan([...selected])}>
            Rescan
          </Button>
          {selRecords.some((w) => w.kind === 'keystore' && !unlocked.has(w.address)) && (
            <Button size="sm" icon={<KeyRound size={12} />} onClick={() => setUnlocking(selRecords)}>
              Unlock
            </Button>
          )}
          <Button size="sm" variant="danger" icon={<Trash2 size={12} />} onClick={() => setRemoving(selRecords)}>
            Remove
          </Button>
          <button className="ml-auto text-xs text-faint hover:text-fg" onClick={() => setSelected(new Set())}>
            Clear
          </button>
        </div>
      )}

      <div className="panel overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-2xs uppercase tracking-wider text-faint">
              <th className="w-10 py-2.5 pl-4">
                <Checkbox
                  checked={allOn ? true : selected.size ? 'indeterminate' : false}
                  onChange={() => setSelected(allOn ? new Set() : new Set(views.map((v) => v.wallet.address)))}
                  label="Select all"
                />
              </th>
              <th className="py-2.5 font-medium">Wallet</th>
              <th className="py-2.5 font-medium">Type</th>
              <th className="py-2.5 font-medium">Group</th>
              <th className="py-2.5 text-right font-medium">SOL</th>
              <th className="py-2.5 text-right font-medium">Value</th>
              <th className="py-2.5 text-right font-medium">Scanned</th>
              <th className="w-12 pr-4" />
            </tr>
          </thead>
          <tbody>
            {views.map((v) => {
              const w = v.wallet
              const on = selected.has(w.address)
              const isUnlocked = unlocked.has(w.address)
              return (
                <tr key={w.address} className={cx('table-row cursor-pointer', on && 'bg-accent-soft/40')} onClick={() => nav(`/wallets/${w.address}`)}>
                  <td className="py-2.5 pl-4">
                    <Checkbox
                      checked={on}
                      onChange={() => {
                        const next = new Set(selected)
                        if (on) next.delete(w.address)
                        else next.add(w.address)
                        setSelected(next)
                      }}
                      label={`Select ${w.name}`}
                    />
                  </td>
                  <td className="py-2.5">
                    <div className="text-[13px]">{w.name}</div>
                    <Address address={w.address} chars={5} />
                  </td>
                  <td className="py-2.5">
                    <div className="flex items-center gap-1.5">
                      <KindBadge kind={w.kind} />
                      {w.kind === 'keystore' && (isUnlocked ? <Badge tone="ok">Unlocked</Badge> : <Badge>Locked</Badge>)}
                    </div>
                  </td>
                  <td className="py-2.5 text-xs text-muted">{w.group ?? <span className="text-faint">—</span>}</td>
                  <td className="num py-2.5 text-right text-[13px]">{v.scan ? formatSol(v.scan.solLamports) : v.error ? <span className="text-xs text-danger">Error</span> : <Skeleton className="ml-auto h-4 w-12" />}</td>
                  <td className="num py-2.5 text-right text-[13px]">{v.scan ? formatFiat(v.valueUsd) : '—'}</td>
                  <td className="py-2.5 text-right text-xs text-faint">{v.scanning ? 'Scanning…' : v.scan ? timeAgo(v.scan.scannedAt) : '—'}</td>
                  <td className="pr-4 text-right" onClick={(e) => e.stopPropagation()}>
                    <DM.Root>
                      <DM.Trigger className="rounded-md p-1.5 text-faint outline-none hover:bg-hover hover:text-fg" aria-label="Wallet actions">
                        <MoreHorizontal size={15} />
                      </DM.Trigger>
                      <DM.Portal>
                        <DM.Content align="end" sideOffset={4} className="z-50 w-48 animate-fade-in rounded-lg border border-line-strong bg-raised p-1 shadow-xl shadow-black/40">
                          {[
                            { label: 'Rename', icon: Pencil, run: () => setRenaming(w) },
                            { label: 'Set group', icon: FolderInput, run: () => setGrouping([w.address]) },
                            { label: 'Rescan', icon: RefreshCw, run: () => void useScans.getState().scan([w.address]) },
                            ...(w.kind === 'keystore'
                              ? isUnlocked
                                ? [{ label: 'Lock', icon: Lock, run: () => lock(w.address) }]
                                : [{ label: 'Unlock', icon: KeyRound, run: () => setUnlocking([w]) }]
                              : []),
                            ...(w.kind === 'keystore' ? [{ label: 'Export encrypted', icon: Download, run: () => exportKeystore(w) }] : []),
                          ].map((i) => (
                            <DM.Item key={i.label} onSelect={i.run} className="flex h-8 cursor-default items-center gap-2.5 rounded-md px-2.5 text-[13px] text-muted outline-none data-[highlighted]:bg-hover data-[highlighted]:text-fg">
                              <i.icon size={13} /> {i.label}
                            </DM.Item>
                          ))}
                          <DM.Separator className="my-1 h-px bg-line" />
                          <DM.Item onSelect={() => setRemoving([w])} className="flex h-8 cursor-default items-center gap-2.5 rounded-md px-2.5 text-[13px] text-danger outline-none data-[highlighted]:bg-danger/10">
                            <Trash2 size={13} /> Remove
                          </DM.Item>
                        </DM.Content>
                      </DM.Portal>
                    </DM.Root>
                  </td>
                </tr>
              )
            })}
            {!views.length && (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-sm text-muted">
                  No wallets match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <AddWalletDialog open={adding} onOpenChange={setAdding} />
      {unlocking && <UnlockDialog wallets={unlocking} open onOpenChange={(o) => !o && setUnlocking(null)} />}
      {renaming && <RenameDialog wallet={renaming} onClose={() => setRenaming(null)} onSave={(name) => rename(renaming.address, name)} />}
      {grouping && (
        <GroupDialog
          count={grouping.length}
          groups={groups}
          initial={grouping.length === 1 ? (wallets.find((w) => w.address === grouping[0])?.group ?? '') : ''}
          onClose={() => setGrouping(null)}
          onSave={(g) => {
            setGroup(grouping, g || null)
            setSelected(new Set())
          }}
        />
      )}
      {removing && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setRemoving(null)}
          danger
          title={removing.length === 1 ? `Remove ${removing[0].name}?` : `Remove ${removing.length} wallets?`}
          confirmLabel="Remove"
          onConfirm={() => doRemove(removing)}
          body={
            <>
              This removes {removing.length === 1 ? 'the wallet' : 'them'} from this app only; nothing changes on-chain.
              {removing.some((w) => w.kind === 'keystore') && (
                <span className="mt-2 block text-warn">
                  Encrypted keystores are deleted from this browser. Make sure you have the original key file or an exported copy before removing.
                </span>
              )}
            </>
          }
        />
      )}
    </div>
  )
}

function RenameDialog({ wallet, onClose, onSave }: { wallet: WalletRecord; onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState(wallet.name)
  const save = () => {
    onSave(name)
    onClose()
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Rename wallet" width="sm" footer={<Button variant="primary" disabled={!name.trim()} onClick={save}>Save</Button>}>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) save() }}>
        <input autoFocus className="input" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
      </form>
    </Dialog>
  )
}

function GroupDialog({ count, groups, initial, onClose, onSave }: { count: number; groups: string[]; initial: string; onClose: () => void; onSave: (g: string) => void }) {
  const [g, setG] = useState(initial)
  const save = () => {
    onSave(g.trim())
    onClose()
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Group ${count} wallet${count === 1 ? '' : 's'}`}
      description="Groups become portfolios you can switch between at the top of the app. Leave empty to ungroup."
      width="sm"
      footer={<Button variant="primary" onClick={save}>Save</Button>}
    >
      <form onSubmit={(e) => { e.preventDefault(); save() }}>
        <input autoFocus className="input" maxLength={32} placeholder="e.g. Trading" value={g} onChange={(e) => setG(e.target.value)} />
      </form>
      {groups.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {groups.map((x) => (
            <button key={x} onClick={() => setG(x)} className={cx('rounded-sm border px-2 py-1 text-xs', g === x ? 'border-accent/40 text-accent' : 'border-line text-muted hover:text-fg')}>
              {x}
            </button>
          ))}
        </div>
      )}
    </Dialog>
  )
}
