/**
 * Helius Solana Privacy Rings (shielded pool), through @heliuslabs/spr.
 *
 * Load this file with `import()` only: the SDK ships its proving wasm inline
 * (about 1.4 MB gzipped), and most visits never need it.
 *
 * Every request goes through this app's server:
 *   - Solana RPC     -> /api/rpc
 *   - indexer+prover -> /api/spr/svc   (the server adds the Helius key)
 *   - TEE policy     -> /api/spr/policy/<network>.json
 * The prover policy is signed by Helius' release key and the SDK checks that
 * signature against the pin below, so serving it from our origin adds no trust.
 *
 * Only keystore wallets can use it: the shielded keys are derived from the same
 * 32-byte Ed25519 seed that signs the Solana transactions.
 */
import {
  createKeyPairSignerFromPrivateKeyBytes,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  signTransactionWithSigners,
  address,
  type KeyPairSigner,
  type Transaction,
} from '@solana/kit'
import {
  LocalKeys,
  SOL_MINT,
  ShieldedKeypair,
  SigningKey,
  Wallet,
  buildDepositTransaction,
  buildWithdrawalTransaction,
  createSprClient,
  syncWallet,
  type Bytes32,
} from '@heliuslabs/spr'
import { SignedTeePolicy } from '@heliuslabs/spr/client'
import { env, EXPLORER_NAME } from '../../config/env'
import { useSession } from '../../store/session'

type Client = Awaited<ReturnType<typeof createSprClient>>
type Network = 'mainnet' | 'devnet'

/**
 * Release signer pinned by @heliuslabs/spr 0.9.0-alpha for both networks
 * (dist/client/prover/tee/signed.js, NETWORKS). Update together with the SDK.
 */
const POLICY_SIGNERS = ['1fe5d29c79064ea17a16308452040b799df8aeaaae588d44a527a8da9ffa924a']

export interface RingsTx {
  signature: string
  slot: bigint
}

/** A transaction that was sent but whose confirmation failed: it may still land. */
export class RingsTxError extends Error {
  signature: string
  constructor(signature: string, cause: unknown) {
    super(`Sent ${signature.slice(0, 8)}… but could not confirm it: ${cause instanceof Error ? cause.message : String(cause)}. Check it on ${EXPLORER_NAME} before retrying.`)
    this.name = 'RingsTxError'
    this.signature = signature
  }
}

export interface RingsSession {
  owner: string
  /** Free checks before spending anything: indexer sync, prover attestation, proving keys. */
  probe: () => Promise<void>
  /** Private SOL balance in lamports, as of the last sync. */
  balance: () => bigint
  sync: (requireSlot?: bigint) => Promise<bigint>
  deposit: (lamports: bigint) => Promise<RingsTx>
  withdraw: (lamports: bigint, recipient: string) => Promise<RingsTx>
}

const network = (): Network => (env.cluster === 'devnet' ? 'devnet' : 'mainnet')
const origin = () => window.location.origin

let clientPromise: Promise<Client> | null = null

function client(): Promise<Client> {
  clientPromise ??= createSprClient({
    solanaRpcUrl: `${origin()}/api/rpc`,
    indexerUrl: `${origin()}/api/spr/svc`,
    proverUrl: `${origin()}/api/spr/svc`,
    proverTee: new SignedTeePolicy({ url: `${origin()}/api/spr/policy/${network()}.json`, network: network(), publicKeys: POLICY_SIGNERS, threshold: 1 }),
    commitment: 'confirmed',
  }).catch((e: unknown) => {
    clientPromise = null
    throw e
  })
  return clientPromise
}

const sessions = new Map<string, Promise<RingsSession>>()

// A locked keystore must not stay usable through a cached shielded session.
useSession.subscribe((s) => {
  for (const owner of sessions.keys()) if (!s.unlocked.has(owner)) sessions.delete(owner)
})

/** Drops cached sessions (and the key material they hold) when wallets lock. */
export function forgetSessions(owner?: string): void {
  if (owner) sessions.delete(owner)
  else sessions.clear()
}

/** `secretKey` is the 64-byte Solana secret key of an unlocked keystore. */
export function openSession(owner: string, secretKey: Uint8Array): Promise<RingsSession> {
  let s = sessions.get(owner)
  if (!s) {
    s = createSession(owner, secretKey.slice(0, 32)).catch((e: unknown) => {
      sessions.delete(owner)
      throw e
    })
    sessions.set(owner, s)
  }
  return s
}

async function createSession(owner: string, seed: Uint8Array): Promise<RingsSession> {
  const c = await client()
  const signer = await createKeyPairSignerFromPrivateKeyBytes(seed.slice())
  if (signer.address !== owner) throw new Error('This keystore does not match the wallet address.')
  const keypair = ShieldedKeypair.fromKeypair(SigningKey.fromEd25519Bytes(seed.slice() as Bytes32))
  seed.fill(0)
  const wallet = new Wallet({ identity: keypair.shieldedAddress() })
  const keys = LocalKeys.fromKeypair(keypair, c.proofService)

  const submit = async (tx: Transaction, signers: KeyPairSigner[]): Promise<RingsTx> => {
    const signed = await signTransactionWithSigners(signers, tx)
    const signature = getSignatureFromTransaction(signed)
    await c.solanaRpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 5n }).send()
    try {
      // HTTP polling inside the SDK; returns the slot it landed in or throws.
      return { signature, slot: await c.confirmTransaction(signature) }
    } catch (e) {
      throw new RingsTxError(signature, e)
    }
  }

  const sync = async (requireSlot?: bigint) => {
    await syncWallet({ client: c, wallet, keys, config: requireSlot ? { requireSlot } : {} })
    return wallet.balance(SOL_MINT).amount
  }

  return {
    owner,
    balance: () => wallet.balance(SOL_MINT).amount,
    sync,
    probe: async () => {
      await sync()
      await c.attestProver()
      await c.checkProverProvingKeys()
    },
    deposit: async (lamports) => {
      const tx = await buildDepositTransaction({ client: c, feePayer: signer.address, recipient: keypair.shieldedAddress(), amount: lamports })
      const r = await submit(tx, [signer])
      await sync(r.slot).catch(() => undefined) // balance refresh only; the deposit itself confirmed
      return r
    },
    withdraw: async (lamports, recipient) => {
      await sync()
      const tx = await buildWithdrawalTransaction({ client: c, wallet, keys, feePayer: signer.address, recipient: address(recipient), amount: lamports })
      const r = await submit(tx, [signer])
      await sync(r.slot).catch(() => undefined)
      return r
    },
  }
}
