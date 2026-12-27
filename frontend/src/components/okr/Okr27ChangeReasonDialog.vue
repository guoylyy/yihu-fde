<template>
  <!-- 0.8.14 OKR-18 已提交的规划点「保存」时: 列出本次 diff(「功能 A 计划 8h → 12h」「新增 功能 B 4h」), 要求填修改原因(4–200 字)。
       确定后由编辑器带 changeReason 保存; 后端另算一份字段级 旧 → 新 写进修改记录 -->
  <el-dialog
    :model-value="modelValue" :title="$t('okr27.change.reason_title')" :width="mobile ? '100%' : '520px'" :fullscreen="mobile"
    append-to-body class="okr27-change-dialog" data-test="okr27-change-dialog" @update:model-value="$emit('update:modelValue', $event)" @open="reset"
  >
    <h4 class="cr-h">{{ $t('okr27.change.diff_title') }}</h4>
    <p v-if="!diff.length" class="cr-dim" data-test="okr27-change-none">{{ $t('okr27.change.no_change') }}</p>
    <ul v-else class="cr-list" data-test="okr27-change-diff">
      <li v-for="(d, i) in diff" :key="i" class="cr-row" :class="`is-${d.type}`" :data-test="`okr27-change-diff-${i}`">{{ d.text }}</li>
    </ul>
    <label class="cr-field">
      <span class="cr-label">{{ $t('okr27.change.reason_label') }}</span>
      <el-input v-model="reason" type="textarea" :rows="3" maxlength="200" show-word-limit :placeholder="$t('okr27.change.reason_ph')" data-test="okr27-change-reason" />
    </label>
    <p v-if="err" class="cr-err" role="alert" data-test="okr27-change-reason-err">{{ err }}</p>
    <template #footer>
      <div class="cr-btns">
        <el-button @click="$emit('update:modelValue', false)">{{ $t('okr27.cancel') }}</el-button>
        <el-button type="primary" :loading="busy" data-test="okr27-change-confirm" @click="confirm">{{ $t('okr27.change.confirm') }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref } from 'vue'
import { $t } from '@/i18n'
import { changeReasonError } from '@/views/okr/okr27Review.js'

defineProps({ modelValue: Boolean, diff: { type: Array, default: () => [] }, mobile: Boolean, busy: Boolean })
const emit = defineEmits(['update:modelValue', 'confirm'])
const reason = ref('')
const err = ref('')
function reset() { reason.value = ''; err.value = '' }
function confirm() {
  err.value = changeReasonError(reason.value, $t)
  if (err.value) return
  emit('confirm', reason.value.trim())
}
/** 后端 422(原因不合格)时编辑器把错误塞回来 */
function setError(msg) { err.value = msg }
defineExpose({ reason, err, confirm, reset, setError })
</script>

<style scoped>
.cr-h { margin: 0 0 6px; font-size: 14px; }
.cr-dim { color: var(--el-text-color-secondary); font-size: 13px; }
.cr-list { list-style: none; margin: 0 0 12px; padding: 8px 12px; border-radius: 8px; background: var(--el-fill-color-light); display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
.cr-row { word-break: break-word; padding-left: 14px; position: relative; }
.cr-row::before { content: '•'; position: absolute; left: 0; color: var(--el-text-color-secondary); }
.cr-row.is-add::before { content: '+'; color: var(--el-color-success); }
.cr-row.is-remove::before { content: '−'; color: var(--el-color-danger); }
.cr-field { display: flex; flex-direction: column; gap: 4px; }
.cr-label { font-size: 13px; color: var(--el-text-color-regular); }
.cr-err { color: var(--el-color-danger); font-size: 12px; margin: 6px 0 0; }
.cr-btns { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.cr-btns :deep(.el-button + .el-button) { margin-left: 0; }
@media (max-width: 767px) { .cr-btns :deep(.el-button) { flex: 1; min-height: 44px; } }
</style>
