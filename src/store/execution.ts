import { create } from 'zustand'
import { PublicKey } from '@solana/web3.js'
import { activityTypeFor, isPayoutKey, planExecution, recoveredLamports, runWallet, txForwarded, txRent, type ExecutionPlan, type Payout, type TxStatus, type WalletPlan } from '../lib/execution'
import { describeError, getConnection } from '../lib/solana/rpc'
import { readEffect } from '../lib/solana/pipeline'
import type { PlannedOp, TokenAccountEntry } from '../lib/types'
import type { SignerResult } from '../hooks/useSigner'
import type { WalletRecord } from '../lib/types'
import { useScans } from './scans'
import { useActivity } from './activity'
import { getSettings } from './settings'
import { formatSol } from '../lib/format'
import { useCelebration } from '../components/celebrationStore'
import { gateFor, shieldProceeds, type Gate, type ShieldResult } from '../lib/privacy/shield'
import { useWallets } from './wallets'
import { describeOps } from '../lib/sweep'

export type ExecSource = 'cleanup' | 'incinerator' | 'rent' | 'security' | 'sweep'
export type Phase = 'idle' | 'planning' | 'preview' | 'running' | 'done'
/** Flows whose proceeds are claimed SOL and go to Privacy Rings when it is active. */
const SHIELDED_SOURCES: ExecSource[] = ['rent', 'cleanup', 'incinerator', 'sweep']
export type ShieldState = ShieldResult | { state: 'running' }

export type WalletRunState =
  | { state: 'pending' }
  | { state: 'needs-signer'; message: string }
  | { state: 'running' }
  | { state: 'done' }
  | { state: 'error'; message: string }

interface ExecutionStore {
  phase: Phase
  source: ExecSource | null
  progress: string
  planError: string | null
  plan: ExecutionPlan | null
  tx: Record<string, TxStatus[]>
  wallet: Record<string, WalletRunState>
  lockedKeys: string[]
  /** Per wallet: whether its proceeds will be shielded, shown before signing. */
  shieldPlan: Record<string, Gate>
  shield: Record<string, ShieldState>
  /** Confirmed SOL already gained per wallet before this plan (a sweep's dust conversion). */
  bonus: Record<string, number>
  /** Why step 2 of a sweep could not run, when its converted SOL is reported on its own. */
  stepError: string | null
  /** Lamports already deposited into Privacy Rings per wallet this run, so a retry only shields what is new. */
  shielded: Record<string, number>
  /** A sweep's payout wallet: every wallet's proceeds go there, and only it is shielded. */
  payout: string | null
  start: (source: ExecSource, ops: PlannedOp[], accounts: Map<string, TokenAccountEntry>, opts?: { bonus?: Record<string, number>; payout?: string | null }) => Promise<void>
  runAll: (wallets: WalletRecord[], resolve: (w: WalletRecord) => SignerResult) => Promise<void>
  runOne: (w: WalletRecord, resolve: (w: WalletRecord) => SignerResult, opts?: { preflight?: boolean }) => Promise<void>
  retryFailed: (w: WalletRecord, resolve: (w: WalletRecord) => SignerResult) => Promise<void>
  reset: () => void
}

function feeConfig() {
  const s = getSettings()
  return { priority: s.priority, customMicroLamports: s.customMicroLamports, maxPriorityLamports: s.maxPriorityLamports }
}

