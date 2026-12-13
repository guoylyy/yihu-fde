<template>
  <!-- v2.8.0(#1145) 规划 Tab 里的 AI 面板(不是通用聊天): 补依赖 / 解释路径
       0.7.6 「生成路径图草案」下线: 它会按里程碑建功能, 现在功能统一从需求文档「拆解功能」产生; 范围 = 当前选中的需求文档 -->
  <el-drawer :model-value="modelValue" :title="$t('roadmapAiPanel.ai_roadmap_assistant')" size="520px" :close-on-click-modal="false" append-to-body @update:model-value="v => $emit('update:modelValue', v)">
    <el-alert v-if="llmMissing" type="warning" :closable="false" show-icon style="margin-bottom: 12px;">
      <template #title>{{ $t('roadmapAiPanel.no_llm_available_yet') }}</template>
      {{ $t('roadmapAiPanel.ask_admin_add_enable_llm_under') }}
    </el-alert>
    <p class="ai-desc ai-scope" data-test="rm-ai-scope">{{ $t('roadmapAiPanel.scope_hint', { p0: docName || $t('roadmapAiPanel.current_view') }) }}</p>
    <el-tabs v-model="tab">
      <!-- ================= 补依赖 ================= -->
      <el-tab-pane :label="$t('roadmapAiPanel.add_dependencies')" name="suggest">
        <p class="ai-desc">{{ $t('roadmapAiPanel.let_ai_review_tasks_in_suggest', { p0: docName ? `「${docName}」` : $t('roadmapAiPanel.current_view') }) }}</p>
        <el-button type="primary" :loading="suggesting" @click="suggest">{{ $t('roadmapAiPanel.find_missing_dependencies') }}</el-button>
        <template v-if="suggestions">
          <el-empty v-if="!suggestions.length" :description="$t('roadmapAiPanel.ai_found_no_missing_dependencies')" :image-size="60" />
          <div v-for="s in suggestions" :key="s.predecessorId + '>' + s.successorId" class="ai-sug">
            <el-checkbox v-model="s.checked">
              <b>#{{ s.predecessorId }} {{ s.predecessorTitle }}</b> → <b>#{{ s.successorId }} {{ s.successorTitle }}</b>
            </el-checkbox>
            <div class="ai-sug-reason">{{ s.reason }}</div>
          </div>
          <div v-if="suggestions.length" class="ai-actions">
            <el-button type="primary" :loading="applying" :disabled="!suggestions.some(s => s.checked)" @click="applySuggestions">{{ $t('roadmapAiPanel.create_selected_dependencies', { p0: suggestions.filter(s => s.checked).length }) }}</el-button>
          </div>
          <details v-if="rejected.length" class="ai-rejected"><summary>{{ $t('roadmapAiPanel.suggestions_filtered_out', { p0: rejected.length }) }}</summary><div v-for="r in rejected" :key="r.predecessorId + r.successorId">#{{ r.predecessorId }} → #{{ r.successorId }}: {{ r.why }}</div></details>
        </template>
      </el-tab-pane>

      <!-- ================= 解释 ================= -->
      <el-tab-pane :label="$t('roadmapAiPanel.explain_path')" name="explain">
        <p class="ai-desc">{{ $t('roadmapAiPanel.in_plain_words_what_can_start') }}</p>
        <el-button type="primary" :loading="explaining" @click="explain">{{ $t('common.p0', { p0: explanation ? $t('roadmapAiPanel.explain_again') : $t('roadmapAiPanel.explain_current_path') }) }}</el-button>
        <div v-if="explanation" class="ai-explain">{{ explanation }}</div>
      </el-tab-pane>
    </el-tabs>
  </el-drawer>
</template>

<script setup>
import { $t } from '@/i18n'
import { ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { fde } from '@/api/index.js'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  projectId: { type: [Number, String], required: true },
  docId: { type: String, default: '' },             // 0.7.6 当前选中的需求文档('' 全部 / 'none' 手工创建 / id)
  docName: { type: String, default: '' }
})
const emit = defineEmits(['update:modelValue', 'applied'])

