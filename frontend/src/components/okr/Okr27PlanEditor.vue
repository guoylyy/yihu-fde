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
        <!-- 0.8.16 OKR-24 周规划「套用模板」(固定事务: 例会 2h、周报 1h …), 追加不覆盖 -->
        <el-button data-test="okr27-plan-tpl" @click="tplOpen = true">{{ $t('okr27.tpl.apply_btn') }}</el-button>
      </div>

      <!-- 条目 -->
      <p v-if="!form.items.length" class="pe-empty" data-test="okr27-editor-empty">{{ $t('okr27.week.editor_empty') }}</p>
      <!-- 0.8.16 OKR-25 手机: 条目变卡片, 点卡片底部弹窗改小时数与 KR(其余字段也在弹窗里) -->
      <template v-if="mobile && form.items.length">
        <p class="pe-hint pe-mtip">{{ $t('okr27.mobile.tap_edit') }}</p>
        <ol class="pe-mcards" data-test="okr27-mcards">
          <li v-for="(it, i) in form.items" :key="it.key" class="pe-mcard" :class="{ 'has-err': !!itemError(errs, i), 'is-warn': mobileCard(it, groups, $t).warn }" :data-test="`okr27-mcard-${i}`">
            <button type="button" class="pe-mcard-btn" :data-test="`okr27-mcard-open-${i}`" @click="openSheet(i)">
              <span class="pe-mcard-top">
                <b class="pe-label-text">{{ it.label }}</b>
                <span class="pe-mcard-h" :data-test="`okr27-mcard-hours-${i}`">{{ mobileCard(it, groups, $t).hours }}</span>
              </span>
              <small class="pe-sub">{{ $t(`okr27.week.kind.${it.kind}`) }}<template v-if="it.sub"> · {{ it.sub }}</template> · {{ $t(`okr27.week.item_status.${it.status}`) }}</small>
              <span class="pe-mcard-kr" :class="{ 'is-missing': mobileCard(it, groups, $t).warn && !it.krChoice }" :data-test="`okr27-mcard-kr-${i}`">{{ mobileCard(it, groups, $t).kr }}</span>
              <small v-if="it.expectedOutput" class="pe-sub">{{ it.expectedOutput }}</small>
            </button>
            <p v-if="it.needsKr && !it.krChoice" class="pe-needs-kr">{{ $t('okr27.carry.needs_kr_row') }}</p>
            <p v-if="itemError(errs, i)" class="pe-err" role="alert" :data-test="`okr27-item-err-${i}`">{{ itemError(errs, i) }}</p>
          </li>
        </ol>
      </template>
      <ol v-if="!mobile" class="pe-items">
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
        <p v-if="mobile && !sum.over" class="pe-foot-cap" data-test="okr27-foot-cap">{{ $t('okr27.mobile.submit_bar_hint', { p0: fmtH(sum.plannedHours), p1: fmtH(sum.availableHours) }) }}</p>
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
    <Okr27TemplateDialog v-model="tplOpen" kind="WEEK_PLAN" :mobile="mobile" :save-content="weekTemplateContent(form)" @apply="onTemplate" />

    <!-- 0.8.16 OKR-25 手机底部弹窗: 小时数(步长 0.5 + 快捷)/ 挂 KR(单选列表)/ 未归属说明 / 状态 / 预期产出 / 上移下移删除 -->
    <el-drawer
      v-if="mobile" v-model="sheetOpen" direction="btt" size="86%" :title="sheetItem ? sheetItem.label : $t('okr27.mobile.sheet_title')" append-to-body
      class="okr27-sheet" data-test="okr27-sheet" :close-on-click-modal="true"
    >
      <div v-if="sheetItem" class="ps">
        <div class="ps-row">
          <span class="pe-flabel">{{ $t('okr27.week.col_hours') }}</span>
          <div class="ps-hours">
            <el-input-number
              v-model="sheetItem.plannedHours" :min="0.5" :max="40" :step="0.5" step-strictly :precision="1" :placeholder="$t('okr27.week.hours_ph')"
              data-test="okr27-sheet-hours" @change="clearErr(`items.${sheetIndex}.plannedHours`)"
            />
            <span class="ps-quick">
              <button v-for="h in QUICK_HOURS" :key="h" type="button" class="ps-chip" :class="{ 'is-on': Number(sheetItem.plannedHours) === h }" :data-test="`okr27-sheet-quick-${h}`" @click="setHours(h)">{{ h }}h</button>
            </span>
          </div>
        </div>
        <div class="ps-row">
          <span class="pe-flabel">{{ $t('okr27.mobile.kr_title') }}</span>
          <div class="ps-krs" role="radiogroup" data-test="okr27-sheet-krs">
            <template v-for="g in sheetKrOptions(groups, $t)" :key="g.label">
              <small class="ps-kr-group">{{ g.label }}</small>
              <button
                v-for="o in g.options" :key="o.value" type="button" role="radio" :aria-checked="sheetItem.krChoice === o.value" class="ps-kr"
                :class="{ 'is-on': sheetItem.krChoice === o.value }" :data-test="`okr27-sheet-kr-${o.value}`" @click="setKr(o.value)"
              >{{ o.label }}</button>
            </template>
            <div v-if="emptyHint" class="pe-kr-empty">
              {{ $t('okr27.week.kr_empty_month') }}
              <router-link :to="emptyHint.link" class="pe-link">{{ $t('okr27.go_split') }}</router-link>
            </div>
          </div>
        </div>
        <div v-if="sheetItem.krChoice === UNASSIGNED" class="ps-row">
          <el-input
            v-model="sheetItem.unassignedReason" maxlength="100" show-word-limit :placeholder="$t('okr27.week.unassigned_ph')" data-test="okr27-sheet-reason"
            @input="clearErr(`items.${sheetIndex}.unassignedReason`)"
          />
          <small class="pe-red">{{ $t('okr27.week.unassigned_hint') }}</small>
        </div>
        <div class="ps-row">
          <span class="pe-flabel">{{ $t('okr27.week.col_status') }}</span>
          <el-radio-group :model-value="sheetItem.status" size="small" class="ps-status" data-test="okr27-sheet-status" @update:model-value="v => setStatus(sheetItem, v)">
            <el-radio-button v-for="st in ITEM_STATUSES" :key="st" :value="st">{{ $t(`okr27.week.item_status.${st}`) }}</el-radio-button>
          </el-radio-group>
        </div>
        <el-input v-model="sheetItem.expectedOutput" maxlength="200" :placeholder="$t('okr27.week.output_ph')" data-test="okr27-sheet-output" />
        <div class="ps-acts">
          <button type="button" class="pe-icon" :disabled="sheetIndex === 0" :aria-label="$t('okr27.week.move_up')" @click="sheetMove(-1)">↑</button>
          <button type="button" class="pe-icon" :disabled="sheetIndex === form.items.length - 1" :aria-label="$t('okr27.week.move_down')" @click="sheetMove(1)">↓</button>
          <button type="button" class="pe-icon pe-del" :aria-label="$t('okr27.week.remove')" data-test="okr27-sheet-remove" @click="sheetRemove">✕</button>
          <el-button type="primary" class="ps-done" data-test="okr27-sheet-done" @click="sheetOpen = false">{{ $t('okr27.mobile.done') }}</el-button>
        </div>
      </div>
    </el-drawer>
  </el-drawer>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import Okr27PickDialog from './Okr27PickDialog.vue'
