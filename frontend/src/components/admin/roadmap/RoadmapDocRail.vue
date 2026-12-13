<template>
  <!-- 0.7.6 规划页左侧: 本项目需求文档列表(替代里程碑轨)
       数据源 = GET /tasks/filters?projectId=(与全局 / 项目看板同一接口, 含 0 功能文档), 由 RoadmapView 传入;
       排序: 已批准在前 → 批准日期倒序 → 草稿垫底; 搜索按标题前端过滤; 「+ 新建需求文档」就地弹上传框 -->
  <div ref="rootEl" class="rdr fde-doc-scope" data-test="rm-docrail">
    <div class="rdr-head">
      <span class="rdr-title">{{ $t('roadmapDocRail.title') }}<em class="rdr-num" data-test="rm-docrail-total">{{ docs.length }}</em></span>
      <el-button v-if="canCreate" size="small" type="primary" plain class="rdr-new" data-test="rm-docrail-new" @click="createOpen = true">{{ $t('roadmapDocRail.new') }}</el-button>
    </div>
    <el-input v-if="docs.length > 3" v-model="keyword" size="small" clearable :prefix-icon="Search" :placeholder="$t('roadmapDocRail.search_ph')" class="rdr-search" data-test="rm-docrail-search" />

    <div class="rdr-list">
      <div class="rdr-item rdr-all" :class="{ active: modelValue === '' }" data-test="rm-docrail-all" @click="pick('')">
        <div class="rdr-name">{{ $t('roadmapDocRail.all') }}</div>
        <div class="rdr-sub"><span data-test="rm-docrail-all-count">{{ $t('roadmapDocRail.n_functions', { n: total }) }}</span><span>{{ $t('roadmapDocRail.grouped') }}</span></div>
      </div>

      <div
        v-for="d in visible" :key="d.id" class="rdr-item" :class="{ active: modelValue === String(d.id), 'is-empty': !d.count, 'is-voided': d.status === 'VOIDED' }"
        :title="docLabel(d)" :data-test="`rm-docrail-${d.id}`" @click="pick(String(d.id))"
      >
        <div class="rdr-row1">
          <span class="doc-badge" :class="docBadge(d.status).cls" data-test="rm-docrail-badge">{{ $t(docBadge(d.status).key) }}</span>
          <span class="rdr-name">{{ d.title }}</span>
        </div>
        <div class="rdr-sub">
          <span class="rdr-count" :data-test="`rm-docrail-count-${d.id}`">{{ $t('roadmapDocRail.n_functions', { n: d.count }) }}</span>
          <span v-if="d.approvedAt" class="rdr-date" data-test="rm-docrail-date">{{ $t('roadmapDocRail.approved_on', { d: shortDate(d.approvedAt) }) }}</span>
          <span v-else-if="d.docNo" class="rdr-date rd-mono">{{ d.docNo }}</span>
        </div>
      </div>

      <div v-if="manualCount" class="rdr-item rdr-manual" :class="{ active: modelValue === 'none' }" data-test="rm-docrail-none" @click="pick('none')">
        <div class="rdr-name">{{ $t('tasks.manual_created') }}</div>
        <div class="rdr-sub"><span data-test="rm-docrail-count-none">{{ $t('roadmapDocRail.n_functions', { n: manualCount }) }}</span></div>
      </div>

      <div v-if="loaded && !docs.length" class="rdr-empty" data-test="rm-docrail-empty">{{ $t('roadmapDocRail.empty') }}</div>
      <div v-else-if="keyword && !visible.length" class="rdr-empty">{{ $t('roadmapDocRail.no_match', { k: keyword.trim() }) }}</div>
    </div>
    <!-- 0.7.7 已作废的文档默认不列 -->
    <el-checkbox
      :model-value="showVoided" size="small" class="rdr-voided" data-test="rm-docrail-show-voided"
      @update:model-value="v => emit('update:showVoided', !!v)"
    >{{ $t('roadmapDocRail.show_voided') }}</el-checkbox>

    <ReqDocEditorDialog
      v-if="canCreate" v-model="createOpen" :projects="project ? [project] : []" :default-project-id="String(projectId)"
      @created="onCreated"
    />
  </div>
</template>

<script setup>
import { $t } from '@/i18n'
import { ref, computed, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Search } from '@element-plus/icons-vue'
import ReqDocEditorDialog from '@/views/admin/reqdocs/ReqDocEditorDialog.vue'
import { docLabel, docBadge } from '@/utils/taskDocSource.js'
import '@/assets/doc-filter-popper.css'
import { sortRailDocs, filterRailDocs, railTotal } from '@/utils/planByDoc.js'

