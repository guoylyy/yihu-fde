<template>
  <!-- 0.8.11「我的 OKR」(OKR-14): 年 → 季 → 月 → 周 四层树, 默认展开当年 / 当季 / 当月。
       每层 O / KR 带进度条(数字来自后端自动计算, OKR-12), 旁边灰字「时间已过 x%」; 落后 0–20 个百分点黄、> 20 红。
       KR 右侧「明细」→ 抽屉(功能 · 工时 · 周规划)。年度目标没确认 → 顶部黄条「年度目标待主管确认」。员工改不了这些数字
       0.8.15: 右上「导出」个人年度(OKR-22); 链接多「对齐 →」(OKR-21)
       0.8.16: 顶部「交付价值」全年 + 本月, 每条 KR 下「交付价值」(OKR-23, 只对本人 / 主管 / ADMIN) -->
  <div class="ot" v-loading="loading" data-test="okr27-tree-page">
    <header class="ot-head">
      <div class="ot-head-text">
        <h2 class="ot-title">{{ $t('okr27.tree.title') }}</h2>
        <p class="ot-subtitle">{{ $t('okr27.tree.subtitle') }}</p>
      </div>
      <nav class="ot-links">
        <router-link to="/admin/okr/week" data-test="okr27-tree-week-link">{{ $t('okr27.week.menu') }} →</router-link>
        <router-link to="/admin/okr/goals" data-test="okr27-tree-goals-link">{{ $t('okr27.menu') }} →</router-link>
        <router-link :to="{ path: '/admin/okr/align', query: { year } }" data-test="okr27-tree-align-link">{{ $t('okr27.align.menu') }} →</router-link>
        <Okr27ExportButton v-if="data" :scopes="PAGE_SCOPES.tree" :year="year" :user-id="ownerQuery" />
      </nav>
    </header>

    <div class="ot-nav">
      <button type="button" class="ot-arrow" :aria-label="$t('okr27.tree.prev_year')" :disabled="year <= minYear" data-test="okr27-tree-prev" @click="go({ year: year - 1 })">‹</button>
      <strong class="ot-year" data-test="okr27-tree-year">{{ $t('okr27.tree.year_label', { p0: year }) }}</strong>
      <button type="button" class="ot-arrow" :aria-label="$t('okr27.tree.next_year')" data-test="okr27-tree-next" @click="go({ year: year + 1 })">›</button>
    </div>

    <p v-if="loadError" class="ot-bar is-danger" role="alert" data-test="okr27-tree-error">{{ loadError }}</p>

    <template v-if="data">
      <div v-if="!isMine" class="ot-bar" data-test="okr27-tree-viewing">
        {{ $t('okr27.tree.viewing', { p0: data.owner?.name }) }}
        <button type="button" class="ot-link" @click="go({ userId: '' })">{{ $t('okr27.back_mine') }}</button>
      </div>
      <p v-if="data.banner" class="ot-bar is-warn" data-test="okr27-tree-banner">
        {{ $t(`okr27.tree.banner.${data.banner}`) }}
        <router-link :to="goalLink(data.tree, ownerQuery)" class="ot-link">{{ $t('okr27.tree.go_goals') }}</router-link>
      </p>

      <!-- 0.8.16 OKR-23 交付价值: 全年 + 本月(只对本人 / 主管 / ADMIN 返回, 否则整块不显示) -->
      <div v-if="valueSum" class="ot-value" data-test="okr27-tree-value">
        <b class="ot-value-k">{{ $t('okr27.value.title') }}</b>
        <el-tag size="small" effect="plain">{{ $t(`okr27.value.name_${valueSum.method}`) }}</el-tag>
        <span class="ot-value-i"><small class="ot-dim">{{ $t('okr27.value.summary_year', { p0: year }) }}</small> <Okr27ValueCell :value="valueSum.year" test-id="okr27-tree-value-year" /></span>
        <span v-if="valueSum.month" class="ot-value-i"><small class="ot-dim">{{ $t('okr27.value.summary_month', { p0: valueSum.monthKey }) }}</small> <Okr27ValueCell :value="valueSum.month" test-id="okr27-tree-value-month" /></span>
      </div>

      <!-- 年 -->
      <section class="ot-node ot-root" data-test="okr27-tree-year-node">
        <div class="ot-node-head" :class="{ 'is-current': data.tree.current }">
          <button type="button" class="ot-toggle" :aria-expanded="isOpen(data.tree)" :data-test="`okr27-tree-toggle-${data.tree.key}`" @click="toggle(data.tree)">
            <span class="ot-caret">{{ isOpen(data.tree) ? '▾' : '▸' }}</span>
            <b>{{ periodLabel(data.tree, $t) }}</b>
            <span v-if="data.tree.settledAt" class="ot-lock">🔒 {{ settledLabel(data.tree, $t) }}</span>
          </button>
          <Okr27TreeBar :progress="data.tree.progress" :tone="data.tree.tone || ''" :time="data.tree.timeProgress" :test-id="`okr27-tree-bar-${data.tree.key}`" />
        </div>
        <div v-if="isOpen(data.tree)" class="ot-body">
          <Okr27TreeObjectives :node="data.tree" :owner-query="ownerQuery" :can="data.can" :values="valueData?.byKr || null" @detail="openDetail" @note="openNote" @review="openReview" />

          <!-- 季 -->
          <section v-for="q in data.tree.children" :key="q.key" class="ot-node" :data-test="`okr27-tree-node-${q.key}`">
            <div class="ot-node-head" :class="{ 'is-current': q.current }">
              <button type="button" class="ot-toggle" :aria-expanded="isOpen(q)" :data-test="`okr27-tree-toggle-${q.key}`" @click="toggle(q)">
                <span class="ot-caret">{{ isOpen(q) ? '▾' : '▸' }}</span>
                <b>{{ periodLabel(q, $t) }}</b>
                <span v-if="q.settledAt" class="ot-lock" :data-test="`okr27-tree-settled-${q.key}`">🔒 {{ settledLabel(q, $t) }}</span>
              </button>
              <Okr27TreeBar :progress="q.progress" :tone="q.tone || ''" :time="q.timeProgress" :test-id="`okr27-tree-bar-${q.key}`" />
            </div>
            <div v-if="isOpen(q)" class="ot-body">
              <Okr27TreeObjectives :node="q" :owner-query="ownerQuery" :can="data.can" :values="valueData?.byKr || null" @detail="openDetail" @note="openNote" @review="openReview" />

              <!-- 月 -->
              <section v-for="mo in q.children" :key="mo.key" class="ot-node" :data-test="`okr27-tree-node-${mo.key}`">
                <div class="ot-node-head" :class="{ 'is-current': mo.current }">
                  <button type="button" class="ot-toggle" :aria-expanded="isOpen(mo)" :data-test="`okr27-tree-toggle-${mo.key}`" @click="toggle(mo)">
                    <span class="ot-caret">{{ isOpen(mo) ? '▾' : '▸' }}</span>
                    <b>{{ periodLabel(mo, $t) }}</b>
                    <span v-if="mo.settledAt" class="ot-lock" :data-test="`okr27-tree-settled-${mo.key}`">🔒 {{ settledLabel(mo, $t) }}</span>
                  </button>
                  <Okr27TreeBar :progress="mo.progress" :tone="mo.tone || ''" :time="mo.timeProgress" :test-id="`okr27-tree-bar-${mo.key}`" />
                </div>
                <div v-if="isOpen(mo)" class="ot-body">
                  <Okr27TreeObjectives :node="mo" :owner-query="ownerQuery" :can="data.can" :values="valueData?.byKr || null" @detail="openDetail" @note="openNote" @review="openReview" />

                  <!-- 周 -->
                  <ul v-if="mo.weeks?.length" class="ot-weeks" :data-test="`okr27-tree-weeks-${mo.key}`">
                    <li v-for="w in mo.weeks" :key="w.key" class="ot-week" :class="{ 'is-current': w.current }">
                      <router-link :to="weekLink(w, ownerQuery)" class="ot-week-link" :data-test="`okr27-tree-week-${w.key}`">
                        <b>{{ w.key.slice(5) }}</b>
                        <span class="ot-dim">{{ w.start.slice(5) }}~{{ w.end.slice(5) }}</span>
                        <el-tag size="small" :type="PLAN_STATUS_TONE[w.status]" effect="plain">{{ $t(`okr27.week.status.${w.status}`) }}</el-tag>
                        <span class="ot-week-h">{{ $t('okr27.tree.week_hours', { p0: w.plannedHours, p1: w.actualHours }) }}</span>
                      </router-link>
                    </li>
                  </ul>
                </div>
              </section>
            </div>
          </section>
        </div>
      </section>
    </template>

    <Okr27KrDrawer v-model="drawerOpen" :kr-id="drawerKr" :user-id="ownerQuery" :mobile="isMobile" />
    <!-- 0.8.14 OKR-17: 写备注(本人)/ 复核(主管) -->
    <Okr27KrNoteDialog v-model="noteOpen" :kr="actKr" :mobile="isMobile" @saved="load(true)" />
    <Okr27KrReviewDialog v-model="reviewOpen" :kr="actKr" :mobile="isMobile" @saved="load(true)" />
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { useIsMobile } from '@/composables/useResponsive.js'
import Okr27KrDrawer from '@/components/okr/Okr27KrDrawer.vue'
import Okr27TreeBar from '@/components/okr/Okr27TreeBar.vue'
import Okr27TreeObjectives from '@/components/okr/Okr27TreeObjectives.vue'
import Okr27KrNoteDialog from '@/components/okr/Okr27KrNoteDialog.vue'
import Okr27KrReviewDialog from '@/components/okr/Okr27KrReviewDialog.vue'
import Okr27ExportButton from '@/components/okr/Okr27ExportButton.vue'
import Okr27ValueCell from '@/components/okr/Okr27ValueCell.vue'
import { PAGE_SCOPES } from './okr27P1b.js'
import { valueSummary } from './okr27P2.js'
import { currentUser } from './okrPeople.js'
import { PLAN_STATUS_TONE, START_DATE } from './okr27Week.js'
import { defaultExpanded, periodLabel, settledLabel, weekLink, goalLink } from './okr27Tree.js'

