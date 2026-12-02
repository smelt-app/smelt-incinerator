import { PublicKey, type TransactionInstruction } from '@solana/web3.js'
import {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createBurnCheckedInstruction,
  createCloseAccountInstruction,
  createHarvestWithheldTokensToMintInstruction,
  createRevokeInstruction,
} from '@solana/spl-token'
import { createUmi } from '@metaplex-foundation/umi-bundle-defaults'
import { AccountNotFoundError, createNoopSigner, publicKey as umiPk, unwrapOption, type Umi } from '@metaplex-foundation/umi'
import { toWeb3JsInstruction } from '@metaplex-foundation/umi-web3js-adapters'
import type { DasApiInterface } from '@metaplex-foundation/digital-asset-standard-api'
import {
  TokenStandard,
  burnV1,
  fetchDigitalAsset,
  findMetadataPda,
  mplTokenMetadata,
} from '@metaplex-foundation/mpl-token-metadata'
import {
  Version,
  burn as bubblegumBurn,
  burnV2 as bubblegumBurnV2,
  fetchTreeConfigFromSeeds,
  getAssetWithProof,
  mplBubblegum,
} from '@metaplex-foundation/mpl-bubblegum'
import { getConnection } from './rpc'
import type { PackGroup } from './pack'
import type { PlannedOp, TokenAccountEntry } from '../types'

export class UnsupportedOpError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnsupportedOpError'
  }
}

type DasUmi = Umi & { rpc: DasApiInterface }

let umiCache: { conn: unknown; umi: DasUmi } | null = null
/** Umi instance used only to build instructions; mplBubblegum installs the DAS RPC methods. */
function getUmi(): DasUmi {
  const conn = getConnection()
  if (umiCache?.conn === conn) return umiCache.umi
  const umi = createUmi(conn).use(mplTokenMetadata()).use(mplBubblegum()) as DasUmi
  umiCache = { conn, umi }
  return umi
}

function programId(a: TokenAccountEntry): PublicKey {
  return a.program === 'token2022' ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID
}

/**
 * Whether an account's rent can go straight to another wallet. Closing a wSOL
 * account also unwraps its balance, which is the user's own SOL, not proceeds:
 * that one always closes back to its owner.
 */
export function canRedirect(a: TokenAccountEntry): boolean {
  return !(a.assetClass === 'native' && a.amountRaw > 0n)
}

/**
 * Close an account (harvesting Token-2022 withheld fees first if needed).
 * `to` sends the rent to another wallet instead of the owner (see canRedirect).
 */
export function closeInstructions(a: TokenAccountEntry, to?: string): TransactionInstruction[] {
  const owner = new PublicKey(a.owner)
  const dest = to && canRedirect(a) ? new PublicKey(to) : owner
  const account = new PublicKey(a.address)
  const ixs: TransactionInstruction[] = []
  if (a.program === 'token2022' && a.withheldAmount > 0n) {
    ixs.push(createHarvestWithheldTokensToMintInstruction(new PublicKey(a.mint), [account], TOKEN_2022_PROGRAM_ID))
  }
  ixs.push(createCloseAccountInstruction(account, dest, owner, [], programId(a)))
  return ixs
}

/** Remove the delegate (token approval) from an account. */
export function revokeInstructions(a: TokenAccountEntry): TransactionInstruction[] {
  const owner = new PublicKey(a.owner)
  return [createRevokeInstruction(new PublicKey(a.address), owner, [], programId(a))]
}

/** Burn the full fungible balance, then close. */
export function burnCloseInstructions(a: TokenAccountEntry, to?: string): TransactionInstruction[] {
  const owner = new PublicKey(a.owner)
  const burn = createBurnCheckedInstruction(
    new PublicKey(a.address),
    new PublicKey(a.mint),
    owner,
    a.amountRaw,
    a.decimals,
    [],
    programId(a),
  )
  // Burning moves no fees, so harvest is only needed for fees already withheld.
  return [burn, ...closeInstructions({ ...a, amountRaw: 0n }, to)]
}

