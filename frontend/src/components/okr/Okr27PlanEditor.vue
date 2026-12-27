<template>
  <!-- 0.8.10 编辑周时间规划(OKR-06 / 08 / 09)。顶部「可用 40h · 已排 32h · 剩 8h」(超了变红), 可用工时可改(要选原因);
       条目行: 计划工时(0.5 步长)/ 挂 KR(月度 / 季度分组, 或「未归属」+ 说明)/ 预期产出 / 状态 / 删除 / 拖动排序。
       提交: 超可用工时不弹框直接红字; 有未归属先确认「返回修改 / 仍然提交」。校验以后端为准(422 的字段级错误标到行上)
       0.8.13 OKR-10:「复制上周未完成项」(上周没规划置灰)+ 底部「下周建议」栏(每条 + 加入); 跨月清空 KR 的条目标「请重新挂 KR」 -->
  <el-drawer
    :model-value="modelValue" :size="mobile ? '100%' : '880px'" :title="$t('okr27.week.edit_title', { p0: week })" append-to-body
    class="okr27-editor" data-test="okr27-editor" :close-on-click-modal="false" @update:model-value="v => $emit('update:modelValue', v)" @open="reset"
  >
    <div class="pe">
      <!-- 可用 · 已排 · 剩 -->
      <div class="pe-cap" :class="{ 'is-over': sum.over }" data-test="okr27-capacity">
        <span>{{ $t('okr27.week.cap_available') }} <b>{{ fmtH(sum.availableHours) }}</b></span>
        <span>· {{ $t('okr27.week.cap_planned') }} <b>{{ fmtH(sum.plannedHours) }}</b></span>
        <span>· {{ $t('okr27.week.cap_remaining') }} <b data-test="okr27-remaining">{{ fmtH(sum.remainingHours) }}</b></span>
      </div>

      <div class="pe-avail">
        <label class="pe-label" for="pe-avail-input">{{ $t('okr27.week.available') }}</label>
        <el-input-number
          id="pe-avail-input" v-model="form.availableHours" :min="0" :max="168" :step="0.5" step-strictly :precision="1" controls-position="right"
          class="pe-avail-num" data-test="okr27-available" @change="clearErr('availableHours')"
        />
        <small class="pe-hint">{{ $t('okr27.week.available_default', { p0: view?.workdays ?? 5, p1: view?.defaultAvailableHours ?? 40 }) }}</small>
        <template v-if="changed">
          <el-select v-model="form.availableReasonType" :placeholder="$t('okr27.week.reason_type')" class="pe-reason-type" data-test="okr27-reason-type" @change="clearErr('availableReasonType')">
            <el-option v-for="r in REASON_TYPES" :key="r" :value="r" :label="$t(`okr27.week.reason.${r}`)" />
          </el-select>
          <el-input v-model="form.availableReason" :placeholder="$t('okr27.week.reason_text')" maxlength="200" class="pe-reason-text" data-test="okr27-reason-text" />
        </template>
        <p v-if="errs.availableReasonType || errs.availableReason || errs.availableHours" class="pe-err" role="alert" data-test="okr27-available-err">
          {{ errs.availableReasonType || errs.availableReason || errs.availableHours }}
        </p>
      </div>

      <!-- 0.8.13 复制上周未完成项 -->
      <div class="pe-tools">
        <el-tooltip :disabled="!copyState.disabled" :content="$t('okr27.carry.no_last')" placement="top">
          <span>
            <el-button :disabled="copyState.disabled" data-test="okr27-copy-last" @click="copyOpen = true">{{ $t('okr27.carry.button') }}</el-button>
          </span>
        </el-tooltip>
        <small v-if="copyState.disabled" class="pe-hint" data-test="okr27-copy-last-hint">{{ $t('okr27.carry.no_last') }}</small>
      </div>

      <!-- 条目 -->
      <p v-if="!form.items.length" class="pe-empty" data-test="okr27-editor-empty">{{ $t('okr27.week.editor_empty') }}</p>
      <ol class="pe-items">
        <li
          v-for="(it, i) in form.items" :key="it.key" class="pe-item" :class="{ 'is-drag': dragFrom === i, 'has-err': !!itemError(errs, i) }"
          :data-test="`okr27-item-${i}`" @dragover.prevent @drop="onDrop(i)"
        >
          <div class="pe-row1">
            <span class="pe-handle" draggable="true" :title="$t('okr27.week.drag')" :aria-label="$t('okr27.week.drag')" @dragstart="dragFrom = i" @dragend="dragFrom = -1">⋮⋮</span>
            <div class="pe-what">
              <b class="pe-label-text">{{ it.label }}</b>
              <small class="pe-sub">{{ $t(`okr27.week.kind.${it.kind}`) }}<template v-if="it.sub"> · {{ it.sub }}</template></small>
            </div>
            <div class="pe-move">
              <button type="button" class="pe-icon" :disabled="i === 0" :aria-label="$t('okr27.week.move_up')" :data-test="`okr27-up-${i}`" @click="move(i, i - 1)">↑</button>
              <button type="button" class="pe-icon" :disabled="i === form.items.length - 1" :aria-label="$t('okr27.week.move_down')" :data-test="`okr27-down-${i}`" @click="move(i, i + 1)">↓</button>
              <button type="button" class="pe-icon pe-del" :aria-label="$t('okr27.week.remove')" :data-test="`okr27-del-${i}`" @click="remove(i)">✕</button>
            </div>
          </div>
          <div class="pe-row2">
            <div class="pe-field pe-hours">
              <span class="pe-flabel">{{ $t('okr27.week.col_hours') }}</span>
              <el-input-number
                v-model="it.plannedHours" :min="0.5" :max="40" :step="0.5" step-strictly :precision="1" controls-position="right"
                :placeholder="$t('okr27.week.hours_ph')" :data-test="`okr27-hours-${i}`" @change="clearErr(`items.${i}.plannedHours`)"
              />
            </div>
            <div class="pe-field pe-kr">
              <span class="pe-flabel">{{ $t('okr27.week.col_kr') }}</span>
              <el-select v-model="it.krChoice" :placeholder="$t('okr27.week.kr_ph')" filterable :data-test="`okr27-kr-${i}`" @change="clearErr(`items.${i}.krId`)">
                <el-option-group v-for="g in groups" :key="g.level" :label="$t(`okr27.week.kr_${g.level}`) + (g.period ? ` · ${g.period}` : '')">
                  <el-option v-for="o in g.options" :key="o.value" :value="o.value" :label="o.label" />
                </el-option-group>
                <el-option-group :label="$t('okr27.week.kr_other')">
                  <el-option :value="UNASSIGNED" :label="$t('okr27.week.unassigned')" :data-test="`okr27-unassigned-${i}`" />
                </el-option-group>
                <template v-if="emptyHint" #footer>
                  <div class="pe-kr-empty" data-test="okr27-kr-empty">
                    {{ $t('okr27.week.kr_empty_month') }}
                    <router-link :to="emptyHint.link" class="pe-link">{{ $t('okr27.go_split') }}</router-link>
                  </div>
                </template>
              </el-select>
            </div>
            <div class="pe-field pe-status">
              <span class="pe-flabel">{{ $t('okr27.week.col_status') }}</span>
              <el-select :model-value="it.status" :data-test="`okr27-status-${i}`" @update:model-value="v => setStatus(it, v)">
                <el-option v-for="s in ITEM_STATUSES" :key="s" :value="s" :label="$t(`okr27.week.item_status.${s}`)" />
              </el-select>
            </div>
          </div>
          <p v-if="it.needsKr && !it.krChoice" class="pe-needs-kr" :data-test="`okr27-needs-kr-${i}`">{{ $t('okr27.carry.needs_kr_row') }}</p>
          <div v-if="it.krChoice === UNASSIGNED || (!it.krChoice && unassignedTouched)" class="pe-row3">
            <el-input
              v-model="it.unassignedReason" maxlength="100" show-word-limit :placeholder="$t('okr27.week.unassigned_ph')"
              :data-test="`okr27-reason-${i}`" @input="clearErr(`items.${i}.unassignedReason`)"
            />
            <small class="pe-red" :data-test="`okr27-unassigned-hint-${i}`">{{ $t('okr27.week.unassigned_hint') }}</small>
          </div>
          <el-input v-model="it.expectedOutput" maxlength="200" :placeholder="$t('okr27.week.output_ph')" class="pe-output" :data-test="`okr27-output-${i}`" />
          <p v-if="itemError(errs, i)" class="pe-err" role="alert" :data-test="`okr27-item-err-${i}`">{{ itemError(errs, i) }}</p>
        </li>
      </ol>
      <el-button class="pe-add" data-test="okr27-add" @click="pickOpen = true">+ {{ $t('okr27.week.add_item') }}</el-button>

      <Okr27SuggestPanel :week="week" :form="form" :active="modelValue" @add="onAdd" />
    </div>

    <template #footer>
      <div class="pe-foot">
        <p v-if="sum.over" class="pe-over" role="alert" data-test="okr27-over">{{ $t('okr27.week.over_capacity', overCapacityParams(sum)) }}</p>
        <p v-else-if="topError" class="pe-over" role="alert" data-test="okr27-top-err">{{ topError }}</p>
        <div class="pe-btns">
          <el-button @click="$emit('update:modelValue', false)">{{ $t('okr27.cancel') }}</el-button>
          <el-button v-if="!submitted" :loading="busy === 'save'" data-test="okr27-save-draft" @click="save(false)">{{ $t('okr27.week.save_draft') }}</el-button>
          <el-button v-if="!submitted" type="primary" :loading="busy === 'submit'" data-test="okr27-submit" @click="save(true)">{{ $t('okr27.week.submit') }}</el-button>
          <el-button v-else type="primary" :loading="busy === 'save'" data-test="okr27-save" @click="save(false)">{{ $t('okr27.week.save') }}</el-button>
        </div>
      </div>
    </template>

    <Okr27PickDialog v-model="pickOpen" :week="week" :form="form" :mobile="mobile" @add="onAdd" />
    <Okr27CopyLastDialog v-model="copyOpen" :week="week" :targets="formTargets(form)" :mobile="mobile" @apply="onCarry" />
    <Okr27ChangeReasonDialog ref="changeDlg" v-model="changeOpen" :diff="changeDiff" :mobile="mobile" :busy="changeBusy" @confirm="onChangeConfirm" />
  </el-drawer>
