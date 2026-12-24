<template>
  <!-- 0.8.5 工时详情: 报工人看驳回原因与审批人的回复(也能回); 审批人看全信息 -->
  <el-drawer :model-value="modelValue" :title="$t('tsDetail.title')" :size="isMobile ? '100%' : '480px'" append-to-body data-test="ts-detail"
    @update:model-value="v => emit('update:modelValue', v)" @open="load">
    <div v-loading="loading" class="tsd">
      <template v-if="ts">
        <div class="tsd-head">
          <el-tag :type="statusType(ts.status)" effect="dark" data-test="ts-detail-status">{{ statusText(ts.status) }}</el-tag>
          <span class="tsd-date">{{ String(ts.workDate).slice(0, 10) }}</span>
          <span class="tsd-hours">{{ Number(ts.hours) }} h</span>
        </div>

        <el-alert v-if="ts.status === 'REJECTED' && ts.rejectReason" type="error" :closable="false" show-icon class="tsd-alert" data-test="ts-detail-reject"
          :title="$t('tsDetail.rejected_by', { name: ts.approvedByName || '-' })" :description="ts.rejectReason" />
        <el-alert v-else-if="ts.lastRejectReason && ts.status !== 'REJECTED'" type="warning" :closable="false" class="tsd-alert" data-test="ts-detail-last-reject"
          :title="$t('tsDetail.last_rejected_by', { name: ts.lastRejectedByName || '-' })" :description="ts.lastRejectReason" />
        <div v-if="ts.status === 'APPROVED'" class="tsd-ok">{{ $t('tsDetail.approved_by', { name: ts.approvedByName || '-' }) }}</div>

        <dl class="tsd-fields">
          <dt>{{ $t('common.engineers') }}</dt><dd>{{ ts.engineer?.user?.name }}</dd>
          <dt>{{ $t('common.project') }}</dt><dd><code>{{ ts.project?.code }}</code> {{ ts.project?.name }}</dd>
          <dt>{{ $t('common.related_task') }}</dt>
          <dd>
            <template v-if="ts.task">#{{ ts.task.id }} {{ ts.task.title }}</template>
            <template v-else-if="ts.workCategory">{{ categoryText(ts.workCategory) }}</template>
            <template v-else>—</template>
          </dd>
          <dt>{{ $t('timesheets.location') }}</dt><dd>{{ ts.location || '—' }}</dd>
          <dt>{{ $t('common.work_done') }}</dt><dd class="pre">{{ ts.workContent }}</dd>
        </dl>

        <div class="tsd-comments" data-test="ts-detail-comments">
          <div class="tsd-sub">{{ $t('tsDetail.replies', { n: ts.comments.length }) }}</div>
          <div v-if="!ts.comments.length" class="muted">{{ $t('tsDetail.no_replies') }}</div>
          <div v-for="c in ts.comments" :key="c.id" class="cmt" data-test="ts-detail-comment">
            <div class="cmt-head"><b>{{ c.authorName }}</b><span class="muted">{{ fmtTime(c.createdAt) }}</span></div>
            <div class="pre">{{ c.content }}</div>
          </div>
          <div class="reply-row">
            <el-input v-model="reply" type="textarea" :rows="2" :maxlength="1000" :placeholder="$t('tsDetail.reply_ph')" data-test="ts-detail-reply"
              @keydown.enter.ctrl.prevent="send" @keydown.enter.meta.prevent="send" />
            <el-button type="primary" :disabled="!reply.trim()" :loading="sending" data-test="ts-detail-send" @click="send">{{ $t('tsApproval.send') }}</el-button>
          </div>
        </div>
      </template>
    </div>
  </el-drawer>
</template>

<script setup>
import { $t } from '@/i18n'
import { ref } from 'vue'
import { ElMessage } from 'element-plus'
import { fde } from '@/api/index.js'
import { useIsMobile } from '@/composables/useResponsive.js'
import { shortTime } from '@/views/admin/timesheets/approvalUtils.js'

const props = defineProps({ modelValue: Boolean, id: { type: [String, Number], default: null } })
const emit = defineEmits(['update:modelValue', 'commented'])
const isMobile = useIsMobile()
const ts = ref(null)
const loading = ref(false)
const reply = ref('')
const sending = ref(false)

const CATEGORY = { ROUTINE: 'common.routine_work', MEETING: 'common.meetings', OPS_SUPPORT: 'common.ops_support', TRAINING: 'common.learning' }
const categoryText = c => (CATEGORY[c] ? $t(CATEGORY[c]) : c)
const statusType = s => ({ DRAFT: 'info', SUBMITTED: 'warning', APPROVED: 'success', REJECTED: 'danger' }[s] || 'info')
const statusText = s => ({ DRAFT: $t('common.draft'), SUBMITTED: $t('timesheets.submitted'), APPROVED: $t('common.approved'), REJECTED: $t('common.rejected') }[s] || s)
const fmtTime = v => shortTime(v)

async function load() {
  if (!props.id) return
  ts.value = null
  reply.value = ''
  loading.value = true
  try { ts.value = await fde.timesheets.detail(props.id) } catch (e) { ElMessage.error(e.message) } finally { loading.value = false }
}

async function send() {
  const content = reply.value.trim()
  if (!content || !ts.value || sending.value) return
  sending.value = true
  try {
    const c = await fde.timesheets.addComment(ts.value.id, content)
    ts.value.comments.push(c)
    reply.value = ''
    emit('commented', { id: String(ts.value.id), count: ts.value.comments.length })
  } catch (e) { ElMessage.error(e.message) } finally { sending.value = false }
}
</script>

<style scoped>
.tsd-head { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
.tsd-date { font-weight: 600; }
.tsd-hours { font-weight: 700; margin-left: auto; font-size: 16px; }
.tsd-alert { margin-bottom: 12px; }
.tsd-alert :deep(.el-alert__description) { white-space: pre-wrap; overflow-wrap: anywhere; }
.tsd-ok { font-size: 13px; color: #3d7a1f; background: #f0f9eb; padding: 6px 10px; border-radius: 4px; margin-bottom: 12px; }
.tsd-fields { display: grid; grid-template-columns: 72px 1fr; gap: 6px 10px; font-size: 14px; margin: 0 0 16px; }
.tsd-fields dt { color: #98897e; }
.tsd-fields dd { margin: 0; overflow-wrap: anywhere; }
.tsd-fields code { font-size: 11px; opacity: 0.6; }
.pre { white-space: pre-wrap; overflow-wrap: anywhere; }
.tsd-sub { font-weight: 600; margin-bottom: 8px; }
.cmt { background: #f7f6f4; border-radius: 6px; padding: 8px 10px; margin-bottom: 6px; font-size: 14px; }
.cmt-head { display: flex; gap: 8px; align-items: baseline; margin-bottom: 2px; }
.muted { color: #98897e; font-size: 12px; }
.reply-row { display: flex; gap: 8px; align-items: flex-end; margin-top: 10px; }
@media (max-width: 768px) { .reply-row { flex-direction: column; align-items: stretch; } .reply-row .el-button { margin-left: 0; } }
</style>