/** Metaplex burnV1: burns the token and closes token, metadata and edition accounts. */
export async function nftBurnInstructions(a: TokenAccountEntry): Promise<TransactionInstruction[]> {
  const umi = getUmi()
  const mint = umiPk(a.mint)
  let asset
  try {
    asset = await fetchDigitalAsset(umi, mint)
  } catch (e) {
    // No Metaplex metadata: it is a plain SPL token with supply 1. Burn and close it directly.
    if (e instanceof AccountNotFoundError) return burnCloseInstructions(a)
    // Anything else (timeout, rate limit) must not downgrade a real NFT to a plain burn,
    // which would strand its metadata and edition rent: skip it this time.
    throw new Error(`Couldn't read this NFT's metadata (${e instanceof Error ? e.message : String(e)}). Try again.`)
  }
  const standard = unwrapOption(asset.metadata.tokenStandard)
  if (standard === TokenStandard.NonFungibleEdition || standard === TokenStandard.ProgrammableNonFungibleEdition) {
    throw new UnsupportedOpError('Print editions need the original master edition accounts, which this burn flow does not resolve yet.')
  }
  if (standard === TokenStandard.Fungible || standard === TokenStandard.FungibleAsset) {
    return burnCloseInstructions(a)
  }
  const owner = createNoopSigner(umiPk(a.owner))
  const collection = unwrapOption(asset.metadata.collection)
  const builder = burnV1(
    { ...umi, identity: owner, payer: owner },
    {
      mint,
      authority: owner,
      tokenOwner: umiPk(a.owner),
      token: umiPk(a.address),
      tokenStandard: standard ?? TokenStandard.NonFungible,
      collectionMetadata: collection?.verified ? findMetadataPda(umi, { mint: collection.key }) : undefined,
      splTokenProgram: umiPk(programId(a).toBase58()),
    },
  )
  return builder.getInstructions().map(toWeb3JsInstruction)
}

/** Bubblegum burn for a compressed NFT (no account, so no rent is returned). */
export async function cnftBurnInstructions(assetId: string, owner: string): Promise<TransactionInstruction[]> {
  const umi = getUmi()
  const ownerSigner = createNoopSigner(umiPk(owner))
  const withProof = await getAssetWithProof(umi, umiPk(assetId), { truncateCanopy: true })
  if (withProof.leafOwner.toString() !== owner) throw new UnsupportedOpError('This compressed NFT is no longer owned by this wallet.')
  const tree = await fetchTreeConfigFromSeeds(umi, { merkleTree: withProof.merkleTree })
  const ctx = { ...umi, identity: ownerSigner, payer: ownerSigner }
  if (tree.version === Version.V2) {
    const coreCollection = withProof.rpcAsset.grouping.find((g) => g.group_key === 'collection')?.group_value
    return bubblegumBurnV2(ctx, {
      ...withProof,
      authority: ownerSigner,
      leafOwner: withProof.leafOwner,
      coreCollection: coreCollection ? umiPk(coreCollection) : undefined,
    })
      .getInstructions()
      .map(toWeb3JsInstruction)
  }
  return bubblegumBurn(ctx, { ...withProof, leafOwner: ownerSigner })
    .getInstructions()
    .map(toWeb3JsInstruction)
}

export interface BuildResult {
  groups: PackGroup<TransactionInstruction>[]
  failures: { key: string; error: string }[]
  /** Per op: rent its close sends to `payoutTo` instead of the owner. */
  forwarded: Record<string, number>
}

/** Builds one instruction group per op. Ops that can't be built are reported, not dropped silently. */
export async function buildGroups(
  ops: PlannedOp[],
  accounts: Map<string, TokenAccountEntry>,
  opts: { payoutTo?: string } = {},
): Promise<BuildResult> {
  const groups: PackGroup<TransactionInstruction>[] = []
  const failures: BuildResult['failures'] = []
  const forwarded: Record<string, number> = {}
  const to = opts.payoutTo
  for (const op of ops) {
    try {
      if (op.kind === 'cnft-burn') {
        groups.push({ key: op.key, instructions: await cnftBurnInstructions(op.key, op.wallet) })
        continue
      }
      const a = accounts.get(op.key)
      if (!a) throw new Error('Account not found in the latest scan. Rescan and try again.')
      // Closes can pay their rent to the payout wallet directly. NFT burns (Metaplex) always refund the owner.
      const redirect = !!to && to !== op.wallet && canRedirect(a) && (op.kind === 'close' || op.kind === 'burn-close')
      if (redirect) forwarded[op.key] = op.rentLamports
      const dest = redirect ? to : undefined
      if (op.kind === 'close') groups.push({ key: op.key, instructions: closeInstructions(a, dest) })
      else if (op.kind === 'burn-close') groups.push({ key: op.key, instructions: burnCloseInstructions(a, dest) })
      else if (op.kind === 'revoke') groups.push({ key: op.key, instructions: revokeInstructions(a) })
      else groups.push({ key: op.key, instructions: await nftBurnInstructions(a) })
    } catch (e) {
      failures.push({ key: op.key, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return { groups, failures, forwarded }
}
