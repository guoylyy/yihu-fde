<template>
  <!-- 0.7.9 优先级快选: 点标签弹出 紧急 / 高 / 中 / 低, 选中即保存 -->
  <el-dropdown v-if="editable" trigger="click" :teleported="true" @command="onPick">
    <button type="button" class="qp nodrag nopan" :title="$t('quick.priority_hint')" data-test="quick-priority" :data-task="task.id" @click.stop>
      <el-tag :type="TYPES[task.priority] || 'info'" size="small" :effect="effect">{{ priorityText(task.priority) }}</el-tag><span class="qp-caret">▾</span>
    </button>
    <template #dropdown>
      <el-dropdown-menu>
        <el-dropdown-item v-for="p in QUICK_PRIORITIES" :key="p" :command="p" :disabled="p === task.priority" :data-test="`quick-priority-${p}`">{{ priorityText(p) }}</el-dropdown-item>
      </el-dropdown-menu>
    </template>
  </el-dropdown>
  <el-tag v-else :type="TYPES[task.priority] || 'info'" size="small" :effect="effect">{{ priorityText(task.priority) }}</el-tag>
</template>

<script setup>
import { $t } from '@/i18n'
import { computed } from 'vue'
import { can } from '@/api/permissions.js'
import { quickPriority, priorityText } from '@/composables/useQuickEdit.js'
import { QUICK_PRIORITIES } from '@/utils/quickEdit.js'

const TYPES = { LOW: 'info', MEDIUM: 'primary', HIGH: 'warning', URGENT: 'danger' }
const props = defineProps({ task: { type: Object, required: true }, effect: { type: String, default: 'dark' }, disabled: { type: Boolean, default: false } })
const emit = defineEmits(['changed'])
const editable = computed(() => !props.disabled && can('task.edit'))

async function onPick(p) {
  if (p === props.task.priority) return
  const r = await quickPriority(props.task, p)
  if (r) emit('changed', props.task)
}
</script>

<style scoped>
.qp { display: inline-flex; align-items: center; gap: 2px; border: 0; background: none; padding: 2px; margin: -2px; border-radius: 6px; cursor: pointer; }
.qp:hover, .qp:focus-visible { background: #fff1e6; outline: none; }
.qp-caret { font-size: 10px; color: #a8a29e; }
@media (pointer: coarse) { .qp { min-height: 32px; } }
</style>
