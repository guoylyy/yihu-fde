<template>
  <div class="rdd-page" data-test="rdd-page">
    <div class="rdd-crumb">
      <router-link :to="backTo" class="rdd-back"><el-icon><ArrowLeft /></el-icon>{{ $t('reqdoc.back_list') }}</router-link>
      <span v-if="project" class="rdd-proj">{{ project.code }} {{ project.name }}</span>
    </div>

    <el-skeleton v-if="loading && !doc" :rows="8" animated />
    <el-result v-else-if="loadError" icon="warning" :title="loadError">
      <template #extra><el-button @click="load">{{ $t('common.retry') }}</el-button></template>
    </el-result>

    <template v-else-if="doc">
      <!-- 头部: 标题 / 状态 / 版本 / 人 + 按钮 -->
      <header class="rdd-head" data-test="rdd-head">
        <div class="rdd-head-main">
          <div class="rdd-title-row">
            <span class="rdd-no">{{ doc.docNo }}</span>
            <h1 class="rdd-title" data-test="rdd-title">{{ doc.title }}</h1>
          </div>
          <div class="rdd-badges">
            <el-tag :type="statusTag(doc.status)" effect="light" data-test="rdd-status">{{ $t(statusKey(doc.status)) }}</el-tag>
            <el-tag type="info" effect="plain">{{ $t('reqdoc.version', { v: doc.version }) }}</el-tag>
            <el-tag v-if="doc.docType !== 'MD'" type="info" effect="plain">{{ $t(`reqdoc.doc_type.${doc.docType}`) }}</el-tag>
            <span class="rdd-people">
              <span>{{ $t('reqdoc.created_by', { name: doc.createdByName || '—' }) }}</span>
              <span v-if="doc.submittedByName">{{ $t('reqdoc.submitted_by', { name: doc.submittedByName, time: fmtTime(doc.submittedAt) }) }}</span>
              <span v-if="lastDecision" data-test="rdd-decider">{{ $t(lastDecision.action === 'APPROVE' ? 'reqdoc.approved_by' : 'reqdoc.rejected_by', { name: lastDecision.operatorName, time: fmtTime(lastDecision.decidedAt) }) }}</span>
            </span>
          </div>
          <div v-if="acts.waitingReview" class="rdd-wait">{{ $t('reqdoc.waiting_review') }}</div>
          <div v-if="doc.status === 'REJECTED' && lastDecision?.comment" class="rdd-reject-note">「{{ lastDecision.comment }}」</div>
          <div v-if="doc.status === 'APPROVED'" class="rdd-readonly" data-test="rdd-readonly">{{ $t('reqdoc.approved_readonly') }}</div>
        </div>
        <div class="rdd-actions" data-test="rdd-actions">
          <el-button v-if="acts.edit" :icon="Edit" data-test="rdd-edit" @click="editOpen = true">{{ $t('reqdoc.btn_edit') }}</el-button>
          <el-button v-else-if="acts.editLocked" :icon="Edit" data-test="rdd-edit-locked" @click="explainNewVersion">{{ $t('reqdoc.btn_edit') }}</el-button>
          <el-button v-if="acts.submit" type="primary" data-test="rdd-submit" :loading="busy === 'submit'" @click="doSubmit">{{ $t('reqdoc.btn_submit') }}</el-button>
          <el-button v-if="acts.approve" type="success" data-test="rdd-approve" :loading="busy === 'approve'" @click="doApprove">{{ $t('reqdoc.btn_approve') }}</el-button>
          <el-button v-if="acts.reject" type="danger" plain data-test="rdd-reject" :loading="busy === 'reject'" @click="doReject">{{ $t('reqdoc.btn_reject') }}</el-button>
          <el-button v-if="acts.revoke" data-test="rdd-revoke" :loading="busy === 'revoke'" @click="doRevoke">{{ $t('reqdoc.btn_revoke') }}</el-button>
          <a v-if="acts.download" :href="doc.originalUrl" target="_blank" rel="noopener" :download="doc.originalName || ''" class="rdd-link-btn" data-test="rdd-download">
            <el-button :icon="Download">{{ $t('reqdoc.btn_download') }}</el-button>
          </a>
          <el-button :icon="Share" data-test="rdd-export" :loading="busy === 'export'" @click="doExport">{{ $t('reqdoc.btn_export') }}</el-button>
        </div>
      </header>

      <div class="rdd-grid" :class="{ 'no-toc': !showTocColumn }">
        <!-- 正文 -->
        <section class="rdd-doc" data-test="rdd-doc">
          <template v-if="isPdf">
            <iframe :src="doc.originalUrl" class="rdd-pdf" :title="doc.title" data-test="rdd-pdf"></iframe>
            <a :href="doc.originalUrl" target="_blank" rel="noopener" class="rdd-pdf-open">{{ $t('reqdoc.pdf_open') }}</a>
          </template>
          <template v-else>
            <!-- 窄屏: 目录折叠在正文上方 -->
            <details v-if="!showTocColumn && toc.length" class="rdd-toc-inline" data-test="rdd-toc-inline">
              <summary>{{ $t('reqdoc.toc') }}</summary>
              <a v-for="h in toc" :key="h.id" :href="`#${h.id}`" :class="`d${h.depth}`" @click.prevent="jump(h.id)">{{ h.text }}</a>
            </details>
            <div v-if="contentHtml" ref="bodyRef" class="rd-md rdd-md" data-test="rdd-md" v-html="contentHtml"></div>
            <el-empty v-else :description="$t('reqdoc.no_content')" :image-size="80" />
          </template>
        </section>

        <!-- 目录(宽屏吸顶) -->
        <nav v-if="showTocColumn" class="rdd-toc" data-test="rdd-toc">
          <div class="rdd-toc-inner">
            <div class="rdd-toc-title">{{ $t('reqdoc.toc') }}</div>
            <a
              v-for="h in toc" :key="h.id" :href="`#${h.id}`" :class="[`d${h.depth}`, { active: activeHead === h.id }]"
              @click.prevent="jump(h.id)"
            >{{ h.text }}</a>
            <div v-if="!toc.length" class="rdd-muted">{{ $t('reqdoc.no_toc') }}</div>
          </div>
        </nav>

        <!-- 右栏: 功能清单 / 评论 / 审批轨迹 -->
        <aside class="rdd-side" data-test="rdd-side">
          <el-tabs v-model="sideTab" class="rdd-tabs">
            <el-tab-pane name="functions">
              <template #label><span data-test="rdd-tab-functions">{{ $t('reqdoc.tab_functions') }} <em class="rdd-count" data-test="rdd-fn-total">{{ doc.functionCount }}</em></span></template>
              <div class="rdd-fn-bar">
                <span v-if="!drafts && doc.functionCount" class="rdd-muted" data-test="rdd-fn-done">{{ $t('reqdoc.functions_done', { d: doneCount, n: doc.functionCount }) }}</span>
                <span class="rdd-spacer"></span>
                <template v-if="acts.extract">
                  <el-button v-if="drafts" size="small" @click="drafts = null">{{ $t('reqdoc.cancel_draft') }}</el-button>
                  <el-button v-if="!isPdf || doc.contentMd" size="small" :loading="busy === 'extract'" data-test="rdd-extract" @click="doExtract">
                    {{ drafts || doc.functionCount ? $t('reqdoc.extract_again') : $t('reqdoc.extract') }}
                  </el-button>
                  <el-button v-if="drafts" size="small" type="primary" :disabled="!drafts.length" :loading="busy === 'confirm'" data-test="rdd-confirm" @click="doConfirm">{{ $t('reqdoc.confirm_import') }}</el-button>
                </template>
              </div>
              <el-alert v-if="drafts" type="info" :closable="false" show-icon class="rdd-draft-alert" :title="$t('reqdoc.draft_banner', { n: drafts.length })" />
              <el-table
                v-if="fnRows.length" :data="fnRows" size="small" class="rdd-fn-table" data-test="rdd-fn-table"
                :row-key="r => r._key" 
              >
                <el-table-column :label="$t('reqdoc.f_no')" width="56">
                  <template #default="{ row }"><span class="rd-mono">{{ row.itemNo || '—' }}</span></template>
                </el-table-column>
                <el-table-column :label="$t('reqdoc.f_name')" min-width="96">
                  <template #default="{ row }"><span class="rdd-fn-name">{{ row.name }}</span></template>
                </el-table-column>
                <el-table-column :label="$t('reqdoc.f_ac')" min-width="110">
                  <template #default="{ row }"><span class="rdd-ac">{{ row.acceptanceCriteria || '—' }}</span></template>
                </el-table-column>
                <el-table-column :label="$t('reqdoc.f_priority')" width="60">
                  <template #default="{ row }"><el-tag size="small" :type="PRIORITY_TAG[row.priority] || undefined" effect="plain">{{ priorityLabel(row.priority) }}</el-tag></template>
                </el-table-column>
                <el-table-column :label="$t('reqdoc.f_status')" width="72">
                  <template #default="{ row }">
                    <el-tag v-if="drafts" size="small" type="info" effect="plain">{{ $t('reqdoc.draft_tag') }}</el-tag>
                    <span v-else :class="{ 'rdd-done': row.done }">{{ taskStatusLabel(row.status) }}</span>
                  </template>
                </el-table-column>
                <el-table-column :label="drafts ? '' : $t('reqdoc.f_assignee')" width="68">
                  <template #default="{ row, $index }">
                    <el-button v-if="drafts" link type="danger" size="small" :title="$t('reqdoc.f_remove')" @click="drafts.splice($index, 1)"><el-icon><Delete /></el-icon></el-button>
                    <span v-else class="rdd-muted">{{ assigneeName(row.assigneeId) }}</span>
                  </template>
                </el-table-column>
              </el-table>
              <div v-else class="rdd-empty-tab">{{ $t('reqdoc.no_functions') }}</div>
            </el-tab-pane>

            <el-tab-pane name="comments">
              <template #label><span data-test="rdd-tab-comments">{{ $t('reqdoc.tab_comments') }} <em class="rdd-count">{{ comments.length || doc.commentCount }}</em></span></template>
              <div class="rdd-comments" data-test="rdd-comments">
                <div v-for="c in comments" :key="c.id" class="rdd-comment" data-test="rdd-comment">
                  <div class="rdd-comment-head">
                    <b>{{ c.authorName || '—' }}</b>
                    <span class="rdd-muted">{{ fmtTime(c.createdAt) }} · {{ $t('reqdoc.comment_version', { v: c.docVersion }) }}</span>
                    <el-tag v-if="c.resolved" size="small" type="success" effect="plain">{{ $t('reqdoc.comment_resolved') }}</el-tag>
                  </div>
                  <div class="rdd-comment-body">{{ c.body }}</div>
                </div>
                <div v-if="!comments.length" class="rdd-empty-tab">{{ $t('reqdoc.no_comments') }}</div>
              </div>
              <div class="rdd-comment-new">
                <el-input v-model="newComment" type="textarea" :autosize="{ minRows: 2, maxRows: 6 }" maxlength="10000" :placeholder="$t('reqdoc.comment_ph')" data-test="rdd-comment-input" />
                <el-button type="primary" size="small" :disabled="!newComment.trim()" :loading="busy === 'comment'" data-test="rdd-comment-send" @click="sendComment">{{ $t('reqdoc.comment_send') }}</el-button>
              </div>
            </el-tab-pane>

            <el-tab-pane name="approvals">
              <template #label><span data-test="rdd-tab-approvals">{{ $t('reqdoc.tab_approvals') }} <em class="rdd-count">{{ doc.approvals.length }}</em></span></template>
              <el-timeline v-if="doc.approvals.length" class="rdd-trail" data-test="rdd-trail">
                <el-timeline-item
                  v-for="a in doc.approvals" :key="a.id" :timestamp="fmtTime(a.decidedAt)" :type="ACTION_DOT[a.action]" placement="top"
                  data-test="rdd-trail-item"
                >
                  <div class="rdd-trail-line">{{ $t('reqdoc.approval_line', { name: a.operatorName || '—', v: a.docVersion, action: $t(actionKey(a.action)) }) }}</div>
                  <div v-if="a.comment" class="rdd-trail-comment">{{ a.comment }}</div>
                </el-timeline-item>
              </el-timeline>
              <div v-else class="rdd-empty-tab">{{ $t('reqdoc.no_approvals') }}</div>
            </el-tab-pane>
          </el-tabs>
        </aside>
      </div>

      <ReqDocEditorDialog v-model="editOpen" :doc="doc" @saved="onSaved" />
    </template>
  </div>
