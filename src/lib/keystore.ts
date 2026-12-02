import bs58 from 'bs58'
import { Keypair } from '@solana/web3.js'
import type { EncryptedKeystore } from './types'

/**
 * Local keystore handling. Secret keys are decrypted only in this browser tab,
 * held in memory while unlocked, and never sent anywhere.
 *
 * At rest they are encrypted with AES-256-GCM under a key derived from the
 * user's passphrase with PBKDF2-SHA256 (WebCrypto).
 */

const ITERATIONS = 600_000
const enc = new TextEncoder()

function toB64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

function fromB64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s)
  const out = new Uint8Array(new ArrayBuffer(bin.length))
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(new ArrayBuffer(n)))
}

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function encryptSecretKey(secretKey: Uint8Array, passphrase: string): Promise<EncryptedKeystore> {
  if (passphrase.length < 8) throw new Error('Use a passphrase of at least 8 characters.')
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const key = await deriveKey(passphrase, salt, ITERATIONS)
  const plain = new Uint8Array(new ArrayBuffer(secretKey.length))
  plain.set(secretKey)
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain))
  plain.fill(0)
  return { version: 1, kdf: 'PBKDF2-SHA256', iterations: ITERATIONS, salt: toB64(salt), iv: toB64(iv), ciphertext: toB64(ct) }
}

export class WrongPassphraseError extends Error {
  constructor() {
    super('That passphrase does not unlock this keystore.')
    this.name = 'WrongPassphraseError'
  }
}

export async function decryptKeystore(ks: EncryptedKeystore, passphrase: string): Promise<Keypair> {
  const key = await deriveKey(passphrase, fromB64(ks.salt), ks.iterations)
  let plain: Uint8Array
  try {
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(ks.iv) }, key, fromB64(ks.ciphertext)))
  } catch {
    throw new WrongPassphraseError()
  }
  try {
    // web3.js keeps a reference to the array it is given, so hand it a copy: `plain` is wiped below.
    return Keypair.fromSecretKey(plain.slice())
  } finally {
    plain.fill(0)
  }
}

export class KeystoreFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'KeystoreFormatError'
  }
}

/**
 * Parses what users actually have:
 * - Solana CLI keypair files (JSON array of 64 numbers)
 * - this app's exported encrypted keystore (JSON with `ciphertext`)
 * - a base58 secret key string (as exported by Phantom/Solflare)
 */
export type ParsedImport =
  | { type: 'plain'; keypair: Keypair }
  | { type: 'encrypted'; keystore: EncryptedKeystore; address: string | null }

export function parseKeyMaterial(text: string): ParsedImport {
  const trimmed = text.trim()
  if (!trimmed) throw new KeystoreFormatError('The file is empty.')
  if (trimmed.startsWith('[')) {
    let arr: unknown
    try {
      arr = JSON.parse(trimmed)
    } catch {
      throw new KeystoreFormatError('This JSON file could not be read.')
    }
    if (!Array.isArray(arr) || arr.length !== 64 || !arr.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
      throw new KeystoreFormatError('Expected a Solana keypair file: a list of 64 numbers.')
    }
    return { type: 'plain', keypair: keypairFromSecret(Uint8Array.from(arr as number[])) }
  }
  if (trimmed.startsWith('{')) {
    let obj: Record<string, unknown>
    try {
      obj = JSON.parse(trimmed) as Record<string, unknown>
    } catch {
      throw new KeystoreFormatError('This JSON file could not be read.')
    }
    if (obj.version === 1 && obj.kdf === 'PBKDF2-SHA256' && typeof obj.ciphertext === 'string') {
      const ks: EncryptedKeystore = {
        version: 1,
        kdf: 'PBKDF2-SHA256',
        iterations: Number(obj.iterations),
        salt: String(obj.salt),
        iv: String(obj.iv),
        ciphertext: obj.ciphertext,
      }
      return { type: 'encrypted', keystore: ks, address: typeof obj.address === 'string' ? obj.address : null }
    }
    throw new KeystoreFormatError('Unrecognised keystore format. Use a Solana keypair JSON or a base58 secret key.')
  }
  let bytes: Uint8Array
  try {
    bytes = bs58.decode(trimmed)
  } catch {
    throw new KeystoreFormatError('Not a valid base58 secret key.')
  }
  if (bytes.length !== 64) throw new KeystoreFormatError('A Solana secret key is 64 bytes; this is not one.')
  return { type: 'plain', keypair: keypairFromSecret(bytes) }
}

function keypairFromSecret(bytes: Uint8Array): Keypair {
  try {
    // Validates that the public half matches the private half.
    return Keypair.fromSecretKey(bytes)
  } catch {
    throw new KeystoreFormatError('The secret key is invalid (its public key does not match).')
  }
}
