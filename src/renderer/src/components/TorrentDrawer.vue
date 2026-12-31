<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Check,
  Clock3,
  Copy,
  FileText,
  FolderOpen,
  LoaderCircle,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  TriangleAlert,
  X
} from 'lucide-vue-next'
import type { TorrentFileEntry, TorrentTask } from '@shared/types'
import BaseModal from './BaseModal.vue'
import { getErrorMessage } from '@/lib/errors'
import {
  clamp01,
  formatAddedAt,
  formatBytes,
  formatEta,
  formatPercent,
  formatRatio,
  shortHash,
  splitRate
} from '@/lib/format'
import { stateMeta } from '@/lib/state'
import { useTideStore } from '@/stores/tide'
import { useUiStore } from '@/stores/ui'

const props = defineProps<{
  task: TorrentTask
}>()

const store = useTideStore()
const ui = useUiStore()

type ActionName = 'pause' | 'resume' | 'recheck' | 'open'

const action = ref<ActionName | null>(null)
const files = ref<TorrentFileEntry[]>([])
const loadingFiles = ref(false)
const filesError = ref('')
const copied = ref(false)
const removeOpen = ref(false)
const removeWithFiles = ref(false)
const removing = ref(false)
const removeError = ref('')
let copiedTimer: number | null = null

const meta = computed(() => stateMeta(props.task.state))
const progress = computed(() => clamp01(props.task.progress))
const progressWidth = computed(() => `${(progress.value * 100).toFixed(2)}%`)
const isIndeterminate = computed(
  () =>
    props.task.state === 'fetching' ||
    props.task.state === 'queued' ||
    props.task.state === 'allocating' ||
    (props.task.state === 'checking' && props.task.progress <= 0)
)
const displayPercent = computed(() =>
  isIndeterminate.value ? '—' : formatPercent(props.task.progress)
)
const dl = computed(() => splitRate(props.task.download_rate))
const ul = computed(() => splitRate(props.task.upload_rate))
const remainingBytes = computed(() => Math.max(0, props.task.total - props.task.done))
const canResume = computed(() => props.task.paused || props.task.state === 'error')
const isBusy = computed(() => action.value !== null)

const remainingTime = computed(() => {
  const task = props.task
  if (task.state === 'downloading') {
    return task.eta != null && task.eta > 0 ? formatEta(task.eta) : '—'
  }
  if (task.state === 'seeding') return '做种中'
  if (task.state === 'finished') return '已完成'
  if (task.state === 'paused') return '已暂停'
  if (task.state === 'checking') return '校验中'
  if (task.state === 'fetching') return '等待中'
  if (task.state === 'allocating') return '分配中'
  if (task.state === 'queued') return '排队中'
  return '—'
})

const progressFooterRight = computed(() => {
  if (remainingBytes.value > 0) return `剩余 ${formatBytes(remainingBytes.value)}`
  return meta.value.label
})

async function loadFiles(): Promise<void> {
  const id = props.task.id
  filesError.value = ''
  if (!props.task.has_metadata) {
    files.value = []
    loadingFiles.value = false
    return
  }
  loadingFiles.value = true
  try {
    const result = await window.tide.torrents.files(id)
    if (props.task.id === id) files.value = result.files
  } catch (error) {
    if (props.task.id === id) filesError.value = getErrorMessage(error)
  } finally {
    if (props.task.id === id) loadingFiles.value = false
  }
}

watch(
  // A primitive key avoids reloading (and briefly showing the loading row)
  // every time a fresh snapshot object arrives with the same task state.
  () => `${props.task.id}:${props.task.has_metadata}`,
  () => {
    void loadFiles()
  },
  { immediate: true }
)

async function toggleRun(): Promise<void> {
  if (isBusy.value) return
  const resuming = canResume.value
  action.value = resuming ? 'resume' : 'pause'
  try {
    if (resuming) await store.resume(props.task.id)
    else await store.pause(props.task.id)
  } catch (error) {
    ui.toast(getErrorMessage(error), 'error')
  } finally {
    action.value = null
  }
}

