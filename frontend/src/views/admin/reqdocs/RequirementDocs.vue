<template>
  <div class="rd-list-page" data-test="rd-list-page">
    <div class="rd-head">
      <div class="rd-head-text">
        <h2 class="rd-page-title">{{ $t('reqdoc.title') }}</h2>
        <p class="rd-sub">{{ $t('reqdoc.subtitle') }}</p>
      </div>
      <el-button v-if="canCreate && projects.length" type="primary" :icon="Plus" data-test="rd-new" @click="openCreate()">{{ $t('reqdoc.new') }}</el-button>
    </div>

    <el-card shadow="never" class="rd-filter">
      <div class="rd-filter-row">
        <el-select
          v-model="filters.projectId" filterable :placeholder="$t('reqdoc.choose_project')" class="rd-f-project"
          data-test="rd-filter-project" :loading="projectsLoading" @change="onProjectChange"
        >
          <el-option v-for="p in projects" :key="p.id" :label="`${p.code} ${p.name}`" :value="String(p.id)" />
        </el-select>
        <el-select v-model="filters.status" clearable :placeholder="$t('reqdoc.all_status')" class="rd-f-status" data-test="rd-filter-status" @change="search">
          <el-option v-for="s in LIST_STATUS_OPTIONS" :key="s" :label="s === 'DELETED' ? $t('reqdoc.status_deleted') : $t(statusKey(s))" :value="s" :data-test="`rd-status-opt-${s}`" />
        </el-select>
        <el-input
          v-model="filters.keyword" clearable :placeholder="$t('reqdoc.search_ph')" class="rd-f-keyword" data-test="rd-filter-keyword"
          @keyup.enter="search" @clear="search"
        >
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
        <!-- 0.7.7 已作废默认不显示 -->
        <!-- 0.8.6 排序(进 URL ?sort=): 默认上线时间最近优先, 没填时间的排最后 -->
        <el-select v-model="filters.sort" class="rd-f-sort" data-test="rd-sort" :aria-label="$t('reqdocTime.sort_label')" @change="search">
          <template #prefix><span class="rd-sort-prefix">{{ $t('reqdocTime.sort_label') }}</span></template>
          <el-option v-for="s in LIST_SORTS" :key="s" :label="$t(`reqdocTime.sort.${s}`)" :value="s" :data-test="`rd-sort-opt-${s}`" />
        </el-select>
        <el-checkbox v-if="!filters.status" v-model="filters.showVoided" class="rd-f-voided" data-test="rd-show-voided" @change="search">
          {{ $t('reqdoc.show_voided') }}<span v-if="voidedCount" class="rd-muted"> ({{ voidedCount }})</span>
        </el-checkbox>
      </div>
      <!-- 0.8.8 执行状态 chips(进 URL ?exec=): 全部 / 待开始 / 进行中 / 已上线, 与评审状态叠加; 数字 = 叠加其余筛选后的条数 -->
      <div class="rd-exec-chips" role="radiogroup" :aria-label="$t('reqdocExec.label')" data-test="rd-exec-chips">
        <span class="rd-exec-label">{{ $t('reqdocExec.filter_label') }}</span>
        <button
          v-for="x in EXEC_FILTERS" :key="x || 'all'" type="button" role="radio" :aria-checked="filters.exec === x"
          class="rd-exec-chip" :class="[{ on: filters.exec === x }, x ? `ex-${x}` : 'ex-all']" :data-test="`rd-exec-${x || 'ALL'}`"
          @click="setExec(x)"
        >{{ x ? $t(`reqdocExec.status.${x}`) : $t('reqdocExec.filter_all') }}<span class="rd-exec-n">{{ execCounts[x || 'ALL'] }}</span></button>
      </div>
    </el-card>

    <div v-loading="loading" class="rd-body">
      <!-- 没有可见项目 -->
      <el-empty v-if="!projectsLoading && !projects.length" :description="$t('reqdoc.no_project')" />

      <!-- 本项目还没有文档 -->
      <div v-else-if="!loading && loaded && !docs.length" class="rd-empty" data-test="rd-empty">
        <el-icon class="rd-empty-icon"><Document /></el-icon>
        <p>{{ $t('reqdoc.empty') }}</p>
        <el-button v-if="canCreate" type="primary" :icon="Upload" data-test="rd-upload-first" @click="openCreate('upload')">{{ $t('reqdoc.upload_first') }}</el-button>
      </div>

      <el-empty v-else-if="!loading && loaded && !filtered.length" :description="$t('reqdoc.empty_filtered')" />

      <template v-else-if="filtered.length">
        <!-- 桌面: 表格 -->
        <el-table v-if="!isMobile" :data="pageRows" class="rd-table" data-test="rd-table" row-class-name="rd-row" @row-click="open">
          <el-table-column :label="$t('reqdoc.col_no')" width="100">
            <template #default="{ row }"><span class="rd-no">{{ row.docNo }}</span></template>
          </el-table-column>
          <el-table-column :label="$t('reqdoc.col_title')" min-width="200">
            <template #default="{ row }">
              <router-link :to="`/admin/requirement-docs/${row.id}`" class="rd-title-link" @click.stop>{{ row.title }}</router-link>
              <span v-if="launchedOf(row)" class="rd-launched" data-test="rd-launched">{{ $t(launchedOf(row).key, launchedOf(row).params) }}</span>
              <span v-if="row.accepted" class="rd-accepted" data-test="rd-accepted">{{ $t('reqdocAccept.accepted') }}</span>
              <span v-if="row.docType !== 'MD'" class="rd-type">{{ $t(`reqdoc.doc_type.${row.docType}`) }}</span>
              <div v-if="proposerName(row)" class="rd-proposer" data-test="rd-proposer">{{ $t('reqdocExec.proposer', { name: proposerName(row) }) }}</div>
            </template>
          </el-table-column>
          <el-table-column :label="$t('reqdoc.col_version')" width="70">
            <template #default="{ row }">v{{ row.version }}</template>
          </el-table-column>
          <el-table-column :label="$t('reqdoc.col_status')" width="110">
            <template #default="{ row }">
              <el-tag size="small" :type="statusTag(row.status)" effect="light">{{ $t(statusKey(row.status)) }}</el-tag>
              <el-tag v-if="row.deleted" size="small" type="info" effect="dark" class="rd-del-tag" data-test="rd-deleted-tag">{{ $t('reqdoc.status_deleted') }}</el-tag>
              <div v-if="row.voidRequest" class="rd-void-pending" data-test="rd-void-pending">{{ $t('reqdoc.void_pending_short') }}</div>
            </template>
          </el-table-column>
          <!-- 0.8.6 时间跨度: 开始 → 上线 · N 天; 逾期小红标; 未填灰 -->
          <el-table-column width="180">
            <template #header><span :title="$t('reqdocTime.col_hint')" data-test="rd-col-span">{{ $t('reqdocTime.col') }}</span></template>
            <template #default="{ row }">
              <div class="rd-span" data-test="rd-span">
                <span v-if="spanOf(row).filled" class="rd-span-text" :title="spanTitle(row)">{{ $t(spanOf(row).key, spanOf(row).params) }}</span>
                <span v-else class="rd-span-unset" :title="$t('reqdocTime.unset_hint')" data-test="rd-span-unset">{{ $t('reqdocTime.unset') }}</span>
                <span v-if="overdueOf(row)" class="rd-overdue" data-test="rd-overdue">{{ $t(overdueOf(row).key, overdueOf(row).params) }}</span>
              </div>
            </template>
          </el-table-column>
          <el-table-column width="90">
            <template #header><span :title="$t('reqdoc.col_functions_hint')">{{ $t('reqdoc.col_functions') }}</span></template>
            <template #default="{ row }"><span class="rd-fn" data-test="rd-fn-count">{{ functionCountText(row) }}</span></template>
          </el-table-column>
          <el-table-column :label="$t('reqdoc.col_last_decision')" min-width="170">
            <template #default="{ row }">
              <span v-if="row.lastDecision" class="rd-decision">
                {{ row.lastDecision.operatorName }}
                <b :class="row.lastDecision.action === 'APPROVE' ? 'ok' : 'no'">{{ $t(actionKey(row.lastDecision.action)) }}</b>
                <span class="rd-muted">{{ fmtTime(row.lastDecision.decidedAt) }}</span>
              </span>
              <span v-else class="rd-muted">{{ $t('reqdoc.no_decision') }}</span>
            </template>
          </el-table-column>
          <el-table-column :label="$t('reqdoc.col_updated')" width="150">
            <template #default="{ row }"><span class="rd-muted">{{ fmtTime(row.deleted ? row.deletedAt : row.updatedAt) }}</span></template>
          </el-table-column>
          <!-- 0.7.7 行操作: 按状态给一个按钮(草稿/已驳回 删除 · 审批中 撤回 · 已批准 申请作废 · 已删除 恢复) -->
          <el-table-column :label="$t('reqdoc.col_actions')" width="110" fixed="right">
            <template #default="{ row }">
              <template v-if="actionOf(row)">
                <el-button v-if="actionOf(row) === 'delete'" link type="danger" size="small" data-test="rd-row-delete" @click.stop="doDelete(row)">{{ $t('reqdoc.btn_delete') }}</el-button>
                <el-button v-else-if="actionOf(row) === 'revoke'" link type="primary" size="small" data-test="rd-row-revoke" @click.stop="doRevoke(row)">{{ $t('reqdoc.btn_revoke') }}</el-button>
                <el-button v-else-if="actionOf(row) === 'void'" link type="danger" size="small" data-test="rd-row-void" @click.stop="openVoid(row)">{{ $t('reqdoc.btn_void') }}</el-button>
                <el-button v-else-if="actionOf(row) === 'restore'" link type="primary" size="small" data-test="rd-row-restore" @click.stop="doRestore(row)">{{ $t('reqdoc.btn_restore') }}</el-button>
                <span v-else-if="actionOf(row) === 'void_pending'" class="rd-muted">{{ $t('reqdoc.void_pending_short') }}</span>
              </template>
            </template>
          </el-table-column>
        </el-table>

        <!-- 手机: 卡片 -->
        <div v-else class="rd-cards" data-test="rd-cards">
          <div v-for="row in pageRows" :key="row.id" class="rd-card" role="link" tabindex="0" data-test="rd-card" @click="open(row)" @keyup.enter="open(row)">
            <div class="rd-card-top">
              <span class="rd-no">{{ row.docNo }}</span>
              <span class="rd-muted">v{{ row.version }}</span>
              <el-tag size="small" :type="statusTag(row.status)" effect="light" class="rd-card-tag">{{ $t(statusKey(row.status)) }}</el-tag>
              <el-tag v-if="row.deleted" size="small" type="info" effect="dark">{{ $t('reqdoc.status_deleted') }}</el-tag>
            </div>
            <div class="rd-card-title">{{ row.title }}<span v-if="launchedOf(row)" class="rd-launched" data-test="rd-launched">{{ $t(launchedOf(row).key, launchedOf(row).params) }}</span><span v-if="row.accepted" class="rd-accepted" data-test="rd-accepted">{{ $t('reqdocAccept.accepted') }}</span></div>
            <div class="rd-card-span" data-test="rd-span">
              <span class="rd-muted">{{ $t('reqdocTime.col') }}</span>
              <b v-if="spanOf(row).filled" class="rd-span-text">{{ $t(spanOf(row).key, spanOf(row).params) }}</b>
              <span v-else class="rd-span-unset" data-test="rd-span-unset">{{ $t('reqdocTime.unset') }}</span>
              <span v-if="overdueOf(row)" class="rd-overdue" data-test="rd-overdue">{{ $t(overdueOf(row).key, overdueOf(row).params) }}</span>
            </div>
            <div class="rd-card-meta">
              <span v-if="proposerName(row)" data-test="rd-proposer">{{ $t('reqdocExec.proposer', { name: proposerName(row) }) }}</span>
              <span>{{ $t('reqdoc.col_functions') }} <b data-test="rd-fn-count">{{ functionCountText(row) }}</b></span>
              <span v-if="row.lastDecision" class="rd-card-decision">{{ row.lastDecision.operatorName }} {{ $t(actionKey(row.lastDecision.action)) }} · {{ fmtTime(row.lastDecision.decidedAt) }}</span>
              <span v-else>{{ $t('reqdoc.no_decision') }}</span>
              <span class="rd-card-updated">{{ fmtTime(row.deleted ? row.deletedAt : row.updatedAt) }}</span>
            </div>
            <div v-if="row.voidRequest" class="rd-void-pending" data-test="rd-void-pending">{{ $t('reqdoc.void_pending_short') }}</div>
            <div v-if="actionOf(row) && actionOf(row) !== 'void_pending'" class="rd-card-actions" @click.stop>
              <el-button v-if="actionOf(row) === 'delete'" size="small" type="danger" plain data-test="rd-row-delete" @click="doDelete(row)">{{ $t('reqdoc.btn_delete') }}</el-button>
              <el-button v-else-if="actionOf(row) === 'revoke'" size="small" data-test="rd-row-revoke" @click="doRevoke(row)">{{ $t('reqdoc.btn_revoke') }}</el-button>
              <el-button v-else-if="actionOf(row) === 'void'" size="small" type="danger" plain data-test="rd-row-void" @click="openVoid(row)">{{ $t('reqdoc.btn_void') }}</el-button>
              <el-button v-else-if="actionOf(row) === 'restore'" size="small" type="primary" plain data-test="rd-row-restore" @click="doRestore(row)">{{ $t('reqdoc.btn_restore') }}</el-button>
            </div>
          </div>
        </div>

        <div class="rd-pager">
          <span class="rd-muted">{{ $t('reqdoc.total', { n: filtered.length }) }}</span>
          <el-pagination
            v-if="filtered.length > PAGE_SIZE" background :size="isMobile ? 'small' : 'default'" layout="prev, pager, next"
            :current-page="filters.page" :page-size="PAGE_SIZE" :total="filtered.length" :pager-count="isMobile ? 5 : 7"
            @current-change="changePage"
          />
        </div>
      </template>
    </div>

    <VoidRequestDialog v-model="voidDlg.open" :doc="voidDlg.row" :function-count="voidDlg.row?.functionCount || 0" @submitted="onVoidSubmitted" />

    <ReqDocEditorDialog
      v-model="createOpen" :projects="projects" :default-project-id="filters.projectId" :initial-mode="createMode"
      @created="onCreated" @update:model-value="onDialogToggle"
    />
  </div>
