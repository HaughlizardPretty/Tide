<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import {
  CircleAlert,
  FolderOpen,
  Gauge,
  LoaderCircle,
  SlidersHorizontal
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

const MAX_LIMIT_KB = 1048576
const LIMIT_PRESETS = [0, 1024, 5120, 10240] as const

const downloadDir = ref('')
const downloadLimit = ref('0')
const uploadLimit = ref('0')
const busy = ref(false)
const picking = ref(false)
const error = ref('')
const errorField = ref<'dir' | 'download' | 'upload' | ''>('')

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return
    const settings = store.settings
    downloadDir.value = settings?.download_dir ?? ''
    downloadLimit.value = String(settings?.download_limit_kb ?? 0)
    uploadLimit.value = String(settings?.upload_limit_kb ?? 0)
    busy.value = false
    picking.value = false
    error.value = ''
    errorField.value = ''
  }
)

function parseLimit(raw: string): number | null {
  const text = raw.trim()
  if (!/^\d+$/.test(text)) return null
  const value = Number(text)
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_LIMIT_KB) return null
  return value
}

function limitName(kb: number): string {
  if (kb === 0) return '不限'
  if (kb % 1024 === 0) return `${kb / 1024} MB/s`
  return `${kb} KB/s`
}

function presetClass(raw: string, preset: number): boolean {
  const parsed = parseLimit(raw)
  return parsed !== null && parsed === preset
}

async function pickDirectory(): Promise<void> {
  if (picking.value || busy.value) return
  picking.value = true
  try {
    const picked = await window.tide.dialog.pickDirectory(downloadDir.value.trim() || undefined)
    if (picked) {
      downloadDir.value = picked
      error.value = ''
    }
  } catch (err) {
    error.value = getErrorMessage(err)
  } finally {
    picking.value = false
  }
}

