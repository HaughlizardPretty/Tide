import { defineStore } from 'pinia'
import type {
  AddTorrentResult,
  BackendEvent,
  BridgeStatus,
  EngineEnvelope,
  EngineInfo,
  EngineStats,
  RecheckResult,
  RemovedResult,
  TideSettings,
  TideSnapshot,
  TorrentTask
} from '@shared/types'
import { countTasks, filterTasks, FILTER_LABELS, type TaskFilter } from '@/lib/filter'

const HISTORY_LENGTH = 56

function emptyHistory(): number[] {
  return Array.from({ length: HISTORY_LENGTH }, () => 0)
}

function nextHistory(history: number[], value: number): number[] {
  const safe = Number.isFinite(value) && value > 0 ? value : 0
  return [...history.slice(-(HISTORY_LENGTH - 1)), safe]
}

let subscribed = false
let eventVersion = 0
let initPromise: Promise<void> | null = null

export const useTideStore = defineStore('tide', {
  state: () => ({
    envelope: null as EngineEnvelope | null,
    historyDown: emptyHistory(),
    historyUp: emptyHistory(),
    filter: 'all' as TaskFilter,
    query: '',
    selectedId: null as string | null
  }),
  getters: {
    status(state): BridgeStatus {
      return state.envelope?.status ?? 'starting'
    },
    engineError(state): string | null {
      return state.envelope?.error ?? null
    },
    engine(state): EngineInfo | null {
      return state.envelope?.engine ?? null
    },
    snapshot(state): TideSnapshot | null {
      return state.envelope?.snapshot ?? null
    },
    stats(state): EngineStats | null {
      return state.envelope?.snapshot?.stats ?? null
    },
    settings(state): TideSettings | null {
      return state.envelope?.snapshot?.settings ?? null
    },
    torrents(state): TorrentTask[] {
      return state.envelope?.snapshot?.torrents ?? []
    },
    counts(state): Record<TaskFilter, number> {
      return countTasks(state.envelope?.snapshot?.torrents ?? [])
    },
    visibleTorrents(state): TorrentTask[] {
      return filterTasks(
        state.envelope?.snapshot?.torrents ?? [],
        state.filter,
        state.query
      )
    },
    selectedTask(state): TorrentTask | null {
      const list = state.envelope?.snapshot?.torrents ?? []
      return list.find((task) => task.id === state.selectedId) ?? null
    },
    filterTitle(state): string {
      return FILTER_LABELS[state.filter] ?? '全部任务'
    },
    isFiltered(state): boolean {
      return state.filter !== 'all' || state.query.trim().length > 0
    }
  },
  actions: {
    async init(): Promise<void> {
      if (initPromise) return initPromise
      initPromise = (async () => {
        if (!subscribed && typeof window !== 'undefined' && window.tide) {
          subscribed = true
          window.tide.engine.onEvent((event) => this.applyEvent(event))
        }
        const before = eventVersion
        try {
          const envelope = await window.tide.engine.getEnvelope()
          if (eventVersion === before || !this.envelope) {
            this.applyEnvelope(envelope, false)
          }
        } catch (error) {
          if (!this.envelope) {
            this.envelope = {
              status: 'failed',
              error: error instanceof Error ? error.message : '无法连接到下载引擎',
              engine: null,
              snapshot: null
            }
          }
        }
      })()
      try {
        await initPromise
      } finally {
        initPromise = null
      }
    },
    applyEvent(event: BackendEvent): void {
      eventVersion += 1
      this.applyEnvelope(event.envelope, event.type === 'state')
    },
    applyEnvelope(envelope: EngineEnvelope, recordHistory = false): void {
      this.envelope = envelope
      const snapshot = envelope.snapshot
      if (snapshot && recordHistory) {
        this.historyDown = nextHistory(this.historyDown, snapshot.stats.download_rate)
        this.historyUp = nextHistory(this.historyUp, snapshot.stats.upload_rate)
      }
      if (this.selectedId && snapshot && !snapshot.torrents.some((task) => task.id === this.selectedId)) {
        this.selectedId = null
      }
    },
    setFilter(filter: TaskFilter): void {
      this.filter = filter
    },
    select(id: string): void {
      this.selectedId = id
    },
    closeDrawer(): void {
      this.selectedId = null
    },
    async addMagnet(uri: string, savePath?: string): Promise<AddTorrentResult> {
      const result = await window.tide.torrents.addMagnet(uri, savePath)
      this.query = ''
      this.filter = 'all'
      this.selectedId = result.id
      return result
    },
    async addTorrentFile(torrentPath: string, savePath?: string): Promise<AddTorrentResult> {
      const result = await window.tide.torrents.addTorrentFile(torrentPath, savePath)
      this.query = ''
      this.filter = 'all'
      this.selectedId = result.id
      return result
    },
    async pause(id: string) {
      return window.tide.torrents.pause(id)
    },
    async resume(id: string) {
      return window.tide.torrents.resume(id)
    },
    async recheck(id: string): Promise<RecheckResult> {
      return window.tide.torrents.recheck(id)
    },
    async remove(id: string, deleteFiles: boolean): Promise<RemovedResult> {
      const result = await window.tide.torrents.remove(id, deleteFiles)
      if (this.selectedId === id) this.selectedId = null
      return result
    },
    async updateSettings(patch: Partial<TideSettings>): Promise<TideSnapshot> {
      const snapshot = await window.tide.settings.update(patch)
      const current = this.envelope
      this.applyEnvelope(
        {
          status: current?.status ?? 'ready',
          error: current?.error ?? null,
          engine: current?.engine ?? null,
          snapshot
        },
        false
      )
      return snapshot
    }
  }
})
