import { app } from 'electron'
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type {
  BackendEvent,
  BridgeStatus,
  EngineEnvelope,
  EngineInfo,
  TideSnapshot
} from '../shared/types'

export class BackendRequestError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'BackendRequestError'
    this.code = code
  }
}

interface PendingCall {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

interface BackendProcessSpec {
  command: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
}

const MAX_AUTOMATIC_RESTARTS = 4
const RESTART_DELAYS_MS = [500, 1000, 2000, 3500]
const DEFAULT_TIMEOUT_MS = 20_000

/**
 * Owns the single Python/libtorrent sidecar. Requests are line-delimited JSON on
 * stdin/stdout; the engine pushes a full snapshot event roughly twice per second.
 */
export class BackendBridge extends EventEmitter {
  status: BridgeStatus = 'stopped'
  error: string | null = null
  engine: EngineInfo | null = null
  snapshot: TideSnapshot | null = null

  private child: ChildProcessWithoutNullStreams | null = null
  private pending = new Map<number, PendingCall>()
  private nextId = 1
  private stdoutBuffer = ''
  private stopping = false
  private restartAttempts = 0
  private restartTimer: NodeJS.Timeout | null = null
  private logPath = ''

  envelope(): EngineEnvelope {
    return {
      status: this.status,
      error: this.error,
      engine: this.engine,
      snapshot: this.snapshot
    }
  }

  start(): void {
    this.stopping = false
    if (this.child) return
    this.spawnEngine()
  }