async function recheck(): Promise<void> {
  if (isBusy.value) return
  action.value = 'recheck'
  try {
    await store.recheck(props.task.id)
    ui.toast('已开始重新校验文件', 'info')
  } catch (error) {
    ui.toast(getErrorMessage(error), 'error')
  } finally {
    action.value = null
  }
}

async function openFolder(): Promise<void> {
  if (isBusy.value) return
  action.value = 'open'
  try {
    await window.tide.system.openPath(props.task.save_path)
  } catch (error) {
    ui.toast(getErrorMessage(error), 'error')
  } finally {
    action.value = null
  }
}

async function copyHash(): Promise<void> {
  try {
    await window.tide.system.copyText(props.task.id)
    copied.value = true
    ui.toast('已复制信息哈希', 'success')
    if (copiedTimer !== null) window.clearTimeout(copiedTimer)
    copiedTimer = window.setTimeout(() => {
      copied.value = false
      copiedTimer = null
    }, 1800)
  } catch (error) {
    ui.toast(getErrorMessage(error), 'error')
  }
}

function askRemove(): void {
  removeWithFiles.value = false
  removeError.value = ''
  removeOpen.value = true
}

function closeRemove(): void {
  if (!removing.value) removeOpen.value = false
}

async function confirmRemoval(): Promise<void> {
  if (removing.value) return
  removing.value = true
  removeError.value = ''
  const deleteFiles = removeWithFiles.value
  try {
    await store.remove(props.task.id, deleteFiles)
    removeOpen.value = false
    ui.toast(deleteFiles ? '已移除任务并删除本地文件' : '已移除任务，本地文件已保留', 'success')
  } catch (error) {
    removeError.value = getErrorMessage(error)
  } finally {
    removing.value = false
  }
}

onBeforeUnmount(() => {
  if (copiedTimer !== null) window.clearTimeout(copiedTimer)
})
</script>

