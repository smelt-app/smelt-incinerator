import { useNavigate } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import type { WalletView } from '../../hooks/usePortfolio'
import { formatFiat, formatSol } from '../../lib/format'
import { Address, Skeleton, Tip } from '../../components/ui'
import { cx } from '../../components/cx'
import { KindIcon } from '../flow/ScopePicker'

/** Compact per-wallet breakdown. Rows open the wallet's own portfolio. */
export function WalletTable({ views }: { views: WalletView[] }) {
  const nav = useNavigate()
  return (
    <div className="panel overflow-x-auto">
      <table className="w-full min-w-[760px] text-sm">
        <thead>
          <tr className="border-b border-line text-left text-2xs uppercase tracking-wider text-faint">
            <th className="py-2.5 pl-4 font-medium">Wallet</th>
            <th className="py-2.5 text-right font-medium">SOL</th>
            <th className="py-2.5 text-right font-medium">Value</th>
            <th className="py-2.5 text-right font-medium">Tokens</th>
            <th className="py-2.5 text-right font-medium">NFTs</th>
            <th className="py-2.5 text-right font-medium">
              <Tip content="Rent in empty accounts that can be closed now.">
                <span className="cursor-help">Recoverable</span>
              </Tip>
            </th>
            <th className="py-2.5 text-right font-medium">Dust</th>
            <th className="w-8 pr-4" />
          </tr>
        </thead>
        <tbody>
          {views.map((v) => {
            const t = v.totals
            const cell = (content: React.ReactNode) =>
              v.scan ? content : v.error ? <span className="text-xs text-danger">—</span> : <Skeleton className="ml-auto h-4 w-12" />
            return (
              <tr key={v.wallet.address} className="table-row cursor-pointer" onClick={() => nav(`/wallets/${v.wallet.address}`)}>
                <td className="py-2.5 pl-4">
                  <div className="flex items-center gap-2.5">
                    <KindIcon kind={v.wallet.kind} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 truncate text-[13px]">
                        {v.wallet.name}
                        {v.wallet.group && <span className="text-2xs text-faint">{v.wallet.group}</span>}
                      </div>
                      <Address address={v.wallet.address} />
                    </div>
                  </div>
                </td>
                <td className="num py-2.5 text-right text-[13px]">{cell(formatSol(v.scan?.solLamports ?? 0))}</td>
                <td className="num py-2.5 text-right text-[13px]">{cell(formatFiat(v.valueUsd))}</td>
                <td className="num py-2.5 text-right text-[13px] text-muted">{cell(t?.tokenCount)}</td>
                <td className="num py-2.5 text-right text-[13px] text-muted">{cell((t?.nftCount ?? 0) + (t?.cnftCount ?? 0))}</td>
                <td className={cx('num py-2.5 text-right text-[13px]', t && t.recoverableNowLamports > 0 && 'text-accent')}>
                  {cell(formatSol(t?.recoverableNowLamports ?? 0))}
                </td>
                <td className="num py-2.5 text-right text-[13px] text-muted">{cell(formatFiat(t?.dustUsd ?? 0))}</td>
                <td className="pr-4 text-faint">
                  <ChevronRight size={14} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
