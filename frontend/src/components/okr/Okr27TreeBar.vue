<template>
  <!-- 0.8.11 我的 OKR 树的进度条: 颜色(绿 / 黄 / 红 = 达成 vs 时间进度)+ 时间进度刻度 + 「时间已过 x%」 -->
  <div class="tb" :class="toneClass(tone)" :data-test="testId || undefined">
    <div class="tb-track" role="progressbar" :aria-valuenow="Math.round((progress ?? 0) * 100)" aria-valuemin="0" aria-valuemax="100">
      <div class="tb-fill" :style="{ width: `${barWidth(progress)}%` }" />
      <div v-if="time != null" class="tb-time" :style="{ left: `${barWidth(time)}%` }" />
    </div>
    <span class="tb-pct">{{ label || pct(progress) }}</span>
    <small v-if="time != null" class="tb-timetext">{{ timeText(time, $t) }}</small>
  </div>
</template>

<script setup>
import { $t } from '@/i18n'
import { pct, barWidth, timeText, toneClass } from '@/views/okr/okr27Tree.js'

defineProps({
  progress: { type: Number, default: null },
  tone: { type: String, default: '' },
  time: { type: Number, default: null },
  label: { type: String, default: '' },
  testId: { type: String, default: '' }
})
</script>

<style scoped>
.tb { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 180px; }
.tb-track { position: relative; flex: 1; height: 8px; border-radius: 4px; background: var(--el-fill-color); min-width: 60px; }
.tb-fill { height: 100%; border-radius: 4px; background: var(--el-color-success); }
.tb-time { position: absolute; top: -3px; width: 2px; height: 14px; background: var(--el-text-color-secondary); opacity: .6; }
.tone-yellow .tb-fill { background: var(--el-color-warning); }
.tone-red .tb-fill { background: var(--el-color-danger); }
.tb-pct { font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.tone-red .tb-pct { color: var(--el-color-danger); }
.tone-yellow .tb-pct { color: var(--el-color-warning-dark-2); }
.tb-timetext { color: var(--el-text-color-secondary); font-size: 12px; white-space: nowrap; }
@media (max-width: 767px) {
  .tb { min-width: 0; width: 100%; flex-wrap: wrap; }
}
</style>