<template>
  <aside class="drawer" :class="`tone-${meta.tone}`" aria-label="任务详情">
    <header class="drawer-head">
      <div class="drawer-title-row">
        <span class="state-badge" aria-hidden="true">
          <component
            :is="meta.icon"
            :size="20"
            :stroke-width="1.9"
            :class="{ spin: task.state === 'checking' || task.state === 'allocating' }"
          />
        </span>
        <div class="drawer-titles">
          <span class="eyebrow">TASK DETAILS</span>
          <h2 :title="task.name">{{ task.name }}</h2>
        </div>
        <button
          class="icon-btn drawer-close"
          type="button"
          aria-label="关闭任务详情"
          title="关闭详情 (Esc)"
          @click="store.closeDrawer()"
        >
          <X :size="18" :stroke-width="1.8" aria-hidden="true" />
        </button>
      </div>
      <div class="drawer-tags">
        <span class="state-pill">
          <span class="pill-dot" aria-hidden="true"></span>
          {{ meta.label }}
        </span>
        <span class="drawer-desc">{{ meta.description }}</span>
      </div>
    </header>

    <div class="drawer-scroll">
      <section class="progress-card" aria-label="下载进度">
        <div class="progress-head">
          <span class="overline">下载进度</span>
          <span class="progress-big mono">{{ displayPercent }}</span>
        </div>
        <div
          class="progress-track"
          :class="{ indeterminate: isIndeterminate }"
          role="progressbar"
          aria-label="任务下载进度"
          :aria-valuemin="0"
          :aria-valuemax="100"
          :aria-valuenow="isIndeterminate ? undefined : Math.round(progress * 100)"
        >
          <div class="progress-fill" :style="{ width: progressWidth }"></div>
        </div>
        <div class="progress-foot">
          <span v-if="task.total > 0">{{ formatBytes(task.done) }} / {{ formatBytes(task.total) }}</span>
          <span v-else>等待文件信息</span>
          <span>{{ progressFooterRight }}</span>
        </div>
      </section>

      <section class="stat-grid" aria-label="传输统计">
        <div class="stat-card">
          <span class="stat-label">
            <ArrowDown :size="12" :stroke-width="2" aria-hidden="true" />
            下载速度
          </span>
          <div class="stat-value">
            <span class="stat-number mono stat-accent">{{ dl.value }}</span>
            <span class="stat-unit">{{ dl.unit }}</span>
          </div>
        </div>
        <div class="stat-card">
          <span class="stat-label">
            <ArrowUp :size="12" :stroke-width="2" aria-hidden="true" />
            上传速度
          </span>
          <div class="stat-value">
            <span class="stat-number mono">{{ ul.value }}</span>
            <span class="stat-unit">{{ ul.unit }}</span>
          </div>
        </div>
        <div class="stat-card">
          <span class="stat-label">
            <Activity :size="12" :stroke-width="2" aria-hidden="true" />
            分享率
          </span>
          <div class="stat-value">
            <span class="stat-number mono">{{ formatRatio(task.ratio) }}</span>
          </div>
        </div>
        <div class="stat-card">
          <span class="stat-label">
            <Clock3 :size="12" :stroke-width="2" aria-hidden="true" />
            剩余时间
          </span>
          <div class="stat-value">
            <span class="stat-text">{{ remainingTime }}</span>
          </div>
        </div>
      </section>

      <p v-if="task.error" class="task-error" role="status">
        <TriangleAlert :size="15" :stroke-width="1.9" aria-hidden="true" />
        <span>{{ task.error }}</span>
      </p>

      <section class="panel">
        <div class="panel-head">
          <h3>文件</h3>
          <span v-if="files.length > 0" class="panel-count">{{ files.length }} 个</span>
        </div>

        <div v-if="!task.has_metadata" class="files-placeholder">
          <FileText :size="17" :stroke-width="1.7" aria-hidden="true" />
          <span>元数据到达后会列出文件清单</span>
        </div>
        <div v-else-if="loadingFiles" class="files-placeholder">
          <LoaderCircle :size="16" class="spin" aria-hidden="true" />
          <span>正在读取文件列表…</span>
        </div>
        <div v-else-if="filesError" class="files-error">
          <span>{{ filesError }}</span>
          <button class="inline-action" type="button" @click="loadFiles">重试</button>
        </div>
        <ul v-else-if="files.length > 0" class="file-list">
          <li v-for="file in files" :key="file.path" class="file-row">
            <FileText :size="14" :stroke-width="1.7" aria-hidden="true" />
            <span class="file-path" :title="file.path">{{ file.path }}</span>
            <span class="file-size mono">{{ formatBytes(file.size) }}</span>
          </li>
        </ul>
        <div v-else class="files-placeholder">
          <FileText :size="17" :stroke-width="1.7" aria-hidden="true" />
          <span>这个种子中没有可显示的文件</span>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <h3>任务信息</h3>
        </div>
        <dl class="info-list">
          <div class="info-row">
            <dt>信息哈希</dt>
            <dd>
              <button
                class="hash-button mono"
                type="button"
                title="点击复制完整信息哈希"
                @click="copyHash"
              >
                <span>{{ shortHash(task.id, 10, 6) }}</span>
                <Check v-if="copied" :size="12" :stroke-width="2.2" aria-hidden="true" />
                <Copy v-else :size="12" :stroke-width="1.9" aria-hidden="true" />
              </button>
            </dd>
          </div>
          <div class="info-row">
            <dt>保存位置</dt>
            <dd :title="task.save_path">{{ task.save_path }}</dd>
          </div>
          <div class="info-row">
            <dt>添加时间</dt>
            <dd>{{ formatAddedAt(task.added_at) }}</dd>
          </div>
          <div class="info-row">
            <dt>节点连接</dt>
            <dd>{{ task.num_seeds }} 个种子 · {{ task.num_peers }} 个节点</dd>
          </div>
          <div class="info-row">
            <dt>累计传输</dt>
            <dd>↓ {{ formatBytes(task.downloaded) }} · ↑ {{ formatBytes(task.uploaded) }}</dd>
          </div>
        </dl>
      </section>
    </div>

    <footer class="drawer-actions">
      <button
        class="btn btn-primary drawer-main-action"
        type="button"
        :disabled="isBusy"
        @click="toggleRun"
      >
        <LoaderCircle
          v-if="action === 'pause' || action === 'resume'"
          :size="15"
          class="spin"
          aria-hidden="true"
        />
        <Play v-else-if="canResume" :size="15" :stroke-width="2.1" aria-hidden="true" />
        <Pause v-else :size="15" :stroke-width="2.1" aria-hidden="true" />
        {{ action === 'pause' || action === 'resume' ? '处理中…' : canResume ? (task.state === 'error' ? '重试任务' : '继续下载') : '暂停任务' }}
      </button>
      <button
        class="icon-btn action-icon"
        type="button"
        aria-label="重新校验文件"
        title="重新校验文件完整性"
        :disabled="isBusy"
        @click="recheck"
      >
        <RefreshCw
          :size="16"
          :stroke-width="1.9"
          :class="{ spin: action === 'recheck' }"
          aria-hidden="true"
        />
      </button>
      <button
        class="icon-btn action-icon"
        type="button"
        aria-label="打开保存目录"
        title="在文件资源管理器中打开保存位置"
        :disabled="isBusy"
        @click="openFolder"
      >
        <LoaderCircle v-if="action === 'open'" :size="16" class="spin" aria-hidden="true" />
        <FolderOpen v-else :size="16" :stroke-width="1.9" aria-hidden="true" />
      </button>
      <button
        class="icon-btn action-icon danger"
        type="button"
        aria-label="移除任务"
        title="移除任务"
        :disabled="isBusy"
        @click="askRemove"
      >
        <Trash2 :size="16" :stroke-width="1.9" aria-hidden="true" />
      </button>
    </footer>

    <BaseModal
      :open="removeOpen"
      title="移除这个任务？"
      :subtitle="`「${task.name}」将从 Tide 的任务列表中移除。`"
      size="md"
      :close-disabled="removing"
      @close="closeRemove"
    >
      <template #icon>
        <Trash2 :size="19" :stroke-width="1.9" aria-hidden="true" />
      </template>

      <div class="remove-body">
        <label class="remove-option" :class="{ selected: !removeWithFiles }">
          <input
            type="radio"
            name="drawer-remove-mode"
            :checked="!removeWithFiles"
            :disabled="removing"
            @change="removeWithFiles = false"
          />
          <span class="remove-radio" aria-hidden="true"></span>
          <span class="remove-copy">
            <strong>仅移除任务</strong>
            <span>保留已写入磁盘的文件；之后重新添加同一资源时，可以继续利用已有数据。</span>
          </span>
        </label>

        <label class="remove-option remove-option-danger" :class="{ selected: removeWithFiles }">
          <input
            type="radio"
            name="drawer-remove-mode"
            :checked="removeWithFiles"
            :disabled="removing"
            @change="removeWithFiles = true"
          />
          <span class="remove-radio" aria-hidden="true"></span>
          <span class="remove-copy">
            <strong>同时删除已下载文件</strong>
            <span>从保存目录中移除这个任务的本地文件，此操作无法在 Tide 内撤销。</span>
          </span>
        </label>

        <p class="remove-warning">
          <TriangleAlert :size="14" :stroke-width="1.9" aria-hidden="true" />
          <span>正在下载或做种的任务会立即停止。</span>
        </p>

        <p v-if="removeError" class="remove-error" role="alert">{{ removeError }}</p>
      </div>

      <template #footer>
        <button class="btn btn-ghost" type="button" :disabled="removing" @click="closeRemove">
          取消
        </button>
        <button class="btn btn-danger" type="button" :disabled="removing" @click="confirmRemoval">
          <LoaderCircle v-if="removing" :size="15" class="spin" aria-hidden="true" />
          {{ removing ? '正在移除…' : removeWithFiles ? '删除文件并移除' : '移除任务' }}
        </button>
      </template>
    </BaseModal>
  </aside>