</template>

<script setup>
// 0.7.0 P1-b1 需求文档详情: 头部(状态 / 版本 / 人 / 按状态与权限的按钮) + 正文(Markdown 渲染 + 目录锚点; PDF 内嵌原件)
// + 右栏 Tabs(功能清单: 解析 → 草稿核对 → 确认入库; 评论: 只读列表 + 文档级新评论; 审批轨迹)。
// 宽屏三栏(正文 / 目录 / 右栏), <1280 目录折进正文上方, 手机单列
import { ref, computed, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowLeft, Edit, Download, Share, Delete } from '@element-plus/icons-vue'
import { $t } from '@/i18n'
import { taskStatusLabel } from '@/utils/labels.js'
import { fde } from '@/api/index.js'
import { can } from '@/api/permissions.js'
import { renderSafeMarkdown } from '@/utils/safeMarkdown.js'
import { useResponsive } from '@/composables/useResponsive.js'
import ReqDocEditorDialog from './ReqDocEditorDialog.vue'
import {
  statusKey, statusTag, actionKey, ACTION_DOT, PRIORITY_TAG, fmtTime, docActions, tocFromHeadings,
  exportFilename, filenameFromDisposition
} from './reqDocUtils.js'

const route = useRoute()
const { width } = useResponsive()
const me = (() => { try { return JSON.parse(localStorage.getItem('fde_internal_user') || 'null') } catch { return null } })()

