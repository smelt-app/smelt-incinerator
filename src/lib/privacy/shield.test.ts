import { describe, expect, it } from 'vitest'
import { FEE_RESERVE_LAMPORTS, MIN_SHIELD_LAMPORTS, shieldAmount, shieldGate, type GateInput } from './shield'

const ready: GateInput = { enabled: true, serverReady: true, verified: true, kind: 'keystore', unlocked: true, backedUp: true }

describe('shieldGate', () => {
  it('opens only when every condition holds', () => {
    expect(shieldGate(ready)).toEqual({ ok: true })
  })
  it('names the first missing step', () => {
    expect(shieldGate({ ...ready, enabled: false })).toMatchObject({ ok: false, fix: 'enable' })
    expect(shieldGate({ ...ready, serverReady: false })).toMatchObject({ ok: false, fix: 'server' })
    expect(shieldGate({ ...ready, kind: 'adapter' })).toMatchObject({ ok: false, fix: 'keystore' })
    expect(shieldGate({ ...ready, verified: false })).toMatchObject({ ok: false, fix: 'test' })
    expect(shieldGate({ ...ready, backedUp: false })).toMatchObject({ ok: false, fix: 'backup' })
    expect(shieldGate({ ...ready, unlocked: false })).toMatchObject({ ok: false, fix: 'unlock' })
  })
  it('never shields from watch-only or extension wallets', () => {
    expect(shieldGate({ ...ready, kind: 'watch' }).ok).toBe(false)
  })
})

describe('shieldAmount', () => {
  it('deposits the proceeds when the wallet has room for fees', () => {
    expect(shieldAmount(5_000_000, 50_000_000)).toEqual({ lamports: 5_000_000 })
  })
  it('keeps a fee reserve in the wallet', () => {
    expect(shieldAmount(5_000_000, 6_000_000)).toEqual({ lamports: 6_000_000 - FEE_RESERVE_LAMPORTS })
  })
  it('skips amounts too small to be worth the fees', () => {
    expect(shieldAmount(MIN_SHIELD_LAMPORTS - 1, 1e9)).toHaveProperty('skip')
    expect(shieldAmount(5_000_000, FEE_RESERVE_LAMPORTS + 10)).toHaveProperty('skip')
  })
  it('never deposits more than the proceeds', () => {
    const r = shieldAmount(2_000_000, 10e9)
    expect('lamports' in r && r.lamports).toBe(2_000_000)
  })
})