</template>

<style scoped>
.drawer {
  --drawer-accent: var(--mint);
  --drawer-wash: var(--mint-wash);
  --drawer-line: rgba(126, 220, 197, 0.2);
  position: absolute;
  z-index: 30;
  top: 18px;
  right: 18px;
  bottom: 18px;
  display: flex;
  flex-direction: column;
  width: 358px;
  overflow: hidden;
  border: 1px solid rgba(164, 229, 212, 0.15);
  border-radius: 24px;
  background:
    radial-gradient(320px 170px at 12% 0%, rgba(84, 177, 157, 0.11), transparent 70%),
    linear-gradient(180deg, #10231e 0%, #091512 100%);
  box-shadow:
    0 32px 80px -26px rgba(0, 0, 0, 0.82),
    inset 0 1px 0 rgba(255, 255, 255, 0.05);
}

.drawer.tone-sea {
  --drawer-accent: var(--sea);
  --drawer-wash: var(--sea-wash);
  --drawer-line: rgba(120, 198, 221, 0.2);
}

.drawer.tone-amber {
  --drawer-accent: var(--amber);
  --drawer-wash: var(--amber-wash);
  --drawer-line: rgba(227, 184, 115, 0.2);
}

.drawer.tone-rose {
  --drawer-accent: var(--rose);
  --drawer-wash: var(--rose-wash);
  --drawer-line: rgba(238, 146, 133, 0.2);
}

.drawer.tone-muted {
  --drawer-accent: #9bb3ab;
  --drawer-wash: rgba(155, 179, 171, 0.09);
  --drawer-line: rgba(155, 179, 171, 0.17);
}

.drawer-head {
  flex: none;
  padding: 18px 14px 13px 18px;
  border-bottom: 1px solid rgba(156, 220, 203, 0.075);
}

.drawer-title-row {
  display: flex;
  align-items: flex-start;
  gap: 11px;
}

.state-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 42px;
  height: 42px;
  border: 1px solid var(--drawer-line);
  border-radius: 14px;
  background: var(--drawer-wash);
  color: var(--drawer-accent);
}

