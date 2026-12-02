import { CheckCircle2, Info, X, XCircle } from 'lucide-react'
import { useToasts } from './toast'
import { cx } from './cx'

export function Toaster() {
  const { toasts, dismiss } = useToasts()
  return (
    <div className="pointer-events-none fixed bottom-20 right-4 z-[60] flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2 lg:bottom-5" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="pointer-events-auto flex animate-rise items-start gap-3 rounded-lg border border-line-strong bg-raised px-3.5 py-3 shadow-xl shadow-black/40">
          <span className={cx('mt-0.5', t.tone === 'ok' ? 'text-ok' : t.tone === 'error' ? 'text-danger' : 'text-info')}>
            {t.tone === 'ok' ? <CheckCircle2 size={16} /> : t.tone === 'error' ? <XCircle size={16} /> : <Info size={16} />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-fg">{t.title}</div>
            {t.body && <div className="mt-0.5 text-xs leading-relaxed text-muted">{t.body}</div>}
          </div>
          <button onClick={() => dismiss(t.id)} className="text-faint hover:text-fg" aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}
