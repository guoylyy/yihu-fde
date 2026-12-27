<template>
  <!-- 0.8.9 OKR 2.0「OKR 目标」: 年度 / 季度 / 月度 / 团队确认 四个页签(地址 ?level=&period=&userId=)。
       现有周 OKR(/admin/okr)不动, 两页互相有入口。
       老板 12-26 拍板: 年度目标仍需主管确认(SUBMITTED → CONFIRMED); 已确认后再改回到 SUBMITTED;
       锁定后只能「申请变更」(复用 /plan/changes); Q6 主管可代填(走现有代管口径, 记操作人)。
       季 / 月: 从上级 KR 拆, 前置不满足按钮置灰 + 原文提示, 后端同样 422 拦。权限都以后端为准, 这里只决定画不画
       0.8.15 OKR-21: 年度 O 卡片里「对齐到」下拉(公司 / 部门 O), 不选提示「不对齐的 O 不出现在对齐视图里」 -->
  <div class="okr27" v-loading="loading" data-test="okr27-page">
    <header class="okr27-head">
      <div class="okr27-head-text">
        <h2 class="okr27-title">{{ $t('okr27.title') }}</h2>
        <p class="okr27-sub">{{ $t('okr27.subtitle') }}</p>
      </div>
      <router-link to="/admin/okr/week" class="okr27-weekly" data-test="okr27-weekly-link">{{ $t('okr27.week.menu') }} →</router-link>
    </header>

    <el-radio-group :model-value="tab" class="okr27-tabs" data-test="okr27-tabs" @update:model-value="setTab">
      <el-radio-button v-for="lv in LEVELS" :key="lv" :value="lv" :data-test="`okr27-tab-${lv}`">{{ $t(`okr27.level.${lv}`) }}</el-radio-button>
      <el-radio-button v-if="showTeam" value="TEAM" data-test="okr27-tab-TEAM">
        {{ $t('okr27.tab_team') }}<span v-if="teamPending" class="okr27-badge">{{ teamPending }}</span>
      </el-radio-button>
    </el-radio-group>

    <div class="okr27-nav">
      <button type="button" class="okr27-arrow" :aria-label="'prev'" data-test="okr27-prev" @click="shift(-1)">‹</button>
      <strong class="okr27-period" data-test="okr27-period">{{ periodKey }}</strong>
      <button type="button" class="okr27-arrow" :aria-label="'next'" data-test="okr27-next" @click="shift(1)">›</button>
      <span v-if="view?.period" class="okr27-range">{{ view.period.startDate }} ~ {{ view.period.endDate }}</span>
    </div>

    <p v-if="loadError" class="okr27-bar is-danger" role="alert" data-test="okr27-load-error">{{ loadError }}</p>

    <!-- ===================== 团队确认 ===================== -->
    <section v-if="tab === 'TEAM'" class="okr27-team" data-test="okr27-team">
      <div class="okr27-team-head">
        <span>{{ $t('okr27.team_pending', { p0: teamPending }) }}</span>
        <el-button v-if="changes.length" size="small" data-test="okr27-changes-btn" @click="changesOpen = true">{{ $t('okr27.changes_title') }} · {{ changes.length }}</el-button>
      </div>
      <p v-if="!team.length" class="okr27-empty" data-test="okr27-team-empty">{{ $t('okr27.team_empty') }}</p>
      <ul v-else class="okr27-team-list">
        <li v-for="r in team" :key="r.user.id" class="okr27-team-row" :data-test="`okr27-team-${r.user.id}`">
          <div class="okr27-team-who">
            <b>{{ r.user.name }}</b>
            <el-tag size="small" :type="STATE_TONE[r.status]">{{ $t(`okr27.state.${r.status}`) }}</el-tag>
          </div>
          <span class="okr27-team-meta">{{ r.objectiveCount }} O / {{ r.krCount }} KR<template v-if="r.submittedAt"> · {{ shortTime(r.submittedAt) }}</template></span>
          <div class="okr27-team-acts">
            <el-button size="small" text type="primary" :data-test="`okr27-team-view-${r.user.id}`" @click="viewPerson(r.user.id)">{{ $t('okr27.view') }}</el-button>
            <el-button v-if="r.can.confirm" size="small" type="primary" :loading="busy === `confirm:${r.user.id}`" :data-test="`okr27-team-confirm-${r.user.id}`" @click="confirmYear(r.user)">{{ $t('okr27.confirm') }}</el-button>
            <el-button v-if="r.can.lock" size="small" :loading="busy === `lock:${r.user.id}`" :data-test="`okr27-team-lock-${r.user.id}`" @click="lockYear(r.user)">{{ $t('okr27.lock') }}</el-button>
          </div>
        </li>
      </ul>
    </section>

    <!-- ===================== 年 / 季 / 月 ===================== -->
    <section v-else-if="view" class="okr27-goals" :data-test="`okr27-level-${tab}`">
      <div v-if="!isMine" class="okr27-bar" data-test="okr27-viewing">
        {{ $t('okr27.viewing', { p0: view.owner?.name }) }}
        <button type="button" class="okr27-link" data-test="okr27-back-mine" @click="viewPerson('')">{{ $t('okr27.back_mine') }}</button>
      </div>

      <div class="okr27-status">
        <el-tag v-if="view.state" :type="STATE_TONE[view.state.status]" data-test="okr27-state">{{ $t(`okr27.state.${view.state.status}`) }}</el-tag>
        <span class="okr27-completion">{{ Math.round((view.completion || 0) * 100) }}%</span>
        <div class="okr27-acts">
          <el-tooltip v-if="tab !== 'YEAR'" :disabled="!split.disabled || !splitReason" :content="splitReason" placement="top">
            <span><el-button type="primary" :disabled="split.disabled" data-test="okr27-split-btn" @click="splitOpen = true">{{ $t(`okr27.split.${tab}`) }}</el-button></span>
          </el-tooltip>
          <el-button v-if="view.can.edit" :type="tab === 'YEAR' && !view.objectives.length ? 'primary' : 'default'" data-test="okr27-edit" @click="openDrawer()">
            {{ tab === 'YEAR' && !view.objectives.length ? (isMine ? $t('okr27.new_year_o') : $t('okr27.team.proxy_year')) : $t('okr27.edit') }}
          </el-button>
          <el-button v-if="view.can.submit && view.objectives.length && view.state?.status === 'DRAFT'" type="primary" :loading="busy === 'submit'" data-test="okr27-submit-page" @click="submitCurrent">{{ $t('okr27.submit') }}</el-button>
          <el-button v-if="view.can.confirm" type="primary" :loading="busy === `confirm:${view.owner.id}`" data-test="okr27-confirm" @click="confirmYear(view.owner)">{{ $t('okr27.confirm') }}</el-button>
          <el-button v-if="view.can.lock" :loading="busy === `lock:${view.owner.id}`" data-test="okr27-lock" @click="lockYear(view.owner)">{{ $t('okr27.lock') }}</el-button>
          <el-button v-if="view.can.requestChange" type="warning" plain data-test="okr27-request-change" @click="openDrawer(null, 'change')">{{ $t('okr27.request_change') }}</el-button>
        </div>
      </div>

      <p v-if="tab !== 'YEAR' && view.requirement && !view.requirement.ok" class="okr27-bar is-warn" data-test="okr27-requirement">{{ view.requirement.hint }}</p>
      <p v-else-if="view.window && !view.window.open" class="okr27-bar" data-test="okr27-not-open">{{ $t('okr27.not_open', { p0: view.period.key, p1: view.window.openDate }) }}</p>
      <p v-if="view.state?.status === 'SUBMITTED' && isMine" class="okr27-bar is-warn" data-test="okr27-pending-bar">{{ $t('okr27.pending_confirm_bar') }}</p>
      <p v-if="view.state?.status === 'LOCKED'" class="okr27-bar" data-test="okr27-locked-bar">{{ $t('okr27.locked_bar') }}</p>
      <!-- 0.8.13 年度自动锁定: 提交 / 确认后显示什么时候会被锁 -->
      <p v-if="tab === 'YEAR' && view.autoLock?.dueAt" class="okr27-bar" data-test="okr27-autolock-bar">
        {{ $t('okr27.autolock_bar', { p0: shortTime(view.autoLock.dueAt), p1: view.autoLock.lockDate }) }}
      </p>
      <!-- 0.8.13 Q6 主管代填 -->
      <p v-if="tab === 'YEAR' && !isMine && view.can.proxy && view.can.edit" class="okr27-bar is-warn" data-test="okr27-proxy-bar">{{ $t('okr27.proxy_bar', { p0: view.owner?.name }) }}</p>
      <p v-if="view.pendingChange" class="okr27-bar is-warn" data-test="okr27-change-pending">{{ $t('okr27.change_pending') }}</p>
      <p v-if="view.hints?.nextMonthMissing" class="okr27-bar is-warn" data-test="okr27-next-month">
        {{ $t('okr27.next_month_missing') }}
        <button type="button" class="okr27-link" data-test="okr27-go-next-month" @click="goNextMonth">{{ $t('okr27.go_split') }}</button>
      </p>

      <p v-if="!view.objectives.length" class="okr27-empty" data-test="okr27-empty">{{ tab === 'YEAR' ? $t('okr27.empty_year') : $t('okr27.empty_sub') }}</p>
      <article v-for="(o, i) in view.objectives" :key="o.id" class="okr27-o" :data-test="`okr27-obj-${i}`">
        <div class="okr27-o-head">
          <b class="okr27-o-title">O{{ i + 1 }} · {{ o.title }}</b>
          <span class="okr27-o-w">{{ o.weight }}%</span>
        </div>
        <Okr27AlignSelect v-if="tab === 'YEAR'" :objective="o" :year="view.period.year" :editable="!!view.can.align" @changed="r => (o.alignment = r.parent)" />
        <ul class="okr27-krs">
          <li v-for="(k, j) in o.keyResults" :key="k.id" class="okr27-kr" :data-test="`okr27-kr-row-${i}-${j}`">
            <div class="okr27-kr-main">
              <span class="okr27-kr-title">KR{{ j + 1 }} {{ k.title }}</span>
              <el-tag v-if="isAutoMetric(k.metricType)" size="small" type="primary" effect="plain" :data-test="`okr27-kr-auto-tag-${i}-${j}`">{{ $t('okr27.auto_tag') }}</el-tag>
              <small v-if="k.parentKrId" class="okr27-kr-parent">↳ {{ parentKrTitle(view.parentOptions, k.parentKrId) }}</small>
            </div>
            <div class="okr27-kr-side">
              <span class="okr27-kr-val">{{ krValueText(k) ?? $t(`okr27.metric.${k.metricType}`) }}</span>
              <small class="okr27-kr-w">{{ $t('okr27.weight') }} {{ k.weight }}</small>
              <small v-if="isAutoMetric(k.metricType)" class="okr27-kr-sys">{{ $t('okr27.auto_hint') }}</small>
            </div>
          </li>
        </ul>
      </article>
    </section>

    <Okr27GoalDrawer
      v-model="drawerOpen" :level="tab === 'TEAM' ? 'YEAR' : tab" :view="view" :initial="drawerInitial" :mode="drawerMode" :busy="busy" :errors="errors"
      @save="p => save(p, false)" @submit="p => save(p, true)" @change="requestChange"
    />
    <Okr27SplitDialog v-model="splitOpen" :level="tab" :view="view" @next="onSplitNext" />
    <OkrChangeReviewDialog v-model="changesOpen" :changes="changes" :mobile="isMobile" @decided="onDecided" />
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { useIsMobile } from '@/composables/useResponsive.js'
import Okr27GoalDrawer from '@/components/okr/Okr27GoalDrawer.vue'
import Okr27SplitDialog from '@/components/okr/Okr27SplitDialog.vue'
import Okr27AlignSelect from '@/components/okr/Okr27AlignSelect.vue'
import OkrChangeReviewDialog from '@/components/okr/OkrChangeReviewDialog.vue'
import { currentUser } from './okrPeople.js'
import { shortTime } from './okrConfirm.js'
import {
  LEVELS, STATE_TONE, isAutoMetric, defaultPeriod, validPeriod, shiftPeriod, errorsOf,
  splitUi, parentKrTitle, krValueText, pendingConfirmCount
} from './okr27.js'