</template>

<script setup>
// 0.7.0 P1-b1 需求文档列表: 按项目看(后端 projectId 必填), 状态 / 关键字筛选与分页在前端做, 一律进 URL query。
// /admin/requirement-docs/new 也落在这一页, 进来直接弹新建框(关掉回列表地址)
import { ref, reactive, computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Search, Document, Upload } from '@element-plus/icons-vue'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { can } from '@/api/permissions.js'
import { useIsMobile } from '@/composables/useResponsive.js'
import ReqDocEditorDialog from './ReqDocEditorDialog.vue'
import VoidRequestDialog from './VoidRequestDialog.vue'
import { confirmDeleteDoc } from './reqDocRemove.js'
import {
  LIST_STATUS_OPTIONS, rowAction, statusKey, statusTag, actionKey, fmtTime, filterDocs, paginate,
  toListQuery, fromListQuery, functionCountText
} from './reqDocUtils.js'
import { LIST_SORTS, DEFAULT_SORT, sortDocs, spanCell, phaseBadge, timelineOf } from './reqDocTimeline.js'
import { EXEC_FILTERS, launchedTag, proposerName, matchExec } from './reqDocExec.js'

const PAGE_SIZE = 10
const LAST_PROJECT_KEY = 'fde_reqdoc_project'

