import { afterEach, describe, expect, it } from 'vitest'
import { acct } from './fixtures.test-helpers'
import { eligibility } from './classify'
import { sweepCandidates } from './sweep'
import { formatAmount, formatPrice, formatSol, setDisplay } from './format'
import { claimText } from './share'
import type { WalletScan } from './types'

const scan = (accounts: ReturnType<typeof acct>[]): WalletScan => ({ wallet: 'W', scannedAt: 1, solLamports: 0, accounts, compressed: [], dasAvailable: true })
const parts = { convert: true, empty: true, burn: true, revoke: true, nfts: true }
const opts = { dust: { dustThresholdUsd: 1, minConvertUsd: 0.05 }, protectedMints: new Set<string>(), inFlight: new Set<string>(), canConvert: false, targetMint: 'So11111111111111111111111111111111111111112' }

afterEach(() => setDisplay('USD', null, false))

describe('bug fixes', () => {
  it('lets a programmable NFT be burned although its account is frozen', () => {
    const pnft = acct({ assetClass: 'pnft', frozen: true, amountRaw: 1n, decimals: 0 })
    expect(eligibility(pnft).status).toBe('needs-removal')
    expect(eligibility(acct({ frozen: true, amountRaw: 5n })).status).toBe('blocked')
  })

  it("doesn't auto-pick a wSOL account that still holds SOL, and counts only its rent", () => {
    const wsol = acct({ assetClass: 'native', mint: opts.targetMint, amountRaw: 3_000_000_000n, lamports: 3_002_039_280 })
    const { items, auto } = sweepCandidates([scan([wsol])], parts, opts)
    expect(items[0].rentLamports).toBe(2_039_280)
    expect(auto.has(items[0].key)).toBe(false)
  })

  it('hides SOL and token amounts with "Hide balances", but never in a shared post', () => {
    setDisplay('USD', null, true)
    expect(formatSol(1_000_000_000)).toBe('••••')
    expect(formatAmount(12)).toBe('••••')
    expect(claimText({ kind: 'rent', lamports: 1_000_000_000, usd: null, handle: '', url: '', cluster: 'mainnet-beta' })).toContain('1.00 SOL')
  })

  it('shows memecoin prices instead of "<$0.01"', () => {
    expect(formatPrice(0.0000021341)).toBe('$0.00000213')
    expect(formatPrice(1.5)).toBe('$1.50')
    expect(formatPrice(null)).toBe('—')
  })
})
