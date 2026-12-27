<template>
  <!-- 0.8.16 OKR-24「套用模板」: 左边列表(内置 / 公共 / 我的), 右边预览, 「套用」把内容追加进草稿(不覆盖已有), 页面提示「已追加 4 条」。
       「存为模板」把当前草稿存成我的模板(ADMIN 可勾「公共模板」)。我的模板可改名 / 删除; 公共模板只有 ADMIN 能维护(后端 403 兜底) -->
  <el-dialog
    :model-value="modelValue" :title="$t(`okr27.tpl.title_${kind}`)" :width="mobile ? '100%' : 'min(94vw, 760px)'" :fullscreen="mobile"
    append-to-body class="okr27-tpl" data-test="okr27-tpl-dialog" @update:model-value="v => $emit('update:modelValue', v)" @open="load"
  >
    <div v-loading="loading" class="tp">
      <!-- 存为模板 -->
      <div v-if="mode === 'save'" class="tp-save" data-test="okr27-tpl-save-form">
        <p class="tp-note">{{ $t('okr27.tpl.save_title') }}</p>
        <label class="tp-field">
          <span>{{ $t('okr27.tpl.name') }}</span>
          <el-input v-model="draft.name" maxlength="100" :placeholder="$t('okr27.tpl.name_ph')" data-test="okr27-tpl-name" />
        </label>
        <label v-if="kind === 'YEAR_GOAL'" class="tp-field">
          <span>{{ $t('okr27.tpl.role') }}</span>
          <el-input v-model="draft.roleTag" maxlength="50" :placeholder="$t('okr27.tpl.role_ph')" data-test="okr27-tpl-role" />
        </label>
        <el-checkbox v-if="data?.can?.createPublic" v-model="draft.isPublic" data-test="okr27-tpl-public">{{ $t('okr27.tpl.public') }}</el-checkbox>
        <ul class="tp-preview">
          <li v-for="(l, i) in templatePreview({ kind, content: saveContent }, $t)" :key="i" :class="`is-${l.level}`">{{ l.text }}</li>
        </ul>
      </div>

      <!-- 选模板 + 预览 -->
      <div v-else class="tp-pick" :class="{ 'is-mobile': mobile }">
        <div class="tp-list" data-test="okr27-tpl-list">
          <p v-if="!groups.length" class="tp-empty">{{ $t('okr27.tpl.empty') }}</p>
          <section v-for="g in groups" :key="g.key" class="tp-group">
            <h4 class="tp-group-h">{{ $t(`okr27.tpl.group_${g.key}`) }}</h4>
            <button
              v-for="t in g.items" :key="t.id" type="button" class="tp-item" :class="{ 'is-on': selectedId === t.id }"
              :data-test="`okr27-tpl-item-${t.id}`" @click="selectedId = t.id"
            >
              <b class="tp-item-name">{{ t.name }}</b>
              <small class="tp-item-sub">
                <template v-if="t.roleTag">{{ t.roleTag }} · </template>{{ countText(t) }}
              </small>
            </button>
          </section>
        </div>
        <div class="tp-detail" data-test="okr27-tpl-preview">
          <template v-if="selected">
            <div class="tp-detail-head">
              <b>{{ selected.name }}</b>
              <el-tag v-if="selected.isPublic && !selected.builtin" size="small" effect="plain">{{ $t('okr27.tpl.group_public') }}</el-tag>
              <small v-if="selected.owner && !selected.mine" class="tp-dim">{{ $t('okr27.tpl.by', { p0: selected.owner.name }) }}</small>
              <span class="tp-detail-acts">
                <button v-if="selected.can?.edit" type="button" class="tp-link" data-test="okr27-tpl-rename" @click="rename(selected)">{{ $t('okr27.tpl.rename') }}</button>
                <button v-if="selected.can?.delete" type="button" class="tp-link is-danger" data-test="okr27-tpl-delete" @click="remove(selected)">{{ $t('okr27.tpl.delete') }}</button>
              </span>
            </div>
            <ul class="tp-preview">
              <li v-for="(l, i) in templatePreview(selected, $t)" :key="i" :class="`is-${l.level}`">{{ l.text }}</li>
            </ul>
            <p class="tp-note">{{ $t('okr27.tpl.apply_note') }}</p>
          </template>
          <p v-else class="tp-empty">{{ $t('okr27.tpl.pick_first') }}</p>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="tp-foot">
        <template v-if="mode === 'save'">
          <el-button @click="mode = 'pick'">{{ $t('okr27.tpl.back') }}</el-button>
          <el-button type="primary" :loading="busy" :disabled="!draft.name.trim()" data-test="okr27-tpl-save-confirm" @click="saveTemplate">{{ $t('okr27.tpl.save_btn') }}</el-button>
        </template>
        <template v-else>
          <el-tooltip :disabled="!!saveContent" :content="kind === 'YEAR_GOAL' ? $t('okr27.tpl.save_empty_year') : $t('okr27.tpl.save_empty_week')" placement="top">
            <span class="tp-save-wrap"><el-button :disabled="!saveContent" data-test="okr27-tpl-save" @click="startSave">{{ $t('okr27.tpl.save_btn') }}</el-button></span>
          </el-tooltip>
          <span class="tp-grow" />
          <el-button @click="$emit('update:modelValue', false)">{{ $t('okr27.cancel') }}</el-button>
          <el-button type="primary" :disabled="!selected" data-test="okr27-tpl-apply" @click="apply">{{ $t('okr27.tpl.apply') }}</el-button>
        </template>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { fmtH } from '@/views/okr/okr27Week.js'
