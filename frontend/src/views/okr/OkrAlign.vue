<template>
  <!-- 0.8.15 OKR-21「OKR → 对齐」: 可展开的树 公司 O → 部门 O → 个人 O, 每个节点 达成 % + 投入 h(上级 = 子节点之和)。
       点个人节点跳他的 OKR 树(受 0.8.13 团队权限约束: 看不了的人只显示「1 人」, 不能点)。
       ADMIN「新建公司 O」, 部门负责人「新建部门 O」; 不对齐的个人 O 不出现在这里(在「OKR 目标 → 年度」里选「对齐到」) -->
  <div class="al" v-loading="loading" data-test="okr27-align-page">
    <header class="al-head">
      <div class="al-head-text">
        <h2 class="al-title">{{ $t('okr27.align.title') }}</h2>
        <p class="al-sub">{{ $t('okr27.align.subtitle') }}</p>
      </div>
      <nav class="al-links">
        <router-link to="/admin/okr/week">{{ $t('okr27.week.menu') }} →</router-link>
        <router-link :to="{ path: '/admin/okr/tree', query: { year } }">{{ $t('okr27.tree.menu') }} →</router-link>
      </nav>
    </header>

    <div class="al-nav">
      <button type="button" class="al-arrow" :aria-label="$t('okr27.tree.prev_year')" data-test="okr27-align-prev" @click="go(year - 1)">‹</button>
      <strong data-test="okr27-align-year">{{ year }}</strong>
      <button type="button" class="al-arrow" :aria-label="$t('okr27.tree.next_year')" data-test="okr27-align-next" @click="go(year + 1)">›</button>
      <span class="al-acts">
        <el-button v-if="data?.can?.createCompany" size="small" type="primary" data-test="okr27-align-new-company" @click="openNew('COMPANY')">{{ $t('okr27.align.new_COMPANY') }}</el-button>
        <el-button v-if="data?.can?.createDept" size="small" data-test="okr27-align-new-dept" @click="openNew('DEPT')">{{ $t('okr27.align.new_DEPT') }}</el-button>
      </span>
    </div>

    <p v-if="loadError" class="al-bar is-danger" role="alert" data-test="okr27-align-error">{{ loadError }}</p>
    <p class="al-bar" data-test="okr27-align-hint">{{ $t('okr27.align.not_aligned_hint') }}</p>

    <template v-if="data">
      <ul class="al-sum" data-test="okr27-align-summary">
        <li><b>{{ data.summary.companies }}</b><span>{{ $t('okr27.align.level.COMPANY') }}</span></li>
        <li><b>{{ data.summary.depts }}</b><span>{{ $t('okr27.align.level.DEPT') }}</span></li>
        <li><b>{{ data.summary.people }}</b><span>{{ $t('okr27.align.sum_people') }}</span></li>
        <li><b>{{ fmtHours(data.summary.hours) }}</b><span>{{ $t('okr27.align.col_hours') }}</span></li>
      </ul>
      <p v-if="!data.roots.length" class="al-empty" data-test="okr27-align-empty">{{ $t('okr27.align.empty') }}</p>
      <ul v-else class="al-tree" data-test="okr27-align-tree">
        <li v-for="r in rows" :key="r.node.id" class="al-row" :class="[`is-${r.node.type}`, { 'is-hidden': !r.node.visible }]" :style="{ '--depth': r.depth }" :data-test="`okr27-align-node-${r.node.id}`">
          <button v-if="r.hasKids" type="button" class="al-tog" :aria-expanded="r.open" :data-test="`okr27-align-toggle-${r.node.id}`" @click="toggle(r.node.id)">{{ r.open ? '▾' : '▸' }}</button>
          <span v-else class="al-tog is-leaf" />
          <el-tag size="small" :type="TYPE_TAG[r.node.type]" effect="plain" class="al-type">{{ $t(`okr27.align.level.${r.node.type}`) }}</el-tag>
          <span class="al-name">
            <router-link v-if="r.node.type === 'PERSON' && r.node.link" :to="r.node.link" class="al-link" :data-test="`okr27-align-person-${r.node.id}`">{{ nodeLabel(r.node) }}</router-link>
            <span v-else>{{ nodeLabel(r.node) }}</span>
            <small v-if="r.node.team?.name" class="al-team">{{ r.node.team.name }}</small>
            <small v-if="r.node.type !== 'PERSON'" class="al-team">{{ $t('okr27.align.people', { p0: r.node.people }) }}</small>
          </span>
          <span class="al-num is-pct" :data-test="`okr27-align-progress-${r.node.id}`">{{ fmtPct(r.node.progress) }}</span>
          <span class="al-num" :data-test="`okr27-align-hours-${r.node.id}`">{{ fmtHours(r.node.hours) }}</span>
          <span v-if="r.node.type !== 'PERSON' && goalOf(r.node.id)?.can?.edit" class="al-ops">
            <button type="button" class="al-op" :data-test="`okr27-align-edit-${r.node.id}`" @click="openEdit(goalOf(r.node.id))">{{ $t('okr27.edit') }}</button>
            <button type="button" class="al-op is-danger" :data-test="`okr27-align-del-${r.node.id}`" @click="remove(goalOf(r.node.id))">{{ $t('okr27.remove') }}</button>
          </span>
        </li>
      </ul>
      <p class="al-legend">{{ $t('okr27.align.legend') }}</p>
    </template>

    <Okr27AlignGoalDialog v-model="dlgOpen" :year="year" :goal="dlgGoal" :level="dlgLevel" :can="data?.can || {}" :teams="data?.teams || []" :companies="companies" @saved="load" />
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import Okr27AlignGoalDialog from '@/components/okr/Okr27AlignGoalDialog.vue'
import { flattenTree, defaultOpen, nodeLabel, fmtPct, fmtHours } from './okr27P1b.js'