const route = useRoute()
const router = useRouter()
const isMobile = useIsMobile()
const me = currentUser()

const tab = computed(() => {
  const q = String(route.query.level || '').toUpperCase()
  return [...LEVELS, 'TEAM'].includes(q) ? q : 'YEAR'
})
const levelOfTab = computed(() => (tab.value === 'TEAM' ? 'YEAR' : tab.value))
const periodKey = computed(() => {
  const q = String(route.query.period || '')
  return validPeriod(levelOfTab.value, q) ? q : defaultPeriod(levelOfTab.value)
})
const userId = computed(() => String(route.query.userId || ''))
const isMine = computed(() => !userId.value || userId.value === String(me.id || ''))

const loading = ref(false)
const loadError = ref('')
const view = ref(null)
const team = ref([])
const changes = ref([])
const busy = ref('')
const errors = ref({})
const drawerOpen = ref(false)
const drawerMode = ref('edit')
const drawerInitial = ref(null)
const splitOpen = ref(false)
const changesOpen = ref(false)

const showTeam = computed(() => me.role && me.role !== 'FDE_ENGINEER' ? true : team.value.length > 0)
const teamPending = computed(() => pendingConfirmCount(team.value))
const split = computed(() => splitUi(view.value))
const splitReason = computed(() => {
  const r = split.value.reason
  if (!r) return ''
  return r.text || $t(r.key, r.params || {})
})

