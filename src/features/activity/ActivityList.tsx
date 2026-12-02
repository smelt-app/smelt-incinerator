import { ExternalLink } from 'lucide-react'
import type { ActivityEntry } from '../../lib/types'
import { formatSol, shortAddress, timeAgo } from '../../lib/format'
import { EXPLORER_NAME, solscanTx } from '../../config/env'
import { cx } from '../../components/cx'

export function ActivityDot({ e }: { e: ActivityEntry }) {
  const c = !e.ok ? 'bg-danger' : e.recoveredLamports > 0 ? 'bg-accent' : e.type.startsWith('wallet') ? 'bg-info' : 'bg-muted'
  return <span className={cx('size-1.5 shrink-0 rounded-full', c)} />
}

/** Compact feed for the overview. */
export function ActivityList({ entries, names }: { entries: ActivityEntry[]; names: Map<string, string> }) {
  return (
    <ul className="divide-y divide-line">
      {entries.map((e) => (
        <li key={e.id} className="flex items-center gap-3 px-4 py-2.5">
          <ActivityDot e={e} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px]">{e.title}</div>
            <div className="truncate text-xs text-faint">
              {names.get(e.wallet) ?? shortAddress(e.wallet)} · {timeAgo(e.at)}
            </div>
          </div>
          {e.recoveredLamports > 0 && <span className="num text-xs text-accent">+{formatSol(e.recoveredLamports)}</span>}
          {e.signature && (
            <a href={solscanTx(e.signature)} target="_blank" rel="noreferrer noopener" className="text-faint hover:text-fg" aria-label={`View on ${EXPLORER_NAME}`}>
              <ExternalLink size={12} />
            </a>
          )}
        </li>
      ))}
    </ul>
  )
}
