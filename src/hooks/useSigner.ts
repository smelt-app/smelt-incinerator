import { useCallback } from 'react'
import { useConnectedWallet } from './useConnectedWallet'
import type { VersionedTransaction } from '@solana/web3.js'
import type { TxSigner } from '../lib/solana/pipeline'
import type { WalletRecord } from '../lib/types'
import { useSession } from '../store/session'
import { shortAddress } from '../lib/format'

export type SignerResult =
  | { ok: true; signer: TxSigner }
  | { ok: false; reason: 'watch-only' | 'locked' | 'switch-account' | 'not-connected' | 'no-sign-support'; message: string }

/**
 * Resolves who can sign for a wallet right now. Watch-only wallets never sign.
 * Extension wallets sign only when the extension is connected to that exact
 * address. Keystore wallets sign locally while unlocked.
 */
export function useSignerResolver(): (w: WalletRecord) => SignerResult {
  const adapter = useConnectedWallet()
  const unlocked = useSession((s) => s.unlocked)
  const touch = useSession((s) => s.touch)

  return useCallback(
    (w: WalletRecord): SignerResult => {
      if (w.kind === 'watch') return { ok: false, reason: 'watch-only', message: 'Watch-only wallets cannot sign. Connect or import this wallet to act on it.' }
      if (w.kind === 'keystore') {
        // Read at call time: a handler created before an unlock must still see it.
        const kp = useSession.getState().unlocked.get(w.address) ?? unlocked.get(w.address)
        if (kp) {
          return {
            ok: true,
            signer: {
              address: w.address,
              signAll: async (txs: VersionedTransaction[]) => {
                touch()
                for (const tx of txs) tx.sign([kp])
                return txs
              },
            },
          }
        }
        // A keystore address may also be connected through an extension.
        if (!(adapter.connected && adapter.address === w.address)) {
          return { ok: false, reason: 'locked', message: 'Unlock this keystore with its passphrase to sign.' }
        }
      }
      if (!adapter.connected || !adapter.address) {
        return { ok: false, reason: 'not-connected', message: `Connect ${w.adapterName ?? 'your wallet'} to sign for ${shortAddress(w.address)}.` }
      }
      if (adapter.address !== w.address) {
        return {
          ok: false,
          reason: 'switch-account',
          message: `${adapter.name ?? 'Your wallet'} is connected to ${shortAddress(adapter.address)}. Switch it to ${shortAddress(w.address)} to sign for this wallet.`,
        }
      }
      const signAll = adapter.signAll
      const signOne = adapter.signOne
      if (!signAll && !signOne) return { ok: false, reason: 'no-sign-support', message: 'This wallet does not support signing transactions.' }
      return {
        ok: true,
        signer: {
          address: w.address,
          signAll: async (txs) => {
            if (signAll) return signAll(txs)
            const out: VersionedTransaction[] = []
            for (const tx of txs) out.push(await signOne!(tx))
            return out
          },
        },
      }
    },
    [adapter, unlocked, touch],
  )
}
