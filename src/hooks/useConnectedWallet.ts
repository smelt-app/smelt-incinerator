import { useMemo } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { useAppKit, useAppKitAccount, useAppKitProvider, useDisconnect, useWalletInfo } from '@reown/appkit/react'
import type { Provider } from '@reown/appkit-adapter-solana/react'
import type { VersionedTransaction } from '@solana/web3.js'
import { reownEnabled } from '../lib/wallet/reown'

/** The wallet connected through a browser extension or WalletConnect, whichever backend is on. */
export interface ConnectedWallet {
  connected: boolean
  connecting: boolean
  address: string | null
  name: string | undefined
  icon: string | undefined
  signAll: ((txs: VersionedTransaction[]) => Promise<VersionedTransaction[]>) | undefined
  signOne: ((tx: VersionedTransaction) => Promise<VersionedTransaction>) | undefined
  disconnect: () => Promise<void>
  /** Opens Reown's connect modal; null when the built-in extension list is used instead. */
  openModal: (() => void) | null
}

function useAdapterWallet(): ConnectedWallet {
  const a = useWallet()
  return useMemo(
    () => ({
      connected: a.connected && !!a.publicKey,
      connecting: a.connecting,
      address: a.connected ? (a.publicKey?.toBase58() ?? null) : null,
      name: a.wallet?.adapter.name,
      icon: a.wallet?.adapter.icon,
      signAll: a.signAllTransactions,
      signOne: a.signTransaction,
      disconnect: () => a.disconnect(),
      openModal: null,
    }),
    [a],
  )
}

function useReownWallet(): ConnectedWallet {
  const account = useAppKitAccount({ namespace: 'solana' })
  const { walletProvider } = useAppKitProvider<Provider | undefined>('solana')
  const { walletInfo } = useWalletInfo('solana')
  const { disconnect } = useDisconnect()
  const { open } = useAppKit()
  const connected = account.isConnected && !!account.address && !!walletProvider
  return useMemo(
    () => ({
      connected,
      connecting: account.status === 'connecting' || account.status === 'reconnecting',
      address: connected ? (account.address ?? null) : null,
      name: walletInfo?.name,
      icon: walletInfo?.icon,
      signAll: walletProvider ? (txs) => walletProvider.signAllTransactions(txs) : undefined,
      signOne: walletProvider ? (tx) => walletProvider.signTransaction(tx) : undefined,
      disconnect: () => disconnect({ namespace: 'solana' }),
      openModal: () => void open({ view: 'Connect', namespace: 'solana' }),
    }),
    [connected, account.status, account.address, walletInfo, walletProvider, disconnect, open],
  )
}

/** Chosen once at build time, so the same hooks run on every render. */
export const useConnectedWallet: () => ConnectedWallet = reownEnabled ? useReownWallet : useAdapterWallet
