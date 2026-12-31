import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  screen,
  shell,
  Tray,
  type IpcMainInvokeEvent,
  type OpenDialogOptions
} from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BackendBridge, BackendRequestError } from './backend-bridge'
import { buildTrayTooltip } from './tray-tooltip'
import type {
  AddTorrentResult,
  BackendEvent,
  ControlResult,
  EngineEnvelope,
  IpcError,
  IpcResult,
  RecheckResult,
  RemovedResult,
  TideSettings,
  TideSnapshot,
  TorrentFiles
} from '../shared/types'

if (process.env.TIDE_USER_DATA_DIR) {
  const dir = resolve(process.env.TIDE_USER_DATA_DIR)
  mkdirSync(dir, { recursive: true })
  app.setPath('userData', dir)
}

const bridge = new BackendBridge()
let mainWindow: BrowserWindow | null = null
let quitting = false
let readyToQuit = false
let ipcRegistered = false
let tray: Tray | null = null
let trayTooltip = ''
let closePromptOpen = false

function numericEnv(name: string): number | null {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value > 0 ? Math.round(value) : null
}

function toIpcError(error: unknown): IpcError {
  if (error instanceof BackendRequestError) return { code: error.code, message: error.message }
  if (error instanceof Error) return { code: 'IPC_ERROR', message: error.message }
  return { code: 'IPC_ERROR', message: String(error) }
}

function handle<Args extends unknown[], T>(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: Args) => T | Promise<T>
): void {
  ipcMain.handle(channel, async (event, ...args: unknown[]): Promise<IpcResult<T>> => {
    try {
      return { ok: true, value: await handler(event, ...(args as Args)) }
    } catch (error) {
      return { ok: false, error: toIpcError(error) }
    }
  })
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new BackendRequestError('BAD_REQUEST', `${label}格式不正确`)
  }
  return value.trim()
}

function optionalString(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new BackendRequestError('BAD_REQUEST', `${label}格式不正确`)
  const trimmed = value.trim()
  return trimmed || undefined
}

function windowFromEvent(event: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender)
}

