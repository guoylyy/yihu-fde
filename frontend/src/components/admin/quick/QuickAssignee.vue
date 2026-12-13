<template>
  <!-- 0.7.9 点头像 / 名字 → 选人, 即时保存(成功 toast「已指派给 王工」, 失败回滚); 没权限时只显示 -->
  <el-popover
    v-if="editable" v-model:visible="open" trigger="click" placement="bottom-start" :width="250" :teleported="true"
    popper-class="quick-pop" :persistent="false"
  >
    <template #reference>
      <button
        type="button" class="qa nodrag nopan" :class="[`qa-${variant}`, { empty: !task.assignee }]" :title="$t('quick.assign_hint')"
        data-test="quick-assignee" :data-task="task.id" @click.stop
      >
        <span class="qa-av" :class="{ none: !task.assignee }">{{ task.assignee ? (task.assignee.name || '?').slice(0, 1) : '+' }}</span>
        <span v-if="variant !== 'avatar'" class="qa-name">{{ task.assignee?.name || $t('common.unassigned') }}</span>
      </button>
    </template>
    <PersonPanel
      :people="people" :loading="loading" :error="error" :allow-clear="!!task.assignee" :is-current="p => isCurrentAssignee(task, p)"
      :active="open" @pick="onPick"
    />
  </el-popover>
  <span v-else class="qa qa-ro" :class="[`qa-${variant}`, { empty: !task.assignee }]">
    <span class="qa-av" :class="{ none: !task.assignee }">{{ task.assignee ? (task.assignee.name || '?').slice(0, 1) : '–' }}</span>
    <span v-if="variant !== 'avatar'" class="qa-name">{{ task.assignee?.name || $t('common.unassigned') }}</span>
  </span>
</template>

<script setup>
import { $t } from '@/i18n'
import { ref, computed, watch } from 'vue'
import { can } from '@/api/permissions.js'
import PersonPanel from './PersonPanel.vue'
import { usePeople, quickAssign } from '@/composables/useQuickEdit.js'
import { isCurrentAssignee } from '@/utils/quickEdit.js'

const props = defineProps({
  task: { type: Object, required: true },              // 需要 id / projectId / assigneeId / assignee{name}
  projectId: { type: [String, Number], default: null }, // task 上没有 projectId 时(规划页节点)由宿主传
  variant: { type: String, default: 'full' },          // full = 头像 + 名字; avatar = 只有头像(卡片右下角)
  disabled: { type: Boolean, default: false }
})
const emit = defineEmits(['changed'])
const editable = computed(() => !props.disabled && can('task.edit'))
const open = ref(false)
const { people, loading, error, load } = usePeople()
watch(open, v => { if (v) load([props.projectId || props.task.projectId]) })

async function onPick(p) {
  open.value = false
  if (isCurrentAssignee(props.task, p)) return
  const r = await quickAssign(props.task, p)
  if (r) emit('changed', props.task)
}
</script>

<style scoped>
.qa { display: inline-flex; align-items: center; gap: 5px; min-width: 0; max-width: 100%; border: 0; background: none; padding: 2px 4px; margin: -2px -4px; border-radius: 6px; font: inherit; color: inherit; cursor: pointer; }
.qa:not(.qa-ro):hover, .qa:not(.qa-ro):focus-visible { background: #fff1e6; outline: none; }
.qa-ro { cursor: default; }
.qa-av { flex: none; width: 20px; height: 20px; border-radius: 50%; background: #d2521e; color: #fff; font-size: 11px; display: inline-flex; align-items: center; justify-content: center; line-height: 1; }
.qa-av.none { background: #fff; color: #a8a29e; border: 1px dashed #c4c0bb; }
.qa-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; font-size: 12px; }
.qa.empty .qa-name { color: #a8a29e; }
/* 卡片 / 手机: 头像点击区至少 32px(375 下不误触拖拽 / 打开卡片) */
.qa-avatar { padding: 6px; margin: -6px; }
@media (pointer: coarse) { .qa { min-height: 32px; } .qa-avatar { min-width: 32px; justify-content: center; } }
</style>
