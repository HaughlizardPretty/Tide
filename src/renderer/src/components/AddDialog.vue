<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  CircleAlert,
  ClipboardPaste,
  Download,
  FileBox,
  FolderOpen,
  Link2,
  LoaderCircle
} from 'lucide-vue-next'
import BaseModal from './BaseModal.vue'
import { getErrorMessage } from '@/lib/errors'
import { useTideStore } from '@/stores/tide'
import { useUiStore } from '@/stores/ui'

const props = defineProps<{
  open: boolean
}>()

const store = useTideStore()
const ui = useUiStore()

type AddMode = 'magnet' | 'file'

const mode = ref<AddMode>('magnet')
const magnet = ref('')
const filePath = ref('')
const savePath = ref('')
const busy = ref(false)
const picking = ref(false)
const error = ref('')

const canSubmit = computed(() => {
  if (busy.value) return false
  if (mode.value === 'magnet') return magnet.value.trim().length > 0
  return filePath.value.trim().length > 0
})

const fileLabel = computed(() => filePath.value.split(/[\\/]/).pop() ?? '')

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return
    const pending = ui.consumePendingTorrent()
    mode.value = pending ? 'file' : 'magnet'
    magnet.value = ''
    filePath.value = pending ?? ''
    savePath.value = store.settings?.download_dir ?? ''
    error.value = ''
    busy.value = false
  }
)

watch(
  () => store.settings?.download_dir,
  (dir) => {
    if (props.open && !savePath.value && dir) savePath.value = dir
  }
)

function switchMode(next: AddMode): void {
  if (mode.value === next || busy.value) return
  mode.value = next
  error.value = ''
}

function onTabKeydown(event: KeyboardEvent, current: AddMode): void {
  const tabs: AddMode[] = ['magnet', 'file']
  const index = tabs.indexOf(current)
  let next: AddMode | undefined
  if (event.key === 'ArrowRight') next = tabs[(index + 1) % tabs.length]
  else if (event.key === 'ArrowLeft') next = tabs[(index + tabs.length - 1) % tabs.length]
  else if (event.key === 'Home') next = tabs[0]
  else if (event.key === 'End') next = tabs[tabs.length - 1]
  if (!next) return
  event.preventDefault()
  switchMode(next)
  void nextTick(() => document.getElementById(`add-tab-${next}`)?.focus())
}

async function pasteMagnet(): Promise<void> {
  try {
    const text = await window.tide.system.readText()
    if (!text.trim()) {
      error.value = '剪贴板里没有可用的文本'
      return
    }
    magnet.value = text.trim()
    error.value = ''
  } catch {
    error.value = '无法读取剪贴板，请在输入框中直接按 Ctrl+V 粘贴'
  }
}

async function pickTorrentFile(): Promise<void> {
  if (picking.value || busy.value) return
  picking.value = true
  try {
    const picked = await window.tide.dialog.pickTorrent()
    if (picked) {
      filePath.value = picked
      error.value = ''
    }
  } catch (err) {
    error.value = getErrorMessage(err)
  } finally {
    picking.value = false
  }
}

async function pickSaveDirectory(): Promise<void> {
  if (picking.value || busy.value) return
  picking.value = true
  try {
    const picked = await window.tide.dialog.pickDirectory(savePath.value || undefined)
    if (picked) {
      savePath.value = picked
      error.value = ''
    }
  } catch (err) {
    error.value = getErrorMessage(err)
  } finally {
    picking.value = false
  }
}

