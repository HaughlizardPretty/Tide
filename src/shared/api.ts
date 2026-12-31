import type {
  AddTorrentResult,
  BackendEvent,
  ControlResult,
  EngineEnvelope,
  RecheckResult,
  RemovedResult,
  TideSettings,
  TideSnapshot,
  TorrentFiles
} from './types'

/** The narrow surface exposed to the renderer by the preload script. */
export interface TideApi {
  windowControls: {
    minimize(): void
    toggleMaximize(): void
    close(): void
    isMaximized(): Promise<boolean>
    onMaximizedChange(callback: (maximized: boolean) => void): void
  }
  engine: {
    getEnvelope(): Promise<EngineEnvelope>
    onEvent(callback: (event: BackendEvent) => void): void
  }
  torrents: {
    addMagnet(uri: string, savePath?: string): Promise<AddTorrentResult>
    addTorrentFile(torrentPath: string, savePath?: string): Promise<AddTorrentResult>
    pause(id: string): Promise<ControlResult>
    resume(id: string): Promise<ControlResult>
    recheck(id: string): Promise<RecheckResult>
    remove(id: string, deleteFiles: boolean): Promise<RemovedResult>
    files(id: string): Promise<TorrentFiles>
  }
  settings: {
    update(patch: Partial<TideSettings>): Promise<TideSnapshot>
  }
  dialog: {
    pickTorrent(): Promise<string | null>
    pickDirectory(defaultPath?: string): Promise<string | null>
  }
  system: {
    openPath(path: string): Promise<void>
    copyText(text: string): Promise<void>
    readText(): Promise<string>
  }
  files: {
    getPathForFile(file: File): string
  }
}