function go(patch) {
  const q = { ...route.query, ...patch }
  for (const k of Object.keys(q)) if (q[k] === '' || q[k] == null) delete q[k]
  router.replace({ query: q })
}
function setTab(t) { go({ level: t === 'YEAR' ? '' : t, period: '' }) }
function shift(d) { go({ period: shiftPeriod(levelOfTab.value, periodKey.value, d) }) }
function viewPerson(id) { go({ userId: id && String(id) !== String(me.id) ? String(id) : '', level: tab.value === 'TEAM' ? '' : route.query.level }) }
function goNextMonth() { go({ period: shiftPeriod('MONTH', periodKey.value, 1) }) }

async function loadTeam() {
  try {
    const [t, c] = await Promise.all([fde.okr27.team(periodKey.value), fde.okr27.changes(periodKey.value).catch(() => null)])
    team.value = t?.rows || []
    changes.value = Array.isArray(c) ? c : (c?.items || [])
  } catch (e) {
    team.value = []
    if (tab.value === 'TEAM') loadError.value = e.message
  }
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    if (tab.value === 'TEAM') { view.value = null; await loadTeam(); return }
    view.value = await fde.okr27.goals({ level: tab.value, period: periodKey.value, userId: userId.value || undefined })
  } catch (e) {
    view.value = null
    loadError.value = e.message
  } finally { loading.value = false }
}

