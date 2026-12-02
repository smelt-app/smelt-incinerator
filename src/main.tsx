import './polyfills'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import * as RTooltip from '@radix-ui/react-tooltip'
import { WalletProvider } from '@solana/wallet-adapter-react'
import { toast } from './components/toast'
import App from './App'
import { installNewTabLinks } from './lib/newTab'
import { reownEnabled, startReown } from './lib/wallet/reown'
import './index.css'

installNewTabLinks()
startReown()

// Wallet Standard wallets (Phantom, Solflare, Backpack, ...) are detected
// automatically, so no adapter packages need to be bundled.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <WalletProvider
        wallets={[]}
        // With Reown on, it handles connecting and reconnecting instead.
        autoConnect={!reownEnabled}
        localStorageKey="inc.walletName"
        onError={(e) => {
          if (!/rejected/i.test(e.message)) toast.error('Wallet error', e.message || e.name)
        }}
      >
        <RTooltip.Provider>
          <App />
        </RTooltip.Provider>
      </WalletProvider>
    </BrowserRouter>
  </StrictMode>,
)
