<template>
  <!-- 0.8.9 OKR-02 / 03 / 04 目标编辑抽屉(年 / 季 / 月共用)。
       年度: 1–3 个 O, 每个 2–5 条 KR, 权重各自合计 100;「保存草稿」/「提交」。季 / 月: 每条 KR 选上级 KR;「保存」。
       锁定后的年度走 mode=change: 改完写原因, 提交的是变更申请。
       校验以后端为准: 422 的 data.errors(带 path)由页面传进 errors, 这里在出错的字段下标红。
       OKR-05 自动类型: 「当前值」只读 + 小字「系统按工时/验收自动计算」, 目标值必填 > 0 -->
  <el-drawer
    :model-value="modelValue" :size="isMobile ? '100%' : '640px'" :title="title" class="okr27-drawer" destroy-on-close
    data-test="okr27-drawer" @update:model-value="$emit('update:modelValue', $event)" @open="reset"
  >
    <p class="okr27-d-rules">{{ level === 'YEAR' ? $t('okr27.rules_year') : $t('okr27.rules_sub') }}</p>
    <!-- 0.8.16 OKR-24 年度目标「套用模板」: 追加进草稿(不覆盖已有), 提示「已追加 4 条」; 也能把当前草稿存为模板 -->
    <div v-if="level === 'YEAR' && mode !== 'change'" class="okr27-d-tpl">
      <el-button size="small" data-test="okr27-goal-tpl" @click="tplOpen = true">{{ $t('okr27.tpl.apply_btn') }}</el-button>
      <small v-if="form.length > 3" class="okr27-d-err" role="alert" data-test="okr27-goal-tpl-too-many">{{ $t('okr27.tpl.too_many_o', { p0: form.length }) }}</small>
    </div>
    <p v-for="msg in topErrors" :key="msg" class="okr27-d-err okr27-d-err-top" role="alert" data-test="okr27-top-error">{{ msg }}</p>

    <section v-for="(o, i) in form" :key="i" class="okr27-d-o" :class="{ 'is-bad': objectiveErrors(errors, i).length }" :data-test="`okr27-o-${i}`">
      <div class="okr27-d-orow">
        <label class="okr27-d-field okr27-d-grow">
          <span class="okr27-d-label">{{ $t('okr27.objective') }} {{ i + 1 }}</span>
          <el-input v-model="o.title" :placeholder="$t('okr27.objective_ph')" maxlength="200" :class="{ 'is-error': !!errors[`o.${i}.title`] }" :data-test="`okr27-o-title-${i}`" />
        </label>
        <label class="okr27-d-field okr27-d-w">
          <span class="okr27-d-label">{{ $t('okr27.weight') }}</span>
          <el-input v-model="o.weight" inputmode="decimal" :class="{ 'is-error': !!errors.oWeights }" :data-test="`okr27-o-weight-${i}`" />
        </label>
        <button v-if="form.length > 1 || level !== 'YEAR'" type="button" class="okr27-d-x" :aria-label="$t('okr27.remove')" :data-test="`okr27-o-remove-${i}`" @click="form.splice(i, 1)">×</button>
      </div>
      <p v-for="msg in objectiveErrors(errors, i)" :key="msg" class="okr27-d-err" role="alert" :data-test="`okr27-o-error-${i}`">{{ msg }}</p>

      <div v-for="(k, j) in o.keyResults" :key="j" class="okr27-d-kr" :data-test="`okr27-kr-${i}-${j}`">
        <div class="okr27-d-krhead">
          <span class="okr27-d-krno">KR{{ j + 1 }}</span>
          <el-input v-model="k.title" :placeholder="$t('okr27.kr_title_ph')" maxlength="200" class="okr27-d-grow" :class="{ 'is-error': !!krError(errors, i, j, 'title') }" :data-test="`okr27-kr-title-${i}-${j}`" />
          <button type="button" class="okr27-d-x" :aria-label="$t('okr27.remove')" :data-test="`okr27-kr-remove-${i}-${j}`" @click="o.keyResults.splice(j, 1)">×</button>
        </div>
        <p v-if="krError(errors, i, j, 'title')" class="okr27-d-err" role="alert">{{ krError(errors, i, j, 'title') }}</p>
        <label v-if="level !== 'YEAR'" class="okr27-d-field">
          <span class="okr27-d-label">{{ $t('okr27.parent_kr') }}</span>
          <el-select v-model="k.parentKrId" :placeholder="$t('okr27.parent_none')" filterable :class="{ 'is-error': !!krError(errors, i, j, 'parentKrId') }" :data-test="`okr27-kr-parent-${i}-${j}`">
            <el-option v-for="p in parentKrs" :key="p.id" :value="p.id" :label="p.label" />
          </el-select>
          <span v-if="krError(errors, i, j, 'parentKrId')" class="okr27-d-err" role="alert">{{ krError(errors, i, j, 'parentKrId') }}</span>
        </label>
        <div class="okr27-d-grid">
          <label class="okr27-d-field okr27-d-type">
            <span class="okr27-d-label">{{ $t('okr27.metric_label') }}</span>
            <el-select v-model="k.metricType" :data-test="`okr27-kr-type-${i}-${j}`" @change="onMetricChange(k)">
              <el-option v-for="t in METRIC_OPTIONS" :key="t" :value="t" :label="$t(`okr27.metric.${t}`)" />
            </el-select>
          </label>
          <label class="okr27-d-field">
            <span class="okr27-d-label">{{ $t('okr27.target') }}</span>
            <el-input v-model="k.targetValue" inputmode="decimal" :disabled="k.metricType === 'BINARY'" :class="{ 'is-error': !!krError(errors, i, j, 'targetValue') }" :data-test="`okr27-kr-target-${i}-${j}`" />
          </label>
          <label class="okr27-d-field">
            <span class="okr27-d-label">{{ $t('okr27.unit') }}</span>
            <el-input v-model="k.unit" maxlength="20" :disabled="k.metricType === 'BINARY' || k.metricType === 'PERCENT'" :data-test="`okr27-kr-unit-${i}-${j}`" />
          </label>
          <label class="okr27-d-field">
            <span class="okr27-d-label">{{ $t('okr27.current') }}</span>
            <el-input v-model="k.currentValue" inputmode="decimal" :readonly="isAutoMetric(k.metricType)" :disabled="isAutoMetric(k.metricType)" :placeholder="isAutoMetric(k.metricType) ? '—' : '0'" :data-test="`okr27-kr-current-${i}-${j}`" />
          </label>
          <label class="okr27-d-field">
            <span class="okr27-d-label">{{ $t('okr27.weight') }}</span>
            <el-input v-model="k.weight" inputmode="decimal" :class="{ 'is-error': !!errors[`o.${i}.krWeights`] }" :data-test="`okr27-kr-weight-${i}-${j}`" />
          </label>
        </div>
        <p v-if="isAutoMetric(k.metricType)" class="okr27-d-auto" :data-test="`okr27-kr-auto-${i}-${j}`">{{ $t('okr27.auto_hint') }}</p>
        <p v-if="krError(errors, i, j, 'targetValue')" class="okr27-d-err" role="alert" :data-test="`okr27-kr-target-error-${i}-${j}`">{{ krError(errors, i, j, 'targetValue') }}</p>
      </div>
      <div class="okr27-d-ofoot">
        <button type="button" class="okr27-d-link" :data-test="`okr27-add-kr-${i}`" @click="o.keyResults.push(emptyKr())">+ {{ $t('okr27.add_kr') }}</button>
        <span class="okr27-d-sum" :class="{ 'is-off': weightSum(o.keyResults) !== 100 }">{{ $t('okr27.kr_weight_sum', { p0: weightSum(o.keyResults) }) }}</span>
      </div>
    </section>

    <div class="okr27-d-foot-row">
      <button v-if="level === 'YEAR'" type="button" class="okr27-d-link" data-test="okr27-add-o" @click="form.push(emptyObjective())">+ {{ $t('okr27.add_o') }}</button>
      <span class="okr27-d-sum" :class="{ 'is-off': form.length && weightSum(form) !== 100 }">{{ $t('okr27.o_weight_sum', { p0: weightSum(form) }) }}</span>
    </div>

    <label v-if="needReason" class="okr27-d-field okr27-d-reason">
      <span class="okr27-d-label">{{ mode === 'change' ? $t('okr27.change_reason') : $t('okr27.reason_label') }}</span>
      <el-input v-model="reason" type="textarea" :rows="2" maxlength="200" :placeholder="$t('okr27.reason_ph')" data-test="okr27-reason" />
    </label>

    <template #footer>
      <div class="okr27-d-actions">
        <el-button data-test="okr27-cancel" @click="$emit('update:modelValue', false)">{{ $t('okr27.cancel') }}</el-button>
        <template v-if="mode === 'change'">
          <el-button type="primary" :loading="busy" :disabled="!reason.trim()" data-test="okr27-change-submit" @click="emit('change')">{{ $t('okr27.request_change') }}</el-button>
        </template>
        <template v-else-if="level === 'YEAR'">
          <el-button :loading="busy === 'save'" data-test="okr27-save-draft" @click="emit('save')">{{ $t('okr27.save_draft') }}</el-button>
          <el-button type="primary" :loading="busy === 'submit'" data-test="okr27-submit" @click="emit('submit')">{{ $t('okr27.submit') }}</el-button>
        </template>
        <el-button v-else type="primary" :loading="busy === 'save'" data-test="okr27-save" @click="emit('save')">{{ $t('okr27.save') }}</el-button>
      </div>
    </template>
    <Okr27TemplateDialog v-if="level === 'YEAR'" v-model="tplOpen" kind="YEAR_GOAL" :mobile="isMobile" :save-content="yearTemplateContent(form)" @apply="onTemplate" />
  </el-drawer>
