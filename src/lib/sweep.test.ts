import { describe, expect, it } from 'vitest'
import { acct } from './fixtures.test-helpers'
import { describeOps, revokeKey, summarize, sweepCandidates, sweepOps, type SweepParts } from './sweep'
import type { WalletScan } from './types'

const ALL: SweepParts = { convert: true, empty: true, burn: true, nfts: false, revoke: true }
const opts = { dust: { dustThresholdUsd: 1, minConvertUsd: 0.05 }, protectedMints: new Set<string>(), inFlight: new Set<string>(), canConvert: true, targetMint: 'SOL' }
const scan = (accounts: ReturnType<typeof acct>[]): WalletScan => ({ wallet: 'Owner1', scannedAt: 0, solLamports: 0, accounts, compressed: [], dasAvailable: true })

describe('sweepCandidates', () => {
  const empty = acct()
  const convertible = acct({ amountRaw: 5n, uiAmount: 5, valueUsd: 0.5 })
  const tiny = acct({ amountRaw: 1n, uiAmount: 1, valueUsd: 0.01 })
  const valuable = acct({ amountRaw: 9n, uiAmount: 9, valueUsd: 50 })
  const spam = acct({ amountRaw: 1n, uiAmount: 1, meta: { name: 'Claim reward at scam.xyz', symbol: 'CLAIM', logo: null, verified: false } })
  const unknown = acct({ amountRaw: 1n, uiAmount: 1 })
  const approved = acct({ amountRaw: 9n, uiAmount: 9, valueUsd: 50, delegate: 'Bad1', delegatedAmount: 9n })
  const nft = acct({ amountRaw: 1n, decimals: 0, assetClass: 'nft' })

  it('converts worthwhile dust, burns only junk, closes empties and revokes approvals', () => {
    const c = sweepCandidates([scan([empty, convertible, tiny, valuable, spam, unknown, approved, nft])], ALL, opts)
    const action = (k: string) => c.items.find((i) => i.key === k)?.action
    expect(action(empty.address)).toBe('close')
    expect(action(convertible.address)).toBe('convert')
    expect(action(tiny.address)).toBe('burn')
    expect(action(valuable.address)).toBeUndefined()
    expect([...c.auto].sort()).toEqual([empty.address, convertible.address, tiny.address, spam.address, revokeKey(approved.address)].sort())
    expect(c.auto.has(unknown.address)).toBe(false) // unpriced, but not scam-looking
    expect(c.auto.has(nft.address)).toBe(false) // NFTs are off
  })

  it('never converts or burns protected tokens, and burns instead of converting where Jupiter is unavailable', () => {
    const c = sweepCandidates([scan([convertible, tiny])], ALL, { ...opts, protectedMints: new Set([tiny.mint]), canConvert: false })
    expect(c.items.find((i) => i.key === tiny.address)).toBeUndefined()
    const conv = c.items.find((i) => i.key === convertible.address)
    expect(conv?.action).toBe('burn')
    expect(c.auto.has(convertible.address)).toBe(false) // has value: never burned by default
  })

  it('follows the unpriced-token rule', () => {
    const scam = acct({ amountRaw: 1n, uiAmount: 1, meta: { name: 'Visit claim.xyz', symbol: 'GIFT', logo: null, verified: false } })
    const plain = acct({ amountRaw: 1n, uiAmount: 1 })
    const pick = (unpriced: 'none' | 'scam' | 'all') => [...sweepCandidates([scan([scam, plain])], ALL, { ...opts, unpriced }).auto].sort()
    expect(pick('none')).toEqual([])
    expect(pick('scam')).toEqual([scam.address])
    expect(pick('all')).toEqual([scam.address, plain.address].sort())
  })

  it('summarizes what is selected', () => {
    const c = sweepCandidates([scan([empty, convertible, tiny])], ALL, opts)
    const s = summarize(c.items, c.auto)
    expect(s).toMatchObject({ close: 1, convert: 1, burn: 1, wallets: 1, convertUsd: 0.5, burnValueUsd: 0.01 })
    expect(s.rentLamports).toBe(3 * 2_039_280)
  })
})

describe('sweepOps', () => {
  it('drops a revoke when the same account is burned or closed', () => {
    const a = acct({ amountRaw: 1n, valueUsd: 0.01, delegate: 'D', delegatedAmount: 1n })
    const b = acct({ amountRaw: 4n, valueUsd: 40, delegate: 'D', delegatedAmount: 4n })
    const accounts = new Map([a, b].map((x) => [x.address, x]))
    const ops = sweepOps([a.address, revokeKey(a.address), revokeKey(b.address)], accounts, [], new Set())
    expect(ops.map((o) => [o.key, o.kind])).toEqual([
      [a.address, 'burn-close'],
      [b.address, 'revoke'],
    ])
  })

  it('never burns a protected token', () => {
    const a = acct({ amountRaw: 1n })
    expect(sweepOps([a.address], new Map([[a.address, a]]), [], new Set([a.mint]))).toEqual([])
  })
})

describe('describeOps', () => {
  it('names every kind in a mixed transaction', () => {
    expect(describeOps(['close', 'close', 'burn-close', 'revoke'])).toBe('2 accounts closed, 1 token burned, 1 approval revoked')
  })
})
