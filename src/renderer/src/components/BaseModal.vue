<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'

const props = withDefaults(
  defineProps<{
    open: boolean
    title: string
    subtitle?: string
    size?: 'md' | 'lg'
    closeDisabled?: boolean
  }>(),
  { size: 'md', closeDisabled: false, subtitle: '' }
)

const emit = defineEmits<{
  close: []
}>()

const dialogRef = ref<HTMLElement | null>(null)
let lastActive: HTMLElement | null = null

watch(
  () => props.open,
  async (isOpen) => {
    if (isOpen) {
      lastActive = document.activeElement instanceof HTMLElement ? document.activeElement : null
      await nextTick()
      dialogRef.value?.focus()
    } else {
      const target = lastActive
      lastActive = null
      await nextTick()
      if (target && document.contains(target)) target.focus()
    }
  },
  { flush: 'post' }
)

function requestClose(): void {
  if (!props.closeDisabled) emit('close')
}

function focusableElements(): HTMLElement[] {
  const root = dialogRef.value
  if (!root) return []
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((element) => element.getClientRects().length > 0)
}

function onCardKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    requestClose()
    return
  }
  if (event.key !== 'Tab') return
  const items = focusableElements()
  if (items.length === 0) {
    event.preventDefault()
    dialogRef.value?.focus()
    return
  }
  const first = items[0] as HTMLElement
  const last = items[items.length - 1] as HTMLElement
  const active = document.activeElement
  if (event.shiftKey) {
    if (active === first || active === dialogRef.value || !dialogRef.value?.contains(active)) {
      event.preventDefault()
      last.focus()
    }
  } else if (active === last) {
    event.preventDefault()
    first.focus()
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div v-if="open" class="modal-layer" @mousedown.self="requestClose">
        <section
          ref="dialogRef"
          class="modal-card"
          :class="`modal-${size}`"
          role="dialog"
          aria-modal="true"
          :aria-label="title"
          tabindex="-1"
          @keydown="onCardKeydown"
        >
          <header class="modal-head">
            <div class="modal-heading">
              <span class="modal-icon">
                <slot name="icon" />
              </span>
              <div class="modal-titles">
                <h2>{{ title }}</h2>
                <p v-if="subtitle">{{ subtitle }}</p>
              </div>
            </div>
            <button
              class="icon-btn modal-close"
              type="button"
              aria-label="关闭对话框"
              title="关闭 (Esc)"
              :disabled="closeDisabled"
              @click="requestClose"
            >
              <X :size="18" :stroke-width="1.8" />
            </button>
          </header>

          <div class="modal-body">
            <slot />
          </div>

          <footer v-if="$slots.footer" class="modal-footer">
            <slot name="footer" />
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.modal-layer {
  position: fixed;
  z-index: 1000;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(1, 7, 6, 0.67);
  backdrop-filter: blur(10px);
  -webkit-app-region: no-drag;
}

.modal-card {
  display: flex;
  flex-direction: column;
  width: min(100%, 540px);
  max-height: calc(100vh - 48px);
  overflow: hidden;
  border: 1px solid rgba(164, 229, 212, 0.15);
  border-radius: 24px;
  background:
    radial-gradient(420px 190px at 0% 0%, rgba(84, 177, 157, 0.13), transparent 70%),
    linear-gradient(180deg, #10231e 0%, #0a1714 100%);
  box-shadow:
    0 36px 100px -28px rgba(0, 0, 0, 0.82),
    inset 0 1px 0 rgba(255, 255, 255, 0.055);
}

.modal-lg {
  width: min(100%, 604px);
}

.modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
  padding: 24px 22px 17px 25px;
}

.modal-heading {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  min-width: 0;
}

.modal-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 40px;
  height: 40px;
  border: 1px solid rgba(126, 220, 197, 0.16);
  border-radius: 13px;
  background: linear-gradient(150deg, rgba(126, 220, 197, 0.17), rgba(126, 220, 197, 0.05));
  color: var(--mint);
}

.modal-titles {
  min-width: 0;
}

.modal-titles h2 {
  margin: 0;
  color: var(--text);
  font-family: var(--font-display);
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -0.015em;
  line-height: 1.35;
}

.modal-titles p {
  margin: 5px 0 0;
  color: var(--text-muted);
  font-size: 12.5px;
  line-height: 1.65;
}

.modal-close {
  flex: none;
  margin-top: -2px;
  margin-right: -3px;
}

.modal-body {
  padding: 2px 25px 22px;
  overflow-y: auto;
  color: var(--text);
}

.modal-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 10px;
  padding: 15px 25px 20px;
  border-top: 1px solid rgba(156, 220, 203, 0.075);
  background: rgba(4, 13, 11, 0.23);
}

.modal-enter-active,
.modal-leave-active {
  transition: opacity 0.19s ease;
}

.modal-enter-active .modal-card,
.modal-leave-active .modal-card {
  transition:
    transform 0.24s var(--ease-out),
    opacity 0.2s ease;
}

.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}

.modal-enter-from .modal-card,
.modal-leave-to .modal-card {
  opacity: 0;
  transform: translateY(12px) scale(0.975);
}
</style>
