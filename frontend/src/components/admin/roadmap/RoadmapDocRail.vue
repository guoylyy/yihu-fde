<template>
  <!-- 0.7.6 规划页左侧: 本项目需求文档列表(替代里程碑轨)
       数据源 = GET /tasks/filters?projectId=(与全局 / 项目看板同一接口, 含 0 功能文档), 由 RoadmapView 传入;
       排序: 已批准在前 → 批准日期倒序 → 草稿垫底; 搜索按标题前端过滤; 「+ 新建需求文档」就地弹上传框
       0.7.8: 顶部(含「+ 新建」)吸顶常驻; 「全部功能」= 各文档 count 之和 + 手工创建(不是文档列表);
       0 份文档时空态 = 「本项目还没有需求文档」+ 上传 + 「你名下可见的文档 N 份(其他项目)」+ 跳全部需求文档; ?debug=1 时底部显示 scope 诊断行 -->
  <div ref="rootEl" class="rdr fde-doc-scope" data-test="rm-docrail">
    <div class="rdr-head" data-test="rm-docrail-head">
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

      <div v-if="loaded && !docs.length" class="rdr-empty-box" data-test="rm-docrail-empty">
        <p class="rdr-empty-title">{{ $t('roadmapDocRail.empty_title') }}</p>
        <el-button v-if="canCreate" size="small" type="primary" data-test="rm-docrail-empty-upload" @click="createOpen = true">{{ $t('roadmapDocRail.upload') }}</el-button>
        <p v-if="otherProjectDocs != null" class="rdr-empty-other" data-test="rm-docrail-other">{{ $t('roadmapDocRail.other_docs', { n: otherProjectDocs }) }}</p>
        <router-link v-if="otherProjectDocs > 0" to="/admin/requirement-docs" class="rdr-empty-link" data-test="rm-docrail-view-all">{{ $t('roadmapDocRail.view_all_docs') }} →</router-link>
        <p v-if="!everHadDocs" class="rdr-ui-ver" data-test="rm-docrail-ui-version">{{ $t('roadmapDocRail.ui_version', { v: uiVersion }) }}</p>
      </div>
      <div v-else-if="keyword && !visible.length" class="rdr-empty">{{ $t('roadmapDocRail.no_match', { k: keyword.trim() }) }}</div>
    </div>
    <!-- 0.7.7 已作废的文档默认不列 -->
    <el-checkbox
      :model-value="showVoided" size="small" class="rdr-voided" data-test="rm-docrail-show-voided"
      @update:model-value="v => emit('update:showVoided', !!v)"
    >{{ $t('roadmapDocRail.show_voided') }}</el-checkbox>
    <!-- 0.7.8 诊断: 只有地址带 ?debug=1 才显示(普通用户看不到) -->
    <div v-if="showDebug && debug" class="rdr-debug" data-test="rm-docrail-debug">{{ debugLine(debug) }}</div>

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
import { sortRailDocs, filterRailDocs, railTotal, railDebugLine } from '@/utils/planByDoc.js'
import { BUILD_VERSION, getVersion } from '@/api/edition.js'

const props = defineProps({
  modelValue: { type: String, default: '' },          // '' 全部 / 'none' 手工创建 / 文档 id
  docs: { type: Array, default: () => [] },            // GET /tasks/filters?projectId= 的 requirementDocs
  manualCount: { type: Number, default: 0 },
  loaded: { type: Boolean, default: false },
  projectId: { type: [String, Number], required: true },
  project: { type: Object, default: null },            // { id, code, name } 给上传框的项目下拉
  canCreate: { type: Boolean, default: false },
  showVoided: { type: Boolean, default: false },       // 0.7.7 是否列出已作废的文档
  otherProjectDocs: { type: Number, default: null },    // 0.7.8 空态「你名下可见的文档 N 份(其他项目)」, 与接口 otherProjectDocs 同一个数
  debug: { type: Object, default: null },              // 0.7.8 接口 debug 字段
  showDebug: { type: Boolean, default: false }         // 0.7.8 地址带 ?debug=1
})
const emit = defineEmits(['update:modelValue', 'created', 'update:showVoided'])

const keyword = ref('')
const createOpen = ref(false)
const sorted = computed(() => sortRailDocs(props.docs))
const visible = computed(() => filterRailDocs(sorted.value, keyword.value))
const total = computed(() => railTotal(props.docs, props.manualCount))
// 0.7.8 「界面版本」小字只在首次加载就为空时给(用来判断是不是旧页面); 出现过文档后不再显示
const uiVersion = BUILD_VERSION || getVersion()
const everHadDocs = ref(false)
watch(() => props.docs.length, n => { if (n) everHadDocs.value = true }, { immediate: true })
const debugLine = d => railDebugLine(d)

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
.rdr-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; position: sticky; top: -8px; z-index: 2; background: #fafaf9; margin: -8px -8px 0; padding: 8px 8px 4px; }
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
.rdr-empty-box { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 10px 6px; font-size: 12px; color: #78716c; line-height: 1.6; }
.rdr-empty-box p { margin: 0; }
.rdr-empty-title { font-size: 13px; font-weight: 600; color: #57534e; }
.rdr-empty-other { color: #78716c; }
.rdr-empty-link { color: var(--el-color-primary); text-decoration: none; }
.rdr-ui-ver { font-size: 11px; color: #b5b0a8; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.rdr-debug { font-size: 11px; color: #78716c; background: #f5f5f4; border: 1px dashed #d6d3d1; border-radius: 6px; padding: 4px 6px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; word-break: break-all; }
.rdr-voided { margin-top: 2px; color: #78716c; }
.rdr-item.is-voided .rdr-name { color: #a8a29e; text-decoration: line-through; font-weight: 500; }
.rd-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
</style>
