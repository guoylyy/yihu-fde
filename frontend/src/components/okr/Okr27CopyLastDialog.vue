<template>
  <!-- 0.8.13 OKR-10「复制上周未完成项」: 列出上周没完成、功能也没完成的条目(默认全选, 可取消), 底部合计小时 →「带入」加进编辑表单。
       计划工时 = max(1, 上周计划 − 上周实际); 跨月挂不上的 KR 被清空, 标「请重新挂 KR」; 本周已有的同一功能不带, 提示「已跳过 N 条重复」。
       只算不写: 带入后还要在编辑抽屉里保存 / 提交 -->
  <el-dialog
    :model-value="modelValue" :title="$t('okr27.carry.title', { p0: data?.fromWeek || '' })" :fullscreen="mobile" :width="mobile ? '100%' : '640px'"
    append-to-body class="okr27-carry" data-test="okr27-carry-dialog" @update:model-value="v => $emit('update:modelValue', v)" @open="load"
  >
    <div v-loading="loading" class="cl">
      <p v-if="error" class="cl-bar is-danger" role="alert" data-test="okr27-carry-error">{{ error }}</p>
      <template v-else-if="data">
        <p v-if="data.skipped" class="cl-bar is-warn" data-test="okr27-carry-skipped">{{ $t('okr27.week.skipped_dup', { p0: data.skipped }) }}</p>
        <p v-if="!data.hasPlan" class="cl-empty" data-test="okr27-carry-noplan">{{ $t('okr27.carry.no_last') }}</p>
        <p v-else-if="!data.items.length" class="cl-empty" data-test="okr27-carry-empty">{{ $t('okr27.carry.nothing') }}</p>
        <template v-else>
          <label class="cl-all">
            <el-checkbox :model-value="allOn" :indeterminate="someOn" data-test="okr27-carry-all" @update:model-value="toggleAll" />
            <span>{{ $t('okr27.carry.all', { p0: data.items.length }) }}</span>
          </label>
          <ul class="cl-list">
            <li v-for="(it, i) in data.items" :key="it.carriedFromItemId" class="cl-row" :data-test="`okr27-carry-row-${i}`">
              <el-checkbox :model-value="selected.has(it.carriedFromItemId)" :data-test="`okr27-carry-check-${i}`" @update:model-value="v => toggle(it.carriedFromItemId, v)" />
              <div class="cl-main">
                <b class="cl-title">{{ it.label }}</b>
                <small class="cl-sub">{{ $t(`okr27.week.kind.${it.kind}`) }}<template v-if="itemSub(it)"> · {{ itemSub(it) }}</template></small>
                <small class="cl-calc">{{ $t('okr27.carry.formula', { p0: fmtNum(it.lastPlannedHours), p1: fmtNum(it.lastActualHours), p2: fmtNum(it.plannedHours) }) }}</small>
                <small v-if="it.needsKr" class="cl-kr is-warn" :data-test="`okr27-carry-needs-kr-${i}`">{{ $t('okr27.carry.needs_kr') }}</small>
                <small v-else-if="it.kr" class="cl-kr">{{ krOptionLabel(it.kr) }}</small>
                <small v-else class="cl-kr">{{ $t('okr27.week.unassigned') }}<template v-if="it.unassignedReason"> · {{ it.unassignedReason }}</template></small>
              </div>
              <b class="cl-h">{{ fmtH(it.plannedHours) }}</b>
            </li>
          </ul>
          <p v-if="data.excluded?.length" class="cl-foot-note" data-test="okr27-carry-excluded">{{ $t('okr27.carry.excluded', { p0: data.excluded.length }) }}</p>
        </template>
      </template>
    </div>
    <template #footer>
      <div class="cl-foot">
        <span class="cl-total" data-test="okr27-carry-total">{{ $t('okr27.carry.total', { p0: selected.size, p1: fmtNum(total) }) }}</span>
        <div class="cl-btns">
          <el-button @click="$emit('update:modelValue', false)">{{ $t('okr27.cancel') }}</el-button>
          <el-button type="primary" :disabled="!selected.size" data-test="okr27-carry-apply" @click="apply">{{ $t('okr27.carry.apply') }}</el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref } from 'vue'
import { fde } from '@/api/index.js'
import { fmtH, itemSub, krOptionLabel, carryTotal } from '@/views/okr/okr27Week.js'

const props = defineProps({
  modelValue: Boolean,
  week: { type: String, required: true },
  // 编辑表单里已有的功能 / 文档(formTargets): 按没保存的表单判重
  targets: { type: Array, default: null },
  mobile: Boolean
})
const emit = defineEmits(['update:modelValue', 'apply'])

const loading = ref(false)
const error = ref('')
const data = ref(null)
const selected = ref(new Set())
const total = computed(() => carryTotal(data.value?.items || [], selected.value))
const allOn = computed(() => !!data.value?.items?.length && selected.value.size === data.value.items.length)
const someOn = computed(() => selected.value.size > 0 && !allOn.value)
const fmtNum = n => (n == null ? '0' : String(Math.round(Number(n) * 100) / 100))

async function load() {
  loading.value = true
  error.value = ''
  data.value = null
  try {
    const d = await fde.okr27.copyLast(props.week, props.targets)
    data.value = d
    selected.value = new Set((d.items || []).map(x => x.carriedFromItemId))
  } catch (e) {
    error.value = e.message
  } finally { loading.value = false }
}
function toggle(id, on) {
  const s = new Set(selected.value)
  if (on) s.add(id); else s.delete(id)
  selected.value = s
}
function toggleAll(on) {
  selected.value = on ? new Set((data.value?.items || []).map(x => x.carriedFromItemId)) : new Set()
}
function apply() {
  const picked = (data.value?.items || []).filter(x => selected.value.has(x.carriedFromItemId))
  emit('apply', { picked, skipped: data.value?.skipped || 0 })
  emit('update:modelValue', false)
}

defineExpose({ data, selected, load, apply, toggle })
</script>

<style scoped>
.cl { min-height: 80px; display: flex; flex-direction: column; gap: 10px; }
.cl-bar { margin: 0; padding: 8px 12px; border-radius: 8px; font-size: 13px; }
.cl-bar.is-warn { background: var(--el-color-warning-light-9); color: var(--el-color-warning-dark-2); }
.cl-bar.is-danger { background: var(--el-color-danger-light-9); color: var(--el-color-danger); }
.cl-empty { margin: 0; padding: 24px 0; text-align: center; color: var(--el-text-color-secondary); font-size: 13px; }
.cl-all { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--el-text-color-regular); }
.cl-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.cl-row { display: flex; align-items: flex-start; gap: 10px; padding: 10px; border: 1px solid var(--el-border-color-lighter); border-radius: 10px; }
.cl-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.cl-title { font-weight: 500; word-break: break-word; }
.cl-sub, .cl-calc, .cl-kr { font-size: 12px; color: var(--el-text-color-secondary); word-break: break-word; }
.cl-kr.is-warn { color: var(--el-color-warning-dark-2); font-weight: 500; }
.cl-h { flex: none; font-variant-numeric: tabular-nums; }
.cl-foot-note { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
.cl-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.cl-total { font-size: 13px; color: var(--el-text-color-regular); }
.cl-btns { display: flex; gap: 8px; }
.cl-btns :deep(.el-button + .el-button) { margin-left: 0; }
@media (max-width: 640px) {
  .cl-foot { flex-direction: column; align-items: stretch; }
  .cl-btns :deep(.el-button) { flex: 1; min-height: 44px; }
}
</style>
