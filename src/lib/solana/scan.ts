import { PublicKey } from '@solana/web3.js'
import {
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getExtensionTypes,
  getTransferFeeAmount,
  unpackAccount,
  unpackMint,
  type Mint,
} from '@solana/spl-token'
import { chunk, getConnection, hasDas, mapLimit, rpcCall, sleep } from './rpc'
import { fetchPrices, fetchTokens, type JupToken } from '../jupiter'
import type { AssetClass, CompressedAsset, TokenAccountEntry, TokenMeta, TokenProgramKind, WalletScan } from '../types'

const WSOL = 'So11111111111111111111111111111111111111112'
/** A wallet's DAS listing can be slow on busy RPCs; past this the scan goes on without it. */
const DAS_SCAN_MS = 12_000

interface DasAsset {
  id: string
  interface: string
  burnt?: boolean
  content?: { metadata?: { name?: string; symbol?: string }; links?: { image?: string }; files?: { uri?: string; cdn_uri?: string }[] }
  compression?: { compressed: boolean; tree: string }
  grouping?: { group_key: string; group_value: string }[]
  ownership?: { owner: string }
}

/** On-chain state for one wallet, before prices and metadata are attached. */
interface RawWallet {
  wallet: string
  solLamports: number
  accounts: TokenAccountEntry[]
  compressed: CompressedAsset[]
  dasAvailable: boolean
  das: Map<string, DasAsset>
}

async function tokenAccounts(owner: PublicKey, programId: PublicKey) {
  const res = await getConnection().getTokenAccountsByOwner(owner, { programId })
  return res.value.map(({ pubkey, account }) => ({ pubkey, account, programId }))
}

const mintCache = new Map<string, { mint: Mint; extensions: string[] }>()

async function loadMints(mints: { address: string; programId: PublicKey }[]) {
  const missing = mints.filter((m) => !mintCache.has(m.address))
  for (const group of chunk(missing, 100)) {
    const infos = await getConnection().getMultipleAccountsInfo(group.map((m) => new PublicKey(m.address)))
    group.forEach((m, i) => {
      const info = infos[i]
      if (!info) return
      try {
        const mint = unpackMint(new PublicKey(m.address), info, m.programId)
        const extensions = m.programId.equals(TOKEN_2022_PROGRAM_ID)
          ? getExtensionTypes(mint.tlvData).map((t) => ExtensionType[t] ?? `Extension${t}`)
          : []
        mintCache.set(m.address, { mint, extensions })
      } catch {
        // Unreadable mint: account is still shown, without mint details.
      }
    })
  }
}

async function dasAssets(owner: string): Promise<DasAsset[]> {
  const out: DasAsset[] = []
  for (let page = 1; page <= 10; page++) {
    const res = await rpcCall<{ items: DasAsset[]; total: number }>('getAssetsByOwner', {
      ownerAddress: owner,
      page,
      limit: 1000,
      options: { showFungible: true, showZeroBalance: false },
    })
    out.push(...res.items)
    if (res.items.length < 1000) break
  }
  return out
}

function classify(isNative: boolean, mint: Mint | undefined, das: DasAsset | undefined): AssetClass {
  if (isNative) return 'native'
  const iface = das?.interface ?? ''
  if (/Programmable/i.test(iface)) return 'pnft'
  if (/^V1_NFT$|^V2_NFT$|^Custom$|^Identity$|^Executable$/i.test(iface)) return 'nft'
  if (/Fungible/i.test(iface)) return 'fungible'
  if (mint && mint.decimals === 0 && mint.supply === 1n) return 'nft-unverified'
  return 'fungible'
}

