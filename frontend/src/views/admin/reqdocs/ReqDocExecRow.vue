<template>
  <!-- 0.8.8 详情头部信息行: 提交人 · 批准人(日期) · 负责人(ADMIN / 项目负责人可改派) · 执行状态 + 标记已上线 / 撤回上线 -->
  <div class="rdx" data-test="rdx">
    <div class="rdx-row" data-test="rdx-row">
      <span class="rdx-item" data-test="rdx-submitter" :title="doc.submittedAt ? fmtTime(doc.submittedAt) : ''">
        <i>{{ $t('reqdocExec.submitter') }}</i><b>{{ submitter || '—' }}</b>
      </span>
      <span class="rdx-item" data-test="rdx-approver" :title="doc.approvedAt ? fmtTime(doc.approvedAt) : ''">
        <i>{{ $t('reqdocExec.approver') }}</i>
        <template v-if="doc.approvedByName"><b>{{ doc.approvedByName }}</b><span class="rdx-day">{{ approvedDay }}</span><template v-if="selfApproved">{{ $t('reqdoc.self_approved_suffix') }}</template></template>
        <span v-else class="rdx-none">{{ $t('reqdocExec.not_approved') }}</span>
      </span>
      <span class="rdx-item" data-test="rdx-owner">
        <i>{{ $t('reqdocExec.owner') }}</i>
        <el-dropdown v-if="ui.canEditOwner" trigger="click" :disabled="busy === 'owner'" @visible-change="v => v && loadOwners()" @command="pickOwner">
          <button type="button" class="rdx-link" :title="$t('reqdocExec.owner_change')" data-test="rdx-owner-btn">
            {{ doc.ownerName || $t('reqdocExec.owner_none') }}<el-icon class="rdx-caret"><ArrowDown /></el-icon>
          </button>
          <template #dropdown>
            <el-dropdown-menu data-test="rdx-owner-menu">
              <el-dropdown-item v-if="owners === null" disabled>{{ $t('reqdocExec.owner_loading') }}</el-dropdown-item>
              <el-dropdown-item v-else-if="!owners.length" disabled>{{ $t('reqdocExec.owner_empty') }}</el-dropdown-item>
              <el-dropdown-item
                v-for="o in owners || []" :key="o.id" :command="o.id" :class="{ 'rdx-cur': String(o.id) === String(doc.ownerId) }"
                :data-test="`rdx-owner-opt-${o.id}`"
              >{{ o.name }}</el-dropdown-item>
              <el-dropdown-item v-if="doc.ownerId != null" divided command="__clear" data-test="rdx-owner-clear">{{ $t('reqdocExec.owner_clear') }}</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <b v-else :class="{ 'rdx-none': !doc.ownerName }">{{ doc.ownerName || $t('reqdocExec.owner_none') }}</b>
      </span>
      <span class="rdx-item" data-test="rdx-exec">
        <i>{{ $t('reqdocExec.label') }}</i><span :class="`rdx-exec tone-${badge.tone}`" data-test="rdx-exec-badge">{{ $t(badge.key, badge.params) }}</span>
      </span>
      <span v-if="ui.canLaunch || ui.canUnlaunch" class="rdx-acts">
        <el-button v-if="ui.canLaunch" size="small" type="success" plain data-test="rdx-launch" @click="openLaunch">{{ $t('reqdocExec.btn_launch') }}</el-button>
        <el-button v-else link type="danger" size="small" :loading="busy === 'unlaunch'" data-test="rdx-unlaunch" @click="unlaunch">{{ $t('reqdocExec.btn_unlaunch') }}</el-button>
      </span>
    </div>
    <div v-if="ui.acceptedHint" class="rdx-hint" data-test="rdx-accepted-hint">{{ $t('reqdocExec.accepted_hint') }}</div>
    <!-- 0.8.22 没有验收材料时点「标记已上线」: 引导条(不只是红字 toast) + 页面滚到「验收」区 -->
    <div v-if="needAcceptance" class="rdx-need" role="alert" data-test="rdx-need-acceptance">
      <span class="rdx-need-text">{{ $t('reqdocExec.need_acceptance') }}</span>
      <span class="rdx-need-acts">
        <button type="button" class="rdx-need-go" data-test="rdx-need-go" @click="emit('need-acceptance')">{{ $t('reqdocExec.go_acceptance') }}</button>
        <button type="button" class="rdx-need-x" :aria-label="$t('reqdocExec.cancel')" data-test="rdx-need-close" @click="needAcceptance = false">×</button>
      </span>
    </div>

    <el-dialog
      v-model="launchDlg.open" :title="$t('reqdocExec.launch_title')" width="min(380px, 92vw)" append-to-body
      :close-on-click-modal="false" data-test="rdx-launch-dialog"
    >
      <p class="rdx-lead">{{ $t('reqdocExec.launch_lead') }}</p>
      <div class="rdx-field">
        <label class="rdx-label">{{ $t('reqdocExec.launch_date') }}</label>
        <el-date-picker
          v-model="launchDlg.day" type="date" value-format="YYYY-MM-DD" :clearable="false" :editable="false"
          :disabled-date="disableFuture" :placeholder="$t('reqdocExec.launch_date_ph')" style="width: 100%" data-test="rdx-launch-date"
        />
      </div>
      <template #footer>
        <el-button @click="launchDlg.open = false">{{ $t('reqdocExec.cancel') }}</el-button>
        <el-button type="success" :loading="busy === 'launch'" :disabled="!launchDlg.day" data-test="rdx-launch-ok" @click="launch">{{ $t('reqdocExec.confirm') }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowDown } from '@element-plus/icons-vue'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { fmtTime } from './reqDocUtils.js'