</template>

<script setup>
import { computed, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { $t } from '@/i18n'
import Okr27TemplateDialog from './Okr27TemplateDialog.vue'
import { applyYearTemplate, yearTemplateContent, appliedMessage } from '@/views/okr/okr27P2.js'
import { useIsMobile } from '@/composables/useResponsive.js'
import {
  METRIC_OPTIONS, isAutoMetric, emptyKr, emptyObjective, toForm, toPayload, onMetricChange, weightSum, objectiveErrors, krError
} from '@/views/okr/okr27.js'

const props = defineProps({
  modelValue: Boolean,
  level: { type: String, default: 'YEAR' },
  view: { type: Object, default: null },
  // 编辑起点: 不传就用 view.objectives(拆解弹窗合并后的草稿会从这里进来)
  initial: { type: Array, default: null },
  mode: { type: String, default: 'edit' }, // edit | change
  busy: { type: [String, Boolean], default: '' },
  errors: { type: Object, default: () => ({}) }
})
const emits = defineEmits(['update:modelValue', 'save', 'submit', 'change'])
const isMobile = useIsMobile()

const form = ref([])
const reason = ref('')

const title = computed(() => {
  const lv = $t(`okr27.level.${props.level}`)
  const key = props.view?.period?.key || ''
  return props.mode === 'change' ? `${$t('okr27.request_change')} · ${key}` : `${lv} · ${key}`
})
const needReason = computed(() => props.mode === 'change' || (props.level !== 'YEAR' && !!props.view?.window?.started))
const topErrors = computed(() => [props.errors.objectives, props.errors.oWeights].filter(Boolean))
const parentKrs = computed(() => (props.view?.parentOptions?.objectives || []).flatMap(o => (o.keyResults || []).map(k => ({ id: k.id, label: `${o.title} › ${k.title}` }))))

function reset() {
  const base = props.initial ?? toForm(props.view?.objectives || [])
  form.value = base.length ? JSON.parse(JSON.stringify(base)) : (props.level === 'YEAR' ? [emptyObjective()] : [])
  reason.value = ''
}

const tplOpen = ref(false)
function onTemplate(tpl) {
  const r = applyYearTemplate(form.value, tpl)
  ElMessage.success(appliedMessage('YEAR_GOAL', r, $t))
}

function emit(kind) {
  emits(kind, { objectives: toPayload(form.value, props.level), reason: reason.value.trim() })
}

defineExpose({ form, reason, reset, tplOpen, onTemplate })
</script>

<style scoped>
.okr27-d-rules { margin: 0 0 10px; font-size: 12px; color: var(--el-text-color-secondary); line-height: 1.5; }
.okr27-d-tpl { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: 0 0 10px; }
.okr27-d-o { border: 1px solid var(--el-border-color-lighter); border-radius: 10px; padding: 12px; margin-bottom: 12px; }
.okr27-d-o.is-bad { border-color: var(--el-color-danger-light-5); }
.okr27-d-orow, .okr27-d-krhead { display: flex; align-items: flex-end; gap: 8px; }
.okr27-d-krhead { align-items: center; }
.okr27-d-grow { flex: 1; min-width: 0; }
.okr27-d-w { width: 84px; flex: none; }
.okr27-d-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.okr27-d-label { font-size: 12px; color: var(--el-text-color-secondary); }
.okr27-d-kr { margin-top: 10px; padding: 10px; background: var(--el-fill-color-lighter); border-radius: 8px; display: flex; flex-direction: column; gap: 8px; }
.okr27-d-krno { font-size: 12px; font-weight: 600; color: var(--el-text-color-regular); flex: none; }
.okr27-d-grid { display: grid; grid-template-columns: 2fr 1fr 1fr 1fr 1fr; gap: 8px; }
.okr27-d-x { width: 32px; height: 32px; flex: none; border: none; background: transparent; font-size: 18px; color: var(--el-text-color-secondary); cursor: pointer; }
.okr27-d-err { margin: 2px 0 0; font-size: 12px; color: var(--el-color-danger); line-height: 1.4; }
.okr27-d-err-top { margin-bottom: 8px; }
.okr27-d-auto { margin: 0; font-size: 12px; color: var(--el-color-primary); }
.okr27-d-ofoot, .okr27-d-foot-row { display: flex; justify-content: space-between; align-items: center; margin-top: 8px; gap: 8px; }
.okr27-d-link { border: none; background: transparent; color: var(--el-color-primary); cursor: pointer; padding: 6px 0; font-size: 13px; }
.okr27-d-sum { font-size: 12px; color: var(--el-text-color-secondary); }
.okr27-d-sum.is-off { color: var(--el-color-danger); }
.okr27-d-reason { margin-top: 12px; }
.okr27-d-actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.is-error :deep(.el-input__wrapper), .is-error :deep(.el-select__wrapper) { box-shadow: 0 0 0 1px var(--el-color-danger) inset; }
@media (max-width: 640px) {
  .okr27-d-grid { grid-template-columns: 1fr 1fr; }
  .okr27-d-type { grid-column: 1 / -1; }
  .okr27-d-x { width: 44px; height: 44px; }
  .okr27-d-link { min-height: 44px; }
  .okr27-d-actions :deep(.el-button) { min-height: 44px; flex: 1; margin-left: 0; }
}
</style>
