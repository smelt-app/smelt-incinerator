import { ArrowDownToLine } from 'lucide-react'
import { useSettings } from '../../store/settings'
import { useWallets } from '../../store/wallets'
import { shortAddress } from '../../lib/format'
import { usePayoutTo } from '../../hooks/usePayoutTo'

/**
 * Chosen before a sweep: one wallet that receives every swept wallet's SOL.
 * Only wallets already in the app are offered, so a pasted (or swapped) address
 * can't slip in; add a watch-only wallet to send somewhere new.
 */
export function PayoutPicker({ disabled }: { disabled?: boolean }) {
  const wallets = useWallets((s) => s.wallets)
  const to = usePayoutTo()
  const set = useSettings((s) => s.set)
  if (wallets.length < 2) return null
  const target = wallets.find((w) => w.address === to)
  return (
    <div className="mt-5 flex flex-col items-center gap-1.5">
      <label className="flex flex-wrap items-center justify-center gap-2 text-xs text-muted">
        <ArrowDownToLine size={13} className="text-faint" />
        Send the SOL to
        <select
          value={to ?? ''}
          disabled={disabled}
          onChange={(e) => set({ payoutTo: e.target.value || null })}
          className="input h-8 w-auto min-w-52 cursor-pointer pr-8 text-[13px]"
          aria-label="Wallet that receives the proceeds"
        >
          <option value="">Each wallet keeps its own</option>
          {wallets.map((w) => (
            <option key={w.address} value={w.address}>
              {w.name} · {shortAddress(w.address)}
              {w.kind === 'watch' ? ' · watch-only' : ''}
            </option>
          ))}
        </select>
      </label>
      {target && (
        <p className="max-w-md text-center text-2xs leading-relaxed text-faint">
          Rent from closed accounts goes straight to {target.name}, and SOL from converted dust is sent there in step 2. Each wallet keeps a little for fees, and NFT rent stays in its own wallet.
        </p>
      )}
    </div>
  )
}
