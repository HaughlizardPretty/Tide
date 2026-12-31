<script setup lang="ts">
import { computed, type Component } from 'vue'
import { LoaderCircle, Plus, RotateCcw, Search, TriangleAlert, Waves } from 'lucide-vue-next'
import type { BridgeStatus } from '@shared/types'

const props = defineProps<{
  hasTasks: boolean
  filtered: boolean
  searching: boolean
  status: BridgeStatus
  error: string | null
}>()

const emit = defineEmits<{
  add: []
  reset: []
}>()

type EmptyMode = 'loading' | 'offline' | 'filtered' | 'empty'

const mode = computed<EmptyMode>(() => {
  if (!props.hasTasks) {
    if (props.status === 'failed') return 'offline'
    if (props.status !== 'ready') return 'loading'
  }
  if (props.filtered) return 'filtered'
  return 'empty'
})

const coreIcon = computed<Component>(() => {
  if (mode.value === 'loading') return LoaderCircle
  if (mode.value === 'offline') return TriangleAlert
  if (mode.value === 'filtered') return Search
  return Waves
})
</script>

<template>
  <div class="empty-state" :class="`mode-${mode}`">
    <div class="ripple-scene" aria-hidden="true">
      <span class="ripple-ring ring-one"></span>
      <span class="ripple-ring ring-two"></span>
      <span class="ripple-ring ring-three"></span>
      <span class="ripple-core">
        <component
          :is="coreIcon"
          :size="23"
          :stroke-width="1.8"
          :class="{ spin: mode === 'loading' }"
        />
      </span>
    </div>

    <template v-if="mode === 'loading'">
      <h2>正在唤醒下载引擎</h2>
      <p>本地 libtorrent 会话正在初始化，准备就绪后会自动刷新这里。</p>
      <span class="loading-pill">
        <LoaderCircle :size="13" class="spin" aria-hidden="true" />
        连接本地引擎中
      </span>
    </template>

    <template v-else-if="mode === 'offline'">
      <h2>下载引擎没有回应</h2>
      <p>后台引擎未能启动或已退出。请重新打开 Tide；如果问题持续出现，可以查看引擎日志。</p>
      <code v-if="error" class="error-snippet" :title="error">{{ error }}</code>
    </template>

    <template v-else-if="mode === 'filtered'">
      <h2>没有找到匹配的任务</h2>
      <p>
        {{ searching ? '换个关键词试试，或清除当前的筛选条件。' : '这个分类下暂时没有任务，可以切换到全部任务查看。' }}
      </p>
      <button class="btn btn-secondary" type="button" @click="emit('reset')">
        <RotateCcw :size="15" :stroke-width="1.9" aria-hidden="true" />
        查看全部任务
      </button>
    </template>

    <template v-else>
      <h2>水面还很安静</h2>
      <p>添加一个磁力链接，或者把 .torrent 文件拖进窗口，开始第一段下载。</p>
      <button class="btn btn-primary" type="button" @click="emit('add')">
        <Plus :size="17" :stroke-width="2.2" aria-hidden="true" />
        添加第一个下载
      </button>
      <span class="empty-hint">支持磁力链接 · 种子文件 · 断点续传</span>
    </template>
  </div>
</template>

<style scoped>
.empty-state {
  --empty-accent: var(--mint);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  min-height: 290px;
  padding: 20px 24px 36px;
  border: 1px dashed rgba(156, 220, 203, 0.13);
  border-radius: 22px;
  background: linear-gradient(180deg, rgba(15, 36, 30, 0.36) 0%, rgba(6, 16, 13, 0.16) 100%);
  text-align: center;
}

.mode-sea,
.mode-loading {
  --empty-accent: var(--sea);
}

.mode-offline {
  --empty-accent: var(--rose);
}

.ripple-scene {
  position: relative;
  width: 230px;
  height: 116px;
  margin-bottom: 6px;
  flex: none;
}

.ripple-scene::after {
  position: absolute;
  bottom: 8px;
  left: 50%;
  width: 230px;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(126, 220, 197, 0.24), transparent);
  transform: translateX(-50%);
  content: '';
}

.ripple-ring {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 190px;
  height: 82px;
  margin: -41px 0 0 -95px;
  border: 1px solid var(--empty-accent);
  border-radius: 50%;
  opacity: 0.36;
  animation: ripple-out 5s ease-out infinite;
}

.ring-one {
  opacity: 0.24;
  animation-delay: -1.6s;
}

.ring-two {
  opacity: 0.3;
  animation-delay: -3.2s;
}

.ring-three {
  opacity: 0.4;
  animation-delay: 0s;
}

.ripple-core {
  position: absolute;
  top: 50%;
  left: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 52px;
  height: 52px;
  margin: -26px 0 0 -26px;
  border: 1px solid color-mix(in srgb, var(--empty-accent) 30%, transparent);
  border-radius: 50%;
  background:
    radial-gradient(circle at 35% 25%, rgba(255, 255, 255, 0.13), transparent 55%),
    rgba(14, 38, 32, 0.92);
  box-shadow:
    0 0 0 8px color-mix(in srgb, var(--empty-accent) 7%, transparent),
    0 14px 34px -14px color-mix(in srgb, var(--empty-accent) 55%, transparent);
  color: var(--empty-accent);
}

.empty-state h2 {
  margin: 0;
  color: var(--text);
  font-family: var(--font-display);
  font-size: 21px;
  font-weight: 600;
  letter-spacing: -0.015em;
}

.empty-state p {
  max-width: 385px;
  margin: 9px auto 20px;
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1.75;
  user-select: text;
}

.empty-state .btn {
  height: 43px;
  padding: 0 19px;
}

.empty-hint {
  margin-top: 16px;
  color: var(--text-faint);
  font-size: 11px;
  letter-spacing: 0.04em;
}

.loading-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 31px;
  padding: 0 13px;
  border: 1px solid rgba(120, 198, 221, 0.14);
  border-radius: 999px;
  background: rgba(120, 198, 221, 0.07);
  color: #9cc9d6;
  font-size: 11.5px;
  letter-spacing: 0.02em;
}

.error-snippet {
  display: block;
  max-width: 440px;
  padding: 9px 12px;
  overflow: hidden;
  border: 1px solid rgba(238, 146, 133, 0.13);
  border-radius: 10px;
  background: rgba(238, 146, 133, 0.06);
  color: #d9a49c;
  font-family: var(--font-mono);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: text;
}

@keyframes ripple-out {
  0% {
    opacity: 0.5;
    transform: scale(0.38);
  }
  70% {
    opacity: 0.12;
  }
  100% {
    opacity: 0;
    transform: scale(1.12);
  }
}
</style>
