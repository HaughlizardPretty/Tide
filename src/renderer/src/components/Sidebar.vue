<script setup lang="ts">
import { computed, type Component } from 'vue'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  CircleCheck,
  CirclePause,
  ListFilter,
  Settings2,
  TriangleAlert
} from 'lucide-vue-next'
import { FILTER_LABELS, type TaskFilter } from '@/lib/filter'
import { formatInteger } from '@/lib/format'
import { useTideStore } from '@/stores/tide'
import { useUiStore } from '@/stores/ui'

const store = useTideStore()
const ui = useUiStore()

interface NavItem {
  key: TaskFilter
  icon: Component
}

const navItems: NavItem[] = [
  { key: 'all', icon: ListFilter },
  { key: 'downloading', icon: ArrowDownToLine },
  { key: 'seeding', icon: ArrowUpFromLine },
  { key: 'completed', icon: CircleCheck },
  { key: 'paused', icon: CirclePause },
  { key: 'error', icon: TriangleAlert }
]

const statusLabel = computed(() => {
  switch (store.status) {
    case 'ready':
      return '引擎在线'
    case 'starting':
      return '正在唤醒引擎'
    case 'restarting':
      return '引擎正在重连'
    case 'failed':
      return '引擎离线'
    case 'stopped':
      return '引擎已停止'
    default:
      return '引擎状态未知'
  }
})

const libtorrentVersion = computed(
  () => store.engine?.libtorrent ?? store.snapshot?.meta.libtorrent ?? '—'
)
const hasConnectionIssue = computed(
  () =>
    Boolean(store.engineError) &&
    (store.status === 'failed' || store.status === 'restarting')
)
</script>

<template>
  <aside class="sidebar">
    <div class="sidebar-scroll">
      <p class="eyebrow">下载库</p>
      <nav class="nav" aria-label="按状态筛选任务">
        <button
          v-for="item in navItems"
          :key="item.key"
          class="nav-item"
          :class="{ active: store.filter === item.key }"
          type="button"
          :aria-current="store.filter === item.key ? 'page' : undefined"
          @click="store.setFilter(item.key)"
        >
          <component :is="item.icon" :size="17" :stroke-width="1.8" aria-hidden="true" />
          <span class="nav-label">{{ FILTER_LABELS[item.key] }}</span>
          <span class="nav-count mono" :class="{ zero: store.counts[item.key] === 0 }">
            {{ store.counts[item.key] }}
          </span>
        </button>
      </nav>

      <div class="sidebar-whisper" aria-hidden="true">
        <span class="whisper-line"></span>
        <span>静水流深</span>
      </div>
    </div>

    <div class="sidebar-footer">
      <div
        class="engine-card"
        :class="`is-${store.status}`"
        role="status"
        :title="store.engineError ?? undefined"
      >
        <div class="engine-top">
          <span class="engine-state">
            <span class="engine-dot" aria-hidden="true"></span>
            <span>{{ statusLabel }}</span>
          </span>
          <span class="engine-version mono" :title="`libtorrent ${libtorrentVersion}`">
            lt {{ libtorrentVersion }}
          </span>
        </div>
        <div class="engine-metrics">
          <div class="engine-metric">
            <span>DHT 节点</span>
            <strong class="mono">{{ formatInteger(store.stats?.dht_nodes ?? 0) }}</strong>
          </div>
          <div class="engine-metric">
            <span>监听端口</span>
            <strong class="mono">{{ store.stats?.listen_port || '—' }}</strong>
          </div>
        </div>
        <p v-if="hasConnectionIssue" class="engine-error">{{ store.engineError }}</p>
      </div>

      <button
        class="settings-link"
        type="button"
        aria-label="打开设置（Ctrl+,）"
        title="设置"
        @click="ui.openSettings()"
      >
        <Settings2 :size="17" :stroke-width="1.8" aria-hidden="true" />
        <span>设置</span>
        <kbd>Ctrl ,</kbd>
      </button>
    </div>
  </aside>
</template>

<style scoped>
.sidebar {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 24px 13px 16px 15px;
  border-right: 1px solid rgba(156, 220, 203, 0.075);
  background: linear-gradient(180deg, rgba(9, 23, 20, 0.55) 0%, rgba(5, 13, 11, 0.22) 100%);
}

.sidebar-scroll {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.eyebrow {
  margin: 0 0 12px 12px;
  color: var(--text-muted);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.19em;
}

.nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.nav-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  height: 41px;
  padding: 0 12px 0 13px;
  border: 1px solid transparent;
  border-radius: 12px;
  color: var(--text-soft);
  font-size: 13.5px;
  font-weight: 500;
  text-align: left;
  transition:
    background 0.16s ease,
    color 0.16s ease,
    border-color 0.16s ease;
}

