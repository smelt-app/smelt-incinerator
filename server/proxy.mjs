// Server-side API for the app. No dependencies.
//
//   POST /api/rpc        -> RPC_URL, or the cluster's public RPC (JSON-RPC, method allowlist)
//   GET|POST /api/jup/*  -> Jupiter, with x-api-key when JUPITER_API_KEY is set
//   GET|POST /api/spr/svc/*  -> Helius Privacy Rings indexer + prover (/v1/spr), api-key added here
//   GET  /api/spr/policy/<network>.json -> the signed prover TEE policy (the SDK verifies its signature)
//   GET  /api/health     -> which upstreams are configured (no secrets)
//
// Why it exists: the public mainnet RPC refuses every request that carries a
// browser Origin header (HTTP 403), and keyed RPC/Jupiter URLs must not be
// bundled into the frontend. The proxy calls upstream with fresh headers, so
// neither problem reaches the browser.
//
// It never sees private keys: the browser only sends public JSON-RPC calls
// and already-signed transactions.
//
// Used two ways:
//   - mounted inside Vite (`npm run dev`, `npm run preview`) via vite.config.ts
//   - standalone (`npm run serve`): serves /api and the built app from dist/

import { createServer } from 'node:http'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PUBLIC_RPC = {
  'mainnet-beta': 'https://api.mainnet-beta.solana.com',
  devnet: 'https://api.devnet.solana.com',
}
const MAX_BODY = 1_000_000
const SPR_MAX_BODY = 4_000_000
const UPSTREAM_TIMEOUT_MS = 30_000
// Proofs are generated synchronously in the prover's enclave and can take a while.
const SPR_TIMEOUT_MS = 180_000
const HELIUS_HOST = { 'mainnet-beta': 'mainnet.helius-rpc.com', devnet: 'devnet.helius-rpc.com' }
const SPR_POLICY_URL = 'https://d3gbdb0egjwcw9.cloudfront.net/tee-policy'
// getProgramAccounts is only forwarded for the two Privacy Rings programs the SDK scans.
const GPA_PROGRAMS = new Set(['ring1GaLCuJnkUMVkX2JeZLTTX17wKsV4fZmPVzXANW', 'regy3WAeRXMYuMYxr5iK3Bf9Arr3PcxGxyzAddbiqDQ'])
const SPR_PATH = /^\/(attestation|health|proving-keys|prove\/[A-Za-z0-9_.-]+(\/(status|indexed))?|[A-Za-z]+)$/

// Only the methods this app (and web3.js / Umi under it) uses.
const RPC_METHODS = new Set([
  'getBalance', 'getTokenAccountsByOwner', 'getMultipleAccounts', 'getAccountInfo', 'getLatestBlockhash',
  'getRecentPrioritizationFees', 'simulateTransaction', 'sendTransaction', 'getSignatureStatuses',
  'getTransaction', 'getSignaturesForAddress', 'getBlockHeight', 'getVersion', 'getFeeForMessage',
  'getMinimumBalanceForRentExemption', 'getEpochInfo', 'getSlot', 'getGenesisHash', 'getHealth',
  'getProgramAccounts',
  'getAssetsByOwner', 'getAsset', 'getAssetProof', 'getAssets', 'getAssetProofs', 'getAssetBatch', 'getAssetProofBatch',
])

const JUP_PATH = /^\/(price\/v3|tokens\/v2\/(search|tag)|swap\/v1\/(quote|swap))$/

/** Reads a .env file into process.env without overriding real env vars. */
export function loadDotEnv(path) {
  if (!existsSync(path)) return
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}

