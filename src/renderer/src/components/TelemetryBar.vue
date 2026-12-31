<script setup lang="ts">
import { computed } from 'vue'
import { ArrowDown, ArrowUp, Plus } from 'lucide-vue-next'
import Sparkline from './Sparkline.vue'
import { formatInteger, splitRate } from '@/lib/format'
import { useTideStore } from '@/stores/tide'
import { useUiStore } from '@/stores/ui'

const store = useTideStore()
const ui = useUiStore()

const downRate = computed(() => splitRate(store.stats?.download_rate ?? 0))
const upRate = computed(() => splitRate(store.stats?.upload_rate ?? 0))
</script>

<template>
  <section class="telemetry" aria-label="实时传输概况">
    <div class="telemetry-body">
      <div class="telemetry-head">
        <span class="telemetry-eyebrow">
          <span class="live-dot" :class="{ live: store.status === 'ready' }" aria-hidden="true"></span>
          实时传输
        </span>
        <span class="telemetry-sub">
          DHT {{ formatInteger(store.stats?.dht_nodes ?? 0) }} 节点
          <span class="dot-sep" aria-hidden="true">·</span>
          {{ store.stats?.num_peers ?? 0 }} 个已连接节点
        </span>
      </div>

      <div class="speeds">
        <div class="speed speed-down">
          <div class="speed-label">
            <span class="speed-orb" aria-hidden="true">
              <ArrowDown :size="14" :stroke-width="2.2" />
            </span>
            <span>下载</span>
          </div>
          <div class="speed-readout">
            <span class="speed-number mono">{{ downRate.value }}</span>
            <span class="speed-unit mono">{{ downRate.unit }}</span>
          </div>
          <Sparkline :values="store.historyDown" color="#7edcc5" />
        </div>

        <div class="speed-rule" aria-hidden="true"></div>

        <div class="speed speed-up">
          <div class="speed-label">
            <span class="speed-orb speed-orb-up" aria-hidden="true">
              <ArrowUp :size="14" :stroke-width="2.2" />
            </span>
            <span>上传</span>
          </div>
          <div class="speed-readout">
            <span class="speed-number speed-number-up mono">{{ upRate.value }}</span>
            <span class="speed-unit mono">{{ upRate.unit }}</span>
          </div>
          <Sparkline :values="store.historyUp" color="#78c6dd" />
        </div>
      </div>
    </div>

    <div class="telemetry-aside">
      <button
        class="add-button btn btn-primary"
        type="button"
        title="添加磁力链接或种子文件 (Ctrl+N)"
        @click="ui.openAdd()"
      >
        <Plus :size="18" :stroke-width="2.3" aria-hidden="true" />
        <span>添加下载</span>
      </button>

      <dl class="telemetry-facts">
        <div class="fact">
          <dt>活跃任务</dt>
          <dd class="mono">{{ store.stats?.active_torrents ?? 0 }}</dd>
        </div>
        <div class="fact">
          <dt>做种任务</dt>
          <dd class="mono">{{ store.stats?.seeding_torrents ?? 0 }}</dd>
        </div>
      </dl>
    </div>
  </section>
</template>

<style scoped>
.telemetry {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 14px 22px;
  padding: 20px 23px 18px 25px;
  overflow: hidden;
  border: 1px solid rgba(158, 225, 208, 0.12);
  border-radius: 24px;
  background:
    radial-gradient(420px 220px at 92% -10%, rgba(126, 220, 197, 0.13), transparent 70%),
    linear-gradient(128deg, rgba(22, 55, 47, 0.82) 0%, rgba(12, 32, 27, 0.82) 46%, rgba(7, 19, 16, 0.9) 100%);
  box-shadow:
    0 28px 64px -36px rgba(0, 0, 0, 0.78),
    inset 0 1px 0 rgba(255, 255, 255, 0.045);
}