const route = useRoute()
const router = useRouter()
const isMobile = useIsMobile()
const me = currentUser()
const minYear = Number(START_DATE.slice(0, 4))

const shYear = () => Number(new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 4))
const year = computed(() => {
  const y = Number(route.query.year)
  return Number.isInteger(y) && y >= 2000 && y <= 2999 ? y : Math.max(shYear(), minYear)
})
const userId = computed(() => String(route.query.userId || ''))
const isMine = computed(() => !userId.value || userId.value === String(me.id || ''))
const ownerQuery = computed(() => (isMine.value ? '' : userId.value))

const loading = ref(false)
const loadError = ref('')
const data = ref(null)
const open = ref(new Set())
const drawerOpen = ref(false)
const drawerKr = ref('')

function go(patch) {
  const q = { ...route.query, ...patch }
  for (const k of Object.keys(q)) if (q[k] === '' || q[k] == null) delete q[k]
  router.replace({ query: q })
}
const isOpen = n => open.value.has(n.key)
function toggle(n) {
  const s = new Set(open.value)
  if (s.has(n.key)) s.delete(n.key)
  else s.add(n.key)
  open.value = s
}
function openDetail(kr) {
  drawerKr.value = String(kr.id)
  drawerOpen.value = true
}
const noteOpen = ref(false)
const reviewOpen = ref(false)
const actKr = ref(null)
function openNote(kr) { actKr.value = kr; noteOpen.value = true }
function openReview(kr) { actKr.value = kr; reviewOpen.value = true }

