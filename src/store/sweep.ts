import { create } from 'zustand'
import { executeSwaps, prepareSwaps, quoteAll, type PreparedSwap, type QuoteResult } from '../lib/dust'
import { sweepOps } from '../lib/sweep'
import { assetName } from '../lib/classify'
import { describeError } from '../lib/solana/rpc'
import { formatAmount, formatSol } from '../lib/format'
import { latestScan, useScans } from './scans'
import { getSettings, WSOL_MINT } from './settings'
import { useWallets } from './wallets'
import { useActivity } from './activity'
import { useExecution } from './execution'
import type { SignerResult } from '../hooks/useSigner'
import type { CompressedAsset, TokenAccountEntry, WalletRecord } from '../lib/types'

/**
 * Full sweep, step 1 of 2: convert worthwhile dust to SOL through Jupiter.
 * Step 2 (burn, close, revoke, shield) runs through the execution store after
 * a rescan, so it is simulated against the state the swaps left behind and
 * also closes the accounts they emptied.
 */
/** One sweep converts at most this many balances; the rest stay for the next run. */
export const MAX_CONVERT = 40

export type SweepStage = 'idle' | 'quoting' | 'review' | 'converting' | 'handoff'

export type SwapRun = { state: 'pending' | 'sending' | 'confirmed' | 'failed'; signature?: string | null; error?: string; net?: number }

interface SweepStore {
  stage: SweepStage
  progress: string
  error: string | null
  wallets: string[]
  /** Non-conversion selection keys, carried to step 2. */
  rest: string[]
  /** Where every wallet's proceeds go, fixed when the sweep starts (null = each wallet keeps its own). */
  payout: string | null
  quotes: QuoteResult[]
  prepared: Record<string, PreparedSwap[]>
  run: Record<string, SwapRun>
  walletMsg: Record<string, string>
  begin: (input: { wallets: string[]; convert: TokenAccountEntry[]; rest: string[]; payout?: string | null }) => Promise<void>
  confirm: (resolve: (w: WalletRecord) => SignerResult) => Promise<void>
  /** Skip conversion and go straight to step 2. */
  skip: () => Promise<void>
  cancel: () => void
}

const IDLE = { stage: 'idle' as SweepStage, progress: '', error: null, wallets: [], rest: [], payout: null, quotes: [], prepared: {}, run: {}, walletMsg: {} }

export const useSweep = create<SweepStore>()((set, get) => ({
  ...IDLE,

  begin: async ({ wallets, convert: picked, rest, payout = null }) => {
    if (get().stage !== 'idle' || useExecution.getState().phase !== 'idle') return
    // Quotes are paced (about 1 s each without a Jupiter key): convert the most valuable first.
    const convert = [...picked].sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0)).slice(0, MAX_CONVERT)
    set({ ...IDLE, stage: 'quoting', wallets, rest, payout, progress: convert.length ? `Finding routes 0/${convert.length}` : 'Preparing…' })
    if (!convert.length) return handoff(get, set, {}, [])
    try {
      const s = getSettings()
      const quotes = await quoteAll(convert, WSOL_MINT, s.slippageBps, (d, t) => set({ progress: `Finding routes ${d}/${t}` }))
      const byWallet = new Map<string, QuoteResult[]>()
      for (const q of quotes.filter((x) => x.quote)) byWallet.set(q.account.owner, [...(byWallet.get(q.account.owner) ?? []), q])
      set({ progress: 'Simulating swaps…', quotes })
      const prepared: Record<string, PreparedSwap[]> = {}
      for (const [w, list] of byWallet) prepared[w] = await prepareSwaps(w, list, s.maxPriorityLamports)
      if (get().stage !== 'quoting') return // cancelled meanwhile
      set({ stage: 'review', prepared, progress: '' })
    } catch (e) {
      if (get().stage === 'quoting') set({ stage: 'review', prepared: {}, error: describeError(e), progress: '' })
    }
  },

  confirm: async (resolve) => {
    if (get().stage !== 'review') return
    const records = useWallets.getState().wallets
    // Every wallet with swaps must be able to sign before anything is sent; otherwise stay here and say why.
    const blocked: Record<string, string> = {}
    for (const [w, swaps] of Object.entries(get().prepared)) {
      const rec = records.find((r) => r.address === w)
      if (!rec || !swaps.some((x) => !x.error)) continue
      const r = resolve(rec)
      if (!r.ok) blocked[w] = r.message
    }
    set({ walletMsg: blocked })
    if (Object.keys(blocked).length) return
    set({ stage: 'converting' })
    const netBy: Record<string, number> = {}
    const converted: string[] = []
    const all = Object.values(get().prepared).flat()
    // Lock so the same balance can't be swapped and burned at once.
    const granted = new Set(useScans.getState().lock(all.map((x) => x.key)))
    for (const [w, swaps] of Object.entries(get().prepared)) {
      const rec = records.find((r) => r.address === w)
      const mine = swaps.filter((x) => granted.has(x.key) && !x.error)
      if (!rec || !mine.length) continue
      const r = resolve(rec)
      if (!r.ok) {
        set({ walletMsg: { ...get().walletMsg, [w]: r.message } })
        continue
      }
      try {
        await executeSwaps(w, mine, r.signer, (e) => {
          set({ run: { ...get().run, [e.key]: { state: e.state, signature: e.signature, error: e.state === 'failed' ? e.error : undefined, net: e.state === 'confirmed' ? e.netLamports : undefined } } })
          if (e.state === 'confirmed') {
            netBy[w] = (netBy[w] ?? 0) + Math.max(0, e.netLamports)
            converted.push(e.key)
          }
          if (e.state === 'confirmed' || e.state === 'failed') logSwap(w, get().quotes.find((q) => q.key === e.key), e)
        })
      } catch (e) {
        set({ walletMsg: { ...get().walletMsg, [w]: describeError(e) } })
      }
    }
    useScans.getState().unlock([...granted])
    await handoff(get, set, netBy, converted)
  },

  skip: async () => {
    if (get().stage !== 'review') return
    await handoff(get, set, {}, [])
  },

  cancel: () => {
    if (get().stage === 'converting' || get().stage === 'handoff') return
    set({ ...IDLE })
  },
}))

