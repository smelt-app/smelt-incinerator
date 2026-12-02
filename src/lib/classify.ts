import type { OpKind, PlannedOp, TokenAccountEntry, WalletScan } from './types'
import { shortAddress } from './format'

/** Display name for a token account's asset. */
export function assetName(a: TokenAccountEntry): string {
  return a.meta?.symbol || a.meta?.name || shortAddress(a.mint)
}

/** Why an account can or can't be closed right now, in plain language. */
export type Eligibility =
  | { status: 'closable'; op: 'close'; note?: string }
  | { status: 'needs-removal'; op: Exclude<OpKind, 'close' | 'cnft-burn' | 'revoke'>; note: string }
  | { status: 'blocked'; reason: string }

export function eligibility(a: TokenAccountEntry): Eligibility {
  // Programmable NFTs keep their token account frozen by design; burnV1 handles them.
  if (a.frozen && a.assetClass !== 'pnft') {
    return {
      status: 'blocked',
      reason: 'Frozen by the token issuer. Frozen accounts cannot be burned or closed until the issuer unfreezes them.',
    }
  }
  if (a.closeAuthority && a.closeAuthority !== a.owner) {
    return {
      status: 'blocked',
      reason: 'Another address holds the close authority for this account, so only it can close the account.',
    }
  }
  if (a.assetClass === 'native') {
    return {
      status: 'closable',
      op: 'close',
      note: a.amountRaw > 0n ? 'Closing unwraps the wrapped SOL back into your wallet.' : undefined,
    }
  }
  const withheldNote = a.withheldAmount > 0n ? ' Withheld transfer fees are harvested to the mint first.' : ''
  if (a.amountRaw === 0n) {
    return { status: 'closable', op: 'close', note: withheldNote.trim() || undefined }
  }
  if (a.assetClass === 'pnft' || a.assetClass === 'nft') {
    return {
      status: 'needs-removal',
      op: 'nft-burn',
      note: 'Burned through Metaplex, which also closes the metadata and edition accounts.',
    }
  }
  if (a.assetClass === 'nft-unverified') {
    return {
      status: 'needs-removal',
      op: 'nft-burn',
      note: 'Looks like an NFT. The Metaplex record is checked before burning.',
    }
  }
  return {
    status: 'needs-removal',
    op: 'burn-close',
    note: `The token balance is burned, then the account is closed.${withheldNote}`,
  }
}

/**
 * Rent an account returns when closed. wSOL accounts hold their balance as
 * lamports too; only the part above the balance is rent.
 */
export function rentOf(a: TokenAccountEntry): number {
  if (a.assetClass === 'native') return Math.max(0, a.lamports - Number(a.amountRaw))
  return a.lamports
}

/** Lamports returned to the wallet by closing (includes unwrapped SOL for wSOL). */
export function returnedLamports(a: TokenAccountEntry): number {
  return a.lamports
}

export interface DustSettings {
  dustThresholdUsd: number
  /** Below this USD value a swap costs more than it returns. */
  minConvertUsd: number
}

export type DustVerdict = 'convertible' | 'uneconomical' | 'no-price' | 'not-dust'

export function dustVerdict(a: TokenAccountEntry, s: DustSettings): DustVerdict {
  if (a.assetClass !== 'fungible' || a.amountRaw === 0n || a.frozen) return 'not-dust'
  if (a.valueUsd == null) return 'no-price'
  if (a.valueUsd >= s.dustThresholdUsd) return 'not-dust'
  if (a.valueUsd < s.minConvertUsd) return 'uneconomical'
  return 'convertible'
}

export function isDust(a: TokenAccountEntry, s: DustSettings): boolean {
  const v = dustVerdict(a, s)
  return v === 'convertible' || v === 'uneconomical'
}

export function opForAccount(a: TokenAccountEntry): PlannedOp | null {
  const e = eligibility(a)
  if (e.status === 'blocked') return null
  const label = a.meta?.symbol || a.meta?.name || `${a.mint.slice(0, 4)}…`
  return {
    key: a.address,
    wallet: a.owner,
    kind: e.op,
    mint: a.mint,
    label,
    rentLamports: rentOf(a),
    burnValueUsd: e.op === 'close' ? null : a.valueUsd,
  }
}

export interface ScanTotals {
  wallets: number
  solLamports: number
  tokenCount: number
  nftCount: number
  cnftCount: number
  /** Rent in empty accounts that can close right now. */
  recoverableNowLamports: number
  emptyAccounts: number
  /** Rent locked behind balances that must be burned or converted first. */
  recoverableAfterRemovalLamports: number
  blockedAccounts: number
  dustUsd: number
  dustCount: number
  tokenValueUsd: number
}

export function totalsFor(scans: WalletScan[], dust: DustSettings): ScanTotals {
  const t: ScanTotals = {
    wallets: scans.length,
    solLamports: 0,
    tokenCount: 0,
    nftCount: 0,
    cnftCount: 0,
    recoverableNowLamports: 0,
    emptyAccounts: 0,
    recoverableAfterRemovalLamports: 0,
    blockedAccounts: 0,
    dustUsd: 0,
    dustCount: 0,
    tokenValueUsd: 0,
  }
  const seen = new Set<string>()
  for (const scan of scans) {
    t.solLamports += scan.solLamports
    t.cnftCount += scan.compressed.filter((c) => !c.burnt).length
    for (const a of scan.accounts) {
      if (seen.has(a.address)) continue // never count an account twice
      seen.add(a.address)
      const holdsBalance = a.amountRaw > 0n
      if (holdsBalance) {
        if (a.assetClass === 'fungible' || a.assetClass === 'native') t.tokenCount++
        else t.nftCount++
        if (a.valueUsd != null) t.tokenValueUsd += a.valueUsd
      }
      if (isDust(a, dust)) {
        t.dustCount++
        t.dustUsd += a.valueUsd ?? 0
      }
      const e = eligibility(a)
      if (e.status === 'blocked') t.blockedAccounts++
      else if (e.status === 'closable') {
        t.recoverableNowLamports += rentOf(a)
        if (!holdsBalance) t.emptyAccounts++
      } else t.recoverableAfterRemovalLamports += rentOf(a)
    }
  }
  return t
}
