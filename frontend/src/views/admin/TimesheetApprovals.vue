<template>
  <div class="tsa-page" data-test="tsa-page">
    <!-- 0.8.5 工时审批台: 按「人 · 日期」一张卡一张卡审; 卡里是这个人当天全部报工, 每条可单独通过 / 驳回, 也能本卡全通过; 可回复 -->
    <div class="tsa-header">
      <h2 class="tsa-title">{{ $t('tsApproval.title') }}</h2>
      <div class="tsa-stats" data-test="tsa-stats">
        <span class="stat"><b data-test="tsa-stat-pending">{{ summary.pending }}</b> {{ $t('tsApproval.stat_pending') }}</span>
        <span class="stat"><b data-test="tsa-stat-people">{{ summary.pendingPeople }}</b> {{ $t('tsApproval.stat_people') }}</span>
        <span class="stat"><b data-test="tsa-stat-reviewed">{{ summary.reviewed }}</b> {{ $t('tsApproval.stat_reviewed') }}
          <em>{{ $t('tsApproval.stat_reviewed_detail', { a: summary.approved, r: summary.rejected }) }}</em></span>
      </div>
    </div>

    <el-card shadow="never" class="tsa-toolbar">
      <div class="tb-row">
        <div class="tb-date" data-test="tsa-date">
          <el-date-picker v-model="dateValue" type="date" value-format="YYYY-MM-DD" :clearable="false"
            :disabled="filters.date === 'all'" :placeholder="$t('tsApproval.pick_date')" style="width: 150px;" @change="onDatePicked" />
          <el-checkbox :model-value="filters.date === 'all'" data-test="tsa-all-dates" @change="toggleAllDates">{{ $t('tsApproval.all_dates') }}</el-checkbox>
          <el-button v-if="summary.latestPendingDate && filters.date !== summary.latestPendingDate" link type="primary" size="small" data-test="tsa-latest" @click="gotoDate(summary.latestPendingDate)">
            {{ $t('tsApproval.latest_pending', { d: summary.latestPendingDate }) }}
          </el-button>
        </div>
        <el-radio-group v-model="filters.status" size="small" data-test="tsa-status" @change="reload">
          <el-radio-button v-for="s in STATUS_OPTIONS" :key="s" :value="s">{{ $t('tsApproval.status_' + s.toLowerCase()) }}</el-radio-button>
        </el-radio-group>
        <el-input v-model="filters.q" clearable :placeholder="$t('tsApproval.search_ph')" class="tb-search" data-test="tsa-search"
          @keyup.enter="reload" @clear="reload" />
      </div>
      <div class="tb-keys" data-test="tsa-keys">{{ $t('tsApproval.key_hint') }}</div>
    </el-card>

    <div v-loading="loading" class="tsa-body">
      <el-empty v-if="!loading && !cards.length" :description="$t(filters.status === 'PENDING' ? 'tsApproval.empty_pending' : 'tsApproval.empty')" data-test="tsa-empty" />

      <template v-else-if="cards.length">
        <!-- 左: 队列(桌面) -->
        <aside v-if="!isMobile" class="tsa-queue" data-test="tsa-queue">
          <div v-for="(c, i) in cards" :key="c.key" class="q-item" :class="{ active: i === cur, done: c.status !== 'PENDING' }"
            :data-test="'tsa-q-' + i" @click="selectCard(i)">
            <div class="q-name">{{ c.name }}</div>
            <div class="q-meta">{{ c.date }} · {{ c.totalHours }}h</div>
            <el-tag size="small" :type="cardTagType(c.status)" effect="light">{{ cardStatusText(c) }}</el-tag>
          </div>
          <el-button v-if="nextCursor" size="small" text :loading="loadingMore" data-test="tsa-more" @click="loadMore">{{ $t('tsApproval.load_more') }}</el-button>
        </aside>

        <!-- 右: 当前卡 -->
        <section v-if="card" class="tsa-card" data-test="tsa-card" :data-key="card.key">
          <div class="card-nav">
            <el-button size="small" :disabled="cur <= 0" data-test="tsa-prev" @click="go(-1)">‹ {{ $t('tsApproval.prev') }}</el-button>
            <span class="card-pos" data-test="tsa-pos">{{ $t('tsApproval.position', { i: cur + 1, n: total }) }}</span>
            <el-button size="small" :disabled="cur >= cards.length - 1 && !nextCursor" data-test="tsa-next" @click="go(1)">{{ $t('tsApproval.next') }} ›</el-button>
          </div>

          <div class="card-head">
            <div class="avatar">{{ (card.name || '?').slice(-2) }}</div>
            <div class="who">
              <div class="who-name" data-test="tsa-card-name">{{ card.name }}</div>
              <div class="who-meta">
                <span data-test="tsa-card-date">{{ card.date }}</span>
                <span>· {{ $t('tsApproval.day_total', { h: card.totalHours }) }}</span>
                <span v-if="card.submittedAt">· {{ $t('tsApproval.submitted_at', { t: shortTime(card.submittedAt) }) }}</span>
              </div>
            </div>
            <el-tag :type="cardTagType(card.status)" effect="dark" class="card-status" data-test="tsa-card-status">{{ cardStatusText(card) }}</el-tag>
          </div>

          <div class="entries">
            <div v-for="(e, i) in card.entries" :key="e.id" class="entry" :class="{ focused: i === focus, ['st-' + e.status]: true }"
              :data-test="'tsa-entry-' + i" :data-id="e.id" @click="focus = i">
              <div class="e-top">
                <el-tag size="small" :type="entryTagType(e.status)" effect="light">{{ entryStatusText(e.status) }}</el-tag>
                <span class="e-hours" data-test="tsa-entry-hours">{{ e.hours }} h</span>
                <span class="e-project"><code>{{ e.project?.code }}</code> {{ e.project?.name }}</span>
              </div>
              <div class="e-fn">
                <template v-if="e.task">
                  <span class="fn-title" data-test="tsa-entry-task">#{{ e.task.id }} {{ e.task.title }}</span>
                  <el-tag v-if="docRefParams(e.doc)" size="small" effect="plain" type="primary" class="doc-ref" data-test="tsa-entry-doc">
                    {{ docRefParams(e.doc).index ? $t('tsApproval.doc_ref', docRefParams(e.doc)) : e.doc.docNo }}
                  </el-tag>
                </template>
                <el-tag v-else-if="e.workCategory" size="small" type="info" effect="plain">{{ categoryText(e.workCategory) }}</el-tag>
                <span v-else class="muted">{{ $t('tsApproval.no_task') }}</span>
                <span v-if="e.workCategory && e.task" class="muted">· {{ categoryText(e.workCategory) }}</span>
                <span v-if="e.location" class="muted">· {{ e.location }}</span>
                <span v-if="e.milestone" class="muted">· {{ e.milestone.name }}</span>
              </div>
              <div class="e-content" data-test="tsa-entry-content">{{ e.workContent }}</div>

              <div v-if="e.status === 'REJECTED' && e.rejectReason" class="e-note reject" data-test="tsa-entry-reject">
                {{ $t('tsApproval.rejected_by', { name: e.approvedByName || '-', t: shortTime(e.approvedAt) }) }}{{ e.rejectReason }}
              </div>
              <div v-else-if="e.status === 'SUBMITTED' && e.lastReject" class="e-note last-reject" data-test="tsa-entry-last-reject">
                {{ $t('tsApproval.last_rejected', { name: e.lastReject.byName || '-', t: shortTime(e.lastReject.at) }) }}{{ e.lastReject.reason }}
              </div>
              <div v-else-if="e.status === 'APPROVED'" class="e-note ok">{{ $t('tsApproval.approved_by', { name: e.approvedByName || '-', t: shortTime(e.approvedAt) }) }}</div>

              <div v-if="e.comments?.length" class="e-comments" data-test="tsa-entry-comments">
                <div v-for="c in e.comments" :key="c.id" class="cmt"><b>{{ c.authorName }}</b><span class="muted"> {{ shortTime(c.createdAt) }}</span>：{{ c.content }}</div>
              </div>

              <div v-if="e.canDecide && e.status === 'SUBMITTED'" class="e-actions">
                <el-button size="small" type="success" :loading="busy === e.id" :data-test="'tsa-approve-' + i" @click.stop="approveEntry(i)">{{ $t('tsApproval.approve') }}</el-button>
                <el-button size="small" type="danger" plain :disabled="busy === e.id" :data-test="'tsa-reject-' + i" @click.stop="openReject(i)">{{ $t('tsApproval.reject') }}</el-button>
              </div>
            </div>
          </div>

          <div class="card-foot">
            <el-button v-if="pendingIndexes(card).length" type="success" :loading="busy === 'card'" data-test="tsa-approve-card" @click="approveCard">
              {{ $t('tsApproval.approve_card', { n: pendingIndexes(card).length }) }}
            </el-button>
            <div class="reply" data-test="tsa-reply">
              <div class="reply-to muted" data-test="tsa-reply-to">{{ $t('tsApproval.reply_to', { target: focusLabel }) }}</div>
              <div class="reply-row">
                <el-input ref="replyRef" v-model="reply" type="textarea" :rows="2" :maxlength="COMMENT_MAX" :placeholder="$t('tsApproval.reply_ph')"
                  data-test="tsa-reply-input" @keydown.enter.ctrl.prevent="sendReply" @keydown.enter.meta.prevent="sendReply" />
                <el-button type="primary" :disabled="!reply.trim()" :loading="busy === 'reply'" data-test="tsa-reply-send" @click="sendReply">{{ $t('tsApproval.send') }}</el-button>
              </div>
            </div>
          </div>
        </section>
      </template>
    </div>

    <!-- 驳回原因(必填, ≤500 字) -->
    <el-dialog v-model="rejectDlg.visible" :title="$t('tsApproval.reject_title')" :width="isMobile ? '92%' : '480px'" append-to-body data-test="tsa-reject-dialog"
      @opened="focusRejectInput">
      <div class="muted rej-target">{{ rejectDlg.label }}</div>
      <el-input ref="rejectInputRef" v-model="rejectDlg.reason" type="textarea" :rows="4" :maxlength="REJECT_MAX" show-word-limit
        :placeholder="$t('tsApproval.reason_ph')" data-test="tsa-reject-reason"
        @keydown.enter.ctrl.prevent="confirmReject" @keydown.enter.meta.prevent="confirmReject" />
      <div v-if="rejectDlg.error" class="rej-err" data-test="tsa-reject-error">{{ $t(rejectDlg.error) }}</div>
      <template #footer>
        <el-button @click="rejectDlg.visible = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="danger" :loading="busy === 'reject'" data-test="tsa-reject-confirm" @click="confirmReject">{{ $t('tsApproval.reject_confirm') }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { $t } from '@/i18n'