export const useExecution = create<ExecutionStore>()((set, get) => ({
  phase: 'idle',
  source: null,
  progress: '',
  planError: null,
  plan: null,
  tx: {},
  wallet: {},
  lockedKeys: [],
  shieldPlan: {},
  shield: {},
  bonus: {},
  stepError: null,
  shielded: {},
  payout: null,

  start: async (source, ops, accounts, opts) => {
    if (get().phase === 'running' || get().phase === 'planning') return
    const bonus = Object.fromEntries(Object.entries(opts?.bonus ?? {}).filter(([, v]) => v > 0))
    const hasBonus = Object.keys(bonus).length > 0
    // Only a wallet that is still in the app can receive (the setting outlives removed wallets).
    const to = opts?.payout && useWallets.getState().wallets.some((w) => w.address === opts.payout) ? opts.payout : null
    const payout: Payout | undefined = to ? { to, bonus } : undefined
    // Never burn on a missing price: wait until the scan has priced every held token.
    if (useScans.getState().pricing && ops.some((o) => o.kind === 'burn-close' || o.kind === 'nft-burn' || o.kind === 'cnft-burn')) {
      const msg = 'Token prices are still loading. Burning is available once they are in.'
      // SOL already converted in step 1 is still sent on, shielded and reported.
      if (hasBonus) {
        set({ payout: to })
        const plan = payout ? await planExecution([], accounts, feeConfig(), undefined, payout).catch(() => EMPTY_PLAN()) : EMPTY_PLAN()
        return void (await showPlan(get, set, source, bonus, plan, [], msg))
      }
      set({ planError: msg })
      return
    }
    const granted = useScans.getState().lock(ops.map((o) => o.key))
    const usable = ops.filter((o) => granted.includes(o.key))
    set({ phase: 'planning', source, progress: 'Checking accounts on-chain…', planError: null, stepError: null, plan: null, tx: {}, wallet: {}, lockedKeys: granted, shieldPlan: {}, shield: {}, shielded: {}, bonus, payout: to })
    if (!usable.length && !hasBonus) {
      set({ phase: 'idle', planError: 'These accounts are already being processed.' })
      return
    }
    try {
      const plan = await planExecution(usable, accounts, feeConfig(), (progress) => set({ progress }), payout)
      await showPlan(get, set, source, bonus, plan, granted, null)
    } catch (e) {
      useScans.getState().unlock(granted)
      if (hasBonus) return void (await showPlan(get, set, source, bonus, EMPTY_PLAN(), [], describeError(e)))
      set({ phase: 'idle', planError: describeError(e), lockedKeys: [] })
    }
  },

  runAll: async (wallets, resolve) => {
    const plan = get().plan
    if (!plan) return
    set({ phase: 'running' })
    for (const wp of plan.wallets) {
      if (!wp.txs.length) {
        set({ wallet: { ...get().wallet, [wp.wallet]: { state: 'done' } } })
        continue
      }
      const w = wallets.find((x) => x.address === wp.wallet)
      if (w) await get().runOne(w, resolve)
    }
    finishIfSettled(get, set)
  },

  runOne: async (w, resolve, opts = {}) => {
    const wp = get().plan?.wallets.find((p) => p.wallet === w.address)
    if (!wp) return
    const st = get().wallet[w.address]
    if (st?.state === 'running' || st?.state === 'done') return // no duplicate submission
    const r = resolve(w)
    if (!r.ok) {
      set({ wallet: { ...get().wallet, [w.address]: { state: 'needs-signer', message: r.message } } })
      return
    }
    set({ phase: 'running', wallet: { ...get().wallet, [w.address]: { state: 'running' } } })
    // Unlocking to sign can also satisfy the shield check that failed at planning time.
    const gate = get().shieldPlan[w.address]
    if (gate && !gate.ok && gate.fix === 'unlock') set({ shieldPlan: { ...get().shieldPlan, [w.address]: await gateFor(w) } })
    const pending = wp.txs.map((t, i) => ({ t, i })).filter(({ i }) => get().tx[w.address]?.[i]?.state !== 'confirmed')
    const sub: WalletPlan = { ...wp, txs: pending.map((p) => p.t) }
    try {
      await runWallet(sub, r.signer, (index, status) => {
        const real = pending[index].i
        const list = [...(get().tx[w.address] ?? [])]
        list[real] = status
        set({ tx: { ...get().tx, [w.address]: list } })
        if (status.state === 'confirmed') logConfirmed(w, wp, real, status)
        if (status.state === 'failed') logFailed(w, wp, real, status.error, status.signature)
      }, opts)
      const failed = (get().tx[w.address] ?? []).some((s) => s.state === 'failed')
      set({ wallet: { ...get().wallet, [w.address]: failed ? { state: 'error', message: 'Some transactions failed.' } : { state: 'done' } } })
    } catch (e) {
      const message = describeError(e)
      const list = (get().tx[w.address] ?? []).map((s) => (s.state === 'signing' || s.state === 'ready' ? ({ state: 'failed', signature: null, error: message } as TxStatus) : s))
      set({ tx: { ...get().tx, [w.address]: list }, wallet: { ...get().wallet, [w.address]: { state: 'error', message } } })
    } finally {
      releaseSettled(w.address, wp, get, set)
      void useScans.getState().scan([w.address])
      finishIfSettled(get, set)
    }
  },

  retryFailed: async (w, resolve) => {
    const wp = get().plan?.wallets.find((p) => p.wallet === w.address)
    if (!wp) return
    // "Failed" can hide a transaction that landed (it couldn't be confirmed in time): check the chain first.
    const list = [...(get().tx[w.address] ?? [])]
    const sent = list.flatMap((s, i) => (s.state === 'failed' && s.signature ? [{ i, signature: s.signature }] : []))
    if (sent.length) {
      const statuses = await getConnection()
        .getSignatureStatuses(
          sent.map((x) => x.signature),
          { searchTransactionHistory: true },
        )
        .then((r) => r.value)
        .catch(() => [])
      for (const [n, { i, signature }] of sent.entries()) {
        const st = statuses[n]
        if (!st || st.err || (st.confirmationStatus !== 'confirmed' && st.confirmationStatus !== 'finalized')) continue
        const effect = await readEffect(signature, new PublicKey(w.address))
        const landed: Extract<TxStatus, { state: 'confirmed' }> = {
          state: 'confirmed',
          signature,
          feeLamports: effect?.feeLamports ?? wp.txs[i].feeLamports,
          recoveredLamports: recoveredLamports(txRent(wp, i), txForwarded(wp, i), effect),
        }
        list[i] = landed
        logConfirmed(w, wp, i, landed)
      }
    }
    const failedKeys = wp.txs.flatMap((t, i) => (list[i]?.state === 'failed' ? t.keys : []))
    set({
      tx: { ...get().tx, [w.address]: list.map((s) => (s.state === 'failed' ? ({ state: 'ready' } as TxStatus) : s)) },
      wallet: { ...get().wallet, [w.address]: failedKeys.length ? { state: 'pending' } : { state: 'done' } },
    })
    if (!failedKeys.length) return finishIfSettled(get, set)
    useScans.getState().lock(failedKeys)
    // Preflight: the retry is simulated first, so anything already changed on-chain fails without a fee.
    await get().runOne(w, resolve, { preflight: true })
  },

  reset: () => {
    if (get().phase === 'running' && Object.values(get().wallet).some((s) => s.state === 'running')) return
    if (Object.values(get().shield).some((s) => s.state === 'running')) return
    useScans.getState().unlock(get().lockedKeys)
    // Closed before every wallet finished (e.g. one still needs an account switch): SOL that already
    // came back, including a sweep's converted dust, is still shielded as promised.
    const s = get()
    const owed =
      s.phase !== 'done' && s.source && SHIELDED_SOURCES.includes(s.source)
        ? [...proceedsByHolder(s)].filter(([addr, lamports]) => lamports > 0 && s.shieldPlan[addr]?.ok && !s.shield[addr])
        : []
    const title = s.source ? CELEBRATION_TITLE[s.source] : ''
    set({ phase: 'idle', source: null, plan: null, tx: {}, wallet: {}, lockedKeys: [], planError: null, progress: '', shieldPlan: {}, shield: {}, bonus: {}, stepError: null, shielded: {}, payout: null })
    if (!owed.length) return
    const records = useWallets.getState().wallets
    void (async () => {
      for (const [addr, lamports] of owed) {
        const w = records.find((r) => r.address === addr)
        if (w) await shieldProceeds(w, lamports, title)
      }
    })()
  },
}))

