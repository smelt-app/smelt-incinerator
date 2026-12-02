import { describe, expect, it } from 'vitest'
import { iconCandidates, isSolMint, metaIcons, normalizeImageUrl } from './tokenIcon'

const CID = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'

describe('token icons', () => {
  it('makes ipfs:// and ar:// images loadable and drops junk', () => {
    expect(normalizeImageUrl(`ipfs://${CID}`)).toBe(`https://ipfs.io/ipfs/${CID}`)
    expect(normalizeImageUrl(`ipfs://ipfs/${CID}/logo.png`)).toBe(`https://ipfs.io/ipfs/${CID}/logo.png`)
    expect(normalizeImageUrl('ar://abc')).toBe('https://arweave.net/abc')
    expect(normalizeImageUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeImageUrl('  ')).toBeNull()
  })

  it('keeps the order, removes duplicates and adds backup IPFS gateways', () => {
    const cdn = `https://cdn.helius-rpc.com/cdn-cgi/image//https://ipfs.io/ipfs/${CID}`
    const pump = `https://pump.mypinata.cloud/ipfs/${CID}`
    const out = iconCandidates([cdn, pump, null, pump])
    expect(out.slice(0, 2)).toEqual([cdn, pump])
    expect(out).toContain(`https://dweb.link/ipfs/${CID}`)
    expect(new Set(out).size).toBe(out.length)
  })

  it('reads every image a token has, and knows SOL', () => {
    expect(metaIcons({ name: 'A', symbol: 'A', logo: 'https://a/1.png', logoAlt: ['https://a/2.png'], verified: false })).toEqual(['https://a/1.png', 'https://a/2.png'])
    expect(metaIcons(null)).toEqual([])
    expect(isSolMint('So11111111111111111111111111111111111111112')).toBe(true)
    expect(isSolMint('SOL')).toBe(true)
    expect(isSolMint('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')).toBe(false)
  })
})
