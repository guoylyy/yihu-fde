<template>
  <!-- 0.7.9 点日期 → 日历(带今天 / 明天 / 本周五 / 下周一 / 清除), 选中即保存; 没权限时只显示 -->
  <el-popover
    v-if="editable" v-model:visible="open" trigger="click" :placement="placement" :width="330" :teleported="true"
    popper-class="quick-pop quick-date-pop" :persistent="false"
  >
    <template #reference>
      <button
        type="button" class="qd nodrag nopan" :class="{ empty: !due, overdue }" :title="$t('quick.due_hint')"
        data-test="quick-date" :data-task="task.id" @click.stop
      >
        <span class="qd-icon" aria-hidden="true">📅</span><span class="qd-text">{{ due ? label(due) : $t('quick.set_due') }}</span>
      </button>
    </template>
    <div class="qd-panel" data-test="quick-date-panel" @click.stop>
      <div class="qd-short">
        <button v-for="s in shortcuts" :key="s.key" type="button" class="qd-chip" :data-test="`quick-date-${s.key}`" @click="pick(s.date)">{{ $t(`quick.date_${s.key}`) }}</button>
        <button v-if="due" type="button" class="qd-chip qd-clear" data-test="quick-date-clear" @click="pick(null)">{{ $t('quick.clear') }}</button>
      </div>
      <el-date-picker-panel
        v-if="open" :model-value="due || ''" type="date" value-format="YYYY-MM-DD" class="qd-cal" :border="false"
        @update:model-value="pick"
      />
    </div>
  </el-popover>
  <span v-else class="qd qd-ro" :class="{ empty: !due, overdue }"><span class="qd-text">{{ due ? label(due) : '—' }}</span></span>
</template>

<script setup>
import { $t } from '@/i18n'
import { ref, computed } from 'vue'
import { can } from '@/api/permissions.js'
import { quickDue } from '@/composables/useQuickEdit.js'
import { dayOf, dateShortcuts, isOverdue } from '@/utils/quickEdit.js'

const props = defineProps({
  task: { type: Object, required: true },        // 需要 id / dueDate / status
  short: { type: Boolean, default: false },      // 卡片上只显示 MM-DD
  placement: { type: String, default: 'bottom-end' },
  disabled: { type: Boolean, default: false }
})
const emit = defineEmits(['changed'])
const editable = computed(() => !props.disabled && can('task.edit'))
const open = ref(false)
const due = computed(() => dayOf(props.task.dueDate))
const overdue = computed(() => isOverdue(props.task.dueDate, props.task.status))
const shortcuts = computed(() => (open.value ? dateShortcuts() : []))
const label = d => (props.short ? d.slice(5) : d)

async function pick(v) {
  const d = dayOf(v)
  open.value = false
  if (d === due.value) return
  const r = await quickDue(props.task, d)
  if (r) emit('changed', props.task)
}
</script>

<style scoped>
.qd { display: inline-flex; align-items: center; gap: 3px; border: 0; background: none; padding: 2px 4px; margin: -2px -4px; border-radius: 6px; font: inherit; font-size: 12px; color: #57534e; cursor: pointer; white-space: nowrap; }
.qd:not(.qd-ro):hover, .qd:not(.qd-ro):focus-visible { background: #fff1e6; outline: none; }
.qd-ro { cursor: default; }
.qd.empty { color: #a8a29e; }
.qd.overdue { color: #c2362b; font-weight: 600; }
.qd-icon { font-size: 11px; opacity: .75; }
.qd-ro .qd-icon { display: none; }
.qd-short { display: flex; flex-wrap: wrap; gap: 6px; padding: 2px 2px 6px; border-bottom: 1px solid #f0eeeb; margin-bottom: 4px; }
.qd-chip { border: 1px solid #e7e5e4; background: #fff; border-radius: 12px; padding: 3px 10px; font-size: 12px; cursor: pointer; color: #44403c; min-height: 28px; }
.qd-chip:hover { border-color: #d2521e; color: #d2521e; }
.qd-clear { color: #b91c1c; }
.qd-cal { width: 100%; }
@media (pointer: coarse) { .qd { min-height: 32px; padding: 6px; margin: -6px; } }
</style>
<style>
/* 弹层 teleport 到 body, 不能 scoped; 375 下日历不超出屏幕 */
html .quick-date-pop.el-popover.el-popper { max-width: calc(100vw - 16px); box-sizing: border-box; }
html .quick-date-pop .el-picker-panel { width: 100%; box-shadow: none; }
html .quick-date-pop .el-picker-panel__body { min-width: 0; }
html .quick-date-pop .el-date-table { width: 100%; }
</style>