const route = useRoute()
const router = useRouter()
const isMobile = useIsMobile()
const canCreate = computed(() => can('task.create'))

const projects = ref([])
const projectsLoading = ref(true)
const docs = ref([])
const loading = ref(false)
const loaded = ref(false)
const filters = reactive({ projectId: '', status: '', exec: '', keyword: '', page: 1, showVoided: false, sort: DEFAULT_SORT })
const me = (() => { try { return JSON.parse(localStorage.getItem('fde_internal_user') || 'null') } catch { return null } })()
const actionOf = row => rowAction(row, { userId: me?.id })
const voidedCount = computed(() => docs.value.filter(d => d.status === 'VOIDED' && !d.deleted).length)
const createOpen = ref(false)
const createMode = ref('upload')

const filtered = computed(() => sortDocs(filterDocs(docs.value, filters), filters.sort))
// 0.8.6 时间跨度: 列表一格 + 逾期小红标(只标逾期, 进行中 / 未开始在详情看)
const now = new Date()
const spanOf = row => spanCell(row, now)
const overdueOf = row => { const b = phaseBadge(row, now); return b?.tone === 'danger' ? b : null }
const spanTitle = row => { const t = timelineOf(row, now); return `${t.startedAt} → ${t.launchAt}` }
const pageRows = computed(() => paginate(filtered.value, filters.page, PAGE_SIZE))
// 0.8.8 执行状态: 标题旁「已上线 · 12-26」绿标; chips 上的条数(叠加评审状态 / 关键字 / 已作废开关, 不叠加执行状态本身)
const launchedOf = row => launchedTag(row, now)
const execCounts = computed(() => {
  const base = filterDocs(docs.value, { ...filters, exec: '' })
  return Object.fromEntries(EXEC_FILTERS.map(x => [x || 'ALL', x ? base.filter(d => matchExec(d, x)).length : base.length]))
})
function setExec(x) { if (filters.exec === x) return; filters.exec = x; search() }

