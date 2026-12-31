<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Download, Search, X } from 'lucide-vue-next'
import TitleBar from '@/components/TitleBar.vue'
import Sidebar from '@/components/Sidebar.vue'
import TelemetryBar from '@/components/TelemetryBar.vue'
import TorrentRow from '@/components/TorrentRow.vue'
import EmptyState from '@/components/EmptyState.vue'
import TorrentDrawer from '@/components/TorrentDrawer.vue'
import AddDialog from '@/components/AddDialog.vue'
import SettingsDialog from '@/components/SettingsDialog.vue'
import ToastStack from '@/components/ToastStack.vue'
import { useTideStore } from '@/stores/tide'
import { useUiStore } from '@/stores/ui'

const store = useTideStore()
const ui = useUiStore()

const searchRef = ref<HTMLInputElement | null>(null)
const dragActive = ref(false)
let dragDepth = 0
let lastRowTrigger: HTMLElement | null = null

watch(
  () => store.selectedId,
  (id, previous) => {
    if (id) {
      const active = document.activeElement
      if (active instanceof HTMLElement && active.classList.contains('row-select')) {
        lastRowTrigger = active
      }
      void nextTick(() => {
        const drawer = document.getElementById('torrent-details')
        const closeButton = drawer?.querySelector<HTMLElement>('.drawer-close')
        ;(closeButton ?? drawer)?.focus()
      })
      return
    }
    if (!previous) return
    void nextTick(() => {
      if (lastRowTrigger?.isConnected) lastRowTrigger.focus()
      else searchRef.value?.focus()
      lastRowTrigger = null
    })
  }
)

const pageTitle = computed(() => (store.filter === 'all' ? '下载队列' : store.filterTitle))

const pageSummary = computed(() => {
  const query = store.query.trim()
  const visible = store.visibleTorrents.length
  const total = store.torrents.length
  if (query) return `“${query}”的搜索结果 · ${visible} 个`
  if (store.filter !== 'all') return `${visible} 个任务 · 恢复进度仍保存在本机`
  if (total === 0) return '把想保存的内容，安静地带回来'
  const active = store.counts.downloading
  if (active > 0) return `${active} 个任务正在传输 · 共 ${total} 个`
  return `${total} 个任务 · 此刻水面很平静`
})

const appVersion = computed(() => store.snapshot?.meta.version ?? store.engine?.version ?? '0.1.0')
const libtorrentLabel = computed(
  () => store.engine?.libtorrent ?? store.snapshot?.meta.libtorrent ?? '—'
)

function clearSearch(): void {
  store.query = ''
  searchRef.value?.focus()
}

function resetFilters(): void {
  store.setFilter('all')
  store.query = ''
}

function hasFiles(event: DragEvent): boolean {
  const transfer = event.dataTransfer
  if (!transfer) return false
  return Array.from(transfer.types ?? []).includes('Files')
}

function cancelDrag(): void {
  dragDepth = 0
  dragActive.value = false
}

function onDragEnter(event: DragEvent): void {
  if (!hasFiles(event)) return
  dragDepth += 1
  dragActive.value = true
}

function onDragOver(event: DragEvent): void {
  if (!hasFiles(event)) return
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
}

function onDragLeave(event: DragEvent): void {
  if (!hasFiles(event)) return
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0) dragActive.value = false
}

function onDrop(event: DragEvent): void {
  cancelDrag()
  const list = event.dataTransfer?.files
  if (!list || list.length === 0) return

  const files = Array.from(list)
  const chosen = files.find((file) => file.name.toLowerCase().endsWith('.torrent'))
  if (!chosen) {
    ui.toast('只能拖入 .torrent 种子文件；磁力链接请使用“添加下载”', 'error')
    return
  }

  let path = ''
  try {
    path = window.tide.files.getPathForFile(chosen)
  } catch {
    path = ''
  }
  if (!path) {
    ui.toast('无法读取这个文件的本地路径，请改用“添加下载”选择种子', 'error')
    return
  }
  ui.openAdd(path)
}