.telemetry::before {
  position: absolute;
  top: -120px;
  right: 15%;
  width: 380px;
  height: 260px;
  border-radius: 50%;
  background: rgba(75, 162, 143, 0.13);
  filter: blur(64px);
  pointer-events: none;
  content: '';
}

.telemetry::after {
  position: absolute;
  right: -80px;
  bottom: -120px;
  width: 340px;
  height: 260px;
  border: 1px solid rgba(160, 230, 213, 0.06);
  border-radius: 50%;
  box-shadow:
    0 0 0 32px rgba(160, 230, 213, 0.025),
    0 0 0 64px rgba(160, 230, 213, 0.018);
  pointer-events: none;
  content: '';
}

.telemetry-body,
.telemetry-aside {
  position: relative;
  z-index: 1;
}

.telemetry-head {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 11px;
}

.telemetry-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: #bdd8d0;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.17em;
  white-space: nowrap;
}

.live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-faint);
}

.live-dot.live {
  background: var(--mint);
  box-shadow: 0 0 0 3px rgba(126, 220, 197, 0.1), 0 0 10px rgba(126, 220, 197, 0.6);
}

.telemetry-sub {
  padding-left: 14px;
  border-left: 1px solid rgba(157, 220, 204, 0.11);
  color: var(--text-muted);
  font-size: 11.5px;
  white-space: nowrap;
}

.dot-sep {
  margin: 0 3px;
  color: var(--text-faint);
}

.speeds {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 1px minmax(0, 1fr);
  gap: 22px;
  align-items: stretch;
}

.speed {
  min-width: 0;
}

.speed-rule {
  background: linear-gradient(180deg, transparent, rgba(157, 220, 204, 0.13) 18%, rgba(157, 220, 204, 0.13) 82%, transparent);
}

.speed-label {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--text-soft);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.06em;
}

.speed-orb {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 23px;
  height: 23px;
  border: 1px solid rgba(126, 220, 197, 0.12);
  border-radius: 8px;
  background: rgba(126, 220, 197, 0.1);
  color: var(--mint);
}

.speed-orb-up {
  border-color: rgba(120, 198, 221, 0.12);
  background: rgba(120, 198, 221, 0.1);
  color: var(--sea);
}

.speed-readout {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-top: 5px;
  line-height: 1;
  white-space: nowrap;
}

.speed-number {
  color: #d5fff5;
  font-size: clamp(32px, 3.1vw, 42px);
  font-weight: 550;
  letter-spacing: -0.055em;
  line-height: 1.05;
  text-shadow: 0 0 26px rgba(126, 220, 197, 0.17);
}

.speed-number-up {
  color: #bfe5f0;
  text-shadow: 0 0 26px rgba(120, 198, 221, 0.13);
}

.speed-unit {
  color: var(--text-muted);
  font-size: 11.5px;
  font-weight: 500;
  letter-spacing: 0.015em;
}

.telemetry-aside {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 17px;
  min-width: 142px;
}

.add-button {
  height: 46px;
  padding: 0 21px 0 18px;
  border-radius: 15px;
  font-size: 13.5px;
}

.telemetry-facts {
  display: flex;
  gap: 24px;
  margin: 0;
  padding-right: 2px;
}

.fact {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 46px;
  text-align: right;
}

.fact dt {
  color: var(--text-muted);
  font-size: 10.5px;
  letter-spacing: 0.03em;
  white-space: nowrap;
}

.fact dd {
  margin: 0;
  color: var(--text);
  font-size: 16px;
  font-weight: 550;
  line-height: 1.1;
}

@media (max-width: 1120px) {
  .telemetry {
    padding-left: 20px;
    padding-right: 18px;
  }

  .speeds {
    gap: 16px;
  }

  .telemetry-sub {
    display: none;
  }
}

@media (max-width: 1060px) {
  .telemetry {
    grid-template-columns: minmax(0, 1fr);
    align-items: stretch;
  }

  .telemetry-aside {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }

  .telemetry-facts {
    gap: 22px;
  }
}
</style>
