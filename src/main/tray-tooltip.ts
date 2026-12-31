import type { BridgeStatus, TideSnapshot, TorrentTask } from '../shared/types'

/** Windows truncates classic tray tooltips beyond this many characters. */
export const TRAY_TOOLTIP_MAX_LENGTH = 127
const MAX_DETAIL_ROWS = 2
const MAX_TASK_NAME_LENGTH = 16
const KIB = 1024

const ENGINE_STATUS: Partial<Record<BridgeStatus, string>> = {
  starting: 'Tide · 下载引擎启动中',
  restarting: 'Tide · 下载引擎重连中',
  failed: 'Tide · 下载引擎离线',
  stopped: 'Tide · 下载引擎已停止'
}

function formatRate(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '0.00 KB/s'
  if (bytesPerSecond < KIB) return `${Math.round(bytesPerSecond)} B/s`
  const kib = bytesPerSecond / KIB
  if (kib < KIB) return `${kib.toFixed(kib >= 100 ? 1 : 2)} KB/s`
  const mib = kib / KIB
  if (mib < KIB) return `${mib.toFixed(mib >= 100 ? 1 : 2)} MB/s`
  return `${(mib / KIB).toFixed(2)} GB/s`
}

function formatPercent(progress: number): string {
  if (!Number.isFinite(progress) || progress <= 0) return '0%'
  if (progress >= 1) return '100%'
  const percent = Math.min(99.9, Math.round(progress * 1000) / 10)
  return Number.isInteger(percent) ? `${percent}%` : `${percent.toFixed(1)}%`
}

function shortName(name: string): string {
  const clean = name.replace(/\s+/g, ' ').trim() || '未命名任务'
  const chars = Array.from(clean)
  return chars.length > MAX_TASK_NAME_LENGTH
    ? `${chars.slice(0, MAX_TASK_NAME_LENGTH).join('')}…`
    : clean
}

function isDownloading(task: TorrentTask): boolean {
  return task.state === 'downloading' || task.state === 'fetching'
}

function isSeeding(task: TorrentTask): boolean {
  return task.state === 'seeding' || task.state === 'finished'
}

function taskLine(task: TorrentTask): string {
  const name = shortName(task.name)
  const percent = formatPercent(task.progress)
  switch (task.state) {
    case 'downloading':
      return `${name} · ${percent} · ↓ ${formatRate(task.download_rate)}`
    case 'fetching':
      return `${name} · 获取元数据…`
    case 'seeding':
    case 'finished':
      return `${name} · ${percent} · ↑ ${formatRate(task.upload_rate)}`
    case 'paused':
      return `${name} · 已暂停 ${percent}`
    case 'checking':
      return `${name} · 校验 ${percent}`
    case 'allocating':
      return `${name} · 分配空间 ${percent}`
    case 'queued':
      return `${name} · 排队中`
    case 'error':
      return `${name} · 需要处理`
    default:
      return `${name} · ${percent}`
  }
}

/**
 * Builds the system-tray hover text from the latest engine snapshot.
 * Active downloads come first (faster ones lead), then seeding and paused
 * tasks, and at most two task rows keep the tooltip inside Windows' limit.
 */
export function buildTrayTooltip(snapshot: TideSnapshot | null, status: BridgeStatus): string {
  if (status !== 'ready') return ENGINE_STATUS[status] ?? 'Tide · 下载引擎启动中'
  if (!snapshot || snapshot.torrents.length === 0) return 'Tide · 暂无下载任务'

  const torrents = snapshot.torrents
  const downloading = torrents
    .filter(isDownloading)
    .sort((left, right) => right.download_rate - left.download_rate)
  const seeding = torrents.filter(isSeeding)
  const paused = torrents.filter((task) => task.state === 'paused')

  let header = `Tide · ${torrents.length} 个任务`
  if (downloading.length > 0) {
    header += ` · 下载中 ${downloading.length} · ${formatRate(snapshot.stats.download_rate)}`
  } else if (seeding.length > 0) {
    header += ` · 做种中 ${seeding.length} · 上传 ${formatRate(snapshot.stats.upload_rate)}`
  } else if (paused.length > 0) {
    header += ` · 已暂停 ${paused.length}`
  }

  const others = torrents.filter(
    (task) => !isDownloading(task) && !isSeeding(task) && task.state !== 'paused'
  )
  const rows = [...downloading, ...seeding, ...paused, ...others]
    .slice(0, MAX_DETAIL_ROWS)
    .map(taskLine)
  const tooltip = [header, ...rows].join('\n')
  return tooltip.length <= TRAY_TOOLTIP_MAX_LENGTH
    ? tooltip
    : `${tooltip.slice(0, TRAY_TOOLTIP_MAX_LENGTH - 1).trimEnd()}…`
}