type Get = () => ExecutionStore
type Set = (p: Partial<ExecutionStore>) => void

const EMPTY_PLAN = (): ExecutionPlan => ({ wallets: [], feeLamports: 0, rentLamports: 0, opCount: 0 })

/** Shows a planned run for review. With nothing to sign but converted SOL, it goes straight to results (and shielding). */
async function showPlan(get: Get, set: Set, source: ExecSource, bonus: Record<string, number>, plan: ExecutionPlan, granted: string[], stepError: string | null) {
  // Wallets whose only gain was the conversion still need shielding and a result row.
  for (const wallet of Object.keys(bonus)) {
    if (!plan.wallets.some((w) => w.wallet === wallet)) plan.wallets.push({ wallet, ops: [], txs: [], skipped: [], feeLamports: 0, rentLamports: 0, solBalance: 0, forwarded: {} })
  }
  // With a payout wallet everything lands there, so that is the one wallet shielded.
  const payout = get().payout
  const holders = payout ? [payout] : plan.wallets.map((w) => w.wallet)
  const shieldPlan = SHIELDED_SOURCES.includes(source) ? await planShield(holders) : {}
  const unplanned = granted.filter((k) => !plan.wallets.some((w) => w.ops.some((o) => o.key === k)))
  useScans.getState().unlock(unplanned)
  set({
    phase: 'preview',
    source,
    bonus,
    stepError,
    plan,
    shieldPlan,
    lockedKeys: granted.filter((k) => !unplanned.includes(k)),
    tx: Object.fromEntries(plan.wallets.map((w) => [w.wallet, w.txs.map(() => ({ state: 'ready' }) as TxStatus)])),
    wallet: Object.fromEntries(plan.wallets.map((w) => [w.wallet, { state: 'pending' } as WalletRunState])),
  })
  // Nothing to sign (only step 1's SOL, kept where it is): straight to results.
  if (plan.wallets.every((w) => !w.txs.length) && Object.keys(bonus).length) {
    set({ phase: 'running', wallet: Object.fromEntries(plan.wallets.map((w) => [w.wallet, { state: 'done' } as WalletRunState])) })
    finishIfSettled(get, set)
  }
}

