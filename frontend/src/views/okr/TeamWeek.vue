<template>
  <!-- 0.8.13 OKR-15「OKR → 团队」(团队向下看): 周选择器 + 筛选(团队 / 项目 / 只看未提交 / 计划外超 30%), 每人一行:
       规划状态(未提交 / 已提交 / 迟交)· 计划 h · 实际 h · 计划外占比 · 完成 · 验收 · 月度 KR 平均达成。点行进这个人的「我的本周」(只读),
       「我的 OKR」链接进 OKR 树(只读)。按权限显示「确认年度目标」「代填年度目标」「催交」(同一人 1 小时内只一次)。
       范围以后端为准: ADMIN 全部 / MANAGER 本团队 / 项目负责人只看自己项目上的条目与工时; 没权限 → 403 页面。手机(<768)表格变卡片
       0.8.15: 周选择器旁「风险 N」角标(OKR-20, 点开按规则分组的名单; ?risk=1 自动打开); 右上「导出」团队月度(OKR-22); 链接多「对齐 →」。
       项目负责人模式(只看项目)不显示这两个(后端按团队范围, 会 403)
       0.8.16: 「交付价值」列(OKR-23, 这一周; 只给看得见的人, 一个都没有就不显示) -->
  <div class="tw" v-loading="loading" data-test="okr27-team-page">
    <div v-if="forbidden" class="tw-403" role="alert" data-test="okr27-team-403">
      <b class="tw-403-code">403</b>
      <p>{{ $t('okr27.team.forbidden') }}</p>
      <router-link to="/admin/okr/week">{{ $t('okr27.week.go_week') }} →</router-link>
    </div>

    <template v-else>
      <header class="tw-head">
        <div class="tw-head-text">
          <h2 class="tw-title">{{ $t('okr27.team.title') }}</h2>
          <p class="tw-sub">{{ data?.mode === 'PROJECT' ? $t('okr27.team.subtitle_project') : $t('okr27.team.subtitle') }}</p>
        </div>
        <nav class="tw-links">
          <router-link :to="{ path: '/admin/okr/week', query: { week: weekKeyNow } }">{{ $t('okr27.week.menu') }} →</router-link>
          <router-link :to="{ path: '/admin/okr/goals', query: { level: 'TEAM' } }">{{ $t('okr27.menu') }} →</router-link>
          <router-link :to="{ path: '/admin/okr/align', query: { year: weekKeyNow.slice(0, 4) } }" data-test="okr27-team-align-link">{{ $t('okr27.align.menu') }} →</router-link>
          <Okr27ExportButton
            v-if="data && data.mode !== 'PROJECT'" :scopes="PAGE_SCOPES.team" :month="defaultMonth(weekKeyNow, data.period?.month)"
            :year="weekKeyNow.slice(0, 4)" :team="filters.team"
          />
        </nav>
      </header>

      <div class="tw-nav">
        <button type="button" class="tw-arrow" :aria-label="$t('okr.prev_week')" :disabled="prevDisabled" data-test="okr27-team-prev" @click="shift(-1)">‹</button>
        <div class="tw-week">
          <strong data-test="okr27-team-week">{{ weekKeyNow }}</strong>
          <span v-if="data?.period" class="tw-range">{{ data.period.startDate }} ~ {{ data.period.endDate }}</span>
        </div>
        <button type="button" class="tw-arrow" :aria-label="$t('okr.next_week')" data-test="okr27-team-next" @click="shift(1)">›</button>
        <Okr27TeamRisk v-if="data && data.mode !== 'PROJECT'" :team="filters.team" :week="weekKeyNow" />
      </div>

      <div class="tw-filters" data-test="okr27-team-filters">
        <el-select
          v-if="data?.filters?.teams?.length" :model-value="filters.team" clearable :placeholder="$t('okr27.team.filter_team')" class="tw-sel"
          data-test="okr27-team-filter-team" @update:model-value="v => setFilter({ team: v || '', project: '' })"
        >
          <el-option v-for="t in data.filters.teams" :key="t.id" :value="t.id" :label="t.name" />
        </el-select>
        <el-select
          v-if="data?.filters?.projects?.length" :model-value="filters.project" :clearable="!data?.can?.projectOnly" filterable :placeholder="$t('okr27.team.filter_project')" class="tw-sel"
          data-test="okr27-team-filter-project" @update:model-value="v => setFilter({ project: v || '', team: '' })"
        >
          <el-option v-for="p in data.filters.projects" :key="p.id" :value="p.id" :label="p.name" />
        </el-select>
        <el-checkbox :model-value="filters.onlyUnsubmitted" data-test="okr27-team-only-unsubmitted" @update:model-value="v => setFilter({ onlyUnsubmitted: v })">{{ $t('okr27.team.only_unsubmitted') }}</el-checkbox>
        <el-checkbox :model-value="filters.unplannedOver" data-test="okr27-team-unplanned-over" @update:model-value="v => setFilter({ unplannedOver: v })">{{ $t('okr27.team.unplanned_over') }}</el-checkbox>
      </div>

      <p v-if="loadError" class="tw-bar is-danger" role="alert" data-test="okr27-team-error">{{ loadError }}</p>
      <p v-if="data?.mode === 'PROJECT'" class="tw-bar is-info" data-test="okr27-team-project-bar">{{ $t('okr27.team.project_scope_bar') }}</p>

      <ul v-if="data" class="tw-sum" data-test="okr27-team-summary">
        <li><b>{{ data.summary.people }}</b><span>{{ $t('okr27.team.sum_people') }}</span></li>
        <li :class="{ hot: data.summary.unsubmitted }"><b>{{ data.summary.unsubmitted }}</b><span>{{ $t('okr27.team.submission.UNSUBMITTED') }}</span></li>
        <li><b>{{ data.summary.late }}</b><span>{{ $t('okr27.team.submission.LATE') }}</span></li>
        <li><b>{{ fmtH(data.summary.plannedHours) }}</b><span>{{ $t('okr27.team.col_planned') }}</span></li>
        <li><b>{{ fmtH(data.summary.actualHours) }}</b><span>{{ $t('okr27.team.col_actual') }}</span></li>
      </ul>

      <p v-if="data && !data.rows.length" class="tw-empty" data-test="okr27-team-empty">{{ $t('okr27.team.empty') }}</p>

      <!-- 桌面: 表格 -->
      <table v-else-if="data && !isMobile" class="tw-table" data-test="okr27-team-table">
        <thead>
          <tr>
            <th>{{ $t('okr27.team.col_name') }}</th>
            <th>{{ $t('okr27.team.col_status') }}</th>
            <th class="num">{{ $t('okr27.team.col_planned') }}</th>
            <th class="num">{{ $t('okr27.team.col_actual') }}</th>
            <th class="num">{{ $t('okr27.team.col_unplanned') }}</th>
            <th class="num">{{ $t('okr27.team.col_done') }}</th>
            <th class="num">{{ $t('okr27.team.col_verified') }}</th>
            <th v-if="data.mode === 'TEAM'" class="num">{{ $t('okr27.team.col_month_kr') }}</th>
            <th v-if="showValue" class="num" data-test="okr27-team-value-h">{{ $t('okr27.value.col') }}</th>
            <th class="tw-acts-h" />
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in data.rows" :key="r.user.id" class="tw-row" tabindex="0" :data-test="`okr27-team-row-${r.user.id}`" @click="openPerson(r)" @keyup.enter="openPerson(r)">
            <td class="tw-who">
              <el-avatar :size="24" :src="r.user.avatarUrl || undefined">{{ initial(r.user.name) }}</el-avatar>
              <span class="tw-name">{{ r.user.name }}</span>
            </td>
            <td><el-tag size="small" :type="SUBMISSION_TONE[r.submission]" :data-test="`okr27-team-sub-${r.user.id}`">{{ $t(`okr27.team.submission.${r.submission}`) }}</el-tag></td>
            <td class="num" :data-test="`okr27-team-planned-${r.user.id}`">{{ rowCells(r).planned }}</td>
            <td class="num" :data-test="`okr27-team-actual-${r.user.id}`">{{ rowCells(r).actual }}<small v-if="r.pendingHours" class="tw-dim">{{ $t('okr27.week.pending_hours', { p0: r.pendingHours }) }}</small></td>
            <td class="num" :class="{ 'is-high': unplannedHigh(r) }" :data-test="`okr27-team-unplanned-${r.user.id}`">{{ rowCells(r).unplanned }}</td>
            <td class="num">{{ rowCells(r).done }}</td>
            <td class="num">{{ rowCells(r).verified }}</td>
            <td v-if="data.mode === 'TEAM'" class="num" :data-test="`okr27-team-kr-${r.user.id}`">{{ rowCells(r).monthKr }}</td>
            <td v-if="showValue" class="num tw-value" :data-test="`okr27-team-value-${r.user.id}`" @click.stop><Okr27ValueCell :value="valueRows[r.user.id] || null" :test-id="`okr27-team-value-cell-${r.user.id}`" /></td>
            <td class="tw-acts" @click.stop>
              <TeamRowActions :row="r" :data="data" :busy="busy" @remind="remind" @confirm="confirmYear" @settlement="openCard" />
            </td>
          </tr>
        </tbody>
      </table>

      <!-- 手机: 卡片 -->
      <ul v-else-if="data" class="tw-cards" data-test="okr27-team-cards">
        <li v-for="r in data.rows" :key="r.user.id" class="tw-card" :data-test="`okr27-team-card-${r.user.id}`">
          <button type="button" class="tw-card-head" @click="openPerson(r)">
            <el-avatar :size="28" :src="r.user.avatarUrl || undefined">{{ initial(r.user.name) }}</el-avatar>
            <span class="tw-name">{{ r.user.name }}</span>
            <el-tag size="small" :type="SUBMISSION_TONE[r.submission]">{{ $t(`okr27.team.submission.${r.submission}`) }}</el-tag>
            <span class="tw-caret">›</span>
          </button>
          <dl class="tw-dl">
            <div><dt>{{ $t('okr27.team.col_planned') }}</dt><dd>{{ rowCells(r).planned }}</dd></div>
            <div><dt>{{ $t('okr27.team.col_actual') }}</dt><dd>{{ rowCells(r).actual }}</dd></div>
            <div><dt>{{ $t('okr27.team.col_unplanned') }}</dt><dd :class="{ 'is-high': unplannedHigh(r) }">{{ rowCells(r).unplanned }}</dd></div>
            <div><dt>{{ $t('okr27.team.col_done') }}</dt><dd>{{ rowCells(r).done }}</dd></div>
            <div><dt>{{ $t('okr27.team.col_verified') }}</dt><dd>{{ rowCells(r).verified }}</dd></div>
            <div v-if="data.mode === 'TEAM'"><dt>{{ $t('okr27.team.col_month_kr') }}</dt><dd>{{ rowCells(r).monthKr }}</dd></div>
            <div v-if="showValue && valueRows[r.user.id]" class="tw-dl-wide"><dt>{{ $t('okr27.value.col') }}</dt><dd><Okr27ValueCell :value="valueRows[r.user.id]" :test-id="`okr27-team-card-value-${r.user.id}`" /></dd></div>
          </dl>
          <div class="tw-card-acts">
            <TeamRowActions :row="r" :data="data" :busy="busy" mobile @remind="remind" @confirm="confirmYear" @settlement="openCard" />
          </div>
        </li>
      </ul>

      <p v-if="data" class="tw-foot">{{ $t('okr27.team.foot') }}</p>

      <!-- 0.8.14 OKR-19 某人「上周结算」: 只读结算卡(团队页所选周的上一周) -->
      <el-dialog
        v-model="cardOpen" :title="cardRow ? $t('okr27.card.team_title', { p0: cardRow.user.name, p1: cardWeek }) : ''" :width="isMobile ? '100%' : 'min(94vw, 960px)'"
        :fullscreen="isMobile" append-to-body destroy-on-close data-test="okr27-team-card-dialog"
      >
        <Okr27SettlementCard v-if="cardOpen && cardRow" :week="cardWeek" :user-id="String(cardRow.user.id)" readonly show-items />
      </el-dialog>
    </template>
  </div>
