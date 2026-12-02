import { describe, expect, it } from 'vitest'
import { claimText, shareUrl } from './share'

describe('claimText', () => {
  it('mentions the handle and the confirmed amount', () => {
    const t = claimText({ kind: 'sweep', lamports: 123_456_789, usd: 25.5, items: 14, handle: 'smelt', url: 'https://smelt.example', cluster: 'mainnet-beta' })
    expect(t).toContain('@smelt')
    expect(t).toContain('0.1235 SOL')
    expect(t).toContain('$25.50')
    expect(t).toContain('14 things cleaned up')
    expect(t.endsWith('https://smelt.example')).toBe(true)
  })

  it('names the app instead of guessing a handle, and flags devnet', () => {
    const t = claimText({ kind: 'rent', lamports: 2_000_000, usd: null, handle: '', url: '', cluster: 'devnet' })
    expect(t).not.toContain('@')
    expect(t).toContain('with Smelt (devnet)')
  })

  it('never includes a wallet address', () => {
    const t = claimText({ kind: 'dust', lamports: 5, usd: 0, handle: 'x', url: '', cluster: 'mainnet-beta' })
    expect(t).not.toMatch(/[1-9A-HJ-NP-Za-km-z]{32,44}/)
  })
})

describe('shareUrl', () => {
  it('builds an X compose link', () => {
    expect(shareUrl('a b&c')).toBe('https://x.com/intent/post?text=a%20b%26c')
  })
})