const isNewRoute = () => route.name === 'AdminRequirementDocNew'

function pushQuery() {
  const q = toListQuery(filters)
  if (JSON.stringify(q) === JSON.stringify(route.query) && !isNewRoute()) return false
  router.replace({ path: '/admin/requirement-docs', query: q })
  return true
}
function search() { filters.page = 1; pushQuery() }
function changePage(p) { filters.page = p; pushQuery() }
function onProjectChange(v) {
  try { localStorage.setItem(LAST_PROJECT_KEY, v) } catch { /* 隐私模式 */ }
  filters.page = 1
  pushQuery()
}

async function loadProjects() {
  projectsLoading.value = true
  try {
    const r = await fde.projects.list({ page_size: 200 })
    projects.value = r.list || []
  } catch (e) {
    ElMessage.error($t('reqdoc.load_failed', { msg: e.message }))
  } finally {
    projectsLoading.value = false
  }
}

let loadedFor = ''
async function loadDocs(force = false) {
  const pid = filters.projectId
  if (!pid) { docs.value = []; loaded.value = true; return }
  if (!force && loadedFor === pid) return
  loading.value = true
  try {
    // 0.7.7 一次取全(含已作废 / 已删除), 默认隐藏由前端 filterDocs 做
    const r = await fde.requirementDocs.list({ projectId: pid, includeVoided: '1', includeDeleted: '1' })
    if (filters.projectId !== pid) return
    docs.value = r.list || []
    loadedFor = pid
  } catch (e) {
    docs.value = []
    ElMessage.error($t('reqdoc.load_failed', { msg: e.message }))
  } finally {
    loading.value = false
    loaded.value = true
  }
}