function onGlobalKeydown(event: KeyboardEvent): void {
  // An open BaseModal owns keyboard handling (focus trap + Escape) inside the dialog.
  if (document.querySelector('[aria-modal="true"]')) return

  const modifier = event.ctrlKey || event.metaKey
  const key = event.key.toLowerCase()
  if (modifier && key === ',') {
    event.preventDefault()
    ui.openSettings()
    return
  }
  if (modifier && key === 'n') {
    event.preventDefault()
    ui.openAdd()
    return
  }
  if (modifier && key === 'f') {
    event.preventDefault()
    searchRef.value?.focus()
    searchRef.value?.select()
    return
  }
  if (event.key === 'Escape' && store.selectedId) {
    event.preventDefault()
    store.closeDrawer()
  }
}

onMounted(() => {
  void store.init()
  window.addEventListener('keydown', onGlobalKeydown)
  window.addEventListener('blur', cancelDrag)
  window.addEventListener('dragend', cancelDrag)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown)
  window.removeEventListener('blur', cancelDrag)
  window.removeEventListener('dragend', cancelDrag)
})
</script>

<template>
  <div
    class="app-root"
    @dragenter.prevent="onDragEnter"
    @dragover.prevent="onDragOver"
    @dragleave.prevent="onDragLeave"
    @drop.prevent="onDrop"
  >
    <div class="ambient" aria-hidden="true">
      <span class="orb orb-a"></span>
      <span class="orb orb-b"></span>
      <span class="orb orb-c"></span>
    </div>

    <TitleBar />

    <div class="workspace">
      <Sidebar />

      <main class="main-content" :class="{ 'drawer-open': Boolean(store.selectedTask) }">
        <div class="content-scroll">
          <TelemetryBar />

          <section class="library" aria-label="下载队列">
            <header class="library-head">
              <div class="library-title">
                <div class="title-row">
                  <h1>{{ pageTitle }}</h1>
                  <span
                    v-if="store.filter === 'all' && !store.query.trim() && store.torrents.length > 0"
                    class="title-count mono"
                  >
                    {{ store.torrents.length }}
                  </span>
                </div>
                <p>{{ pageSummary }}</p>
              </div>

              <div class="library-tools">
                <div class="search-box" :class="{ filled: Boolean(store.query) }" role="search" aria-label="搜索任务">
                  <Search :size="15" :stroke-width="1.9" aria-hidden="true" />
                  <input
                    ref="searchRef"
                    v-model="store.query"
                    class="search-input"
                    type="search"
                    placeholder="搜索任务名称或哈希"
                    aria-label="搜索任务名称或哈希"
                    spellcheck="false"
                    autocomplete="off"
                  />
                  <button
                    v-if="store.query"
                    class="search-clear"
                    type="button"
                    aria-label="清除搜索"
                    title="清除搜索"
                    @click="clearSearch"
                  >
                    <X :size="14" :stroke-width="1.9" aria-hidden="true" />
                  </button>
                  <kbd v-else class="search-kbd">Ctrl F</kbd>
                </div>
              </div>
            </header>

            <TransitionGroup
              v-if="store.visibleTorrents.length > 0"
              name="task"
              tag="ul"
              class="task-list"
              aria-label="任务列表"
            >
              <li
                v-for="task in store.visibleTorrents"
                :key="task.id"
                class="task-list-item"
              >
                <TorrentRow
                  :task="task"
                  :selected="store.selectedId === task.id"
                  @select="store.select"
                />
              </li>
            </TransitionGroup>

            <EmptyState
              v-else
              :has-tasks="store.torrents.length > 0"
              :filtered="store.isFiltered"
              :searching="store.query.trim().length > 0"
              :status="store.status"
              :error="store.engineError"
              @add="ui.openAdd()"
              @reset="resetFilters"
            />
          </section>

          <footer class="app-foot">
            <span>Tide {{ appVersion }}</span>
            <span class="foot-dot" aria-hidden="true"></span>
            <span>libtorrent {{ libtorrentLabel }}</span>
            <span class="foot-dot" aria-hidden="true"></span>
            <span class="foot-motto">文件、进度与记录，只留在这台电脑。</span>
          </footer>
        </div>

        <Transition name="drawer">
          <TorrentDrawer
            v-if="store.selectedTask"
            :key="store.selectedTask.id"
            :task="store.selectedTask"
          />
        </Transition>
      </main>
    </div>

    <AddDialog :open="ui.addOpen" />
    <SettingsDialog :open="ui.settingsOpen" />
    <ToastStack />

    <Transition name="drop">
      <div v-if="dragActive" class="drop-veil" aria-hidden="true">
        <div class="drop-frame">
          <span class="drop-icon">
            <Download :size="29" :stroke-width="1.7" />
          </span>
          <strong>松开以添加种子</strong>
          <p>把 .torrent 文件放到这里，随后选择它的保存位置。</p>
          <span class="drop-format mono">.torrent</span>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.app-root {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100vh;
  overflow: hidden;
  background: #06100d;
  isolation: isolate;
}

