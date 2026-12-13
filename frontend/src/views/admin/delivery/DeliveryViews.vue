<template>
  <div class="dv" data-test="delivery-views">
    <!-- 顶栏: 今日 / 本周 / 本月 + 区间翻页 + (外部筛选插槽) + 本月右上「导出清单」 -->
    <div class="dv-bar">
      <div class="dv-tabs" role="tablist">
        <button
          v-for="t in DELIVERY_TABS" :key="t" type="button" role="tab" class="dv-tab" :class="{ active: tab === t }"
          :aria-selected="tab === t" :data-test="`dv-tab-${t}`" @click="setTab(t)"
        >{{ $t(`delivery.tab.${t}`) }}</button>
      </div>
      <div class="dv-period">
        <el-button :icon="ArrowLeft" circle size="small" data-test="dv-prev" :aria-label="$t('delivery.prev')" @click="shift(-1)" />
        <span class="dv-period-label" data-test="dv-period">{{ periodLabel(tab, key) }}</span>
        <el-button :icon="ArrowRight" circle size="small" data-test="dv-next" :aria-label="$t('delivery.next')" :disabled="atCurrent" @click="shift(1)" />
        <el-button v-if="!atCurrent" link type="primary" size="small" @click="resetKey">{{ $t(`delivery.back.${tab}`) }}</el-button>
      </div>
      <slot name="filters" />
      <el-dropdown v-if="tab === 'month'" trigger="click" class="dv-export" @command="doExport">
        <el-button type="primary" :icon="Download" :loading="exporting" data-test="dv-export">{{ $t('delivery.export') }}</el-button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="csv" data-test="dv-export-csv">{{ $t('delivery.export_csv') }}</el-dropdown-item>
            <el-dropdown-item command="md" data-test="dv-export-md">{{ $t('delivery.export_md') }}</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </div>

    <div v-loading="loading" class="dv-body">
      <el-alert v-if="error" type="error" :closable="false" show-icon :title="error" class="dv-error" />

      <!-- ---------------- 今日 ---------------- -->
      <div v-if="tab === 'today' && data.today" class="dv-today" data-test="dv-today">
        <section v-for="sec in todaySections" :key="sec.key" class="dv-sec" :class="`dv-sec-${sec.key}`" :data-test="`dv-today-${sec.key}`">
          <h3 class="dv-sec-title">{{ $t(`delivery.today.${sec.key}`) }} <b class="dv-count">{{ sec.list.length }}</b></h3>
          <ul v-if="sec.list.length" class="dv-list">
            <li v-for="it in sec.list" :key="it.id" class="dv-item">
              <div class="dv-item-main">
                <router-link :to="`/admin/tasks?open=${it.id}`" class="dv-fn">
                  <span v-if="it.itemNo" class="dv-no">{{ it.itemNo }}</span>{{ it.name }}
                </router-link>
                <span class="dv-time">{{ fmtTime(it.time, { withDate: sec.key !== 'completed' }) }}</span>
              </div>
              <div v-if="sec.key === 'blocked' && it.reason" class="dv-reason">{{ it.reason }}</div>
              <div class="dv-item-meta">
                <router-link v-if="it.docId" :to="`/admin/requirement-docs/${it.docId}`" class="dv-doc">{{ it.docNo }} {{ it.docTitle }}</router-link>
                <span v-else class="dv-muted">{{ $t('delivery.no_doc') }}</span>
                <span class="dv-dot">·</span>
                <span>{{ it.assigneeName || $t('delivery.unassigned') }}</span>
                <template v-if="!projectId && it.projectName"><span class="dv-dot">·</span><span class="dv-muted">{{ it.projectName }}</span></template>
              </div>
            </li>
          </ul>
          <div v-else class="dv-empty">{{ $t(`delivery.today.empty_${sec.key}`) }}</div>
        </section>
      </div>

      <!-- ---------------- 本周 ---------------- -->
      <div v-else-if="tab === 'week' && data.week" class="dv-week" data-test="dv-week">
        <div class="dv-stats">
          <div class="dv-stat"><div class="dv-stat-num" data-test="dv-week-completed">{{ data.week.completedCount }}</div><div class="dv-stat-label">{{ $t('delivery.stat.completed') }}</div></div>
          <div class="dv-stat"><div class="dv-stat-num" data-test="dv-week-planned">{{ data.week.plannedCount }}</div><div class="dv-stat-label">{{ $t('delivery.stat.planned') }}</div></div>
          <div class="dv-stat"><div class="dv-stat-num">{{ data.week.plannedDoneCount }}</div><div class="dv-stat-label">{{ $t('delivery.stat.planned_done') }}</div></div>
        </div>

        <div class="dv-grid">
          <section class="dv-sec">
            <h3 class="dv-sec-title">{{ $t('delivery.by_assignee') }}</h3>
            <ul v-if="data.week.byAssignee.length" class="dv-bars">
              <li v-for="a in data.week.byAssignee" :key="a.userId || '-'" class="dv-bar-row">
                <span class="dv-bar-name">{{ a.name || $t('delivery.unassigned') }}</span>
                <span class="dv-bar-track"><span class="dv-bar-fill" :style="{ width: `${Math.round(a.count / maxAssignee * 100)}%` }" /></span>
                <b class="dv-bar-num">{{ a.count }}</b>
              </li>
            </ul>
            <div v-else class="dv-empty">{{ $t('delivery.no_completed_week') }}</div>
          </section>

          <section class="dv-sec" data-test="dv-week-unfinished">
            <h3 class="dv-sec-title">{{ $t('delivery.unfinished') }} <b class="dv-count">{{ data.week.unfinished.length }}</b></h3>
            <ul v-if="data.week.unfinished.length" class="dv-list">
              <li v-for="it in data.week.unfinished" :key="it.id" class="dv-item">
                <div class="dv-item-main">
                  <router-link :to="`/admin/tasks?open=${it.id}`" class="dv-fn"><span v-if="it.itemNo" class="dv-no">{{ it.itemNo }}</span>{{ it.name }}</router-link>
                  <el-tag size="small" :type="reasonTag(it.reasonCode)" effect="light" class="dv-tag">{{ $t(reasonKey(it.reasonCode)) }}</el-tag>
                  <el-tag v-if="it.overdue" size="small" type="danger" effect="plain" class="dv-tag">{{ $t('delivery.overdue') }}</el-tag>
                </div>
                <div v-if="it.note" class="dv-reason">{{ it.note }}</div>
                <div class="dv-item-meta">
                  <router-link v-if="it.docId" :to="`/admin/requirement-docs/${it.docId}`" class="dv-doc">{{ it.docNo }} {{ it.docTitle }}</router-link>
                  <span v-else class="dv-muted">{{ $t('delivery.no_doc') }}</span>
                  <span class="dv-dot">·</span><span>{{ it.assigneeName || $t('delivery.unassigned') }}</span>
                  <template v-if="it.dueDate"><span class="dv-dot">·</span><span>{{ $t('delivery.due', { d: it.dueDate }) }}</span></template>
                </div>
              </li>
            </ul>
            <div v-else class="dv-empty">{{ $t('delivery.no_unfinished') }}</div>
          </section>
        </div>

        <section class="dv-sec">
          <h3 class="dv-sec-title">{{ $t('delivery.completed_list') }} <b class="dv-count">{{ data.week.completed.length }}</b></h3>
          <ul v-if="data.week.completed.length" class="dv-list">
            <li v-for="it in data.week.completed" :key="it.id" class="dv-item">
              <div class="dv-item-main">
                <router-link :to="`/admin/tasks?open=${it.id}`" class="dv-fn"><span v-if="it.itemNo" class="dv-no">{{ it.itemNo }}</span>{{ it.name }}</router-link>
                <span class="dv-time">{{ fmtTime(it.time, { withDate: true }) }}</span>
              </div>
              <div class="dv-item-meta">
                <router-link v-if="it.docId" :to="`/admin/requirement-docs/${it.docId}`" class="dv-doc">{{ it.docNo }} {{ it.docTitle }}</router-link>
                <span v-else class="dv-muted">{{ $t('delivery.no_doc') }}</span>
                <span class="dv-dot">·</span><span>{{ it.assigneeName || $t('delivery.unassigned') }}</span>
              </div>
            </li>
          </ul>
          <div v-else class="dv-empty">{{ $t('delivery.no_completed_week') }}</div>
        </section>
      </div>

      <!-- ---------------- 本月 ---------------- -->
      <div v-else-if="tab === 'month' && data.month" class="dv-month" data-test="dv-month">
        <div class="dv-stats">
          <div class="dv-stat dv-stat-main"><div class="dv-stat-num" data-test="dv-month-rate">{{ rateText(data.month.completionRate) }}</div><div class="dv-stat-label">{{ $t('delivery.stat.rate') }}</div></div>
          <div class="dv-stat"><div class="dv-stat-num" data-test="dv-month-completed">{{ data.month.completedCount }}</div><div class="dv-stat-label">{{ $t('delivery.stat.completed') }}</div></div>
          <div class="dv-stat"><div class="dv-stat-num">{{ data.month.plannedCount }}</div><div class="dv-stat-label">{{ $t('delivery.stat.planned') }}</div></div>
          <div class="dv-stat"><div class="dv-stat-num">{{ data.month.delayed.length }}</div><div class="dv-stat-label">{{ $t('delivery.stat.delayed') }}</div></div>
        </div>

        <div class="dv-grid">
          <section class="dv-sec" data-test="dv-month-bydoc">
            <h3 class="dv-sec-title">{{ $t('delivery.by_doc') }}</h3>
            <ul v-if="data.month.byDoc.length" class="dv-docs">
              <li v-for="d in data.month.byDoc" :key="d.docId || 'none'" class="dv-doc-row">
                <div class="dv-doc-head">
                  <router-link v-if="d.docId" :to="`/admin/requirement-docs/${d.docId}`" class="dv-fn"><span class="dv-no">{{ d.docNo }}</span>{{ d.title }}</router-link>
                  <span v-else class="dv-muted">{{ $t('delivery.no_doc') }}</span>
                  <b class="dv-doc-num">{{ d.done }}/{{ d.total }}</b>
                </div>
                <div v-if="!projectId && d.projectName" class="dv-item-meta dv-muted">{{ d.projectName }}</div>
                <el-progress :percentage="docPercent(d)" :stroke-width="8" :show-text="false" :color="d.done === d.total ? '#2e7d4f' : '#d2521e'" />
              </li>
            </ul>
            <div v-else class="dv-empty">{{ $t('delivery.no_month_items') }}</div>
          </section>

          <section class="dv-sec" data-test="dv-month-delayed">
            <h3 class="dv-sec-title">{{ $t('delivery.delayed') }} <b class="dv-count">{{ data.month.delayed.length }}</b></h3>
            <ul v-if="data.month.delayed.length" class="dv-list">
              <li v-for="it in data.month.delayed" :key="it.id" class="dv-item">
                <div class="dv-item-main">
                  <router-link :to="`/admin/tasks?open=${it.id}`" class="dv-fn"><span v-if="it.itemNo" class="dv-no">{{ it.itemNo }}</span>{{ it.name }}</router-link>
                  <el-tag size="small" :type="it.delayType === 'LATE' ? 'warning' : 'danger'" effect="light" class="dv-tag">{{ $t(`delivery.delay.${it.delayType}`, { n: it.delayDays }) }}</el-tag>
                </div>
                <div class="dv-item-meta">
                  <span>{{ $t('delivery.due', { d: it.dueDate }) }}</span>
                  <span class="dv-dot">·</span><span>{{ it.assigneeName || $t('delivery.unassigned') }}</span>
                  <template v-if="it.docId"><span class="dv-dot">·</span><router-link :to="`/admin/requirement-docs/${it.docId}`" class="dv-doc">{{ it.docNo }}</router-link></template>
                </div>
              </li>
            </ul>
            <div v-else class="dv-empty">{{ $t('delivery.no_delayed') }}</div>
          </section>
        </div>

        <section class="dv-sec">
          <h3 class="dv-sec-title">{{ $t('delivery.completed_list') }} <b class="dv-count">{{ data.month.completed.length }}</b></h3>
          <ul v-if="data.month.completed.length" class="dv-list">
            <li v-for="it in data.month.completed" :key="it.id" class="dv-item">
              <div class="dv-item-main">
                <router-link :to="`/admin/tasks?open=${it.id}`" class="dv-fn"><span v-if="it.itemNo" class="dv-no">{{ it.itemNo }}</span>{{ it.name }}</router-link>
                <span class="dv-time">{{ fmtTime(it.time, { withDate: true }) }}</span>
              </div>
              <div class="dv-item-meta">
                <router-link v-if="it.docId" :to="`/admin/requirement-docs/${it.docId}`" class="dv-doc">{{ it.docNo }} {{ it.docTitle }}</router-link>
                <span v-else class="dv-muted">{{ $t('delivery.no_doc') }}</span>
                <span class="dv-dot">·</span><span>{{ it.assigneeName || $t('delivery.unassigned') }}</span>
              </div>
            </li>
          </ul>
          <div v-else class="dv-empty">{{ $t('delivery.no_completed_month') }}</div>
        </section>
      </div>

      <p class="dv-basis" data-test="dv-basis">{{ $t('delivery.basis_completed') }}<br>{{ $t('delivery.basis_planned') }}</p>
    </div>
  </div>
