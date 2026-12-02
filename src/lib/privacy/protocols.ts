/**
 * Privacy protocol registry. A protocol is only usable through an adapter that
 * talks to its real on-chain program and SDK. Nothing here simulates privacy
 * with ordinary transfers: until an adapter exists, its status is 'pending'
 * and the UI can show parameters but cannot submit anything.
 *
 * Research (checked 2026-12-02): no ring-signature protocol is deployed on
 * Solana mainnet. "Solana Privacy Rings" by Helius is a ZK shielded pool
 * (Groth16) whose pools are called rings. See README "Privacy Rings".
 */

export type IntegrationStatus = 'pending' | 'available'

export interface PrivacyAmounts {
  wallet: string
  mint: string
  amountRaw: bigint
}

/** What a real integration must implement. */
export interface PrivacyAdapter {
  /** Move funds from a public wallet into the shielded pool. Deposit address and amount are public. */
  deposit(p: PrivacyAmounts): Promise<{ signature: string }>
  /** Private transfer inside the pool to a shielded recipient. */
  transfer(p: PrivacyAmounts & { recipient: string }): Promise<{ signature: string }>
  /** Move funds out to a public address. Withdrawal address and amount are public. */
  withdraw(p: PrivacyAmounts & { to: string }): Promise<{ signature: string }>
  /** Decrypted shielded balances for a wallet. */
  balances(wallet: string): Promise<{ mint: string; amountRaw: bigint }[]>
}

export interface PrivacyProtocol {
  id: string
  name: string
  operator: string
  mechanism: string
  /** True only for actual ring signatures (LSAG/CLSAG-style). */
  ringSignatures: boolean
  status: IntegrationStatus
  mainnet: string
  audits: string
  hidden: string[]
  visible: string[]
  dependencies: { name: string; detail: string }[]
  blockers: string[]
  walletSupport: string
  fees: string
  docs: string
  adapter: PrivacyAdapter | null
}

export const PROTOCOLS: PrivacyProtocol[] = [
  {
    id: 'helius-spr',
    name: 'Solana Privacy Rings',
    operator: 'Helius',
    mechanism: 'Zero-knowledge shielded pool (Groth16 proofs, note commitments and nullifiers). "Rings" are its pools; it does not use ring signatures.',
    ringSignatures: false,
    status: 'pending',
    mainnet: 'Default Ring live on mainnet since 10 Nov 2026. Anonymous Custom Rings are not live yet.',
    audits: 'Certora, OtterSec and zkSecurity (reports published in the protocol repository).',
    hidden: ['Which asset moves inside the pool', 'How much moves inside the pool', 'Transfer memos'],
    visible: [
      'Sender and recipient addresses of Default Ring transfers',
      'Deposits: your address, the asset and the amount',
      'Withdrawals: the receiving address, the asset and the amount',
      'That you use the protocol at all',
    ],
    dependencies: [
      { name: '@heliuslabs/spr', detail: 'Official SDK, 0.9.0-alpha. Built on @solana/kit 8 (this app uses web3.js 1.x alongside it).' },
      { name: 'Helius RPC + indexer', detail: 'Requires a Helius API key. Must be routed through this app’s proxy so the key stays server-side.' },
      { name: 'Prover', detail: 'Either Helius’ remote prover in an attested enclave, which receives the plaintext inputs, or the WASM prover @heliuslabs/spr-web-prover, which is still in mainnet testing.' },
    ],
    blockers: [
      'Signing must derive the shielded keys from the raw keypair. Helius tells wallets to reject that request from third-party sites, so extension wallets (Phantom, Solflare…) cannot be used: only keystore wallets held by this app.',
      'The SDK is alpha and its docs disagree in places about mainnet status.',
      'A Helius API key is needed and has not been configured.',
      'The integration must be tested end-to-end with small amounts before real funds are allowed.',
    ],
    walletSupport: 'Keystore wallets only (keys held locally by this app).',
    fees: 'Normal Solana fees; protocol fees not documented by Helius.',
    docs: 'https://www.helius.dev/docs/privacy',
    adapter: null,
  },
]

export function activeProtocol(id: string | null): PrivacyProtocol {
  return PROTOCOLS.find((p) => p.id === id) ?? PROTOCOLS[0]
}
