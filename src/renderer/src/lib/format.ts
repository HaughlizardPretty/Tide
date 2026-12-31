const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] as const
const KIB = 1024

function isPositiveNumber(value: number): boolean {
  return Number.isFinite(value) && value > 0
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}

export function formatBytes(bytes: number): string {
  if (!isPositiveNumber(bytes)) return '0 B'
  let value = bytes
  let unit = 0
  while (value >= KIB && unit < BYTE_UNITS.length - 1) {
    value /= KIB
    unit += 1
  }
  if (unit === 0) return `${Math.round(value)} B`
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2
  return `${value.toFixed(digits)} ${BYTE_UNITS[unit]}`
}

export interface SplitRate {
  value: string
  unit: string
}

/** Splits a byte-per-second value for a large numeric readout + small unit label. */
export function splitRate(bytesPerSecond: number): SplitRate {
  if (!isPositiveNumber(bytesPerSecond)) return { value: '0.00', unit: 'KB/s' }
  if (bytesPerSecond < KIB) {
    return { value: String(Math.round(bytesPerSecond)), unit: 'B/s' }
  }
  if (bytesPerSecond < KIB * KIB) {
    const value = bytesPerSecond / KIB
    return { value: value.toFixed(value >= 100 ? 1 : 2), unit: 'KB/s' }
  }
  if (bytesPerSecond < KIB * KIB * KIB) {
    const value = bytesPerSecond / (KIB * KIB)
    return { value: value.toFixed(value >= 100 ? 1 : 2), unit: 'MB/s' }
  }
  return { value: (bytesPerSecond / (KIB * KIB * KIB)).toFixed(2), unit: 'GB/s' }
}

export function formatRate(bytesPerSecond: number): string {
  const rate = splitRate(bytesPerSecond)
  return `${rate.value} ${rate.unit}`
}

export function formatPercent(progress: number): string {
  if (!Number.isFinite(progress) || progress <= 0) return '0%'
  if (progress >= 1) return '100%'
  const percent = Math.min(99.9, Math.round(progress * 1000) / 10)
  return Number.isInteger(percent) ? `${percent}%` : `${percent.toFixed(1)}%`
}

export function formatEta(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) {
    return '—'
  }
  const total = Math.max(1, Math.round(seconds))
  if (total < 60) return `${total} 秒`
  const minutes = Math.floor(total / 60)
  const remSeconds = total % 60
  if (minutes < 60) {
    return remSeconds === 0 ? `${minutes} 分钟` : `${minutes} 分 ${remSeconds} 秒`
  }
  const hours = Math.floor(minutes / 60)
  const remMinutes = minutes % 60
  if (hours < 24) {
    return remMinutes === 0 ? `${hours} 小时` : `${hours} 小时 ${remMinutes} 分`
  }
  const days = Math.floor(hours / 24)
  const remHours = hours % 24
  return remHours === 0 ? `${days} 天` : `${days} 天 ${remHours} 小时`
}

export function formatRatio(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return '0.00'
  return ratio.toFixed(2)
}

export function shortHash(hash: string, lead = 8, tail = 6): string {
  if (hash.length <= lead + tail + 1) return hash
  return `${hash.slice(0, lead)}…${hash.slice(-tail)}`
}

export function formatAddedAt(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) return '—'
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(new Date(unixSeconds * 1000))
  } catch {
    return new Date(unixSeconds * 1000).toLocaleString()
  }
}

export function formatInteger(value: number): string {
  if (!Number.isFinite(value)) return '0'
  try {
    return new Intl.NumberFormat('zh-CN').format(Math.round(value))
  } catch {
    return String(Math.round(value))
  }
}