import { ref, reactive, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { fde } from '@/api/index.js'
import { useIsMobile } from '@/composables/useResponsive.js'
import {
  STATUS_OPTIONS, REJECT_MAX, COMMENT_MAX, keyAction, pendingIndexes, firstFocus, nextPendingAfter, nextPendingCard,
  recomputeCard, rejectReasonError, docRefParams, filtersFromQuery, queueParams, shortTime
} from './timesheets/approvalUtils.js'

const route = useRoute()
const router = useRouter()
const isMobile = useIsMobile()
const me = (() => { try { return JSON.parse(localStorage.getItem('fde_internal_user') || '{}') } catch { return {} } })()

const filters = reactive(filtersFromQuery(route.query))
const dateValue = ref(filters.date && filters.date !== 'all' ? filters.date : '')
const summary = reactive({ date: '', latestPendingDate: null, pending: 0, pendingPeople: 0, pendingHours: 0, approved: 0, rejected: 0, reviewed: 0 })
const cards = ref([])
const total = ref(0)
const nextCursor = ref(null)
const loading = ref(false)
const loadingMore = ref(false)
const cur = ref(0)
const focus = ref(0)
const busy = ref(null)
const reply = ref('')
const replyRef = ref()
const rejectInputRef = ref()
const rejectDlg = reactive({ visible: false, index: -1, reason: '', error: null, label: '' })

const card = computed(() => cards.value[cur.value] || null)
const focusEntry = computed(() => card.value?.entries[focus.value] || null)
const entryLabel = e => (e ? `${e.project?.name || ''} · ${e.task ? e.task.title : categoryText(e.workCategory) || $t('tsApproval.no_task')} · ${e.hours}h` : '')
const focusLabel = computed(() => entryLabel(focusEntry.value))

const CATEGORY = { ROUTINE: 'common.routine_work', MEETING: 'common.meetings', OPS_SUPPORT: 'common.ops_support', TRAINING: 'common.learning' }
function categoryText(c) { return c ? (CATEGORY[c] ? $t(CATEGORY[c]) : c) : '' }
function cardTagType(s) { return { PENDING: 'warning', APPROVED: 'success', REJECTED: 'danger' }[s] || 'info' }
function entryTagType(s) { return { SUBMITTED: 'warning', APPROVED: 'success', REJECTED: 'danger' }[s] || 'info' }
function entryStatusText(s) { return $t({ SUBMITTED: 'tsApproval.st_submitted', APPROVED: 'tsApproval.st_approved', REJECTED: 'tsApproval.st_rejected' }[s] || 'tsApproval.st_submitted') }
function cardStatusText(c) {
  if (c.status === 'PENDING') return $t('tsApproval.card_pending', { n: c.counts.pending })
  return $t(c.status === 'REJECTED' ? 'tsApproval.card_rejected' : 'tsApproval.card_approved')
}

function syncQuery() {
  const q = queueParams({ date: filters.date, status: filters.status === 'PENDING' ? '' : filters.status, q: filters.q })
  router.replace({ query: q }).catch(() => {})
}

async function loadSummary() {
  try {
    const d = await fde.timesheets.approvalSummary(queueParams({ date: filters.date, q: filters.q }))
    Object.assign(summary, d)
  } catch (e) { /* 统计失败不挡队列 */ }
}

async function reload() {
  loading.value = true
  try {
    const d = await fde.timesheets.approvalQueue(queueParams(filters))
    // 不传 date 时后端定「最近有待审的一天」, 回填到日期框
    if (!filters.date) filters.date = d.date
    if (d.date !== 'all') dateValue.value = d.date
    cards.value = d.list
    total.value = d.total
    nextCursor.value = d.nextCursor
    cur.value = 0
    focus.value = firstFocus(cards.value[0])
    syncQuery()
    await loadSummary()
  } catch (e) {
    ElMessage.error(e.message || $t('common.action_failed'))
  } finally { loading.value = false }
}

async function loadMore() {
  if (!nextCursor.value) return
  loadingMore.value = true
  try {
    const d = await fde.timesheets.approvalQueue(queueParams(filters, nextCursor.value))
    cards.value.push(...d.list)
    total.value = d.total
    nextCursor.value = d.nextCursor
  } catch (e) { ElMessage.error(e.message) } finally { loadingMore.value = false }
}

function onDatePicked(v) { if (v) gotoDate(v) }
function gotoDate(d) { filters.date = d; dateValue.value = d; reload() }
function toggleAllDates(on) {
  filters.date = on ? 'all' : (dateValue.value || summary.latestPendingDate || '')
  reload()
}

function selectCard(i) {
  cur.value = i
  focus.value = firstFocus(cards.value[i])
  reply.value = ''
  nextTick(() => document.querySelector('.tsa-card')?.scrollIntoView?.({ block: 'nearest' }))
}
async function go(delta) {
  const i = cur.value + delta
  if (i < 0) return
  if (i >= cards.value.length) {
    if (!nextCursor.value) return
    await loadMore()
    if (i >= cards.value.length) return
  }
  selectCard(i)
}

/** 审完一条后: 卡里还有待审 → 焦点移过去; 没有 → 跳到下一张有待审的卡 */
function advanceAfterDecide(index) {
  const n = nextPendingAfter(card.value, index)
  if (n >= 0) { focus.value = n; return }
  const nc = nextPendingCard(cards.value, cur.value)
  if (nc >= 0) setTimeout(() => selectCard(nc), 250)
}

function applyDecision(entry, status, reason) {
  entry.status = status
  entry.canDecide = false
  entry.approvedByName = me?.name || entry.approvedByName
  entry.approvedAt = new Date().toISOString()
  if (status === 'REJECTED') {
    entry.rejectReason = reason
    entry.lastReject = { reason, byName: me?.name || null, at: entry.approvedAt }
  }
  recomputeCard(card.value)
}

async function approveEntry(i) {
  const e = card.value?.entries[i]
  if (!e || !e.canDecide || e.status !== 'SUBMITTED' || busy.value) return
  busy.value = e.id
  try {
    await fde.timesheets.approve(e.id, true)
    applyDecision(e, 'APPROVED')
    ElMessage.success($t('tsApproval.approved_one'))
    advanceAfterDecide(i)
    loadSummary()
  } catch (err) {
    ElMessage.error(err.message || $t('common.action_failed'))
  } finally { busy.value = null }
}

async function approveCard() {
  const c = card.value
  const idx = pendingIndexes(c)
  if (!idx.length || busy.value) return
  busy.value = 'card'
  try {
    const results = await Promise.allSettled(idx.map(i => fde.timesheets.approve(c.entries[i].id, true)))
    results.forEach((r, k) => { if (r.status === 'fulfilled') applyDecision(c.entries[idx[k]], 'APPROVED') })
    const ok = results.filter(r => r.status === 'fulfilled').length
    if (ok < results.length) ElMessage.warning($t('tsApproval.approved_partial', { ok, fail: results.length - ok }))
    else ElMessage.success($t('tsApproval.approved_card_done', { n: ok }))
    loadSummary()
    const nc = nextPendingCard(cards.value, cur.value)
    if (nc >= 0) setTimeout(() => selectCard(nc), 250)
  } finally { busy.value = null }
}

function openReject(i) {
  const e = card.value?.entries[i]
  if (!e || !e.canDecide || e.status !== 'SUBMITTED') return
  focus.value = i
  Object.assign(rejectDlg, { visible: true, index: i, reason: '', error: null, label: entryLabel(e) })
}
function focusRejectInput() { rejectInputRef.value?.focus?.() }
async function confirmReject() {
  const err = rejectReasonError(rejectDlg.reason)
  rejectDlg.error = err
  if (err || busy.value) return
  const i = rejectDlg.index
  const e = card.value?.entries[i]
  if (!e) return
  busy.value = 'reject'
  const reason = rejectDlg.reason.trim()
  try {
    await fde.timesheets.reject(e.id, reason)
    applyDecision(e, 'REJECTED', reason)
    rejectDlg.visible = false
    ElMessage.success($t('tsApproval.rejected_one'))
    advanceAfterDecide(i)
    loadSummary()
  } catch (er) {
    ElMessage.error(er.message || $t('common.action_failed'))
  } finally { busy.value = null }
}

async function sendReply() {
  const e = focusEntry.value
  const content = reply.value.trim()
  if (!e || !content || busy.value) return
  busy.value = 'reply'
  try {
    const c = await fde.timesheets.addComment(e.id, content)
    ;(e.comments ||= []).push(c)
    reply.value = ''
    ElMessage.success($t('tsApproval.reply_sent', { name: card.value?.name || '' }))
  } catch (er) {
    ElMessage.error(er.message || $t('common.action_failed'))
  } finally { busy.value = null }
}

function onKey(ev) {
  if (rejectDlg.visible || !card.value) return
  // 有弹层(消息框 / 下拉)开着时不抢键
  if (document.querySelector('.el-overlay:not([style*="display: none"]) .el-message-box')) return
  const act = keyAction(ev)
  if (!act) return
  ev.preventDefault()
  const n = card.value.entries.length
  if (act === 'next') go(1)
  else if (act === 'prev') go(-1)
  else if (act === 'down') focus.value = Math.min(n - 1, focus.value + 1)
  else if (act === 'up') focus.value = Math.max(0, focus.value - 1)
  else if (act === 'approve') approveEntry(focus.value)
  else if (act === 'approveCard') approveCard()
  else if (act === 'reject') openReject(focus.value)
  else if (act === 'reply') replyRef.value?.focus?.()
}

onMounted(() => {
  window.addEventListener('keydown', onKey)
  reload()
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<style scoped>
.tsa-header { display: flex; align-items: flex-end; gap: 16px; margin-bottom: 12px; flex-wrap: wrap; }
.tsa-title { font-size: 22px; font-weight: 700; margin: 0; white-space: nowrap; }
.tsa-stats { display: flex; gap: 14px; flex-wrap: wrap; font-size: 13px; color: rgba(28, 25, 23, 0.65); }
.tsa-stats b { font-size: 18px; color: #1c1917; margin-right: 2px; }
.tsa-stats em { font-style: normal; font-size: 12px; color: #98897e; margin-left: 4px; }
.tsa-toolbar { background: #fff; border: 1px solid rgba(28, 25, 23, 0.1); margin-bottom: 12px; }
.tb-row { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.tb-date { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.tb-search { width: 240px; margin-left: auto; }
.tb-keys { margin-top: 8px; font-size: 12px; color: #98897e; }
.tsa-body { display: flex; gap: 14px; align-items: flex-start; min-height: 240px; }
.tsa-queue { width: 220px; flex-shrink: 0; display: flex; flex-direction: column; gap: 6px; position: sticky; top: 8px; max-height: calc(100vh - 120px); overflow: auto; }
.q-item { background: #fff; border: 1px solid rgba(28, 25, 23, 0.1); border-radius: 8px; padding: 8px 10px; cursor: pointer; display: grid; grid-template-columns: 1fr auto; grid-template-rows: auto auto; column-gap: 6px; }
.q-item .el-tag { grid-row: 1 / span 2; grid-column: 2; align-self: center; }
.q-item.active { border-color: var(--el-color-primary); box-shadow: 0 0 0 2px var(--el-color-primary-light-8); }
.q-item.done { opacity: 0.6; }
.q-name { font-weight: 600; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.q-meta { font-size: 12px; color: #98897e; }
.tsa-card { flex: 1; min-width: 0; background: #fff; border: 1px solid rgba(28, 25, 23, 0.12); border-radius: 10px; padding: 14px 16px; }
.card-nav { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.card-pos { font-size: 13px; color: #98897e; }
.card-head { display: flex; align-items: center; gap: 12px; padding-bottom: 12px; border-bottom: 1px solid rgba(28, 25, 23, 0.08); }
.avatar { width: 40px; height: 40px; border-radius: 50%; background: var(--el-color-primary-light-8); color: var(--el-color-primary); display: flex; align-items: center; justify-content: center; font-weight: 700; flex-shrink: 0; font-size: 13px; }
.who { flex: 1; min-width: 0; }
.who-name { font-size: 17px; font-weight: 700; }
.who-meta { font-size: 13px; color: rgba(28, 25, 23, 0.6); display: flex; flex-wrap: wrap; gap: 4px; }
.entries { display: flex; flex-direction: column; gap: 8px; margin: 12px 0; }
.entry { border: 1px solid rgba(28, 25, 23, 0.1); border-left: 4px solid #e6a23c; border-radius: 8px; padding: 10px 12px; cursor: pointer; }
.entry.st-APPROVED { border-left-color: #67c23a; background: #fafdf8; }
.entry.st-REJECTED { border-left-color: #f56c6c; background: #fffafa; }
.entry.focused { box-shadow: 0 0 0 2px var(--el-color-primary-light-5); }
.e-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.e-hours { font-weight: 700; font-size: 15px; }
.e-project { font-size: 14px; min-width: 0; overflow-wrap: anywhere; }
.e-project code { font-size: 11px; opacity: 0.6; }
.e-fn { margin-top: 4px; font-size: 13px; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.fn-title { font-weight: 600; overflow-wrap: anywhere; }
.e-content { margin-top: 6px; font-size: 14px; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.55; }
.e-note { margin-top: 6px; font-size: 12px; padding: 4px 8px; border-radius: 4px; overflow-wrap: anywhere; }
.e-note.reject { background: #fef0f0; color: #c2362b; }
.e-note.last-reject { background: #fdf6ec; color: #b3450f; }
.e-note.ok { background: #f0f9eb; color: #3d7a1f; }
.e-comments { margin-top: 6px; padding: 6px 8px; background: #f7f6f4; border-radius: 4px; font-size: 13px; display: flex; flex-direction: column; gap: 3px; }
.cmt { overflow-wrap: anywhere; }
.cmt .muted { margin: 0 4px; }
.e-actions { margin-top: 8px; display: flex; gap: 8px; flex-wrap: wrap; }
.muted { color: #98897e; font-size: 12px; }
.card-foot { display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap; border-top: 1px solid rgba(28, 25, 23, 0.08); padding-top: 12px; }
.reply { flex: 1; min-width: 240px; }
.reply-to { margin-bottom: 4px; overflow-wrap: anywhere; }
.reply-row { display: flex; gap: 8px; align-items: flex-end; }
.rej-target { margin-bottom: 8px; overflow-wrap: anywhere; }
.rej-err { color: #c2362b; font-size: 12px; margin-top: 6px; }
@media (max-width: 768px) {
  .tsa-body { display: block; }
  .tsa-card { padding: 12px; }
  .tb-search { width: 100%; margin-left: 0; }
  .tb-keys { display: none; }
  .tsa-toolbar :deep(.el-radio-group) { flex-wrap: wrap; }
  .card-foot { flex-direction: column; align-items: stretch; }
  .card-foot > .el-button { width: 100%; }
  .reply { min-width: 0; }
  .reply-row { flex-direction: column; align-items: stretch; }
  .reply-row .el-button { margin-left: 0; }
}
</style>