async function save(): Promise<void> {
  if (busy.value) return
  error.value = ''

  const dir = downloadDir.value.trim()
  if (!dir) {
    error.value = '请填写默认下载目录'
    errorField.value = 'dir'
    void nextTick(() => document.getElementById('settings-dir')?.focus())
    return
  }
  const down = parseLimit(downloadLimit.value)
  if (down === null) {
    error.value = `下载速度上限应为 0 到 ${MAX_LIMIT_KB} 之间的整数（单位 KB/s）`
    errorField.value = 'download'
    void nextTick(() => document.getElementById('settings-download-limit')?.focus())
    return
  }
  const up = parseLimit(uploadLimit.value)
  if (up === null) {
    error.value = `上传速度上限应为 0 到 ${MAX_LIMIT_KB} 之间的整数（单位 KB/s）`
    errorField.value = 'upload'
    void nextTick(() => document.getElementById('settings-upload-limit')?.focus())
    return
  }

  errorField.value = ''
  busy.value = true
  try {
    await store.updateSettings({
      download_dir: dir,
      download_limit_kb: down,
      upload_limit_kb: up
    })
    ui.toast('设置已保存', 'success')
    ui.closeSettings()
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
    title="偏好设置"
    subtitle="调整默认保存位置与本机流量上限，重启 Tide 后仍然生效。"
    size="lg"
    :close-disabled="busy"
    @close="ui.closeSettings()"
  >
    <template #icon>
      <SlidersHorizontal :size="20" :stroke-width="1.9" aria-hidden="true" />
    </template>

    <form class="settings-form" @submit.prevent="save">
      <section class="settings-section">
        <div class="field-label">
          <label for="settings-dir">默认下载目录</label>
          <span class="label-note">新任务默认保存到这里</span>
        </div>
        <div class="path-row">
          <input
            id="settings-dir"
            v-model="downloadDir"
            class="text-input"
            type="text"
            placeholder="例如 D:\Downloads\Tide"
            spellcheck="false"
            autocomplete="off"
            :disabled="busy"
            :aria-invalid="errorField === 'dir' ? 'true' : undefined"
            :aria-errormessage="errorField === 'dir' ? 'settings-form-error' : undefined"
            :aria-describedby="errorField === 'dir' ? 'settings-dir-hint settings-form-error' : 'settings-dir-hint'"
            @input="error = ''; errorField = ''"
          />
          <button
            class="btn btn-secondary browse-button"
            type="button"
            aria-label="选择默认下载目录"
            :disabled="busy || picking"
            @click="pickDirectory"
          >
            <FolderOpen :size="16" :stroke-width="1.9" aria-hidden="true" />
            浏览
          </button>
        </div>
        <p id="settings-dir-hint" class="field-hint">已有任务会继续保存在各自原来的位置，不受这项修改影响。</p>
      </section>

      <section class="settings-section">
        <div class="section-title">
          <span class="section-icon">
            <Gauge :size="15" :stroke-width="1.9" aria-hidden="true" />
          </span>
          <span>速度上限</span>
          <span class="section-caption">KB/s · 0 表示不限制</span>
        </div>

        <div class="limit-grid">
          <div class="limit-field">
            <label class="field-label" for="settings-download-limit">最大下载速度</label>
            <div class="limit-input">
              <input
                id="settings-download-limit"
                v-model="downloadLimit"
                class="text-input mono"
                type="text"
                inputmode="numeric"
                autocomplete="off"
                :disabled="busy"
                :aria-invalid="errorField === 'download' ? 'true' : undefined"
                :aria-errormessage="errorField === 'download' ? 'settings-form-error' : undefined"
                :aria-describedby="errorField === 'download' ? 'settings-limits-hint settings-form-error' : 'settings-limits-hint'"
                @keydown.enter.prevent="save"
                @input="error = ''; errorField = ''"
              />
              <span class="input-unit">KB/s</span>
            </div>
            <div class="preset-row" role="group" aria-label="下载速度预设">
              <button
                v-for="preset in LIMIT_PRESETS"
                :key="preset"
                class="preset-chip"
                :class="{ active: presetClass(downloadLimit, preset) }"
                type="button"
                :disabled="busy"
                :aria-pressed="presetClass(downloadLimit, preset)"
                @click="downloadLimit = String(preset); error = ''; errorField = ''"
              >
                {{ limitName(preset) }}
              </button>
            </div>
          </div>

          <div class="limit-field">
            <label class="field-label" for="settings-upload-limit">最大上传速度</label>
            <div class="limit-input">
              <input
                id="settings-upload-limit"
                v-model="uploadLimit"
                class="text-input mono"
                type="text"
                inputmode="numeric"
                autocomplete="off"
                :disabled="busy"
                :aria-invalid="errorField === 'upload' ? 'true' : undefined"
                :aria-errormessage="errorField === 'upload' ? 'settings-form-error' : undefined"
                :aria-describedby="errorField === 'upload' ? 'settings-limits-hint settings-form-error' : 'settings-limits-hint'"
                @keydown.enter.prevent="save"
                @input="error = ''; errorField = ''"
              />
              <span class="input-unit">KB/s</span>
            </div>
            <div class="preset-row" role="group" aria-label="上传速度预设">
              <button
                v-for="preset in LIMIT_PRESETS"
                :key="preset"
                class="preset-chip"
                :class="{ active: presetClass(uploadLimit, preset) }"
                type="button"
                :disabled="busy"
                :aria-pressed="presetClass(uploadLimit, preset)"
                @click="uploadLimit = String(preset); error = ''; errorField = ''"
              >
                {{ limitName(preset) }}
              </button>
            </div>
          </div>
        </div>
        <p id="settings-limits-hint" class="field-hint">限制只作用于本机 Tide，不会修改路由器或运营商设置。1 MB/s = 1024 KB/s。</p>
      </section>

      <p v-if="error" id="settings-form-error" class="form-error" role="alert">
        <CircleAlert :size="15" :stroke-width="1.9" aria-hidden="true" />
        <span>{{ error }}</span>
      </p>
    </form>

    <template #footer>
      <span class="submit-hint">Enter 保存</span>
      <button
        class="btn btn-ghost"
        type="button"
        :disabled="busy"
        @click="ui.closeSettings()"
      >
        取消
      </button>
      <button
        class="btn btn-primary"
        type="button"
        :disabled="busy"
        @click="save"
      >
        <LoaderCircle v-if="busy" :size="16" class="spin" aria-hidden="true" />
        {{ busy ? '正在保存…' : '保存设置' }}
      </button>
    </template>
  </BaseModal>
</template>

<style scoped>
.settings-form {
  padding-top: 2px;
}

.settings-section + .settings-section {
  margin-top: 21px;
  padding-top: 19px;
  border-top: 1px solid rgba(156, 220, 203, 0.075);
}

.field-label label {
  cursor: pointer;
}

.label-note {
  color: var(--text-faint);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.02em;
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

.section-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 14px;
  color: var(--text-soft);
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.section-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 25px;
  height: 25px;
  border: 1px solid rgba(156, 220, 203, 0.1);
  border-radius: 8px;
  background: rgba(156, 220, 203, 0.055);
  color: var(--mint);
}

.section-caption {
  margin-left: auto;
  color: var(--text-faint);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0;
}

.limit-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 15px;
}

.limit-field {
  min-width: 0;
}

.limit-input {
  position: relative;
}

.limit-input .text-input {
  padding-right: 56px;
  font-size: 13px;
}

.input-unit {
  position: absolute;
  top: 50%;
  right: 13px;
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: -0.02em;
  transform: translateY(-50%);
  pointer-events: none;
}

.preset-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 9px;
}

.preset-chip {
  height: 25px;
  padding: 0 9px;
  border: 1px solid rgba(156, 220, 203, 0.09);
  border-radius: 8px;
  background: rgba(156, 220, 203, 0.025);
  color: var(--text-muted);
  font-size: 10.5px;
  font-weight: 500;
  letter-spacing: 0.01em;
  transition:
    color 0.15s ease,
    background 0.15s ease,
    border-color 0.15s ease;
}

.preset-chip:hover:not(:disabled) {
  border-color: rgba(156, 220, 203, 0.18);
  color: var(--text-soft);
}

.preset-chip.active {
  border-color: rgba(126, 220, 197, 0.22);
  background: var(--mint-wash);
  color: var(--mint-bright);
}

.preset-chip:disabled {
  opacity: 0.55;
}

.form-error {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 17px 0 0;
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
  .limit-grid {
    grid-template-columns: 1fr;
  }

  .submit-hint {
    display: none;
  }
}
</style>