const doc = ref(null)
const project = ref(null)
const loading = ref(false)
const loadError = ref('')
const busy = ref('')
const sideTab = ref('functions')
const drafts = ref(null)
const comments = ref([])
const newComment = ref('')
const editOpen = ref(false)
const bodyRef = ref(null)
const toc = ref([])
const activeHead = ref('')

const isPdf = computed(() => doc.value?.docType === 'PDF' && !!doc.value?.originalUrl)
const showTocColumn = computed(() => !isPdf.value && width.value >= 1280)
const contentHtml = computed(() => (doc.value?.contentMd ? renderSafeMarkdown(doc.value.contentMd) : ''))
const lastDecision = computed(() => [...(doc.value?.approvals || [])].reverse().find(a => a.action === 'APPROVE' || a.action === 'REJECT') || null)
const acts = computed(() => docActions(doc.value, { userId: me?.id, role: me?.role, managerId: project.value?.managerId, can }))
const doneCount = computed(() => (doc.value?.functions || []).filter(f => f.done).length)
const backTo = computed(() => ({ path: '/admin/requirement-docs', query: doc.value ? { projectId: String(doc.value.projectId) } : {} }))

const fnRows = computed(() => (drafts.value
  ? drafts.value.map((d, i) => ({ ...d, _key: `d${i}-${d.line}` }))
  : (doc.value?.functions || []).map(f => ({ ...f, _key: `f${f.id}` }))))