.ambient {
  display: none;
}

.orb {
  position: absolute;
  border-radius: 50%;
  filter: blur(62px);
  opacity: 0.7;
}

.orb-a {
  top: -230px;
  left: 18%;
  width: 600px;
  height: 500px;
  background: radial-gradient(circle, rgba(66, 165, 143, 0.23) 0%, transparent 68%);
}

.orb-b {
  right: -160px;
  bottom: -220px;
  width: 560px;
  height: 560px;
  background: radial-gradient(circle, rgba(74, 143, 165, 0.17) 0%, transparent 68%);
}

.orb-c {
  bottom: 16%;
  left: -180px;
  width: 420px;
  height: 420px;
  background: radial-gradient(circle, rgba(54, 124, 106, 0.15) 0%, transparent 70%);
}

.workspace {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: 232px minmax(0, 1fr);
  flex: 1;
  min-height: 0;
}

.main-content {
  position: relative;
  min-width: 0;
  min-height: 0;
  padding: 22px 26px 0 28px;
  overflow: hidden;
  transition: padding-right 0.32s var(--ease-out);
}

.main-content.drawer-open {
  padding-right: 30px;
}

.content-scroll {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding-right: 4px;
  padding-bottom: 12px;
  overflow-y: auto;
  scrollbar-gutter: stable;
}

.library {
  display: flex;
  flex: 1;
  flex-direction: column;
  /* Let the library keep its intrinsic height on short windows; the page
     scrolls instead of letting the empty state cover the footer. */
  min-height: auto;
  margin-top: 21px;
}

.library-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px 18px;
  margin-bottom: 13px;
  padding: 0 3px 0 2px;
}

.library-title {
  min-width: 0;
}

.title-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.title-row h1 {
  margin: 0;
  color: var(--text);
  font-family: var(--font-display);
  font-size: 23px;
  font-weight: 600;
  letter-spacing: -0.022em;
  line-height: 1.25;
}

.title-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 21px;
  min-width: 26px;
  padding: 0 7px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: rgba(156, 220, 203, 0.035);
  color: var(--text-muted);
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1;
}

.library-title p {
  min-height: 19px;
  margin: 5px 0 0;
  color: var(--text-muted);
  font-size: 12px;
  letter-spacing: 0.012em;
  line-height: 1.6;
}

.library-tools {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: none;
}

.search-box {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 264px;
  max-width: 100%;
  height: 40px;
  padding: 0 9px 0 12px;
  border: 1px solid var(--line);
  border-radius: 13px;
  background: rgba(4, 13, 11, 0.42);
  color: var(--text-muted);
  transition:
    border-color 0.16s ease,
    background 0.16s ease,
    box-shadow 0.16s ease;
}

.search-box:hover {
  border-color: var(--line-strong);
}

.search-box:focus-within {
  border-color: rgba(126, 220, 197, 0.4);
  background: rgba(4, 13, 11, 0.62);
  box-shadow: 0 0 0 3px rgba(126, 220, 197, 0.075);
}

.search-box > svg {
  flex: none;
  color: var(--text-muted);
  transition: color 0.16s ease;
}