async function submit(): Promise<void> {
  if (!canSubmit.value) return
  error.value = ''

  const targetDir = savePath.value.trim() || undefined
  if (mode.value === 'magnet') {
    const uri = magnet.value.trim()
    if (!/^magnet:\?/i.test(uri)) {
      error.value = '请输入以 magnet:? 开头的磁力链接'
      void nextTick(() => document.getElementById('add-magnet')?.focus())
      return
    }
    busy.value = true
    try {
      const result = await store.addMagnet(uri, targetDir)
      ui.toast(`已添加「${result.name}」`, 'success')
      ui.closeAdd()
    } catch (err) {
      error.value = getErrorMessage(err)
    } finally {
      busy.value = false
    }
    return
  }

  const path = filePath.value.trim()
  if (!path) return
  busy.value = true
  try {
    const result = await store.addTorrentFile(path, targetDir)
    ui.toast(`已添加「${result.name}」`, 'success')
    ui.closeAdd()
  } catch (err) {
    error.value = getErrorMessage(err)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <BaseModal
    :open="open"
    title="添加下载"
    subtitle="粘贴一条磁力链接，或选择本地的 .torrent 种子文件。"
    size="md"
    :close-disabled="busy"
    @close="ui.closeAdd()"
  >
    <template #icon>
      <Download :size="20" :stroke-width="1.9" aria-hidden="true" />
    </template>

    <div class="source-tabs" role="tablist" aria-label="添加方式">
      <button
        id="add-tab-magnet"
        class="source-tab"
        :class="{ active: mode === 'magnet' }"
        type="button"
        role="tab"
        :aria-selected="mode === 'magnet'"
        :tabindex="mode === 'magnet' ? 0 : -1"
        aria-controls="add-panel-magnet"
        @keydown="onTabKeydown($event, 'magnet')"
        :disabled="busy"
        @click="switchMode('magnet')"
      >
        <Link2 :size="15" :stroke-width="1.9" aria-hidden="true" />
        磁力链接
      </button>
      <button
        id="add-tab-file"
        class="source-tab"
        :class="{ active: mode === 'file' }"
        type="button"
        role="tab"
        :aria-selected="mode === 'file'"
        :tabindex="mode === 'file' ? 0 : -1"
        aria-controls="add-panel-file"
        @keydown="onTabKeydown($event, 'file')"
        :disabled="busy"
        @click="switchMode('file')"
      >
        <FileBox :size="15" :stroke-width="1.9" aria-hidden="true" />
        种子文件
      </button>
    </div>

    <form class="add-form" @submit.prevent="submit">
      <section
        v-if="mode === 'magnet'"
        id="add-panel-magnet"
        class="form-section"
        role="tabpanel"
        aria-labelledby="add-tab-magnet"
      >
        <div class="field-label">
          <label for="add-magnet">磁力链接</label>
          <button
            class="inline-action"
            type="button"
            :disabled="busy"
            @click="pasteMagnet"
          >
            <ClipboardPaste :size="13" :stroke-width="1.9" aria-hidden="true" />
            从剪贴板粘贴
          </button>
        </div>
        <textarea
          id="add-magnet"
          v-model="magnet"
          class="text-input magnet-input mono"
          rows="4"
          placeholder="magnet:?xt=urn:btih:..."
          spellcheck="false"
          autocomplete="off"
          :disabled="busy"
          :aria-invalid="error ? 'true' : undefined"
          :aria-errormessage="error ? 'add-form-error' : undefined"
          :aria-describedby="error ? 'add-magnet-hint add-form-error' : 'add-magnet-hint'"
          @keydown.ctrl.enter.prevent="submit"
          @keydown.meta.enter.prevent="submit"
          @input="error = ''"
        ></textarea>
        <p id="add-magnet-hint" class="field-hint">Tide 会直接连接 DHT 与节点。完整磁力链接通常含有 xt 与 dn 参数。</p>
      </section>

      <section
        v-else
        id="add-panel-file"
        class="form-section"
        role="tabpanel"
        aria-labelledby="add-tab-file"
      >
        <div class="field-label">
          <span>种子文件</span>
          <span class="label-note">.torrent</span>
        </div>
        <div class="file-picker" :class="{ chosen: Boolean(filePath) }">
          <span class="file-icon">
            <FileBox :size="22" :stroke-width="1.7" aria-hidden="true" />
          </span>
          <div class="file-copy">
            <template v-if="filePath">
              <strong :title="fileLabel">{{ fileLabel }}</strong>
              <span :title="filePath">{{ filePath }}</span>
            </template>
            <template v-else>
              <strong>还没有选择种子</strong>
              <span>选择一个本地 .torrent 文件，任务会立即开始解析。</span>
            </template>
          </div>
          <button
            class="btn btn-secondary file-button"
            type="button"
            :disabled="busy || picking"
            :aria-invalid="error ? 'true' : undefined"
            :aria-errormessage="error ? 'add-form-error' : undefined"
            :aria-describedby="error ? 'add-file-hint add-form-error' : 'add-file-hint'"
            @click="pickTorrentFile"
          >
            <FolderOpen :size="15" :stroke-width="1.9" aria-hidden="true" />
            {{ filePath ? '更换' : '选择文件' }}
          </button>
        </div>
        <p id="add-file-hint" class="field-hint">也可以直接把 .torrent 文件拖进主窗口，再确认保存位置。</p>
      </section>

      <section class="form-section">
        <div class="field-label">
          <label for="add-save-path">保存到</label>
          <span class="label-note">可按任务单独指定</span>
        </div>
        <div class="path-row">
          <input
            id="add-save-path"
            v-model="savePath"
            class="text-input"
            type="text"
            placeholder="留空则使用默认下载目录"
            spellcheck="false"
            autocomplete="off"
            :disabled="busy"
            @input="error = ''"
          />
          <button
            class="btn btn-secondary browse-button"
            type="button"
            aria-label="选择保存目录"
            :disabled="busy || picking"
            @click="pickSaveDirectory"
          >
            <FolderOpen :size="16" :stroke-width="1.9" aria-hidden="true" />
            浏览
          </button>
        </div>
      </section>

      <p v-if="error" id="add-form-error" class="form-error" role="alert">
        <CircleAlert :size="15" :stroke-width="1.9" aria-hidden="true" />
        <span>{{ error }}</span>
      </p>
    </form>

    <template #footer>
      <span class="submit-hint">Ctrl + Enter 快速添加</span>
      <button
        class="btn btn-ghost"
        type="button"
        :disabled="busy"
        @click="ui.closeAdd()"
      >
        取消
      </button>
      <button
        class="btn btn-primary"
        type="button"
        :disabled="!canSubmit"
        @click="submit"
      >
        <LoaderCircle v-if="busy" :size="16" class="spin" aria-hidden="true" />
        <Download v-else :size="16" :stroke-width="2" aria-hidden="true" />
        {{ busy ? '正在添加…' : '添加下载' }}
      </button>
    </template>
  </BaseModal>
</template>

<style scoped>
.source-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 4px;
  border: 1px solid rgba(156, 220, 203, 0.07);
  border-radius: 15px;
  background: rgba(3, 11, 9, 0.42);
}

.source-tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 38px;
  border: 1px solid transparent;
  border-radius: 11px;
  color: var(--text-muted);
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
  transition:
    background 0.16s ease,
    color 0.16s ease,
    border-color 0.16s ease;
}