const PRIORITY_KEYS = { URGENT: 'common.urgent', HIGH: 'common.high', MEDIUM: 'common.medium', LOW: 'common.low' }
const priorityLabel = p => (PRIORITY_KEYS[p] ? $t(PRIORITY_KEYS[p]) : p || '—')

const engineerNames = computed(() => {
  const m = new Map()
  for (const mem of project.value?.members || []) {
    if (mem.engineer?.id) m.set(String(mem.engineer.id), mem.engineer.user?.name || mem.user?.name || '')
  }
  return m
})
const assigneeName = id => (id ? engineerNames.value.get(String(id)) || `#${id}` : $t('reqdoc.unassigned'))

// ---------------- 加载 ----------------
async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const d = await fde.requirementDocs.detail(route.params.id)
    doc.value = d
    loadProject(d.projectId)
    loadComments()
  } catch (e) {
    loadError.value = e.message
  } finally {
    loading.value = false
  }
}
async function loadProject(pid) {
  if (project.value && String(project.value.id) === String(pid)) return
  try {
    // 列表接口带 managerId 与在岗成员(工程师 id → 姓名), 比详情轻
    const r = await fde.projects.list({ page_size: 200 })
    project.value = (r.list || []).find(p => String(p.id) === String(pid)) || null
  } catch { project.value = null }
}
async function loadComments() {
  try {
    const r = await fde.requirementDocs.comments(route.params.id)
    comments.value = r.list || []
  } catch { /* 评论加载失败不挡正文 */ }
}
async function reload() {
  const d = await fde.requirementDocs.detail(route.params.id)
  doc.value = d
}

