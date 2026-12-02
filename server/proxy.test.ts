import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createApiHandler, resolveConfig } from './proxy.mjs'

let upstream: Server
let app: Server
let upstreamUrl = ''
let appUrl = ''
let lastUpstreamHeaders: IncomingHttpHeaders = {}
let lastUpstreamUrl = ''
let sprApp: Server
let sprUrl = ''

function listen(server: Server): Promise<string> {
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)))
}

beforeAll(async () => {
  upstream = createServer((req, res) => {
    lastUpstreamHeaders = req.headers
    lastUpstreamUrl = req.url ?? ''
    res.writeHead(200, { 'content-type': 'application/json', 'spr-tee': 'v1', 'set-cookie': 'nope=1' })
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 42 }))
  })
  upstreamUrl = await listen(upstream)
  const handler = createApiHandler(resolveConfig({ RPC_URL: upstreamUrl, ALLOWED_ORIGINS: 'https://allowed.example' }))
  app = createServer((req, res) => void handler(req, res))
  appUrl = await listen(app)
  const sprHandler = createApiHandler(resolveConfig({ RPC_URL: upstreamUrl, SPR_URL: `${upstreamUrl}/v1/spr`, HELIUS_API_KEY: 'server-key' }))
  sprApp = createServer((req, res) => void sprHandler(req, res))
  sprUrl = await listen(sprApp)
})

afterAll(() => {
  upstream.close()
  app.close()
  sprApp.close()
})

const rpc = (body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${appUrl}/api/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', origin: appUrl, ...headers }, body: JSON.stringify(body) })

describe('proxy config', () => {
  it('falls back to the public RPC of the configured cluster', () => {
    expect(resolveConfig({}).rpcUrl).toBe('https://api.mainnet-beta.solana.com')
    expect(resolveConfig({ VITE_SOLANA_CLUSTER: 'devnet' }).rpcUrl).toBe('https://api.devnet.solana.com')
    expect(resolveConfig({}).rpcIsPublic).toBe(true)
    expect(resolveConfig({ RPC_URL: 'https://x' }).rpcIsPublic).toBe(false)
  })
  it('uses the keyless Jupiter host without a key', () => {
    expect(resolveConfig({}).jupiterUrl).toBe('https://lite-api.jup.ag')
    expect(resolveConfig({ JUPITER_API_KEY: 'k' }).jupiterUrl).toBe('https://api.jup.ag')
  })
  it('derives the RPC and Privacy Rings base from a Helius key', () => {
    const c = resolveConfig({ VITE_SOLANA_CLUSTER: 'devnet', HELIUS_API_KEY: 'k' })
    expect(c.rpcUrl).toBe('https://devnet.helius-rpc.com/?api-key=k')
    expect(c.rpcIsPublic).toBe(false)
    expect(c.sprUrl).toBe('https://devnet.helius-rpc.com/v1/spr')
    expect(resolveConfig({}).sprUrl).toBe('')
  })
})

describe('proxy handler', () => {
  it('forwards allowed methods without the browser Origin', async () => {
    const res = await rpc({ jsonrpc: '2.0', id: 1, method: 'getSlot' }, { origin: appUrl })
    expect(res.status).toBe(200)
    expect((await res.json()).result).toBe(42)
    expect(lastUpstreamHeaders.origin).toBeUndefined()
  })
  it('refuses methods outside the allowlist, including inside batches', async () => {
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'requestAirdrop' })).status).toBe(403)
    expect((await rpc([{ jsonrpc: '2.0', id: 1, method: 'getSlot' }, { jsonrpc: '2.0', id: 2, method: 'getProgramAccounts' }])).status).toBe(403)
  })
  it('refuses foreign origins and allows listed ones', async () => {
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'getSlot' }, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'getSlot' }, { origin: 'https://allowed.example' })).status).toBe(200)
  })
  it('rejects malformed JSON and unknown paths', async () => {
    const bad = await fetch(`${appUrl}/api/rpc`, { method: 'POST', headers: { origin: appUrl }, body: '{nope' })
    expect(bad.status).toBe(400)
    expect((await fetch(`${appUrl}/api/jup/anything`)).status).toBe(404)
  })
  it('reports health without secrets', async () => {
    const h = await (await fetch(`${appUrl}/api/health`)).json()
    expect(h).toEqual({ ok: true, cluster: 'mainnet-beta', rpc: 'custom', jupiterKey: false, spr: false })
  })
  it('forwards getProgramAccounts only for the Privacy Rings programs', async () => {
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'getProgramAccounts', params: ['ring1GaLCuJnkUMVkX2JeZLTTX17wKsV4fZmPVzXANW'] })).status).toBe(200)
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'getProgramAccounts', params: ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'] })).status).toBe(403)
  })
})

