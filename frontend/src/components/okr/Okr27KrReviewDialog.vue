<template>
  <!-- 0.8.14 OKR-17 主管复核: 团队页 / 个人页(我的 OKR 树带 userId)KR 行点「复核」→ 这个弹窗。
       上面: 系统值 + 计算明细(公式); 中间: 「修正为 x%」+ 原因(10–500 字); 下面: 复核记录(只增不改: 原值 → 新值 · 原因 · 操作人 · 时间)。
       成功提示「已修正，原值 62% 已留痕」。没有复核权限的人看不到入口(后端直调 403) -->
  <el-dialog
    :model-value="modelValue" :title="$t('okr27.review.title')" :width="mobile ? '100%' : '560px'" :fullscreen="mobile"
    append-to-body class="okr27-review-dialog" data-test="okr27-review-dialog" @update:model-value="$emit('update:modelValue', $event)" @open="reset"
  >
    <div class="rv">
      <p class="rv-kr" data-test="okr27-review-kr">{{ kr?.title }}</p>
      <dl class="rv-dl">
        <dt>{{ $t('okr27.review.system_value') }}</dt>
        <dd data-test="okr27-review-system"><b>{{ pctOf(kr?.calc?.systemProgress ?? kr?.calc?.progress) }}</b></dd>
        <dt>{{ $t('okr27.review.formula') }}</dt>
        <dd data-test="okr27-review-formula">{{ formulaText(kr?.calc, $t) || '—' }}</dd>
        <template v-if="kr?.calc?.review">
          <dt>{{ $t('okr27.review.current_value') }}</dt>
          <dd data-test="okr27-review-current">{{ pctOf(kr.calc.progress) }} · {{ reviewedLabel(kr.calc, $t) }}</dd>
        </template>
      </dl>

      <label class="rv-field">
        <span class="rv-label">{{ $t('okr27.review.percent_label') }}</span>
        <span class="rv-pct">
          <el-input-number v-model="form.percent" :min="0" :max="100" :step="5" :precision="1" controls-position="right" data-test="okr27-review-percent" />
          <span>%</span>
        </span>
      </label>
      <p v-if="errs.percent" class="rv-err" data-test="okr27-review-percent-err">{{ errs.percent }}</p>
      <label class="rv-field rv-col">
        <span class="rv-label">{{ $t('okr27.review.reason_label') }}</span>
        <el-input v-model="form.reason" type="textarea" :rows="3" maxlength="500" show-word-limit :placeholder="$t('okr27.review.reason_ph')" data-test="okr27-review-reason" />
      </label>
      <p v-if="errs.reason" class="rv-err" data-test="okr27-review-reason-err">{{ errs.reason }}</p>
      <p v-if="error" class="rv-err" role="alert" data-test="okr27-review-error">{{ error }}</p>

      <section class="rv-hist" data-test="okr27-review-history">
        <h4 class="rv-h">{{ $t('okr27.review.history') }}</h4>
        <p class="rv-dim">{{ $t('okr27.review.append_only') }}</p>
        <p v-if="!history.length" class="rv-dim" data-test="okr27-review-history-empty">{{ $t('okr27.review.history_empty') }}</p>
        <ul v-else class="rv-list">
          <li v-for="h in history" :key="h.id" class="rv-row" :data-test="`okr27-review-row-${h.id}`">
            <b>{{ $t('okr27.review.history_row', { p0: pctOf(h.autoProgress), p1: pctOf(h.reviewedProgress) }) }}</b>
            <span class="rv-dim">{{ h.reviewer?.name }} · {{ fmtTime(h.createdAt) }}</span>
            <span class="rv-reason">{{ h.reason }}</span>
          </li>
        </ul>
      </section>
    </div>
    <template #footer>
      <div class="rv-btns">
        <el-button @click="$emit('update:modelValue', false)">{{ $t('okr27.cancel') }}</el-button>
        <el-button type="primary" :loading="busy" data-test="okr27-review-submit" @click="submit">{{ $t('okr27.review.submit') }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref } from 'vue'
import { ElMessage } from 'element-plus'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { formulaText } from '@/views/okr/okr27Tree.js'
import { pctOf, reviewedLabel, reviewFormErrors, reviewDefaults, toProgress, reviewOkText } from '@/views/okr/okr27Review.js'

const props = defineProps({ modelValue: Boolean, kr: { type: Object, default: null }, mobile: Boolean, initialHistory: { type: Array, default: null } })
const emit = defineEmits(['update:modelValue', 'saved'])
const form = ref({ percent: null, reason: '' })
const errs = ref({})
const error = ref('')
const busy = ref(false)
const history = ref(props.initialHistory || [])

const fmtTime = v => (v ? new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }).replace(/:\d\d$/, '') : '')

async function reset() {
  form.value = reviewDefaults(props.kr?.calc)
  errs.value = {}
  error.value = ''
  if (props.initialHistory) { history.value = props.initialHistory; return }
  history.value = []
  if (!props.kr?.id) return
  try { history.value = (await fde.okr27.krReviews(props.kr.id)).items } catch (e) { error.value = e.message }
}

async function submit() {
  errs.value = reviewFormErrors(form.value, $t)
  if (Object.keys(errs.value).length) return
  busy.value = true
  error.value = ''
  try {
    const r = await fde.okr27.krReview(props.kr.id, { reviewedProgress: toProgress(form.value.percent), reason: form.value.reason.trim() })
    ElMessage.success(reviewOkText(r, $t))
    emit('saved', r)
    emit('update:modelValue', false)
  } catch (e) {
    const p = e.data?.data?.errors || []
    if (p.some(x => x.path === 'reason')) errs.value = { ...errs.value, reason: e.message }
    else error.value = e.message
  } finally { busy.value = false }
}

defineExpose({ form, errs, submit, reset, history })
</script>

<style scoped>
.rv { display: flex; flex-direction: column; gap: 10px; }
.rv-kr { margin: 0; font-weight: 600; word-break: break-word; }
.rv-dl { display: grid; grid-template-columns: auto 1fr; gap: 6px 12px; margin: 0; padding: 10px 12px; border-radius: 8px; background: var(--el-fill-color-light); font-size: 13px; }
.rv-dl dt { color: var(--el-text-color-secondary); white-space: nowrap; }
.rv-dl dd { margin: 0; min-width: 0; word-break: break-word; }
.rv-field { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.rv-col { flex-direction: column; align-items: stretch; gap: 4px; }
.rv-label { font-size: 13px; color: var(--el-text-color-regular); }
.rv-pct { display: inline-flex; align-items: center; gap: 6px; }
.rv-err { color: var(--el-color-danger); font-size: 12px; margin: -4px 0 0; }
.rv-hist { border-top: 1px solid var(--el-border-color-lighter); padding-top: 8px; }
.rv-h { margin: 0 0 4px; font-size: 14px; }
.rv-dim { color: var(--el-text-color-secondary); font-size: 12px; margin: 0; }
.rv-list { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.rv-row { display: flex; flex-direction: column; gap: 2px; font-size: 13px; padding: 8px 10px; border-radius: 8px; background: var(--el-fill-color-lighter); }
.rv-reason { word-break: break-word; }
.rv-btns { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.rv-btns :deep(.el-button + .el-button) { margin-left: 0; }
@media (max-width: 767px) { .rv-btns :deep(.el-button) { flex: 1; min-height: 44px; } }
</style>