import { todayStr, shortDay } from './reqDocTimeline.js'
import { execBadge, execUi, proposerName, defaultLaunchDay, disableFuture, launchNeedsAcceptance, isAcceptanceRequiredError } from './reqDocExec.js'

const props = defineProps({ doc: { type: Object, required: true } })
// need-acceptance: 没有验收材料, 请宿主页滚到「验收」区(0.8.22)
const emit = defineEmits(['changed', 'need-acceptance'])

const ui = computed(() => execUi(props.doc))
const badge = computed(() => execBadge(props.doc))
const submitter = computed(() => proposerName(props.doc))
const approvedDay = computed(() => (props.doc.approvedAt ? shortDay(todayStr(new Date(props.doc.approvedAt))) : ''))
const selfApproved = computed(() => !!([...(props.doc.approvals || [])].reverse().find(a => a.action === 'APPROVE')?.selfApproved))
const busy = ref('')

// ---- 负责人: 打开下拉时拉一次项目成员(换项目 / 换文档再拉) ----
const owners = ref(null)
let ownersFor = ''
watch(() => props.doc.projectId, () => { owners.value = null; ownersFor = '' })
async function loadOwners() {
  const pid = String(props.doc.projectId)
  if (ownersFor === pid && owners.value) return
  try {
    const r = await fde.requirementDocs.filters(pid)
    owners.value = r.owners || []
    ownersFor = pid
  } catch (e) {
    owners.value = []
    ElMessage.error(e.message || String(e))
  }
}
async function pickOwner(cmd) {
  const ownerId = cmd === '__clear' ? null : cmd
  if (String(ownerId ?? '') === String(props.doc.ownerId ?? '')) return
  busy.value = 'owner'
  try {
    const d = await fde.requirementDocs.setOwner(props.doc.id, ownerId)
    ElMessage.success(ownerId == null ? $t('reqdocExec.owner_cleared') : $t('reqdocExec.owner_saved', { name: d.ownerName || '' }))
    emit('changed', d)
  } catch (e) {
    ElMessage.error(e.message || String(e))
  } finally {
    busy.value = ''
  }
}

// ---- 0.8.22 没有验收材料: 引导条 + 滚到验收区; 传上材料(acceptanceFileCount > 0)后引导条自动收起 ----
const needAcceptance = ref(false)
function guideToAcceptance() {
  needAcceptance.value = true
  emit('need-acceptance')
}
watch(() => [props.doc.id, Number(props.doc.acceptanceFileCount) || 0], ([, n], old) => {
  if (n > 0 || (old && old[0] !== props.doc.id)) needAcceptance.value = false
})

// ---- 标记已上线(弹小窗选日期, 默认今天) / 撤回上线(二次确认) ----
const launchDlg = reactive({ open: false, day: '' })
function openLaunch() {
  if (launchNeedsAcceptance(props.doc)) return guideToAcceptance()
  needAcceptance.value = false
  launchDlg.day = defaultLaunchDay()
  launchDlg.open = true
}
async function launch() {
  busy.value = 'launch'
  try {
    const d = await fde.requirementDocs.setExecStatus(props.doc.id, { execStatus: 'LAUNCHED', launchedAt: launchDlg.day })
    ElMessage.success($t('reqdocExec.launch_ok', { d: d.launchedAt || launchDlg.day }))
    launchDlg.open = false
    emit('changed', d)
  } catch (e) {
    // 别人刚删了签字件等: 后端 422 兜底, 同样走引导
    if (isAcceptanceRequiredError(e)) {
      launchDlg.open = false
      guideToAcceptance()
      emit('changed')
    } else {
      ElMessage.error(e.message || String(e))
    }
  } finally {
    busy.value = ''
  }
}
async function unlaunch() {
  try {
    await ElMessageBox.confirm($t('reqdocExec.unlaunch_confirm'), $t('reqdocExec.btn_unlaunch'), {
      type: 'warning', confirmButtonText: $t('reqdocExec.btn_unlaunch'), cancelButtonText: $t('reqdocExec.cancel')
    })
  } catch { return }
  busy.value = 'unlaunch'
  try {
    const d = await fde.requirementDocs.setExecStatus(props.doc.id, { execStatus: 'IN_PROGRESS' })
    ElMessage.success($t('reqdocExec.unlaunch_ok'))
    emit('changed', d)
  } catch (e) {
    ElMessage.error(e.message || String(e))
  } finally {
    busy.value = ''
  }
}
</script>