export function resolveConfig(env = process.env) {
  const cluster = env.VITE_SOLANA_CLUSTER === 'devnet' ? 'devnet' : 'mainnet-beta'
  const jupiterKey = env.JUPITER_API_KEY ?? ''
  const heliusKey = env.HELIUS_API_KEY ?? ''
  const heliusRpc = heliusKey ? `https://${HELIUS_HOST[cluster]}/?api-key=${encodeURIComponent(heliusKey)}` : ''
  return {
    cluster,
    // The fallback follows the same cluster the frontend shows, so a devnet UI never talks to mainnet.
    rpcUrl: env.RPC_URL || heliusRpc || PUBLIC_RPC[cluster],
    rpcIsPublic: !env.RPC_URL && !heliusRpc,
    heliusKey,
    // Privacy Rings: one Helius /v1/spr base serves both the indexer and the prover.
    // SPR_URL=off turns Privacy Rings off (the mainnet fork: deposits there would never reach the real service).
    sprUrl: env.SPR_URL === 'off' ? '' : (env.SPR_URL || (heliusKey ? `https://${HELIUS_HOST[cluster]}/v1/spr` : '')).replace(/\/$/, ''),
    jupiterKey,
    // api.jup.ag needs a key; lite-api.jup.ag is the keyless, rate-limited tier.
    jupiterUrl: (env.JUPITER_URL || (jupiterKey ? 'https://api.jup.ag' : 'https://lite-api.jup.ag')).replace(/\/$/, ''),
    allowedOrigins: (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    // Extra Host names this server answers to (e.g. a LAN IP when running vite --host).
    allowedHosts: (env.ALLOWED_HOSTS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  }
}

function readBody(req, limit = MAX_BODY) {
  return new Promise((ok, fail) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > limit) {
        fail(Object.assign(new Error('Request body too large'), { status: 413 }))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => ok(Buffer.concat(chunks)))
    req.on('error', fail)
  })
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const MAX_BATCH = 100

/**
 * The Host header must name this server: loopback, or a host from ALLOWED_ORIGINS
 * or ALLOWED_HOSTS. That stops DNS rebinding (a page on evil.com re-pointed at
 * 127.0.0.1) from using the keyed RPC through a local server.
 */
function hostAllowed(req, config) {
  const host = String(req.headers.host ?? '').toLowerCase()
  const name = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0]
  if (LOOPBACK.has(name) || name.endsWith('.localhost')) return true
  if (config.allowedHosts.includes(name) || config.allowedHosts.includes(host)) return true
  return config.allowedOrigins.some((o) => {
    try {
      return new URL(o).host.toLowerCase() === host
    } catch {
      return false
    }
  })
}

/**
 * Same-origin requests and listed origins only, so other sites can't spend a keyed RPC.
 * Browsers always send Origin on POST, so a POST without one is a script, not this app.
 */
function originAllowed(req, allowed) {
  const origin = req.headers.origin
  if (!origin) return req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS'
  try {
    if (new URL(origin).host === req.headers.host) return true
  } catch {
    return false
  }
  return allowed.includes(origin)
}

