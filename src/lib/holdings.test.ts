import { describe, expect, it } from 'vitest'
import { acct } from './fixtures.test-helpers'
import { aggregateHoldings, SOL_ID } from './holdings'
import type { WalletScan } from './types'

const scan = (wallet: string, sol: number, accounts: ReturnType<typeof acct>[]): WalletScan => ({ wallet, scannedAt: 0, solLamports: sol, accounts, compressed: [], dasAvailable: true })

describe('aggregateHoldings', () => {
  it('merges one token across wallets, puts SOL first and computes shares', () => {
    const a = acct({ owner: 'W1', mint: 'BONK', amountRaw: 10n, uiAmount: 10, priceUsd: 1, valueUsd: 10 })
    const b = acct({ owner: 'W2', mint: 'BONK', amountRaw: 30n, uiAmount: 30, priceUsd: 1, valueUsd: 30 })
    const empty = acct({ owner: 'W2', mint: 'GONE' })
    const nft = acct({ owner: 'W1', amountRaw: 1n, uiAmount: 1, assetClass: 'nft' })
    const h = aggregateHoldings([scan('W1', 1e9, [a, nft]), scan('W2', 0, [b, empty])], 60)
    expect(h.map((x) => x.mint)).toEqual([SOL_ID, 'BONK'])
    expect(h[0]).toMatchObject({ amount: 1, valueUsd: 60 })
    expect(h[1]).toMatchObject({ amount: 40, valueUsd: 40 })
    expect(h[1].wallets.map((w) => w.wallet)).toEqual(['W2', 'W1'])
    expect(h[0].share).toBeCloseTo(0.6)
    expect(h[1].share).toBeCloseTo(0.4)
  })

  it('keeps unpriced tokens without inventing a value', () => {
    const x = acct({ amountRaw: 5n, uiAmount: 5 })
    const h = aggregateHoldings([scan('W1', 0, [x])], null)
    expect(h).toHaveLength(1)
    expect(h[0].valueUsd).toBeNull()
    expect(h[0].share).toBe(0)
  })
})
