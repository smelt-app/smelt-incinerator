import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { VersionedTransaction } from '@solana/web3.js'
import { acct } from '../lib/fixtures.test-helpers'
import type { WalletRecord, WalletScan } from '../lib/types'

vi.mock('../lib/dust', () => ({ quoteAll: vi.fn(), prepareSwaps: vi.fn(), executeSwaps: vi.fn() }))
vi.mock('../lib/execution', async (orig) => ({ ...(await orig<typeof import('../lib/execution')>()), planExecution: vi.fn() }))
vi.mock('../lib/privacy/shield', () => ({
  gateFor: vi.fn(async () => ({ ok: true })),
  shieldProceeds: vi.fn(async (_w: unknown, lamports: number) => ({ state: 'shielded', lamports, signature: 'dep' })),
}))

const { executeSwaps } = await import('../lib/dust')
const { planExecution } = await import('../lib/execution')
const { shieldProceeds } = await import('../lib/privacy/shield')
const { useSweep } = await import('./sweep')
const { useExecution } = await import('./execution')
const { useScans } = await import('./scans')
const { useWallets } = await import('./wallets')

const W = 'Wallet1111111111111111111111111111111111111'
const wallet: WalletRecord = { address: W, name: 'Test', kind: 'keystore', group: null, addedAt: 0 }
const signer = { ok: true as const, signer: { address: W, signAll: async (t: VersionedTransaction[]) => t } }
const swap = { key: 'dust1', tx: {} as VersionedTransaction, lastValidBlockHeight: 1, solChange: 0, error: null }
const scanWith = (accounts: ReturnType<typeof acct>[]): WalletScan => ({ wallet: W, scannedAt: 1, solLamports: 1e9, accounts, compressed: [], dasAvailable: true })
const tick = () => new Promise((r) => setTimeout(r, 0))

function reviewing(rest: string[] = []) {
  useSweep.setState({ stage: 'review', wallets: [W], rest, prepared: { [W]: [swap] }, quotes: [], run: {}, walletMsg: {}, error: null })
}

beforeEach(() => {
  vi.clearAllMocks()
  useWallets.setState({ wallets: [wallet], activeGroup: null })
  useExecution.getState().reset()
  useScans.setState({ pricing: false, inFlight: new Set(), scan: vi.fn(async () => undefined), status: {} })
  vi.mocked(executeSwaps).mockImplementation(async (_w, swaps, _s, onEvent) => {
    for (const x of swaps) onEvent({ key: x.key, state: 'confirmed', signature: 'swap', feeLamports: 5000, netLamports: 5_000_000 })
  })
})

describe('full sweep', () => {
  it('stays in review, with the reason, when a wallet cannot sign', async () => {
    reviewing()
    await useSweep.getState().confirm(() => ({ ok: false, reason: 'locked', message: 'Unlock this keystore.' }))
    expect(useSweep.getState().stage).toBe('review')
    expect(useSweep.getState().walletMsg[W]).toBe('Unlock this keystore.')
    expect(executeSwaps).not.toHaveBeenCalled()
  })

  it('reports and shields converted SOL when nothing is left to sign', async () => {
    reviewing()
    // Jupiter closed the swapped account itself, so step 2 has no ops.
    useScans.setState({ status: { [W]: { state: 'done', scan: scanWith([]) } } })
    vi.mocked(planExecution).mockResolvedValue({ wallets: [], feeLamports: 0, rentLamports: 0, opCount: 0 })
    await useSweep.getState().confirm(() => signer)
    await tick()
    expect(useExecution.getState().phase).toBe('done')
    expect(useExecution.getState().bonus[W]).toBe(5_000_000)
    expect(shieldProceeds).toHaveBeenCalledWith(wallet, 5_000_000, 'Full sweep')
  })

  it('keeps the converted SOL when step 2 cannot be planned', async () => {
    const empty = acct({ owner: W })
    reviewing([empty.address])
    useScans.setState({ status: { [W]: { state: 'done', scan: scanWith([empty]) } } })
    vi.mocked(planExecution).mockRejectedValue(new Error('RPC down.'))
    await useSweep.getState().confirm(() => signer)
    await tick()
    const ex = useExecution.getState()
    expect(ex.stepError).toBe('RPC down.')
    expect(ex.phase).toBe('done')
    expect(shieldProceeds).toHaveBeenCalledWith(wallet, 5_000_000, 'Full sweep')
    expect(useScans.getState().inFlight.size).toBe(0) // nothing stays locked
  })
})
