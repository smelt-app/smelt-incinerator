import { useMemo, useRef, useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { WalletReadyState } from '@solana/wallet-adapter-base'
import { Eye, FileKey2, KeyRound, ShieldCheck, Upload, Wallet as WalletIcon } from 'lucide-react'
import { Dialog } from '../../components/Dialog'
import { Badge, Button, Note, Segmented } from '../../components/ui'
import { env } from '../../config/env'
import { cx } from '../../components/cx'
import { toast } from '../../components/toast'
import { isValidAddress, useWallets, walletGroups } from '../../store/wallets'
import { useSession } from '../../store/session'
import { useScans } from '../../store/scans'
import { useActivity } from '../../store/activity'
import { decryptKeystore, encryptSecretKey, KeystoreFormatError, parseKeyMaterial, type ParsedImport } from '../../lib/keystore'
import { shortAddress } from '../../lib/format'
import { reownEnabled } from '../../lib/wallet/reown'
import { useConnectedWallet } from '../../hooks/useConnectedWallet'

type Tab = 'connect' | 'keystore' | 'watch'

export function AddWalletDialog({ open, onOpenChange, initialTab = 'connect' }: { open: boolean; onOpenChange: (o: boolean) => void; initialTab?: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab)
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add wallets"
      description="Signing wallets can clean up and recover rent. Watch-only wallets are tracked but can never sign."
      width="md"
    >
      <Segmented
        className="mb-5 w-full [&>button]:flex-1 [&>button]:justify-center"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'connect', label: 'Extension' },
          { value: 'keystore', label: 'Keystore' },
          { value: 'watch', label: 'Watch-only' },
        ]}
      />
      {tab === 'connect' && (reownEnabled ? <ReownConnectTab onDone={() => onOpenChange(false)} /> : <ConnectTab onDone={() => onOpenChange(false)} />)}
      {tab === 'keystore' && <KeystoreTab onDone={() => onOpenChange(false)} />}
      {tab === 'watch' && <WatchTab onDone={() => onOpenChange(false)} />}
    </Dialog>
  )
}

/** With Reown on: its modal lists installed wallets and shows a WalletConnect QR for phone wallets. */
function ReownConnectTab({ onDone }: { onDone: () => void }) {
  const { connected, address, name, openModal } = useConnectedWallet()
  return (
    <div>
      {connected && address && (
        <div className="mb-3 flex items-center gap-2 text-xs text-muted">
          <Badge tone="ok" dot>
            {shortAddress(address)}
          </Badge>
          connected via {name ?? 'your wallet'}
        </div>
      )}
      <Button
        variant="primary"
        className="w-full"
        icon={<WalletIcon size={15} />}
        onClick={() => {
          onDone()
          openModal?.()
        }}
      >
        {connected ? 'Switch or add a wallet' : 'Choose a wallet'}
      </Button>
      <Note className="mt-4">
        Pick an installed wallet (Phantom, Solflare, Backpack and others), or scan the QR code with a phone wallet. Each account you connect is added to your list automatically. Signing always happens in
        your wallet.
      </Note>
    </div>
  )
}

function ConnectTab({ onDone }: { onDone: () => void }) {
  const { wallets, select, wallet, connected, publicKey } = useWallet()
  const sorted = useMemo(
    () =>
      [...wallets].sort((a, b) => Number(b.readyState === WalletReadyState.Installed) - Number(a.readyState === WalletReadyState.Installed)),
    [wallets],
  )
  return (
    <div>
      {sorted.length === 0 ? (
        <Note tone="warn">
          No Solana wallet extension was detected in this browser. Install one such as Phantom, Solflare or Backpack, then reload. You can still add watch-only wallets or import a keystore.
        </Note>
      ) : (
        <div className="flex flex-col gap-1.5">
          {sorted.map((w) => {
            const installed = w.readyState === WalletReadyState.Installed
            const active = wallet?.adapter.name === w.adapter.name && connected
            return (
              <button
                key={w.adapter.name}
                onClick={() => {
                  if (!installed) {
                    window.open(w.adapter.url, '_blank', 'noopener,noreferrer')
                    return
                  }
                  select(w.adapter.name) // autoConnect connects once selected
                  onDone()
                }}
                className="flex h-12 items-center gap-3 rounded-md border border-line px-3 text-left transition hover:border-line-strong hover:bg-hover"
              >
                <img src={w.adapter.icon} alt="" className="size-7 rounded-md" />
                <span className="flex-1 text-sm font-medium">{w.adapter.name}</span>
                {active ? (
                  <Badge tone="ok" dot>
                    {shortAddress(publicKey?.toBase58() ?? '')}
                  </Badge>
                ) : installed ? (
                  <Badge tone="neutral">Detected</Badge>
                ) : (
                  <span className="text-xs text-faint">Install</span>
                )}
              </button>
            )
          })}
        </div>
      )}
      <Note className="mt-4">
        To add several accounts from one extension, switch accounts inside the extension. Each account it connects is added to your list automatically. Signing always happens in the extension.
      </Note>
    </div>
  )
}