function releaseSettled(wallet: string, wp: WalletPlan, get: Get, _set: Set) {
  const list = get().tx[wallet] ?? []
  const settledKeys = wp.txs.flatMap((t, i) => (list[i]?.state === 'confirmed' || list[i]?.state === 'failed' ? t.keys : []))
  useScans.getState().unlock(settledKeys)
}

const CELEBRATION_TITLE: Record<ExecSource, string> = {
  rent: 'Rent claimed',
  cleanup: 'Wallets swept',
  incinerator: 'Burned & reclaimed',
  security: 'Approvals revoked',
  sweep: 'Full sweep',
}

async function planShield(wallets: string[]): Promise<Record<string, Gate>> {
  const records = useWallets.getState().wallets
  const out: Record<string, Gate> = {}
  for (const addr of wallets) {
    const w = records.find((r) => r.address === addr)
    if (w) out[addr] = await gateFor(w)
  }
  return out
}

/** Confirmed SOL gained per wallet: this plan's transactions plus any earlier conversion. */
export function confirmedByWallet(state: Pick<ExecutionStore, 'tx' | 'bonus'>): Map<string, number> {
  const m = new Map<string, number>(Object.entries(state.bonus))
  for (const [w, list] of Object.entries(state.tx)) for (const t of list) if (t.state === 'confirmed') m.set(w, (m.get(w) ?? 0) + t.recoveredLamports)
  return m
}

/**
 * Confirmed proceeds by the wallet now holding them. With a payout wallet, that
 * wallet's own proceeds plus everything other wallets' confirmed transactions
 * forwarded to it; SOL that stayed behind (NFT rent, a fee reserve) isn't counted.
 */
export function proceedsByHolder(state: Pick<ExecutionStore, 'tx' | 'bonus' | 'plan' | 'payout'>): Map<string, number> {
  const own = confirmedByWallet(state)
  const to = state.payout
  if (!to || !state.plan) return own
  let sent = 0
  for (const wp of state.plan.wallets) {
    if (wp.wallet === to) continue
    ;(state.tx[wp.wallet] ?? []).forEach((s, i) => {
      if (s.state === 'confirmed') sent += txForwarded(wp, i)
    })
  }
  return new Map([[to, (own.get(to) ?? 0) + sent]])
}

/** Deposits each wallet's confirmed proceeds, one wallet at a time. A failure never undoes the claim. */
async function shieldAll(get: Get, set: Set) {
  const state = get()
  if (!state.source || !SHIELDED_SOURCES.includes(state.source)) return
  const records = useWallets.getState().wallets
  const proceeds = proceedsByHolder(state)
  for (const addr of Object.keys(state.shieldPlan)) {
    const prior = get().shield[addr]
    const already = get().shielded[addr] ?? 0
    // After a retry only the new proceeds are deposited, never the same SOL twice.
    const remaining = (proceeds.get(addr) ?? 0) - already
    if (get().shieldPlan[addr]?.ok && remaining <= 0 && !prior) {
      set({ shield: { ...get().shield, [addr]: { state: 'skipped', reason: 'No SOL came back from this wallet.' } } })
      continue
    }
    const w = records.find((r) => r.address === addr)
    // A deposit that was sent but not confirmed may have landed: never send it again automatically.
    const unsure = prior?.state === 'failed' && !!prior.signature
    if (!w || remaining <= 0 || !get().shieldPlan[addr]?.ok || prior?.state === 'running' || unsure) continue
    set({ shield: { ...get().shield, [addr]: { state: 'running' } } })
    const r = await shieldProceeds(w, remaining, CELEBRATION_TITLE[state.source])
    if (r.state === 'shielded') {
      const total = already + r.lamports
      set({ shielded: { ...get().shielded, [addr]: total }, shield: { ...get().shield, [addr]: { ...r, lamports: total } } })
    } else set({ shield: { ...get().shield, [addr]: already > 0 && prior ? prior : r } })
    void useScans.getState().scan([addr])
  }
}