.source-tab:hover:not(:disabled) {
  color: var(--text-soft);
}

.source-tab.active {
  border-color: rgba(126, 220, 197, 0.17);
  background: linear-gradient(180deg, rgba(126, 220, 197, 0.15) 0%, rgba(126, 220, 197, 0.07) 100%);
  color: var(--mint-bright);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
}

.source-tab:disabled {
  opacity: 0.55;
}

.add-form {
  margin-top: 18px;
}

.form-section + .form-section {
  margin-top: 16px;
}

.field-label label {
  cursor: pointer;
}

.label-note {
  color: var(--text-faint);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.03em;
}

.inline-action {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 5px;
  margin: -2px -5px -2px 0;
  border-radius: 7px;
  color: var(--mint);
  font-size: 11.5px;
  font-weight: 500;
  letter-spacing: 0;
  transition:
    color 0.15s ease,
    background 0.15s ease;
}

.inline-action:hover:not(:disabled) {
  background: var(--mint-wash);
  color: var(--mint-bright);
}

.inline-action:disabled {
  opacity: 0.5;
}

.magnet-input {
  min-height: 102px;
  font-size: 12.5px;
  line-height: 1.75;
  word-break: break-all;
}

.magnet-input::placeholder {
  font-family: var(--font-mono);
  font-size: 12px;
}

.path-row {
  display: flex;
  gap: 9px;
}

.path-row .text-input {
  min-width: 0;
  flex: 1;
  font-size: 13px;
}

.browse-button {
  flex: none;
  height: 44px;
  padding: 0 14px;
  border-radius: 12px;
  font-size: 12.5px;
  font-weight: 500;
}

.file-picker {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 76px;
  padding: 12px 13px;
  border: 1px dashed rgba(156, 220, 203, 0.18);
  border-radius: 15px;
  background: rgba(4, 13, 11, 0.3);
  transition:
    border-color 0.16s ease,
    background 0.16s ease;
}

.file-picker:hover {
  border-color: rgba(156, 220, 203, 0.28);
}

.file-picker.chosen {
  border-style: solid;
  border-color: rgba(126, 220, 197, 0.17);
  background: rgba(126, 220, 197, 0.05);
}

.file-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 44px;
  height: 44px;
  border: 1px solid rgba(156, 220, 203, 0.1);
  border-radius: 13px;
  background: rgba(156, 220, 203, 0.055);
  color: var(--text-soft);
}

.chosen .file-icon {
  border-color: rgba(126, 220, 197, 0.18);
  background: var(--mint-wash);
  color: var(--mint);
}

.file-copy {
  display: flex;
  flex-direction: column;
  flex: 1;
  gap: 3px;
  min-width: 0;
}

.file-copy strong {
  overflow: hidden;
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-copy span {
  overflow: hidden;
  color: var(--text-muted);
  font-size: 11.5px;
  line-height: 1.55;
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: text;
}

.file-button {
  flex: none;
  height: 35px;
  padding: 0 11px;
  border-radius: 10px;
  font-size: 11.5px;
  font-weight: 500;
}

.form-error {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 16px 0 0;
  padding: 10px 12px;
  border: 1px solid rgba(238, 146, 133, 0.18);
  border-radius: 11px;
  background: rgba(238, 146, 133, 0.075);
  color: #f0b2aa;
  font-size: 12.5px;
  line-height: 1.6;
  overflow-wrap: anywhere;
  user-select: text;
}

.form-error svg {
  flex: none;
  margin-top: 2px;
}

.submit-hint {
  margin-right: auto;
  color: var(--text-faint);
  font-size: 11px;
  letter-spacing: 0.02em;
}

@media (max-width: 560px) {
  .submit-hint {
    display: none;
  }
}
</style>
