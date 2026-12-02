import { beforeEach, describe, expect, it, vi } from 'vitest'

type Status = { err: unknown; confirmationStatus: string } | null

const fake = {
  statuses: [] as Status[],
  history: null as Status,
  heights: [] as number[],
  failStatusCalls: 0,
  sends: 0,
}

const conn = {
  getSignatureStatuses: vi.fn(async (_sigs: string[], opts?: { searchTransactionHistory?: boolean }) => {
    if (opts?.searchTransactionHistory) return { value: [fake.history] }
    if (fake.failStatusCalls > 0) {
      fake.failStatusCalls--
      throw new Error('fetch failed')
    }
    return { value: [fake.statuses.length > 1 ? fake.statuses.shift()! : fake.statuses[0] ?? null] }
  }),
  getBlockHeight: vi.fn(async () => (fake.heights.length > 1 ? fake.heights.shift()! : fake.heights[0] ?? 0)),
  sendRawTransaction: vi.fn(async () => {
    fake.sends++
    return 'sig'
  }),
}

vi.mock('./rpc', async (orig) => ({
  ...(await orig<typeof import('./rpc')>()),
  getConnection: () => conn,
  sleep: () => Promise.resolve(),
}))

const { confirmWithRebroadcast } = await import('./pipeline')
const raw = new Uint8Array([1, 2, 3])

beforeEach(() => {
  fake.statuses = []
  fake.history = null
  fake.heights = [100]
  fake.failStatusCalls = 0
  fake.sends = 0
  vi.clearAllMocks()
})

describe('confirmWithRebroadcast (HTTP polling, no WebSocket)', () => {
  it('confirms once the status reaches confirmed', async () => {
    fake.statuses = [null, { err: null, confirmationStatus: 'processed' }, { err: null, confirmationStatus: 'confirmed' }]
    expect(await confirmWithRebroadcast(raw, 'sig', 200)).toEqual({ confirmed: true })
  })

  it('reports an on-chain failure, never success', async () => {
    fake.statuses = [{ err: { InstructionError: [0, 'Custom'] }, confirmationStatus: 'confirmed' }]
    const r = await confirmWithRebroadcast(raw, 'sig', 200)
    expect(r.confirmed).toBe(false)
    expect(!r.confirmed && r.error).toMatch(/Failed on-chain/)
  })

  it('reports expiry when the block height passes and history has nothing', async () => {
    fake.statuses = [null]
    fake.heights = [201]
    const r = await confirmWithRebroadcast(raw, 'sig', 200)
    expect(!r.confirmed && r.error).toMatch(/Expired/)
  })

  it('still confirms a transaction that landed just before expiry', async () => {
    fake.statuses = [null]
    fake.heights = [201]
    fake.history = { err: null, confirmationStatus: 'finalized' }
    expect(await confirmWithRebroadcast(raw, 'sig', 200)).toEqual({ confirmed: true })
  })

  it('rides out transient RPC errors instead of failing the transaction', async () => {
    fake.failStatusCalls = 3
    fake.statuses = [{ err: null, confirmationStatus: 'confirmed' }]
    expect(await confirmWithRebroadcast(raw, 'sig', 200)).toEqual({ confirmed: true })
  })

  it('gives up with a check-Solscan message after repeated RPC errors', async () => {
    fake.failStatusCalls = 100
    const r = await confirmWithRebroadcast(raw, 'sig', 200)
    expect(!r.confirmed && r.error).toMatch(/Check the signature on Solscan/)
  })

  it('rebroadcasts while waiting', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    let polls = 0
    conn.getSignatureStatuses.mockImplementation(async () => {
      polls++
      vi.setSystemTime(Date.now() + 1500)
      return { value: [polls > 4 ? { err: null, confirmationStatus: 'confirmed' } : null] }
    })
    expect(await confirmWithRebroadcast(raw, 'sig', 200)).toEqual({ confirmed: true })
    expect(fake.sends).toBeGreaterThanOrEqual(2)
    vi.useRealTimers()
  })
})