.drawer-titles {
  flex: 1;
  min-width: 0;
  padding-top: 1px;
}

.eyebrow {
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 9.5px;
  font-weight: 500;
  letter-spacing: 0.15em;
}

.drawer-titles h2 {
  display: -webkit-box;
  margin: 4px 0 0;
  overflow: hidden;
  color: var(--text);
  font-family: var(--font-display);
  font-size: 17px;
  font-weight: 600;
  letter-spacing: -0.012em;
  line-height: 1.4;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  user-select: text;
}

.drawer-close {
  flex: none;
  margin-top: -4px;
  margin-right: -3px;
  width: 32px;
  height: 32px;
}

.drawer-tags {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 11px;
  padding-left: 53px;
}

.state-pill {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 5px;
  height: 21px;
  padding: 0 8px;
  border: 1px solid var(--drawer-line);
  border-radius: 999px;
  background: var(--drawer-wash);
  color: var(--drawer-accent);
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

.drawer-desc {
  min-width: 0;
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1.45;
}

.drawer-scroll {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 11px;
  min-height: 0;
  padding: 13px 15px 8px;
  overflow-y: auto;
}

.progress-card {
  padding: 14px 14px 12px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: rgba(4, 13, 11, 0.4);
}

.progress-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
}

.overline {
  padding-bottom: 4px;
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.progress-big {
  color: var(--text);
  font-size: 33px;
  font-weight: 550;
  letter-spacing: -0.06em;
  line-height: 1;
}

.progress-track {
  position: relative;
  height: 5px;
  margin-top: 12px;
  overflow: hidden;
  border-radius: 999px;
  background: rgba(2, 9, 7, 0.62);
  box-shadow: inset 0 0 0 1px rgba(156, 220, 203, 0.035);
}

.progress-fill {
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, rgba(60, 131, 117, 0.62) 0%, var(--drawer-accent) 100%);
  box-shadow: 0 0 14px -2px var(--drawer-accent);
  transition: width 0.5s var(--ease-out);
}

