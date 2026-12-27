<template>
  <!-- 0.8.10「+ 添加条目」(OKR-07): 5 个页签(我的功能 / 需求池 / 我的项目 / 事务类 / 我的 KR)+ 搜索 + 多选。
       已在本周规划(或已在编辑表单)里的行置灰并提示「已在规划中」(后端同样 409)。数据范围以后端为准 -->
  <el-dialog
    :model-value="modelValue" :title="$t('okr27.week.pick_title')" :width="mobile ? '100%' : '720px'" :fullscreen="mobile"
    append-to-body class="okr27-pick" data-test="okr27-pick" @update:model-value="v => $emit('update:modelValue', v)" @open="onOpen"
  >
    <el-input
      v-model="q" :placeholder="$t('okr27.week.pick_search')" clearable class="pk-search" data-test="okr27-pick-search"
      @input="onSearch" @clear="load"
    />
    <el-radio-group :model-value="tab" class="pk-tabs" data-test="okr27-pick-tabs" @update:model-value="setTab">
      <el-radio-button v-for="t in CANDIDATE_TABS" :key="t" :value="t" :data-test="`okr27-pick-tab-${t}`">{{ $t(`okr27.week.tab.${t}`) }}</el-radio-button>
    </el-radio-group>

    <div v-loading="loading" class="pk-body" data-test="okr27-pick-body">
      <p v-if="error" class="pk-error" role="alert">{{ error }}</p>
      <p v-else-if="!loading && !rows.length" class="pk-empty" data-test="okr27-pick-empty">{{ emptyText }}</p>

      <!-- 我的功能 -->
      <ul v-if="tab === 'tasks'" class="pk-list">
        <li v-for="r in rows" :key="r.taskId"><PickRow :row="r" :sel="isSel(r)" :disabled="isOff(r)" @toggle="toggle(r)" /></li>
      </ul>

      <!-- 需求池: 整份挑 / 展开挑功能 -->
      <ul v-else-if="tab === 'pool'" class="pk-list">
        <li v-for="d in rows" :key="d.requirementDocId" class="pk-group">
          <PickRow :row="d" :sel="isSel(d)" :disabled="isOff(d)" doc @toggle="toggle(d)" />
          <button v-if="d.tasks.length" type="button" class="pk-expand" :data-test="`okr27-pick-expand-${d.requirementDocId}`" @click="flip(d.requirementDocId)">
            {{ open.has(d.requirementDocId) ? '▾' : '▸' }} {{ $t('okr27.week.pick_expand', { p0: d.tasks.length }) }}
          </button>
          <ul v-if="open.has(d.requirementDocId)" class="pk-sub">
            <li v-for="r in d.tasks" :key="r.taskId"><PickRow :row="r" :sel="isSel(r)" :disabled="isOff(r)" @toggle="toggle(r)" /></li>
          </ul>
        </li>
      </ul>

      <!-- 我的项目 -->
      <ul v-else-if="tab === 'projects'" class="pk-list">
        <li v-for="p in rows" :key="p.project.id" class="pk-group">
          <button type="button" class="pk-expand pk-proj" :data-test="`okr27-pick-project-${p.project.id}`" @click="flip(p.project.id)">
            {{ open.has(p.project.id) ? '▾' : '▸' }} <b>{{ p.project.name }}</b> <small>{{ $t('okr27.week.pick_expand', { p0: p.tasks.length }) }}</small>
          </button>
          <ul v-if="open.has(p.project.id)" class="pk-sub">
            <li v-for="r in p.tasks" :key="r.taskId"><PickRow :row="r" :sel="isSel(r)" :disabled="isOff(r)" @toggle="toggle(r)" /></li>
            <li v-if="!p.tasks.length" class="pk-empty-sub">{{ $t('okr27.week.pick_no_tasks') }}</li>
          </ul>
        </li>
      </ul>

      <!-- 事务类 -->
      <ul v-else-if="tab === 'chores'" class="pk-list">
        <li v-for="r in rows" :key="r.workCategory">
          <label class="pk-row" :class="{ 'is-sel': isSel(r) }" :data-test="`okr27-pick-chore-${r.workCategory}`">
            <el-checkbox :model-value="isSel(r)" @change="toggle(r)" />
            <span class="pk-main"><b>{{ $t(`okr27.week.category.${r.workCategory}`) }}</b><small>{{ $t('okr27.week.kind.CHORE') }}</small></span>
          </label>
        </li>
      </ul>

      <!-- 我的 KR: 按 KR 反查已挂的功能 -->
      <ul v-else-if="tab === 'krs'" class="pk-list">
        <li v-for="g in rows" :key="g.kr.id" class="pk-group">
          <div class="pk-kr"><el-tag size="small" effect="plain">{{ $t(`okr27.week.kr_${g.kr.level === 'MONTH' ? 'month' : 'quarter'}`) }}</el-tag> {{ g.kr.objectiveTitle }} › {{ g.kr.title }}</div>
          <ul class="pk-sub">
            <li v-for="r in g.tasks" :key="r.taskId"><PickRow :row="r" :sel="isSel(r)" :disabled="isOff(r)" @toggle="toggle(r)" /></li>
            <li v-if="!g.tasks.length" class="pk-empty-sub">{{ $t('okr27.week.pick_kr_none') }}</li>
          </ul>
        </li>
      </ul>
    </div>

    <template #footer>
      <div class="pk-foot">
        <span class="pk-count" data-test="okr27-pick-count">{{ $t('okr27.week.pick_selected', { p0: picked.size }) }}</span>
        <el-button @click="$emit('update:modelValue', false)">{{ $t('okr27.cancel') }}</el-button>
        <el-button type="primary" :disabled="!picked.size" data-test="okr27-pick-add" @click="add">{{ $t('okr27.week.pick_add') }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, defineComponent, h, ref } from 'vue'