  async request<T>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = DEFAULT_TIMEOUT_MS
  ): Promise<T> {
    const child = this.child
    if (!child || !child.stdin.writable || this.status !== 'ready') {
      throw new BackendRequestError(
        'ENGINE_UNAVAILABLE',
        this.status === 'starting' || this.status === 'restarting'
          ? '下载引擎正在启动，请稍候再试'
          : '下载引擎暂时不可用，请重新启动 Tide'
      )
    }
    return new Promise<T>((resolve, reject) => {
      const id = this.nextId++
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new BackendRequestError('ENGINE_TIMEOUT', '下载引擎响应超时，请稍后再试'))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer
      })
      try {
        child.stdin.write(`${JSON.stringify({ id, method, params })}\n`)
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(
          new BackendRequestError(
            'ENGINE_UNAVAILABLE',
            `无法向下载引擎发送请求：${error instanceof Error ? error.message : String(error)}`
          )
        )
      }
    })
  }

  /** Gracefully asks the engine to flush resume data, then kills it if needed. */
  async stop(): Promise<void> {
    this.stopping = true
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }
    const child = this.child
    if (!child) {
      this.setStatus('stopped', null)
      return
    }
    if (this.status === 'ready') {
      try {
        await this.request('app.shutdown', {}, 4500)
      } catch {
        // The engine may already be exiting; fall through to the bounded wait.
      }
    }
    await this.waitForExit(child, 3200)
    if (this.child === child) {
      try {
        child.kill()
      } catch {
        // ignore
      }
      await this.waitForExit(child, 800)
    }
    if (this.child === child && child.pid) {
      try {
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore'
        })
      } catch {
        // ignore
      }
      this.child = null
      this.rejectPending(new BackendRequestError('ENGINE_STOPPED', '下载引擎正在关闭'))
      this.setStatus('stopped', null)
    }
  }

  private spawnEngine(): void {
    if (this.stopping) return
    let spec: BackendProcessSpec
    try {
      spec = this.resolveProcessSpec()
    } catch (error) {
      this.setStatus('failed', error instanceof Error ? error.message : String(error))
      return
    }
    if (!existsSync(spec.command)) {
      this.setStatus(
        'failed',
        '找不到 Python 下载引擎。请检查 backend/.venv 是否已安装，或重新安装 Tide。'
      )
      return
    }
    this.initLog()
    this.stdoutBuffer = ''
    this.setStatus('starting', null)
    let child: ChildProcessWithoutNullStreams
    try {
      child = spawn(spec.command, spec.args, {
        cwd: spec.cwd,
        env: spec.env,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      })
    } catch (error) {
      this.setStatus('failed', `无法启动下载引擎：${error instanceof Error ? error.message : String(error)}`)
      return
    }
    this.child = child
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => this.onStdout(chunk))
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => this.logText(chunk))
    child.on('error', (error) => this.onChildError(child, error))
    child.on('exit', (code, signal) => this.onChildExit(child, code, signal))
  }

  private resolveProcessSpec(): BackendProcessSpec {
    const dataDir = app.getPath('userData')
    const downloadsDir = join(app.getPath('downloads'), 'Tide')
    const args = ['-m', 'tide_backend', '--data-dir', dataDir, '--download-dir', downloadsDir]
    let command: string
    let cwd: string

    const overridePython = process.env.TIDE_BACKEND_PYTHON
    const overrideDir = process.env.TIDE_BACKEND_DIR
    if (overridePython) {
      command = overridePython
      cwd = overrideDir || join(app.getAppPath(), 'backend')
    } else if (app.isPackaged) {
      cwd = join(process.resourcesPath, 'backend-dist')
      command = process.platform === 'win32' ? join(cwd, 'python.exe') : join(cwd, 'bin', 'python3')
    } else {
      cwd = join(app.getAppPath(), 'backend')
      command =
        process.platform === 'win32'
          ? join(cwd, '.venv', 'Scripts', 'python.exe')
          : join(cwd, '.venv', 'bin', 'python')
    }

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PYTHONUNBUFFERED: '1',
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      PYTHONDONTWRITEBYTECODE: '1'
    }
    // Electron sets this when it is launched as a plain Node helper; irrelevant
    // and potentially confusing to child tooling, so never pass it through.
    delete env.ELECTRON_RUN_AS_NODE
    return { command, args, cwd, env }
  }

  private initLog(): void {
    try {
      const dir = join(app.getPath('userData'), 'logs')
      mkdirSync(dir, { recursive: true })
      this.logPath = join(dir, 'engine.log')
    } catch {
      this.logPath = ''
    }
  }

  private logText(text: string): void {
    if (!this.logPath) return
    try {
      appendFileSync(this.logPath, text)
    } catch {
      // Logging must never take down the downloader.
    }
    if (process.env.TIDE_DEBUG_BACKEND === '1') process.stderr.write(text)
  }

  private logLine(line: string): void {
    this.logText(`[bridge] ${line}\n`)
  }

  private onStdout(chunk: string): void {
    this.stdoutBuffer += chunk
    let newline = this.stdoutBuffer.indexOf('\n')
    while (newline >= 0) {
      const line = this.stdoutBuffer.slice(0, newline).replace(/\r$/, '')
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1)
      if (line.trim()) this.onProtocolLine(line)
      newline = this.stdoutBuffer.indexOf('\n')
    }
  }

  private onProtocolLine(line: string): void {
    let message: unknown
    try {
      message = JSON.parse(line)
    } catch {
      this.logLine(`discarded non-JSON stdout line: ${line.slice(0, 300)}`)
      return
    }
    if (typeof message !== 'object' || message === null) {
      this.logLine('discarded non-object protocol message')
      return
    }
    const record = message as Record<string, unknown>
    if (record.type === 'event') {
      if (record.event === 'ready') {
        const data = (record.data ?? {}) as Partial<EngineInfo>
        this.engine = {
          version: String(data.version ?? '0.1.0'),
          libtorrent: String(data.libtorrent ?? '')
        }
        this.restartAttempts = 0
        this.setStatus('ready', null)
      } else if (record.event === 'state') {
        this.snapshot = record.data as TideSnapshot
        this.emit('event', { type: 'state', envelope: this.envelope() } satisfies BackendEvent)
      }
      return
    }
    const id = typeof record.id === 'number' ? record.id : null
    if (id === null) return
    const pending = this.pending.get(id)
    if (!pending) return
    this.pending.delete(id)
    clearTimeout(pending.timer)
    if (record.ok === true) {
      pending.resolve(record.result)
    } else {
      const errorRecord = (record.error ?? {}) as Record<string, unknown>
      pending.reject(
        new BackendRequestError(
          String(errorRecord.code ?? 'ENGINE_ERROR'),
          String(errorRecord.message ?? '下载引擎返回了未知错误')
        )
      )
    }
  }

  private onChildError(child: ChildProcessWithoutNullStreams, error: Error): void {
    if (this.child !== child) return
    this.logLine(`engine process error: ${error.message}`)
    this.child = null
    this.rejectPending(new BackendRequestError('ENGINE_EXITED', '下载引擎意外退出'))
    if (this.stopping) {
      this.setStatus('stopped', null)
      return
    }
    this.setStatus('failed', `无法启动下载引擎：${error.message}`)
  }

  private onChildExit(
    child: ChildProcessWithoutNullStreams,
    code: number | null,
    signal: NodeJS.Signals | null
  ): void {
    if (this.child !== child) return
    this.child = null
    this.logLine(`engine exited (code=${String(code)}, signal=${String(signal)})`)
    this.rejectPending(new BackendRequestError('ENGINE_EXITED', '下载引擎已停止'))
    if (this.stopping) {
      this.setStatus('stopped', null)
      return
    }
    if (this.restartAttempts >= MAX_AUTOMATIC_RESTARTS) {
      this.setStatus(
        'failed',
        '下载引擎多次意外退出，请重新启动 Tide。诊断日志位于数据目录的 logs/engine.log。'
      )
      return
    }
    this.restartAttempts += 1
    const delay = RESTART_DELAYS_MS[this.restartAttempts - 1] ?? 3000
    this.setStatus('restarting', `下载引擎意外退出，正在尝试恢复（${this.restartAttempts}/${MAX_AUTOMATIC_RESTARTS}）…`)
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      if (!this.stopping) this.spawnEngine()
    }, delay)
  }

  private rejectPending(error: Error): void {
    for (const [id, pending] of this.pending) {
      this.pending.delete(id)
      clearTimeout(pending.timer)
      pending.reject(error)
    }
  }

  private setStatus(status: BridgeStatus, error: string | null): void {
    this.status = status
    this.error = error
    this.emit('event', {
      type: 'status',
      envelope: this.envelope()
    } satisfies BackendEvent)
  }

  private async waitForExit(child: ChildProcessWithoutNullStreams, timeoutMs: number): Promise<boolean> {
    if (this.child !== child) return true
    let timer: NodeJS.Timeout | undefined
    try {
      await Promise.race([
        once(child, 'exit').then(() => undefined),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs)
        })
      ])
    } catch {
      // ignore
    } finally {
      if (timer) clearTimeout(timer)
    }
    return this.child !== child
  }
}
