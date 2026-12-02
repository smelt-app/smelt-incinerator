import { Image as ImageIcon } from 'lucide-react'
import { Badge, Checkbox, EmptyState } from '../../components/ui'
import { cx } from '../../components/cx'

/** Selectable grid of compressed NFTs (burn only; they hold no rent). */
export function CnftList({
  cnfts,
  selected,
  onChange,
  names,
  das,
}: {
  cnfts: { id: string; owner: string; name: string; image: string | null }[]
  selected: Set<string>
  onChange: (s: Set<string>) => void
  names: Map<string, string>
  das: boolean
}) {
  if (!das) {
    return (
      <div className="panel">
        <EmptyState icon={<ImageIcon size={16} />} title="Compressed NFTs need a DAS RPC" body="Your RPC doesn't support the DAS API, so compressed NFTs can't be listed or burned. Add a DAS-capable RPC (for example Helius) in Settings." />
      </div>
    )
  }
  if (!cnfts.length) return <div className="panel"><EmptyState icon={<ImageIcon size={16} />} title="No compressed NFTs" body="None of the selected wallets hold compressed NFTs." /></div>
  const allOn = cnfts.every((c) => selected.has(c.id))
  return (
    <div className="panel">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5 text-xs text-muted">
        <label className="flex cursor-pointer items-center gap-2">
          <Checkbox
            checked={allOn ? true : cnfts.some((c) => selected.has(c.id)) ? 'indeterminate' : false}
            onChange={() => {
              const next = new Set(selected)
              cnfts.forEach((c) => (allOn ? next.delete(c.id) : next.add(c.id)))
              onChange(next)
            }}
            label="Select all compressed NFTs"
          />
          Select all
        </label>
        <span>Compressed NFTs hold no rent; burning only removes them.</span>
      </div>
      <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3 lg:grid-cols-4">
        {cnfts.map((c) => {
          const on = selected.has(c.id)
          return (
            <button
              key={c.id}
              onClick={() => {
                const next = new Set(selected)
                if (on) next.delete(c.id)
                else next.add(c.id)
                onChange(next)
              }}
              className={cx('overflow-hidden rounded-md border text-left transition', on ? 'border-accent/60 ring-1 ring-accent/30' : 'border-line hover:border-line-strong')}
            >
              <div className="relative aspect-square bg-raised">
                {c.image && <img src={c.image} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" />}
                <span className="pointer-events-none absolute left-2 top-2">
                  <Checkbox checked={on} onChange={() => undefined} label={`Select ${c.name}`} />
                </span>
              </div>
              <div className="px-2.5 py-2">
                <div className="truncate text-xs">{c.name}</div>
                <div className="flex items-center justify-between text-2xs text-faint">
                  {names.get(c.owner) ?? ''}
                  <Badge>cNFT</Badge>
                </div>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}