<style scoped>
.rdx { margin-top: 8px; min-width: 0; }
.rdx-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; font-size: 12px; color: #5c574f; line-height: 24px; }
.rdx-item { display: inline-flex; align-items: center; gap: 4px; min-width: 0; white-space: nowrap; }
.rdx-item i { font-style: normal; color: #8a847a; }
.rdx-item b { font-weight: 500; color: #1c1917; overflow: hidden; text-overflow: ellipsis; max-width: 14em; }
.rdx-day { color: #8a847a; font-variant-numeric: tabular-nums; }
.rdx-none { color: #a8a29e; font-weight: 400; }
.rdx-link { display: inline-flex; align-items: center; gap: 2px; padding: 0 2px; border: 0; border-bottom: 1px dashed #a8a29e; background: none; color: #1c1917; font: inherit; font-weight: 500; cursor: pointer; max-width: 14em; overflow: hidden; text-overflow: ellipsis; }
.rdx-link:hover { color: #2563eb; border-bottom-color: #2563eb; }
.rdx-caret { font-size: 10px; color: #8a847a; }
.rdx-exec { display: inline-block; padding: 0 6px; border-radius: 4px; font-size: 11px; font-weight: 600; line-height: 18px; }
.rdx-exec.tone-success { background: #18794e; color: #fff; }
.rdx-exec.tone-primary { background: #e8effd; color: #1d4ed8; }
.rdx-exec.tone-info { background: #f1efeb; color: #6b665e; }
.rdx-acts { display: inline-flex; align-items: center; }
.rdx-hint { margin-top: 2px; font-size: 12px; color: #18794e; }
.rdx-need { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px; margin-top: 8px; padding: 8px 10px 8px 12px; border: 1px solid #f3d38a; border-left: 3px solid #d97706; border-radius: 8px; background: #fffaeb; color: #7a4a00; font-size: 13px; line-height: 1.5; }
.rdx-need-text { flex: 1 1 14em; min-width: 0; }
.rdx-need-acts { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; }
.rdx-need-go { padding: 2px 10px; border: 1px solid #d97706; border-radius: 6px; background: #fff; color: #9a5b00; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap; }
.rdx-need-go:hover { background: #fff3d6; }
.rdx-need-x { width: 24px; height: 24px; padding: 0; border: 0; background: none; color: #a1774a; font-size: 16px; line-height: 1; cursor: pointer; }
.rdx-lead { margin: -6px 0 14px; font-size: 13px; line-height: 1.55; color: #5c574f; background: #f6f5f2; border-radius: 8px; padding: 8px 12px; }
.rdx-field { display: flex; flex-direction: column; gap: 6px; }
.rdx-label { font-size: 13px; color: #1c1917; }
:global(.rdx-cur) { font-weight: 600; color: #2563eb !important; }
@media (max-width: 767px) {
  /* 手机 390: 提交人 / 批准人 / 负责人 / 执行状态 排成两列对齐; 按钮点击区 ≥ 44px, 相邻 ≥ 8px */
  .rdx-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 6px 12px; }
  .rdx-item { max-width: 100%; }
  .rdx-item b { max-width: none; min-width: 0; }
  /* 负责人改派: 点击区撑到 44px, 用负外边距不撑高这一行 */
  .rdx-link { min-height: 44px; margin: -10px 0; max-width: 100%; border-bottom: 0; text-decoration: underline dashed #a8a29e; text-underline-offset: 4px; }
  .rdx-acts { grid-column: 1 / -1; margin-top: 12px; }
  .rdx-acts .el-button { height: 44px; padding: 0 18px; font-size: 13px; }
  /* 引导条: 文案独占一行, 「去上传」/ 关闭 点按区 44px */
  .rdx-need { margin-top: 12px; padding: 8px 6px 8px 12px; }
  .rdx-need-text { flex-basis: 100%; }
  .rdx-need-acts { gap: 8px; }
  .rdx-need-go { height: 44px; padding: 0 16px; font-size: 13px; }
  .rdx-need-x { width: 44px; height: 44px; }
}
</style>
