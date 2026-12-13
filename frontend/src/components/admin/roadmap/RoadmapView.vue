<template>
  <!-- v2.8.0(#1144) 「规划」Tab 容器
       0.7.6 改成需求文档驱动(里程碑从界面退场): 左 = 本项目需求文档列表(GET /tasks/filters?projectId=, 与看板同一接口)
       右 = 未选文档时全部功能按文档分组 / 选中文档时该文档的路径图(列表)按清单编号排; 0 功能文档给「去拆解功能」空态 -->
  <div class="rm-view">
    <div class="rm-toolbar">
      <el-radio-group v-if="docId" v-model="view" size="small" data-test="rm-view-switch">
        <el-radio-button value="graph">{{ $t('roadmapView.roadmap') }}</el-radio-button>
        <el-radio-button value="list">{{ $t('roadmapView.list') }}</el-radio-button>
        <el-radio-button value="board">{{ $t('roadmapView.board') }}</el-radio-button>
      </el-radio-group>
      <span v-else class="rm-toolbar-hint">{{ $t('roadmapView.pick_doc_hint') }}</span>
      <template v-if="docId && view === 'graph' && !emptyDoc">
        <el-checkbox v-model="highlightCritical" size="small">{{ $t('roadmapView.highlight_critical_path') }}</el-checkbox>
        <el-checkbox v-model="hideDone" size="small">{{ $t('roadmapView.unfinished_only') }}</el-checkbox>
        <!-- v2.12.0(#1261) 只看可开工节点 -->
        <el-checkbox v-model="onlyReady" size="small">{{ $t('roadmapView.ready_only') }}</el-checkbox>
        <span v-if="canEdit" class="rm-edge-switch">
          {{ $t('roadmapView.draw_links') }}
          <el-radio-group v-model="edgeType" size="small">
            <el-radio-button value="BLOCKS">{{ $t('common.hard_dependency') }}</el-radio-button>
            <el-radio-button value="FEEDBACK">{{ $t('common.loop') }}</el-radio-button>
          </el-radio-group>
        </span>
      </template>
      <div class="rm-toolbar-right">
        <el-button size="small" text @click="mermaidVisible = true" :disabled="!data">Mermaid</el-button>
        <el-button size="small" :icon="Refresh" :loading="loading" data-test="rm-refresh" @click="reload">{{ $t('common.refresh') }}</el-button>
        <el-button v-if="canAi" size="small" type="warning" plain @click="aiVisible = true">{{ $t('roadmapView.ai_assistant') }}</el-button>
        <!-- 0.7.0 P2-b 派工下线: 「机器人」「派工」入口摘掉(接口与运行记录保留), 开关在 retired/retiredModules.js -->
        <el-badge v-if="!HIDDEN_ENTRIES.dispatch" :value="runningCount" :hidden="!runningCount" type="primary">
          <el-button size="small" plain @click="robotsVisible = true">{{ $t('roadmapView.robots') }}</el-button>
        </el-badge>
        <el-button v-if="canEdit && !HIDDEN_ENTRIES.dispatch" size="small" type="success" @click="dispatchVisible = true">{{ $t('roadmapView.dispatch') }}</el-button>
        <el-button v-if="canEdit" size="small" type="primary" plain @click="$emit('create-task', {})">{{ $t('roadmapView.task') }}</el-button>
      </div>
    </div>

    <div class="rm-body" v-loading="loading && !data">
      <div class="rm-rail-col">
        <RoadmapDocRail
          v-model="docId" :docs="docs" :manual-count="manualCount" :loaded="docsLoaded" v-model:show-voided="showVoided"
          :project-id="projectId" :project="data?.project || null" :can-create="canCreateDoc" @created="onDocCreated"
          :other-project-docs="otherProjectDocs" :debug="docDebug" :show-debug="showDebug"
        />
      </div>
      <div class="rm-main">
        <!-- 选中文档: 文档条(状态 / 功能数 / 进度 / 打开文档) -->
        <div v-if="docId" class="rm-doc-bar fde-doc-scope" data-test="rm-doc-bar">
          <template v-if="selectedDoc">
            <span class="doc-badge" :class="docBadge(selectedDoc.status).cls">{{ $t(docBadge(selectedDoc.status).key) }}</span>
            <span class="rm-doc-bar-name" :title="docLabel(selectedDoc)">{{ selectedDoc.title }}</span>
          </template>
          <span v-else class="rm-doc-bar-name muted">{{ $t('tasks.manual_created') }}</span>
          <span class="rm-doc-bar-stats" data-test="rm-doc-bar-count">{{ $t('roadmapDocRail.n_functions', { n: data?.stats?.total ?? 0 }) }}</span>
          <span v-if="data?.stats?.total" class="rm-doc-bar-stats muted">{{ $t('roadmapView.done_ready_blocked', { p0: data.stats.done, p1: data.stats.total, p2: data.stats.ready, p3: data.stats.blocked }) }}<template v-if="data.criticalPath?.totalDays"> {{ $t('roadmapView.critical_path_about_days', { p0: data.criticalPath.totalDays }) }}</template></span>
          <router-link v-if="selectedDoc" :to="docLinkOf(selectedDoc.id)" class="rm-doc-bar-go" data-test="rm-doc-bar-open">{{ $t('roadmapView.open_doc') }} →</router-link>
        </div>

        <!-- 选中的文档还没有功能: 空态 + 去拆解 -->
        <div v-if="emptyDoc" class="rm-doc-guide" data-test="rm-doc-empty-guide">
          <p class="rm-doc-guide-title">{{ $t('roadmapView.doc_no_functions') }}</p>
          <p class="rm-doc-guide-text">{{ $t(emptyHintKey, { name: docLabel(selectedDoc) }) }}</p>
          <router-link :to="docFunctionsLink(selectedDoc.id)" data-test="rm-doc-empty-go"><el-button type="primary">{{ $t('roadmapView.go_decompose') }}</el-button></router-link>
        </div>
        <!-- 未选文档: 按需求文档分组 -->
        <RoadmapDocGroups v-else-if="!docId" :groups="groups" @open-task="id => $emit('open-task', id)" @pick="k => docId = k" />
        <RoadmapCanvas v-else-if="view === 'graph'" ref="canvasRef" :data="graphData" :doc-names="docNames" :can-edit="canEdit" :edge-type="edgeType" :highlight-critical="highlightCritical" @connect="onConnect" @select="s => selection = s" @open-task="id => $emit('open-task', id)" />
        <el-table v-else-if="view === 'list'" :data="listRows" size="small" border max-height="560" highlight-current-row data-test="rm-list" @row-click="row => selection = { kind: 'task', data: row }" @row-dblclick="row => $emit('open-task', row.id)">
          <el-table-column :label="$t('reqdoc.f_no')" width="76"><template #default="{ row }"><span class="rm-mono">{{ row.docItemNo || '—' }}</span></template></el-table-column>
          <el-table-column label="#" width="64"><template #default="{ row }">#{{ row.id }}</template></el-table-column>
          <el-table-column prop="title" :label="$t('common.task')" min-width="220" show-overflow-tooltip />
          <el-table-column :label="$t('common.status')" width="96"><template #default="{ row }"><el-tag size="small" :type="STATUS_TYPES[row.status]" effect="plain">{{ STATUS_LABELS[row.status] || row.status }}</el-tag></template></el-table-column>
          <!-- 0.7.9 负责人 / 完成时间: 点了直接改 -->
          <el-table-column :label="$t('common.owner')" width="112" class-name="rm-quick-col"><template #default="{ row }"><QuickAssignee :task="row" :project-id="projectId" @changed="onQuickChanged" /></template></el-table-column>
          <el-table-column :label="$t('roadmapView.prerequisite')" min-width="120"><template #default="{ row }"><span v-if="row.predecessors.length">{{ row.predecessors.map(x => '#' + x).join(' ') }}</span><span v-else class="muted">—</span></template></el-table-column>
          <el-table-column :label="$t('roadmapView.next')" min-width="120"><template #default="{ row }"><span v-if="row.successors.length">{{ row.successors.map(x => '#' + x).join(' ') }}</span><span v-else class="muted">—</span></template></el-table-column>
          <el-table-column :label="$t('roadmapView.path_status')" width="96"><template #default="{ row }"><span v-if="row.blocked" class="bad">{{ $t('roadmapView.blocked') }}</span><span v-else-if="row.ready" class="ok">{{ $t('common.ready') }}</span><span v-else-if="isDone(row.status)" class="muted">{{ $t('common.done_2') }}</span><span v-else class="muted">—</span></template></el-table-column>
          <el-table-column :label="$t('quick.col_due')" width="118" class-name="rm-quick-col"><template #default="{ row }"><QuickDate :task="row" @changed="onQuickChanged" /></template></el-table-column>
          <el-table-column label="" width="70"><template #default="{ row }"><el-button link type="primary" size="small" @click.stop="$emit('open-task', row.id)">{{ $t('common.details') }}</el-button></template></el-table-column>
        </el-table>
        <div v-else class="rm-board-hint">
          <p>{{ $t('roadmapView.board_shows_five_state_lanes_shares') }}</p>
          <el-button type="primary" plain data-test="rm-go-board" @click="$emit('go-board', docId)">{{ $t('roadmapView.open_board_filtered_current_doc') }}</el-button>
        </div>
      </div>
      <div class="rm-side-col">
        <RoadmapSidebar :selection="selection" :data="data" :doc-names="docNames" :can-edit="canEdit" :can-change-status="canChangeStatus"
          @open-task="id => $emit('open-task', id)" @focus="focusNode" @remove-edge="removeEdge" @update-edge="updateEdge"
          @change-status="(t, s) => $emit('change-status', t, s)" @create-successor="t => $emit('create-task', { dependsOn: [t.id], hint: `#${t.id} ${t.title}` })"
          @cancel-run="cancelRun" @redispatch-run="redispatchRun" />
      </div>
    </div>

    <!-- v2.9.0(#1163) 派工弹窗 + 机器人抽屉(0.7.0 P2-b 起入口隐藏) -->
    <template v-if="!HIDDEN_ENTRIES.dispatch">
      <DispatchDialog v-if="canEdit" v-model="dispatchVisible" :project-id="projectId" :data="data" :selected-task-ids="[]" @created="onDispatched" />
      <RobotsDrawer ref="robotsRef" v-model="robotsVisible" :project-id="projectId" @dispatch="robotsVisible = false; dispatchVisible = true" @changed="load" @open-task="id => $emit('open-task', id)" />
    </template>
    <!-- v2.8.0(#1145) AI 面板: 补依赖 / 解释路径, 范围 = 当前选中的需求文档 -->
    <RoadmapAiPanel v-if="canAi" v-model="aiVisible" :project-id="projectId" :doc-id="docId" :doc-name="selectedDoc ? selectedDoc.title : (docId === 'none' ? $t('tasks.manual_created') : '')" @applied="load" />

    <el-dialog v-model="mermaidVisible" :title="$t('roadmapView.mermaid_text_for_ai_or_docs')" width="640px">
      <el-input :model-value="data?.mermaid || ''" type="textarea" :rows="16" readonly style="font-family: ui-monospace, Menlo, monospace; font-size: 12px;" />
      <template #footer><el-button @click="copyMermaid">{{ $t('common.copy') }}</el-button><el-button type="primary" @click="mermaidVisible = false">{{ $t('common.close') }}</el-button></template>
    </el-dialog>
  </div>
</template>

<script setup>
import { $t } from '@/i18n'
import { ref, computed, watch, onMounted, onUnmounted, provide } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useRoute } from 'vue-router'
import { Refresh } from '@element-plus/icons-vue'
import { fde } from '@/api/index.js'
import RoadmapDocRail from './RoadmapDocRail.vue'
import RoadmapDocGroups from './RoadmapDocGroups.vue'
import RoadmapCanvas from './RoadmapCanvas.vue'
import RoadmapSidebar from './RoadmapSidebar.vue'
import RoadmapAiPanel from './RoadmapAiPanel.vue'
import DispatchDialog from './DispatchDialog.vue'
import RobotsDrawer from './RobotsDrawer.vue'
import QuickAssignee from '@/components/admin/quick/QuickAssignee.vue'   // 0.7.9 规划页点头像选人 / 点日期改时间
import QuickDate from '@/components/admin/quick/QuickDate.vue'
import { HIDDEN_ENTRIES } from '@/views/admin/retired/retiredModules.js'
import { STATUS_LABELS, STATUS_TYPES, isDone } from './roadmapUtils.js'
import { docLabel, docLinkOf, docBadge } from '@/utils/taskDocSource.js'
import { groupNodesByDoc, orderDocNodes, parsePlanDoc, docFunctionsLink } from '@/utils/planByDoc.js'   // 0.7.6
import { useDocFilters } from '@/composables/useDocFilters.js'   // 0.7.6 唯一数据源 GET /tasks/filters
import '@/assets/doc-filter-popper.css'

const props = defineProps({
  projectId: { type: [Number, String], required: true },
  canEdit: { type: Boolean, default: false },          // task.edit: 建/删依赖
  canChangeStatus: { type: Boolean, default: false },
  canAi: { type: Boolean, default: false },
  canCreateDoc: { type: Boolean, default: false },     // 0.7.6 左侧「+ 新建需求文档」(task.create, 与需求文档页一致)
  initialDocId: { type: String, default: '' }          // ?doc= 预置的需求文档('none' = 手工创建)
})
const emit = defineEmits(['open-task', 'create-task', 'go-board', 'change-status', 'loaded', 'applied', 'doc-change'])

const VIEW_KEY = 'fde_roadmap_view'
const view = ref(localStorage.getItem(VIEW_KEY) || 'graph')
watch(view, v => localStorage.setItem(VIEW_KEY, v))

// ---- 左侧: 需求文档(与看板同一接口) ----
const docId = ref(parsePlanDoc(props.initialDocId))
const { docs, manualCount, otherProjectDocs, debug: docDebug, loaded: docsLoaded, load: loadDocFilters } = useDocFilters()
// 0.7.8 地址带 ?debug=1 时左侧底部显示 scope 诊断行
const route = useRoute()
const showDebug = computed(() => String(route?.query?.debug ?? '') === '1')
// 0.7.7 已作废的文档默认不在左侧; 打开「显示已作废」才列出(关掉时若正选着已作废的, 回到全部)
const showVoided = ref(false)
const loadDocs = () => loadDocFilters({ projectId: props.projectId, includeVoided: showVoided.value })
watch(showVoided, async (on) => {
  const cur = docId.value && docs.value.find(d => String(d.id) === String(docId.value))
  await loadDocs()
  if (!on && cur?.status === 'VOIDED') docId.value = ''
})
const docMap = computed(() => new Map(docs.value.map(d => [String(d.id), d])))
const docNames = computed(() => new Map(docs.value.map(d => [String(d.id), d.title])))
const selectedDoc = computed(() => (docId.value && docId.value !== 'none' ? docMap.value.get(docId.value) || null : null))

// ---- 右侧 ----
const data = ref(null)
const loading = ref(false)
const selection = ref(null)
const edgeType = ref('BLOCKS')
const highlightCritical = ref(false)
const hideDone = ref(false)
const onlyReady = ref(false)
const mermaidVisible = ref(false)
const canvasRef = ref(null)
const aiVisible = ref(false)

/** 选中的文档还没有功能(以左侧 count 为准; 左侧还没回来时看右侧接口的 0 条) */
const emptyDoc = computed(() => {
  if (!docId.value || docId.value === 'none' || !selectedDoc.value) return false
  return !selectedDoc.value.count && !(data.value?.stats?.total)
})
const emptyHintKey = computed(() => ({
  DRAFT: 'roadmapView.doc_no_functions_draft', PENDING_REVIEW: 'roadmapView.doc_no_functions_pending'
}[selectedDoc.value?.status] || 'roadmapView.doc_no_functions_hint'))

// v2.9.0(#1163) 派工轮询(有进行中派工单时每 8 秒静默刷新)
const dispatchVisible = ref(false)
const robotsVisible = ref(false)
const robotsRef = ref(null)
const runningCount = computed(() => Object.values(data.value?.runs || {}).filter(r => r.status === 'RUNNING').length)
let pollTimer = null
function schedulePoll() {
  clearTimeout(pollTimer)
  const active = (data.value?.activeDispatchCount || 0) > 0 || runningCount.value > 0
  if (!active) return
  pollTimer = setTimeout(async () => { if (!loading.value) await load({ silent: true }); schedulePoll() }, 8000)
}
async function onDispatched() { await load(); robotsRef.value?.load?.() }
async function cancelRun(r) {
  try { await ElMessageBox.confirm($t('roadmapView.cancel_robot_run_for', { p0: r.taskId }), $t('common.cancel_run'), { type: 'warning' }) } catch { return }
  try { await fde.devDispatches.cancelRun(r.id); ElMessage.success($t('common.cancelled')); await load() } catch (e) { ElMessage.error(e.message) }
}
async function redispatchRun(r) {
  try { await fde.devDispatches.redispatchRun(r.id); ElMessage.success($t('common.requeued')); await load() } catch (e) { ElMessage.error(e.message) }
}

async function load({ silent = false } = {}) {
  if (!silent) loading.value = true
  const askedFor = `${props.projectId}|${docId.value}`
  try {
    const params = docId.value ? { requirementDocId: docId.value } : {}
    const d = await fde.projects.roadmap(props.projectId, params)
    if (askedFor !== `${props.projectId}|${docId.value}`) return
    data.value = d
    // 选中项刷新后同步最新数据
    if (selection.value?.kind === 'task') {
      const n = d.nodes.find(x => x.id === selection.value.data.id)
      selection.value = n ? { kind: 'task', data: n } : null
    } else if (selection.value?.kind === 'edge') {
      const e = d.edges.find(x => x.id === selection.value.data.dependencyId)
      selection.value = e ? { kind: 'edge', data: { dependencyId: e.id, type: e.type, note: e.note, source: e.source, target: e.target } } : null
    }
    emit('loaded', d)
    schedulePoll()
  } catch (e) {
    if (askedFor !== `${props.projectId}|${docId.value}`) return
    // ?doc= 指向已删除 / 别项目的文档: 退回「全部」, 不留一个打不开的选中态
    if (docId.value && (e.status === 404 || e.code === 2004)) {
      ElMessage.warning($t('roadmapView.doc_not_found'))
      docId.value = ''
      return
    }
    if (!silent) ElMessage.error(e.message || $t('roadmapView.failed_load_roadmap'))
  } finally { if (!silent) loading.value = false }
}
function reload() { loadDocs(); return load() }
// 0.7.9 节点卡 / 侧栏 / 列表里快速改了负责人或日期: 本地已更新, 后台静默刷新(关键路径、就绪状态跟着算); 节点组件经 inject 拿到
function onQuickChanged() { load({ silent: true }) }
provide('rmQuick', { projectId: computed(() => props.projectId), changed: onQuickChanged })
watch(docId, v => { selection.value = null; emit('doc-change', v || ''); load() })

async function onDocCreated(doc) {
  await loadDocs()
  docId.value = String(doc.id)   // 新文档自动选中(0 个功能 → 空态引导去拆解)
}

// 从文档详情批准 / 拆解完切回来: 窗口重新可见时静默刷新左侧(数字跟着变), 30 秒内不重复
let lastFocusReload = 0
function onVisible() {
  if (document.visibilityState !== 'visible' || Date.now() - lastFocusReload < 30000) return
  lastFocusReload = Date.now()
  loadDocs(); load({ silent: true })
}
onMounted(() => { lastFocusReload = Date.now(); loadDocs(); load(); document.addEventListener('visibilitychange', onVisible) })
onUnmounted(() => { clearTimeout(pollTimer); document.removeEventListener('visibilitychange', onVisible) })

// 未选文档: 全部功能按文档分组(组的顺序与左侧一致, 手工创建垫底)
const groups = computed(() => (data.value && !docId.value ? groupNodesByDoc(data.value.nodes, docs.value) : []))

// 选中文档: 按清单编号排(无编号按 sort_order), 再交给 dagre(同层上下顺序跟着走)
const graphData = computed(() => {
  if (!data.value) return data.value
  let nodes = orderDocNodes(data.value.nodes)
  let edges = data.value.edges
  if (hideDone.value) {
    nodes = nodes.filter(n => !isDone(n.status))
    const keep = new Set(nodes.map(n => n.id))
    edges = edges.filter(e => keep.has(e.source) && keep.has(e.target))
  }
  // v2.12.0(#1261) 只看可开工: 保留 ready 节点(其前置可能已被滤掉, 故只过滤节点)
  if (onlyReady.value) nodes = nodes.filter(n => n.ready)
  return { ...data.value, nodes, edges }
})
const listRows = computed(() => orderDocNodes((data.value?.nodes || []).filter(n => !n.external)))

async function onConnect({ predecessorId, successorId, type }) {
  try {
    await fde.taskDependencies.add({ predecessorId, successorId, type })
    ElMessage.success(type === 'FEEDBACK' ? $t('roadmapView.loop_created') : $t('roadmapView.dependency_created'))
    await load()
  } catch (e) {
    // 成环: 后端 9006 带环路, 直接把原话展示(含 #id 标题)
    ElMessage({ type: 'error', message: e.message || $t('roadmapView.failed_create_dependency'), duration: 5000, showClose: true })
  }
}
async function removeEdge(e) {
  const id = e.dependencyId || e.id
  try {
    await ElMessageBox.confirm($t('roadmapView.remove_dependency', { p0: e.source, p1: e.target }), $t('common.remove_dependency'), { type: 'warning' })
  } catch { return }
  try { await fde.taskDependencies.remove(id); ElMessage.success($t('roadmapView.removed')); selection.value = null; await load() }
  catch (err) { ElMessage.error(err.message) }
}
async function updateEdge(e, patch) {
  try { await fde.taskDependencies.update(e.dependencyId || e.id, patch); await load() }
  catch (err) { ElMessage({ type: 'error', message: err.message, duration: 5000, showClose: true }) }
}
function focusNode(id) {
  const n = data.value?.nodes.find(x => x.id === String(id))
  if (n) selection.value = { kind: 'task', data: n }
}
async function copyMermaid() {
  try { await navigator.clipboard.writeText(data.value?.mermaid || ''); ElMessage.success($t('common.copied')) } catch { ElMessage.warning($t('common.copy_failed_please_select_manually')) }
}

defineExpose({ reload, refit: () => canvasRef.value?.refit?.(), currentDocId: () => docId.value, setDoc: (id) => { docId.value = parsePlanDoc(id) } })
</script>

<style scoped>
.rm-view { display: flex; flex-direction: column; gap: 10px; container-type: inline-size; }
.rm-toolbar { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.rm-toolbar-hint { font-size: 12px; color: #a8a29e; }
.rm-toolbar-right { margin-left: auto; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.rm-edge-switch { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: #78716c; }
.rm-body { display: grid; grid-template-columns: 232px minmax(0, 1fr) 244px; gap: 12px; align-items: start; }
.rm-rail-col { background: #fafaf9; border-radius: 10px; padding: 8px; max-height: 660px; overflow-y: auto; min-width: 0; }
.rm-main { min-width: 0; }
.rm-side-col { background: #fafaf9; border-radius: 10px; padding: 12px; min-height: 200px; max-height: 660px; overflow-y: auto; }
.rm-doc-bar { display: flex; align-items: center; gap: 10px; padding: 6px 10px; margin-bottom: 8px; background: #fff7ed; border: 1px dashed #f5c9b3; border-radius: 8px; font-size: 12px; flex-wrap: wrap; min-width: 0; }
.rm-doc-bar-name { font-weight: 600; color: #1c1917; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1 1 140px; font-size: 13px; }
.rm-doc-bar-stats { color: #57534e; white-space: nowrap; }
.rm-doc-bar-go { margin-left: auto; color: #9a5b13; text-decoration: none; white-space: nowrap; }
.rm-doc-bar-go:hover { text-decoration: underline; }
.rm-doc-guide { min-height: 300px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 16px; border: 1px dashed #eae7e2; border-radius: 10px; background: #fafaf9; }
.rm-doc-guide-title { margin: 0; font-size: 16px; font-weight: 600; color: #1c1917; text-align: center; }
.rm-doc-guide-text { max-width: 460px; margin: 0 0 4px; text-align: center; font-size: 13px; line-height: 1.6; color: #78716c; overflow-wrap: anywhere; }
.rm-board-hint { height: 300px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; color: #78716c; font-size: 13px; border: 1px dashed #eae7e2; border-radius: 10px; text-align: center; padding: 0 16px; }
.rm-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #57534e; }
.muted { color: #a8a29e; } .ok { color: #2e7d4f; font-weight: 600; } .bad { color: #b91c1c; font-weight: 600; }
/* v2.8.1(#1148) 内容栏窄时: 文档列表放到上方整行(限高滚动), 侧栏收窄 */
/* 中等宽度(项目页 1440 带项目侧栏时规划区约 840px): 文档列表仍在左侧, 统计栏挪到主区下方 */
@container (max-width: 1040px) {
  .rm-body { grid-template-columns: 210px minmax(0, 1fr); }
  .rm-rail-col { grid-row: 1 / span 2; max-height: 900px; }
  .rm-side-col { grid-column: 2; min-height: 0; }
}
@container (max-width: 720px) {
  .rm-body { grid-template-columns: minmax(0, 1fr); }
  .rm-rail-col { grid-row: auto; max-height: 280px; }
  .rm-side-col { grid-column: auto; }
}
@container (max-width: 520px) {
  .rm-toolbar { gap: 8px; }
  .rm-toolbar-right { margin-left: 0; }
  .rm-doc-bar-go { margin-left: 0; }
}
</style>