/** 默认项目: URL > 上次选的 > 第一个可见项目 */
function pickDefaultProject() {
  if (filters.projectId && projects.value.some(p => String(p.id) === filters.projectId)) return
  let last = ''
  try { last = localStorage.getItem(LAST_PROJECT_KEY) || '' } catch { /* ignore */ }
  const hit = projects.value.find(p => String(p.id) === last) || projects.value[0]
  filters.projectId = hit ? String(hit.id) : ''
}

function openCreate(mode = 'upload') {
  createMode.value = mode
  createOpen.value = true
}
// 0.7.5 新建成功要去详情: 弹窗随后关闭时不能再把地址换回列表(之前从 /new 进来上传后会落回列表, 而不是新文档)
let justCreated = false
function onDialogToggle(v) {
  // 从 /new 进来的, 关掉弹窗回到列表地址(带上当前筛选)
  if (!v && isNewRoute() && !justCreated) router.replace({ path: '/admin/requirement-docs', query: toListQuery(filters) })
  justCreated = false
}
function onCreated(data) {
  justCreated = true
  if (data.docType === 'DOCX' || data.docType === 'PDF') ElMessage.success({ message: $t('reqdoc.converted'), duration: 5000 })
  else ElMessage.success($t('reqdoc.created', { no: data.docNo }))
  router.push(`/admin/requirement-docs/${data.id}`)
}

