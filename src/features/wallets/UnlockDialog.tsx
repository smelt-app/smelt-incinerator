import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import { Dialog } from '../../components/Dialog'
import { Button } from '../../components/ui'
import { decryptKeystore } from '../../lib/keystore'
import { useSession } from '../../store/session'
import type { WalletRecord } from '../../lib/types'
import { shortAddress } from '../../lib/format'

/** Unlocks one or more keystores sharing a passphrase. Keys stay in memory only. */
export function UnlockDialog({ wallets, open, onOpenChange }: { wallets: WalletRecord[]; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const unlock = useSession((s) => s.unlock)
  const targets = wallets.filter((w) => w.kind === 'keystore' && w.keystore)

  const submit = async () => {
    setBusy(true)
    setError(null)
    let ok = 0
    const failed: string[] = []
    for (const w of targets) {
      try {
        const kp = await decryptKeystore(w.keystore!, pass)
        if (kp.publicKey.toBase58() !== w.address) throw new Error('Keystore does not match this address.')
        unlock(w.address, kp)
        ok++
      } catch {
        failed.push(w.name)
      }
    }
    setBusy(false)
    setPass('')
    if (failed.length) setError(`Wrong passphrase for ${failed.join(', ')}.${ok ? ` Unlocked ${ok}.` : ''}`)
    else onOpenChange(false)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      width="sm"
      title={targets.length === 1 ? `Unlock ${targets[0].name}` : `Unlock ${targets.length} keystores`}
      description="The key is decrypted in this tab only and wiped when you lock, close the tab or after the auto-lock timeout."
      footer={
        <Button variant="primary" loading={busy} disabled={!pass} icon={<KeyRound size={14} />} onClick={() => void submit()}>
          Unlock
        </Button>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (pass) void submit()
        }}
      >
        <input autoFocus className="input" type="password" autoComplete="current-password" placeholder="Passphrase" value={pass} onChange={(e) => setPass(e.target.value)} />
        {error && <div className="mt-2 text-xs text-danger">{error}</div>}
        {targets.length > 1 && <div className="mt-3 text-xs text-faint">{targets.map((t) => shortAddress(t.address)).join(' · ')}</div>}
      </form>
    </Dialog>
  )
}