/** Plays only when every transaction confirmed and SOL actually came back. */
function celebrate(state: ExecutionStore) {
  const all = Object.values(state.tx).flat()
  if (!state.source || all.some((t) => t.state === 'failed')) return
  const lamports = [...confirmedByWallet(state).values()].reduce((n, v) => n + v, 0)
  if (lamports <= 0) return
  const shielding = Object.values(state.shieldPlan).some((g) => g.ok)
  const ops = state.plan?.wallets.flatMap((w) => w.ops) ?? []
  useCelebration.getState().fire({
    lamports,
    solPriceUsd: useScans.getState().solPriceUsd,
    title: CELEBRATION_TITLE[state.source],
    detail: shielding ? 'Now moving it into Privacy Rings.' : undefined,
    variant: state.source === 'sweep' ? 'pot' : 'embers',
    items: state.source === 'sweep' ? ops.length + Object.keys(state.bonus).length : ops.length,
    verb: state.source,
  })
}

function finishIfSettled(get: Get, set: Set) {
  const states = Object.values(get().wallet)
  if (states.length && states.every((s) => s.state === 'done' || s.state === 'error' || s.state === 'needs-signer') && !states.some((s) => s.state === 'needs-signer')) {
    if (get().phase === 'done') return
    set({ phase: 'done' })
    // Celebrate the confirmed claim right away; shielding progress shows in the results dialog.
    celebrate(get())
    void shieldAll(get, set)
  } else if (!states.some((s) => s.state === 'running')) {
    set({ phase: get().phase === 'running' ? 'preview' : get().phase })
  }
}

function logConfirmed(w: WalletRecord, wp: WalletPlan, index: number, s: Extract<TxStatus, { state: 'confirmed' }>) {
  const keys = new Set(wp.txs[index].keys)
  const ops = wp.ops.filter((o) => keys.has(o.key))
  const forwarded = txForwarded(wp, index)
  const to = useExecution.getState().payout
  const toName = to ? (useWallets.getState().wallets.find((r) => r.address === to)?.name ?? to.slice(0, 4)) : ''
  const sent = forwarded > 0 ? ` · sent ${formatSol(forwarded)} SOL to ${toName}` : ''
  if (!ops.length) {
    // Only the converted-SOL transfer was in this transaction.
    useActivity.getState().log({
      type: 'cleanup',
      wallet: w.address,
      title: `Sent sweep proceeds to ${toName}`,
      detail: `Full sweep${sent}`,
      signature: s.signature,
      recoveredLamports: 0,
      feeLamports: s.feeLamports,
      ok: true,
    })
    return
  }
  const kinds = ops.map((o) => o.kind)
  const kindType = activityTypeFor(kinds)
  const mixed = new Set(kinds.map((k) => (k === 'cnft-burn' ? 'nft-burn' : k))).size > 1
  const type = kindType === 'revoke' || mixed ? 'cleanup' : kindType
  const labels = ops.map((o) => o.label)
  const shown = labels.slice(0, 4).join(', ') + (labels.length > 4 ? ` +${labels.length - 4}` : '')
  useActivity.getState().log({
    type,
    wallet: w.address,
    title: describeOps(kinds),
    detail: `${shown}${s.recoveredLamports > 0 ? ` · recovered ${formatSol(s.recoveredLamports)} SOL` : ''}${sent}`,
    signature: s.signature,
    recoveredLamports: s.recoveredLamports,
    feeLamports: s.feeLamports,
    ok: true,
  })
}

function logFailed(w: WalletRecord, wp: WalletPlan, index: number, error: string, signature: string | null) {
  const keys = new Set(wp.txs[index].keys)
  const ops = wp.ops.filter((o) => keys.has(o.key))
  const transfer = [...keys].some(isPayoutKey)
  useActivity.getState().log({
    type: 'failed',
    wallet: w.address,
    title: ops.length ? `Failed: ${ops.length} operation${ops.length === 1 ? '' : 's'}` : transfer ? 'Failed: transfer to your payout wallet' : 'Failed transaction',
    detail: error,
    signature,
    recoveredLamports: 0,
    feeLamports: 0,
    ok: false,
  })
}
