<template>
  <!-- 0.8.10「我的本周」(OKR-13, OKR 模块默认页; 旧 /okr 跳到这里): 周时间规划 + 顶部 4 个数(计划 h / 已用 h / 完成 / 验收)。
       周选择器左右切换; 本周与未来周「编辑规划」, 过去周只读。手机(<768)表格变卡片, 信息不丢。
       完成 / 验收的完整口径、计划 vs 实际横条、复制上周是 P0-b(0.8.11); 验收先显示「—」 -->
  <div class="mw" v-loading="loading" data-test="okr27-week-page">
    <header class="mw-head">
      <div class="mw-head-text">
        <h2 class="mw-title">{{ $t('okr27.week.title') }}</h2>
        <p class="mw-subtitle">{{ $t('okr27.week.subtitle') }}</p>
      </div>
      <nav class="mw-links">
        <router-link to="/admin/okr/goals" data-test="okr27-week-goals-link">{{ $t('okr27.menu') }} →</router-link>
        <router-link to="/admin/okr/weekly" data-test="okr27-week-legacy-link">{{ $t('okr27.week.legacy_link') }} →</router-link>
      </nav>
    </header>

    <p v-if="flash" class="mw-bar is-info" role="status" data-test="okr27-week-flash">{{ flash }}</p>

    <div class="mw-nav">
      <button type="button" class="mw-arrow" :aria-label="$t('okr.prev_week')" :disabled="prevDisabled" data-test="okr27-week-prev" @click="shift(-1)">‹</button>
      <div class="mw-week">
        <strong data-test="okr27-week-key">{{ weekKeyNow }}</strong>
        <span v-if="view?.period" class="mw-range">{{ view.period.startDate }} ~ {{ view.period.endDate }}<template v-if="view.belongs"> · {{ $t('okr27.week.belongs', { p0: view.belongs.month, p1: view.belongs.quarter }) }}</template></span>
      </div>
      <button type="button" class="mw-arrow" :aria-label="$t('okr.next_week')" data-test="okr27-week-next" @click="shift(1)">›</button>
      <span class="mw-tags">
        <el-tag v-if="view" :type="PLAN_STATUS_TONE[view.status]" size="small" data-test="okr27-week-status">{{ $t(`okr27.week.status.${view.status}`) }}</el-tag>
        <el-tag v-if="view?.plan?.lateSubmit" type="info" size="small" effect="plain" class="mw-late" data-test="okr27-week-late">{{ $t('okr27.week.late') }}</el-tag>
      </span>
    </div>

    <p v-if="loadError" class="mw-bar is-danger" role="alert" data-test="okr27-week-error">
      {{ loadError }}
      <router-link v-if="notAvailable" to="/admin/okr/weekly" class="mw-link">{{ $t('okr27.week.legacy_link') }}</router-link>
    </p>

    <template v-if="view">
      <div v-if="!isMine" class="mw-bar" data-test="okr27-week-viewing">
        {{ $t('okr27.week.viewing', { p0: view.owner?.name }) }}
        <button type="button" class="mw-link" @click="go({ userId: '' })">{{ $t('okr27.back_mine') }}</button>
      </div>

      <!-- 顶部 4 个数 -->
      <ul class="mw-stats" data-test="okr27-week-stats">
        <li v-for="s in stats" :key="s.key" class="mw-stat" :data-test="`okr27-stat-${s.key}`">
          <b class="mw-stat-v">{{ s.value }}</b>
          <span class="mw-stat-k">{{ $t(`okr27.week.stat.${s.key}`) }}</span>
          <small v-if="s.sub" class="mw-stat-sub">{{ $t('okr27.week.pending_hours', { p0: s.sub }) }}</small>
        </li>
      </ul>

      <div class="mw-acts">
        <span v-if="view.plan" class="mw-cap" data-test="okr27-week-cap">
          {{ $t('okr27.week.cap_available') }} {{ fmtH(view.summary.availableHours) }} · {{ $t('okr27.week.cap_planned') }} {{ fmtH(view.summary.plannedHours) }}
          <template v-if="view.plan.availableReasonLabel"> · {{ view.plan.availableReasonLabel }}<template v-if="view.plan.availableReason">（{{ view.plan.availableReason }}）</template></template>
        </span>
        <span v-if="view.phase === 'PAST'" class="mw-readonly" data-test="okr27-week-readonly">{{ $t('okr27.week.past_readonly') }}</span>
        <el-button v-if="view.can.edit" type="primary" class="mw-edit" data-test="okr27-week-edit" @click="editorOpen = true">
          {{ view.plan ? $t('okr27.week.edit_plan') : $t('okr27.week.go_edit') }}
        </el-button>
      </div>

      <p v-if="view.summary.unassignedCount && view.items.length" class="mw-bar is-warn" data-test="okr27-week-unassigned">
        {{ $t('okr27.week.unassigned_bar', { p0: view.summary.unassignedCount, p1: view.summary.unassignedHours }) }}
      </p>

      <!-- 空状态 -->
      <div v-if="!view.items.length" class="mw-empty" data-test="okr27-week-empty">
        <p>{{ $t('okr27.week.empty') }}</p>
        <el-button v-if="view.can.edit" type="primary" data-test="okr27-week-empty-edit" @click="editorOpen = true">{{ $t('okr27.week.go_edit') }}</el-button>
      </div>

      <!-- 桌面: 表格 -->
      <table v-else-if="!isMobile" class="mw-table" data-test="okr27-week-table">
        <thead>
          <tr>
            <th>{{ $t('okr27.week.col_item') }}</th>
            <th class="num">{{ $t('okr27.week.col_hours') }}</th>
            <th>{{ $t('okr27.week.col_kr') }}</th>
            <th>{{ $t('okr27.week.col_output') }}</th>
            <th>{{ $t('okr27.week.col_status') }}</th>
            <th class="num">{{ $t('okr27.week.col_actual') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(it, i) in view.items" :key="it.id" :data-test="`okr27-week-row-${i}`">
            <td class="mw-item">
              <router-link v-if="itemLink(it)" :to="itemLink(it)" class="mw-item-title">{{ it.label }}</router-link>
              <span v-else class="mw-item-title">{{ it.label }}</span>
              <small class="mw-item-sub">{{ $t(`okr27.week.kind.${it.kind}`) }}<template v-if="itemSub(it)"> · {{ itemSub(it) }}</template></small>
            </td>
            <td class="num">{{ fmtH(it.plannedHours) }}</td>
            <td class="mw-kr">
              <template v-if="it.kr">
                <router-link v-if="krLink(it.kr)" :to="krLink(it.kr)" class="mw-kr-link">{{ krOptionLabel(it.kr) }}</router-link>
                <span v-else>{{ it.kr.objectiveTitle }} › {{ it.kr.title }}</span>
              </template>
              <span v-else class="mw-unassigned">{{ $t('okr27.week.unassigned') }}<small v-if="it.unassignedReason"> · {{ it.unassignedReason }}</small></span>
            </td>
            <td class="mw-output">{{ it.expectedOutput || '—' }}</td>
            <td><el-tag size="small" :type="ITEM_STATUS_TONE[it.status]">{{ $t(`okr27.week.item_status.${it.status}`) }}</el-tag></td>
            <td class="num">{{ fmtH(actualOf(it, actuals)) }}</td>
          </tr>
        </tbody>
      </table>

      <!-- 手机: 卡片(信息不丢) -->
      <ul v-else class="mw-cards" data-test="okr27-week-cards">
        <li v-for="(it, i) in view.items" :key="it.id" class="mw-card" :data-test="`okr27-week-card-${i}`">
          <div class="mw-card-head">
            <router-link v-if="itemLink(it)" :to="itemLink(it)" class="mw-item-title">{{ it.label }}</router-link>
            <span v-else class="mw-item-title">{{ it.label }}</span>
            <el-tag size="small" :type="ITEM_STATUS_TONE[it.status]">{{ $t(`okr27.week.item_status.${it.status}`) }}</el-tag>
          </div>
          <small class="mw-item-sub">{{ $t(`okr27.week.kind.${it.kind}`) }}<template v-if="itemSub(it)"> · {{ itemSub(it) }}</template></small>
          <dl class="mw-card-dl">
            <dt>{{ $t('okr27.week.col_hours') }}</dt><dd>{{ fmtH(it.plannedHours) }} <span class="mw-dim">/ {{ $t('okr27.week.col_actual') }} {{ fmtH(actualOf(it, actuals)) }}</span></dd>
            <dt>{{ $t('okr27.week.col_kr') }}</dt>
            <dd>
              <template v-if="it.kr">
                <router-link v-if="krLink(it.kr)" :to="krLink(it.kr)" class="mw-kr-link">{{ krOptionLabel(it.kr) }}</router-link>
                <span v-else>{{ it.kr.objectiveTitle }} › {{ it.kr.title }}</span>
              </template>
              <span v-else class="mw-unassigned">{{ $t('okr27.week.unassigned') }}<small v-if="it.unassignedReason"> · {{ it.unassignedReason }}</small></span>
            </dd>
            <dt>{{ $t('okr27.week.col_output') }}</dt><dd>{{ it.expectedOutput || '—' }}</dd>
          </dl>
        </li>
      </ul>

      <p v-if="actuals" class="mw-foot" data-test="okr27-week-actuals-note">{{ $t('okr27.week.actuals_note', { p0: shortTime(actuals.updatedAt) }) }}</p>
    </template>

    <Okr27PlanEditor v-if="view" v-model="editorOpen" :week="weekKeyNow" :view="view" :mobile="isMobile" @saved="onSaved" />
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { useIsMobile } from '@/composables/useResponsive.js'
import Okr27PlanEditor from '@/components/okr/Okr27PlanEditor.vue'
import { currentUser } from './okrPeople.js'
import { shortTime } from './okrConfirm.js'
import { shiftKey } from './okrUtils.js'
import {
  PLAN_STATUS_TONE, ITEM_STATUS_TONE, defaultWeekKey, validWeekKey, isLegacyWeek, fmtH, topStats, actualOf, itemSub, itemLink,
  krLink, krOptionLabel
} from './okr27Week.js'

const route = useRoute()
const router = useRouter()
const isMobile = useIsMobile()
const me = currentUser()

const weekKeyNow = computed(() => (validWeekKey(route.query.week) ? String(route.query.week) : defaultWeekKey()))
const userId = computed(() => String(route.query.userId || ''))
const isMine = computed(() => !userId.value || userId.value === String(me.id || ''))
// 新体系第一周之前是旧周 OKR(去「历史周 OKR」看), 左箭头到这里置灰
const prevDisabled = computed(() => isLegacyWeek(shiftKey(weekKeyNow.value, -1)))

const loading = ref(false)
const loadError = ref('')
const notAvailable = ref(false)
const view = ref(null)
const actuals = ref(null)
const editorOpen = ref(false)
const flash = ref('')

const stats = computed(() => topStats(view.value, actuals.value))

function go(patch) {
  const q = { ...route.query, ...patch }
  for (const k of Object.keys(q)) if (q[k] === '' || q[k] == null) delete q[k]
  router.replace({ query: q })
}
function shift(d) { go({ week: shiftKey(weekKeyNow.value, d), from: '' }) }

async function load() {
  loading.value = true
  loadError.value = ''
  notAvailable.value = false
  try {
    const [v, a] = await Promise.all([
      fde.okr27.timePlan(weekKeyNow.value, isMine.value ? undefined : userId.value),
      fde.okr27.actuals(weekKeyNow.value, isMine.value ? undefined : userId.value).catch(() => null)
    ])
    view.value = v
    actuals.value = a
  } catch (e) {
    view.value = null
    actuals.value = null
    loadError.value = e.message
    notAvailable.value = e.data?.error === 'PLAN_NOT_AVAILABLE'
  } finally { loading.value = false }
}

function onSaved(v) {
  view.value = v
  fde.okr27.actuals(weekKeyNow.value).then(a => { actuals.value = a }).catch(() => {})
}

watch(() => [weekKeyNow.value, userId.value], load)
onMounted(() => {
  // 从旧周 OKR 页(对 2027 的周点编辑)跳过来: 提示一次
  if (route.query.from === 'legacy') flash.value = $t('okr27.week.from_legacy')
  load()
})

defineExpose({ view, actuals, load, editorOpen })
</script>

<style scoped>
.mw { max-width: 1080px; margin: 0 auto; padding: 16px; box-sizing: border-box; }
.mw-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px; flex-wrap: wrap; }
.mw-head-text { min-width: 0; }
.mw-title { margin: 0; font-size: 20px; }
.mw-subtitle { margin: 4px 0 0; font-size: 13px; color: var(--el-text-color-secondary); }
.mw-links { display: flex; gap: 16px; flex-wrap: wrap; font-size: 13px; }
.mw-links a { color: var(--el-color-primary); text-decoration: none; padding: 6px 0; }
.mw-nav { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
.mw-arrow { width: 36px; height: 36px; border: 1px solid var(--el-border-color); border-radius: 8px; background: var(--el-bg-color); cursor: pointer; font-size: 18px; }
.mw-arrow:disabled { opacity: .35; cursor: not-allowed; }
.mw-week { display: flex; flex-direction: column; align-items: center; min-width: 120px; }
.mw-range { font-size: 12px; color: var(--el-text-color-secondary); }
.mw-tags { display: flex; gap: 6px; align-items: center; }
.mw-bar { margin: 0 0 10px; padding: 8px 12px; border-radius: 8px; background: var(--el-fill-color-light); font-size: 13px; line-height: 1.5; }
.mw-bar.is-info { background: var(--el-color-primary-light-9); color: var(--el-color-primary-dark-2); }
.mw-bar.is-warn { background: var(--el-color-warning-light-9); color: var(--el-color-warning-dark-2); }
.mw-bar.is-danger { background: var(--el-color-danger-light-9); color: var(--el-color-danger); }
.mw-link { border: none; background: transparent; color: var(--el-color-primary); cursor: pointer; padding: 0 4px; font-size: 13px; }
.mw-stats { list-style: none; margin: 0 0 12px; padding: 0; display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
.mw-stat { border: 1px solid var(--el-border-color-lighter); border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 2px; background: var(--el-bg-color); }
.mw-stat-v { font-size: 22px; font-variant-numeric: tabular-nums; }
.mw-stat-k { font-size: 12px; color: var(--el-text-color-secondary); }
.mw-stat-sub { font-size: 11px; color: var(--el-color-warning-dark-2); }
.mw-acts { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; flex-wrap: wrap; }
.mw-cap { font-size: 13px; color: var(--el-text-color-secondary); }
.mw-readonly { font-size: 13px; color: var(--el-text-color-secondary); }
.mw-edit { margin-left: auto; }
.mw-empty { text-align: center; color: var(--el-text-color-secondary); padding: 32px 0; border: 1px dashed var(--el-border-color); border-radius: 10px; }
.mw-table { width: 100%; border-collapse: collapse; font-size: 13px; background: var(--el-bg-color); }
.mw-table th, .mw-table td { border-bottom: 1px solid var(--el-border-color-lighter); padding: 10px 8px; text-align: left; vertical-align: top; }
.mw-table th { color: var(--el-text-color-secondary); font-weight: 500; font-size: 12px; white-space: nowrap; }
.mw-table .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.mw-item { min-width: 200px; }
.mw-item-title { display: block; color: var(--el-text-color-primary); text-decoration: none; font-weight: 500; word-break: break-word; }
a.mw-item-title:hover, .mw-kr-link:hover { color: var(--el-color-primary); }
.mw-item-sub { color: var(--el-text-color-secondary); font-size: 12px; word-break: break-word; }
.mw-kr { max-width: 260px; word-break: break-word; }
.mw-kr-link { color: var(--el-text-color-regular); text-decoration: none; }
.mw-unassigned { color: var(--el-color-danger); }
.mw-unassigned small { color: var(--el-text-color-secondary); }
.mw-output { max-width: 220px; word-break: break-word; }
.mw-foot { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 8px; }
.mw-cards { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.mw-card { border: 1px solid var(--el-border-color-lighter); border-radius: 10px; padding: 12px; background: var(--el-bg-color); }
.mw-card-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
.mw-card-dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 10px; margin: 8px 0 0; font-size: 13px; }
.mw-card-dl dt { color: var(--el-text-color-secondary); white-space: nowrap; }
.mw-card-dl dd { margin: 0; min-width: 0; word-break: break-word; }
.mw-dim { color: var(--el-text-color-secondary); font-size: 12px; }
@media (max-width: 767px) {
  .mw { padding: 12px; }
  .mw-stats { grid-template-columns: repeat(2, 1fr); }
  .mw-arrow { width: 44px; height: 44px; }
  .mw-week { flex: 1; min-width: 0; }
  .mw-edit { margin-left: 0; width: 100%; min-height: 44px; }
  .mw-links a { min-height: 44px; display: inline-flex; align-items: center; }
  .mw-empty :deep(.el-button) { min-height: 44px; }
}
</style>
