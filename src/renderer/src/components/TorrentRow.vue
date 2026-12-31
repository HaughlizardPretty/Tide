<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowDown, ArrowUp, LoaderCircle, Pause, Play } from 'lucide-vue-next'
import type { TorrentTask } from '@shared/types'
import { getErrorMessage } from '@/lib/errors'
import { clamp01, formatBytes, formatEta, formatPercent, formatRate } from '@/lib/format'
import { isDownloadingState } from '@/lib/filter'
import { stateMeta } from '@/lib/state'
import { useTideStore } from '@/stores/tide'
import { useUiStore } from '@/stores/ui'

const props = defineProps<{
  task: TorrentTask
  selected: boolean
}>()

const emit = defineEmits<{
  select: [id: string]
}>()

const store = useTideStore()
const ui = useUiStore()
const toggling = ref(false)

const meta = computed(() => stateMeta(props.task.state))
const progressRatio = computed(() => clamp01(props.task.progress))
const progressWidth = computed(() => `${(progressRatio.value * 100).toFixed(2)}%`)

const isAwaiting = computed(
  () =>
    props.task.state === 'fetching' ||
    props.task.state === 'allocating' ||
    props.task.state === 'queued' ||
    (props.task.state === 'checking' && props.task.progress <= 0)
)

const isIndeterminate = computed(() => isAwaiting.value)
const isSpinning = computed(
  () => props.task.state === 'checking' || props.task.state === 'allocating'
)
const isActive = computed(() => isDownloadingState(props.task.state))

const primaryText = computed(() => {
  switch (props.task.state) {
    case 'fetching':
      return '获取中'
    case 'allocating':
      return '分配中'
    case 'queued':
      return '排队中'
    case 'checking':
      return props.task.progress > 0 ? formatPercent(props.task.progress) : '校验中'
    default:
      return formatPercent(props.task.progress)
  }
})

const caption = computed(() => {
  switch (props.task.state) {
    case 'downloading':
      return props.task.eta != null && props.task.eta > 0 ? `预计 ${formatEta(props.task.eta)}` : '正在下载'
    case 'seeding':
      return '正在做种'
    case 'finished':
      return '已完成'
    case 'paused':
      return '已暂停'
    case 'error':
      return '需要处理'
    case 'fetching':
      return '等待元数据'
    case 'checking':
      return '校验文件'
    case 'allocating':
      return '分配空间'
    case 'queued':
      return '等待槽位'
    default:
      return ''
  }
})

const canResume = computed(() => props.task.paused || props.task.state === 'error')
const actionLabel = computed(
  () => `${canResume.value ? (props.task.state === 'error' ? '重试' : '继续') : '暂停'}任务：${props.task.name}`
)

function selectTask(): void {
  emit('select', props.task.id)
}

async function toggleTask(): Promise<void> {
  if (toggling.value) return
  toggling.value = true
  try {
    if (canResume.value) await store.resume(props.task.id)
    else await store.pause(props.task.id)
  } catch (error) {
    ui.toast(getErrorMessage(error), 'error')
  } finally {
    toggling.value = false
  }
}
</script>

