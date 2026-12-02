import type { WalletRecord } from '../types'
import { env } from '../../config/env'
import { proxyHealth } from '../proxyHealth'
import { getConnection, describeError } from '../solana/rpc'
import { formatSol } from '../format'
import { useSession } from '../../store/session'
import { usePrivacy } from '../../store/privacy'
import { useActivity } from '../../store/activity'

/** SOL kept in the wallet after a deposit, for withdrawal and later fees. */
export const FEE_RESERVE_LAMPORTS = 3_000_000
/** Below this, deposit + withdrawal fees eat a meaningful share of the amount. */
export const MIN_SHIELD_LAMPORTS = 1_000_000

export type Gate = { ok: true } | { ok: false; reason: string; fix?: 'enable' | 'server' | 'test' | 'keystore' | 'unlock' | 'backup' }

export interface GateInput {
  enabled: boolean
  serverReady: boolean
  verified: boolean
  kind: WalletRecord['kind']
  unlocked: boolean
  backedUp: boolean
}

/** Every condition that must hold before claimed SOL is routed into Privacy Rings. Order = what to fix first. */
export function shieldGate(i: GateInput): Gate {
  if (!i.enabled) return { ok: false, reason: 'Private routing is turned off.', fix: 'enable' }
  if (!i.serverReady) {
    // The test fork's SOL is fake and never reaches Helius, so Privacy Rings is off there by design.
    if (env.fork) return { ok: false, reason: 'Privacy Rings is off on the test fork: its SOL only exists on this computer.', fix: 'server' }
    return { ok: false, reason: 'Privacy Rings is not set up on this server yet (it needs a Helius key).', fix: 'server' }
  }
  if (i.kind !== 'keystore') return { ok: false, reason: 'Only keystore wallets can shield for now: the shielded keys are derived from the wallet seed.', fix: 'keystore' }
  if (!i.verified) return { ok: false, reason: 'Run the one-time Privacy Rings test to turn it on.', fix: 'test' }
  if (!i.backedUp) return { ok: false, reason: 'Confirm you have a backup of this keystore first.', fix: 'backup' }
  if (!i.unlocked) return { ok: false, reason: 'Unlock the keystore to shield.', fix: 'unlock' }
  return { ok: true }
}

/** How much of `proceeds` to deposit given the wallet's balance, or why none. */
export function shieldAmount(proceeds: number, balance: number): { lamports: number } | { skip: string } {
  const amount = Math.min(proceeds, balance - FEE_RESERVE_LAMPORTS)
  if (amount < MIN_SHIELD_LAMPORTS) {
    return { skip: proceeds < MIN_SHIELD_LAMPORTS ? `${formatSol(proceeds)} SOL is too small to be worth the deposit and withdrawal fees.` : 'The wallet needs to keep some SOL for fees.' }
  }
  return { lamports: amount }
}

export async function gateFor(w: WalletRecord): Promise<Gate> {
  const p = usePrivacy.getState()
  const health = await proxyHealth()
  return shieldGate({
    enabled: p.shieldByDefault,
    serverReady: !!health?.spr,
    verified: !!p.verified[env.cluster],
    kind: w.kind,
    unlocked: useSession.getState().unlocked.has(w.address),
    backedUp: !!p.backedUp[w.address],
  })
}

/** `failed` with a signature: the deposit was sent but not confirmed, so it may still have landed. */
export type ShieldResult = { state: 'shielded'; lamports: number; signature: string } | { state: 'skipped'; reason: string } | { state: 'failed'; error: string; signature?: string | null }

/**
 * Deposits confirmed claim proceeds into Privacy Rings. Never throws: a failure
 * here leaves the claim itself untouched ("claimed, not shielded").
 */
export async function shieldProceeds(w: WalletRecord, proceedsLamports: number, what: string): Promise<ShieldResult> {
  const gate = await gateFor(w)
  if (!gate.ok) return { state: 'skipped', reason: gate.reason }
  const kp = useSession.getState().unlocked.get(w.address)
  if (!kp) return { state: 'skipped', reason: 'Unlock the keystore to shield.' }
  try {
    const balance = await getConnection().getBalance(kp.publicKey, 'confirmed')
    const amt = shieldAmount(proceedsLamports, balance)
    if ('skip' in amt) return { state: 'skipped', reason: amt.skip }
    const { openSession } = await import('./rings')
    const session = await openSession(w.address, kp.secretKey)
    const r = await session.deposit(BigInt(amt.lamports))
    useActivity.getState().log({
      type: 'privacy',
      wallet: w.address,
      title: `Shielded ${formatSol(amt.lamports)} SOL`,
      detail: `${what} proceeds deposited into Privacy Rings. The deposit amount is public on-chain.`,
      signature: r.signature,
      recoveredLamports: 0,
      feeLamports: 0,
      ok: true,
    })
    return { state: 'shielded', lamports: amt.lamports, signature: r.signature }
  } catch (e) {
    const error = describeError(e)
    const signature = e instanceof Error && 'signature' in e && typeof e.signature === 'string' ? e.signature : null
    useActivity.getState().log({
      type: 'failed',
      wallet: w.address,
      title: signature ? 'Deposit sent, not confirmed' : 'Claimed, not shielded',
      detail: error,
      signature,
      recoveredLamports: 0,
      feeLamports: 0,
      ok: false,
    })
    return { state: 'failed', error, signature }
  }
}
