import { createAppKit } from '@reown/appkit/react'
import { SolanaAdapter } from '@reown/appkit-adapter-solana/react'
import { solana, solanaDevnet, type AppKitNetwork } from '@reown/appkit/networks'
import { APP_NAME, env } from '../../config/env'

/**
 * Reown AppKit: the connect modal with WalletConnect (QR for phone wallets) and
 * every installed Solana wallet. On only when VITE_REOWN_PROJECT_ID is set;
 * without it the app keeps its own extension list.
 */
export const reownEnabled = !!env.reownProjectId

let started = false

/** Creates the AppKit modal once, before the first render. */
export function startReown(): void {
  if (!reownEnabled || started) return
  started = true
  // AppKit 2.0.0's network objects don't match its own AppKitNetwork type (an EVM-only field
  // typed against an older viem). Runtime is unaffected; this is the one cast for it.
  const network = (env.cluster === 'devnet' ? solanaDevnet : solana) as unknown as AppKitNetwork
  createAppKit({
    projectId: env.reownProjectId,
    adapters: [new SolanaAdapter()],
    networks: [network],
    defaultNetwork: network,
    metadata: {
      name: APP_NAME,
      description: 'Clean up Solana wallets and claim back their rent.',
      url: window.location.origin,
      icons: [`${window.location.origin}/logo-128.png`],
    },
    // Wallets only: no email or social logins, swaps, on-ramp or tracking.
    features: { analytics: false, email: false, socials: false, swaps: false, onramp: false, send: false, receive: false, history: false },
    themeMode: 'dark',
    themeVariables: {
      '--apkt-accent': '#58f07c',
      '--apkt-color-mix': '#050806',
      '--apkt-color-mix-strength': 20,
      '--apkt-font-family': "'Geist Variable', ui-sans-serif, system-ui, sans-serif",
      '--apkt-border-radius-master': '3px',
      '--apkt-z-index': 60,
    },
  })
}
