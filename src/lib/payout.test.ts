import { describe, expect, it } from 'vitest'
import { Keypair } from '@solana/web3.js'
import { acct } from './fixtures.test-helpers'
import { buildGroups, closeInstructions } from './solana/builders'
import { payoutAmount, recoveredLamports } from './execution'
import type { PlannedOp } from './types'

const key = () => Keypair.generate().publicKey.toBase58()
const WSOL = 'So11111111111111111111111111111111111111112'
// SPL CloseAccount keys: [account, destination, owner]
const destOf = (ixs: ReturnType<typeof closeInstructions>) => ixs[ixs.length - 1].keys[1].pubkey.toBase58()

describe('sweep proceeds to one payout wallet', () => {
  const owner = key()
  const payout = key()

  it('sends a closed account’s rent to the payout wallet', () => {
    const a = acct({ address: key(), owner, mint: key() })
    expect(destOf(closeInstructions(a))).toBe(owner)
    expect(destOf(closeInstructions(a, payout))).toBe(payout)
  })

  it('always closes a wSOL account that still holds SOL back to its owner', () => {
    const wsol = acct({ address: key(), owner, mint: WSOL, assetClass: 'native', amountRaw: 5_000_000n })
    expect(destOf(closeInstructions(wsol, payout))).toBe(owner)
  })

  it('records only redirected rent as forwarded', async () => {
    const empty = acct({ address: key(), owner, mint: key() })
    const wsol = acct({ address: key(), owner, mint: WSOL, assetClass: 'native', amountRaw: 5_000_000n })
    const op = (a: typeof empty): PlannedOp => ({ key: a.address, wallet: owner, kind: 'close', label: 'x', rentLamports: 2_039_280 }) as PlannedOp
    const accounts = new Map([empty, wsol].map((a) => [a.address, a]))
    const r = await buildGroups([op(empty), op(wsol)], accounts, { payoutTo: payout })
    expect(r.forwarded).toEqual({ [empty.address]: 2_039_280 })
    // The payout wallet sweeping itself forwards nothing.
    const self = await buildGroups([op(empty)], accounts, { payoutTo: owner })
    expect(self.forwarded).toEqual({})
  })

  it('counts forwarded rent as recovered, not as a loss', () => {
    // Rent went to the payout wallet: the payer only paid the fee.
    expect(recoveredLamports(2_039_280, 2_039_280, { netLamports: -5_000, feeLamports: 5_000 })).toBe(2_039_280)
    // No redirect: the payer's balance shows the rent.
    expect(recoveredLamports(2_039_280, 0, { netLamports: 2_034_280, feeLamports: 5_000 })).toBe(2_039_280)
    // A transfer-only transaction recovers no rent.
    expect(recoveredLamports(0, 1_000_000, { netLamports: -1_005_000, feeLamports: 5_000 })).toBe(0)
    expect(recoveredLamports(2_039_280, 0, null)).toBe(2_039_280)
  })

  it('never sends more than step 1 converted, and keeps a reserve for rent and fees', () => {
    expect(payoutAmount(10_000_000, 1_000_000_000, 3, 200_000)).toBe(10_000_000)
    const tight = payoutAmount(10_000_000, 5_000_000, 3, 200_000)
    expect(tight).toBeLessThan(5_000_000 - 890_880)
    expect(payoutAmount(10_000_000, 500_000, 3, 200_000)).toBe(0)
  })
})
