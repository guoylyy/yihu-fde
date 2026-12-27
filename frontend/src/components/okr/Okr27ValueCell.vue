<template>
  <!-- 0.8.16 OKR-23 一格「交付价值」: A / B 金额, C「2 项目 · 5 功能 · 120h」; 悬停看折算公式。
       日费率 / 预算为空 →「—」+ 提示「该项目缺少费率/预算」。value 为空(看不到 / 接口不返回)→ 什么都不画。
       0.8.17: 已结算月(读快照)带锁 + 悬停「按 B 口径 · 02-05 快照」; 含已结算月的合计带淡色锁 -->
  <span v-if="cell" class="vc" :class="{ 'is-missing': cell.missing, 'is-block': block }" :data-test="testId || 'okr27-value-cell'">
    <el-tooltip :content="formula || cell.text" placement="top" :show-after="100">
      <span class="vc-v" :title="formula || cell.text" tabindex="0">{{ cell.text }}</span>
    </el-tooltip>
    <el-tooltip v-if="lock" :content="lock.text" placement="top">
      <span class="vc-lock" :class="{ 'is-part': lock.part }" :title="lock.text" :aria-label="lock.text" tabindex="0" :data-test="`${testId || 'okr27-value-cell'}-lock`">
        <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path fill="currentColor" d="M5 7V5a3 3 0 0 1 6 0v2h.5A1.5 1.5 0 0 1 13 8.5v5a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 3 13.5v-5A1.5 1.5 0 0 1 4.5 7H5Zm1.5 0h3V5a1.5 1.5 0 0 0-3 0v2Z" /></svg>
      </span>
    </el-tooltip>
    <el-tooltip v-if="cell.hint" :content="cell.hint" placement="top">
      <small class="vc-hint" :class="{ 'is-warn': cell.partial }" :title="cell.hint" :data-test="`${testId || 'okr27-value-cell'}-hint`">{{ cell.missing ? cell.hint : 'ⓘ' }}</small>
    </el-tooltip>
  </span>
</template>

<script setup>
import { computed } from 'vue'
import { $t } from '@/i18n'
import { valueCell, valueFormula, valueLock } from '@/views/okr/okr27P2.js'

const props = defineProps({
  value: { type: Object, default: null },
  testId: { type: String, default: '' },
  block: Boolean
})
const cell = computed(() => valueCell(props.value, $t))
const formula = computed(() => valueFormula(props.value, $t))
const lock = computed(() => valueLock(props.value, $t))
</script>

<style scoped>
.vc { display: inline-flex; align-items: baseline; gap: 4px; flex-wrap: wrap; font-variant-numeric: tabular-nums; min-width: 0; }
.vc.is-block { display: flex; }
.vc-v { cursor: help; border-bottom: 1px dotted var(--el-border-color-darker); word-break: break-word; }
.vc.is-missing .vc-v { color: var(--el-text-color-secondary); }
.vc-lock { display: inline-flex; align-self: center; color: var(--el-color-warning-dark-2); cursor: help; }
.vc-lock.is-part { color: var(--el-text-color-placeholder); }
.vc-hint { font-size: 11px; color: var(--el-text-color-secondary); cursor: help; }
.vc-hint.is-warn { color: var(--el-color-warning-dark-2); }
</style>
