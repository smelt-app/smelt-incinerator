#!/usr/bin/env node
/**
 * Fills a test wallet on the local mainnet fork (`npm run fork`) with fake SOL
 * and a realistic mess for a full sweep to clean up, using Surfpool cheatcodes:
 *
 *   - BONK and WIF dust worth converting to SOL (Jupiter swaps),
 *   - a JUP balance too small to be worth a swap (burned),
 *   - an empty USDT account (closed for its rent),
 *   - USDC with a spending approval to a stranger (revoked, tokens kept).
 *
 * The wallet's secret key is saved to fork-test-wallet.local (git-ignored) for
 * importing into the app as a keystore. Run it again to top the same wallet up.
 *
 *   npm run fork:seed            (or: node scripts/fork-seed.mjs <address> to seed one you already have)
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Keypair, PublicKey } from '@solana/web3.js'
import bs58 from 'bs58'

const RPC = process.env.FORK_RPC_URL || 'http://127.0.0.1:8899'
const FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'fork-test-wallet.local')
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'

const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
const WIF = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm'
const JUP = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCecBnfZTGg'

// [mint, USD value to hold (0 = empty account), approve a stranger to spend it]
const MESS = [
  [BONK, 0.6, false],
  [WIF, 0.3, false],
  [JUP, 0.02, false],
  [USDT, 0, false],
  [USDC, 25, true],
]

async function rpc(method, params) {
  const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  const json = await res.json()
  if (json.error) throw new Error(`${method}: ${json.error.message}`)
  return json.result
}

function wallet() {
  const arg = process.argv[2]
  if (arg) return { address: new PublicKey(arg).toBase58(), created: false }
  if (existsSync(FILE)) {
    const m = /^\[[\d,\s]+\]$/m.exec(readFileSync(FILE, 'utf8'))
    if (m) return { address: Keypair.fromSecretKey(Uint8Array.from(JSON.parse(m[0]))).publicKey.toBase58(), created: false }
  }
  const kp = Keypair.generate()
  writeFileSync(
    FILE,
    [
      '# Mainnet-FORK test wallet for Smelt (npm run fork / npm run dev:fork).',
      '# Its SOL and tokens exist only on the local fork. Never send real funds to this address.',
      `# Address: ${kp.publicKey.toBase58()}`,
      '# Import: Add wallet > Keystore, paste the base58 key below (or save the array as a .json file and drop it in).',
      `# base58: ${bs58.encode(kp.secretKey)}`,
      JSON.stringify(Array.from(kp.secretKey)),
      '',
    ].join('\n'),
  )
  return { address: kp.publicKey.toBase58(), created: true }
}

async function main() {
  await rpc('getHealth', []).catch(() => {
    throw new Error(`No fork at ${RPC}. Start it first: npm run fork`)
  })
  const { address, created } = wallet()
  const prices = await (await fetch(`https://lite-api.jup.ag/price/v3?ids=${MESS.filter((m) => m[1] > 0).map((m) => m[0]).join(',')}`)).json()

  await rpc('surfnet_setAccount', [address, { lamports: 10_000_000_000 }])
  const stranger = Keypair.generate().publicKey.toBase58()
  for (const [mint, usd, approve] of MESS) {
    const p = prices[mint]
    if (usd > 0 && !p) throw new Error(`No Jupiter price for ${mint}`)
    const amount = usd > 0 ? Math.round((usd / p.usdPrice) * 10 ** p.decimals) : 0
    const update = { amount, ...(approve ? { delegate: stranger, delegatedAmount: amount } : {}) }
    await rpc('surfnet_setTokenAccount', [address, mint, update, TOKEN])
    console.log(`  ${mint.slice(0, 4)}…  $${usd}${approve ? '  (approved to a stranger)' : ''}`)
  }
  console.log(`\n${created ? 'Created' : 'Topped up'} ${address} with 10 fake SOL on the fork.`)
  if (created) console.log(`Secret key saved to ${FILE}`)
}

main().catch((e) => {
  console.error(e.message)
  process.exit(1)
})
