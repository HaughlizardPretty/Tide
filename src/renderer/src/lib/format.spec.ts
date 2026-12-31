import { describe, expect, it } from 'vitest'
import {
  formatBytes,
  formatEta,
  formatPercent,
  formatRate,
  formatRatio,
  shortHash,
  splitRate
} from './format'

describe('formatBytes', () => {
  it('handles zero, negatives and plain bytes', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(-10)).toBe('0 B')
    expect(formatBytes(Number.NaN)).toBe('0 B')
    expect(formatBytes(1023)).toBe('1023 B')
  })

  it('uses binary units with tidy precision', () => {
    expect(formatBytes(1024)).toBe('1.00 KB')
    expect(formatBytes(1536)).toBe('1.50 KB')
    expect(formatBytes(10 * 1024)).toBe('10.0 KB')
    expect(formatBytes(100 * 1024)).toBe('100 KB')
    expect(formatBytes(1024 ** 2)).toBe('1.00 MB')
    expect(formatBytes(2.5 * 1024 ** 3)).toBe('2.50 GB')
  })
})

describe('rate formatting', () => {
  it('splits a zero rate into a stable readout', () => {
    expect(splitRate(0)).toEqual({ value: '0.00', unit: 'KB/s' })
    expect(splitRate(-1)).toEqual({ value: '0.00', unit: 'KB/s' })
    expect(formatRate(0)).toBe('0.00 KB/s')
  })

  it('scales through B/s, KB/s, MB/s and GB/s', () => {
    expect(splitRate(512)).toEqual({ value: '512', unit: 'B/s' })
    expect(formatRate(1536)).toBe('1.50 KB/s')
    expect(splitRate(200 * 1024)).toEqual({ value: '200.0', unit: 'KB/s' })
    expect(formatRate(2.345 * 1024 ** 2)).toBe('2.35 MB/s')
    expect(formatRate(1.5 * 1024 ** 3)).toBe('1.50 GB/s')
  })
})

describe('percent and ETA', () => {
  it('never shows 100% before completion', () => {
    expect(formatPercent(0)).toBe('0%')
    expect(formatPercent(-0.3)).toBe('0%')
    expect(formatPercent(0.425)).toBe('42.5%')
    expect(formatPercent(0.99999)).toBe('99.9%')
    expect(formatPercent(1)).toBe('100%')
    expect(formatPercent(1.2)).toBe('100%')
  })

  it('formats ETA into readable Chinese durations', () => {
    expect(formatEta(null)).toBe('—')
    expect(formatEta(0)).toBe('—')
    expect(formatEta(45)).toBe('45 秒')
    expect(formatEta(125)).toBe('2 分 5 秒')
    expect(formatEta(120)).toBe('2 分钟')
    expect(formatEta(3720)).toBe('1 小时 2 分')
    expect(formatEta(86400 + 7200)).toBe('1 天 2 小时')
  })
})

describe('small helpers', () => {
  it('formats ratio and shortens hashes in the middle', () => {
    expect(formatRatio(0)).toBe('0.00')
    expect(formatRatio(1.234)).toBe('1.23')
    expect(shortHash('abcdef0123456789', 4, 4)).toBe('abcd…6789')
    expect(shortHash('short', 4, 4)).toBe('short')
  })
})
