import type { WalletView } from '../../hooks/usePortfolio'

/** Compact wallet filter for pages that act on all signing wallets by default. */
export function WalletFilter({ views, value, onChange, allLabel = 'All signing wallets' }: { views: WalletView[]; value: string; onChange: (v: string) => void; allLabel?: string }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="input h-8.5 w-auto min-w-48 cursor-pointer pr-8 text-[13px]"
      aria-label="Filter by wallet"
    >
      <option value="all">{allLabel}</option>
      {views.map((v) => (
        <option key={v.wallet.address} value={v.wallet.address}>
          {v.wallet.name}
        </option>
      ))}
    </select>
  )
}
