<template>
  <!-- 0.8.13 OKR-10「下周建议」栏(编辑抽屉里): ① 上周计划外工时的功能 ② 两周内到期的功能 ③ 我负责的需求文档里还没排进规划的功能。
       每条「+」加入条目表(计划工时待填); 已在表单里的不出现; 别人的功能不能排进我的规划(按钮置灰) -->
  <section class="sg" data-test="okr27-suggest-panel">
    <header class="sg-head">
      <b>{{ $t('okr27.suggest.title') }}</b>
      <small v-if="data?.dueBy" class="sg-dim">{{ $t('okr27.suggest.hint', { p0: data.fromWeek || '—', p1: data.dueBy }) }}</small>
    </header>
    <div v-loading="loading">
      <p v-if="error" class="sg-err" role="alert">{{ error }}</p>
      <p v-else-if="data && !rows.length" class="sg-empty" data-test="okr27-suggest-empty">{{ $t('okr27.suggest.empty') }}</p>
      <ul v-else class="sg-list">
        <li v-for="r in rows" :key="r.key" class="sg-row" :data-test="`okr27-suggest-row-${r.key}`">
          <div class="sg-main">
            <span class="sg-title">{{ r.title }}</span>
            <small class="sg-sub">
              <el-tag v-for="s in r.sources" :key="s" size="small" effect="plain" :type="SOURCE_TONE[s]" class="sg-tag">{{ $t(`okr27.suggest.source.${s}`) }}</el-tag>
              <template v-if="r.project?.name">{{ r.project.name }}</template>
              <template v-if="r.plannedEndAt"> · {{ $t('okr27.suggest.due', { p0: r.plannedEndAt }) }}</template>
              <template v-if="r.hours"> · {{ $t('okr27.suggest.unplanned_h', { p0: r.hours }) }}</template>
            </small>
          </div>
          <el-tooltip :disabled="r.addable !== false" :content="$t('okr27.suggest.not_mine')" placement="top">
            <span>
              <el-button
                size="small" circle :disabled="r.addable === false" :aria-label="$t('okr27.suggest.add')" :data-test="`okr27-suggest-plus-${r.key}`"
                @click="add(r)"
              >+</el-button>
            </span>
          </el-tooltip>
        </li>
      </ul>
    </div>
  </section>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { fde } from '@/api/index.js'
import { candidateFromSuggestRow, visibleSuggestions } from '@/views/okr/okr27Week.js'

const props = defineProps({
  week: { type: String, required: true },
  form: { type: Object, required: true },
  active: Boolean
})
const emit = defineEmits(['add'])
const SOURCE_TONE = { UNPLANNED: 'warning', SAVED: 'warning', DUE_SOON: 'danger', DOC_OWNER: 'primary' }

const loading = ref(false)
const error = ref('')
const data = ref(null)
const rows = computed(() => visibleSuggestions(data.value?.rows || [], props.form))

async function load() {
  loading.value = true
  error.value = ''
  try { data.value = await fde.okr27.suggestions(props.week) } catch (e) { error.value = e.message } finally { loading.value = false }
}
function add(r) {
  const c = candidateFromSuggestRow(r)
  if (c) emit('add', [c])
}
watch(() => [props.active, props.week], ([on]) => { if (on) load() }, { immediate: true })

defineExpose({ data, rows, load, add })
</script>

<style scoped>
.sg { border: 1px dashed var(--el-border-color); border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
.sg-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; font-size: 14px; }
.sg-dim { color: var(--el-text-color-secondary); font-size: 12px; }
.sg-err { color: var(--el-color-danger); font-size: 12px; margin: 0; }
.sg-empty { color: var(--el-text-color-secondary); font-size: 13px; margin: 0; padding: 8px 0; }
.sg-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.sg-row { display: flex; align-items: center; gap: 8px; padding: 6px 0; border-top: 1px solid var(--el-border-color-lighter); }
.sg-row:first-child { border-top: none; }
.sg-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.sg-title { font-size: 13px; word-break: break-word; }
.sg-sub { color: var(--el-text-color-secondary); font-size: 12px; display: flex; flex-wrap: wrap; gap: 4px; align-items: center; word-break: break-word; }
.sg-tag { margin-right: 2px; }
@media (max-width: 640px) {
  .sg-row :deep(.el-button) { width: 44px; height: 44px; }
}
</style>
