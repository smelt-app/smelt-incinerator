import type { TokenMeta } from './types'

export const WSOL = 'So11111111111111111111111111111111111111112'
/** Mints shown with the Solana logo instead of a fetched image. */
export const isSolMint = (mint: string | null | undefined) => mint === WSOL || mint === 'SOL'

// Public gateways tried in turn when an IPFS image will not load (pump.fun and most memecoins host there).
const IPFS_GATEWAYS = ['https://ipfs.io/ipfs/', 'https://dweb.link/ipfs/', 'https://gateway.pinata.cloud/ipfs/']

/** Makes a metadata image URL loadable in a browser: ipfs:// and ar:// become https gateways. */
export function normalizeImageUrl(raw: string | null | undefined): string | null {
  const u = raw?.trim()
  if (!u) return null
  if (/^ipfs:\/\//i.test(u)) return IPFS_GATEWAYS[0] + u.replace(/^ipfs:\/\/(ipfs\/)?/i, '')
  if (/^ar:\/\//i.test(u)) return 'https://arweave.net/' + u.slice(5)
  if (/^https?:\/\//i.test(u) || /^data:image\//i.test(u)) return u
  return null
}

/** The IPFS path (CID plus any file path) of a gateway URL, if it is one. */
function ipfsPath(u: string): string | null {
  const m = /\/ipfs\/([^?#]+)/i.exec(u) ?? /^https?:\/\/([a-z0-9]{46,})\.ipfs\.[^/]+\/?([^?#]*)/i.exec(u)
  if (!m) return null
  return m[2] !== undefined ? `${m[1]}${m[2] ? '/' + m[2] : ''}` : m[1]
}

/** Every URL worth trying for an icon, best first, without duplicates; IPFS images get backup gateways. */
export function iconCandidates(urls: (string | null | undefined)[]): string[] {
  const out: string[] = []
  const add = (u: string | null) => {
    if (u && !out.includes(u)) out.push(u)
  }
  const normalized = urls.map(normalizeImageUrl)
  for (const u of normalized) add(u)
  for (const u of normalized) {
    const p = u && !u.startsWith('https://cdn.helius-rpc.com/') ? ipfsPath(u) : null
    if (p) for (const g of IPFS_GATEWAYS) add(g + p)
  }
  return out
}

/** Icon URLs for a token, best first. */
export const metaIcons = (meta: TokenMeta | null | undefined) => (meta ? [meta.logo, ...(meta.logoAlt ?? [])] : [])