</template>

<script setup>
// 0.7.0 P1-c 交付三视图(今日 / 本周 / 本月), /admin/delivery 与项目详情「交付」栏共用。
// projectId 为空 = 当前用户可见的全部项目。syncQuery=true 时 tab / 区间进 URL(?view=&p=), 项目详情里不同步(它自己用 ?tab=)
import { ref, reactive, computed, watch, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { ArrowLeft, ArrowRight, Download } from '@element-plus/icons-vue'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import {
  DELIVERY_TABS, currentKey, normalizeKey, shiftKey, isFuture, periodParam, periodLabel, fmtTime,
  rateText, reasonTag, reasonKey, docPercent, exportUrl, filenameFromDisposition
} from './deliveryUtils.js'

const props = defineProps({
  projectId: { type: String, default: '' },
  syncQuery: { type: Boolean, default: false }
})

const route = useRoute()
const router = useRouter()

const initialTab = props.syncQuery && DELIVERY_TABS.includes(route.query.view) ? route.query.view : 'today'
const tab = ref(initialTab)
const key = ref(normalizeKey(initialTab, props.syncQuery ? route.query.p : ''))
const loading = ref(false)
const exporting = ref(false)
const error = ref('')
const data = reactive({ today: null, week: null, month: null })

const atCurrent = computed(() => key.value >= currentKey(tab.value))
const todaySections = computed(() => {
  const d = data.today || {}
  return [
    { key: 'completed', list: d.completed || [] },
    { key: 'inProgress', list: d.inProgress || [] },
    { key: 'blocked', list: d.blocked || [] }
  ]
})
const maxAssignee = computed(() => Math.max(1, ...(data.week?.byAssignee || []).map(a => a.count)))

let seq = 0
async function load() {
  const my = ++seq
  loading.value = true
  error.value = ''
  const t = tab.value
  try {
    const params = { [periodParam(t)]: key.value }
    if (props.projectId) params.projectId = props.projectId
    const r = await fde.delivery[t](params)
    if (my !== seq) return
    data[t] = r
  } catch (e) {
    if (my !== seq) return
    data[t] = null
    error.value = $t('delivery.load_failed', { msg: e.message })
  } finally {
    if (my === seq) loading.value = false
  }
}

function writeQuery() {
  if (!props.syncQuery) return
  const q = { ...route.query, view: tab.value, p: key.value }
  if (q.view === route.query.view && q.p === route.query.p) return
  router.replace({ query: q })
}

function setTab(t) {
  if (t === tab.value) return
  tab.value = t
  key.value = currentKey(t)
  writeQuery()
  load()
}
function shift(n) {
  const next = shiftKey(tab.value, key.value, n)
  if (isFuture(tab.value, next)) return
  key.value = next
  writeQuery()
  load()
}
function resetKey() {
  key.value = currentKey(tab.value)
  writeQuery()
  load()
}

async function doExport(format) {
  exporting.value = true
  try {
    const res = await fde.delivery.exportFile(exportUrl({ month: key.value, projectId: props.projectId, format }))
    // 0.7.0 P2-a: 该月没有交付记录后端回 204, 不下空表
    if (res.status === 204) {
      ElMessage.warning($t('delivery.export_empty'))
      return
    }
    if (!res.ok) {
      const j = await res.json().catch(() => ({}))
      throw new Error(j.message || `HTTP ${res.status}`)
    }
    const blob = await res.blob()
    const name = filenameFromDisposition(res.headers.get('content-disposition')) || `delivery-${key.value}.${format}`
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = name
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    ElMessage.success($t('delivery.exported', { name, n: res.headers.get('x-export-rows') || 0 }))
  } catch (e) {
    ElMessage.error($t('delivery.export_failed', { msg: e.message }))
  } finally {
    exporting.value = false
  }
}

watch(() => props.projectId, () => load())
onMounted(() => { writeQuery(); load() })
defineExpose({ reload: load })
</script>

<style scoped>
.dv { min-width: 0; }
.dv-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; margin-bottom: 14px; }
.dv-tabs { display: inline-flex; border: 1px solid var(--el-border-color); border-radius: 8px; overflow: hidden; flex-shrink: 0; }
.dv-tab { border: 0; background: var(--el-bg-color); color: var(--el-text-color-regular); padding: 6px 16px; font-size: 14px; cursor: pointer; min-height: 32px; }
.dv-tab + .dv-tab { border-left: 1px solid var(--el-border-color); }
.dv-tab.active { background: #d2521e; color: #fff; font-weight: 600; }
.dv-period { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.dv-period-label { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.dv-export { margin-left: auto; }
.dv-body { min-height: 120px; }
.dv-error { margin-bottom: 12px; }

.dv-today { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
.dv-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin-bottom: 14px; }
.dv-sec { background: var(--el-bg-color); border: 1px solid var(--el-border-color-lighter); border-radius: 10px; padding: 12px 14px; min-width: 0; }
.dv-week > .dv-sec, .dv-month > .dv-sec { margin-bottom: 14px; }
.dv-sec-title { margin: 0 0 10px; font-size: 15px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
.dv-count { font-size: 13px; color: var(--el-text-color-secondary); font-weight: 500; }
.dv-sec-completed .dv-sec-title { color: #2e7d4f; }
.dv-sec-blocked .dv-sec-title { color: var(--el-color-danger); }

.dv-list { list-style: none; margin: 0; padding: 0; }
.dv-item { padding: 8px 0; border-top: 1px solid var(--el-border-color-extra-light); min-width: 0; }
.dv-item:first-child { border-top: 0; padding-top: 0; }
.dv-item-main { display: flex; align-items: flex-start; gap: 6px; min-width: 0; }
.dv-fn { color: var(--el-text-color-primary); text-decoration: none; font-weight: 500; flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; line-height: 1.45; }
.dv-fn:hover { color: #d2521e; }
.dv-no { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: var(--el-text-color-secondary); margin-right: 6px; }
.dv-time { font-size: 12px; color: var(--el-text-color-secondary); white-space: nowrap; flex-shrink: 0; font-variant-numeric: tabular-nums; }
.dv-tag { flex-shrink: 0; }
.dv-reason { margin-top: 3px; font-size: 13px; color: var(--el-color-danger); overflow-wrap: anywhere; }
.dv-item-meta { margin-top: 3px; font-size: 12px; color: var(--el-text-color-regular); display: flex; flex-wrap: wrap; gap: 2px 4px; min-width: 0; }
.dv-doc { color: var(--el-color-primary); text-decoration: none; overflow-wrap: anywhere; min-width: 0; }
.dv-dot { color: var(--el-text-color-placeholder); }
.dv-muted { color: var(--el-text-color-secondary); }
.dv-empty { font-size: 13px; color: var(--el-text-color-secondary); padding: 6px 0; }

.dv-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 12px; margin-bottom: 14px; }
.dv-stat { background: var(--el-bg-color); border: 1px solid var(--el-border-color-lighter); border-radius: 10px; padding: 12px 14px; }
.dv-stat-num { font-size: 26px; font-weight: 700; line-height: 1.2; font-variant-numeric: tabular-nums; }
.dv-stat-main .dv-stat-num { color: #d2521e; }
.dv-stat-label { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 2px; }

.dv-bars { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.dv-bar-row { display: grid; grid-template-columns: minmax(0, 7em) 1fr auto; align-items: center; gap: 8px; font-size: 13px; }
.dv-bar-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dv-bar-track { height: 8px; background: var(--el-fill-color-light); border-radius: 4px; overflow: hidden; }
.dv-bar-fill { display: block; height: 100%; background: #d2521e; border-radius: 4px; }
.dv-bar-num { font-variant-numeric: tabular-nums; }

.dv-docs { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; }
.dv-doc-head { display: flex; align-items: flex-start; gap: 8px; margin-bottom: 4px; min-width: 0; }
.dv-doc-num { margin-left: auto; font-variant-numeric: tabular-nums; flex-shrink: 0; }

.dv-basis { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); line-height: 1.6; }

@media (max-width: 960px) {
  .dv-today { grid-template-columns: minmax(0, 1fr); }
  .dv-grid { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 640px) {
  .dv-bar { gap: 8px; }
  .dv-tabs { width: 100%; }
  .dv-tab { flex: 1 1 0; padding: 6px 0; }
  .dv-period { flex: 1 1 auto; }
  .dv-export { margin-left: 0; }
  .dv-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .dv-stat-num { font-size: 22px; }
  .dv-sec { padding: 10px 12px; }
}
</style>