.search-box:focus-within > svg,
.search-box.filled > svg {
  color: var(--mint);
}

.search-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text);
  font-size: 12.5px;
  line-height: 1.4;
  user-select: text;
}

.search-input::-webkit-search-cancel-button {
  display: none;
}

.search-input::placeholder {
  color: var(--text-faint);
}

.search-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 8px;
  color: var(--text-muted);
  transition:
    background 0.15s ease,
    color 0.15s ease;
}

.search-clear:hover {
  background: rgba(154, 218, 201, 0.09);
  color: var(--text);
}

.search-kbd {
  flex: none;
  padding: 4px 6px;
  border: 1px solid rgba(156, 220, 203, 0.095);
  border-radius: 6px;
  background: rgba(156, 220, 203, 0.03);
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 400;
  letter-spacing: -0.02em;
  line-height: 1;
  white-space: nowrap;
}

.task-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.task-list-item {
  min-width: 0;
}

.task-enter-active,
.task-leave-active {
  transition:
    opacity 0.22s ease,
    transform 0.26s var(--ease-out);
}

.task-enter-from {
  opacity: 0;
  transform: translateY(-7px) scale(0.992);
}

.task-leave-to {
  opacity: 0;
  transform: translateX(10px) scale(0.985);
}

.task-move {
  transition: transform 0.28s var(--ease-out);
}

.app-foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  margin-top: 17px;
  padding: 7px 3px 3px;
  color: var(--text-faint);
  font-size: 10.5px;
  letter-spacing: 0.025em;
  line-height: 1.6;
}

.foot-dot {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: var(--text-faint);
  opacity: 0.8;
}

.foot-motto {
  color: var(--text-faint);
}

.drawer-enter-active,
.drawer-leave-active {
  transition:
    opacity 0.22s ease,
    transform 0.3s var(--ease-out);
}

.drawer-enter-from,
.drawer-leave-to {
  opacity: 0;
  transform: translateX(17px) scale(0.985);
}

.drop-veil {
  position: fixed;
  z-index: 1100;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 28px;
  background: rgba(2, 10, 8, 0.86);
  -webkit-app-region: no-drag;
  pointer-events: none;
}

.drop-frame {
  display: flex;
  align-items: center;
  flex-direction: column;
  gap: 7px;
  width: min(500px, 100%);
  padding: 42px 30px 35px;
  border: 1px dashed rgba(126, 220, 197, 0.48);
  border-radius: 20px;
  background: #0b1b17;
  box-shadow: 0 24px 56px -28px rgba(0, 0, 0, 0.85);
  text-align: center;
}

.drop-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 66px;
  height: 66px;
  margin-bottom: 11px;
  border: 1px solid rgba(126, 220, 197, 0.3);
  border-radius: 16px;
  background: rgba(126, 220, 197, 0.1);
  box-shadow: none;
  color: var(--mint);
}

.drop-frame strong {
  color: var(--text);
  font-family: var(--font-display);
  font-size: 21px;
  font-weight: 600;
  letter-spacing: -0.012em;
}

.drop-frame p {
  margin: 2px 0 13px;
  color: var(--text-muted);
  font-size: 12.5px;
  line-height: 1.7;
}

.drop-format {
  display: inline-flex;
  padding: 4px 10px;
  border: 1px solid rgba(126, 220, 197, 0.16);
  border-radius: 8px;
  background: rgba(126, 220, 197, 0.06);
  color: var(--mint);
  font-size: 10.5px;
}

.drop-enter-active,
.drop-leave-active {
  transition: opacity 0.18s ease;
}

.drop-enter-from,
.drop-leave-to {
  opacity: 0;
}

@media (min-width: 1320px) {
  .main-content.drawer-open {
    padding-right: 398px;
  }
}

@media (max-width: 1120px) {
  .main-content {
    padding-right: 20px;
    padding-left: 22px;
  }

  .search-box {
    width: 232px;
  }
}

@media (max-width: 1020px) {
  .search-kbd {
    display: none;
  }
}
</style>
