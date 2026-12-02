import { Activity, Coins, Flame, House, Orbit, Settings, ShieldCheck, Sparkles, Wallet, Waves, type LucideIcon } from 'lucide-react'

export interface NavItem {
  to: string
  label: string
  icon: LucideIcon
}

/** Where people go most. The first four are the phone tab bar; Sweep does claim, burn and dust in one pass. */
export const MAIN: NavItem[] = [
  { to: '/', label: 'Home', icon: House },
  { to: '/cleanup', label: 'Sweep', icon: Sparkles },
  { to: '/wallets', label: 'Wallets', icon: Wallet },
  { to: '/activity', label: 'Activity', icon: Activity },
  { to: '/privacy', label: 'Privacy', icon: Orbit },
]

/** Single-job tools for when you want just one part of a sweep. */
export const TOOLS: NavItem[] = [
  { to: '/rent', label: 'Claim rent', icon: Coins },
  { to: '/incinerator', label: 'Burn', icon: Flame },
  { to: '/dust', label: 'Dust', icon: Waves },
  { to: '/security', label: 'Security', icon: ShieldCheck },
]

export const SETTINGS: NavItem = { to: '/settings', label: 'Settings', icon: Settings }

/** Phone tab bar: four tabs, everything else under "More". */
export const TABS = MAIN.slice(0, 4)
export const MORE: NavItem[] = [...MAIN.slice(4), ...TOOLS, SETTINGS]

export const NAV: NavItem[] = [...MAIN, ...TOOLS, SETTINGS]
