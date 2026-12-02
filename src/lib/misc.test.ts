import { describe, expect, it } from 'vitest'
import { combinedSeries } from '../store/snapshots'
import { analyzeAccount, looksLikeScam, walletSecurityScore } from './security'
import { exposureScore, type Exposure } from './privacy/exposure'
import { formatSol, shortAddress } from './format'
import { acct } from './fixtures.test-helpers'

describe('combinedSeries', () => {
  it('sums the latest value of each wallet at every observation', () => {
    const pts = [
      { wallet: 'A', at: 1_000_000, usd: 10, solLamports: 0 },
      { wallet: 'B', at: 2_000_000, usd: 5, solLamports: 0 },
      { wallet: 'A', at: 3_000_000, usd: 20, solLamports: 0 },
    ]
    expect(combinedSeries(pts, new Set(['A', 'B']), 0).map((p) => p.usd)).toEqual([10, 15, 25])
  })
  it('ignores wallets outside the scope', () => {
    const pts = [
      { wallet: 'A', at: 1_000_000, usd: 10, solLamports: 0 },
      { wallet: 'Z', at: 2_000_000, usd: 99, solLamports: 0 },
    ]
    expect(combinedSeries(pts, new Set(['A']), 0)).toEqual([{ at: 1_000_000, usd: 10 }])
  })
})

describe('security rules', () => {
  it('flags active approvals as revocable', () => {
    const f = analyzeAccount(acct({ amountRaw: 100n, delegate: 'Drainer111', delegatedAmount: 100n }), undefined)
    const d = f.find((x) => x.kind === 'delegate')
    expect(d?.severity).toBe('high')
    expect(d?.action).toBe('revoke')
    expect(d?.explain).toMatch(/entire balance/)
  })
  it('flags permanent delegates', () => {
    const f = analyzeAccount(acct({ amountRaw: 1n, mintExtensions: ['PermanentDelegate'] }), undefined)
    expect(f.some((x) => x.kind === 'permanent-delegate' && x.severity === 'high')).toBe(true)
  })
  it('detects scam-airdrop names', () => {
    expect(looksLikeScam('Claim at sol-gift.com', 'GIFT')).toBe(true)
    expect(looksLikeScam('USD Coin', 'USDC')).toBe(false)
  })
  it('treats freeze authority on verified tokens as low severity', () => {
    const f = analyzeAccount(acct({ amountRaw: 1n, freezeAuthority: 'Issuer', meta: { name: 'USD Coin', symbol: 'USDC', logo: null, verified: true }, priceUsd: 1 }), undefined)
    expect(f.find((x) => x.kind === 'freeze-authority')?.severity).toBe('low')
  })
  it('scores clean wallets 100 and drops with findings', () => {
    expect(walletSecurityScore([])).toBe(100)
    const f = analyzeAccount(acct({ amountRaw: 100n, delegate: 'X', delegatedAmount: 1n }), undefined)
    expect(walletSecurityScore(f)).toBeLessThan(100)
  })
})

describe('exposure score', () => {
  const base: Exposure = {
    wallet: 'W',
    txCount: 10,
    txCountCapped: false,
    firstSeen: null,
    lastSeen: null,
    sampled: 10,
    counterparties: [],
    linkedWallets: [],
    visibleTokens: 0,
    visibleNfts: 0,
    visibleValueUsd: 0,
  }
  it('is 100 with nothing exposed', () => {
    expect(exposureScore(base).score).toBe(100)
  })
  it('lists every cost it applies', () => {
    const s = exposureScore({ ...base, linkedWallets: ['B'], visibleValueUsd: 20_000 })
    expect(s.score).toBe(100 - s.factors.reduce((t, f) => t + f.cost, 0))
    expect(s.factors.map((f) => f.label)).toContain('Linked to your other wallets')
  })
})

describe('format', () => {
  it('formats SOL with adaptive precision', () => {
    expect(formatSol(2_039_280)).toBe('0.00204')
    expect(formatSol(40_785_600)).toBe('0.04079')
    expect(formatSol(1_500_000_000)).toBe('1.50')
    expect(formatSol(-5_000)).toBe('−0.000005')
  })
  it('shortens addresses', () => {
    expect(shortAddress('So11111111111111111111111111111111111111112')).toBe('So11…1112')
  })
})
