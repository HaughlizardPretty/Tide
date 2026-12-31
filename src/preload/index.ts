import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { TideApi } from '../shared/api'
import type {
  AddTorrentResult,
  BackendEvent,
  ControlResult,
  EngineEnvelope,
  IpcResult,
  RecheckResult,
  RemovedResult,
  TideSettings,
  TideSnapshot,
  TorrentFiles
} from '../shared/types'

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  const result = (await ipcRenderer.invoke(channel, ...args)) as IpcResult<T>
  if (!result.ok) throw new Error(result.error?.message || '操作失败')
  return result.value
}

const api: TideApi = {
  windowControls: {
    minimize: () => ipcRenderer.send('tide:window-minimize'),
    toggleMaximize: () => ipcRenderer.send('tide:window-toggle-maximize'),
    close: () => ipcRenderer.send('tide:window-close'),
    isMaximized: () => invoke<boolean>('tide:window-is-maximized'),
    onMaximizedChange: (callback) => {
      ipcRenderer.on('tide:window-maximized', (_event, maximized: unknown) => callback(Boolean(maximized)))
    }
  },
  engine: {
    getEnvelope: () => invoke<EngineEnvelope>('tide:engine-envelope'),
    onEvent: (callback) => {
      ipcRenderer.on('tide:event', (_event, event: BackendEvent) => callback(event))
    }
  },
  torrents: {
    addMagnet: (uri: string, savePath?: string) =>
      invoke<AddTorrentResult>('tide:torrent-add-magnet', uri, savePath),
    addTorrentFile: (torrentPath: string, savePath?: string) =>
      invoke<AddTorrentResult>('tide:torrent-add-file', torrentPath, savePath),
    pause: (id: string) => invoke<ControlResult>('tide:torrent-pause', id),
    resume: (id: string) => invoke<ControlResult>('tide:torrent-resume', id),
    recheck: (id: string) => invoke<RecheckResult>('tide:torrent-recheck', id),
    remove: (id: string, deleteFiles: boolean) =>
      invoke<RemovedResult>('tide:torrent-remove', id, deleteFiles),
    files: (id: string) => invoke<TorrentFiles>('tide:torrent-files', id)
  },
  settings: {
    update: (patch: Partial<TideSettings>) => invoke<TideSnapshot>('tide:settings-update', patch)
  },
  dialog: {
    pickTorrent: () => invoke<string | null>('tide:dialog-pick-torrent'),
    pickDirectory: (defaultPath?: string) =>
      invoke<string | null>('tide:dialog-pick-directory', defaultPath)
  },
  system: {
    openPath: (path: string) => invoke<void>('tide:system-open-path', path),
    copyText: (text: string) => invoke<void>('tide:system-copy-text', text),
    readText: () => invoke<string>('tide:system-read-text')
  },
  files: {
    getPathForFile: (file: File) => webUtils.getPathForFile(file)
  }
}

contextBridge.exposeInMainWorld('tide', api)
