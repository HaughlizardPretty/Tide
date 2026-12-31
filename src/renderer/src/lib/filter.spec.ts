import { describe, expect, it } from 'vitest'
import type { TorrentTask } from '@shared/types'
import { countTasks, filterTasks, matchesFilter } from './filter'

function task(overrides: Partial<TorrentTask>): TorrentTask {
  return {
    id: 'a'.repeat(40),
    name: 'Untitled',
    state: 'downloading',
    progress: 0.2,
    total: 1000,
    done: 200,
    download_rate: 100,
    upload_rate: 0,
    downloaded: 200,
    uploaded: 0,
    eta: 8,
    ratio: 0,
    num_peers: 2,
    num_seeds: 1,
    swarm_seeds: 2,
    swarm_peers: 3,
    paused: false,
    completed: false,
    has_metadata: true,
    save_path: 'C:/Downloads',
    added_at: 100,
    error: null,
    ...overrides
  }
}

describe('task filtering', () => {
  const tasks = [
    task({ id: '1'.repeat(40), name: 'Deep Sea Archive', state: 'downloading', added_at: 100 }),
    task({ id: '2'.repeat(40), name: 'Mint Sample', state: 'seeding', completed: true, progress: 1, added_at: 300 }),
    task({ id: '3'.repeat(40), name: 'Paused Movie', state: 'paused', added_at: 200 }),
    task({ id: '4'.repeat(40), name: 'Broken One', state: 'error', added_at: 400 }),
    task({ id: '5'.repeat(40), name: 'Fetching Meta', state: 'fetching', added_at: 500 })
  ]

  it('sorts newest first inside a filter', () => {
    expect(filterTasks(tasks, 'all', '').map((t) => t.id)).toEqual([
      '5'.repeat(40),
      '4'.repeat(40),
      '2'.repeat(40),
      '3'.repeat(40),
      '1'.repeat(40)
    ])
    expect(filterTasks(tasks, 'downloading', '').map((t) => t.name)).toEqual([
      'Fetching Meta',
      'Deep Sea Archive'
    ])
    expect(filterTasks(tasks, 'completed', '').map((t) => t.name)).toEqual(['Mint Sample'])
  })

  it('matches names or hashes case-insensitively', () => {
    expect(filterTasks(tasks, 'all', 'sea').map((t) => t.name)).toEqual(['Deep Sea Archive'])
    expect(filterTasks(tasks, 'all', 'EE').map((t) => t.name)).toEqual(['Deep Sea Archive'])
    expect(filterTasks(tasks, 'paused', 'sea').map((t) => t.name)).toEqual([])
  })

  it('counts categories, including fetching tasks as downloading', () => {
    expect(countTasks(tasks)).toEqual({
      all: 5,
      downloading: 2,
      seeding: 1,
      completed: 1,
      paused: 1,
      error: 1
    })
  })

  it('treats allocating and checking as active', () => {
    expect(matchesFilter(task({ state: 'allocating' }), 'downloading')).toBe(true)
    expect(matchesFilter(task({ state: 'checking' }), 'downloading')).toBe(true)
    expect(matchesFilter(task({ state: 'queued' }), 'downloading')).toBe(true)
  })
})
