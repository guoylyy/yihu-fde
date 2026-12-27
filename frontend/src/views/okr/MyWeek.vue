<template>
  <!-- 0.8.10「我的本周」(OKR-13, OKR 模块默认页; 旧 /okr 跳到这里): 周时间规划 + 顶部 4 个数(计划 h / 已用 h / 完成 / 验收)。
       周选择器左右切换; 本周与未来周「编辑规划」, 过去周只读。手机(<768)表格变卡片, 信息不丢。
       0.8.11 OKR-11: 条目表加「实际 h / 偏差」(偏差 > +30% 橙、实际 0 且过了周三灰「未开工」), 表下「计划外工时 6h」点开看明细,
       每行「加入下周规划」(先存成下周建议); 右上「工时更新于 10:32」; 已结算的周显示结算快照。
       0.8.13: 空状态多「复制上周未完成项」; 有团队范围 / 项目负责人显示「团队 →」; 项目负责人看别人时只显示挂在自己项目上的条目(?projectId=)
       0.8.14: 过去的周顶部「结算卡」(OKR-19, 功能 / 文档 / 工时 + 补充说明); 已提交的规划「修改」(保存要原因, OKR-18), 右上「修改记录」;
       已结算的周「修改」置灰「本周已结算，不能修改」
       0.8.15: 顶部风险条(OKR-20, 只看自己时); 右上「导出」(OKR-22: 周规划明细 / 个人年度); 链接多「对齐 →」(OKR-21)
       0.8.16 OKR-25: 手机上「编辑规划」固定在底部; 编辑抽屉里条目变卡片 + 底部弹窗 -->
  <div class="mw" v-loading="loading" data-test="okr27-week-page">
    <header class="mw-head">
      <div class="mw-head-text">
        <h2 class="mw-title">{{ $t('okr27.week.title') }}</h2>
        <p class="mw-subtitle">{{ $t('okr27.week.subtitle') }}</p>
      </div>
      <nav class="mw-links">
        <router-link v-if="route.query.from === 'team'" :to="{ path: '/admin/okr/team-week', query: { week: weekKeyNow } }" data-test="okr27-week-back-team">‹ {{ $t('okr27.team.menu') }}</router-link>
        <router-link v-if="view?.can?.teamView" :to="{ path: '/admin/okr/team-week', query: { week: weekKeyNow } }" data-test="okr27-week-team-link">{{ $t('okr27.team.menu') }} →</router-link>
        <router-link to="/admin/okr/goals" data-test="okr27-week-goals-link">{{ $t('okr27.menu') }} →</router-link>
        <router-link :to="{ path: '/admin/okr/align', query: { year: weekKeyNow.slice(0, 4) } }" data-test="okr27-week-align-link">{{ $t('okr27.align.menu') }} →</router-link>
        <router-link to="/admin/okr/weekly" data-test="okr27-week-legacy-link">{{ $t('okr27.week.legacy_link') }} →</router-link>
        <Okr27ExportButton v-if="view && !view.projectScope" :scopes="PAGE_SCOPES.week" :week="weekKeyNow" :user-id="isMine ? '' : userId" />
      </nav>
    </header>

    <p v-if="flash" class="mw-bar is-info" role="status" data-test="okr27-week-flash">{{ flash }}</p>

    <!-- 0.8.15 OKR-20 风险条: 只在看自己时显示; 保存规划后重算 -->
    <Okr27RiskBar v-if="isMine" :reload-key="riskKey" />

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
      <span v-if="actuals && updatedHm(actuals.updatedAt)" class="mw-updated" data-test="okr27-week-updated">
        {{ actuals.source === 'SNAPSHOT' ? $t('okr27.week.settled_at', { p0: updatedHm(actuals.updatedAt) }) : $t('okr27.week.updated_at', { p0: updatedHm(actuals.updatedAt) }) }}
      </span>
    </div>

    <p v-if="loadError" class="mw-bar is-danger" role="alert" data-test="okr27-week-error">
      {{ loadError }}
      <router-link v-if="notAvailable" :to="{ path: '/admin/okr/weekly', query: { week: weekKeyNow } }" class="mw-link" data-test="okr27-week-go-legacy">{{ $t('okr27.week.legacy_link') }}</router-link>
    </p>

    <template v-if="view">
      <div v-if="!isMine" class="mw-bar" data-test="okr27-week-viewing">
        {{ $t('okr27.week.viewing', { p0: view.owner?.name }) }}
        <button type="button" class="mw-link" @click="go({ userId: '', projectId: '', from: '' })">{{ $t('okr27.back_mine') }}</button>
      </div>
      <p v-if="view.projectScope" class="mw-bar is-info" data-test="okr27-week-project-scope">{{ $t('okr27.team.project_scope_bar') }}</p>

      <!-- 0.8.14 OKR-19 过去的周: 结算卡 -->
      <Okr27SettlementCard v-if="showCard(view) && !view.projectScope" :week="weekKeyNow" :user-id="isMine ? '' : userId" :readonly="!isMine" />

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
        <span v-if="view.phase === 'PAST' && !editButtonState(view, isMine).settled" class="mw-readonly" data-test="okr27-week-readonly">{{ $t('okr27.week.past_readonly') }}</span>
        <button v-if="view.plan && view.can?.audit" type="button" class="mw-link mw-audit" data-test="okr27-week-audit" @click="auditOpen = true">{{ $t('okr27.change.audit') }}</button>
        <el-tooltip v-if="editButtonState(view, isMine).show && editButtonState(view, isMine).settled" :content="$t('okr27.change.settled_disabled')" placement="top">
          <span class="mw-edit"><el-button type="primary" disabled data-test="okr27-week-edit-settled">{{ $t('okr27.change.settled_disabled') }}</el-button></span>
        </el-tooltip>
        <el-button v-else-if="editButtonState(view, isMine).show" type="primary" class="mw-edit" data-test="okr27-week-edit" @click="openEditor(false)">
          {{ !view.plan ? $t('okr27.week.go_edit') : view.can.changeNeedsReason ? $t('okr27.change.edit') : $t('okr27.week.edit_plan') }}
        </el-button>
      </div>

      <!-- 上周计划外工时「加入下周规划」存下来的建议 -->
      <div v-if="view.suggestions?.length" class="mw-bar mw-sugg" data-test="okr27-week-suggestions">
        <span class="mw-sugg-k">{{ $t('okr27.week.suggest_bar') }}</span>
        <span v-for="sg in view.suggestions" :key="sg.id" class="mw-sugg-i" :data-test="`okr27-suggest-${sg.id}`">
          {{ sg.label }}<small> · {{ fmtH(sg.hours) }}</small>
          <el-tag v-if="sg.inPlan" size="small" type="success" effect="plain">{{ $t('okr27.week.in_plan') }}</el-tag>
          <button v-else-if="view.can.edit && candidateFromSuggestion(sg)" type="button" class="mw-link" :data-test="`okr27-suggest-add-${sg.id}`" @click="addSuggested(sg)">{{ $t('okr27.week.suggest_add') }}</button>
        </span>
      </div>

      <p v-if="view.summary.unassignedCount && view.items.length" class="mw-bar is-warn" data-test="okr27-week-unassigned">
        {{ $t('okr27.week.unassigned_bar', { p0: view.summary.unassignedCount, p1: view.summary.unassignedHours }) }}
      </p>

      <!-- 空状态 -->
      <div v-if="!view.items.length" class="mw-empty" data-test="okr27-week-empty">
        <p>{{ $t('okr27.week.empty') }}</p>
        <div v-if="view.can.edit" class="mw-empty-btns">
          <el-button type="primary" data-test="okr27-week-empty-edit" @click="openEditor(false)">{{ $t('okr27.week.go_edit') }}</el-button>
          <el-tooltip :disabled="!!view.copyLast?.hasPlan" :content="$t('okr27.carry.no_last')" placement="top">
            <span><el-button :disabled="!view.copyLast?.hasPlan" data-test="okr27-week-empty-copy" @click="openEditor(true)">{{ $t('okr27.carry.button') }}</el-button></span>
          </el-tooltip>
        </div>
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
            <th class="num">{{ $t('okr27.week.col_diff') }}</th>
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
            <td><el-tag size="small" :type="ITEM_STATUS_TONE[cells[i].status]">{{ $t(`okr27.week.item_status.${cells[i].status}`) }}</el-tag></td>
            <td class="num" :data-test="`okr27-actual-${i}`">
              <span v-if="cells[i].tone === 'idle'" class="mw-idle" data-test="okr27-idle">{{ $t('okr27.week.not_started') }}</span>
              <template v-else>{{ fmtH(cells[i].actual) }}</template>
            </td>
            <td class="num" :class="{ 'is-overrun': cells[i].tone === 'overrun' }" :data-test="`okr27-diff-${i}`">
              {{ fmtDiff(cells[i].diff) }}<small v-if="cells[i].rate != null" class="mw-rate">{{ fmtRate(cells[i].rate) }}</small>
            </td>
          </tr>
        </tbody>
      </table>

      <!-- 手机: 卡片(信息不丢) -->
      <ul v-else class="mw-cards" data-test="okr27-week-cards">
        <li v-for="(it, i) in view.items" :key="it.id" class="mw-card" :data-test="`okr27-week-card-${i}`">
          <div class="mw-card-head">
            <router-link v-if="itemLink(it)" :to="itemLink(it)" class="mw-item-title">{{ it.label }}</router-link>
            <span v-else class="mw-item-title">{{ it.label }}</span>
            <el-tag size="small" :type="ITEM_STATUS_TONE[cells[i].status]">{{ $t(`okr27.week.item_status.${cells[i].status}`) }}</el-tag>
          </div>
          <small class="mw-item-sub">{{ $t(`okr27.week.kind.${it.kind}`) }}<template v-if="itemSub(it)"> · {{ itemSub(it) }}</template></small>
          <dl class="mw-card-dl">
            <dt>{{ $t('okr27.week.col_hours') }}</dt><dd>{{ fmtH(it.plannedHours) }}</dd>
            <dt>{{ $t('okr27.week.col_actual') }}</dt>
            <dd :data-test="`okr27-card-actual-${i}`">
              <span v-if="cells[i].tone === 'idle'" class="mw-idle">{{ $t('okr27.week.not_started') }}</span>
              <template v-else>{{ fmtH(cells[i].actual) }}</template>
              <span class="mw-dim"> · {{ $t('okr27.week.col_diff') }} </span><span :class="{ 'is-overrun': cells[i].tone === 'overrun' }">{{ fmtDiff(cells[i].diff) }}</span>
              <small v-if="cells[i].rate != null" class="mw-rate">{{ fmtRate(cells[i].rate) }}</small>
            </dd>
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

      <!-- 计划外工时(没匹配上任何条目的), 点开看明细 -->
      <section v-if="unplanned" class="mw-un" data-test="okr27-week-unplanned">
        <button type="button" class="mw-un-head" :aria-expanded="unplannedOpen" data-test="okr27-unplanned-toggle" @click="unplannedOpen = !unplannedOpen">
          <span>{{ $t('okr27.week.unplanned_line', { p0: unplanned.hours }) }}</span>
          <small class="mw-dim">{{ $t('okr27.week.unplanned_pct', { p0: unplanned.pct, p1: unplanned.count }) }}</small>
          <span class="mw-un-caret">{{ unplannedOpen ? '▾' : '▸' }}</span>
        </button>
        <ul v-if="unplannedOpen" class="mw-un-list" data-test="okr27-unplanned-list">
          <li v-for="r in unplanned.rows" :key="r.id" class="mw-un-row" :data-test="`okr27-unplanned-${r.id}`">
            <span class="mw-un-date">{{ r.workDate }}</span>
            <span class="mw-un-proj">{{ r.project?.name || '—' }}</span>
            <span class="mw-un-what">{{ unplannedWhat(r) }}</span>
            <span class="mw-un-content">{{ r.content || '—' }}</span>
            <b class="mw-un-h">{{ fmtH(r.hours) }}</b>
            <template v-if="isMine && actuals?.nextWeek">
              <el-tag v-if="r.suggested || suggestedIds.has(r.id)" size="small" type="success" effect="plain" data-test="okr27-unplanned-suggested">{{ $t('okr27.week.suggested') }}</el-tag>
              <el-button v-else size="small" class="mw-un-btn" :loading="suggesting === r.id" :data-test="`okr27-unplanned-add-${r.id}`" @click="suggest(r)">{{ $t('okr27.week.add_next_week') }}</el-button>
            </template>
          </li>
        </ul>
      </section>

      <p v-if="actuals" class="mw-foot" data-test="okr27-week-actuals-note">
        {{ actuals.source === 'SNAPSHOT' ? $t('okr27.week.snapshot_note') : $t('okr27.week.actuals_note') }}
      </p>
    </template>

    <!-- 0.8.17 编辑器 / 变更记录抽屉第一次打开时才加载(编辑器连带下拉 / 数字框 / 复选 / 模板等一整套, 首屏用不到) -->
    <Okr27PlanAuditDrawer v-if="view?.plan && (auditOpen || auditLoaded)" v-model="auditOpen" :week="weekKeyNow" :user-id="isMine ? '' : userId" :mobile="isMobile" />
    <Okr27PlanEditor v-if="view && (editorOpen || editorLoaded)" v-model="editorOpen" :week="weekKeyNow" :view="view" :mobile="isMobile" :preset="preset" :auto-copy="autoCopy" @saved="onSaved" />
  </div>