.progress-track.indeterminate .progress-fill {
  width: 32% !important;
  opacity: 0.82;
  animation: drawer-indeterminate 1.7s ease-in-out infinite;
  transition: none;
}

.progress-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 8px;
  color: var(--text-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 1.45;
}

.progress-foot span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.stat-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.stat-card {
  min-width: 0;
  padding: 10px 12px 11px;
  border: 1px solid var(--line);
  border-radius: 13px;
  background: rgba(156, 220, 203, 0.032);
}

.stat-label {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--text-muted);
  font-size: 10.5px;
  letter-spacing: 0.025em;
  line-height: 1.4;
}

.stat-value {
  display: flex;
  align-items: baseline;
  gap: 4px;
  min-height: 23px;
  margin-top: 5px;
}

.stat-number {
  color: var(--text);
  font-size: 17px;
  font-weight: 550;
  letter-spacing: -0.04em;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
}

.stat-number.stat-accent {
  color: var(--drawer-accent);
}

.stat-unit {
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: -0.02em;
}

.stat-text {
  overflow: hidden;
  color: var(--text);
  font-size: 14.5px;
  font-weight: 550;
  letter-spacing: -0.01em;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task-error {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid rgba(238, 146, 133, 0.18);
  border-radius: 12px;
  background: rgba(238, 146, 133, 0.075);
  color: #f0b2aa;
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
  user-select: text;
}

.task-error svg {
  flex: none;
  margin-top: 2px;
}

.panel {
  padding: 12px 13px 10px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: rgba(5, 15, 13, 0.32);
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 4px;
}

.panel-head h3 {
  margin: 0;
  color: var(--text-soft);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.025em;
}

.panel-count {
  color: var(--text-faint);
  font-size: 10.5px;
}

.files-placeholder {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 1px 7px;
  color: var(--text-muted);
  font-size: 11.5px;
  line-height: 1.6;
}

.files-placeholder svg {
  flex: none;
  color: var(--text-faint);
}

.files-error {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 1px 6px;
  color: #e7ada5;
  font-size: 11.5px;
  line-height: 1.6;
  overflow-wrap: anywhere;
  user-select: text;
}

.inline-action {
  flex: none;
  padding: 2px 6px;
  border-radius: 7px;
  color: var(--mint);
  font-size: 11.5px;
  font-weight: 500;
}

.inline-action:hover {
  background: var(--mint-wash);
}

.file-list {
  display: flex;
  flex-direction: column;
  max-height: 186px;
  margin: 0;
  padding: 0 2px 0 0;
  overflow-y: auto;
  list-style: none;
}

.file-row {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  padding: 7px 1px;
  border-top: 1px solid rgba(156, 220, 203, 0.055);
  color: var(--text-muted);
  font-size: 11.5px;
  line-height: 1.5;
}

.file-row:first-child {
  border-top: none;
}

.file-row svg {
  flex: none;
  color: var(--text-faint);
}

.file-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--text-soft);
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: text;
}

.file-size {
  flex: none;
  color: var(--text-faint);
  font-size: 10.5px;
  white-space: nowrap;
}

.info-list {
  margin: 0;
  padding-top: 3px;
}

