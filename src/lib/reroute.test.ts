import { describe, expect, it, vi } from 'vitest'
import { Keypair } from '@solana/web3.js'
import type { Quote } from './jupiter'

vi.mock('./jupiter', async (orig) => ({ ...(await orig<typeof import('./jupiter')>()), getQuote: vi.fn(), buildSwap: vi.fn() }))
vi.mock('./solana/pipeline', () => ({ checkExternalTx: vi.fn(), sendSigned: vi.fn(), verifySigned: vi.fn() }))

const { getQuote, buildSwap } = await import('./jupiter')
const { checkExternalTx } = await import('./solana/pipeline')
const { prepareSwaps } = await import('./dust')

const quote = (labels: string[]): Quote => ({
  inputMint: 'BONK',
  outputMint: 'SOL',
  inAmount: '100',
  outAmount: '5',
  otherAmountThreshold: '4',
  slippageBps: 100,
  priceImpactPct: '0',
  routePlan: labels.map((label) => ({ swapInfo: { label } })),
})
const wallet = Keypair.generate().publicKey.toBase58()
const item = (q: Quote) => ({ key: 'acct', account: {} as never, quote: q, error: null, outAmount: 5n, minOut: 4n, priceImpactPct: 0, route: '' })

describe('swap rerouting', () => {
  it('tries another route that avoids the DEXes that failed', async () => {
    vi.mocked(buildSwap).mockResolvedValue({ tx: {} as never, lastValidBlockHeight: 1, priorityLamports: 0 })
    vi.mocked(checkExternalTx)
      .mockResolvedValueOnce({ ok: false, error: 'The program rejected the transaction (error 0x1558).', solChange: null } as never)
      .mockResolvedValueOnce({ ok: true, error: null, solChange: 5 } as never)
    vi.mocked(getQuote).mockResolvedValueOnce(quote(['Raydium']))
    const [s] = await prepareSwaps(wallet, [item(quote(['Bonkswap', 'Scorch', 'Meteora']))], 0)
    expect(s.error).toBeNull()
    expect(s.route).toBe('Raydium')
    expect(vi.mocked(getQuote).mock.calls[0][0]).toMatchObject({ excludeDexes: ['Bonkswap', 'Scorch', 'Meteora'], safeRoute: true })
  })

  it('keeps the first error when no other route works', async () => {
    vi.mocked(getQuote).mockReset().mockRejectedValue(new Error('no route'))
    vi.mocked(checkExternalTx).mockReset().mockResolvedValue({ ok: false, error: 'first failure', solChange: null } as never)
    const [s] = await prepareSwaps(wallet, [item(quote(['Bonkswap']))], 0)
    expect(s.error).toBe('first failure')
  })
})
