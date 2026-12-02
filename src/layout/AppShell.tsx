import { useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { Lock, Menu } from 'lucide-react'
import { MAIN, MORE, SETTINGS, TABS, TOOLS, type NavItem } from './nav'
import { PortfolioSelector } from './PortfolioSelector'
import { WalletControl } from './WalletControl'
import { AddWalletDialog } from '../features/wallets/AddWalletDialog'
import { ExecutionDialog } from '../features/flow/ExecutionDialog'
import { Dialog } from '../components/Dialog'
import { Toaster } from '../components/Toasts'
import { Celebration } from '../components/Celebration'
import { Button, Tip } from '../components/ui'
import { cx } from '../components/cx'
import { useSession } from '../store/session'
import { useScans } from '../store/scans'
import { APP_NAME, env } from '../config/env'

export function Logo({ compact }: { compact?: boolean }) {
  return (
    <Link to="/" className="group flex items-center gap-2.5" aria-label={`${APP_NAME} home`}>
      <img src="/logo-128.png" alt="" className="size-8 origin-bottom animate-flicker" />
      {!compact && (
        <span className="leading-none">
          <span className="block text-[16px] font-semibold tracking-tight">{APP_NAME}</span>
          {env.cluster === 'devnet' && <span className="mt-1 block text-2xs font-medium uppercase tracking-wider text-warn">Devnet</span>}
          {env.fork && <span className="mt-1 block text-2xs font-medium uppercase tracking-wider text-info">Mainnet fork</span>}
        </span>
      )}
    </Link>
  )
}

function LockIndicator() {
  const unlocked = useSession((s) => s.unlocked)
  const lock = useSession((s) => s.lock)
  if (!unlocked.size) return null
  return (
    <Tip content="Keystore keys are decrypted in this tab only. Lock to wipe them from memory.">
      <Button size="sm" variant="outline" icon={<Lock size={12} />} onClick={() => lock()}>
        <span className="hidden sm:inline">Lock</span> {unlocked.size}
      </Button>
    </Tip>
  )
}

function Scanning() {
  const scanning = useScans((s) => Object.values(s.status).some((st) => st.state === 'scanning'))
  const pricing = useScans((s) => s.pricing)
  if (!scanning && !pricing) return null
  return (
    <span className="flex items-center gap-2 text-2xs text-muted">
      <span className="size-1.5 animate-pulse rounded-full bg-accent shadow-[0_0_8px_var(--glow)]" />
      {scanning ? 'Scanning wallets' : 'Loading prices'}
    </span>
  )
}

function SideLink({ item, onClick }: { item: NavItem; onClick?: () => void }) {
  return (
    <NavLink
      to={item.to}
      end={item.to === '/'}
      onClick={onClick}
      className={({ isActive }) =>
        cx(
          'group relative flex h-9.5 items-center gap-3 rounded-lg px-3 text-[13px] transition-colors',
          isActive ? 'bg-raised font-medium text-fg' : 'text-muted hover:bg-hover hover:text-fg',
        )
      }
    >
      {({ isActive }) => (
        <>
          {isActive && <span className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-accent shadow-[0_0_10px_var(--glow)]" />}
          <item.icon size={16} strokeWidth={isActive ? 2.2 : 1.8} className={isActive ? 'text-accent' : ''} />
          {item.label}
        </>
      )}
    </NavLink>
  )
}

/** Desktop: the one nav area. Portfolio on top, pages in the middle, your wallet at the bottom. */
function Sidebar({ onAdd }: { onAdd: () => void }) {
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-line px-3 pb-4 pt-5 lg:flex" style={{ background: 'color-mix(in srgb, var(--bg) 88%, transparent)', backdropFilter: 'blur(16px)' }}>
      <div className="px-2">
        <Logo />
      </div>
      <div className="mt-5">
        <PortfolioSelector onAdd={onAdd} wide />
      </div>
      <nav aria-label="Main" className="mt-5 flex flex-col gap-0.5">
        {MAIN.map((n) => (
          <SideLink key={n.to} item={n} />
        ))}
      </nav>
      <div className="eyebrow mb-1.5 mt-6 px-3">Tools</div>
      <nav aria-label="Tools" className="flex flex-col gap-0.5">
        {TOOLS.map((n) => (
          <SideLink key={n.to} item={n} />
        ))}
      </nav>
      <div className="mt-auto flex flex-col gap-2 pt-6">
        <div className="px-3">
          <Scanning />
        </div>
        <SideLink item={SETTINGS} />
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <WalletControl onAdd={onAdd} wide />
          </div>
          <LockIndicator />
        </div>
      </div>
    </aside>
  )
}

/** Phones and tablets: the one nav area, a tab bar. Wallets, tools and settings live under "More". */
function TabBar({ onMore, moreActive }: { onMore: () => void; moreActive: boolean }) {
  const tab = (active: boolean) =>
    cx('flex flex-1 flex-col items-center justify-center gap-1 rounded-xl py-1.5 text-[11px] font-medium transition-colors', active ? 'text-accent' : 'text-muted hover:text-fg')
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line px-2 pb-[max(6px,env(safe-area-inset-bottom))] pt-1.5 lg:hidden"
      style={{ background: 'color-mix(in srgb, var(--surface-solid) 90%, transparent)', backdropFilter: 'blur(18px)' }}
    >
      {TABS.map((n) => (
        <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => tab(isActive)}>
          {({ isActive }) => (
            <>
              <n.icon size={20} strokeWidth={isActive ? 2.2 : 1.8} />
              {n.label}
            </>
          )}
        </NavLink>
      ))}
      <button type="button" onClick={onMore} className={tab(moreActive)}>
        <Menu size={20} strokeWidth={moreActive ? 2.2 : 1.8} />
        More
      </button>
    </nav>
  )
}