import { groupTemplates, templatePreview } from '@/views/okr/okr27P2.js'

const props = defineProps({
  modelValue: Boolean,
  kind: { type: String, required: true }, // YEAR_GOAL | WEEK_PLAN
  mobile: Boolean,
  // 「存为模板」用的当前草稿内容(okr27P2 yearTemplateContent / weekTemplateContent); null = 不能存
  saveContent: { type: Object, default: null }
})
const emit = defineEmits(['update:modelValue', 'apply'])

const loading = ref(false)
const busy = ref(false)
const data = ref(null)
const selectedId = ref('')
const mode = ref('pick')
const draft = ref({ name: '', roleTag: '', isPublic: false })

const groups = computed(() => groupTemplates(data.value?.templates || []))
const selected = computed(() => (data.value?.templates || []).find(t => t.id === selectedId.value) || null)
const countText = t => (t.kind === 'YEAR_GOAL'
  ? $t('okr27.tpl.count_year', { p0: t.counts?.objectives ?? 0, p1: t.counts?.krs ?? 0 })
  : $t('okr27.tpl.count_week', { p0: t.counts?.items ?? 0, p1: fmtH(t.counts?.hours ?? 0) }))

async function load() {
  mode.value = 'pick'
  loading.value = true
  try {
    data.value = await fde.okr27.templates(props.kind)
    if (!selected.value) selectedId.value = data.value.templates[0]?.id || ''
  } catch (e) { ElMessage.error(e.message) } finally { loading.value = false }
}

function apply() {
  if (!selected.value) return
  emit('apply', selected.value)
  emit('update:modelValue', false)
}

function startSave() {
  draft.value = { name: '', roleTag: '', isPublic: false }
  mode.value = 'save'
}

async function saveTemplate() {
  busy.value = true
  try {
    const t = await fde.okr27.createTemplate({ kind: props.kind, name: draft.value.name.trim(), roleTag: draft.value.roleTag.trim() || null, isPublic: !!draft.value.isPublic, content: props.saveContent })
    ElMessage.success($t('okr27.tpl.save_ok', { p0: t.name }))
    await load()
    selectedId.value = t.id
  } catch (e) { ElMessage.error(e.message) } finally { busy.value = false }
}