// ---------------- 目录 ----------------
let observer = null
function buildToc() {
  observer?.disconnect()
  const root = bodyRef.value
  if (!root) { toc.value = []; return }
  const nodes = [...root.querySelectorAll('h1, h2, h3')]
  nodes.forEach((n, i) => { n.id = `rd-h-${i + 1}` })
  toc.value = tocFromHeadings(nodes.map(n => ({ tag: n.tagName, text: n.textContent, id: n.id })))
  if (typeof IntersectionObserver !== 'undefined' && nodes.length) {
    observer = new IntersectionObserver((entries) => {
      const vis = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
      if (vis[0]) activeHead.value = vis[0].target.id
    }, { rootMargin: '-70px 0px -70% 0px' })
    nodes.forEach(n => observer.observe(n))
  }
}
watch(contentHtml, () => nextTick(buildToc))
function jump(id) {
  const el = document.getElementById(id)
  if (!el) return
  el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  activeHead.value = id
}

// ---------------- 状态迁移 ----------------
async function run(kind, fn, okKey) {
  busy.value = kind
  try {
    await fn()
    ElMessage.success($t(okKey))
    await reload()
  } catch (e) {
    if (e !== 'cancel' && e !== 'close') ElMessage.error(e.message || String(e))
  } finally {
    busy.value = ''
  }
}
async function doSubmit() {
  try { await ElMessageBox.confirm($t('reqdoc.submit_confirm'), $t('reqdoc.btn_submit'), { type: 'info' }) } catch { return }
  run('submit', () => fde.requirementDocs.submit(doc.value.id), 'reqdoc.done_submit')
}
async function doApprove() {
  let comment = ''
  try {
    const r = await ElMessageBox.prompt($t('reqdoc.approve_prompt'), $t('reqdoc.btn_approve'), { inputType: 'textarea', confirmButtonText: $t('reqdoc.btn_approve') })
    comment = r.value || ''
  } catch { return }
  run('approve', () => fde.requirementDocs.approve(doc.value.id, comment.trim()), 'reqdoc.done_approve')
}
async function doReject() {
  let comment = ''
  try {
    const r = await ElMessageBox.prompt($t('reqdoc.reject_prompt'), $t('reqdoc.btn_reject'), {
      inputType: 'textarea', confirmButtonText: $t('reqdoc.btn_reject'), confirmButtonClass: 'el-button--danger',
      inputValidator: v => (String(v || '').trim() ? true : $t('reqdoc.reject_required'))
    })
    comment = r.value
  } catch { return }
  run('reject', () => fde.requirementDocs.reject(doc.value.id, comment.trim()), 'reqdoc.done_reject')
}
async function doRevoke() {
  try { await ElMessageBox.confirm($t('reqdoc.revoke_confirm'), $t('reqdoc.btn_revoke'), { type: 'warning' }) } catch { return }
  run('revoke', () => fde.requirementDocs.revoke(doc.value.id), 'reqdoc.done_revoke')
}

// ---------------- 功能清单 ----------------
async function doExtract() {
  busy.value = 'extract'
  try {
    const r = await fde.requirementDocs.extract(doc.value.id)
    drafts.value = r.items || []
    sideTab.value = 'functions'
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = ''
  }
}
async function doConfirm() {
  busy.value = 'confirm'
  try {
    const items = drafts.value.map(({ itemNo, name, description, acceptanceCriteria, priority }) => ({ itemNo, name, description, acceptanceCriteria, priority }))
    const r = await fde.requirementDocs.confirmFunctions(doc.value.id, items)
    ElMessage.success($t('reqdoc.imported', { c: r.created, u: r.updated }))
    drafts.value = null
    await reload()
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = ''
  }
}

