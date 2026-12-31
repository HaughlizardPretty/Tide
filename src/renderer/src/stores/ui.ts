import { defineStore } from 'pinia'

export type ToastKind = 'info' | 'success' | 'error'

export interface Toast {
  id: number
  kind: ToastKind
  message: string
}

export const useUiStore = defineStore('ui', {
  state: () => ({
    addOpen: false,
    settingsOpen: false,
    pendingTorrentPath: null as string | null,
    toasts: [] as Toast[],
    toastSeq: 0
  }),
  actions: {
    openAdd(torrentPath?: string): void {
      if (torrentPath) this.pendingTorrentPath = torrentPath
      this.settingsOpen = false
      this.addOpen = true
    },
    closeAdd(): void {
      this.addOpen = false
      this.pendingTorrentPath = null
    },
    consumePendingTorrent(): string | null {
      const pending = this.pendingTorrentPath
      this.pendingTorrentPath = null
      return pending
    },
    openSettings(): void {
      this.addOpen = false
      this.settingsOpen = true
    },
    closeSettings(): void {
      this.settingsOpen = false
    },
    toast(message: string, kind: ToastKind = 'info', duration = 3800): number {
      const id = ++this.toastSeq
      this.toasts.push({ id, kind, message })
      if (this.toasts.length > 4) this.toasts.shift()
      if (duration > 0 && typeof window !== 'undefined') {
        window.setTimeout(() => this.dismissToast(id), duration)
      }
      return id
    },
    dismissToast(id: number): void {
      this.toasts = this.toasts.filter((toast) => toast.id !== id)
    }
  }
})