// 0.8.16 OKR-23: 交付价值(没权限 403 → 不显示; 不挡树)
const valueData = ref(null)
const shMonth = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7)
const valueSum = computed(() => valueSummary(valueData.value, shMonth()))
function loadValue() {
  valueData.value = null
  fde.okr27.value({ year: year.value, userId: isMine.value ? undefined : userId.value }).then((v) => { valueData.value = v }).catch(() => { valueData.value = null })
}

async function load(keepOpen) {
  loading.value = true
  loadError.value = ''
  if (!keepOpen) loadValue()
  try {
    data.value = await fde.okr27.tree(year.value, isMine.value ? undefined : userId.value)
    // 写完备注 / 复核后重载: 保留展开状态
    if (!(keepOpen && open.value.size)) open.value = defaultExpanded(data.value.tree)
  } catch (e) {
    data.value = null
    loadError.value = e.message
  } finally { loading.value = false }
}

watch(() => [year.value, userId.value], () => load(false))
onMounted(() => load(false))

defineExpose({ data, valueData, open, load, drawerOpen, drawerKr, openDetail, toggle, noteOpen, reviewOpen, actKr, openNote, openReview })
</script>

<style scoped>
.ot { max-width: 1080px; margin: 0 auto; padding: 16px; box-sizing: border-box; }
.ot-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px; flex-wrap: wrap; }
.ot-head-text { min-width: 0; }
.ot-title { margin: 0; font-size: 20px; }
.ot-subtitle { margin: 4px 0 0; font-size: 13px; color: var(--el-text-color-secondary); }
.ot-links { display: flex; gap: 16px; flex-wrap: wrap; align-items: center; font-size: 13px; }
.ot-links a { color: var(--el-color-primary); text-decoration: none; padding: 6px 0; }
.ot-nav { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
.ot-arrow { width: 36px; height: 36px; border: 1px solid var(--el-border-color); border-radius: 8px; background: var(--el-bg-color); cursor: pointer; font-size: 18px; }
.ot-arrow:disabled { opacity: .35; cursor: not-allowed; }
.ot-year { min-width: 90px; text-align: center; }
.ot-bar { margin: 0 0 10px; padding: 8px 12px; border-radius: 8px; background: var(--el-fill-color-light); font-size: 13px; line-height: 1.5; }
.ot-bar.is-warn { background: var(--el-color-warning-light-9); color: var(--el-color-warning-dark-2); }
.ot-bar.is-danger { background: var(--el-color-danger-light-9); color: var(--el-color-danger); }
.ot-link { border: none; background: transparent; color: var(--el-color-primary); cursor: pointer; padding: 0 4px; font-size: 13px; text-decoration: none; }
.ot-value { display: flex; align-items: baseline; gap: 6px 12px; flex-wrap: wrap; margin: 0 0 10px; padding: 8px 12px; border-radius: 8px; background: var(--el-fill-color-lighter); font-size: 13px; }
.ot-value-k { font-weight: 600; }
.ot-value-i { display: inline-flex; align-items: baseline; gap: 4px; min-width: 0; flex-wrap: wrap; }
.ot-node { border-left: 2px solid var(--el-border-color-lighter); padding-left: 10px; margin: 8px 0; }
.ot-root { border-left: none; padding-left: 0; }
.ot-node-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 6px 0; }
.ot-node-head.is-current b { color: var(--el-color-primary); }
.ot-toggle { display: inline-flex; align-items: center; gap: 6px; border: none; background: transparent; cursor: pointer; padding: 4px 0; font-size: 14px; color: var(--el-text-color-primary); min-height: 36px; }
.ot-caret { width: 14px; color: var(--el-text-color-secondary); }
.ot-lock { font-size: 12px; color: var(--el-text-color-secondary); font-weight: 400; }
.ot-body { padding-left: 4px; }
.ot-dim { color: var(--el-text-color-secondary); font-size: 12px; }
.ot-weeks { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.ot-week-link { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 6px 10px; border-radius: 8px; background: var(--el-fill-color-lighter); color: var(--el-text-color-primary); text-decoration: none; font-size: 13px; }
.ot-week.is-current .ot-week-link { outline: 1px solid var(--el-color-primary-light-5); }
.ot-week-h { margin-left: auto; font-variant-numeric: tabular-nums; }
@media (max-width: 767px) {
  .ot { padding: 12px; }
  .ot-arrow { width: 44px; height: 44px; }
  .ot-links a { min-height: 44px; display: inline-flex; align-items: center; }
  .ot-node-head { gap: 4px; }
  .ot-toggle { min-height: 44px; }
  .ot-week-link { min-height: 44px; }
  .ot-node { padding-left: 6px; }
}
</style>