import { ElCheckbox, ElTooltip } from 'element-plus'
import 'element-plus/es/components/checkbox/style/css' // 0.8.17 render 函数里用的组件, 插件引不到样式, 手动引
import 'element-plus/es/components/tooltip/style/css' // 0.8.17 render 函数里用的组件, 插件引不到样式, 手动引
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { CANDIDATE_TABS, candidateKey, inForm } from '@/views/okr/okr27Week.js'

const props = defineProps({
  modelValue: Boolean,
  week: { type: String, required: true },
  form: { type: Object, required: true },
  mobile: Boolean
})
const emit = defineEmits(['update:modelValue', 'add'])

// 一行: 勾选框 + 「项目 · RD-xxxx 第 N 条 · 功能名 · 状态 · 计划起止」; 已在规划里置灰 + 提示
const PickRow = defineComponent({
  props: { row: Object, sel: Boolean, disabled: Boolean, doc: Boolean },
  emits: ['toggle'],
  setup(p, { emit: e }) {
    return () => {
      const r = p.row
      const meta = p.doc
        ? [r.project?.name, r.launchAt ? `${$t('okr27.week.launch_at')} ${r.launchAt}` : null].filter(Boolean)
        : [r.project?.name, r.doc?.docNo ? (r.docItemNo ? `${r.doc.docNo} #${r.docItemNo}` : r.doc.docNo) : null, r.status ? $t(`okr27.week.task_status.${r.status}`) : null, (r.plannedStartAt || r.plannedEndAt) ? `${r.plannedStartAt || '?'} ~ ${r.plannedEndAt || '?'}` : null].filter(Boolean)
      const body = h('label', { class: ['pk-row', { 'is-sel': p.sel, 'is-off': p.disabled }], 'data-test': p.doc ? `okr27-pick-doc-${r.requirementDocId}` : `okr27-pick-task-${r.taskId}` }, [
        h(ElCheckbox, { modelValue: p.sel || p.disabled, disabled: p.disabled, onChange: () => e('toggle') }),
        h('span', { class: 'pk-main' }, [
          h('b', null, p.doc ? `${r.docNo ? r.docNo + ' ' : ''}${r.title}` : r.title),
          h('small', null, meta.join(' · ')),
          p.disabled ? h('em', { class: 'pk-in' }, $t('okr27.week.in_plan')) : null
        ])
      ])
      return p.disabled ? h(ElTooltip, { content: $t('okr27.week.in_plan'), placement: 'top' }, () => body) : body
    }
  }
})