const tab = ref('suggest')
const applying = ref(false), suggesting = ref(false), explaining = ref(false)
const llmMissing = ref(false)
const suggestions = ref(null), rejected = ref([])
const explanation = ref('')
watch(() => props.docId, () => { suggestions.value = null; rejected.value = []; explanation.value = '' })
const scope = () => (props.docId ? { requirementDocId: props.docId } : {})

function handleErr(e, fallback) {
  if (e?.status === 503 || /尚未配置可用的大模型/.test(e?.message || '')) { llmMissing.value = true; return }
  ElMessage({ type: 'error', message: e?.message || fallback, duration: 6000, showClose: true })
}

async function suggest() {
  suggesting.value = true; llmMissing.value = false
  try {
    const r = await fde.decomposition.suggestDependencies({ projectId: props.projectId, ...scope() })
    suggestions.value = (r.suggestions || []).map(s => ({ ...s, checked: true }))
    rejected.value = r.rejected || []
  } catch (e) { handleErr(e, $t('roadmapAiPanel.analysis_failed')) }
  finally { suggesting.value = false }
}
async function applySuggestions() {
  applying.value = true
  let ok = 0, fail = 0
  for (const s of suggestions.value.filter(x => x.checked)) {
    try { await fde.taskDependencies.add({ predecessorId: s.predecessorId, successorId: s.successorId, note: s.reason?.slice(0, 200) }); ok++ }
    catch (e) { fail++; ElMessage({ type: 'error', message: `#${s.predecessorId}→#${s.successorId}: ${e.message}`, duration: 5000, showClose: true }) }
  }
  applying.value = false
  if (ok) ElMessage.success($t('roadmapAiPanel.created_dependencies', { p0: ok, p1: fail ? $t('common.failed', { p0: fail }) : '' }))
  suggestions.value = null
  emit('applied')
}
async function explain() {
  explaining.value = true; llmMissing.value = false
  try {
    const r = await fde.decomposition.explain({ projectId: props.projectId, ...scope() })
    explanation.value = r.text
  } catch (e) { handleErr(e, $t('roadmapAiPanel.explanation_failed')) }
  finally { explaining.value = false }
}
</script>

<style scoped>
.ai-field { margin-bottom: 12px; }
.ai-field label { display: block; font-size: 12px; color: #78716c; margin-bottom: 4px; }
.ai-actions { display: flex; align-items: center; gap: 10px; margin: 12px 0; flex-wrap: wrap; }
.ai-hint { font-size: 12px; color: #a8a29e; }
.ai-desc { font-size: 13px; color: #57534e; line-height: 1.6; margin: 0 0 12px; }
.ai-summary { font-size: 13px; color: #1c1917; line-height: 1.6; background: #fafaf9; border-radius: 8px; padding: 8px 10px; margin: 0 0 10px; }
.ai-q { margin: 4px 0 0; padding-left: 18px; font-size: 12px; line-height: 1.6; }
.ai-ms { border: 1px solid #eae7e2; border-radius: 10px; padding: 10px; margin-bottom: 10px; }
.ai-ms-head { font-size: 13px; font-weight: 600; margin-bottom: 8px; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ai-task { padding: 6px 0; border-top: 1px dashed #f5f5f4; }
.ai-task-row { display: flex; gap: 6px; align-items: center; }
.ai-task-sub { font-size: 12px; color: #78716c; margin-top: 3px; padding-left: 2px; }
.ai-sug { padding: 8px 0; border-bottom: 1px dashed #eae7e2; font-size: 13px; }
.ai-sug-reason { font-size: 12px; color: #78716c; padding-left: 24px; margin-top: 2px; }
.ai-rejected { font-size: 12px; color: #a8a29e; margin-top: 10px; line-height: 1.7; }
.ai-explain { margin-top: 14px; font-size: 14px; line-height: 1.8; color: #1c1917; background: #fffbeb; border: 1px dashed #f5deb3; border-radius: 10px; padding: 12px 14px; white-space: pre-wrap; }
</style>
