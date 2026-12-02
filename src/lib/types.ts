/**
 * Core domain types. Every feature (Cleanup, Incinerator, Rent Recovery, Dust)
 * reads the same WalletScan data and plans operations keyed by token-account
 * address, so one account's rent can only ever be counted and claimed once.
 */

export type WalletKind = 'adapter' | 'keystore' | 'watch'

export interface EncryptedKeystore {
  version: 1
  kdf: 'PBKDF2-SHA256'
  iterations: number
  salt: string // base64
  iv: string // base64
  ciphertext: string // base64, AES-GCM over the 64-byte secret key
}

export interface WalletRecord {
  address: string
  name: string
  kind: WalletKind
  group: string | null
  /** Wallet extension last used to connect this address (adapter wallets). */
  adapterName?: string
  /** Only for keystore wallets. Encrypted at rest; never decrypted outside this browser. */
  keystore?: EncryptedKeystore
  addedAt: number
}

export type TokenProgramKind = 'spl' | 'token2022'

/** How an asset must be removed before its account can close. */
export type AssetClass =
  | 'fungible'
  | 'nft' // Metaplex NonFungible / edition
  | 'pnft' // Metaplex ProgrammableNonFungible
  | 'nft-unverified' // decimals 0, amount 1, no metadata confirmed
  | 'native' // wrapped SOL

export interface TokenMeta {
  symbol: string
  name: string
  logo: string | null
  /** Backup image URLs, tried in order when `logo` fails to load. */
  logoAlt?: string[]
  verified: boolean
}

export interface TokenAccountEntry {
  address: string
  owner: string
  mint: string
  program: TokenProgramKind
  amountRaw: bigint
  decimals: number
  uiAmount: number
  /** Actual lamports held by the account (its rent deposit, plus balance for wSOL). */
  lamports: number
  frozen: boolean
  delegate: string | null
  delegatedAmount: bigint
  closeAuthority: string | null
  /** Token-2022 transfer-fee amount withheld in this account (blocks closing until harvested). */
  withheldAmount: bigint
  assetClass: AssetClass
  meta: TokenMeta | null
  priceUsd: number | null
  valueUsd: number | null
  /** Mint authorities, for the security scanner. */
  mintAuthority: string | null
  freezeAuthority: string | null
  /** Token-2022 extension names present on the mint, if any. */
  mintExtensions: string[]
}

export interface CompressedAsset {
  id: string
  owner: string
  name: string
  image: string | null
  collection: string | null
  tree: string
  burnt: boolean
}

export interface WalletScan {
  wallet: string
  scannedAt: number
  solLamports: number
  accounts: TokenAccountEntry[]
  compressed: CompressedAsset[]
  /** Whether the RPC supports the DAS API (needed for cNFTs and rich NFT metadata). */
  dasAvailable: boolean
}

export type ScanStatus =
  | { state: 'idle' }
  | { state: 'scanning'; previous?: WalletScan }
  | { state: 'done'; scan: WalletScan }
  | { state: 'error'; message: string; previous?: WalletScan }

/** One unit of work the user can select. Exactly one per account address (or cNFT id). */
export type OpKind =
  | 'close' // close an empty account
  | 'burn-close' // burn fungible balance, then close
  | 'nft-burn' // Metaplex burnV1 (closes token + metadata + edition)
  | 'cnft-burn' // Bubblegum burn (no rent; compressed NFTs have no account)
  | 'revoke' // remove a token delegate (approval); account stays open

export interface PlannedOp {
  /** Token-account address, or cNFT asset id. Used as the lock key. */
  key: string
  wallet: string
  kind: OpKind
  mint: string
  label: string
  /** Lamports expected back to the wallet if this op succeeds (estimate). */
  rentLamports: number
  /** Value destroyed by this op, in USD, when a price is known. */
  burnValueUsd: number | null
}

export type TxState = 'queued' | 'simulating' | 'awaiting-signature' | 'sending' | 'confirmed' | 'failed'

export interface TxRecordView {
  id: string
  wallet: string
  opKeys: string[]
  state: TxState
  signature: string | null
  error: string | null
  feeLamports: number | null
  rentLamports: number
}

export type ActivityType =
  | 'cleanup'
  | 'token-burn'
  | 'nft-burn'
  | 'account-close'
  | 'rent-recovered'
  | 'dust-conversion'
  | 'privacy'
  | 'wallet-connected'
  | 'wallet-removed'
  | 'failed'

export interface ActivityEntry {
  id: string
  type: ActivityType
  wallet: string
  at: number
  title: string
  detail: string
  signature: string | null
  /** Confirmed lamports returned to the wallet (only set after on-chain confirmation). */
  recoveredLamports: number
  feeLamports: number
  ok: boolean
}
