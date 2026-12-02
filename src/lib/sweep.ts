/**
 * Full sweep: one pass that converts worthwhile dust, burns junk, closes empty
 * accounts and revokes risky approvals across every selected wallet.
 *
 * It runs in two phases because a swap changes the chain state the rest is
 * simulated against: conversions first, then (after a rescan) one
 * burn/close/revoke plan that also closes the accounts the swaps just emptied.
 */
import { dustVerdict, eligibility, opForAccount, rentOf, type DustSettings } from './classify'
import { looksLikeScam } from './security'
import type { CompressedAsset, PlannedOp, TokenAccountEntry, WalletScan } from './types'

export type SweepPart = 'convert' | 'empty' | 'burn' | 'nfts' | 'revoke'
export type SweepParts = Record<SweepPart, boolean>

/** What the sweep does with one selected key. */
export type SweepAction = 'convert' | 'close' | 'burn' | 'nft' | 'cnft' | 'revoke'

/** Selection keys for revokes are prefixed: the account itself may also be closed or burned. */
export const REVOKE_PREFIX = 'revoke:'
export const revokeKey = (account: string) => `${REVOKE_PREFIX}${account}`

export interface SweepItem {
  key: string
  action: SweepAction
  wallet: string
  account: TokenAccountEntry | null
  cnft: CompressedAsset | null
  /** Rent back if it succeeds (0 for revokes, cNFTs and conversions' own output). */
  rentLamports: number
  valueUsd: number | null
}

export interface SweepCandidates {
  items: SweepItem[]
  /** Keys picked by default for the given parts. */
  auto: Set<string>
}

export interface CandidateOptions {
  dust: DustSettings
  protectedMints: Set<string>
  /** Accounts already being processed elsewhere. */
  inFlight: Set<string>
  /** Jupiter has no devnet; conversion is off there. */
  canConvert: boolean
  /** The conversion target mint is never converted or burned. */
  targetMint: string
  /** Which unpriced tokens are burned by default (default: scam-looking names only). */
  unpriced?: 'none' | 'scam' | 'all'
}

function burnUnpriced(a: TokenAccountEntry, rule: 'none' | 'scam' | 'all'): boolean {
  return rule === 'all' || (rule === 'scam' && looksLikeScam(a.meta?.name, a.meta?.symbol))
}

const hasApproval = (a: TokenAccountEntry) => !!a.delegate && a.delegatedAmount > 0n

/**
 * Every item a sweep could act on, and which of them the given parts select by default.
 * Unpriced tokens are burned by default per `unpriced` (scam-looking names only, unless set otherwise).
 */
export function sweepCandidates(scans: WalletScan[], parts: SweepParts, o: CandidateOptions): SweepCandidates {
  const items: SweepItem[] = []
  const auto = new Set<string>()
  const seen = new Set<string>()
  const push = (item: SweepItem, on: boolean) => {
    items.push(item)
    if (on && !o.inFlight.has(item.account?.address ?? item.key)) auto.add(item.key)
  }

  for (const s of scans) {
    for (const a of s.accounts) {
      if (seen.has(a.address)) continue
      seen.add(a.address)
      const e = eligibility(a)
      const base = { wallet: a.owner, account: a, cnft: null, valueUsd: a.valueUsd }
      const guarded = o.protectedMints.has(a.mint) || a.mint === o.targetMint

      if (e.status === 'closable') {
        // A wSOL account that still holds SOL is unwrapped by closing: only auto-pick empty ones.
        push({ ...base, key: a.address, action: 'close', rentLamports: rentOf(a) }, parts.empty && (a.assetClass !== 'native' || a.amountRaw === 0n))
      } else if (e.status === 'needs-removal' && !guarded) {
        if (e.op === 'nft-burn') {
          push({ ...base, key: a.address, action: 'nft', rentLamports: a.lamports }, parts.nfts)
        } else {
          const v = dustVerdict(a, o.dust)
          if (v === 'convertible' && o.canConvert) push({ ...base, key: a.address, action: 'convert', rentLamports: a.lamports }, parts.convert)
          else if (v === 'convertible' || v === 'uneconomical') push({ ...base, key: a.address, action: 'burn', rentLamports: a.lamports }, parts.burn && v === 'uneconomical')
          else if (v === 'no-price') push({ ...base, key: a.address, action: 'burn', rentLamports: a.lamports }, parts.burn && burnUnpriced(a, o.unpriced ?? 'scam'))
        }
      }

      // An approval on an account that stays open. Closing or burning removes it anyway.
      if (hasApproval(a) && e.status !== 'blocked') {
        push({ ...base, key: revokeKey(a.address), action: 'revoke', rentLamports: 0, valueUsd: null }, parts.revoke)
      }
    }
    for (const c of s.compressed) {
      if (c.burnt || seen.has(c.id)) continue
      seen.add(c.id)
      push({ key: c.id, action: 'cnft', wallet: c.owner, account: null, cnft: c, rentLamports: 0, valueUsd: null }, parts.nfts)
    }
  }
  return { items, auto }
}