async function scanRaw(wallet: string): Promise<RawWallet> {
  const owner = new PublicKey(wallet)
  const conn = getConnection()
  const [solLamports, spl, t22, dasOk] = await Promise.all([
    conn.getBalance(owner),
    tokenAccounts(owner, TOKEN_PROGRAM_ID),
    tokenAccounts(owner, TOKEN_2022_PROGRAM_ID),
    hasDas().catch(() => false),
  ])
  const raw = [...spl, ...t22]
  const parsed = raw.flatMap(({ pubkey, account, programId }) => {
    try {
      return [{ acc: unpackAccount(pubkey, account, programId), lamports: account.lamports, programId }]
    } catch {
      return []
    }
  })
  await loadMints(
    [...new Map(parsed.map((p) => [p.acc.mint.toBase58(), { address: p.acc.mint.toBase58(), programId: p.programId }])).values()],
  )

  const das = new Map<string, DasAsset>()
  const compressed: CompressedAsset[] = []
  let dasUsed = dasOk
  if (dasOk) {
    try {
      const assets = await Promise.race([dasAssets(wallet), sleep(DAS_SCAN_MS).then(() => null)])
      if (!assets) dasUsed = false
      for (const a of assets ?? []) {
        if (a.compression?.compressed) {
          compressed.push({
            id: a.id,
            owner: wallet,
            name: a.content?.metadata?.name || 'Compressed NFT',
            image: a.content?.files?.[0]?.cdn_uri ?? a.content?.links?.image ?? null,
            collection: a.grouping?.find((g) => g.group_key === 'collection')?.group_value ?? null,
            tree: a.compression.tree,
            burnt: !!a.burnt,
          })
        } else das.set(a.id, a)
      }
    } catch {
      // DAS is optional; the scan still has every token account from standard RPC.
    }
  }

  const accounts: TokenAccountEntry[] = parsed.map(({ acc, lamports, programId }) => {
    const mintAddr = acc.mint.toBase58()
    const m = mintCache.get(mintAddr)
    const d = das.get(mintAddr)
    const decimals = m?.mint.decimals ?? 0
    const assetClass = classify(acc.isNative, m?.mint, d)
    const program: TokenProgramKind = programId.equals(TOKEN_2022_PROGRAM_ID) ? 'token2022' : 'spl'
    const dasMeta = metaFromDas(d)
    return {
      address: acc.address.toBase58(),
      owner: wallet,
      mint: mintAddr,
      program,
      amountRaw: acc.amount,
      decimals,
      uiAmount: Number(acc.amount) / 10 ** decimals,
      lamports,
      frozen: acc.isFrozen,
      delegate: acc.delegate?.toBase58() ?? null,
      delegatedAmount: acc.delegatedAmount,
      closeAuthority: acc.closeAuthority?.toBase58() ?? null,
      withheldAmount: program === 'token2022' ? (getTransferFeeAmount(acc)?.withheldAmount ?? 0n) : 0n,
      assetClass,
      meta: assetClass === 'native' ? { name: 'Wrapped SOL', symbol: 'wSOL', logo: null, verified: true } : dasMeta,
      priceUsd: null,
      valueUsd: null,
      mintAuthority: m?.mint.mintAuthority?.toBase58() ?? null,
      freezeAuthority: m?.mint.freezeAuthority?.toBase58() ?? null,
      mintExtensions: m?.extensions ?? [],
    }
  })

  return { wallet, solLamports, accounts, compressed, dasAvailable: dasUsed, das }
}

/** Name, symbol and images from a DAS asset, or null if it has no name. */
function metaFromDas(d: DasAsset | undefined): TokenMeta | null {
  const c = d?.content
  if (!c?.metadata?.name) return null
  return {
    name: c.metadata.name,
    symbol: c.metadata.symbol ?? '',
    // Helius' resized CDN copy loads fastest; the original image and file are the backups.
    logo: c.files?.[0]?.cdn_uri ?? c.links?.image ?? c.files?.[0]?.uri ?? null,
    logoAlt: [c.links?.image, c.files?.[0]?.uri].filter((u): u is string => !!u),
    verified: false,
  }
}

/**
 * Empty accounts are skipped by getAssetsByOwner (zero balance) and by Jupiter
 * (nothing to price), so look their mints up in one DAS batch for names and icons.
 */
async function fillMissingMeta(raws: RawWallet[]): Promise<void> {
  if (!raws.some((r) => r.dasAvailable)) return
  const missing = [...new Set(raws.flatMap((r) => r.accounts.filter((a) => !a.meta && a.assetClass !== 'native').map((a) => a.mint)))]
  if (!missing.length) return
  const found = new Map<string, TokenMeta>()
  for (const ids of chunk(missing, 1000)) {
    const assets = await rpcCall<(DasAsset | null)[]>('getAssetBatch', { ids })
    for (const a of assets) {
      const m = a && metaFromDas(a)
      if (m) found.set(a.id, m)
    }
  }
  for (const r of raws) r.accounts = r.accounts.map((a) => (!a.meta && found.has(a.mint) ? { ...a, meta: found.get(a.mint)! } : a))
}

