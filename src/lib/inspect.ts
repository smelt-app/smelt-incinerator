import bs58 from 'bs58'
import { PublicKey, SystemProgram, VersionedTransaction, type AddressLookupTableAccount } from '@solana/web3.js'
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token'
import { getConnection } from './solana/rpc'

const KNOWN_PROGRAMS: Record<string, string> = {
  [SystemProgram.programId.toBase58()]: 'System Program',
  [TOKEN_PROGRAM_ID.toBase58()]: 'SPL Token',
  [TOKEN_2022_PROGRAM_ID.toBase58()]: 'Token-2022',
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: 'Associated Token Account',
  ComputeBudget111111111111111111111111111111: 'Compute Budget',
  metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s: 'Metaplex Token Metadata',
  BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY: 'Metaplex Bubblegum',
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: 'Jupiter Aggregator v6',
  MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr: 'Memo',
  Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo: 'Memo (v1)',
  Stake11111111111111111111111111111111111111: 'Stake Program',
  AddressLookupTab1e1111111111111111111111111: 'Address Lookup Table',
}

const TOKEN_IX: Record<number, string> = {
  3: 'Transfer',
  4: 'Approve (grants spending)',
  5: 'Revoke',
  6: 'SetAuthority',
  7: 'MintTo',
  8: 'Burn',
  9: 'CloseAccount',
  10: 'FreezeAccount',
  12: 'TransferChecked',
  13: 'ApproveChecked (grants spending)',
  15: 'BurnChecked',
}
const SYSTEM_IX: Record<number, string> = { 0: 'CreateAccount', 1: 'Assign (changes owner)', 2: 'Transfer SOL', 3: 'CreateAccountWithSeed', 8: 'Allocate' }

export interface InspectedIx {
  program: string
  programName: string | null
  action: string | null
  accounts: string[]
  risky: string | null
}

export interface Inspection {
  feePayer: string
  signers: string[]
  instructions: InspectedIx[]
  warnings: string[]
  sim: { ok: boolean; error: string | null; logs: string[]; units: number | null; solChanges: { address: string; change: number }[] } | null
}

export function decodeTransaction(input: string): VersionedTransaction {
  const text = input.trim()
  let bytes: Uint8Array | null = null
  if (/^[1-9A-HJ-NP-Za-km-z]+$/.test(text)) {
    try {
      bytes = bs58.decode(text)
    } catch {
      bytes = null
    }
  }
  if (!bytes) {
    try {
      bytes = Uint8Array.from(atob(text.replace(/\s+/g, '')), (c) => c.charCodeAt(0))
    } catch {
      throw new Error('Paste a serialized transaction as base64 or base58.')
    }
  }
  try {
    return VersionedTransaction.deserialize(bytes)
  } catch {
    throw new Error('This is not a valid Solana transaction.')
  }
}

/** Decodes and simulates a transaction; reports SOL changes for the given wallets. */
export async function inspectTransaction(tx: VersionedTransaction, myWallets: string[]): Promise<Inspection> {
  const conn = getConnection()
  const msg = tx.message
  const lookups: AddressLookupTableAccount[] = []
  for (const l of msg.addressTableLookups) {
    const res = await conn.getAddressLookupTable(l.accountKey)
    if (res.value) lookups.push(res.value)
  }
  const keys = msg.getAccountKeys({ addressLookupTableAccounts: lookups })
  const all = [...keys.staticAccountKeys, ...(keys.accountKeysFromLookups?.writable ?? []), ...(keys.accountKeysFromLookups?.readonly ?? [])].map((k) => k.toBase58())
  const signers = all.slice(0, msg.header.numRequiredSignatures)
  const warnings: string[] = []

  const instructions: InspectedIx[] = msg.compiledInstructions.map((ix) => {
    const program = all[ix.programIdIndex]
    const programName = KNOWN_PROGRAMS[program] ?? null
    const d = ix.data
    let action: string | null = null
    let risky: string | null = null
    if (program === TOKEN_PROGRAM_ID.toBase58() || program === TOKEN_2022_PROGRAM_ID.toBase58()) {
      action = TOKEN_IX[d[0]] ?? `Instruction ${d[0]}`
      if (d[0] === 4 || d[0] === 13) risky = 'Gives another address permission to spend your tokens.'
      if (d[0] === 6) risky = 'Changes who controls a token account or mint.'
    } else if (program === SystemProgram.programId.toBase58() && d.length >= 4) {
      const idx = d[0] | (d[1] << 8) | (d[2] << 16) | (d[3] << 24)
      action = SYSTEM_IX[idx] ?? `Instruction ${idx}`
      if (idx === 1) risky = 'Reassigns an account to another program, which can hand over control of it.'
    }
    if (!programName) risky = risky ?? 'Unknown program. Make sure you trust the site that asked you to sign this.'
    return { program, programName, action, accounts: ix.accountKeyIndexes.map((i) => all[i]), risky }
  })

  if (instructions.some((i) => i.action?.startsWith('Approve'))) warnings.push('This transaction grants a token approval. Approvals are a common way drainers steal tokens later.')
  if (instructions.some((i) => i.action === 'SetAuthority')) warnings.push('This transaction changes an authority. If it targets your accounts, you may lose control of them.')
  if (instructions.some((i) => i.action?.startsWith('Assign'))) warnings.push('This transaction reassigns account ownership.')
  if (instructions.some((i) => !i.programName)) warnings.push('It calls programs this app does not recognise. That is normal for many dApps, but only sign if you trust the source.')

  const mine = myWallets.filter((w) => all.includes(w))
  let sim: Inspection['sim'] = null
  try {
    const before = mine.length ? await conn.getMultipleAccountsInfo(mine.map((m) => new PublicKey(m))) : []
    const res = await conn.simulateTransaction(tx, {
      sigVerify: false,
      replaceRecentBlockhash: true,
      commitment: 'confirmed',
      accounts: mine.length ? { encoding: 'base64', addresses: mine } : undefined,
    })
    const solChanges = mine.map((address, i) => ({ address, change: (res.value.accounts?.[i]?.lamports ?? before[i]?.lamports ?? 0) - (before[i]?.lamports ?? 0) }))
    sim = {
      ok: !res.value.err,
      error: res.value.err ? JSON.stringify(res.value.err) : null,
      logs: res.value.logs ?? [],
      units: res.value.unitsConsumed ?? null,
      solChanges,
    }
    for (const c of solChanges) if (c.change < -0.5e9) warnings.push(`One of your wallets would lose ${(-c.change / 1e9).toFixed(3)} SOL.`)
  } catch (e) {
    warnings.push(`Simulation was not possible: ${e instanceof Error ? e.message : String(e)}`)
  }

  return { feePayer: all[0], signers, instructions, warnings, sim }
}
