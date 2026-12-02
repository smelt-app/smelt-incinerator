import { useEffect, useRef } from 'react'
import { useConnectedWallet } from './useConnectedWallet'
import { useSettings } from '../store/settings'
import { useWallets } from '../store/wallets'
import { useScans } from '../store/scans'
import { startAutoLock } from '../store/session'
import { useActivity } from '../store/activity'
import { setDisplay } from '../lib/format'

/** App-wide side effects: theme, display currency, auto-lock, wallet sync, first scan. */
export function useAppEffects() {
  const theme = useSettings((s) => s.theme)
  const currency = useSettings((s) => s.currency)
  const hide = useSettings((s) => s.hideBalances)
  const solPrice = useScans((s) => s.solPriceUsd)
  const { address: connectedAddress, name: walletName, connected } = useConnectedWallet()

  useEffect(() => {
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
      document.documentElement.classList.toggle('dark', dark)
      document.documentElement.classList.toggle('light', !dark)
    }
    apply()
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme])

  // Formatting reads module state; set it before children render.
  setDisplay(currency, solPrice, hide)

  useEffect(() => startAutoLock(() => useSettings.getState().autoLockMinutes), [])

  // A connected extension account becomes (or upgrades to) a signing wallet.
  const lastConnected = useRef<string | null>(null)
  useEffect(() => {
    if (!connected || !connectedAddress) return
    const address = connectedAddress
    if (lastConnected.current === address) return
    lastConnected.current = address
    const known = useWallets.getState().wallets.find((w) => w.address === address)
    useWallets.getState().add({ address, kind: 'adapter', adapterName: walletName })
    if (!known || known.kind === 'watch') {
      useActivity.getState().log({
        type: 'wallet-connected',
        wallet: address,
        title: known ? 'Watch-only wallet upgraded' : 'Wallet connected',
        detail: `Connected through ${walletName ?? 'a wallet'}`,
        signature: null,
        recoveredLamports: 0,
        feeLamports: 0,
        ok: true,
      })
    }
    void useScans.getState().scan([address])
  }, [connected, connectedAddress, walletName])

  // First scan of every saved wallet on load.
  useEffect(() => {
    const all = useWallets.getState().wallets.map((w) => w.address)
    if (all.length) void useScans.getState().scan(all)
  }, [])
}