const props = defineProps({
  modelValue: { type: String, default: '' },          // '' 全部 / 'none' 手工创建 / 文档 id
  docs: { type: Array, default: () => [] },            // GET /tasks/filters?projectId= 的 requirementDocs
  manualCount: { type: Number, default: 0 },
  loaded: { type: Boolean, default: false },
  projectId: { type: [String, Number], required: true },
  project: { type: Object, default: null },            // { id, code, name } 给上传框的项目下拉
  canCreate: { type: Boolean, default: false },
  showVoided: { type: Boolean, default: false }        // 0.7.7 是否列出已作废的文档
})
const emit = defineEmits(['update:modelValue', 'created', 'update:showVoided'])

const keyword = ref('')
const createOpen = ref(false)
const sorted = computed(() => sortRailDocs(props.docs))
const visible = computed(() => filterRailDocs(sorted.value, keyword.value))
const total = computed(() => railTotal(props.docs, props.manualCount))

function pick(v) { emit('update:modelValue', v) }
// 选中项(如刚上传的草稿, 排在末尾)滚进左侧列表可视区: 只滚列表自己的滚动容器, 不动整页
const rootEl = ref(null)
function revealActive() {
  const root = rootEl.value
  const el = root?.querySelector('.rdr-item.active')
  if (!el) return
  let sc = root.parentElement
  while (sc && sc !== document.body && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement
  if (!sc || sc === document.body || sc === document.documentElement) return
  const er = el.getBoundingClientRect(), sr = sc.getBoundingClientRect()
  if (er.top < sr.top) sc.scrollTop -= sr.top - er.top + 8
  else if (er.bottom > sr.bottom) sc.scrollTop += er.bottom - sr.bottom + 8
}
watch(() => [props.modelValue, visible.value.length], revealActive, { flush: 'post' })
function shortDate(v) { const s = String(v || ''); return s.length >= 10 ? s.slice(5, 10) : s }
function onCreated(data) {
  if (data.docType === 'DOCX' || data.docType === 'PDF') ElMessage.success({ message: $t('reqdoc.converted'), duration: 5000 })
  else ElMessage.success($t('reqdoc.created', { no: data.docNo }))
  keyword.value = ''
  emit('created', data)
}
</script>

<style scoped>
.rdr { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.rdr-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
.rdr-title { font-size: 13px; font-weight: 600; color: #1c1917; white-space: nowrap; }
.rdr-num { font-style: normal; margin-left: 6px; font-size: 11px; color: #8f8a82; background: #f1efec; border-radius: 9px; padding: 0 6px; }
.rdr-new { margin-left: auto; }
.rdr-list { display: flex; flex-direction: column; gap: 4px; }
.rdr-item { padding: 7px 9px; border-radius: 8px; border: 1px solid transparent; cursor: pointer; background: #fff; transition: border-color .15s, background .15s; min-width: 0; }
.rdr-item:hover { border-color: #eae7e2; }
.rdr-item.active { background: #fff7ed; border-color: #f5c9b3; }
.rdr-row1 { display: flex; align-items: center; gap: 6px; min-width: 0; }
.rdr-name { font-size: 13px; font-weight: 600; color: #1c1917; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; }
.rdr-item.is-empty .rdr-name { color: #78716c; font-weight: 500; }
.rdr-sub { display: flex; align-items: center; gap: 6px; margin-top: 3px; font-size: 11px; color: #78716c; }
.rdr-count { white-space: nowrap; }
.rdr-item.is-empty .rdr-count { color: #b5b0a8; }
.rdr-date { margin-left: auto; white-space: nowrap; color: #a8a29e; }
.rdr-all .rdr-sub span + span { color: #a8a29e; }
.rdr-all .rdr-sub span + span::before { content: '· '; }
.rdr-manual { border-style: dashed; border-color: #eae7e2; }
.rdr-manual .rdr-name { color: #78716c; font-weight: 500; }
.rdr-empty { font-size: 12px; color: #a8a29e; padding: 8px 4px; line-height: 1.6; }
.rdr-voided { margin-top: 2px; color: #78716c; }
.rdr-item.is-voided .rdr-name { color: #a8a29e; text-decoration: line-through; font-weight: 500; }
.rd-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
</style>