/**
 * Turns the selected non-conversion keys into ops against the current accounts.
 * A revoke is dropped when the same account is closed or burned in this plan.
 */
export function sweepOps(keys: Iterable<string>, accounts: Map<string, TokenAccountEntry>, cnfts: CompressedAsset[], protectedMints: Set<string>): PlannedOp[] {
  const ops: PlannedOp[] = []
  const revokes: string[] = []
  const cnftById = new Map(cnfts.map((c) => [c.id, c]))
  const touched = new Set<string>()
  for (const key of new Set(keys)) {
    if (key.startsWith(REVOKE_PREFIX)) {
      revokes.push(key.slice(REVOKE_PREFIX.length))
      continue
    }
    const a = accounts.get(key)
    if (a) {
      const op = opForAccount(a)
      if (!op || op.kind === 'revoke') continue
      if (op.kind !== 'close' && protectedMints.has(a.mint)) continue
      ops.push(op)
      touched.add(a.address)
      continue
    }
    const c = cnftById.get(key)
    if (c && !c.burnt) ops.push({ key: c.id, wallet: c.owner, kind: 'cnft-burn', mint: c.id, label: c.name, rentLamports: 0, burnValueUsd: null })
  }
  for (const addr of revokes) {
    const a = accounts.get(addr)
    if (!a || touched.has(addr) || !hasApproval(a)) continue
    ops.push({ key: a.address, wallet: a.owner, kind: 'revoke', mint: a.mint, label: a.meta?.symbol || a.meta?.name || `${a.mint.slice(0, 4)}…`, rentLamports: 0, burnValueUsd: null })
  }
  return ops
}

export interface SweepSummary {
  convert: number
  close: number
  burn: number
  nft: number
  revoke: number
  wallets: number
  rentLamports: number
  /** USD value of balances that would be burned (destroyed). */
  burnValueUsd: number
  /** USD value of balances that would be converted. */
  convertUsd: number
}

export function summarize(items: SweepItem[], selected: Set<string>): SweepSummary {
  const s: SweepSummary = { convert: 0, close: 0, burn: 0, nft: 0, revoke: 0, wallets: 0, rentLamports: 0, burnValueUsd: 0, convertUsd: 0 }
  const wallets = new Set<string>()
  for (const i of items) {
    if (!selected.has(i.key)) continue
    wallets.add(i.wallet)
    s.rentLamports += i.rentLamports
    if (i.action === 'convert') {
      s.convert++
      s.convertUsd += i.valueUsd ?? 0
    } else if (i.action === 'close') s.close++
    else if (i.action === 'burn') {
      s.burn++
      s.burnValueUsd += i.valueUsd ?? 0
    } else if (i.action === 'nft' || i.action === 'cnft') {
      s.nft++
      s.burnValueUsd += i.valueUsd ?? 0
    } else s.revoke++
  }
  s.wallets = wallets.size
  return s
}

/** "3 closed, 2 burned, 1 revoked" for one confirmed transaction. */
export function describeOps(kinds: PlannedOp['kind'][]): string {
  const n = (k: PlannedOp['kind'][]) => kinds.filter((x) => k.includes(x)).length
  const parts: string[] = []
  const closed = n(['close'])
  const burned = n(['burn-close'])
  const nfts = n(['nft-burn', 'cnft-burn'])
  const revoked = n(['revoke'])
  if (closed) parts.push(`${closed} account${closed === 1 ? '' : 's'} closed`)
  if (burned) parts.push(`${burned} token${burned === 1 ? '' : 's'} burned`)
  if (nfts) parts.push(`${nfts} NFT${nfts === 1 ? '' : 's'} burned`)
  if (revoked) parts.push(`${revoked} approval${revoked === 1 ? '' : 's'} revoked`)
  const s = parts.join(', ')
  return s ? s[0].toUpperCase() + s.slice(1) : 'Nothing'
}
