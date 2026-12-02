import { getSettings } from '../../store/settings'
import { opForAccount } from '../../lib/classify'
import type { CompressedAsset, PlannedOp, TokenAccountEntry } from '../../lib/types'

/** Turns a selection of account addresses and cNFT ids into one op per key. */
export function opsFromSelection(selected: Set<string>, accounts: Map<string, TokenAccountEntry>, cnfts: CompressedAsset[] = []): PlannedOp[] {
  const ops: PlannedOp[] = []
  const cnftById = new Map(cnfts.map((c) => [c.id, c]))
  const protectedMints = new Set(getSettings().protectedMints)
  for (const key of selected) {
    const a = accounts.get(key)
    if (a) {
      const op = opForAccount(a)
      // Protected tokens can still have an empty account closed, but are never burned.
      if (op && !(op.kind !== 'close' && protectedMints.has(a.mint))) ops.push(op)
      continue
    }
    const c = cnftById.get(key)
    if (c && !c.burnt) ops.push({ key: c.id, wallet: c.owner, kind: 'cnft-burn', mint: c.id, label: c.name, rentLamports: 0, burnValueUsd: null })
  }
  return ops
}

export function selectionSummary(ops: PlannedOp[]) {
  return {
    count: ops.length,
    wallets: new Set(ops.map((o) => o.wallet)).size,
    rentLamports: ops.reduce((s, o) => s + o.rentLamports, 0),
    burnValueUsd: ops.reduce((s, o) => s + (o.burnValueUsd ?? 0), 0),
    burns: ops.filter((o) => o.kind !== 'close').length,
    closes: ops.filter((o) => o.kind === 'close').length,
    /** Rough pre-simulation fee estimate: ~12 ops per tx, 5000 lamports base + small priority. */
    estFeeLamports: Math.ceil(ops.length / 10) * 10_000,
  }
}