function registerIpc(): void {
  if (ipcRegistered) return
  ipcRegistered = true

  handle('tide:engine-envelope', (): EngineEnvelope => bridge.envelope())
  handle('tide:window-is-maximized', (event): boolean => windowFromEvent(event)?.isMaximized() ?? false)

  handle('tide:torrent-add-magnet', async (_event, uri: unknown, savePath: unknown): Promise<AddTorrentResult> => {
    const magnet = requireString(uri, '磁力链接')
    const destination = optionalString(savePath, '保存目录')
    return bridge.request<AddTorrentResult>('torrent.add', {
      uri: magnet,
      ...(destination ? { save_path: destination } : {})
    })
  })

  handle(
    'tide:torrent-add-file',
    async (_event, torrentPath: unknown, savePath: unknown): Promise<AddTorrentResult> => {
      const file = requireString(torrentPath, '种子文件路径')
      const destination = optionalString(savePath, '保存目录')
      return bridge.request<AddTorrentResult>('torrent.add', {
        torrent_path: file,
        ...(destination ? { save_path: destination } : {})
      })
    }
  )

  handle('tide:torrent-pause', async (_event, id: unknown): Promise<ControlResult> =>
    bridge.request<ControlResult>('torrent.pause', { id: requireString(id, '任务 ID') })
  )
  handle('tide:torrent-resume', async (_event, id: unknown): Promise<ControlResult> =>
    bridge.request<ControlResult>('torrent.resume', { id: requireString(id, '任务 ID') })
  )
  handle('tide:torrent-recheck', async (_event, id: unknown): Promise<RecheckResult> =>
    bridge.request<RecheckResult>('torrent.recheck', { id: requireString(id, '任务 ID') })
  )
  handle('tide:torrent-files', async (_event, id: unknown): Promise<TorrentFiles> =>
    bridge.request<TorrentFiles>('torrent.files', { id: requireString(id, '任务 ID') })
  )
  handle(
    'tide:torrent-remove',
    async (_event, id: unknown, deleteFiles: unknown): Promise<RemovedResult> => {
      if (typeof deleteFiles !== 'boolean') {
        throw new BackendRequestError('BAD_REQUEST', 'deleteFiles 必须是布尔值')
      }
      return bridge.request<RemovedResult>('torrent.remove', {
        id: requireString(id, '任务 ID'),
        delete_files: deleteFiles
      })
    }
  )

  handle('tide:settings-update', async (_event, patch: unknown): Promise<TideSnapshot> => {
    if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) {
      throw new BackendRequestError('INVALID_SETTING', '设置参数格式不正确')
    }
    return bridge.request<TideSnapshot>('settings.update', { patch: patch as Partial<TideSettings> })
  })

  handle('tide:dialog-pick-torrent', async (event): Promise<string | null> => {
    const options: OpenDialogOptions = {
      title: '选择种子文件',
      buttonLabel: '选择',
      properties: ['openFile'],
      filters: [
        { name: 'BitTorrent 种子文件', extensions: ['torrent'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    }
    const win = windowFromEvent(event)
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return result.canceled || result.filePaths.length === 0 ? null : (result.filePaths[0] ?? null)
  })

  handle('tide:dialog-pick-directory', async (event, defaultPath: unknown): Promise<string | null> => {
    const start = optionalString(defaultPath, '默认目录')
    const options: OpenDialogOptions = {
      title: '选择保存文件夹',
      buttonLabel: '选择此文件夹',
      properties: ['openDirectory', 'createDirectory'],
      ...(start ? { defaultPath: start } : {})
    }
    const win = windowFromEvent(event)
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return result.canceled || result.filePaths.length === 0 ? null : (result.filePaths[0] ?? null)
  })

  handle('tide:system-open-path', async (_event, rawPath: unknown): Promise<void> => {
    const target = requireString(rawPath, '路径')
    const errorMessage = await shell.openPath(target)
    if (errorMessage) {
      throw new BackendRequestError('OPEN_FAILED', `无法打开文件夹：${errorMessage}`)
    }
  })
  handle('tide:system-copy-text', async (_event, text: unknown): Promise<void> => {
    if (typeof text !== 'string' || !text.trim()) {
      throw new BackendRequestError('BAD_REQUEST', '没有可复制的文本')
    }
    clipboard.writeText(text)
  })
  handle('tide:system-read-text', async (): Promise<string> => clipboard.readText())

  ipcMain.on('tide:window-minimize', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
  })
  ipcMain.on('tide:window-toggle-maximize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  ipcMain.on('tide:window-close', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close()
  })
}

bridge.on('event', (event: BackendEvent) => {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('tide:event', event)
  }
  updateTrayTooltip(event.envelope.snapshot, event.envelope.status)
})

function resolveTrayIcon(): string {
  if (app.isPackaged) return join(process.resourcesPath, 'tray.ico')
  return join(__dirname, '../../build/icon.ico')
}

function updateTrayTooltip(snapshot: TideSnapshot | null, status: EngineEnvelope['status']): void {
  if (!tray) return
  trayTooltip = buildTrayTooltip(snapshot, status)
  tray.setToolTip(trayTooltip)
}

function showMainWindow(): void {
  if (quitting) return
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function createTray(): void {
  if (tray) return
  const iconPath = resolveTrayIcon()
  if (!existsSync(iconPath)) {
    console.error(`[tray] icon not found: ${iconPath}`)
    return
  }
  tray = new Tray(iconPath)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示 Tide', click: () => showMainWindow() },
      { type: 'separator' },
      { label: '退出 Tide（暂停全部任务）', click: () => app.quit() }
    ])
  )
  tray.on('click', () => showMainWindow())
  tray.on('double-click', () => showMainWindow())
  updateTrayTooltip(bridge.envelope().snapshot, bridge.envelope().status)
}