function openDrawer(initial = null, mode = 'edit') {
  errors.value = {}
  drawerInitial.value = initial
  drawerMode.value = mode
  drawerOpen.value = true
}

function onSplitNext(form) {
  splitOpen.value = false
  openDrawer(form)
}

function target() { return isMine.value ? undefined : userId.value }

function fail(e) {
  errors.value = errorsOf(e)
  // 有字段级错误时红字已经标在抽屉里, 不再弹一条盖住抽屉标题的提示
  if (!Object.keys(errors.value).length) ElMessage.error({ message: e.message, duration: 6000 })
}

async function save({ objectives, reason }, submit) {
  busy.value = submit ? 'submit' : 'save'
  errors.value = {}
  try {
    const r = submit
      ? await fde.okr27.submit({ period: periodKey.value, objectives }, target())
      : await fde.okr27.save({ level: tab.value, period: periodKey.value, objectives, reason }, target())
    ElMessage.success(submit ? $t('okr27.submitted_ok') : (r?.saved?.reverted ? $t('okr27.reverted') : $t('okr27.saved_ok')))
    drawerOpen.value = false
    await load()
  } catch (e) { fail(e) } finally { busy.value = '' }
}

async function submitCurrent() {
  busy.value = 'submit'
  try {
    // 不带 objectives: 后端按当前已存的目标校验并提交
    await fde.okr27.submit({ period: periodKey.value }, target())
    ElMessage.success($t('okr27.submitted_ok'))
    await load()
  } catch (e) {
    // 校验没过: 打开抽屉把红字标到字段上
    fail(e)
    if (Object.keys(errors.value).length) { const keep = errors.value; openDrawer(); errors.value = keep }
  } finally { busy.value = '' }
}