</template>

<script setup>
import { computed, defineAsyncComponent, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { useIsMobile } from '@/composables/useResponsive.js'
const Okr27PlanEditor = defineAsyncComponent(() => import('@/components/okr/Okr27PlanEditor.vue'))
const Okr27PlanAuditDrawer = defineAsyncComponent(() => import('@/components/okr/Okr27PlanAuditDrawer.vue'))
import Okr27SettlementCard from '@/components/okr/Okr27SettlementCard.vue'
import Okr27RiskBar from '@/components/okr/Okr27RiskBar.vue'
import Okr27ExportButton from '@/components/okr/Okr27ExportButton.vue'
import { PAGE_SCOPES } from './okr27P1b.js'
import { editButtonState, showCard } from './okr27Review.js'
import { currentUser } from './okrPeople.js'
import { shiftKey } from './okrUtils.js'
import {
  PLAN_STATUS_TONE, ITEM_STATUS_TONE, defaultWeekKey, validWeekKey, isLegacyWeek, fmtH, topStats, itemSub, itemLink,
  krLink, krOptionLabel, actualCell, fmtDiff, fmtRate, unplannedLine, unplannedWhat, updatedHm, candidateFromSuggestion
} from './okr27Week.js'

const route = useRoute()
const router = useRouter()
const isMobile = useIsMobile()
const me = currentUser()

const weekKeyNow = computed(() => (validWeekKey(route.query.week) ? String(route.query.week) : defaultWeekKey()))
const userId = computed(() => String(route.query.userId || ''))
const projectId = computed(() => String(route.query.projectId || ''))
const isMine = computed(() => !userId.value || userId.value === String(me.id || ''))
// 新体系第一周之前是旧周 OKR(去「历史周 OKR」看), 左箭头到这里置灰
const prevDisabled = computed(() => isLegacyWeek(shiftKey(weekKeyNow.value, -1)))

const loading = ref(false)
const loadError = ref('')
const riskKey = ref(0)
const notAvailable = ref(false)
const view = ref(null)
const actuals = ref(null)
const editorOpen = ref(false)
const flash = ref('')

const stats = computed(() => topStats(view.value, actuals.value))
// 0.8.14: 结算卡(过去的周; 项目负责人只看项目条目时不显示, 模板里 showCard)/「修改」按钮状态(editButtonState)/ 修改记录抽屉
const auditOpen = ref(false)
const cells = computed(() => (view.value?.items || []).map(it => actualCell(it, actuals.value)))
const unplanned = computed(() => unplannedLine(actuals.value))
const unplannedOpen = ref(false)
const suggesting = ref('')
const suggestedIds = ref(new Set())
const preset = ref([])
const autoCopy = ref(false)
function openEditor(copy) {
  autoCopy.value = !!copy
  editorOpen.value = true
}

/** 计划外一行「加入下周规划」: 先存成下周建议 */
async function suggest(r) {
  suggesting.value = r.id
  try {
    const s = await fde.okr27.addSuggestion(weekKeyNow.value, r.id)
    suggestedIds.value = new Set([...suggestedIds.value, r.id])
    ElMessage.success($t('okr27.week.suggest_ok', { p0: s.week }))
  } catch (e) {
    ElMessage.error(e.message)
  } finally { suggesting.value = '' }
}

/** 本周的建议条 →「加入规划」: 打开编辑抽屉并把它加进条目(计划工时待填) */
function addSuggested(sg) {
  const c = candidateFromSuggestion(sg)
  if (!c) return
  preset.value = [c]
  editorOpen.value = true
}
watch(editorOpen, (v) => { if (v) editorLoaded.value = true; else { preset.value = []; autoCopy.value = false } })
// 打开过一次就一直挂着(关闭动画、再次打开都不用重新加载)
const editorLoaded = ref(false)
const auditLoaded = ref(false)
watch(auditOpen, (v) => { if (v) auditLoaded.value = true })

function go(patch) {
  const q = { ...route.query, ...patch }
  for (const k of Object.keys(q)) if (q[k] === '' || q[k] == null) delete q[k]
  router.replace({ query: q })
}
function shift(d) { go({ week: shiftKey(weekKeyNow.value, d), from: '' }) }

async function load() {
  loading.value = true
  unplannedOpen.value = false
  suggestedIds.value = new Set()
  loadError.value = ''
  notAvailable.value = false
  try {
    const who = isMine.value ? undefined : userId.value
    const [v, a] = await Promise.all(projectId.value
      ? [fde.okr27.timePlanScoped(weekKeyNow.value, who, projectId.value), fde.okr27.actualsScoped(weekKeyNow.value, who, projectId.value).catch(() => null)]
      : [fde.okr27.timePlan(weekKeyNow.value, who), fde.okr27.actuals(weekKeyNow.value, who).catch(() => null)])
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
  riskKey.value++
  fde.okr27.actuals(weekKeyNow.value).then(a => { actuals.value = a }).catch(() => {})
}

watch(() => [weekKeyNow.value, userId.value, projectId.value], load)
onMounted(() => {
  // 从旧周 OKR 页(对 2027 的周点编辑)跳过来: 提示一次
  if (route.query.from === 'legacy') flash.value = $t('okr27.week.from_legacy')
  load()
})

defineExpose({ view, actuals, load, editorOpen, unplannedOpen, preset, autoCopy, openEditor, auditOpen })
</script>

<style scoped>
.mw { max-width: 1080px; margin: 0 auto; padding: 16px; box-sizing: border-box; }
.mw-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px; flex-wrap: wrap; }
.mw-head-text { min-width: 0; }
.mw-title { margin: 0; font-size: 20px; }
.mw-subtitle { margin: 4px 0 0; font-size: 13px; color: var(--el-text-color-secondary); }
.mw-links { display: flex; gap: 16px; flex-wrap: wrap; align-items: center; font-size: 13px; }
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
.mw-audit { margin-left: auto; }
.mw-audit + .mw-edit { margin-left: 0; }
.mw-empty-btns { display: flex; justify-content: center; gap: 8px; flex-wrap: wrap; }
.mw-empty-btns :deep(.el-button + .el-button) { margin-left: 0; }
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
.mw-updated { margin-left: auto; font-size: 12px; color: var(--el-text-color-secondary); }
.is-overrun { color: var(--el-color-warning-dark-2); font-weight: 600; }
.mw-idle { display: inline-block; padding: 0 6px; border-radius: 4px; background: var(--el-fill-color); color: var(--el-text-color-secondary); font-size: 12px; }
.mw-rate { display: block; font-size: 11px; color: var(--el-text-color-secondary); font-weight: 400; }
.mw-card-dl .mw-rate { display: inline; margin-left: 4px; }
.mw-sugg { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center; }
.mw-sugg-k { color: var(--el-text-color-secondary); }
.mw-sugg-i { display: inline-flex; align-items: center; gap: 4px; word-break: break-word; }
.mw-un { margin-top: 10px; border: 1px solid var(--el-border-color-lighter); border-radius: 10px; background: var(--el-bg-color); }
.mw-un-head { width: 100%; display: flex; align-items: center; gap: 8px; padding: 10px 12px; border: none; background: transparent; cursor: pointer; font-size: 13px; text-align: left; color: var(--el-text-color-primary); min-height: 44px; }
.mw-un-caret { margin-left: auto; color: var(--el-text-color-secondary); }
.mw-un-list { list-style: none; margin: 0; padding: 0 12px 8px; }
.mw-un-row { display: grid; grid-template-columns: 90px minmax(80px, 1fr) minmax(100px, 1.2fr) minmax(120px, 2fr) 50px auto; gap: 8px; align-items: center; padding: 8px 0; border-top: 1px solid var(--el-border-color-lighter); font-size: 13px; }
.mw-un-row > span { min-width: 0; word-break: break-word; }
.mw-un-date { color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; }
.mw-un-content { color: var(--el-text-color-regular); }
.mw-un-h { text-align: right; font-variant-numeric: tabular-nums; }
@media (max-width: 767px) {
  /* 0.8.16 OKR-25: 「编辑规划 / 修改」固定在屏幕底部(页面底部留出空间, 不挡最后一张卡片) */
  .mw { padding: 12px 12px calc(76px + env(safe-area-inset-bottom)); }
  .mw-acts > .mw-edit, .mw-acts > span.mw-edit {
    position: fixed; left: 12px; right: 12px; bottom: calc(12px + env(safe-area-inset-bottom)); z-index: 20; width: auto; margin: 0;
    box-shadow: 0 4px 16px rgba(0, 0, 0, .16);
  }
  .mw-stats { grid-template-columns: repeat(2, 1fr); }
  .mw-arrow { width: 44px; height: 44px; }
  .mw-week { flex: 1; min-width: 0; }
  .mw-edit { min-height: 48px; }
  span.mw-edit :deep(.el-button) { width: 100%; min-height: 44px; }
  .mw-audit { margin-left: 0; min-height: 44px; }
  .mw-links a { min-height: 44px; display: inline-flex; align-items: center; }
  .mw-empty :deep(.el-button) { min-height: 44px; }
  .mw-updated { margin-left: 0; width: 100%; }
  .mw-un-row { grid-template-columns: 1fr auto; gap: 2px 8px; }
  .mw-un-date, .mw-un-proj, .mw-un-what, .mw-un-content { grid-column: 1; }
  .mw-un-h { grid-column: 2; grid-row: 1; }
  .mw-un-row > .el-tag, .mw-un-btn { grid-column: 2; grid-row: 2 / span 2; justify-self: end; }
  .mw-un-btn { min-height: 44px; }
}
</style>
