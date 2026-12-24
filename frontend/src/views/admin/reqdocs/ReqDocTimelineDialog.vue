<template>
  <!-- 0.8.6 改时间 / 老文档补录: 只改提出 / 开始 / 上线三个日期(PATCH /:id/timeline), 不动正文 / 状态 / 审批 -->
  <el-dialog
    :model-value="modelValue" :title="$t('reqdocTime.edit_title')" width="min(600px, 94vw)" :fullscreen="isMobile"
    :close-on-click-modal="false" append-to-body destroy-on-close data-test="rdt-dialog"
    @update:model-value="v => emit('update:modelValue', v)" @open="reset"
  >
    <p class="rdt-lead">{{ $t('reqdocTime.edit_lead') }}</p>
    <el-form label-position="top" @submit.prevent>
      <ReqDocTimelineFields v-model="form" :errors="errors" @clear-error="k => delete errors[k]" />
    </el-form>
    <template #footer>
      <el-button @click="emit('update:modelValue', false)">{{ $t('common.cancel') }}</el-button>
      <el-button type="primary" :loading="saving" data-test="rdt-save" @click="save">{{ $t('reqdoc.save') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, reactive } from 'vue'
import { ElMessage } from 'element-plus'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { useIsMobile } from '@/composables/useResponsive.js'
import ReqDocTimelineFields from './ReqDocTimelineFields.vue'
import { validateTimeline, timelineErrorsFromApi, dayOnly } from './reqDocTimeline.js'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  doc: { type: Object, default: null }
})
const emit = defineEmits(['update:modelValue', 'saved'])
const isMobile = useIsMobile()
const form = ref({ proposedAt: '', startedAt: '', launchAt: '' })
const errors = reactive({})
const saving = ref(false)

function reset() {
  Object.keys(errors).forEach(k => delete errors[k])
  const d = props.doc || {}
  form.value = { proposedAt: dayOnly(d.proposedAt) || '', startedAt: dayOnly(d.startedAt) || '', launchAt: dayOnly(d.launchAt) || '' }
}

async function save() {
  Object.keys(errors).forEach(k => delete errors[k])
  const errs = validateTimeline(form.value)
  Object.assign(errors, errs)
  if (Object.keys(errs).length) return
  saving.value = true
  try {
    const data = await fde.requirementDocs.updateTimeline(props.doc.id, form.value)
    ElMessage.success($t(data.changed ? 'reqdocTime.saved' : 'reqdocTime.nochange'))
    emit('saved', data)
    emit('update:modelValue', false)
  } catch (e) {
    const tl = timelineErrorsFromApi(e)
    if (tl) Object.assign(errors, tl)
    else ElMessage.error(e.message || String(e))
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.rdt-lead { margin: -6px 0 14px; font-size: 13px; line-height: 1.55; color: #5c574f; background: #f6f5f2; border-radius: 8px; padding: 8px 12px; }
</style>