// ---------------- 评论 ----------------
async function sendComment() {
  const body = newComment.value.trim()
  if (!body) return
  busy.value = 'comment'
  try {
    const c = await fde.requirementDocs.addComment(doc.value.id, { body })
    comments.value = [...comments.value, c]
    newComment.value = ''
    ElMessage.success($t('reqdoc.comment_sent'))
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = ''
  }
}

// ---------------- 导出 / 编辑 ----------------
async function doExport() {
  busy.value = 'export'
  try {
    const res = await fde.requirementDocs.exportFile(doc.value.id)
    if (!res.ok) {
      const j = await res.json().catch(() => ({}))
      throw new Error(j.message || `HTTP ${res.status}`)
    }
    const blob = await res.blob()
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = filenameFromDisposition(res.headers.get('content-disposition')) || exportFilename(doc.value)
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    ElMessage.success($t('reqdoc.exported'))
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = ''
  }
}
async function onSaved() { await reload() }
// 0.7.0 P1-b2 已批准只读: 改内容要走新版本(版本 +1 重新评审), 本轮只提示
function explainNewVersion() {
  ElMessageBox.alert($t('reqdoc.new_version_hint'), $t('reqdoc.new_version_title'), { type: 'info', confirmButtonText: $t('reqdoc.got_it') }).catch(() => {})
}

watch(() => route.params.id, (id, old) => { if (id && id !== old) { drafts.value = null; load() } })
onMounted(load)
onBeforeUnmount(() => observer?.disconnect())
</script>

