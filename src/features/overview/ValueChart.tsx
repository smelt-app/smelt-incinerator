import { useMemo, useState } from 'react'
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { LineChart } from 'lucide-react'
import { combinedSeries, useSnapshots } from '../../store/snapshots'
import { formatFiat } from '../../lib/format'
import { EmptyState, Segmented } from '../../components/ui'

const RANGES = { '24h': 864e5, '7d': 7 * 864e5, '30d': 30 * 864e5, all: Infinity } as const
type Range = keyof typeof RANGES

/** Value history from this app's own scans. No synthesised history. */
export function ValueChart({ wallets }: { wallets: string[] }) {
  const [range, setRange] = useState<Range>('7d')
  const [now] = useState(() => Date.now())
  const points = useSnapshots((s) => s.points)
  const key = wallets.join(',')
  const series = useMemo(() => {
    const since = RANGES[range] === Infinity ? 0 : now - RANGES[range]
    return combinedSeries(points, new Set(wallets), since)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, key, range, now])

  const first = series[0]?.usd
  const last = series.at(-1)?.usd
  const change = first != null && last != null && first > 0 ? ((last - first) / first) * 100 : null

  return (
    <div className="panel flex h-full flex-col">
      <div className="flex items-center justify-between gap-3 px-4 pt-3.5">
        <div>
          <div className="text-sm font-medium">Portfolio value</div>
          <div className="mt-0.5 text-xs text-faint">
            {change != null && series.length > 1 ? (
              <span className={change >= 0 ? 'text-ok' : 'text-danger'}>
                {change >= 0 ? '+' : ''}
                {change.toFixed(2)}% over this range
              </span>
            ) : (
              'Recorded from your scans'
            )}
          </div>
        </div>
        <Segmented size="sm" value={range} onChange={setRange} options={(Object.keys(RANGES) as Range[]).map((r) => ({ value: r, label: r === 'all' ? 'All' : r }))} />
      </div>
      {series.length < 2 ? (
        <EmptyState
          className="flex-1 py-10"
          icon={<LineChart size={16} />}
          title="History builds as you use the app"
          body="Each scan records your portfolio value in this browser. There is no free source of past wallet values, so the chart starts from your first scan rather than showing made-up history."
        />
      ) : (
        <div className="h-56 flex-1 px-1 pb-2 pt-4">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={series} margin={{ top: 4, right: 12, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="valueFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.16} />
                  <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis
                dataKey="at"
                type="number"
                domain={['dataMin', 'dataMax']}
                tickFormatter={(t: number) => new Date(t).toLocaleDateString('en-US', range === '24h' ? { hour: '2-digit' } : { month: 'short', day: 'numeric' })}
                tick={{ fill: 'var(--faint)', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                minTickGap={40}
              />
              <YAxis
                width={56}
                tickFormatter={(v: number) => formatFiat(v, { compact: true })}
                tick={{ fill: 'var(--faint)', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                domain={['auto', 'auto']}
              />
              <Tooltip
                cursor={{ stroke: 'var(--line-strong)' }}
                contentStyle={{ background: 'var(--raised)', border: '1px solid var(--line-strong)', borderRadius: 8, fontSize: 12 }}
                labelStyle={{ color: 'var(--muted)' }}
                labelFormatter={(t) => new Date(Number(t)).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                formatter={(v) => [formatFiat(Number(v)), 'Value']}
              />
              <Area type="monotone" dataKey="usd" stroke="var(--accent)" strokeWidth={1.5} fill="url(#valueFill)" dot={false} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}