type Get = () => SweepStore
type Set = (p: Partial<SweepStore>) => void

/** Rescans, then plans step 2 from fresh accounts: the rest of the selection plus the accounts the swaps emptied. */
async function handoff(get: Get, set: Set, netBy: Record<string, number>, converted: string[]) {
  set({ stage: 'handoff', progress: converted.length ? 'Rescanning after the swaps…' : 'Checking accounts…' })
  const wallets = get().wallets
  if (converted.length) await useScans.getState().scan(wallets)
  const status = useScans.getState().status
  const accounts = new Map<string, TokenAccountEntry>()
  const cnfts: CompressedAsset[] = []
  for (const w of wallets) {
    const s = latestScan(status[w])
    if (!s) continue
    for (const a of s.accounts) accounts.set(a.address, a)
    cnfts.push(...s.compressed)
  }
  // Only swaps that confirmed are closed; a failed swap's token is left alone, never burned instead.
  const emptied = converted.filter((k) => accounts.get(k)?.amountRaw === 0n)
  const ops = sweepOps([...get().rest, ...emptied], accounts, cnfts, new Set(getSettings().protectedMints))
  if (!ops.length && !Object.values(netBy).some((v) => v > 0)) {
    const failed = Object.values(get().run).some((r) => r.state === 'failed') || Object.keys(get().walletMsg).length > 0
    set({ ...IDLE, error: failed ? 'The conversions did not go through, so nothing was swept. Activity has the details.' : 'Nothing left to sweep.' })
    return
  }
  const payout = get().payout
  set({ ...IDLE })
  await useExecution.getState().start('sweep', ops, accounts, { bonus: netBy, payout })
}

function logSwap(wallet: string, q: QuoteResult | undefined, e: { state: 'confirmed' | 'failed'; signature: string | null; feeLamports?: number; netLamports?: number; error?: string }) {
  const name = q ? assetName(q.account) : 'dust'
  useActivity.getState().log({
    type: e.state === 'confirmed' ? 'dust-conversion' : 'failed',
    wallet,
    title: e.state === 'confirmed' ? `Converted ${name} to SOL` : 'Dust conversion failed',
    detail:
      e.state === 'confirmed'
        ? `Full sweep · ${q ? formatAmount(q.account.uiAmount, { unmasked: true }) : ''} ${name}${e.netLamports != null && e.netLamports > 0 ? ` → ${formatSol(e.netLamports, { unmasked: true })} SOL` : ''}`
        : (e.error ?? ''),
    signature: e.signature,
    recoveredLamports: 0,
    feeLamports: e.state === 'confirmed' ? (e.feeLamports ?? 0) : 0,
    ok: e.state === 'confirmed',
  })
}
