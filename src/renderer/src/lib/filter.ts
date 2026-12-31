import type { TorrentState, TorrentTask } from '@shared/types'

export const ALL_TASK_FILTERS = [
  'all',
  'downloading',
  'seeding',
  'completed',
  'paused',
  'error'
] as const

export type TaskFilter = (typeof ALL_TASK_FILTERS)[number]

export const FILTER_LABELS: Record<TaskFilter, string> = {
  all: '全部任务',
  downloading: '下载中',
  seeding: '做种中',
  completed: '已完成',
  paused: '已暂停',
  error: '需要处理'
}

const DOWNLOADING_STATES: ReadonlySet<TorrentState> = new Set<TorrentState>([
  'downloading',
  'fetching',
  'checking',
  'queued',
  'allocating'
])

export function isDownloadingState(state: TorrentState): boolean {
  return DOWNLOADING_STATES.has(state)
}

export function matchesFilter(task: TorrentTask, filter: TaskFilter): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'downloading':
      return DOWNLOADING_STATES.has(task.state)
    case 'seeding':
      return task.state === 'seeding'
    case 'completed':
      return task.completed
    case 'paused':
      return task.state === 'paused'
    case 'error':
      return task.state === 'error'
    default:
      return true
  }
}

export function filterTasks(
  tasks: readonly TorrentTask[],
  filter: TaskFilter,
  query: string
): TorrentTask[] {
  const needle = query.trim().toLowerCase()
  return tasks
    .filter((task) => {
      if (!matchesFilter(task, filter)) return false
      if (!needle) return true
      return task.name.toLowerCase().includes(needle) || task.id.toLowerCase().includes(needle)
    })
    .slice()
    .sort((a, b) => b.added_at - a.added_at)
}

export function countTasks(tasks: readonly TorrentTask[]): Record<TaskFilter, number> {
  const counts: Record<TaskFilter, number> = {
    all: tasks.length,
    downloading: 0,
    seeding: 0,
    completed: 0,
    paused: 0,
    error: 0
  }
  for (const task of tasks) {
    if (DOWNLOADING_STATES.has(task.state)) counts.downloading += 1
    if (task.state === 'seeding') counts.seeding += 1
    if (task.completed) counts.completed += 1
    if (task.state === 'paused') counts.paused += 1
    if (task.state === 'error') counts.error += 1
  }
  return counts
}