export function AppShell({ children }: { children: ReactNode }) {
  const [adding, setAdding] = useState(false)
  const [more, setMore] = useState(false)
  const location = useLocation()
  const add = () => {
    setMore(false)
    setAdding(true)
  }
  const moreActive = MORE.some((n) => location.pathname.startsWith(n.to))

  return (
    <div className="min-h-dvh">
      <Sidebar onAdd={add} />

      <div className="flex min-h-dvh flex-col lg:pl-60">
        {env.fork && (
          <div className="border-b border-info/20 bg-info/10 px-4 py-1.5 text-center text-xs text-info">
            Mainnet fork (Surfpool): real tokens, prices and Jupiter routes, but every transaction stays on this computer and the SOL is fake. Privacy Rings is off here.
          </div>
        )}
        {env.cluster === 'devnet' && (
          <div className="border-b border-warn/20 bg-warn/10 px-4 py-1.5 text-center text-xs text-warn">
            Devnet test build: every wallet, watch-only included, shows its devnet balance, not mainnet. Use the mainnet build to see real holdings.
          </div>
        )}

        <main key={location.pathname} className="mx-auto w-full max-w-[1120px] flex-1 animate-rise px-4 pb-28 pt-6 sm:px-6 lg:px-10 lg:pb-16 lg:pt-12">
          {children}
        </main>
      </div>

      <TabBar onMore={() => setMore(true)} moreActive={moreActive} />

      <Dialog open={more} onOpenChange={setMore} title="More" width="sm">
        <div className="flex flex-col gap-2.5">
          <PortfolioSelector onAdd={add} wide />
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <WalletControl onAdd={add} wide />
            </div>
            <LockIndicator />
          </div>
          <Scanning />
        </div>
        <div className="mt-5 flex flex-col gap-0.5">
          <SideLink item={MAIN[4]} onClick={() => setMore(false)} />
        </div>
        <div className="eyebrow mb-1.5 mt-4 px-3">Tools</div>
        <div className="flex flex-col gap-0.5">
          {TOOLS.map((n) => (
            <SideLink key={n.to} item={n} onClick={() => setMore(false)} />
          ))}
        </div>
        <div className="mt-4 border-t border-line pt-3">
          <SideLink item={SETTINGS} onClick={() => setMore(false)} />
        </div>
      </Dialog>

      <AddWalletDialog open={adding} onOpenChange={setAdding} />
      <ExecutionDialog />
      <Toaster />
      <Celebration />
    </div>
  )
}
