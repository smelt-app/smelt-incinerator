import { useSettings } from '../store/settings'
import { useWallets } from '../store/wallets'

/** The payout wallet if it is still in the app; a removed wallet falls back to "each keeps its own". */
export function usePayoutTo(): string | null {
  const to = useSettings((s) => s.payoutTo)
  const known = useWallets((s) => s.wallets.some((w) => w.address === to))
  return to && known ? to : null
}