async function rename(t) {
  let name
  try {
    ({ value: name } = await ElMessageBox.prompt($t('okr27.tpl.rename_prompt'), $t('okr27.tpl.rename'), { inputValue: t.name, inputPattern: /\S/, confirmButtonText: $t('okr27.save'), cancelButtonText: $t('okr27.cancel') }))
  } catch { return }
  try {
    await fde.okr27.updateTemplate(t.id, { name: String(name).trim() })
    ElMessage.success($t('okr27.tpl.renamed'))
    await load()
  } catch (e) { ElMessage.error(e.message) }
}

async function remove(t) {
  try {
    await ElMessageBox.confirm($t('okr27.tpl.delete_confirm', { p0: t.name }), $t('okr27.tpl.delete'), { type: 'warning', confirmButtonText: $t('okr27.tpl.delete'), cancelButtonText: $t('okr27.cancel') })
  } catch { return }
  try {
    await fde.okr27.deleteTemplate(t.id)
    ElMessage.success($t('okr27.tpl.deleted'))
    selectedId.value = ''
    await load()
  } catch (e) { ElMessage.error(e.message) }
}

defineExpose({ data, selectedId, selected, mode, draft, load, apply, startSave, saveTemplate })
</script>

<style scoped>
.tp { min-height: 200px; }
.tp-pick { display: grid; grid-template-columns: 240px 1fr; gap: 12px; }
.tp-pick.is-mobile { grid-template-columns: 1fr; }
.tp-list { display: flex; flex-direction: column; gap: 10px; max-height: 420px; overflow-y: auto; }
.tp-pick.is-mobile .tp-list { max-height: none; }
.tp-group-h { margin: 0 0 4px; font-size: 12px; color: var(--el-text-color-secondary); font-weight: 500; }
.tp-item { width: 100%; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; text-align: left; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-bg-color); padding: 8px 10px; margin-bottom: 6px; cursor: pointer; min-height: 44px; font-family: inherit; }
.tp-item.is-on { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
.tp-item-name { font-size: 13px; color: var(--el-text-color-primary); word-break: break-word; }
.tp-item-sub { font-size: 12px; color: var(--el-text-color-secondary); }
.tp-detail { border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 10px 12px; min-width: 0; }
.tp-detail-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tp-detail-acts { margin-left: auto; display: inline-flex; gap: 8px; }
.tp-link { border: none; background: transparent; color: var(--el-color-primary); cursor: pointer; font-size: 13px; padding: 4px 0; font-family: inherit; }
.tp-link.is-danger { color: var(--el-color-danger); }
.tp-preview { list-style: none; margin: 8px 0 0; padding: 0; font-size: 13px; display: flex; flex-direction: column; gap: 4px; }
.tp-preview li { word-break: break-word; }
.tp-preview .is-O { font-weight: 600; margin-top: 4px; }
.tp-preview .is-KR { padding-left: 14px; color: var(--el-text-color-regular); }
.tp-note { margin: 10px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
.tp-save .tp-note { margin: 0 0 8px; }
.tp-empty { color: var(--el-text-color-secondary); font-size: 13px; text-align: center; padding: 24px 0; margin: 0; }
.tp-dim { color: var(--el-text-color-secondary); font-size: 12px; }
.tp-save { display: flex; flex-direction: column; gap: 10px; }
.tp-field { display: flex; flex-direction: column; gap: 4px; font-size: 13px; }
.tp-field > span { color: var(--el-text-color-secondary); font-size: 12px; }
.tp-foot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tp-foot :deep(.el-button + .el-button) { margin-left: 0; }
.tp-grow { flex: 1; }
@media (max-width: 767px) {
  .tp-foot :deep(.el-button) { min-height: 44px; flex: 1; }
  .tp-save-wrap { flex-basis: 100%; display: flex; }
  .tp-save-wrap :deep(.el-button) { flex: 1; }
  .tp-grow { display: none; }
}
</style>