function open(row) {
  if (row.deleted) return   // 已删除的没有详情, 只能恢复
  router.push(`/admin/requirement-docs/${row.id}`)
}

// ---------------- 0.7.7 移除 / 作废 ----------------
async function act(fn, okKey) {
  try {
    await fn()
    ElMessage.success($t(okKey))
    await loadDocs(true)
  } catch (e) {
    if (e !== 'cancel' && e !== 'close') ElMessage.error(e.message || String(e))
  }
}
async function doDelete(row) {
  if (!(await confirmDeleteDoc(row))) return
  act(() => fde.requirementDocs.remove(row.id), 'reqdoc.done_delete')
}
async function doRevoke(row) {
  try { await ElMessageBox.confirm($t('reqdoc.revoke_confirm'), $t('reqdoc.btn_revoke'), { type: 'warning' }) } catch { return }
  act(() => fde.requirementDocs.revoke(row.id), 'reqdoc.done_revoke')
}
async function doRestore(row) {
  try { await ElMessageBox.confirm($t('reqdoc.restore_confirm', { no: row.docNo }), $t('reqdoc.btn_restore'), { type: 'info' }) } catch { return }
  act(() => fde.requirementDocs.restore(row.id), 'reqdoc.done_restore')
}
const voidDlg = reactive({ open: false, row: null })
function openVoid(row) { voidDlg.row = row; voidDlg.open = true }
function onVoidSubmitted() { loadDocs(true) }

watch(() => route.query, (q) => {
  if (route.name !== 'AdminRequirementDocs') return
  Object.assign(filters, fromListQuery(q))
  pickDefaultProject()
  loadDocs()
})

onMounted(async () => {
  Object.assign(filters, fromListQuery(route.query))
  await loadProjects()
  pickDefaultProject()
  await loadDocs(true)
  if (isNewRoute() && canCreate.value) openCreate(route.query.mode === 'write' ? 'write' : 'upload')
})
</script>