async function upstream(url, init, timeoutMs = UPSTREAM_TIMEOUT_MS) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: ctrl.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function pipe(res, r, passHeader = () => false) {
  const headers = { 'content-type': r.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' }
  for (const [k, v] of r.headers) if (passHeader(k)) headers[k] = v
  res.writeHead(r.status, headers)
  res.end(Buffer.from(await r.arrayBuffer()))
}

// The prover's attested session (HPKE) rides on Spr-Tee* headers both ways; retry-after paces attestation.
const isSprHeader = (name) => name.toLowerCase().startsWith('spr-') || name.toLowerCase() === 'retry-after'

/** Connect-style middleware: handles /api/*, passes everything else to next(). */
export function createApiHandler(config) {
  config = { allowedHosts: [], ...config }
  const handle = async (req, res, next) => {
    let url
    try {
      url = new URL(req.url ?? '/', 'http://local')
    } catch {
      return sendJson(res, 400, { error: 'Bad request' })
    }
    if (!url.pathname.startsWith('/api/')) return next ? next() : sendJson(res, 404, { error: 'Not found' })

    if (!hostAllowed(req, config)) return sendJson(res, 403, { error: 'Host not allowed' })
    if (!originAllowed(req, config.allowedOrigins)) return sendJson(res, 403, { error: 'Origin not allowed' })
    const origin = req.headers.origin
    if (origin && config.allowedOrigins.includes(origin)) {
      res.setHeader('access-control-allow-origin', origin)
      res.setHeader('vary', 'origin')
      res.setHeader('access-control-allow-headers', 'content-type, spr-tee, spr-tee-enc, spr-tee-ciphertext')
      res.setHeader('access-control-expose-headers', 'spr-tee, retry-after')
      res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS')
    }
    if (req.method === 'OPTIONS') return res.writeHead(204).end()

    try {
      if (url.pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, cluster: config.cluster, rpc: config.rpcIsPublic ? 'public' : 'custom', jupiterKey: !!config.jupiterKey, spr: !!config.sprUrl })
      }

      if (url.pathname === '/api/rpc' && req.method === 'POST') {
        const raw = await readBody(req)
        let payload
        try {
          payload = JSON.parse(raw.toString('utf8'))
        } catch {
          return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
        }
        const calls = Array.isArray(payload) ? payload : [payload]
        if (calls.length > MAX_BATCH) return sendJson(res, 413, { jsonrpc: '2.0', id: null, error: { code: -32600, message: `At most ${MAX_BATCH} calls per batch` } })
        const refused = calls.find((c) => !RPC_METHODS.has(c?.method) || (c.method === 'getProgramAccounts' && !GPA_PROGRAMS.has(c.params?.[0])))
        if (refused) {
          return sendJson(res, 403, { jsonrpc: '2.0', id: refused?.id ?? null, error: { code: -32601, message: `Method not allowed by proxy: ${refused?.method}` } })
        }
        // Forward exactly what was checked, not the raw bytes.
        return pipe(res, await upstream(config.rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }))
      }

      if (url.pathname.startsWith('/api/jup/') && (req.method === 'GET' || req.method === 'POST')) {
        const path = url.pathname.slice('/api/jup'.length)
        if (!JUP_PATH.test(path)) return sendJson(res, 404, { error: 'Not proxied' })
        const headers = { 'content-type': 'application/json' }
        if (config.jupiterKey) headers['x-api-key'] = config.jupiterKey
        const body = req.method === 'POST' ? await readBody(req) : undefined
        return pipe(res, await upstream(`${config.jupiterUrl}${path}${url.search}`, { method: req.method, headers, body }))
      }

      const policy = /^\/api\/spr\/policy\/(mainnet|devnet)\.json$/.exec(url.pathname)
      if (policy && req.method === 'GET') {
        // Signed by Helius' release key; the SDK refuses it if the signature doesn't match its pin.
        return pipe(res, await upstream(`${SPR_POLICY_URL}/${policy[1]}.json`, { method: 'GET' }))
      }

      if (url.pathname.startsWith('/api/spr/svc/') && (req.method === 'GET' || req.method === 'POST')) {
        if (!config.sprUrl) return sendJson(res, 503, { error: 'Privacy Rings is not configured on this server (set HELIUS_API_KEY)' })
        const path = url.pathname.slice('/api/spr/svc'.length)
        if (!SPR_PATH.test(path)) return sendJson(res, 404, { error: 'Not proxied' })
        const target = new URL(`${config.sprUrl}${path}`)
        // Forward the query minus any client api-key, then add ours. The prover's request
        // encryption binds the path and query without api-key, so this stays valid.
        for (const [k, v] of url.searchParams) if (k !== 'api-key') target.searchParams.append(k, v)
        if (config.heliusKey) target.searchParams.set('api-key', config.heliusKey)
        const headers = { 'content-type': req.headers['content-type'] ?? 'application/json' }
        if (req.headers.accept) headers.accept = req.headers.accept
        for (const h of Object.keys(req.headers)) if (h.startsWith('spr-')) headers[h] = req.headers[h]
        const body = req.method === 'POST' ? await readBody(req, SPR_MAX_BODY) : undefined
        return pipe(res, await upstream(target.href, { method: req.method, headers, body }, SPR_TIMEOUT_MS), isSprHeader)
      }

      return sendJson(res, 404, { error: 'Not found' })
    } catch (e) {
      const status = typeof e?.status === 'number' ? e.status : e?.name === 'AbortError' ? 504 : 502
      return sendJson(res, status, { error: status === 504 ? 'Upstream timed out' : 'Upstream request failed' })
    }
  }
  // Nothing a request does may take the server down.
  return function apiHandler(req, res, next) {
    return handle(req, res, next).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: 'Server error' })
      else res.end()
    })
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
}

/** Serves the built app with an SPA fallback to index.html. */
function serveStatic(root, req, res) {
  let pathname
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://local').pathname)
  } catch {
    return sendJson(res, 400, { error: 'Bad request' })
  }
  let file = normalize(join(root, pathname))
  const base = root.endsWith(sep) ? root : root + sep
  if (file !== root && !file.startsWith(base)) return sendJson(res, 403, { error: 'Forbidden' })
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html')
  if (!existsSync(file)) return sendJson(res, 404, { error: 'Build the app first: npm run build' })
  const immutable = file.includes(`${join(root, 'assets')}`)
  res.writeHead(200, {
    'content-type': MIME[extname(file)] ?? 'application/octet-stream',
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  })
  createReadStream(file).pipe(res)
}

// Standalone: `node server/proxy.mjs`
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const projectRoot = fileURLToPath(new URL('..', import.meta.url))
  loadDotEnv(join(projectRoot, '.env'))
  const config = resolveConfig()
  const handler = createApiHandler(config)
  const dist = join(projectRoot, 'dist')
  const port = Number(process.env.PORT ?? process.env.PROXY_PORT ?? 8787)
  const host = process.env.HOST ?? process.env.PROXY_HOST ?? '127.0.0.1'
  createServer((req, res) => handler(req, res, () => serveStatic(dist, req, res))).listen(port, host, () => {
    console.log(`Smelt on http://${host}:${port}  (cluster: ${config.cluster}, rpc: ${config.rpcIsPublic ? 'public' : 'custom'}, jupiter key: ${config.jupiterKey ? 'set' : 'none'}, privacy rings: ${config.sprUrl ? 'on' : 'off'})`)
  })
}