</template>

<script setup>
import { computed, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import Okr27PickDialog from './Okr27PickDialog.vue'
import Okr27CopyLastDialog from './Okr27CopyLastDialog.vue'
import Okr27SuggestPanel from './Okr27SuggestPanel.vue'
import Okr27ChangeReasonDialog from './Okr27ChangeReasonDialog.vue'
import { planDiff } from '@/views/okr/okr27Review.js'
import {
  ITEM_STATUSES, REASON_TYPES, UNASSIGNED, fmtH, formFromView, toPlanPayload, formSummary, overCapacityParams, unassignedConfirm,
  availableChanged, addToForm, moveTo, krGroups, krEmptyHint, planErrorsOf, itemError, missingReasons, formTargets, addCarried, copyLastState
} from '@/views/okr/okr27Week.js'

const props = defineProps({
  modelValue: Boolean,
  week: { type: String, required: true },
  view: { type: Object, default: null },
  mobile: Boolean,
  // 0.8.11 打开时先加进条目的候选(我的本周「下周建议」→ 加入规划)
  preset: { type: Array, default: () => [] },
  // 0.8.13 打开后直接弹「复制上周未完成项」(我的本周空状态的按钮)
  autoCopy: Boolean
})
const emit = defineEmits(['update:modelValue', 'saved'])

const form = ref(formFromView(props.view))
const errs = ref({})
const topError = ref('')
const busy = ref('')
const pickOpen = ref(false)
const dragFrom = ref(-1)
const unassignedTouched = ref(false)
const copyOpen = ref(false)
const copyState = computed(() => copyLastState(props.view))

const sum = computed(() => formSummary(form.value))
const changed = computed(() => availableChanged(form.value, props.view?.defaultAvailableHours ?? 40))
const groups = computed(() => krGroups(props.view))
const emptyHint = computed(() => krEmptyHint(props.view))
const submitted = computed(() => ['SUBMITTED', 'IN_PROGRESS'].includes(props.view?.status))

function reset() {
  form.value = formFromView(props.view)
  errs.value = {}
  topError.value = ''
  unassignedTouched.value = false
  if (props.preset?.length) addToForm(form.value, props.preset, $t)
  if (props.autoCopy && !copyState.value.disabled) copyOpen.value = true
}
/** 复制上周: 勾选的条目加进表单(重复的跳过; 后端已跳过的也一起提示) */
function onCarry({ picked, skipped: serverSkipped }) {
  const { added, skipped } = addCarried(form.value, picked, $t)
  const dup = skipped + (serverSkipped || 0)
  if (dup) ElMessage.warning($t('okr27.week.skipped_dup', { p0: dup }))
  if (added) ElMessage.success($t('okr27.carry.added', { p0: added }))
}
function clearErr(path) {
  if (errs.value[path]) { const e = { ...errs.value }; delete e[path]; errs.value = e }
  topError.value = ''
}
function move(from, to) { moveTo(form.value.items, from, to); errs.value = {} }
function onDrop(to) { if (dragFrom.value >= 0) move(dragFrom.value, to); dragFrom.value = -1 }
function remove(i) { form.value.items.splice(i, 1); errs.value = {} }
function setStatus(it, v) { it.status = v; it.statusSource = 'MANUAL' }

function onAdd(picked) {
  const { added, skipped } = addToForm(form.value, picked, $t)
  if (skipped) ElMessage.warning($t('okr27.week.skipped_dup', { p0: skipped }))
  else if (added) ElMessage.success($t('okr27.week.added', { p0: added }))
}

// 0.8.14 OKR-18: 已提交的规划保存 → 先列本次 diff 并要原因(4–200 字), 确定后带 changeReason 再存
const changeOpen = ref(false)
const changeDiff = ref([])
const changeDlg = ref(null)
const changeBusy = ref(false)
function onChangeConfirm(reason) { save(false, reason) }

async function save(submit, changeReason = null) {
  errs.value = {}
  topError.value = ''
  const s = sum.value
  if (submit || submitted.value) {
    // 超可用工时: 不弹确认, 直接红字(底部常驻)
    if (s.over) return
    const bad = missingReasons(form.value)
    if (bad.length) {
      unassignedTouched.value = true
      for (const i of bad) {
        if (!form.value.items[i].krChoice) form.value.items[i].krChoice = UNASSIGNED
        errs.value = { ...errs.value, [`items.${i}.unassignedReason`]: $t('okr27.week.unassigned_required') }
      }
      return
    }
    const c = unassignedConfirm(s)
    if (submit && c) {
      try {
        await ElMessageBox.confirm($t('okr27.week.unassigned_confirm', c), $t('okr27.week.submit'), {
          type: 'warning', confirmButtonText: $t('okr27.week.submit_anyway'), cancelButtonText: $t('okr27.week.back_to_edit'), distinguishCancelAndClose: true
        })
      } catch { return }
    }
  }
  if (!submit && changeReason == null && props.view?.can?.changeNeedsReason) {
    const d = planDiff(props.view, form.value, $t)
    if (d.length) { changeDiff.value = d; changeOpen.value = true; return }
  }
  busy.value = submit ? 'submit' : 'save'
  changeBusy.value = changeReason != null
  try {
    const body = { ...toPlanPayload(form.value), ...(changeReason ? { changeReason } : {}) }
    const v = submit ? await fde.okr27.submitTimePlan(props.week, body) : await fde.okr27.saveTimePlan(props.week, body)
    const logged = !submit && v?.saved?.changes?.length
    ElMessage.success(submit ? $t('okr27.week.submitted_ok', { p0: props.week }) : logged ? $t('okr27.change.saved_ok') : (submitted.value ? $t('okr27.week.saved_ok') : $t('okr27.week.draft_ok')))
    changeOpen.value = false
    emit('saved', v)
    emit('update:modelValue', false)
  } catch (e) {
    // 网络失败: 已填内容不丢, 提示重试
    if (['NETWORK', 'TIMEOUT'].includes(e.code)) { topError.value = $t('okr27.week.save_failed'); return }
    // 后端也认为要原因(前端没算出 diff 的字段): 弹原因框; 弹着的时候把错误塞回去
    if (e.data?.error === 'CHANGE_REASON_REQUIRED') {
      if (changeOpen.value) changeDlg.value?.setError(e.message)
      else { changeDiff.value = planDiff(props.view, form.value, $t); changeOpen.value = true }
      return
    }
    changeOpen.value = false
    errs.value = planErrorsOf(e)
    if (!Object.keys(errs.value).length || e.data?.error === 'PLAN_OVER_CAPACITY') topError.value = e.message
  } finally { busy.value = ''; changeBusy.value = false }
}

defineExpose({ form, errs, save, reset, copyOpen, onCarry, changeOpen, changeDiff, onChangeConfirm })
</script>

<style scoped>
.pe { display: flex; flex-direction: column; gap: 12px; }
.pe-cap { display: flex; flex-wrap: wrap; gap: 6px; font-size: 14px; padding: 10px 12px; border-radius: 8px; background: var(--el-fill-color-light); }
.pe-cap.is-over { background: var(--el-color-danger-light-9); color: var(--el-color-danger); }
.pe-avail { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.pe-label { font-size: 13px; color: var(--el-text-color-regular); }
.pe-avail-num { width: 130px; }
.pe-hint { color: var(--el-text-color-secondary); font-size: 12px; }
.pe-reason-type { width: 120px; }
.pe-reason-text { flex: 1; min-width: 180px; }
.pe-empty { color: var(--el-text-color-secondary); font-size: 13px; text-align: center; padding: 16px 0; margin: 0; }
.pe-items { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.pe-item { border: 1px solid var(--el-border-color-lighter); border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 8px; background: var(--el-bg-color); }
.pe-item.is-drag { opacity: .5; }
.pe-item.has-err { border-color: var(--el-color-danger-light-5); }
.pe-row1 { display: flex; align-items: flex-start; gap: 8px; }
.pe-handle { cursor: grab; color: var(--el-text-color-placeholder); user-select: none; padding: 2px 4px; line-height: 20px; }
.pe-what { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.pe-label-text { font-weight: 500; word-break: break-word; }
.pe-sub { color: var(--el-text-color-secondary); font-size: 12px; word-break: break-word; }
.pe-move { display: flex; gap: 2px; flex: none; }
.pe-icon { width: 32px; height: 32px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; background: transparent; cursor: pointer; color: var(--el-text-color-regular); }
.pe-icon:disabled { opacity: .35; cursor: not-allowed; }
.pe-del:hover { color: var(--el-color-danger); }
.pe-row2 { display: grid; grid-template-columns: 140px 1fr 120px; gap: 8px; }
.pe-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.pe-field :deep(.el-input-number), .pe-field :deep(.el-select) { width: 100%; }
.pe-flabel { font-size: 12px; color: var(--el-text-color-secondary); }
.pe-row3 { display: flex; flex-direction: column; gap: 4px; }
.pe-red { color: var(--el-color-danger); font-size: 12px; }
.pe-err { color: var(--el-color-danger); font-size: 12px; margin: 0; }
.pe-kr-empty { font-size: 12px; color: var(--el-text-color-secondary); padding: 4px 0; }
.pe-link { color: var(--el-color-primary); margin-left: 4px; }
.pe-add { align-self: flex-start; }
.pe-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pe-needs-kr { margin: 0; font-size: 12px; color: var(--el-color-warning-dark-2); font-weight: 500; }
.pe-foot { display: flex; flex-direction: column; gap: 8px; }
.pe-over { color: var(--el-color-danger); margin: 0; font-size: 13px; text-align: left; }
.pe-btns { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
.pe-btns :deep(.el-button + .el-button) { margin-left: 0; }
@media (max-width: 640px) {
  .pe-row2 { grid-template-columns: 1fr 1fr; }
  .pe-kr { grid-column: 1 / -1; order: -1; }
  .pe-handle { display: none; }
  .pe-icon { width: 44px; height: 44px; }
  .pe-avail-num { width: 140px; }
  .pe-reason-type { width: 100%; }
  .pe-reason-text { min-width: 0; width: 100%; }
  .pe-add { width: 100%; min-height: 44px; }
  .pe-tools > span, .pe-tools :deep(.el-button) { width: 100%; min-height: 44px; }
  .pe-btns :deep(.el-button) { flex: 1; min-height: 44px; }
}
</style>