function promptToClose(win: BrowserWindow): void {
  if (closePromptOpen) return
  closePromptOpen = true
  void dialog
    .showMessageBox(win, {
      type: 'question',
      title: 'Tide',
      message: '要关闭 Tide 吗？',
      detail: '最小化到托盘会继续传输任务；直接关闭会先暂停所有任务，再退出 Tide。',
      buttons: ['最小化到托盘', '直接关闭'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    })
    .then(({ response }) => {
      if (response === 1) {
        if (!win.isDestroyed()) win.hide()
        app.quit()
      } else if (!win.isDestroyed()) {
        win.hide()
      }
    })
    .catch((error: unknown) => {
      console.error('[tray] close prompt failed', error)
    })
    .finally(() => {
      closePromptOpen = false
    })
}

function createWindow(): void {
  const workArea = screen.getPrimaryDisplay().workAreaSize
  const width = numericEnv('TIDE_WINDOW_WIDTH') ?? Math.min(1380, Math.max(980, workArea.width - 40))
  const height = numericEnv('TIDE_WINDOW_HEIGHT') ?? Math.min(880, Math.max(680, workArea.height - 40))

  const win = new BrowserWindow({
    width,
    height,
    minWidth: 980,
    minHeight: 660,
    show: false,
    frame: false,
    title: 'Tide',
    backgroundColor: '#07110f',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  })
  mainWindow = win

  win.once('ready-to-show', () => {
    win.show()
    if (process.env.TIDE_DEVTOOLS === '1') win.webContents.openDevTools({ mode: 'detach' })
  })
  win.on('maximize', () => win.webContents.send('tide:window-maximized', true))
  win.on('unmaximize', () => win.webContents.send('tide:window-maximized', false))
  win.on('close', (event) => {
    if (quitting || readyToQuit) return
    event.preventDefault()
    promptToClose(win)
  })
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (devUrl && url.startsWith(devUrl)) return
    event.preventDefault()
  })
  if (!app.isPackaged) {
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      const isDevToolsKey =
        input.key === 'F12' ||
        (input.control && input.shift && input.key.toLowerCase() === 'i')
      if (isDevToolsKey) {
        win.webContents.toggleDevTools()
        event.preventDefault()
      }
    })
  }

  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devServerUrl) {
    void win.loadURL(devServerUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()

if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showMainWindow()
  })

  app.whenReady().then(() => {
    app.setAppUserModelId('com.tide.downloader')
    registerIpc()
    bridge.start()
    createTray()
    createWindow()

    if (process.env.TIDE_E2E === '1') {
      const hooks = globalThis as typeof globalThis & {
        __tideTestHooks?: { showMainWindow: () => void; getTrayTooltip: () => string }
      }
      hooks.__tideTestHooks = {
        showMainWindow: () => showMainWindow(),
        getTrayTooltip: () => trayTooltip
      }
    }

    app.on('activate', () => {
      if (!bridge.status || bridge.status === 'stopped') bridge.start()
      showMainWindow()
    })
  })

  app.on('window-all-closed', () => {
    // Stay alive in the system tray. Quitting always goes through app.quit()
    // so that before-quit can persist every task as paused first.
  })

  app.on('before-quit', (event) => {
    if (readyToQuit) return
    event.preventDefault()
    if (quitting) return
    quitting = true
    void (async () => {
      try {
        if (bridge.status === 'ready') {
          try {
            await bridge.request('torrent.pause_all', {}, 3000)
          } catch (error) {
            console.error('[tray] failed to pause all tasks before quit', error)
          }
        }
      } finally {
        try {
          await bridge.stop()
        } catch (error) {
          console.error('[tray] failed to stop download engine cleanly', error)
        } finally {
          readyToQuit = true
          tray?.destroy()
          tray = null
          app.quit()
        }
      }
    })()
  })
}
