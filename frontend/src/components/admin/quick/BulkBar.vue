<template>
  <!-- 0.7.9 多选后的批量操作条: 批量指派 / 完成时间 / 状态 / 优先级; 每次先二次确认「影响 N 条」, 再 PATCH /tasks/bulk(一次事务) -->
  <div v-if="rows.length" class="bulk-bar" data-test="bulk-bar">
    <span class="bulk-count" data-test="bulk-count">{{ $t('quick.bulk_selected', { n: rows.length }) }}</span>
    <template v-if="can('task.edit')">
      <el-popover v-model:visible="assignOpen" trigger="click" placement="bottom-start" :width="260" popper-class="quick-pop">
        <template #reference><el-button size="small" :loading="busy === 'assign'" data-test="bulk-assign">👤 {{ $t('quick.bulk_assign') }}</el-button></template>
        <PersonPanel :people="people" :loading="peopleLoading" :error="peopleError" allow-clear :active="assignOpen" @pick="onAssign" />
      </el-popover>
      <el-popover v-model:visible="dateOpen" trigger="click" placement="bottom-start" :width="330" popper-class="quick-pop quick-date-pop">
        <template #reference><el-button size="small" :loading="busy === 'due'" data-test="bulk-due">📅 {{ $t('quick.bulk_due') }}</el-button></template>
        <div class="bulk-date" @click.stop>
          <div class="bulk-short">
            <button v-for="s in shortcuts" :key="s.key" type="button" class="bulk-chip" :data-test="`bulk-date-${s.key}`" @click="onDue(s.date)">{{ $t(`quick.date_${s.key}`) }}</button>
            <button type="button" class="bulk-chip bulk-clear" data-test="bulk-date-clear" @click="onDue(null)">{{ $t('quick.clear') }}</button>
          </div>
          <el-date-picker-panel v-if="dateOpen" model-value="" type="date" value-format="YYYY-MM-DD" :border="false" @update:model-value="onDue" />
        </div>
      </el-popover>
      <el-dropdown trigger="click" @command="onPriority">
        <el-button size="small" :loading="busy === 'priority'" data-test="bulk-priority">{{ $t('quick.bulk_priority') }} ▾</el-button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item v-for="p in QUICK_PRIORITIES" :key="p" :command="p" :data-test="`bulk-priority-${p}`">{{ priorityText(p) }}</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </template>
    <el-dropdown v-if="can('task.edit') && can('task.changeStatus')" trigger="click" @command="onStatus">
      <el-button size="small" :loading="busy === 'status'" data-test="bulk-status">{{ $t('quick.bulk_status') }} ▾</el-button>
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item v-for="s in QUICK_STATUSES" :key="s" :command="s" :data-test="`bulk-status-${s}`">{{ taskStatusLabel(s) }}</el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>
    <slot />
    <el-button size="small" link data-test="bulk-clear-sel" @click="$emit('clear')">{{ $t('quick.bulk_clear_sel') }}</el-button>
  </div>
</template>

<script setup>
import { $t } from '@/i18n'
import { ref, computed, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { fde } from '@/api/index.js'
import { can } from '@/api/permissions.js'
import { taskStatusLabel } from '@/utils/labels.js'
import PersonPanel from './PersonPanel.vue'
import { usePeople, priorityText } from '@/composables/useQuickEdit.js'
import { QUICK_STATUSES, QUICK_PRIORITIES, assigneePatch, dateShortcuts } from '@/utils/quickEdit.js'

const props = defineProps({ rows: { type: Array, default: () => [] } })
const emit = defineEmits(['done', 'clear'])
const busy = ref('')
const assignOpen = ref(false)
const dateOpen = ref(false)
const shortcuts = computed(() => (dateOpen.value ? dateShortcuts() : []))
const { people, loading: peopleLoading, error: peopleError, load } = usePeople()
// 候选人 = 所选功能涉及的全部项目的成员(并集) + 本部门
watch(assignOpen, v => { if (v) load(props.rows.map(r => r.projectId)) })

async function run(kind, set, message) {
  const n = props.rows.length
  try {
    await ElMessageBox.confirm(message, $t('quick.bulk_confirm_title', { n }), {
      type: 'warning', confirmButtonText: $t('quick.bulk_confirm_ok', { n }), cancelButtonText: $t('common.cancel'),
      customClass: 'bulk-confirm-box'
    })
  } catch { return }
  busy.value = kind
  try {
    const r = await fde.tasks.bulk(props.rows.map(x => x.id), set)
    ElMessage.success($t('quick.bulk_done', { n: r.updated }) + (r.unchanged ? ` · ${$t('quick.bulk_unchanged', { n: r.unchanged })}` : ''))
    emit('done', r)
  } catch (e) {
    ElMessage.error($t('quick.bulk_failed', { msg: e.message || '' }))
  } finally {
    busy.value = ''
  }
}

function onAssign(p) {
  assignOpen.value = false
  const n = props.rows.length
  run('assign', assigneePatch(p), p ? $t('quick.bulk_confirm_assign', { value: p.name, n }) : $t('quick.bulk_confirm_unassign', { n }))
}
function onDue(d) {
  dateOpen.value = false
  const n = props.rows.length
  run('due', { dueDate: d || null }, d ? $t('quick.bulk_confirm_due', { value: d, n }) : $t('quick.bulk_confirm_due_clear', { n }))
}
function onStatus(s) {
  run('status', { status: s }, $t('quick.bulk_confirm_status', { value: taskStatusLabel(s), n: props.rows.length }))
}
function onPriority(p) {
  run('priority', { priority: p }, $t('quick.bulk_confirm_priority', { value: priorityText(p), n: props.rows.length }))
}
</script>

<style scoped>
.bulk-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 8px 12px; margin-bottom: 10px; background: #fff7ed; border: 1px solid #fed7aa; border-radius: 8px; }
.bulk-bar .el-button + .el-button { margin-left: 0; }
.bulk-count { font-weight: 600; color: #9a3412; margin-right: 4px; }
.bulk-short { display: flex; flex-wrap: wrap; gap: 6px; padding: 2px 2px 6px; border-bottom: 1px solid #f0eeeb; margin-bottom: 4px; }
.bulk-chip { border: 1px solid #e7e5e4; background: #fff; border-radius: 12px; padding: 3px 10px; font-size: 12px; cursor: pointer; color: #44403c; min-height: 28px; }
.bulk-chip:hover { border-color: #d2521e; color: #d2521e; }
.bulk-clear { color: #b91c1c; }
@media (max-width: 520px) { .bulk-bar { padding: 8px; gap: 6px; } }
</style>
