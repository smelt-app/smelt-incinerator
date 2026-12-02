import { create } from 'zustand'

type ToastTone = 'ok' | 'error' | 'info'
export interface Toast {
  id: string
  tone: ToastTone
  title: string
  body?: string
}

interface ToastStore {
  toasts: Toast[]
  push: (t: Omit<Toast, 'id'>) => void
  dismiss: (id: string) => void
}

export const useToasts = create<ToastStore>()((set, get) => ({
  toasts: [],
  push: (t) => {
    const id = crypto.randomUUID()
    set({ toasts: [...get().toasts.slice(-3), { ...t, id }] })
    setTimeout(() => get().dismiss(id), t.tone === 'error' ? 8000 : 4500)
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}))

export const toast = {
  ok: (title: string, body?: string) => useToasts.getState().push({ tone: 'ok', title, body }),
  error: (title: string, body?: string) => useToasts.getState().push({ tone: 'error', title, body }),
  info: (title: string, body?: string) => useToasts.getState().push({ tone: 'info', title, body }),
}
