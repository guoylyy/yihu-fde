<template>
  <!-- 0.8.6 时间跨度三个日期(必填): 新建弹窗与「改时间」弹窗共用。红字放在字段下方; 上线早于开始当场提示 -->
  <div class="rdt-fields" data-test="rdt-fields">
    <div class="rdt-grid">
      <el-form-item
        v-for="f in FIELDS" :key="f.key" :label="$t(f.label)" :error="errorOf(f.key)" required class="rdt-item"
      >
        <!-- el-date-picker 吃掉 data-test, 放在外层 -->
        <div class="rdt-picker" :data-test="`rdt-${f.key}`">
          <el-date-picker
            :model-value="modelValue[f.key] || ''" type="date" value-format="YYYY-MM-DD" format="YYYY-MM-DD"
            :placeholder="$t(f.ph)" :clearable="true" class="rdt-date"
            @update:model-value="v => set(f.key, v)"
          />
        </div>
      </el-form-item>
    </div>
    <div class="rdt-foot">
      <span v-if="span != null" class="rdt-span" data-test="rdt-span">{{ $t('reqdocTime.span_live', { n: span }) }}</span>
      <span v-else-if="!errorOf('launchAt')" class="rdt-muted" data-test="rdt-span-empty">{{ $t('reqdocTime.span_need_launch') }}</span>
      <span class="rdt-muted rdt-hint">{{ $t('reqdocTime.required_hint') }}</span>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { $t } from '@/i18n'
import { liveSpan, dayMs } from './reqDocTimeline.js'

const props = defineProps({
  modelValue: { type: Object, required: true },   // { proposedAt, startedAt, launchAt } 'YYYY-MM-DD' | ''
  errors: { type: Object, default: () => ({}) }   // { field: i18nKey }(提交时的校验 / 后端 422)
})
const emit = defineEmits(['update:modelValue', 'clear-error'])

const FIELDS = [
  { key: 'proposedAt', label: 'reqdocTime.proposed', ph: 'reqdocTime.proposed_ph' },
  { key: 'startedAt', label: 'reqdocTime.started', ph: 'reqdocTime.started_ph' },
  { key: 'launchAt', label: 'reqdocTime.launch', ph: 'reqdocTime.launch_ph' }
]

const span = computed(() => liveSpan(props.modelValue))
/** 当场提示: 上线早于开始(不等提交) */
const liveErrors = computed(() => {
  const { startedAt, launchAt } = props.modelValue
  return startedAt && launchAt && dayMs(launchAt) < dayMs(startedAt) ? { launchAt: 'reqdocTime.err_launch_before_start' } : {}
})
const errorOf = k => {
  const key = props.errors[k] || liveErrors.value[k]
  return key ? $t(key) : ''
}

function set(k, v) {
  emit('update:modelValue', { ...props.modelValue, [k]: v || '' })
  emit('clear-error', k)
}
</script>

<style scoped>
.rdt-fields { width: 100%; }
.rdt-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0 12px; }
/* 红字是 el-form-item 下方绝对定位的一行: 留够 22px, 不压到下面的「跨度」行 */
.rdt-item { min-width: 0; margin-bottom: 22px; }
.rdt-picker { width: 100%; }
.rdt-picker :deep(.el-date-editor.el-input), .rdt-picker :deep(.el-date-editor) { width: 100%; }
.rdt-foot { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; margin: 0 0 14px; font-size: 12px; line-height: 1.5; }
.rdt-span { color: #1c1917; font-weight: 600; font-size: 13px; }
.rdt-muted { color: #8a847a; }
.rdt-hint { flex: 1 1 220px; min-width: 0; }
@media (max-width: 767px) {
  .rdt-grid { grid-template-columns: 1fr; }
}
</style>