<style scoped>
.rd-list-page { min-width: 0; }
.rd-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.rd-head-text { min-width: 0; }
.rd-page-title { margin: 0; font-size: 20px; font-weight: 600; }
.rd-sub { margin: 4px 0 0; color: #8a847a; font-size: 13px; line-height: 1.5; }
.rd-filter { margin-bottom: 14px; }
.rd-filter :deep(.el-card__body) { padding: 12px 14px; }
.rd-filter-row { display: flex; gap: 10px; flex-wrap: wrap; }
.rd-f-project { width: 260px; }
.rd-f-status { width: 140px; }
.rd-f-keyword { width: 260px; }
.rd-body { min-height: 200px; }

.rd-empty { text-align: center; padding: 48px 16px; background: #fff; border: 1px dashed rgba(28, 25, 23, .15); border-radius: 12px; }
.rd-empty-icon { font-size: 40px; color: #a8a29e; }
.rd-empty p { max-width: 460px; margin: 10px auto 18px; color: #5c574f; line-height: 1.7; font-size: 14px; }

.rd-table :deep(.rd-row) { cursor: pointer; }
.rd-no { font-family: ui-monospace, Menlo, monospace; font-size: 12px; color: #5c574f; }
.rd-title-link { color: #1c1917; font-weight: 500; text-decoration: none; }
.rd-title-link:hover { text-decoration: underline; }
/* 0.8.7 已验收小绿标(未验收不显示) */
.rd-accepted { display: inline-block; margin-left: 6px; padding: 0 6px; border-radius: 4px; background: #e8f5ec; color: #18794e; font-size: 11px; font-weight: 600; line-height: 18px; vertical-align: 1px; white-space: nowrap; }
.rd-type { margin-left: 6px; font-size: 11px; color: #8a847a; border: 1px solid rgba(28, 25, 23, .15); border-radius: 4px; padding: 0 4px; }
.rd-fn { font-family: ui-monospace, Menlo, monospace; }
.rd-decision b { font-weight: 500; margin: 0 4px; }
.rd-decision b.ok { color: #2e7d4f; }
.rd-decision b.no { color: #c0392b; }
.rd-muted { color: #8a847a; font-size: 12px; }

.rd-cards { display: flex; flex-direction: column; gap: 10px; }
.rd-card { display: block; background: #fff; border: 1px solid rgba(28, 25, 23, .08); border-radius: 10px; padding: 12px 14px; color: inherit; text-decoration: none; min-width: 0; }
.rd-card-top { display: flex; align-items: center; gap: 8px; }
.rd-card-tag { margin-left: auto; }
.rd-card-title { margin: 6px 0; font-size: 15px; font-weight: 600; color: #1c1917; overflow-wrap: anywhere; }
.rd-card-meta { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 12px; color: #8a847a; }
.rd-card-meta b { color: #1c1917; font-weight: 500; }

.rd-f-voided { align-self: center; }
.rd-f-sort { width: 230px; }
.rd-sort-prefix { color: #8a847a; font-size: 12px; }
.rd-span { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; line-height: 1.4; }
.rd-span-text { font-size: 13px; color: #1c1917; white-space: nowrap; font-variant-numeric: tabular-nums; }
.rd-span-unset { font-size: 12px; color: #a8a29e; }
.rd-overdue { display: inline-block; font-size: 11px; line-height: 16px; color: #fff; background: #c0392b; border-radius: 3px; padding: 0 5px; white-space: nowrap; }
.rd-card-span { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; margin: 0 0 6px; font-size: 12px; }
.rd-card-span b { font-weight: 500; }
.rd-del-tag { margin-left: 4px; }
.rd-void-pending { margin-top: 3px; font-size: 11px; color: #a16207; }
.rd-card { cursor: pointer; }
.rd-card-actions { margin-top: 8px; display: flex; justify-content: flex-end; }

/* 0.8.8 执行状态 chips / 已上线绿标 / 提交人小字 */
.rd-exec-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 10px; }
.rd-exec-label { font-size: 12px; color: #8a847a; margin-right: 2px; }
.rd-exec-chip { display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 10px; border: 1px solid rgba(28, 25, 23, .15); border-radius: 13px; background: #fff; color: #5c574f; font-size: 12px; cursor: pointer; white-space: nowrap; }
.rd-exec-chip:hover { border-color: rgba(28, 25, 23, .3); }
.rd-exec-chip.on { background: #1c1917; border-color: #1c1917; color: #fff; }
.rd-exec-chip.on.ex-LAUNCHED { background: #18794e; border-color: #18794e; }
.rd-exec-chip.on.ex-IN_PROGRESS { background: #2563eb; border-color: #2563eb; }
.rd-exec-n { font-variant-numeric: tabular-nums; opacity: .7; }
.rd-launched { display: inline-block; margin-left: 6px; padding: 0 6px; border-radius: 4px; background: #18794e; color: #fff; font-size: 11px; font-weight: 600; line-height: 18px; vertical-align: 1px; white-space: nowrap; }
.rd-proposer { margin-top: 2px; font-size: 12px; color: #8a847a; line-height: 1.4; }

.rd-pager { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 14px; flex-wrap: wrap; }

@media (max-width: 767px) {
  /* 手机 390 收敛: 标题与「新建」同一行, 副标题收起(桌面保留); 点击区 ≥ 44px、相邻 ≥ 8px */
  .rd-head { align-items: center; margin-bottom: 12px; }
  .rd-sub { display: none; }
  .rd-head .el-button { height: 44px; padding: 0 16px; flex: none; }
  /* 筛选: 项目 / 关键字 / 排序各一行, 状态与「显示已作废」并一行 */
  .rd-filter-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; align-items: center; }
  .rd-f-project, .rd-f-status, .rd-f-keyword, .rd-f-sort { width: 100%; }
  .rd-f-project { grid-column: 1 / -1; order: 1; }
  .rd-f-keyword { grid-column: 1 / -1; order: 2; }
  .rd-f-status { order: 3; }
  .rd-f-voided { order: 4; justify-self: start; margin-right: 0; }
  .rd-f-sort { grid-column: 1 / -1; order: 5; }
  .rd-filter-row:not(:has(.rd-f-voided)) .rd-f-status { grid-column: 1 / -1; }
  /* chips: 按钮本身 44px 高(点击区), 看得见的胶囊 28px 画在 ::before 上, 视觉不变重 */
  .rd-exec-chips { gap: 8px; margin-top: 4px; }
  .rd-exec-chip, .rd-exec-chip.on, .rd-exec-chip.on.ex-LAUNCHED, .rd-exec-chip.on.ex-IN_PROGRESS { position: relative; z-index: 0; height: 44px; border-color: transparent; background: transparent; }
  .rd-exec-chip::before { content: ''; position: absolute; inset: 8px 0; z-index: -1; border: 1px solid rgba(28, 25, 23, .15); border-radius: 14px; background: #fff; }
  .rd-exec-chip.on::before { background: #1c1917; border-color: #1c1917; }
  .rd-exec-chip.on.ex-LAUNCHED::before { background: #18794e; border-color: #18794e; }
  .rd-exec-chip.on.ex-IN_PROGRESS::before { background: #2563eb; border-color: #2563eb; }
  /* 卡片: 操作按钮并到元信息右侧(省一行); 有审批记录时不再重复「更新时间」(桌面表格保留) */
  .rd-card { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 12px; grid-template-areas: 'top top' 'title title' 'when when' 'meta act' 'void void'; }
  .rd-card-top { grid-area: top; }
  .rd-card-title { grid-area: title; }
  .rd-card-span { grid-area: when; }
  .rd-card-meta { grid-area: meta; align-self: center; }
  .rd-card .rd-void-pending { grid-area: void; }
  .rd-card-actions { grid-area: act; align-self: end; margin-top: 0; }
  /* 操作按钮: 点击区 44px, 看得见的按钮仍是 32px(颜色取按钮自己的变量, 不改配色) */
  .rd-card-actions .el-button { position: relative; z-index: 0; height: 44px; padding: 0 14px; background: transparent; border-color: transparent; }
  .rd-card-actions .el-button::before { content: ''; position: absolute; inset: 6px 0; z-index: -1; border: 1px solid var(--el-button-border-color); border-radius: var(--el-border-radius-base); background: var(--el-button-bg-color); }
  .rd-card-actions .el-button:hover, .rd-card-actions .el-button:active, .rd-card-actions .el-button:focus-visible { background: transparent; border-color: transparent; }
  .rd-card-actions .el-button:hover::before, .rd-card-actions .el-button:active::before, .rd-card-actions .el-button:focus-visible::before { border-color: var(--el-button-hover-border-color); background: var(--el-button-hover-bg-color); }
  .rd-card-decision + .rd-card-updated { display: none; }
}
</style>
