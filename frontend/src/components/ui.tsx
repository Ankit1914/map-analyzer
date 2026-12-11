import { useEffect } from 'react'
import { Loader2 } from 'lucide-react'

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 p-8 text-sm muted">
      <Loader2 size={16} className="animate-spin" /> {label || 'Loading…'}
    </div>
  )
}

export function Modal({ title, onClose, children, width = 'max-w-lg' }: { title: string; onClose: () => void; children: React.ReactNode; width?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div className={`panel w-full ${width} max-h-[90vh] overflow-y-auto p-5 fade-in`} onClick={e => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-sm font-semibold">{title}</h3>
          <button className="btn btn-ghost px-2 py-1" onClick={onClose}>✕</button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  if (!message) return null
  return (
    <div className="panel-2 mb-3 flex items-center gap-3 border-rose-500/30 px-3 py-2 text-xs text-rose-300">
      <span className="flex-1">{message}</span>
      {onRetry && <button className="btn px-2 py-1 text-[11px]" onClick={onRetry}>Retry</button>}
    </div>
  )
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <div className="mt-1">{children}</div>
      {hint && <span className="mt-1 block text-[11px] muted">{hint}</span>}
    </label>
  )
}
