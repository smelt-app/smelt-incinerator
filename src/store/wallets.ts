import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { PublicKey } from '@solana/web3.js'
import type { EncryptedKeystore, WalletKind, WalletRecord } from '../lib/types'

/**
 * Registry of the user's wallets. Persisted to localStorage. Keystore secrets
 * are stored only in encrypted form; public addresses and names are plain.
 */

interface WalletsStore {
  wallets: WalletRecord[]
  /** Portfolio scope: null = all wallets, otherwise a group name. */
  activeGroup: string | null
  add: (w: { address: string; kind: WalletKind; name?: string; group?: string | null; adapterName?: string; keystore?: EncryptedKeystore }) => WalletRecord
  rename: (address: string, name: string) => void
  setGroup: (addresses: string[], group: string | null) => void
  remove: (address: string) => void
  setActiveGroup: (group: string | null) => void
}

export function isValidAddress(address: string): boolean {
  try {
    const pk = new PublicKey(address.trim())
    return pk.toBase58() === address.trim()
  } catch {
    return false
  }
}

const KIND_RANK: Record<WalletKind, number> = { watch: 0, adapter: 1, keystore: 2 }

export const useWallets = create<WalletsStore>()(
  persist(
    (set, get) => ({
      wallets: [],
      activeGroup: null,
      add: ({ address, kind, name, group = null, adapterName, keystore }) => {
        const existing = get().wallets.find((w) => w.address === address)
        if (existing) {
          // Upgrade watch-only to signing when the same address is connected or imported.
          const upgraded: WalletRecord = {
            ...existing,
            kind: KIND_RANK[kind] > KIND_RANK[existing.kind] ? kind : existing.kind,
            adapterName: adapterName ?? existing.adapterName,
            keystore: keystore ?? existing.keystore,
          }
          set({ wallets: get().wallets.map((w) => (w.address === address ? upgraded : w)) })
          return upgraded
        }
        const n = get().wallets.length + 1
        const record: WalletRecord = {
          address,
          kind,
          name: name?.trim() || defaultName(kind, n, adapterName),
          group,
          adapterName,
          keystore,
          addedAt: Date.now(),
        }
        set({ wallets: [...get().wallets, record] })
        return record
      },
      rename: (address, name) =>
        set({ wallets: get().wallets.map((w) => (w.address === address ? { ...w, name: name.trim() || w.name } : w)) }),
      setGroup: (addresses, group) => {
        const wallets = get().wallets.map((w) => (addresses.includes(w.address) ? { ...w, group: group?.trim() || null } : w))
        const groups = new Set(wallets.map((w) => w.group))
        set({ wallets, activeGroup: groups.has(get().activeGroup) ? get().activeGroup : null })
      },
      remove: (address) => {
        const wallets = get().wallets.filter((w) => w.address !== address)
        const groups = new Set(wallets.map((w) => w.group))
        set({ wallets, activeGroup: groups.has(get().activeGroup) ? get().activeGroup : null })
      },
      setActiveGroup: (activeGroup) => set({ activeGroup }),
    }),
    { name: 'inc.wallets', version: 1 },
  ),
)

function defaultName(kind: WalletKind, n: number, adapterName?: string): string {
  if (kind === 'adapter') return `${adapterName ?? 'Wallet'} ${n}`
  if (kind === 'keystore') return `Keystore ${n}`
  return `Watch ${n}`
}

export function walletGroups(wallets: WalletRecord[]): string[] {
  return [...new Set(wallets.map((w) => w.group).filter((g): g is string => !!g))].sort()
}

/** Wallets in the active portfolio scope. */
export function scopedWallets(wallets: WalletRecord[], group: string | null): WalletRecord[] {
  return group ? wallets.filter((w) => w.group === group) : wallets
}

export function canSign(w: WalletRecord): boolean {
  return w.kind !== 'watch'
}
