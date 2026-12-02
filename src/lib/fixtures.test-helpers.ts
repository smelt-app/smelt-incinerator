import type { TokenAccountEntry } from './types'

let n = 0
/** Builds a token account entry with sensible defaults for tests. */
export function acct(over: Partial<TokenAccountEntry> = {}): TokenAccountEntry {
  n++
  return {
    address: `Acct${n}`,
    owner: 'Owner1',
    mint: `Mint${n}`,
    program: 'spl',
    amountRaw: 0n,
    decimals: 6,
    uiAmount: 0,
    lamports: 2_039_280,
    frozen: false,
    delegate: null,
    delegatedAmount: 0n,
    closeAuthority: null,
    withheldAmount: 0n,
    assetClass: 'fungible',
    meta: { name: 'Token', symbol: 'TKN', logo: null, verified: false },
    priceUsd: null,
    valueUsd: null,
    mintAuthority: null,
    freezeAuthority: null,
    mintExtensions: [],
    ...over,
  }
}
