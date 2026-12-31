<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Copy, Minus, Square, X } from 'lucide-vue-next'
import { useTideStore } from '@/stores/tide'

const store = useTideStore()
const maximized = ref(false)

const statusLabel = computed(() => {
  switch (store.status) {
    case 'ready':
      return '引擎在线'
    case 'starting':
      return '正在启动'
    case 'restarting':
      return '重新连接中'
    case 'failed':
      return '引擎离线'
    case 'stopped':
      return '引擎已停止'
    default:
      return '引擎在线'
  }
})

onMounted(async () => {
  try {
    maximized.value = await window.tide.windowControls.isMaximized()
    window.tide.windowControls.onMaximizedChange((value) => {
      maximized.value = value
    })
  } catch {
    // Window controls remain usable even if the initial state probe fails.
  }
})

function toggleMaximize(): void {
  window.tide.windowControls.toggleMaximize()
}

function minimizeWindow(): void {
  window.tide.windowControls.minimize()
}

function closeWindow(): void {
  window.tide.windowControls.close()
}

function onTitlebarDoubleClick(event: MouseEvent): void {
  if ((event.target as HTMLElement | null)?.closest('button')) return
  toggleMaximize()
}
</script>

<template>
  <header class="titlebar" @dblclick="onTitlebarDoubleClick">
    <div class="brand" aria-label="Tide 本地下载器">
      <span class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none">
          <path
            d="M3.2 9.2c2.2-2.5 4.7-2.5 6.9 0s4.7 2.5 6.9 0 3.3-1.9 3.9-.9"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
          />
          <path
            d="M3.2 15.1c2.2-2.5 4.7-2.5 6.9 0s4.7 2.5 6.9 0 3.3-1.9 3.9-.9"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
          />
        </svg>
      </span>
      <span class="brand-name">Tide</span>
      <span class="brand-slash" aria-hidden="true"></span>
      <span class="brand-caption">本地下载器</span>
    </div>

    <div class="titlebar-drag" aria-hidden="true"></div>

    <div class="title-status" :class="`is-${store.status}`" :title="store.engineError ?? undefined">
      <span class="status-dot" aria-hidden="true"></span>
      <span>{{ statusLabel }}</span>
    </div>

    <div class="window-controls">
      <button
        class="window-btn"
        type="button"
        aria-label="最小化窗口"
        title="最小化"
        @click="minimizeWindow"
      >
        <Minus :size="15" :stroke-width="1.7" />
      </button>
      <button
        class="window-btn"
        type="button"
        :aria-label="maximized ? '还原窗口' : '最大化窗口'"
        :title="maximized ? '还原' : '最大化'"
        @click="toggleMaximize"
      >
        <Copy v-if="maximized" :size="12" :stroke-width="1.7" />
        <Square v-else :size="12" :stroke-width="1.7" />
      </button>
      <button
        class="window-btn window-btn-close"
        type="button"
        aria-label="关闭窗口"
        title="关闭"
        @click="closeWindow"
      >
        <X :size="16" :stroke-width="1.7" />
      </button>
    </div>
  </header>
</template>

<style scoped>
.titlebar {
  position: relative;
  z-index: 20;
  display: flex;
  align-items: center;
  flex: none;
  height: var(--titlebar-height);
  padding-left: 18px;
  border-bottom: 1px solid rgba(156, 220, 203, 0.065);
  background: rgba(4, 12, 10, 0.36);
  -webkit-app-region: drag;
}

.brand {
  display: flex;
  align-items: center;
  gap: 9px;
  flex: none;
}

.brand-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 25px;
  height: 25px;
  border: 1px solid rgba(220, 255, 246, 0.28);
  border-radius: 8px;
  background: linear-gradient(145deg, #b2f4e4 0%, #70d2bb 100%);
  box-shadow:
    0 5px 16px -5px rgba(112, 210, 187, 0.55),
    inset 0 1px 0 rgba(255, 255, 255, 0.42);
  color: #05261f;
}

.brand-name {
  color: var(--text);
  font-family: var(--font-display);
  font-size: 15px;
  font-weight: 650;
  letter-spacing: 0.005em;
}

.brand-slash {
  width: 1px;
  height: 12px;
  background: rgba(156, 220, 203, 0.2);
}

.brand-caption {
  color: var(--text-muted);
  font-size: 11.5px;
  font-weight: 500;
  letter-spacing: 0.08em;
}

.titlebar-drag {
  flex: 1;
  align-self: stretch;
}

.title-status {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  margin-right: 12px;
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.03em;
  white-space: nowrap;
  pointer-events: none;
}

.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-faint);
}

.title-status.is-ready {
  color: #99beb3;
}

.title-status.is-ready .status-dot {
  background: var(--mint);
  box-shadow: 0 0 10px rgba(126, 220, 197, 0.8);
}

.title-status.is-starting .status-dot,
.title-status.is-restarting .status-dot {
  background: var(--amber);
  animation: status-breathe 1.5s ease-in-out infinite;
}

.title-status.is-failed {
  color: var(--rose);
}

.title-status.is-failed .status-dot {
  background: var(--rose);
}

.window-controls {
  display: flex;
  align-self: stretch;
  flex: none;
  -webkit-app-region: no-drag;
}

.window-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 46px;
  color: var(--text-muted);
  transition:
    background 0.14s ease,
    color 0.14s ease;
}

.window-btn:hover {
  background: rgba(163, 223, 208, 0.09);
  color: var(--text);
}

.window-btn:focus-visible {
  outline-offset: -3px;
}

.window-btn-close:hover {
  background: #a83f39;
  color: #fff7f4;
}

@keyframes status-breathe {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}
</style>