const TYPE_TAG = { COMPANY: 'danger', DEPT: 'warning', PERSON: 'info' }
const route = useRoute()
const router = useRouter()
const year = computed(() => {
  const y = Number(route.query.year)
  return Number.isInteger(y) && y >= 2000 && y <= 2999 ? y : Math.max(new Date().getFullYear(), 2027)
})
const loading = ref(false)
const loadError = ref('')
const data = ref(null)
const goals = ref([])
const open = ref(new Set())
const rows = computed(() => flattenTree(data.value?.roots || [], open.value))
const companies = computed(() => goals.value.filter(g => g.level === 'COMPANY'))
const goalOf = id => goals.value.find(g => g.id === id)
const dlgOpen = ref(false)
const dlgGoal = ref(null)
const dlgLevel = ref('COMPANY')

function go(y) { router.replace({ query: { ...route.query, year: String(y) } }) }
function toggle(id) {
  const s = new Set(open.value)
  if (s.has(id)) s.delete(id); else s.add(id)
  open.value = s
}
function openNew(level) { dlgGoal.value = null; dlgLevel.value = level; dlgOpen.value = true }
function openEdit(g) { dlgGoal.value = g; dlgOpen.value = true }

async function remove(g) {
  try {
    await ElMessageBox.confirm($t('okr27.align.delete_confirm', { p0: g.title }), $t('okr27.remove'), { type: 'warning' })
  } catch { return }
  try {
    await fde.okr27.deleteAlignGoal(g.id)
    ElMessage.success($t('okr27.align.deleted'))
    await load()
  } catch (e) { ElMessage.error(e.message) }
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const [t, g] = await Promise.all([fde.okr27.alignTree(year.value), fde.okr27.alignGoals(year.value)])
    data.value = t
    goals.value = g.goals
    open.value = defaultOpen(t.roots)
  } catch (e) {
    data.value = null
    loadError.value = e.message
  } finally {
    loading.value = false
  }
}
onMounted(load)
watch(year, load)
</script>

<style scoped>
.al { padding: 16px; max-width: 1100px; margin: 0 auto; }
.al-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 12px; }
.al-title { margin: 0; font-size: 20px; }
.al-sub { margin: 4px 0 0; color: var(--el-text-color-secondary); font-size: 13px; }
.al-links { display: flex; flex-wrap: wrap; gap: 12px; font-size: 13px; }
.al-nav { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 12px; }
.al-arrow { border: 1px solid var(--el-border-color); background: var(--el-bg-color); border-radius: 6px; width: 28px; height: 28px; cursor: pointer; }
.al-acts { margin-left: auto; display: flex; flex-wrap: wrap; gap: 6px; }
.al-bar { margin: 0 0 10px; padding: 8px 12px; border-radius: 8px; background: var(--el-fill-color-light); font-size: 13px; color: var(--el-text-color-secondary); }
.al-bar.is-danger { background: var(--el-color-danger-light-9); color: var(--el-color-danger); }
.al-sum { list-style: none; margin: 0 0 12px; padding: 0; display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
.al-sum li { border: 1px solid var(--el-border-color-lighter); border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 2px; }
.al-sum b { font-size: 18px; }
.al-sum span { font-size: 12px; color: var(--el-text-color-secondary); }
.al-empty { color: var(--el-text-color-secondary); text-align: center; padding: 32px 0; }
.al-tree { list-style: none; margin: 0; padding: 0; border: 1px solid var(--el-border-color-lighter); border-radius: 10px; overflow: hidden; }
.al-row { display: flex; align-items: center; gap: 8px; padding: 8px 12px 8px calc(12px + var(--depth) * 20px); border-top: 1px solid var(--el-border-color-lighter); font-size: 14px; flex-wrap: wrap; }
.al-row:first-child { border-top: none; }
.al-row.is-COMPANY { background: var(--el-fill-color-lighter); font-weight: 600; }
.al-row.is-hidden .al-name { color: var(--el-text-color-placeholder); }
.al-tog { border: none; background: transparent; cursor: pointer; width: 18px; padding: 0; color: var(--el-text-color-secondary); }
.al-tog.is-leaf { display: inline-block; }
.al-type { flex: none; }
.al-name { flex: 1 1 160px; min-width: 0; overflow-wrap: anywhere; display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; }
.al-team { color: var(--el-text-color-secondary); font-weight: normal; font-size: 12px; }
.al-link { color: var(--el-color-primary); }
.al-num { flex: none; width: 64px; text-align: right; font-variant-numeric: tabular-nums; }
.al-ops { flex: none; display: flex; gap: 4px; }
.al-op { border: none; background: transparent; color: var(--el-color-primary); cursor: pointer; font-size: 12px; padding: 0 4px; }
.al-op.is-danger { color: var(--el-color-danger); }
.al-legend { margin: 8px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
@media (max-width: 767px) {
  .al { padding: 12px; }
  .al-sum { grid-template-columns: repeat(2, 1fr); }
  .al-row { padding-left: calc(8px + var(--depth) * 12px); padding-right: 8px; }
  /* 手机: 名字占满第一行, 达成 % / 工时 / 操作统一排第二行(和类型标签左对齐) */
  .al-name { flex-basis: calc(100% - 110px); }
  .al-num { width: auto; min-width: 48px; text-align: left; font-size: 13px; }
  .al-num.is-pct { margin-left: 26px; }
  .al-ops { margin-left: auto; }
}
</style>