export interface EnrichResult {
  solPriceUsd: number | null
  tokens: Map<string, JupToken>
  pricingError: string | null
  /** Some price batches failed: keep the last known prices for what's missing. */
  partial: boolean
}

/** Attaches Jupiter metadata and USD prices across all scanned wallets in one pass. */
/** Prices and names held tokens. Empty accounts only need their rent, so they are not priced. */
async function enrich(raws: RawWallet[]): Promise<EnrichResult> {
  const fungibleMints = new Set<string>([WSOL])
  for (const r of raws)
    for (const a of r.accounts) if ((a.assetClass === 'fungible' || a.assetClass === 'native') && a.amountRaw > 0n) fungibleMints.add(a.mint)
  let tokens = new Map<string, JupToken>()
  let prices = new Map<string, { usdPrice: number }>()
  let pricingError: string | null = null
  let partial = false
  const onBatchError = (e: unknown) => {
    partial = true
    pricingError ??= `Some prices couldn't be loaded (${e instanceof Error ? e.message : String(e)}).`
  }
  // Icons and names only: a failed lookup must not fail pricing.
  const filling = fillMissingMeta(raws).catch(() => undefined)
  try {
    ;[tokens, prices] = await Promise.all([fetchTokens([...fungibleMints], onBatchError), fetchPrices([...fungibleMints], onBatchError)])
  } catch (e) {
    partial = true
    pricingError = e instanceof Error ? e.message : String(e)
  }
  await filling
  for (const r of raws) {
    r.accounts = r.accounts.map((a) => {
      const t = tokens.get(a.mint)
      const p = prices.get(a.mint)
      const next = { ...a }
      if (t && a.assetClass !== 'native') next.meta = {
          name: t.name || a.meta?.name || '',
          symbol: t.symbol || a.meta?.symbol || '',
          // Jupiter's icon CDN first (covers pump.fun coins too), then Helius' copy, then the raw metadata images.
          logo: t.icon ?? a.meta?.logo ?? null,
          logoAlt: [a.meta?.logo, ...(a.meta?.logoAlt ?? [])].filter((u): u is string => !!u),
          verified: t.isVerified,
        }
      if (p && (a.assetClass === 'fungible' || a.assetClass === 'native')) {
        next.priceUsd = p.usdPrice
        next.valueUsd = a.uiAmount * p.usdPrice
      }
      return next
    })
  }
  return { solPriceUsd: prices.get(WSOL)?.usdPrice ?? null, tokens, pricingError, partial }
}

export type ScanProgress = (wallet: string, result: { ok: true; priced: boolean; scan: WalletScan } | { ok: false; error: string }) => void

/**
 * Scans wallets in two phases: on-chain state per wallet (3 at a time), then
 * one combined pricing pass. Each wallet reports its own success or failure.
 */
export async function scanWallets(wallets: string[], onWallet: ScanProgress): Promise<EnrichResult> {
  const raws: RawWallet[] = []
  const report = (r: RawWallet, priced: boolean) =>
    onWallet(r.wallet, {
      ok: true,
      priced,
      scan: { wallet: r.wallet, scannedAt: Date.now(), solLamports: r.solLamports, accounts: r.accounts, compressed: r.compressed, dasAvailable: r.dasAvailable },
    })
  await mapLimit(wallets, 3, async (w) => {
    try {
      const raw = await scanRaw(w)
      raws.push(raw)
      // Balances and rent are on-chain facts: show them now, prices follow.
      report(raw, false)
    } catch (e) {
      onWallet(w, { ok: false, error: e instanceof Error ? e.message : String(e) })
    }
  })
  const enriched = await enrich(raws)
  // When pricing failed (fully or in part), report as unpriced so earlier prices fill the gaps.
  for (const r of raws) report(r, !enriched.partial)
  return enriched
}
