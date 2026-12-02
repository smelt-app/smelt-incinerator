import { describe, expect, it } from 'vitest'
import bs58 from 'bs58'
import { Keypair } from '@solana/web3.js'
import { decryptKeystore, encryptSecretKey, KeystoreFormatError, parseKeyMaterial, WrongPassphraseError } from './keystore'

describe('keystore', () => {
  const kp = Keypair.generate()

  it('round-trips a secret key through encryption', async () => {
    const ks = await encryptSecretKey(kp.secretKey, 'correct horse battery')
    expect(ks.ciphertext).not.toContain(bs58.encode(kp.secretKey))
    const back = await decryptKeystore(ks, 'correct horse battery')
    expect(back.publicKey.toBase58()).toBe(kp.publicKey.toBase58())
  }, 30_000)

  it('returns a key that can still sign after decryption wipes its buffer', async () => {
    const ks = await encryptSecretKey(kp.secretKey, 'correct horse battery')
    const back = await decryptKeystore(ks, 'correct horse battery')
    expect(back.secretKey.slice(0, 32).some((b) => b !== 0)).toBe(true)
    expect(Buffer.from(back.secretKey).equals(Buffer.from(kp.secretKey))).toBe(true)
  })

  it('rejects a wrong passphrase', async () => {
    const ks = await encryptSecretKey(kp.secretKey, 'correct horse battery')
    await expect(decryptKeystore(ks, 'wrong passphrase')).rejects.toBeInstanceOf(WrongPassphraseError)
  }, 30_000)

  it('refuses short passphrases', async () => {
    await expect(encryptSecretKey(kp.secretKey, 'short')).rejects.toThrow()
  })

  it('parses Solana CLI keypair JSON', () => {
    const parsed = parseKeyMaterial(JSON.stringify(Array.from(kp.secretKey)))
    expect(parsed.type === 'plain' && parsed.keypair.publicKey.toBase58()).toBe(kp.publicKey.toBase58())
  })

  it('parses a base58 secret key', () => {
    const parsed = parseKeyMaterial(bs58.encode(kp.secretKey))
    expect(parsed.type === 'plain' && parsed.keypair.publicKey.toBase58()).toBe(kp.publicKey.toBase58())
  })

  it('rejects malformed input with a readable error', () => {
    expect(() => parseKeyMaterial('[1,2,3]')).toThrow(KeystoreFormatError)
    expect(() => parseKeyMaterial('not a key')).toThrow(KeystoreFormatError)
    expect(() => parseKeyMaterial('')).toThrow(KeystoreFormatError)
  })

  it('rejects a secret key whose halves do not match', () => {
    const bad = Uint8Array.from(kp.secretKey)
    bad[40] ^= 0xff
    expect(() => parseKeyMaterial(JSON.stringify(Array.from(bad)))).toThrow(KeystoreFormatError)
  })
})