<template>
  <article
    class="torrent-row"
    :class="[`tone-${meta.tone}`, { selected, 'is-live': isActive }]"
    role="button"
    tabindex="0"
    :aria-label="`${task.name}，${meta.label}，${primaryText}`"
    :aria-pressed="selected"
    @click="selectTask"
    @keydown.enter.prevent="selectTask"
    @keydown.space.prevent="selectTask"
  >
    <span class="state-badge" :class="{ live: isActive || task.state === 'seeding' }" aria-hidden="true">
      <component
        :is="meta.icon"
        :size="19"
        :stroke-width="2"
        :class="{ spin: isSpinning }"
      />
    </span>

    <div class="row-main">
      <div class="row-heading">
        <h3 class="row-name" :title="task.name">{{ task.name }}</h3>
        <span class="state-pill">
          <span class="pill-dot" aria-hidden="true"></span>
          {{ meta.label }}
        </span>
      </div>

      <div class="row-meta">
        <template v-if="task.state === 'downloading'">
          <span class="metric-speed">
            <ArrowDown :size="12" :stroke-width="2.2" aria-hidden="true" />
            {{ formatRate(task.download_rate) }}
          </span>
          <span class="sep" aria-hidden="true">·</span>
          <span class="meta-text">{{ formatBytes(task.done) }} / {{ formatBytes(task.total) }}</span>
          <template v-if="task.num_peers > 0">
            <span class="sep" aria-hidden="true">·</span>
            <span class="meta-text">{{ task.num_peers }} 个节点</span>
          </template>
        </template>

        <template v-else-if="task.state === 'seeding' || task.state === 'finished'">
          <span v-if="task.upload_rate > 0" class="metric-speed metric-speed-up">
            <ArrowUp :size="12" :stroke-width="2.2" aria-hidden="true" />
            {{ formatRate(task.upload_rate) }}
          </span>
          <span v-if="task.upload_rate > 0" class="sep" aria-hidden="true">·</span>
          <span class="meta-text">{{ formatBytes(task.total) }}</span>
          <template v-if="task.num_peers > 0">
            <span class="sep" aria-hidden="true">·</span>
            <span class="meta-text">{{ task.num_peers }} 个节点</span>
          </template>
        </template>

        <template v-else-if="task.state === 'paused'">
          <span class="meta-text">
            {{ task.has_metadata ? `${formatBytes(task.done)} / ${formatBytes(task.total)}` : '等待获取元数据' }}
          </span>
          <span class="sep" aria-hidden="true">·</span>
          <span class="meta-text">进度已保留</span>
        </template>

        <template v-else-if="task.state === 'error'">
          <span class="meta-text meta-error" :title="task.error ?? undefined">
            {{ task.error || '任务遇到未知错误，可尝试继续以重新连接节点' }}
          </span>
        </template>

        <template v-else-if="task.state === 'fetching'">
          <span class="meta-text">正在从 DHT 与节点获取元数据</span>
          <template v-if="task.num_peers > 0">
            <span class="sep" aria-hidden="true">·</span>
            <span class="meta-text">{{ task.num_peers }} 个节点</span>
          </template>
        </template>

        <template v-else-if="task.state === 'checking'">
          <span class="meta-text">正在校验已下载数据</span>
          <template v-if="task.total > 0">
            <span class="sep" aria-hidden="true">·</span>
            <span class="meta-text">{{ formatBytes(task.done) }} / {{ formatBytes(task.total) }}</span>
          </template>
        </template>

        <template v-else-if="task.state === 'allocating'">
          <span class="meta-text">正在为文件分配磁盘空间</span>
        </template>

        <template v-else>
          <span class="meta-text">等待空闲的下载槽位</span>
        </template>
      </div>

      <div
        class="progress-track"
        :class="{ indeterminate: isIndeterminate }"
        role="progressbar"
        :aria-label="`${task.name} 的下载进度`"
        :aria-valuemin="0"
        :aria-valuemax="100"
        :aria-valuenow="isIndeterminate ? undefined : Math.round(progressRatio * 100)"
      >
        <div class="progress-fill" :style="{ width: progressWidth }"></div>
      </div>
    </div>

    <div class="row-side">
      <span class="row-percent mono" :class="{ word: isAwaiting }">{{ primaryText }}</span>
      <span class="row-caption">{{ caption }}</span>
    </div>

    <button
      class="row-action icon-btn"
      type="button"
      :aria-label="actionLabel"
      :title="actionLabel"
      :disabled="toggling"
      @click.stop="toggleTask"
      @keydown.stop
    >
      <LoaderCircle v-if="toggling" :size="17" class="spin" aria-hidden="true" />
      <Play v-else-if="canResume" :size="16" :stroke-width="2" aria-hidden="true" />
      <Pause v-else :size="16" :stroke-width="2" aria-hidden="true" />
    </button>
  </article>
</template>

<style scoped>
.torrent-row {
  --row-accent: var(--text-muted);
  --row-wash: rgba(153, 213, 197, 0.08);
  --row-line: rgba(153, 213, 197, 0.14);
  position: relative;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 14px;
  padding: 15px 13px 15px 15px;
  border: 1px solid var(--line);
  border-radius: 18px;
  background: linear-gradient(102deg, rgba(15, 35, 30, 0.6) 0%, rgba(9, 23, 20, 0.5) 100%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.022);
  cursor: pointer;
  transition:
    transform 0.18s var(--ease-out),
    border-color 0.18s ease,
    background 0.18s ease,
    box-shadow 0.18s ease;
}

.tone-mint {
  --row-accent: var(--mint);
  --row-wash: rgba(126, 220, 197, 0.1);
  --row-line: rgba(126, 220, 197, 0.18);
}

.tone-sea {
  --row-accent: var(--sea);
  --row-wash: rgba(120, 198, 221, 0.1);
  --row-line: rgba(120, 198, 221, 0.17);
}

.tone-amber {
  --row-accent: var(--amber);
  --row-wash: rgba(227, 184, 115, 0.1);
  --row-line: rgba(227, 184, 115, 0.17);
}

