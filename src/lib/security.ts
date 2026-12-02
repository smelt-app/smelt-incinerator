import type { JupToken } from './jupiter'
import type { TokenAccountEntry } from './types'

export type Severity = 'high' | 'medium' | 'low'

export type FindingKind =
  | 'delegate'
  | 'permanent-delegate'
  | 'suspicious'
  | 'freeze-authority'
  | 'mint-authority'
  | 'transfer-hook'
  | 'frozen'
  | 'close-authority'
  | 'transfer-fee'
  | 'unknown-token'

export interface Finding {
  id: string
  wallet: string
  account: string
  mint: string
  label: string
  kind: FindingKind
  severity: Severity
  title: string
  /** One or two sentences, no jargon. */
  explain: string
  action: 'revoke' | 'burn' | null
}

const SCAM_PATTERN = /(https?:|www\.|\.(com|io|xyz|app|net|org|gift|site|top|fun)\b|claim|airdrop|visit|reward|voucher|bonus|free\s)/i

export function looksLikeScam(name: string | undefined, symbol: string | undefined): boolean {
  return SCAM_PATTERN.test(`${name ?? ''} ${symbol ?? ''}`)
}

function fmt(raw: bigint, decimals: number): string {
  const n = Number(raw) / 10 ** decimals
  return n.toLocaleString('en-US', { maximumFractionDigits: 4 })
}

/** Plain-language security findings for one token account. */
export function analyzeAccount(a: TokenAccountEntry, token: JupToken | undefined): Finding[] {
  const out: Finding[] = []
  const label = a.meta?.symbol || a.meta?.name || `${a.mint.slice(0, 4)}…${a.mint.slice(-4)}`
  const base = { wallet: a.owner, account: a.address, mint: a.mint, label }
  const verified = !!(a.meta?.verified || token?.isVerified)
  const fungible = a.assetClass === 'fungible'
  const holds = a.amountRaw > 0n

  if (a.delegate && a.delegatedAmount > 0n) {
    const unlimited = a.delegatedAmount >= a.amountRaw && a.amountRaw > 0n
    out.push({
      ...base,
      id: `${a.address}:delegate`,
      kind: 'delegate',
      severity: holds ? 'high' : 'medium',
      title: `Approval lets another address spend your ${label}`,
      explain: `Address ${a.delegate.slice(0, 4)}…${a.delegate.slice(-4)} can move ${unlimited ? 'your entire balance' : `up to ${fmt(a.delegatedAmount, a.decimals)}`} of ${label} without asking you. Revoke it unless you set it up on purpose.`,
      action: 'revoke',
    })
  }

  if (a.mintExtensions.includes('PermanentDelegate') && holds) {
    out.push({
      ...base,
      id: `${a.address}:permdel`,
      kind: 'permanent-delegate',
      severity: verified ? 'medium' : 'high',
      title: `The issuer of ${label} can take these tokens back`,
      explain: 'This token has a permanent delegate: its issuer can move or burn your balance at any time, and you cannot revoke it.',
      action: null,
    })
  }

  const scamName = looksLikeScam(a.meta?.name, a.meta?.symbol)
  if (holds && (token?.audit?.isSus || (scamName && !verified))) {
    out.push({
      ...base,
      id: `${a.address}:sus`,
      kind: 'suspicious',
      severity: 'high',
      title: `${label} looks like a scam airdrop`,
      explain: scamName
        ? "Its name contains a link or a 'claim' message, a common phishing trick. Don't visit the link or try to sell it; burning it is safe."
        : 'Jupiter flags this token as suspicious. Avoid interacting with it; burning it is safe.',
      action: 'burn',
    })
  }

  if (a.frozen && a.assetClass !== 'pnft') {
    out.push({
      ...base,
      id: `${a.address}:frozen`,
      kind: 'frozen',
      severity: 'medium',
      title: `Your ${label} balance is frozen`,
      explain: 'The issuer froze this account. You cannot send, sell, burn or close it until they unfreeze it.',
      action: null,
    })
  }

  if (a.closeAuthority && a.closeAuthority !== a.owner) {
    out.push({
      ...base,
      id: `${a.address}:closeauth`,
      kind: 'close-authority',
      severity: 'medium',
      title: `Someone else controls closing this ${label} account`,
      explain: 'Another address holds the close authority, so it, not you, receives the rent when the account is closed.',
      action: null,
    })
  }

  if (fungible && holds && a.freezeAuthority && !a.frozen) {
    out.push({
      ...base,
      id: `${a.address}:freeze`,
      kind: 'freeze-authority',
      severity: verified ? 'low' : 'medium',
      title: `The issuer can freeze ${label}`,
      explain: verified
        ? 'Common for regulated tokens such as stablecoins: the issuer can freeze balances, for example to comply with law enforcement.'
        : 'The issuer can freeze your balance at any time, which would stop you selling or moving it. A frequent feature of rug pulls.',
      action: null,
    })
  }

  if (fungible && holds && a.mintAuthority && !verified) {
    out.push({
      ...base,
      id: `${a.address}:mint`,
      kind: 'mint-authority',
      severity: 'low',
      title: `${label} supply can still grow`,
      explain: 'The issuer can mint more tokens whenever they want, which can dilute the value of what you hold.',
      action: null,
    })
  }

  if (a.mintExtensions.includes('TransferHook') && holds) {
    out.push({
      ...base,
      id: `${a.address}:hook`,
      kind: 'transfer-hook',
      severity: verified ? 'low' : 'medium',
      title: `${label} runs custom code on every transfer`,
      explain: 'A transfer hook means the issuer’s program runs whenever this token moves. It can block or tax transfers.',
      action: null,
    })
  }

  if (a.withheldAmount > 0n || (a.mintExtensions.includes('TransferFeeConfig') && holds)) {
    out.push({
      ...base,
      id: `${a.address}:fee`,
      kind: 'transfer-fee',
      severity: 'low',
      title: `${label} charges a fee on transfers`,
      explain: 'Part of every transfer of this token is withheld as a fee set by the issuer.',
      action: null,
    })
  }

  if (fungible && holds && !verified && a.priceUsd == null && !out.some((f) => f.kind === 'suspicious')) {
    out.push({
      ...base,
      id: `${a.address}:unknown`,
      kind: 'unknown-token',
      severity: 'low',
      title: `${label} is unknown and has no market price`,
      explain: 'It isn’t verified and has no tradable price. Unrequested tokens like this are often spam.',
      action: 'burn',
    })
  }

  return out
}

export const SEVERITY_RANK: Record<Severity, number> = { high: 3, medium: 2, low: 1 }

/** 0-100: starts at 100, high issues cost 20, medium 8, low 2. */
export function walletSecurityScore(findings: Finding[]): number {
  const cost = findings.reduce((s, f) => s + (f.severity === 'high' ? 20 : f.severity === 'medium' ? 8 : 2), 0)
  return Math.max(0, 100 - cost)
}