async function requestChange({ objectives, reason }) {
  busy.value = 'change'
  errors.value = {}
  try {
    await fde.okr27.requestChange({ period: periodKey.value, reason, objectives }, target())
    ElMessage.success($t('okr27.change_sent'))
    drawerOpen.value = false
    await load()
  } catch (e) { fail(e) } finally { busy.value = '' }
}

async function confirmYear(user) {
  busy.value = `confirm:${user.id}`
  try {
    await fde.okr27.confirm(periodKey.value, user.id)
    ElMessage.success($t('okr27.confirmed_ok'))
    await (tab.value === 'TEAM' ? loadTeam() : load())
  } catch (e) { ElMessage.error(e.message) } finally { busy.value = '' }
}

async function lockYear(user) {
  try {
    await ElMessageBox.confirm($t('okr27.lock_confirm', { p0: user.name }), $t('okr27.lock'), { type: 'warning', confirmButtonText: $t('okr27.lock'), cancelButtonText: $t('okr27.cancel') })
  } catch { return }
  busy.value = `lock:${user.id}`
  try {
    await fde.okr27.lock(periodKey.value, user.id)
    ElMessage.success($t('okr27.locked_ok'))
    await (tab.value === 'TEAM' ? loadTeam() : load())
  } catch (e) { ElMessage.error(e.message) } finally { busy.value = '' }
}

function onDecided({ id }) {
  changes.value = changes.value.filter(c => String(c.id) !== String(id))
  loadTeam()
}

watch(() => [tab.value, periodKey.value, userId.value], load)
onMounted(async () => {
  await load()
  if (tab.value !== 'TEAM') loadTeam()
})

defineExpose({ view, errors, load })
</script>

