<template>
  <!-- 0.8.15 OKR-21 新建 / 编辑公司 O(ADMIN)、部门 O(ADMIN / 部门负责人, 可挂一个公司 O) -->
  <el-dialog :model-value="modelValue" :title="title" :width="isMobile ? '100%' : '480px'" :fullscreen="isMobile" append-to-body data-test="okr27-align-dialog" @update:model-value="v => emit('update:modelValue', v)">
    <el-form label-position="top" @submit.prevent>
      <el-form-item v-if="!editing" :label="$t('okr27.align.level_label')">
        <el-radio-group v-model="form.level" data-test="okr27-align-level">
          <el-radio v-if="can.createCompany" value="COMPANY" data-test="okr27-align-level-COMPANY">{{ $t('okr27.align.level.COMPANY') }}</el-radio>
          <el-radio v-if="can.createDept" value="DEPT" data-test="okr27-align-level-DEPT">{{ $t('okr27.align.level.DEPT') }}</el-radio>
        </el-radio-group>
      </el-form-item>
      <el-form-item :label="$t('okr27.align.title_label')" :error="errors.title">
        <el-input v-model="form.title" maxlength="200" show-word-limit :placeholder="$t('okr27.align.title_ph')" data-test="okr27-align-title" />
      </el-form-item>
      <el-form-item :label="$t('okr27.align.desc_label')">
        <el-input v-model="form.description" type="textarea" :rows="3" maxlength="2000" data-test="okr27-align-desc" />
      </el-form-item>
      <template v-if="form.level === 'DEPT'">
        <el-form-item v-if="!editing" :label="$t('okr27.align.team_label')" :error="errors.teamId">
          <el-select v-model="form.teamId" filterable class="ag-full" data-test="okr27-align-team">
            <el-option v-for="t in teams" :key="t.id" :value="t.id" :label="t.name" />
          </el-select>
        </el-form-item>
        <el-form-item :label="$t('okr27.align.parent_label')">
          <el-select v-model="form.parentObjectiveId" clearable class="ag-full" :placeholder="$t('okr27.align.parent_none')" data-test="okr27-align-parent">
            <el-option v-for="c in companies" :key="c.id" :value="c.id" :label="c.title" />
          </el-select>
        </el-form-item>
      </template>
    </el-form>
    <template #footer>
      <el-button @click="emit('update:modelValue', false)">{{ $t('common.cancel') }}</el-button>
      <el-button type="primary" :loading="busy" data-test="okr27-align-save" @click="save">{{ $t('common.confirm') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { useIsMobile } from '@/composables/useResponsive.js'
import { alignGoalErrors } from '@/views/okr/okr27P1b.js'

const props = defineProps({
  modelValue: Boolean, year: { type: [String, Number], required: true },
  goal: { type: Object, default: null }, level: { type: String, default: 'COMPANY' },
  can: { type: Object, default: () => ({}) }, teams: { type: Array, default: () => [] }, companies: { type: Array, default: () => [] }
})
const emit = defineEmits(['update:modelValue', 'saved'])
const isMobile = useIsMobile()
const busy = ref(false)
const errors = ref({})
const form = reactive({ level: 'COMPANY', title: '', description: '', teamId: '', parentObjectiveId: '' })
const editing = computed(() => !!props.goal)
const title = computed(() => (editing.value ? $t('okr27.align.edit_title') : $t(`okr27.align.new_${form.level}`)))

watch(() => props.modelValue, (v) => {
  if (!v) return
  errors.value = {}
  const g = props.goal
  Object.assign(form, g
    ? { level: g.level, title: g.title, description: g.description || '', teamId: g.team?.id || '', parentObjectiveId: g.parentObjectiveId || '' }
    : { level: props.level, title: '', description: '', teamId: props.teams[0]?.id || '', parentObjectiveId: '' })
})

async function save() {
  errors.value = alignGoalErrors(form, $t)
  if (Object.keys(errors.value).length) return
  busy.value = true
  try {
    if (editing.value) {
      await fde.okr27.updateAlignGoal(props.goal.id, { title: form.title, description: form.description, ...(form.level === 'DEPT' ? { parentObjectiveId: form.parentObjectiveId || null } : {}) })
    } else {
      await fde.okr27.createAlignGoal({ level: form.level, year: Number(props.year), title: form.title, description: form.description, ...(form.level === 'DEPT' ? { teamId: form.teamId, parentObjectiveId: form.parentObjectiveId || null } : {}) })
    }
    ElMessage.success($t('okr27.align.saved_goal'))
    emit('saved')
    emit('update:modelValue', false)
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.ag-full { width: 100%; }
</style>
