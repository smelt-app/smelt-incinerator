import { useState } from 'react'
import type { WalletView } from '../../hooks/usePortfolio'

/** "All wallets" is derived, so wallets added later join automatically. */
export function useWalletScope(signing: WalletView[]) {
  const [mode, setMode] = useState<'all' | 'pick'>('all')
  const [picked, setPicked] = useState<string[]>([])
  const chosen = mode === 'all' ? signing.map((v) => v.wallet.address) : picked
  return { mode, setMode, picked, setPicked, chosen }
}

export type WalletScopeState = ReturnType<typeof useWalletScope>