const tab = ref('tasks')
const q = ref('')
const rows = ref([])
const loading = ref(false)
const error = ref('')
const open = ref(new Set())
const picked = ref(new Map())
let timer = null

const emptyText = computed(() => {
  if (q.value) return $t('okr27.week.pick_empty_search')
  return $t(`okr27.week.pick_empty.${tab.value}`)
})

function isOff(r) { return !!r.inPlan || inForm(props.form, r) }
function isSel(r) { return picked.value.has(candidateKey(r)) }
function toggle(r) {
  if (isOff(r)) return
  const k = candidateKey(r)
  const m = new Map(picked.value)
  if (m.has(k)) m.delete(k)
  else m.set(k, r)
  picked.value = m
}
function flip(id) {
  const s = new Set(open.value)
  if (s.has(id)) s.delete(id)
  else s.add(id)
  open.value = s
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const r = await fde.okr27.candidates({ week: props.week, tab: tab.value, q: q.value || undefined })
    rows.value = r?.rows || []
    // 项目 / 需求池只有一组时直接展开
    if (['projects', 'pool'].includes(tab.value) && rows.value.length === 1) {
      open.value = new Set([tab.value === 'projects' ? rows.value[0].project.id : rows.value[0].requirementDocId])
    }
  } catch (e) {
    rows.value = []
    error.value = e.message
  } finally { loading.value = false }
}

function setTab(t) {
  tab.value = t
  open.value = new Set()
  load()
}
function onSearch() {
  clearTimeout(timer)
  timer = setTimeout(load, 300)
}
function onOpen() {
  picked.value = new Map()
  q.value = ''
  load()
}
function add() {
  emit('add', [...picked.value.values()])
  emit('update:modelValue', false)
}
</script>

<style scoped>
.pk-search { margin-bottom: 10px; }
.pk-tabs { margin-bottom: 10px; display: flex; flex-wrap: wrap; }
.pk-body { min-height: 220px; max-height: 56vh; overflow-y: auto; }
.pk-list, .pk-sub { list-style: none; margin: 0; padding: 0; }
.pk-sub { padding-left: 20px; }
.pk-group { border-bottom: 1px solid var(--el-border-color-lighter); padding: 4px 0; }
.pk-expand { border: none; background: transparent; color: var(--el-color-primary); cursor: pointer; font-size: 13px; padding: 6px 0; min-height: 32px; text-align: left; }
.pk-proj { color: var(--el-text-color-primary); width: 100%; }
.pk-proj small { color: var(--el-text-color-secondary); margin-left: 6px; }
.pk-kr { font-size: 13px; padding: 8px 0 4px; word-break: break-word; }
.pk-empty, .pk-error, .pk-empty-sub { color: var(--el-text-color-secondary); font-size: 13px; padding: 16px 0; text-align: center; }
.pk-empty-sub { padding: 6px 0; text-align: left; }
.pk-error { color: var(--el-color-danger); }
.pk-foot { display: flex; align-items: center; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
.pk-count { margin-right: auto; font-size: 13px; color: var(--el-text-color-secondary); }
:deep(.pk-row) { display: flex; align-items: flex-start; gap: 8px; padding: 8px 4px; border-radius: 6px; cursor: pointer; min-height: 44px; box-sizing: border-box; }
:deep(.pk-row.is-sel) { background: var(--el-color-primary-light-9); }
:deep(.pk-row.is-off) { opacity: .55; cursor: not-allowed; }
:deep(.pk-main) { display: flex; flex-direction: column; min-width: 0; gap: 2px; }
:deep(.pk-main b) { font-weight: 500; font-size: 14px; word-break: break-word; }
:deep(.pk-main small) { font-size: 12px; color: var(--el-text-color-secondary); word-break: break-word; }
:deep(.pk-in) { font-size: 12px; color: var(--el-color-warning-dark-2); font-style: normal; }
@media (max-width: 640px) {
  .pk-body { max-height: none; }
  .pk-foot :deep(.el-button) { min-height: 44px; flex: 1; margin-left: 0; }
  .pk-count { width: 100%; }
}
</style>