.nav-item :deep(svg) {
  flex: none;
  color: var(--text-muted);
  transition: color 0.16s ease;
}

.nav-item:hover:not(.active) {
  background: rgba(154, 218, 201, 0.055);
  color: var(--text);
}

.nav-item:hover:not(.active) :deep(svg) {
  color: var(--text-soft);
}

.nav-item.active {
  border-color: rgba(126, 220, 197, 0.11);
  background: linear-gradient(90deg, rgba(126, 220, 197, 0.16) 0%, rgba(126, 220, 197, 0.035) 100%);
  color: var(--mint-bright);
}

.nav-item.active :deep(svg) {
  color: var(--mint);
}

.nav-item.active::before {
  position: absolute;
  top: 11px;
  bottom: 11px;
  left: -1px;
  width: 3px;
  border-radius: 99px;
  background: var(--mint);
  box-shadow: 0 0 13px rgba(126, 220, 197, 0.65);
  content: '';
}

.nav-label {
  flex: 1;
  white-space: nowrap;
}

.nav-count {
  min-width: 26px;
  height: 21px;
  padding: 0 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(156, 220, 203, 0.08);
  border-radius: 7px;
  background: rgba(4, 12, 10, 0.3);
  color: var(--text-soft);
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1;
}

.nav-item.active .nav-count {
  border-color: rgba(126, 220, 197, 0.16);
  background: rgba(126, 220, 197, 0.1);
  color: var(--mint-bright);
}

.nav-count.zero {
  color: var(--text-faint);
}

.nav-item.active .nav-count.zero {
  color: rgba(180, 245, 229, 0.55);
}

.sidebar-whisper {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: auto 12px 10px;
  padding-top: 28px;
  color: var(--text-faint);
  font-size: 10.5px;
  letter-spacing: 0.2em;
  opacity: 0.8;
}

.whisper-line {
  flex: none;
  width: 20px;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(156, 220, 203, 0.35));
}

.sidebar-footer {
  flex: none;
  padding-top: 12px;
}

.engine-card {
  padding: 13px 13px 12px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: linear-gradient(160deg, rgba(19, 44, 37, 0.58) 0%, rgba(8, 22, 18, 0.52) 100%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.035);
}

.engine-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.engine-state {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  color: var(--text-soft);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.engine-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-faint);
}

.engine-card.is-ready .engine-dot {
  background: var(--mint);
  box-shadow: 0 0 0 3px rgba(126, 220, 197, 0.12), 0 0 10px rgba(126, 220, 197, 0.55);
}

.engine-card.is-ready .engine-state {
  color: #c4ece1;
}

.engine-card.is-starting .engine-dot,
.engine-card.is-restarting .engine-dot {
  background: var(--amber);
  animation: engine-pulse 1.5s ease-in-out infinite;
}

.engine-card.is-failed .engine-dot {
  background: var(--rose);
  box-shadow: 0 0 8px rgba(238, 146, 133, 0.5);
}

.engine-card.is-failed .engine-state {
  color: var(--rose);
}

.engine-version {
  flex: none;
  color: var(--text-faint);
  font-size: 10px;
  letter-spacing: -0.01em;
  white-space: nowrap;
}

.engine-metrics {
  display: grid;
  grid-template-columns: 1fr 1fr;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid rgba(156, 220, 203, 0.075);
}

.engine-metric {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.engine-metric + .engine-metric {
  padding-left: 12px;
  border-left: 1px solid rgba(156, 220, 203, 0.075);
}

.engine-metric span {
  color: var(--text-muted);
  font-size: 10.5px;
  letter-spacing: 0.03em;
}

.engine-metric strong {
  overflow: hidden;
  color: var(--text);
  font-size: 14px;
  font-weight: 550;
  letter-spacing: -0.02em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.engine-error {
  display: -webkit-box;
  margin: 9px 0 0;
  overflow: hidden;
  color: #eab2a9;
  font-size: 11px;
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.settings-link {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: 40px;
  margin-top: 7px;
  padding: 0 12px;
  border-radius: 11px;
  color: var(--text-soft);
  font-size: 13px;
  font-weight: 500;
  transition:
    background 0.16s ease,
    color 0.16s ease;
}

.settings-link:hover {
  background: rgba(154, 218, 201, 0.065);
  color: var(--text);
}

.settings-link :deep(svg) {
  color: var(--text-muted);
}

.settings-link kbd {
  margin-left: auto;
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 9.5px;
  font-weight: 400;
}

.engine-card.is-ready {
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.035),
    0 16px 30px -24px rgba(49, 131, 113, 0.55);
}

@keyframes engine-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.3;
  }
}
</style>