.tone-rose {
  --row-accent: var(--rose);
  --row-wash: rgba(238, 146, 133, 0.1);
  --row-line: rgba(238, 146, 133, 0.17);
}

.tone-muted {
  --row-accent: #9bb3ab;
  --row-wash: rgba(155, 179, 171, 0.08);
  --row-line: rgba(155, 179, 171, 0.14);
}

.torrent-row:hover {
  border-color: rgba(156, 220, 203, 0.18);
  background: linear-gradient(102deg, rgba(18, 42, 36, 0.72) 0%, rgba(10, 26, 22, 0.62) 100%);
  transform: translateY(-1px);
}

.torrent-row:focus-visible {
  outline-offset: 2px;
}

.torrent-row.selected {
  border-color: rgba(126, 220, 197, 0.32);
  background: linear-gradient(102deg, rgba(24, 55, 47, 0.78) 0%, rgba(12, 32, 27, 0.7) 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.04),
    0 18px 38px -30px rgba(50, 156, 134, 0.7);
}

.state-badge {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 42px;
  height: 42px;
  border: 1px solid var(--row-line);
  border-radius: 14px;
  background: var(--row-wash);
  color: var(--row-accent);
}

.state-badge.live::after {
  position: absolute;
  inset: -1px;
  border: 1px solid var(--row-accent);
  border-radius: 14px;
  opacity: 0;
  pointer-events: none;
  content: '';
  animation: badge-breathe 2.8s ease-out infinite;
}

.row-main {
  min-width: 0;
}

.row-heading {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.row-name {
  margin: 0;
  min-width: 0;
  color: var(--text);
  font-size: 14.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow: hidden;
}

.state-pill {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 5px;
  height: 20px;
  padding: 0 8px;
  border: 1px solid var(--row-line);
  border-radius: 999px;
  background: var(--row-wash);
  color: var(--row-accent);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.025em;
  white-space: nowrap;
}

.pill-dot {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
}

.row-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 18px;
  margin-top: 7px;
  overflow: hidden;
  color: var(--text-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 18px;
  white-space: nowrap;
}

.metric-speed {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 2px;
  color: var(--row-accent);
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-weight: 550;
  letter-spacing: -0.02em;
}

.metric-speed-up {
  color: var(--sea);
}

.sep {
  flex: none;
  color: var(--text-faint);
}

.meta-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.meta-error {
  color: #e7ada5;
}

.progress-track {
  position: relative;
  height: 4px;
  margin-top: 11px;
  overflow: hidden;
  border-radius: 999px;
  background: rgba(3, 11, 9, 0.58);
  box-shadow: inset 0 0 0 1px rgba(156, 220, 203, 0.035);
}

.progress-fill {
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, rgba(57, 136, 119, 0.62) 0%, var(--row-accent) 100%);
  box-shadow: 0 0 12px -2px var(--row-accent);
  transition: width 0.5s var(--ease-out);
}

.tone-amber .progress-fill {
  background: linear-gradient(90deg, rgba(160, 125, 69, 0.55) 0%, var(--amber) 100%);
}

.tone-rose .progress-fill {
  background: linear-gradient(90deg, rgba(160, 89, 79, 0.55) 0%, var(--rose) 100%);
}

.tone-sea .progress-fill {
  background: linear-gradient(90deg, rgba(69, 127, 146, 0.55) 0%, var(--sea) 100%);
}

.progress-track.indeterminate .progress-fill {
  width: 32% !important;
  opacity: 0.82;
  animation: tide-indeterminate 1.7s ease-in-out infinite;
  transition: none;
}

.row-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  min-width: 82px;
  padding-left: 8px;
}

.row-percent {
  color: var(--text);
  font-size: 22px;
  font-weight: 550;
  letter-spacing: -0.045em;
  line-height: 1.15;
  white-space: nowrap;
}

.row-percent.word {
  color: var(--row-accent);
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.02em;
  line-height: 1.55;
}

.row-caption {
  max-width: 116px;
  overflow: hidden;
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-action {
  width: 35px;
  height: 35px;
  border: 1px solid transparent;
  border-radius: 11px;
  color: var(--text-muted);
}

.row-action:hover:not(:disabled) {
  border-color: var(--line);
  background: rgba(154, 218, 201, 0.09);
  color: var(--text);
}

@keyframes tide-indeterminate {
  0% {
    transform: translateX(-110%);
  }
  55% {
    transform: translateX(180%);
  }
  100% {
    transform: translateX(330%);
  }
}

@keyframes badge-breathe {
  0% {
    opacity: 0.34;
    transform: scale(1);
  }
  70%,
  100% {
    opacity: 0;
    transform: scale(1.2);
  }
}
</style>
