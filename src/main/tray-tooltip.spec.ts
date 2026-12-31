import { describe, expect, it } from 'vitest'
import type { EngineStats, TideSnapshot, TorrentTask } from '../shared/types'
import { buildTrayTooltip, TRAY_TOOLTIP_MAX_LENGTH } from './tray-tooltip'

function makeTask(overrides: Partial<TorrentTask> = {}): TorrentTask {
  return {
    id: 'a'.repeat(40),
    name: 'seed-content',
    state: 'downloading',
    progress: 0,
    total: 732_000,
    done: 0,
    download_rate: 0,
    upload_rate: 0,
    downloaded: 0,
    uploaded: 0,
    eta: null,
    ratio: 0,
    num_peers: 0,
    num_seeds: 0,
    swarm_seeds: 0,
    swarm_peers: 0,
    paused: false,
    completed: false,
    has_metadata: true,
    save_path: 'C:/Downloads/Tide',
    added_at: 0,
    error: null,
    ...overrides
  }
}

function makeSnapshot(torrents: TorrentTask[], stats: Partial<EngineStats> = {}): TideSnapshot {
  return {
    torrents,
    stats: {
      download_rate: 0,
      upload_rate: 0,
      payload_download_rate: 0,
      payload_upload_rate: 0,
      dht_nodes: 0,
      num_peers: 0,
      num_torrents: torrents.length,
      active_torrents: 0,
      seeding_torrents: 0,
      downloaded_total: 0,
      uploaded_total: 0,
      listen_port: 6881,
      uptime: 1,
      ...stats
    },
    settings: { download_dir: 'C:/Downloads/Tide', download_limit_kb: 0, upload_limit_kb: 0 },
    meta: { version: '0.1.0', libtorrent: '2.1.3.0', data_dir: 'C:/Data/Tide' }
  }
}

describe('buildTrayTooltip', () => {
  it('reflects engine lifecycle before a ready snapshot exists', () => {
    expect(buildTrayTooltip(null, 'starting')).toBe('Tide · 下载引擎启动中')
    expect(buildTrayTooltip(null, 'restarting')).toBe('Tide · 下载引擎重连中')
    expect(buildTrayTooltip(null, 'failed')).toBe('Tide · 下载引擎离线')
    expect(buildTrayTooltip(null, 'stopped')).toBe('Tide · 下载引擎已停止')
    expect(buildTrayTooltip(null, 'ready')).toBe('Tide · 暂无下载任务')
    expect(buildTrayTooltip(makeSnapshot([]), 'ready')).toBe('Tide · 暂无下载任务')
  })

  it('shows task progress and total download speed for an active download', () => {
    const snapshot = makeSnapshot(
      [makeTask({ state: 'downloading', progress: 0.134, download_rate: 11_192 })],
      { download_rate: 11_192 }
    )
    expect(buildTrayTooltip(snapshot, 'ready')).toBe(
      'Tide · 1 个任务 · 下载中 1 · 10.93 KB/s\nseed-content · 13.4% · ↓ 10.93 KB/s'
    )
  })

  it('reports metadata fetching without inventing a download rate', () => {
    const snapshot = makeSnapshot(
      [makeTask({ state: 'fetching', name: '新任务', progress: 0, has_metadata: false })],
      { download_rate: 0 }
    )
    expect(buildTrayTooltip(snapshot, 'ready')).toBe(
      'Tide · 1 个任务 · 下载中 1 · 0.00 KB/s\n新任务 · 获取元数据…'
    )
  })

  it('shows upload speed while seeding and a clear paused summary', () => {
    const seeding = makeSnapshot(
      [makeTask({ state: 'seeding', progress: 1, upload_rate: 1_536, completed: true })],
      { upload_rate: 1_536 }
    )
    expect(buildTrayTooltip(seeding, 'ready')).toBe(
      'Tide · 1 个任务 · 做种中 1 · 上传 1.50 KB/s\nseed-content · 100% · ↑ 1.50 KB/s'
    )

    const paused = makeSnapshot([makeTask({ state: 'paused', progress: 0.42, paused: true })])
    expect(buildTrayTooltip(paused, 'ready')).toBe(
      'Tide · 1 个任务 · 已暂停 1\nseed-content · 已暂停 42%'
    )
  })

  it('prioritises faster downloads and respects the Windows tooltip limit', () => {
    const snapshot = makeSnapshot(
      [
        makeTask({
          id: '1'.repeat(40),
          name: '这是一个非常非常非常非常非常非常非常长的下载任务名称',
          state: 'downloading',
          progress: 0.211,
          download_rate: 8_000
        }),
        makeTask({
          id: '2'.repeat(40),
          name: '另一个同样非常非常非常非常非常长的下载任务',
          state: 'downloading',
          progress: 0.333,
          download_rate: 9_000
        }),
        makeTask({ id: '3'.repeat(40), name: '已暂停的任务', state: 'paused', progress: 0.5, paused: true }),
        makeTask({ id: '4'.repeat(40), name: '做种的任务', state: 'seeding', progress: 1, upload_rate: 2_048 })
      ],
      { download_rate: 17_000, upload_rate: 2_048 }
    )
    const tip = buildTrayTooltip(snapshot, 'ready')
    const lines = tip.split('\n')
    expect(lines[0]).toBe('Tide · 4 个任务 · 下载中 2 · 16.60 KB/s')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toMatch(/^另一个.*… · 33\.3% · ↓ 8\.79 KB\/s$/)
    expect(lines[2]).toMatch(/^这是一个.*… · 21\.1% · ↓ 7\.81 KB\/s$/)
    expect(tip).not.toContain('已暂停的任务')
    expect(tip.length).toBeLessThanOrEqual(TRAY_TOOLTIP_MAX_LENGTH)
    expect(TRAY_TOOLTIP_MAX_LENGTH).toBe(127)
  })

  it('summarises checking and error states without a fake transfer speed', () => {
    const snapshot = makeSnapshot([
      makeTask({ id: '1'.repeat(40), name: '检查中的任务', state: 'checking', progress: 0.5 }),
      makeTask({ id: '2'.repeat(40), name: '出错的任务', state: 'error', error: '磁盘已满' })
    ])
    const tip = buildTrayTooltip(snapshot, 'ready')
    expect(tip).toBe('Tide · 2 个任务\n检查中的任务 · 校验 50%\n出错的任务 · 需要处理')
    expect(tip).not.toMatch(/KB\/s|MB\/s|B\/s/)
  })
})