.info-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  padding: 7px 0;
  border-top: 1px solid rgba(156, 220, 203, 0.055);
  font-size: 11.5px;
  line-height: 1.6;
}

.info-row:first-child {
  border-top: none;
}

.info-row dt {
  flex: none;
  color: var(--text-faint);
}

.info-row dd {
  min-width: 0;
  max-width: 72%;
  margin: 0;
  color: var(--text-soft);
  text-align: right;
  overflow-wrap: anywhere;
  user-select: text;
}

.hash-button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 8px;
  border: 1px solid rgba(126, 220, 197, 0.15);
  border-radius: 8px;
  background: var(--mint-wash);
  color: var(--mint);
  font-size: 10.5px;
  letter-spacing: -0.02em;
  transition:
    background 0.15s ease,
    color 0.15s ease;
}

.hash-button:hover {
  background: rgba(126, 220, 197, 0.16);
  color: var(--mint-bright);
}

.drawer-actions {
  display: flex;
  align-items: center;
  flex: none;
  gap: 8px;
  padding: 12px 15px 15px;
  border-top: 1px solid rgba(156, 220, 203, 0.075);
  background: rgba(4, 13, 11, 0.2);
}

.drawer-main-action {
  flex: 1;
  height: 40px;
  min-width: 0;
  border-radius: 12px;
  font-size: 12.5px;
}

.action-icon {
  width: 40px;
  height: 40px;
  border: 1px solid var(--line-strong);
  border-radius: 12px;
  background: rgba(139, 201, 185, 0.05);
}

.action-icon:hover:not(:disabled) {
  border-color: rgba(156, 220, 203, 0.3);
  background: rgba(139, 201, 185, 0.11);
}

.action-icon.danger:hover:not(:disabled) {
  border-color: rgba(238, 146, 133, 0.24);
  background: var(--rose-wash);
  color: var(--rose);
}

.remove-body {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.remove-option {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  padding: 12px 13px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: rgba(156, 220, 203, 0.025);
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background 0.16s ease;
}

.remove-option:hover {
  border-color: rgba(156, 220, 203, 0.22);
}

.remove-option.selected {
  border-color: rgba(126, 220, 197, 0.3);
  background: rgba(126, 220, 197, 0.055);
}

.remove-option-danger.selected {
  border-color: rgba(238, 146, 133, 0.32);
  background: rgba(238, 146, 133, 0.07);
}

.remove-option input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.remove-radio {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 17px;
  height: 17px;
  margin-top: 2px;
  border: 1px solid rgba(156, 220, 203, 0.28);
  border-radius: 50%;
  transition:
    border-color 0.16s ease,
    background 0.16s ease;
}

.remove-option.selected .remove-radio {
  border-color: var(--mint);
  background: var(--mint);
  box-shadow: inset 0 0 0 3.5px #10231e;
}

.remove-option-danger.selected .remove-radio {
  border-color: var(--rose);
  background: var(--rose);
  box-shadow: inset 0 0 0 3.5px #10231e;
}

.remove-option input:focus-visible + .remove-radio {
  outline: 2px solid rgba(126, 220, 197, 0.8);
  outline-offset: 2px;
}

.remove-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.remove-copy strong {
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
}

.remove-copy span {
  color: var(--text-muted);
  font-size: 11.5px;
  line-height: 1.65;
}

.remove-warning {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin: 3px 2px 0;
  color: var(--text-muted);
  font-size: 11.5px;
  line-height: 1.6;
}

.remove-warning svg {
  flex: none;
  margin-top: 2px;
  color: var(--amber);
}

.remove-error {
  margin: 0;
  padding: 9px 11px;
  border: 1px solid rgba(238, 146, 133, 0.18);
  border-radius: 11px;
  background: rgba(238, 146, 133, 0.075);
  color: #f0b2aa;
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
  user-select: text;
}

@keyframes drawer-indeterminate {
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
</style>
