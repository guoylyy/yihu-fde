<template>
  <!-- 0.8.14 OKR-17 自评备注: 本人在「我的 OKR」KR 行点「写备注」→ 这个弹窗(≤500 字, 不改数字); 清空保存 = 删掉备注 -->
  <el-dialog
    :model-value="modelValue" :title="$t('okr27.review.note_title')" :width="mobile ? '100%' : '520px'" :fullscreen="mobile"
    append-to-body class="okr27-note-dialog" data-test="okr27-note-dialog" @update:model-value="$emit('update:modelValue', $event)" @open="reset"
  >
    <p class="nd-kr" data-test="okr27-note-kr">{{ kr?.title }}</p>
    <el-input
      v-model="text" type="textarea" :rows="5" maxlength="500" show-word-limit :placeholder="$t('okr27.review.note_ph')"
      data-test="okr27-note-input"
    />
    <p v-if="error" class="nd-err" role="alert" data-test="okr27-note-error">{{ error }}</p>
    <template #footer>
      <div class="nd-btns">
        <el-button @click="$emit('update:modelValue', false)">{{ $t('okr27.cancel') }}</el-button>
        <el-button type="primary" :loading="busy" :disabled="state.over" data-test="okr27-note-save" @click="save">{{ $t('okr27.save') }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { noteState } from '@/views/okr/okr27Review.js'

const props = defineProps({ modelValue: Boolean, kr: { type: Object, default: null }, mobile: Boolean })
const emit = defineEmits(['update:modelValue', 'saved'])
const text = ref('')
const busy = ref(false)
const error = ref('')
const state = computed(() => noteState(text.value))

function reset() {
  text.value = props.kr?.note?.content || ''
  error.value = ''
}

async function save() {
  busy.value = true
  error.value = ''
  try {
    const r = await fde.okr27.krNote(props.kr.id, text.value.trim())
    ElMessage.success(r.note ? $t('okr27.review.note_saved') : $t('okr27.review.note_cleared'))
    emit('saved', { krId: String(props.kr.id), note: r.note })
    emit('update:modelValue', false)
  } catch (e) { error.value = e.message } finally { busy.value = false }
}

defineExpose({ text, save, reset })
</script>

<style scoped>
.nd-kr { margin: 0 0 8px; font-weight: 500; word-break: break-word; }
.nd-err { color: var(--el-color-danger); font-size: 13px; margin: 6px 0 0; }
.nd-btns { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.nd-btns :deep(.el-button + .el-button) { margin-left: 0; }
@media (max-width: 767px) { .nd-btns :deep(.el-button) { flex: 1; min-height: 44px; } }
</style>
