import { describe, expect, it } from 'vitest'
import { dustVerdict, eligibility, opForAccount, rentOf, totalsFor } from './classify'
import { acct } from './fixtures.test-helpers'
import type { WalletScan } from './types'

const dust = { dustThresholdUsd: 1, minConvertUsd: 0.05 }
const scan = (accounts: ReturnType<typeof acct>[], wallet = 'Owner1'): WalletScan => ({ wallet, scannedAt: 0, solLamports: 1e9, accounts, compressed: [], dasAvailable: false })

describe('eligibility', () => {
  it('empty accounts close directly', () => {
    expect(eligibility(acct())).toEqual({ status: 'closable', op: 'close', note: undefined })
  })
  it('frozen accounts are blocked with a reason', () => {
    const e = eligibility(acct({ frozen: true }))
    expect(e.status).toBe('blocked')
    if (e.status === 'blocked') expect(e.reason).toMatch(/frozen/i)
  })
  it('a foreign close authority blocks closing', () => {
    expect(eligibility(acct({ closeAuthority: 'Someone' })).status).toBe('blocked')
  })
  it('own close authority does not block', () => {
    expect(eligibility(acct({ closeAuthority: 'Owner1' })).status).toBe('closable')
  })
  it('balances must be burned first; NFTs use the Metaplex burn', () => {
    expect(eligibility(acct({ amountRaw: 5n })).status).toBe('needs-removal')
    const nft = eligibility(acct({ amountRaw: 1n, decimals: 0, assetClass: 'pnft' }))
    expect(nft.status === 'needs-removal' && nft.op).toBe('nft-burn')
  })
  it('wSOL with a balance closes (unwraps) directly', () => {
    expect(eligibility(acct({ assetClass: 'native', amountRaw: 5_000_000n, lamports: 7_039_280 })).status).toBe('closable')
  })
})

describe('rentOf', () => {
  it('uses the account lamports, not a constant', () => {
    expect(rentOf(acct({ lamports: 2_074_080 }))).toBe(2_074_080)
  })
  it('excludes the wrapped balance for wSOL', () => {
    expect(rentOf(acct({ assetClass: 'native', amountRaw: 5_000_000n, lamports: 7_039_280 }))).toBe(2_039_280)
  })
})

describe('totalsFor', () => {
  it('never counts the same account twice, even if two scans include it', () => {
    const a = acct()
    const t = totalsFor([scan([a]), scan([a])], dust)
    expect(t.emptyAccounts).toBe(1)
    expect(t.recoverableNowLamports).toBe(a.lamports)
  })
  it('separates rent recoverable now from rent behind balances', () => {
    const empty = acct()
    const holding = acct({ amountRaw: 10n, uiAmount: 0.00001 })
    const frozen = acct({ frozen: true })
    const t = totalsFor([scan([empty, holding, frozen])], dust)
    expect(t.recoverableNowLamports).toBe(empty.lamports)
    expect(t.recoverableAfterRemovalLamports).toBe(holding.lamports)
    expect(t.blockedAccounts).toBe(1)
  })
})

describe('dust', () => {
  it('classifies by value and economics', () => {
    expect(dustVerdict(acct({ amountRaw: 1n, valueUsd: 0.5 }), dust)).toBe('convertible')
    expect(dustVerdict(acct({ amountRaw: 1n, valueUsd: 0.01 }), dust)).toBe('uneconomical')
    expect(dustVerdict(acct({ amountRaw: 1n, valueUsd: 5 }), dust)).toBe('not-dust')
    expect(dustVerdict(acct({ amountRaw: 1n, valueUsd: null }), dust)).toBe('no-price')
    expect(dustVerdict(acct({ amountRaw: 0n, valueUsd: 0 }), dust)).toBe('not-dust')
  })
})

describe('opForAccount', () => {
  it('keys each op by account address and carries its rent', () => {
    const a = acct({ lamports: 2_039_280 })
    expect(opForAccount(a)).toMatchObject({ key: a.address, kind: 'close', rentLamports: 2_039_280 })
  })
  it('returns null for blocked accounts', () => {
    expect(opForAccount(acct({ frozen: true }))).toBeNull()
  })
})
