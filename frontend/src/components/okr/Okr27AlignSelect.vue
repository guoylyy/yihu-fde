<template>
  <!-- 0.8.15 OKR-21 年度 O 的「对齐到」下拉(公司 / 部门 O, 可以不选)。改了立刻保存(PUT /goals/:id/alignment);
       不选时提示「不对齐的 O 不出现在对齐视图里」 -->
  <div class="as" :data-test="`okr27-align-${objective.id}`">
    <span class="as-k">{{ $t('okr27.align.to') }}</span>
    <el-select
      v-if="editable" :model-value="value" clearable filterable size="small" class="as-sel" :placeholder="$t('okr27.align.none')" :loading="busy"
      :data-test="`okr27-align-select-${objective.id}`" @update:model-value="change"
    >
      <el-option v-for="o in options" :key="o.value" :value="o.value" :label="o.label" />
    </el-select>
    <span v-else class="as-v">{{ objective.alignment ? objective.alignment.title : $t('okr27.align.none') }}</span>
    <small v-if="!value" class="as-hint">{{ $t('okr27.align.not_aligned_hint') }}</small>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { alignOptions } from '@/views/okr/okr27P1b.js'

const props = defineProps({ objective: { type: Object, required: true }, year: { type: [String, Number], required: true }, editable: { type: Boolean, default: false } })
const emit = defineEmits(['changed'])
const goals = ref([])
const busy = ref(false)
const local = ref(undefined)
const value = computed(() => (local.value !== undefined ? local.value : props.objective.alignment?.id || ''))
const options = computed(() => alignOptions(goals.value, $t))

onMounted(async () => {
  if (!props.editable) return
  try { goals.value = (await fde.okr27.alignGoals(props.year)).goals } catch { goals.value = [] }
})

async function change(v) {
  busy.value = true
  try {
    const r = await fde.okr27.setAlignment(props.objective.id, v || null)
    local.value = r.parent?.id || ''
    ElMessage.success(r.parent ? $t('okr27.align.saved', { p0: r.parent.title }) : $t('okr27.align.cleared'))
    emit('changed', r)
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.as { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin: 4px 0 6px; font-size: 13px; }
.as-k { color: var(--el-text-color-secondary); white-space: nowrap; }
.as-sel { width: 260px; max-width: 100%; }
.as-v { color: var(--el-text-color-regular); }
.as-hint { flex-basis: 100%; color: var(--el-text-color-placeholder); font-size: 12px; }
</style>