<style scoped>
.rdd-page { min-width: 0; }
.rdd-crumb { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; font-size: 13px; min-width: 0; }
.rdd-back { display: inline-flex; align-items: center; gap: 4px; color: #5c574f; text-decoration: none; flex-shrink: 0; }
.rdd-back:hover { color: #1c1917; }
.rdd-proj { color: #8a847a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }

.rdd-head { display: flex; gap: 16px; align-items: flex-start; justify-content: space-between; background: #fff; border: 1px solid rgba(28, 25, 23, .08); border-radius: 12px; padding: 16px 18px; margin-bottom: 14px; }
.rdd-head-main { min-width: 0; flex: 1; }
.rdd-title-row { display: flex; align-items: baseline; gap: 10px; min-width: 0; }
.rdd-no { font-family: ui-monospace, Menlo, monospace; font-size: 12px; color: #8a847a; flex-shrink: 0; }
.rdd-title { margin: 0; font-size: 20px; font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; }
.rdd-badges { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
.rdd-people { display: inline-flex; flex-wrap: wrap; gap: 4px 12px; margin-left: 6px; font-size: 12px; color: #8a847a; }
.rdd-wait { margin-top: 8px; font-size: 12px; color: #b3771e; }
.rdd-readonly { margin-top: 8px; font-size: 12px; color: #2e7d4f; }
.rdd-reject-note { margin-top: 8px; font-size: 13px; color: #c0392b; overflow-wrap: anywhere; }
.rdd-actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; max-width: 50%; }
.rdd-actions .el-button + .el-button { margin-left: 0; }
.rdd-link-btn { text-decoration: none; }

.rdd-grid { display: grid; grid-template-columns: minmax(0, 1fr) 156px minmax(420px, 520px); gap: 14px; align-items: start; }
.rdd-grid.no-toc { grid-template-columns: minmax(0, 1fr) minmax(420px, 520px); }
.rdd-doc { background: #fff; border: 1px solid rgba(28, 25, 23, .08); border-radius: 12px; padding: 18px 22px; min-width: 0; }
.rdd-pdf { width: 100%; height: 78vh; border: 1px solid rgba(28, 25, 23, .1); border-radius: 6px; background: #f6f5f2; }
.rdd-pdf-open { display: inline-block; margin-top: 8px; font-size: 13px; color: #1c1917; }

.rdd-toc { position: sticky; top: 76px; min-width: 0; }
.rdd-toc-inner { max-height: calc(100vh - 96px); overflow-y: auto; padding: 4px 0 4px 10px; border-left: 2px solid rgba(28, 25, 23, .08); }
.rdd-toc-title { font-size: 12px; font-weight: 600; color: #8a847a; margin-bottom: 6px; letter-spacing: .04em; }
.rdd-toc a, .rdd-toc-inline a { display: block; font-size: 13px; line-height: 1.4; padding: 4px 0; color: #5c574f; text-decoration: none; overflow-wrap: anywhere; }
.rdd-toc a:hover { color: #1c1917; }
.rdd-toc a.active { color: #1c1917; font-weight: 600; }
.rdd-toc a.d1, .rdd-toc-inline a.d1 { padding-left: 10px; }
.rdd-toc a.d2, .rdd-toc-inline a.d2 { padding-left: 20px; font-size: 12px; }
.rdd-toc-inline { margin: -4px 0 12px; padding: 8px 12px; background: #faf9f7; border-radius: 8px; }
.rdd-toc-inline summary { cursor: pointer; font-size: 13px; font-weight: 600; color: #5c574f; }

.rdd-side { background: #fff; border: 1px solid rgba(28, 25, 23, .08); border-radius: 12px; padding: 4px 14px 14px; min-width: 0; position: sticky; top: 76px; max-height: calc(100vh - 92px); overflow-y: auto; }
.rdd-tabs :deep(.el-tabs__item) { padding: 0 12px; }
.rdd-count { font-style: normal; font-size: 11px; color: #8a847a; font-family: ui-monospace, Menlo, monospace; margin-left: 2px; }
.rdd-fn-bar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
.rdd-fn-bar .el-button + .el-button { margin-left: 0; }
.rdd-spacer { flex: 1; }
.rdd-draft-alert { margin-bottom: 8px; }
.rdd-draft-alert :deep(.el-alert__title) { font-size: 12px; line-height: 1.5; }
.rdd-fn-table { width: 100%; }
.rdd-fn-table :deep(.cell) { padding: 0 6px; }
.rdd-fn-name { font-weight: 500; }
.rdd-ac { white-space: pre-line; font-size: 12px; color: #5c574f; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
.rdd-done { color: #2e7d4f; }
.rd-mono { font-family: ui-monospace, Menlo, monospace; font-size: 12px; }
.rdd-muted { color: #8a847a; font-size: 12px; }
.rdd-empty-tab { color: #8a847a; font-size: 13px; padding: 18px 4px; line-height: 1.6; }

.rdd-comments { max-height: 52vh; overflow-y: auto; }
.rdd-comment { padding: 10px 0; border-bottom: 1px solid rgba(28, 25, 23, .06); }
.rdd-comment-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; }
.rdd-comment-body { margin-top: 4px; font-size: 13px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
.rdd-comment-new { display: flex; flex-direction: column; align-items: flex-end; gap: 8px; margin-top: 12px; }

.rdd-trail { padding: 6px 0 0 2px; }
.rdd-trail-line { font-size: 13px; }
.rdd-trail-comment { margin-top: 4px; font-size: 12px; color: #5c574f; background: #faf9f7; padding: 6px 8px; border-radius: 6px; white-space: pre-wrap; overflow-wrap: anywhere; }

@media (max-width: 1023px) {
  .rdd-grid, .rdd-grid.no-toc { grid-template-columns: minmax(0, 1fr); }
  .rdd-side { position: static; max-height: none; overflow: visible; }
}
@media (max-width: 767px) {
  .rdd-head { flex-direction: column; padding: 14px; }
  .rdd-actions { max-width: none; justify-content: flex-start; }
  .rdd-title { font-size: 18px; }
  .rdd-doc { padding: 14px; }
  .rdd-people { margin-left: 0; width: 100%; }
  .rdd-pdf { height: 60vh; }
}
</style>

<style>
/* 布局的 el-main 是 overflow:auto, 会让目录 / 右栏的 position:sticky 失效(页面是 window 滚动)。
   只在需求文档详情页放开, 不动其他页面 */
.el-main:has(.rdd-page) { overflow: visible; }
</style>
