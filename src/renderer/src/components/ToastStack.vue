<script setup lang="ts">
import { CircleAlert, CircleCheck, Info, X } from 'lucide-vue-next'
import type { Component } from 'vue'
import type { ToastKind } from '@/stores/ui'
import { useUiStore } from '@/stores/ui'

const ui = useUiStore()

function iconFor(kind: ToastKind): Component {
  if (kind === 'success') return CircleCheck
  if (kind === 'error') return CircleAlert
  return Info
}
</script>

<template>
  <Teleport to="body">
    <TransitionGroup name="toast" tag="div" class="toast-stack" aria-live="polite">
      <div
        v-for="toast in ui.toasts"
        :key="toast.id"
        class="toast-item"
        :class="`toast-${toast.kind}`"
        :role="toast.kind === 'error' ? 'alert' : 'status'"
      >
        <span class="toast-icon" aria-hidden="true">
          <component :is="iconFor(toast.kind)" :size="17" :stroke-width="2" />
        </span>
        <span class="toast-message">{{ toast.message }}</span>
        <button
          class="toast-close"
          type="button"
          aria-label="关闭提示"
          title="关闭提示"
          @click="ui.dismissToast(toast.id)"
        >
          <X :size="14" :stroke-width="1.8" />
        </button>
      </div>
    </TransitionGroup>
  </Teleport>
</template>

<style scoped>
.toast-stack {
  position: fixed;
  z-index: 1300;
  top: 58px;
  right: 20px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 9px;
  max-width: min(430px, calc(100vw - 40px));
  pointer-events: none;
}

.toast-item {
  --toast-accent: var(--mint);
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 250px;
  max-width: 100%;
  padding: 11px 10px 11px 13px;
  border: 1px solid rgba(156, 220, 203, 0.15);
  border-radius: 14px;
  background: rgba(11, 27, 23, 0.95);
  box-shadow:
    0 22px 44px -24px rgba(0, 0, 0, 0.8),
    inset 0 1px 0 rgba(255, 255, 255, 0.04);
  backdrop-filter: blur(18px);
  color: var(--text);
  font-size: 13px;
  line-height: 1.55;
  pointer-events: auto;
}

.toast-success {
  --toast-accent: var(--mint);
}

.toast-error {
  --toast-accent: var(--rose);
  border-color: rgba(238, 146, 133, 0.2);
}

.toast-info {
  --toast-accent: var(--sea);
}

.toast-icon {
  display: inline-flex;
  flex: none;
  margin-top: 2px;
  color: var(--toast-accent);
}

.toast-message {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  user-select: text;
}

.toast-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 24px;
  height: 24px;
  margin-top: -1px;
  border-radius: 8px;
  color: var(--text-muted);
  transition:
    background 0.15s ease,
    color 0.15s ease;
}

.toast-close:hover {
  background: rgba(154, 218, 201, 0.09);
  color: var(--text);
}

.toast-enter-active,
.toast-leave-active {
  transition:
    opacity 0.22s ease,
    transform 0.25s var(--ease-out);
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateX(14px) scale(0.97);
}
</style>
