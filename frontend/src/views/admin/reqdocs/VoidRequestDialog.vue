<template>
  <!-- 0.7.7 申请作废(已批准的需求文档): 原因(≥5 字) + 功能处理方式二选一 + 影响条数; 提交后等审批 -->
  <el-dialog
    :model-value="modelValue" :title="$t('reqdoc.void_title')" :width="isMobile ? '100%' : '520px'" :fullscreen="isMobile"
    append-to-body class="rd-void-dialog" data-test="rd-void-dialog" @update:model-value="v => emit('update:modelValue', v)" @open="reset"
  >
    <div v-if="doc" class="rvd-doc"><span class="rvd-no">{{ doc.docNo }}</span>{{ doc.title }}</div>
    <p class="rvd-tip">{{ $t('reqdoc.void_tip') }}</p>

    <div class="rvd-field">
      <div class="rvd-label">{{ $t('reqdoc.void_reason') }}<em>*</em></div>
      <el-input
        v-model="form.reason" type="textarea" :rows="3" maxlength="2000" show-word-limit :placeholder="$t('reqdoc.void_reason_ph')"
        data-test="rd-void-reason"
      />
      <div v-if="touched && errs.reason" class="rvd-err" data-test="rd-void-reason-err">{{ $t(errs.reason, { n: VOID_REASON_MIN }) }}</div>
    </div>

    <div class="rvd-field">
      <div class="rvd-label">{{ $t('reqdoc.void_handle') }}<em>*</em></div>
      <el-radio-group v-model="form.handleFunctions" class="rvd-radios" data-test="rd-void-handle">
        <el-radio v-for="h in VOID_HANDLES" :key="h" :value="h" class="rvd-radio" :data-test="`rd-void-handle-${h}`">
          <span class="rvd-radio-title">{{ $t(`reqdoc.void_handle_opt.${h}`) }}</span>
          <span class="rvd-radio-desc">{{ $t(`reqdoc.void_handle_desc.${h}`) }}</span>
        </el-radio>
      </el-radio-group>
      <div v-if="touched && errs.handleFunctions" class="rvd-err">{{ $t(errs.handleFunctions) }}</div>
    </div>

    <div class="rvd-impact" :class="{ warn: form.handleFunctions === 'ARCHIVE' && functionCount }" data-test="rd-void-impact">
      {{ impactText }}
    </div>
    <p class="rvd-note">{{ $t('reqdoc.void_review_note') }}</p>

    <template #footer>
      <el-button @click="emit('update:modelValue', false)">{{ $t('common.cancel') }}</el-button>
      <el-button type="danger" :loading="busy" data-test="rd-void-submit" @click="submit">{{ $t('reqdoc.void_submit') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { reactive, ref, computed } from 'vue'
import { ElMessage } from 'element-plus'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { useIsMobile } from '@/composables/useResponsive.js'
import { VOID_HANDLES, VOID_REASON_MIN, validateVoidForm, voidImpact } from './reqDocUtils.js'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  doc: { type: Object, default: null },             // {id, docNo, title}
  functionCount: { type: Number, default: 0 }       // 该文档下现有功能数(影响条数提示)
})
const emit = defineEmits(['update:modelValue', 'submitted'])
const isMobile = useIsMobile()

const form = reactive({ reason: '', handleFunctions: 'DETACH' })
const touched = ref(false)
const busy = ref(false)
const errs = computed(() => validateVoidForm(form))
const impactText = computed(() => {
  const r = voidImpact(form.handleFunctions, props.functionCount)
  return $t(r.key, r.params)
})

function reset() {
  form.reason = ''
  form.handleFunctions = 'DETACH'
  touched.value = false
}

async function submit() {
  touched.value = true
  if (Object.keys(errs.value).length) return
  busy.value = true
  try {
    const r = await fde.requirementDocs.requestVoid(props.doc.id, { reason: form.reason.trim(), handleFunctions: form.handleFunctions })
    ElMessage.success($t('reqdoc.void_submitted'))
    emit('update:modelValue', false)
    emit('submitted', r)
  } catch (e) {
    ElMessage.error(e.message || String(e))
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.rvd-doc { font-weight: 600; color: #1c1917; margin-bottom: 6px; overflow-wrap: anywhere; }
.rvd-no { font-family: ui-monospace, Menlo, monospace; font-size: 12px; color: #5c574f; margin-right: 6px; font-weight: 400; }
.rvd-tip { margin: 0 0 14px; color: #5c574f; font-size: 13px; line-height: 1.6; }
.rvd-field { margin-bottom: 14px; }
.rvd-label { font-size: 13px; font-weight: 600; margin-bottom: 6px; color: #1c1917; }
.rvd-label em { color: #c0392b; font-style: normal; margin-left: 2px; }
.rvd-err { color: #c0392b; font-size: 12px; margin-top: 4px; }
.rvd-radios { display: flex; flex-direction: column; align-items: stretch; gap: 8px; width: 100%; }
.rvd-radio { height: auto; margin-right: 0; padding: 8px 10px; border: 1px solid rgba(28, 25, 23, .12); border-radius: 8px; align-items: flex-start; white-space: normal; }
.rvd-radio.is-checked { border-color: #d2521e; background: #fff7ed; }
.rvd-radio :deep(.el-radio__label) { display: flex; flex-direction: column; gap: 2px; white-space: normal; line-height: 1.5; }
.rvd-radio :deep(.el-radio__input) { margin-top: 3px; }
.rvd-radio-title { font-weight: 600; color: #1c1917; }
.rvd-radio-desc { font-size: 12px; color: #78716c; }
.rvd-impact { padding: 8px 10px; border-radius: 8px; background: #f5f3f0; color: #1c1917; font-size: 13px; line-height: 1.6; }
.rvd-impact.warn { background: #fdecea; color: #a8321f; }
.rvd-note { margin: 10px 0 0; font-size: 12px; color: #8a847a; line-height: 1.6; }
</style>