import Okr27CopyLastDialog from './Okr27CopyLastDialog.vue'
import Okr27SuggestPanel from './Okr27SuggestPanel.vue'
import Okr27ChangeReasonDialog from './Okr27ChangeReasonDialog.vue'
import Okr27TemplateDialog from './Okr27TemplateDialog.vue'
import { planDiff } from '@/views/okr/okr27Review.js'
import { applyWeekTemplate, weekTemplateContent, appliedMessage, mobileCard, sheetKrOptions, QUICK_HOURS } from '@/views/okr/okr27P2.js'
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

// 0.8.17 页面改成第一次打开时才挂载本组件: 挂上时已经是打开状态, el-drawer 不会再发 open 事件, 这里补一次 reset
onMounted(() => { if (props.modelValue) reset() })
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

// 0.8.16 OKR-24 套用周规划模板: 追加事务类条目(同分类 + 同预期产出的跳过)
const tplOpen = ref(false)
function onTemplate(tpl) {
  const r = applyWeekTemplate(form.value, tpl, $t)
  if (r.added || r.skipped) ElMessage.success(appliedMessage('WEEK_PLAN', r, $t))
}

// 0.8.16 OKR-25 手机底部弹窗(编辑一条)
const sheetOpen = ref(false)
const sheetIndex = ref(-1)
const sheetItem = computed(() => form.value.items[sheetIndex.value] || null)
function openSheet(i) { sheetIndex.value = i; sheetOpen.value = true }
function setHours(h) { if (sheetItem.value) { sheetItem.value.plannedHours = h; clearErr(`items.${sheetIndex.value}.plannedHours`) } }
function setKr(v) {
  const it = sheetItem.value
  if (!it) return
  it.krChoice = v
  if (v === UNASSIGNED && !it.unassignedReason && it.kind === 'CHORE') it.unassignedReason = it.label
  clearErr(`items.${sheetIndex.value}.krId`)
  clearErr(`items.${sheetIndex.value}.unassignedReason`)
}
function sheetMove(d) {
  const to = sheetIndex.value + d
  if (to < 0 || to >= form.value.items.length) return
  move(sheetIndex.value, to)
  sheetIndex.value = to
}
function sheetRemove() {
  const i = sheetIndex.value
  sheetOpen.value = false
  if (i >= 0) remove(i)
  sheetIndex.value = -1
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

defineExpose({ form, errs, save, reset, copyOpen, onCarry, changeOpen, changeDiff, onChangeConfirm, tplOpen, onTemplate, sheetOpen, sheetIndex, openSheet, setHours, setKr })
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
/* 0.8.16 OKR-25 手机卡片 + 底部弹窗 */
.pe-mtip { margin: 0; }
.pe-mcards { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.pe-mcard { border: 1px solid var(--el-border-color-lighter); border-radius: 10px; background: var(--el-bg-color); overflow: hidden; }
.pe-mcard.is-warn { border-color: var(--el-color-warning-light-5); }
.pe-mcard.has-err { border-color: var(--el-color-danger-light-5); }
.pe-mcard-btn { width: 100%; display: flex; flex-direction: column; align-items: stretch; gap: 4px; padding: 10px 12px; border: none; background: transparent; text-align: left; cursor: pointer; font-family: inherit; min-height: 64px; color: var(--el-text-color-primary); }
.pe-mcard-top { display: flex; justify-content: space-between; gap: 8px; align-items: flex-start; }
.pe-mcard-top .pe-label-text { min-width: 0; }
.pe-mcard-h { flex: none; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--el-color-primary); }
.pe-mcard-kr { font-size: 13px; color: var(--el-text-color-regular); word-break: break-word; }
.pe-mcard-kr.is-missing { color: var(--el-color-warning-dark-2); }
.pe-mcard > .pe-needs-kr, .pe-mcard > .pe-err { padding: 0 12px 8px; }
.pe-foot-cap { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
.ps { display: flex; flex-direction: column; gap: 14px; padding-bottom: 8px; }
.ps-row { display: flex; flex-direction: column; gap: 6px; }
.ps-hours { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.ps-quick { display: inline-flex; gap: 6px; flex-wrap: wrap; }
.ps-chip { min-width: 44px; min-height: 36px; border: 1px solid var(--el-border-color); border-radius: 18px; background: var(--el-bg-color); cursor: pointer; font-family: inherit; font-size: 13px; }
.ps-chip.is-on { border-color: var(--el-color-primary); color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
.ps-krs { display: flex; flex-direction: column; gap: 6px; }
.ps-kr-group { color: var(--el-text-color-secondary); font-size: 12px; margin-top: 4px; }
.ps-kr { text-align: left; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-bg-color); padding: 10px 12px; min-height: 44px; cursor: pointer; font-family: inherit; font-size: 13px; color: var(--el-text-color-primary); word-break: break-word; }
.ps-kr.is-on { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); color: var(--el-color-primary-dark-2); font-weight: 500; }
.ps-status { display: flex; flex-wrap: wrap; }
.ps-acts { display: flex; gap: 8px; align-items: center; }
.ps-done { margin-left: auto; min-height: 44px; min-width: 96px; }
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
  .pe-tools > .el-button { width: 100%; min-height: 44px; margin-left: 0; }
}
</style>
