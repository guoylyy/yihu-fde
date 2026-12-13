<template>
  <!-- 0.7.6 「需求文档」多选筛选(全局功能看板 + 项目功能看板共用): 选项来自 GET /tasks/filters(useDocFilters)
       状态徽标三色 + 0 条置灰仍可选 + 顶部汇总; 选中值是文档 id 字符串, 'none' = 手工创建
       0.7.8 自己提交、但项目不在自己范围内的文档(byOwnership)也列出, 标「我提交的」 -->
  <el-select
    :model-value="modelValue" multiple collapse-tags collapse-tags-tooltip filterable clearable :fit-input-width="true"
    :placeholder="$t('tasks.filter_reqdoc_ph')" :no-data-text="$t('tasks.filter_reqdoc_empty')" popper-class="task-doc-popper"
    class="doc-filter-select" :size="size" :data-test="testId"
    @update:model-value="v => $emit('update:modelValue', v)" @change="v => $emit('change', v)"
  >
    <template v-if="summary.total" #header>
      <div class="doc-sum" :data-test="`${testId}-summary`">{{ $t('tasks.filter_reqdoc_summary', summary) }}</div>
    </template>
    <el-option v-for="d in docs" :key="d.id" :value="String(d.id)" :label="docLabel(d)" :data-test="`${testId}-${d.id}`">
      <div class="doc-opt" :class="{ 'is-empty': isEmptyDoc(d) }" :title="`${docLabel(d)}${showProject && d.projectName ? ' · ' + d.projectName : ''}`">
        <span class="doc-badge" :class="docBadge(d.status).cls" :data-test="`${testId}-badge`">{{ $t(docBadge(d.status).key) }}</span>
        <span class="doc-opt-main"><span class="doc-opt-name">{{ docLabel(d) }}</span><span v-if="showProject && d.projectName" class="doc-opt-proj">{{ d.projectName }}</span><span v-if="d.byOwnership" class="doc-opt-proj" :data-test="`${testId}-mine`">{{ $t('tasks.filter_reqdoc_mine') }}</span></span>
        <span class="doc-opt-count" :data-test="`${testId}-count`">{{ $t('tasks.filter_reqdoc_count', { n: d.count }) }}</span>
      </div>
    </el-option>
    <el-option v-if="manualCount" value="none" :label="$t('tasks.manual_created')" :data-test="`${testId}-none`">
      <div class="doc-opt"><span class="doc-opt-main"><span class="doc-opt-name muted">{{ $t('tasks.manual_created') }}</span></span><span class="doc-opt-count">{{ $t('tasks.filter_reqdoc_count', { n: manualCount }) }}</span></div>
    </el-option>
  </el-select>
</template>

<script setup>
import { docLabel, docBadge, isEmptyDoc } from '@/utils/taskDocSource.js'
import '@/assets/doc-filter-popper.css'

defineProps({
  modelValue: { type: Array, default: () => [] },
  docs: { type: Array, default: () => [] },          // GET /tasks/filters 的 requirementDocs
  manualCount: { type: Number, default: 0 },
  summary: { type: Object, default: () => ({ total: 0, approved: 0, pending: 0, empty: 0 }) },
  showProject: { type: Boolean, default: true },     // 项目内看板不必再显示项目名
  size: { type: String, default: 'default' },
  testId: { type: String, default: 'filter-reqdoc' }
})
defineEmits(['update:modelValue', 'change'])
</script>
