import type { Component } from 'vue'
import {
  ArrowDown,
  ArrowUp,
  CircleCheck,
  Clock3,
  LoaderCircle,
  Pause,
  Radar,
  TriangleAlert
} from 'lucide-vue-next'
import type { TorrentState } from '@shared/types'

export type StateTone = 'mint' | 'sea' | 'amber' | 'rose' | 'muted'

export interface StatePresentation {
  label: string
  tone: StateTone
  description: string
  icon: Component
}

const STATE_META: Record<TorrentState, StatePresentation> = {
  queued: {
    label: '排队中',
    tone: 'muted',
    description: '等待可用的下载槽位。',
    icon: Clock3
  },
  checking: {
    label: '校验中',
    tone: 'sea',
    description: '正在校验已下载的数据，请稍候。',
    icon: LoaderCircle
  },
  fetching: {
    label: '获取元数据',
    tone: 'sea',
    description: '正在从 DHT 与节点获取种子元数据。',
    icon: Radar
  },
  downloading: {
    label: '下载中',
    tone: 'mint',
    description: '正在从节点接收数据。',
    icon: ArrowDown
  },
  finished: {
    label: '已完成',
    tone: 'mint',
    description: '文件已全部写入磁盘。',
    icon: CircleCheck
  },
  seeding: {
    label: '做种中',
    tone: 'mint',
    description: '下载已完成，正在向其他节点分享。',
    icon: ArrowUp
  },
  allocating: {
    label: '分配空间',
    tone: 'sea',
    description: '正在为文件分配磁盘空间。',
    icon: LoaderCircle
  },
  paused: {
    label: '已暂停',
    tone: 'amber',
    description: '任务已暂停，进度已保留。',
    icon: Pause
  },
  error: {
    label: '需要处理',
    tone: 'rose',
    description: '任务遇到了错误。',
    icon: TriangleAlert
  }
}

export function stateMeta(state: TorrentState): StatePresentation {
  return STATE_META[state] ?? STATE_META.queued
}