</template>

<script setup>
import { computed, defineComponent, h, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { ElButton, ElMessage } from 'element-plus'
import 'element-plus/es/components/button/style/css' // 0.8.17 render 函数里用的组件, 插件引不到样式, 手动引
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { useIsMobile } from '@/composables/useResponsive.js'
import Okr27SettlementCard from '@/components/okr/Okr27SettlementCard.vue'
import Okr27TeamRisk from '@/components/okr/Okr27TeamRisk.vue'
import Okr27ExportButton from '@/components/okr/Okr27ExportButton.vue'
import Okr27ValueCell from '@/components/okr/Okr27ValueCell.vue'
import { PAGE_SCOPES, defaultMonth } from './okr27P1b.js'
import { shiftKey } from './okrUtils.js'
import { defaultWeekKey, validWeekKey, isLegacyWeek, fmtH } from './okr27Week.js'
import {
  SUBMISSION_TONE, REMIND_TOO_SOON, teamParams, filtersFromQuery, personWeekLink, personOkrLink, proxyYearLink, rowCells, unplannedHigh, isForbidden, remindState
} from './okr27Team.js'

const route = useRoute()
const router = useRouter()
const isMobile = useIsMobile()

const weekKeyNow = computed(() => (validWeekKey(route.query.week) ? String(route.query.week) : defaultWeekKey()))
const filters = computed(() => filtersFromQuery(route.query))
const prevDisabled = computed(() => isLegacyWeek(shiftKey(weekKeyNow.value, -1)))

const loading = ref(false)
const loadError = ref('')
const forbidden = ref(false)
const data = ref(null)
const busy = ref('')

const initial = n => String(n || '?').slice(0, 1)

/** 行尾按钮: 我的 OKR / 代填年度目标 / 确认年度目标 / 催交(表格与卡片共用) */
const TeamRowActions = defineComponent({
  props: { row: Object, data: Object, busy: String, mobile: Boolean },
  emits: ['remind', 'confirm', 'settlement'],
  setup(p, { emit }) {
    return () => {
      const r = p.row
      const out = []
      const size = p.mobile ? 'default' : 'small'
      const okr = personOkrLink(r, p.data)
      if (okr) out.push(h(RouterLink, { to: okr, class: 'tw-link', 'data-test': `okr27-team-okr-${r.user.id}` }, () => $t('okr27.team.view_okr')))
      // 0.8.14 OKR-19「上周结算」: 看得到这个人 OKR 的人(ADMIN / 主管)才有
      if (r.can?.viewOkr && p.data?.mode !== 'PROJECT') {
        out.push(h('button', { type: 'button', class: 'tw-link tw-link-btn', 'data-test': `okr27-team-card-${r.user.id}-btn`, onClick: () => emit('settlement', r) }, $t('okr27.card.team_btn')))
      }
      const proxy = proxyYearLink(r)
      if (proxy) out.push(h(RouterLink, { to: proxy, class: 'tw-link', 'data-test': `okr27-team-proxy-${r.user.id}` }, () => $t('okr27.team.proxy_year')))
      if (r.can?.confirmYear) {
        out.push(h(ElButton, { size, type: 'primary', plain: true, loading: p.busy === `confirm:${r.user.id}`, 'data-test': `okr27-team-confirm-${r.user.id}`, onClick: () => emit('confirm', r) }, () => $t('okr27.team.confirm_year')))
      }
      const rs = remindState(r)
      if (rs.show) {
        out.push(h(ElButton, { size, type: 'warning', plain: true, disabled: rs.disabled, loading: p.busy === `remind:${r.user.id}`, 'data-test': `okr27-team-remind-${r.user.id}`, onClick: () => emit('remind', r) },
          () => (rs.recent ? $t('okr27.team.reminded') : $t('okr27.team.remind'))))
      }
      return h('span', { class: 'tw-acts-in' }, out)
    }
  }
})

function go(patch) {
  const q = { ...route.query, ...patch }
  for (const k of Object.keys(q)) if (q[k] === '' || q[k] == null || q[k] === false) delete q[k]
  for (const k of ['onlyUnsubmitted', 'unplannedOver']) if (q[k] === true) q[k] = '1'
  router.replace({ query: q })
}
function shift(d) { go({ week: shiftKey(weekKeyNow.value, d) }) }
function setFilter(patch) { go(patch) }

// 0.8.16 OKR-23「交付价值」列: 这一周每人的价值; 只返回看得见的人(本人 / 主管评分范围 / ADMIN), 一个都没有就不显示这一列
const valueRows = ref({})
const showValue = computed(() => Object.keys(valueRows.value).length > 0)
function loadValues() {
  const ids = (data.value?.rows || []).map(r => r.user.id)
  valueRows.value = {}
  if (!ids.length) return
  const wk = weekKeyNow.value
  fde.okr27.teamValue(wk, ids).then((v) => { if (wk === weekKeyNow.value) valueRows.value = v.rows || {} }).catch(() => { valueRows.value = {} })
}

async function load() {
  loading.value = true
  loadError.value = ''
  forbidden.value = false
  try {
    data.value = await fde.okr27.teamWeek(teamParams(weekKeyNow.value, filters.value))
    loadValues()
  } catch (e) {
    data.value = null
    if (isForbidden(e)) forbidden.value = true
    else loadError.value = e.message
  } finally { loading.value = false }
}

const cardOpen = ref(false)
const cardRow = ref(null)
const cardWeek = computed(() => shiftKey(weekKeyNow.value, -1))
function openCard(r) { cardRow.value = r; cardOpen.value = true }

function openPerson(r) {
  const to = personWeekLink(r, data.value)
  router.push({ ...to, query: { ...to.query, from: 'team' } })
}

async function remind(r) {
  busy.value = `remind:${r.user.id}`
  try {
    const x = await fde.okr27.remind(weekKeyNow.value, r.user.id)
    r.remindedAt = x.remindedAt
    ElMessage.success($t('okr27.team.remind_ok', { p0: r.user.name }))
  } catch (e) {
    if (e.code === REMIND_TOO_SOON) {
      r.remindedAt = e.data?.data?.lastAt || new Date().toISOString()
      ElMessage.warning(e.message)
    } else ElMessage.error(e.message)
  } finally { busy.value = '' }
}

async function confirmYear(r) {
  busy.value = `confirm:${r.user.id}`
  try {
    await fde.okr27.confirm(r.year.period, r.user.id)
    ElMessage.success($t('okr27.team.confirm_ok', { p0: r.user.name }))
    await load()
  } catch (e) { ElMessage.error(e.message) } finally { busy.value = '' }
}

watch(() => [weekKeyNow.value, filters.value.team, filters.value.project, filters.value.onlyUnsubmitted, filters.value.unplannedOver], load)
onMounted(load)

defineExpose({ data, valueRows, showValue, forbidden, load, remind, confirmYear, openPerson, openCard, cardOpen, cardRow, cardWeek })
</script>

<style scoped>
.tw { max-width: 1180px; margin: 0 auto; padding: 16px; box-sizing: border-box; }
.tw-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px; flex-wrap: wrap; }
.tw-head-text { min-width: 0; }
.tw-title { margin: 0; font-size: 20px; }
.tw-sub { margin: 4px 0 0; font-size: 13px; color: var(--el-text-color-secondary); }
.tw-links { display: flex; gap: 16px; flex-wrap: wrap; align-items: center; font-size: 13px; }
.tw-links a { color: var(--el-color-primary); text-decoration: none; padding: 6px 0; }
.tw-nav { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.tw-arrow { width: 36px; height: 36px; border: 1px solid var(--el-border-color); border-radius: 8px; background: var(--el-bg-color); cursor: pointer; font-size: 18px; }
.tw-arrow:disabled { opacity: .35; cursor: not-allowed; }
.tw-week { display: flex; flex-direction: column; align-items: center; min-width: 120px; }
.tw-range { font-size: 12px; color: var(--el-text-color-secondary); }
.tw-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; margin-bottom: 12px; }
.tw-sel { width: 200px; }
.tw-bar { margin: 0 0 10px; padding: 8px 12px; border-radius: 8px; font-size: 13px; }
.tw-bar.is-info { background: var(--el-color-primary-light-9); color: var(--el-color-primary-dark-2); }
.tw-bar.is-danger { background: var(--el-color-danger-light-9); color: var(--el-color-danger); }
.tw-sum { list-style: none; margin: 0 0 12px; padding: 0; display: grid; grid-template-columns: repeat(5, 1fr); gap: 10px; }
.tw-sum li { border: 1px solid var(--el-border-color-lighter); border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 2px; background: var(--el-bg-color); }
.tw-sum b { font-size: 20px; font-variant-numeric: tabular-nums; }
.tw-sum span { font-size: 12px; color: var(--el-text-color-secondary); }
.tw-sum li.hot b { color: var(--el-color-danger); }
.tw-empty { text-align: center; color: var(--el-text-color-secondary); padding: 32px 0; border: 1px dashed var(--el-border-color); border-radius: 10px; }
.tw-table { width: 100%; border-collapse: collapse; font-size: 13px; background: var(--el-bg-color); }
.tw-table th, .tw-table td { border-bottom: 1px solid var(--el-border-color-lighter); padding: 10px 8px; text-align: left; vertical-align: middle; }
.tw-table th { color: var(--el-text-color-secondary); font-weight: 500; font-size: 12px; white-space: nowrap; }
.tw-table .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.tw-row { cursor: pointer; }
.tw-row:hover { background: var(--el-fill-color-lighter); }
.tw-who { display: flex; align-items: center; gap: 8px; min-width: 120px; }
.tw-name { font-weight: 500; word-break: break-word; }
.tw-dim { display: block; font-size: 11px; color: var(--el-text-color-secondary); }
.is-high { color: var(--el-color-warning-dark-2); font-weight: 600; }
.tw-acts { text-align: right; white-space: nowrap; cursor: default; }
.tw-acts-h { width: 1%; }
:deep(.tw-acts-in) { display: inline-flex; gap: 8px; align-items: center; flex-wrap: wrap; justify-content: flex-end; }
:deep(.tw-acts-in .el-button + .el-button) { margin-left: 0; }
:deep(.tw-link) { color: var(--el-color-primary); text-decoration: none; font-size: 13px; }
:deep(.tw-link-btn) { border: none; background: transparent; cursor: pointer; padding: 0; font-family: inherit; }
.tw-cards { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.tw-card { border: 1px solid var(--el-border-color-lighter); border-radius: 10px; padding: 12px; background: var(--el-bg-color); }
.tw-card-head { width: 100%; display: flex; align-items: center; gap: 8px; border: none; background: transparent; padding: 0; min-height: 44px; cursor: pointer; text-align: left; font-size: 14px; color: var(--el-text-color-primary); }
.tw-card-head .tw-name { flex: 1; min-width: 0; }
.tw-caret { color: var(--el-text-color-secondary); font-size: 18px; }
.tw-dl { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px 10px; margin: 8px 0 0; font-size: 13px; }
.tw-dl dt { color: var(--el-text-color-secondary); font-size: 12px; }
.tw-dl dd { margin: 0; font-variant-numeric: tabular-nums; }
.tw-dl-wide { grid-column: 1 / -1; }
.tw-value { white-space: normal; max-width: 220px; }
.tw-card-acts { margin-top: 10px; }
.tw-card-acts :deep(.tw-acts-in) { justify-content: flex-start; }
.tw-card-acts :deep(.el-button) { min-height: 44px; }
.tw-card-acts :deep(.tw-link) { display: inline-flex; align-items: center; min-height: 44px; }
.tw-foot { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 10px; }
.tw-403 { text-align: center; padding: 64px 16px; display: flex; flex-direction: column; align-items: center; gap: 8px; }
.tw-403-code { font-size: 48px; color: var(--el-text-color-placeholder); }
.tw-403 p { margin: 0; font-size: 15px; }
.tw-403 a { color: var(--el-color-primary); text-decoration: none; font-size: 13px; }
@media (max-width: 767px) {
  .tw { padding: 12px; }
  .tw-arrow { width: 44px; height: 44px; }
  .tw-week { flex: 1; min-width: 0; }
  .tw-sum { grid-template-columns: repeat(3, 1fr); }
  .tw-sel { width: 100%; }
  .tw-filters :deep(.el-checkbox) { min-height: 44px; }
  .tw-links a { min-height: 44px; display: inline-flex; align-items: center; }
}
</style>
