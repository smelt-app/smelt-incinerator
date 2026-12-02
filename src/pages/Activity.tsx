import { useMemo, useState } from 'react'
import { Download, ExternalLink, History } from 'lucide-react'
import { useActivity } from '../store/activity'
import { useWallets } from '../store/wallets'
import { Badge, Button, EmptyState, PageHeader, Segmented } from '../components/ui'
import { downloadText, toCsv } from '../lib/csv'
import { ActivityDot } from '../features/activity/ActivityList'
import { ACTIVITY_LABEL } from '../features/activity/labels'
import { formatDateTime, formatSol, shortAddress } from '../lib/format'
import { EXPLORER_NAME, solscanTx } from '../config/env'
import type { ActivityType } from '../lib/types'

type TypeFilter = 'all' | 'cleanup' | 'burns' | 'closures' | 'rent' | 'dust' | 'privacy' | 'wallets' | 'failed'

const MATCH: Record<TypeFilter, (t: ActivityType, recovered: number, ok: boolean) => boolean> = {
  all: () => true,
  cleanup: (t) => t === 'cleanup',
  burns: (t) => t === 'token-burn' || t === 'nft-burn',
  closures: (t) => t === 'account-close',
  rent: (_t, r) => r > 0,
  dust: (t) => t === 'dust-conversion',
  privacy: (t) => t === 'privacy',
  wallets: (t) => t === 'wallet-connected' || t === 'wallet-removed',
  failed: (_t, _r, ok) => !ok,
}

const RANGES = { all: Infinity, '24h': 864e5, '7d': 7 * 864e5, '30d': 30 * 864e5 } as const

export default function Activity() {
  const entries = useActivity((s) => s.entries)
  const wallets = useWallets((s) => s.wallets)
  const [type, setType] = useState<TypeFilter>('all')
  const [wallet, setWallet] = useState('all')
  const [range, setRange] = useState<keyof typeof RANGES>('all')
  const [now] = useState(() => Date.now())
  const names = useMemo(() => new Map(wallets.map((w) => [w.address, w.name])), [wallets])

  const rows = useMemo(() => {
    const since = RANGES[range] === Infinity ? 0 : now - RANGES[range]
    return entries.filter((e) => e.at >= since && (wallet === 'all' || e.wallet === wallet) && MATCH[type](e.type, e.recoveredLamports, e.ok))
  }, [entries, type, wallet, range, now])

  const recovered = rows.reduce((s, e) => s + (e.ok ? e.recoveredLamports : 0), 0)
  const fees = rows.reduce((s, e) => s + e.feeLamports, 0)

  const exportCsv = () => {
    const csv = toCsv(
      ['date', 'type', 'action', 'detail', 'wallet', 'wallet_name', 'recovered_sol', 'fee_sol', 'status', 'signature'],
      rows.map((e) => [new Date(e.at).toISOString(), ACTIVITY_LABEL[e.type], e.title, e.detail, e.wallet, names.get(e.wallet) ?? '', e.recoveredLamports / 1e9, e.feeLamports / 1e9, e.ok ? 'confirmed' : 'failed', e.signature ?? '']),
    )
    downloadText(`smelt-activity-${new Date().toISOString().slice(0, 10)}.csv`, csv)
  }

  return (
    <div>
      <PageHeader
        title="Activity"
        description="Every confirmed action and wallet change made in this app, stored in this browser. Failed attempts are kept too, clearly marked."
        actions={
          <Button icon={<Download size={13} />} disabled={!rows.length} onClick={exportCsv}>
            Export CSV
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <select className="input h-8.5 w-auto min-w-44 text-[13px]" value={type} onChange={(e) => setType(e.target.value as TypeFilter)} aria-label="Filter by type">
          <option value="all">All types</option>
          <option value="cleanup">Cleanup & approvals</option>
          <option value="burns">Token & NFT burns</option>
          <option value="closures">Account closures</option>
          <option value="rent">Rent recovered</option>
          <option value="dust">Dust conversions</option>
          <option value="privacy">Privacy</option>
          <option value="wallets">Wallet changes</option>
          <option value="failed">Failed</option>
        </select>
        <select className="input h-8.5 w-auto min-w-44 text-[13px]" value={wallet} onChange={(e) => setWallet(e.target.value)} aria-label="Filter by wallet">
          <option value="all">All wallets</option>
          {wallets.map((w) => (
            <option key={w.address} value={w.address}>
              {w.name}
            </option>
          ))}
        </select>
        <Segmented size="sm" value={range} onChange={setRange} options={(Object.keys(RANGES) as (keyof typeof RANGES)[]).map((r) => ({ value: r, label: r === 'all' ? 'All time' : r }))} />
        <span className="ml-auto text-xs text-faint">
          <span className="num text-accent">{formatSol(recovered)} SOL</span> recovered · <span className="num">{formatSol(fees)}</span> in fees
        </span>
      </div>

      <div className="panel overflow-x-auto">
        {!rows.length ? (
          <EmptyState icon={<History size={16} />} title={entries.length ? 'No matching activity' : 'No activity yet'} body={entries.length ? 'Try a different filter.' : 'Confirmed cleanups, burns, closures, conversions and wallet changes will appear here.'} />
        ) : (
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-2xs uppercase tracking-wider text-faint">
                <th className="py-2.5 pl-4 font-medium">Action</th>
                <th className="py-2.5 font-medium">Type</th>
                <th className="py-2.5 font-medium">Wallet</th>
                <th className="py-2.5 font-medium">Date</th>
                <th className="py-2.5 text-right font-medium">Recovered</th>
                <th className="py-2.5 text-right font-medium">Fee</th>
                <th className="w-24 py-2.5 pr-4 text-right font-medium">Transaction</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} className="table-row">
                  <td className="max-w-80 py-2.5 pl-4">
                    <div className="flex items-center gap-2.5">
                      <ActivityDot e={e} />
                      <div className="min-w-0">
                        <div className="truncate text-[13px]">{e.title}</div>
                        {e.detail && <div className="truncate text-xs text-faint">{e.detail}</div>}
                      </div>
                    </div>
                  </td>
                  <td className="py-2.5">
                    <Badge tone={!e.ok ? 'danger' : e.recoveredLamports > 0 ? 'accent' : 'neutral'}>{ACTIVITY_LABEL[e.type]}</Badge>
                  </td>
                  <td className="py-2.5 text-xs text-muted">{names.get(e.wallet) ?? shortAddress(e.wallet)}</td>
                  <td className="py-2.5 text-xs text-muted">{formatDateTime(e.at)}</td>
                  <td className="num py-2.5 text-right text-[13px] text-accent">{e.recoveredLamports > 0 ? `+${formatSol(e.recoveredLamports)}` : <span className="text-faint">—</span>}</td>
                  <td className="num py-2.5 text-right text-xs text-muted">{e.feeLamports ? formatSol(e.feeLamports) : '—'}</td>
                  <td className="py-2.5 pr-4 text-right">
                    {e.signature ? (
                      <a href={solscanTx(e.signature)} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg">
                        {EXPLORER_NAME} <ExternalLink size={11} />
                      </a>
                    ) : (
                      <span className="text-xs text-faint">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