<style scoped>
.okr27 { max-width: 960px; margin: 0 auto; padding: 16px; box-sizing: border-box; }
.okr27-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
.okr27-head-text { min-width: 0; }
.okr27-title { margin: 0; font-size: 20px; }
.okr27-sub { margin: 4px 0 0; font-size: 13px; color: var(--el-text-color-secondary); }
.okr27-weekly { flex: none; font-size: 13px; color: var(--el-color-primary); text-decoration: none; padding: 6px 0; }
.okr27-tabs { margin-bottom: 12px; flex-wrap: wrap; }
.okr27-badge { margin-left: 4px; background: var(--el-color-danger); color: #fff; border-radius: 9px; padding: 0 6px; font-size: 11px; }
.okr27-nav { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
.okr27-arrow { width: 36px; height: 36px; border: 1px solid var(--el-border-color); border-radius: 8px; background: var(--el-bg-color); cursor: pointer; font-size: 18px; }
.okr27-period { font-size: 16px; min-width: 72px; text-align: center; }
.okr27-range { font-size: 12px; color: var(--el-text-color-secondary); }
.okr27-bar { margin: 0 0 10px; padding: 8px 12px; border-radius: 8px; background: var(--el-fill-color-light); font-size: 13px; line-height: 1.5; }
.okr27-bar.is-warn { background: var(--el-color-warning-light-9); color: var(--el-color-warning-dark-2); }
.okr27-bar.is-danger { background: var(--el-color-danger-light-9); color: var(--el-color-danger); }
.okr27-link { border: none; background: transparent; color: var(--el-color-primary); cursor: pointer; padding: 0 4px; font-size: 13px; }
.okr27-status { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; flex-wrap: wrap; }
.okr27-completion { font-size: 13px; color: var(--el-text-color-secondary); }
.okr27-acts { margin-left: auto; display: flex; gap: 8px; flex-wrap: wrap; }
.okr27-acts :deep(.el-button + .el-button) { margin-left: 0; }
.okr27-empty { color: var(--el-text-color-secondary); font-size: 13px; padding: 24px 0; text-align: center; }
.okr27-o { border: 1px solid var(--el-border-color-lighter); border-radius: 10px; padding: 12px; margin-bottom: 12px; background: var(--el-bg-color); }
.okr27-o-head { display: flex; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
.okr27-o-title { min-width: 0; word-break: break-word; }
.okr27-o-w { flex: none; font-size: 12px; color: var(--el-text-color-secondary); }
.okr27-krs { list-style: none; margin: 0; padding: 0; }
.okr27-kr { display: flex; justify-content: space-between; gap: 12px; padding: 8px 0; border-top: 1px dashed var(--el-border-color-lighter); }
.okr27-kr-main { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
.okr27-kr-title { font-size: 14px; word-break: break-word; }
.okr27-kr-parent { width: 100%; color: var(--el-text-color-secondary); font-size: 12px; word-break: break-word; }
.okr27-kr-side { display: flex; flex-direction: column; align-items: flex-end; flex: none; text-align: right; }
.okr27-kr-val { font-size: 14px; font-variant-numeric: tabular-nums; }
.okr27-kr-w, .okr27-kr-sys { font-size: 11px; color: var(--el-text-color-secondary); }
.okr27-kr-sys { color: var(--el-color-primary); }
.okr27-team-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px; font-size: 13px; }
.okr27-team-list { list-style: none; margin: 0; padding: 0; }
.okr27-team-row { display: flex; align-items: center; gap: 12px; padding: 10px 0; border-bottom: 1px solid var(--el-border-color-lighter); flex-wrap: wrap; }
.okr27-team-who { display: flex; align-items: center; gap: 8px; min-width: 140px; }
.okr27-team-meta { font-size: 12px; color: var(--el-text-color-secondary); }
.okr27-team-acts { margin-left: auto; display: flex; gap: 4px; }
@media (max-width: 640px) {
  .okr27 { padding: 12px; }
  .okr27-acts { margin-left: 0; width: 100%; }
  .okr27-acts :deep(.el-button), .okr27-acts > span { min-height: 44px; flex: 1; }
  .okr27-acts > span :deep(.el-button) { width: 100%; }
  .okr27-arrow { width: 44px; height: 44px; }
  .okr27-kr { flex-direction: column; gap: 4px; }
  .okr27-kr-side { align-items: flex-start; text-align: left; }
  .okr27-team-acts { margin-left: 0; width: 100%; }
  .okr27-team-acts :deep(.el-button) { min-height: 44px; flex: 1; }
}
</style>
