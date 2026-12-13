<template>
  <!-- 0.7.9 状态快选: 点标签弹出状态列表, 选中即保存; 已验收只有经理 / 管理员能选(后端再拦一次) -->
  <el-dropdown v-if="editable" trigger="click" :teleported="true" @command="onPick">
    <button type="button" class="qs nodrag nopan" :title="$t('quick.status_hint')" data-test="quick-status" :data-task="task.id" @click.stop>
      <el-tag :type="STATUS_TYPES[task.status] || 'info'" size="small" effect="light">{{ taskStatusLabel(task.status) }}</el-tag><span class="qs-caret">▾</span>
    </button>
    <template #dropdown>
      <el-dropdown-menu>
        <el-dropdown-item
          v-for="s in options" :key="s" :command="s" :disabled="s === task.status || (s === 'VERIFIED' && !canVerify)"
          :data-test="`quick-status-${s}`"
        >{{ taskStatusLabel(s) }}</el-dropdown-item>
      </el-dropdown-menu>
    </template>
  </el-dropdown>
  <el-tag v-else :type="STATUS_TYPES[task.status] || 'info'" size="small" effect="light">{{ taskStatusLabel(task.status) }}</el-tag>
</template>

<script setup>
import { $t } from '@/i18n'
import { computed } from 'vue'
import { can } from '@/api/permissions.js'
import { taskStatusLabel } from '@/utils/labels.js'
import { quickStatus } from '@/composables/useQuickEdit.js'
import { QUICK_STATUSES } from '@/utils/quickEdit.js'

const STATUS_TYPES = { TODO: 'info', QUEUED: 'warning', IN_PROGRESS: 'primary', DONE: 'success', VERIFIED: 'success', BLOCKED: 'danger', REWORK: 'danger' }
const props = defineProps({ task: { type: Object, required: true }, disabled: { type: Boolean, default: false } })
const emit = defineEmits(['changed'])
const user = JSON.parse(localStorage.getItem('fde_internal_user') || 'null')
const canVerify = computed(() => ['ADMIN', 'MANAGER'].includes(user?.role) && props.task.status === 'DONE')
const editable = computed(() => !props.disabled && can('task.edit') && can('task.changeStatus') && props.task.status !== 'ARCHIVED')
const options = QUICK_STATUSES

async function onPick(s) {
  if (s === props.task.status) return
  const r = await quickStatus(props.task, s)
  if (r) emit('changed', props.task)
}
</script>

<style scoped>
.qs { display: inline-flex; align-items: center; gap: 2px; border: 0; background: none; padding: 2px; margin: -2px; border-radius: 6px; cursor: pointer; }
.qs:hover, .qs:focus-visible { background: #fff1e6; outline: none; }
.qs-caret { font-size: 10px; color: #a8a29e; }
@media (pointer: coarse) { .qs { min-height: 32px; } }
</style>
