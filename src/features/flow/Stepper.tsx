import { Check } from 'lucide-react'
import { cx } from '../../components/cx'

export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="mb-7 flex items-center gap-2 overflow-x-auto pb-1 text-xs">
      {steps.map((s, i) => {
        const done = i < current
        const active = i === current
        return (
          <li key={s} className="flex shrink-0 items-center gap-2">
            <span
              className={cx(
                'flex size-5 items-center justify-center rounded-full border text-2xs font-medium transition-colors',
                done ? 'border-accent bg-accent text-accent-fg' : active ? 'border-accent text-accent' : 'border-line-strong text-faint',
              )}
            >
              {done ? <Check size={11} strokeWidth={3} /> : i + 1}
            </span>
            <span className={cx(active ? 'text-fg' : done ? 'text-muted' : 'text-faint')}>{s}</span>
            {i < steps.length - 1 && <span className={cx('h-px w-6 sm:w-10', done ? 'bg-accent/50' : 'bg-line')} />}
          </li>
        )
      })}
    </ol>
  )
}