interface PendingImport {
  fileName: string
  parsed: ParsedImport | null
  error: string | null
}

function KeystoreTab({ onDone }: { onDone: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [items, setItems] = useState<PendingImport[]>([])
  const [paste, setPaste] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const add = useWallets((s) => s.add)
  const unlock = useSession((s) => s.unlock)

  const readFiles = async (files: FileList | null) => {
    if (!files) return
    const next: PendingImport[] = []
    for (const f of [...files]) {
      if (f.size > 64_000) {
        next.push({ fileName: f.name, parsed: null, error: 'File is too large to be a keystore.' })
        continue
      }
      try {
        next.push({ fileName: f.name, parsed: parseKeyMaterial(await f.text()), error: null })
      } catch (e) {
        next.push({ fileName: f.name, parsed: null, error: e instanceof KeystoreFormatError ? e.message : 'Could not read this file.' })
      }
    }
    setItems((cur) => [...cur, ...next])
  }

  const addPaste = () => {
    try {
      setItems((cur) => [...cur, { fileName: 'Pasted key', parsed: parseKeyMaterial(paste), error: null }])
    } catch (e) {
      setItems((cur) => [...cur, { fileName: 'Pasted key', parsed: null, error: e instanceof KeystoreFormatError ? e.message : 'Invalid key.' }])
    }
    setPaste('')
  }

  const valid = items.filter((i) => i.parsed)
  const needsNewPass = valid.some((i) => i.parsed?.type === 'plain')
  const canImport = valid.length > 0 && passphrase.length >= 8 && (!needsNewPass || passphrase === confirm)

  const importAll = async () => {
    setBusy(true)
    const added: string[] = []
    const updated = [...items]
    for (let idx = 0; idx < updated.length; idx++) {
      const item = updated[idx]
      if (!item.parsed) continue
      try {
        const kp = item.parsed.type === 'plain' ? item.parsed.keypair : await decryptKeystore(item.parsed.keystore, passphrase)
        const keystore = item.parsed.type === 'plain' ? await encryptSecretKey(kp.secretKey, passphrase) : item.parsed.keystore
        const address = kp.publicKey.toBase58()
        add({ address, kind: 'keystore', keystore })
        unlock(address, kp)
        added.push(address)
        updated[idx] = { ...item, parsed: null, error: null }
      } catch (e) {
        updated[idx] = { ...item, parsed: item.parsed, error: e instanceof Error ? e.message : 'Import failed.' }
      }
    }
    setItems(updated.filter((i) => i.error))
    setBusy(false)
    if (added.length) {
      for (const a of added) {
        useActivity.getState().log({ type: 'wallet-connected', wallet: a, title: 'Keystore imported', detail: 'Encrypted and stored in this browser', signature: null, recoveredLamports: 0, feeLamports: 0, ok: true })
      }
      void useScans.getState().scan(added)
      toast.ok(`Imported ${added.length} keystore${added.length === 1 ? '' : 's'}`, 'Keys are encrypted with your passphrase and stay in this browser.')
      setPassphrase('')
      setConfirm('')
      if (updated.every((i) => !i.error)) onDone()
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-md border border-line bg-raised/50 px-3.5 py-3 text-xs leading-relaxed text-muted">
        <ShieldCheck size={15} className="mt-0.5 shrink-0 text-ok" />
        <span>
          Keys are decrypted only in this browser tab and encrypted at rest with AES-256-GCM. They are never uploaded. Accepts Solana CLI keypair files (<span className="font-mono">id.json</span>), base58 secret keys and this app's encrypted keystores.
        </span>
      </div>

      <input ref={fileRef} type="file" accept=".json,.txt,application/json,text/plain" multiple hidden onChange={(e) => void readFiles(e.target.files).then(() => (e.target.value = ''))} />
      <button
        onClick={() => fileRef.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          void readFiles(e.dataTransfer.files)
        }}
        className="flex w-full flex-col items-center gap-2 rounded-lg border border-dashed border-line-strong px-4 py-6 text-sm text-muted transition hover:border-accent/50 hover:text-fg"
      >
        <Upload size={18} />
        Choose or drop keystore files
        <span className="text-xs text-faint">Several files at once is fine</span>
      </button>

      <div className="flex gap-2">
        <input className="input font-mono text-xs" type="password" autoComplete="off" spellCheck={false} placeholder="…or paste a base58 secret key" value={paste} onChange={(e) => setPaste(e.target.value)} />
        <Button onClick={addPaste} disabled={!paste.trim()}>
          Add
        </Button>
      </div>

      {items.length > 0 && (
        <div className="divide-y divide-line rounded-md border border-line">
          {items.map((i, idx) => (
            <div key={idx} className="flex items-center gap-3 px-3 py-2.5 text-sm">
              <FileKey2 size={15} className={i.error ? 'text-danger' : 'text-muted'} />
              <div className="min-w-0 flex-1">
                <div className="truncate">{i.fileName}</div>
                <div className={cx('truncate text-xs', i.error ? 'text-danger' : 'text-faint')}>
                  {i.error ??
                    (i.parsed?.type === 'plain'
                      ? shortAddress(i.parsed.keypair.publicKey.toBase58(), 6)
                      : `Encrypted keystore${i.parsed?.type === 'encrypted' && i.parsed.address ? ` · ${shortAddress(i.parsed.address, 6)}` : ''}`)}
                </div>
              </div>
              <button className="text-xs text-faint hover:text-fg" onClick={() => setItems((cur) => cur.filter((_, j) => j !== idx))}>
                Remove
              </button>
            </div>
          ))}
        </div>
      )}

      {valid.length > 0 && (
        <div className="space-y-2">
          <label className="block text-xs text-muted">{needsNewPass ? 'Choose a passphrase to encrypt these keys' : 'Keystore passphrase'}</label>
          <input className="input" type="password" autoComplete="new-password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder="At least 8 characters" />
          {needsNewPass && (
            <input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Confirm passphrase" />
          )}
          {needsNewPass && confirm && passphrase !== confirm && <div className="text-xs text-danger">Passphrases do not match.</div>}
          <p className="text-xs leading-relaxed text-faint">There is no recovery: if you forget this passphrase, re-import the original key file.</p>
        </div>
      )}

      <Button variant="primary" className="w-full" disabled={!canImport} loading={busy} icon={<KeyRound size={14} />} onClick={() => void importAll()}>
        Import {valid.length || ''} keystore{valid.length === 1 ? '' : 's'}
      </Button>
    </div>
  )
}

function WatchTab({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState('')
  const [group, setGroup] = useState('')
  const { wallets, add } = useWallets()
  const groups = walletGroups(wallets)

  const lines = text
    .split(/[\s,]+/)
    .map((l) => l.trim())
    .filter(Boolean)
  const parsed = lines.map((l) => ({ address: l, valid: isValidAddress(l), exists: wallets.some((w) => w.address === l) }))
  const ok = parsed.filter((p) => p.valid && !p.exists)

  const submit = () => {
    for (const p of ok) add({ address: p.address, kind: 'watch', group: group || null })
    void useScans.getState().scan(ok.map((p) => p.address))
    toast.ok(`Watching ${ok.length} wallet${ok.length === 1 ? '' : 's'}`)
    onDone()
  }

  return (
    <div className="space-y-4">
      <div>
        <label className="mb-1.5 block text-xs text-muted">Public addresses, one per line</label>
        <textarea
          className="input h-28 resize-none py-2 font-mono text-xs leading-relaxed"
          spellCheck={false}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'7xKX…\n9WzD…'}
        />
        {parsed.some((p) => !p.valid || p.exists) && (
          <div className="mt-1.5 space-y-0.5 text-xs">
            {parsed.filter((p) => !p.valid).map((p) => (
              <div key={p.address} className="text-danger">
                Not a Solana address: {shortAddress(p.address, 6)}
              </div>
            ))}
            {parsed.filter((p) => p.valid && p.exists).map((p) => (
              <div key={p.address} className="text-faint">
                Already added: {shortAddress(p.address, 6)}
              </div>
            ))}
          </div>
        )}
      </div>
      <div>
        <label className="mb-1.5 block text-xs text-muted">Group (optional)</label>
        <input className="input" list="wallet-groups" value={group} onChange={(e) => setGroup(e.target.value)} placeholder="e.g. Cold storage" />
        <datalist id="wallet-groups">
          {groups.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
      </div>
      <div className="flex items-center gap-2 text-xs text-faint">
        <Eye size={13} /> Watch-only wallets are read from public data and can never sign transactions.
      </div>
      {env.cluster === 'devnet' && <Note tone="warn">This is the devnet build, so these addresses show their devnet balances (usually 0), not mainnet.</Note>}
      <Button variant="primary" className="w-full" disabled={!ok.length} icon={<WalletIcon size={14} />} onClick={submit}>
        Watch {ok.length || ''} wallet{ok.length === 1 ? '' : 's'}
      </Button>
    </div>
  )
}