describe('privacy rings proxy', () => {
  it('returns 503 when no Helius key is configured', async () => {
    expect((await fetch(`${appUrl}/api/spr/svc/attestation`)).status).toBe(503)
  })
  it('adds the server key, drops a client key and keeps the path', async () => {
    const res = await fetch(`${sprUrl}/api/spr/svc/prove/transfer_2x2/status?id=7&api-key=client`, { method: 'GET' })
    expect(res.status).toBe(200)
    const u = new URL(lastUpstreamUrl, 'http://x')
    expect(u.pathname).toBe('/v1/spr/prove/transfer_2x2/status')
    expect(u.searchParams.get('id')).toBe('7')
    expect(u.searchParams.getAll('api-key')).toEqual(['server-key'])
  })
  it('forwards indexer JSON-RPC methods and refuses odd paths', async () => {
    const ok = await fetch(`${sprUrl}/api/spr/svc/getShieldedTransactionsByTags`, { method: 'POST', headers: { origin: sprUrl }, body: '{}' })
    expect(ok.status).toBe(200)
    expect(new URL(lastUpstreamUrl, 'http://x').pathname).toBe('/v1/spr/getShieldedTransactionsByTags')
    expect((await fetch(`${sprUrl}/api/spr/svc/../../etc`)).status).toBe(404)
    expect((await fetch(`${sprUrl}/api/spr/svc/a/b/c`)).status).toBe(404)
    for (const path of ['attestation', 'health', 'proving-keys', 'prove/transfer_2x2/indexed']) expect((await fetch(`${sprUrl}/api/spr/svc/${path}`)).status).toBe(200)
  })
  it('passes the prover session headers both ways, and nothing else', async () => {
    const res = await fetch(`${sprUrl}/api/spr/svc/prove/k`, { method: 'POST', headers: { origin: sprUrl, 'spr-tee': 'v1', 'spr-tee-enc': 'abc', cookie: 'secret=1' }, body: 'x' })
    expect(lastUpstreamHeaders['spr-tee']).toBe('v1')
    expect(lastUpstreamHeaders['spr-tee-enc']).toBe('abc')
    expect(lastUpstreamHeaders.cookie).toBeUndefined()
    expect(res.headers.get('spr-tee')).toBe('v1')
    expect(res.headers.get('set-cookie')).toBeNull()
  })
  it('reports Privacy Rings in health', async () => {
    expect((await (await fetch(`${sprUrl}/api/health`)).json()).spr).toBe(true)
  })
})

describe('proxy hardening', () => {
  it('refuses a POST with no Origin (a script, not the app)', async () => {
    const res = await fetch(`${appUrl}/api/rpc`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getBalance', params: [] }) })
    expect(res.status).toBe(403)
  })

  it('refuses a rebound Host (DNS rebinding) and oversized batches', async () => {
    const { request } = await import('node:http')
    const status = await new Promise<number>((ok) => {
      const u = new URL(`${appUrl}/api/health`)
      request({ host: u.hostname, port: u.port, path: u.pathname, headers: { host: 'evil.example' } }, (r) => ok(r.statusCode ?? 0)).end()
    })
    expect(status).toBe(403)
    const batch = Array.from({ length: 101 }, (_, i) => ({ jsonrpc: '2.0', id: i, method: 'getBalance', params: [] }))
    expect((await rpc(batch)).status).toBe(413)
  })

  it('survives requests that used to crash it', async () => {
    const { request } = await import('node:http')
    const u = new URL(appUrl)
    const status = await new Promise<number>((ok) => request({ host: u.hostname, port: u.port, path: '//' }, (r) => ok(r.statusCode ?? 0)).end())
    expect(status).toBeGreaterThanOrEqual(400)
    expect((await fetch(`${appUrl}/api/health`)).status).toBe(200)
  })
})
