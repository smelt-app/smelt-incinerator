#!/usr/bin/env node
/**
 * Starts a local Surfpool validator that forks Solana mainnet: real mainnet
 * tokens, prices and programs (Jupiter included), but every transaction stays
 * on this machine and the SOL is fake.
 *
 *   npm run fork        then, in another terminal:   npm run dev:fork
 *
 * The datasource is Helius mainnet when HELIUS_API_KEY is in .env (fast, not
 * rate-limited), else the public mainnet RPC. The key goes to Surfpool through
 * an environment variable, never on the command line or in the output.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadDotEnv, resolveConfig } from '../server/proxy.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
loadDotEnv(join(root, '.env'))

const exe = process.platform === 'win32' ? 'surfpool.exe' : 'surfpool'
const bin = process.env.SURFPOOL_BIN || [join(homedir(), '.surfpool', 'bin', exe)].find(existsSync) || 'surfpool'
const datasource = resolveConfig({ ...process.env, VITE_SOLANA_CLUSTER: 'mainnet-beta', RPC_URL: '' })
const port = process.env.FORK_PORT || '8899'

console.log(`Mainnet fork on http://127.0.0.1:${port}  (datasource: ${datasource.rpcIsPublic ? 'public mainnet RPC' : 'Helius mainnet'})`)
const child = spawn(bin, ['start', '--port', port, '--ws-port', String(Number(port) + 1), '--no-tui', '--no-deploy', '--no-studio', '--yes'], {
  stdio: 'inherit',
  env: { ...process.env, SURFPOOL_DATASOURCE_RPC_URL: datasource.rpcUrl },
})
child.on('error', (e) => {
  console.error(`Couldn't start Surfpool (${bin}): ${e.message}. Install it from https://github.com/solana-foundation/surfpool/releases or set SURFPOOL_BIN.`)
  process.exit(1)
})
child.on('exit', (code) => process.exit(code ?? 0))
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig))
