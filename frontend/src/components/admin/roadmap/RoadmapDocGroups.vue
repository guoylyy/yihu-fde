<template>
  <!-- 0.7.6 规划页未选文档: 本项目全部功能按需求文档分段(可折叠), 手工创建归一段; 点卡片开功能弹窗 -->
  <div class="rmg fde-doc-scope" data-test="rm-groups">
    <div class="rmg-bar">
      <span data-test="rm-groups-total">{{ $t('roadmapDocGroups.summary', { n: total, g: groups.length }) }}</span>
      <el-button v-if="groups.length > 1" link size="small" type="primary" data-test="rm-groups-toggle" @click="toggleAll">{{ allOpen ? $t('roadmapDocGroups.collapse_all') : $t('roadmapDocGroups.expand_all') }}</el-button>
    </div>
    <el-collapse v-if="groups.length" v-model="open" class="rmg-collapse">
      <el-collapse-item v-for="g in groups" :key="g.key" :name="g.key" :data-test="`rm-group-${g.key}`">
        <template #title>
          <div class="rmg-head">
            <span v-if="g.doc" class="doc-badge" :class="docBadge(g.doc.status).cls">{{ $t(docBadge(g.doc.status).key) }}</span>
            <span class="rmg-name" :class="{ muted: !g.doc }" :title="groupName(g)">{{ groupName(g) }}</span>
            <span class="rmg-count" :data-test="`rm-group-count-${g.key}`">{{ $t('roadmapDocRail.n_functions', { n: g.total }) }}</span>
            <span class="rmg-done">{{ $t('roadmapDocGroups.done', { d: g.done, n: g.total }) }}</span>
            <el-button v-if="g.kind !== 'orphan'" link size="small" type="primary" class="rmg-only" :data-test="`rm-group-only-${g.key}`" @click.stop="$emit('pick', g.key)">{{ $t('roadmapDocGroups.only_this') }}</el-button>
          </div>
        </template>
        <div class="rmg-cards">
          <div
            v-for="n in g.nodes" :key="n.id" class="rmg-card" :class="`tone-${nodeTone(n)}`" role="button" tabindex="0"
            :title="n.title" data-test="rm-card" :data-id="n.id" @click="$emit('open-task', n.id)" @keydown.enter="$emit('open-task', n.id)"
          >
            <div class="rmg-card-head">
              <span class="rmg-no">{{ n.docItemNo || `#${n.id}` }}</span>
              <el-tag size="small" :type="STATUS_TYPES[n.status] || 'info'" effect="plain" class="rmg-tag">{{ STATUS_LABELS[n.status] || n.status }}</el-tag>
            </div>
            <div class="rmg-card-title">{{ n.title }}</div>
            <div class="rmg-card-foot">
              <!-- 0.7.9 点头像选人 / 点日期改时间, 不打开弹窗 -->
              <span class="rmg-who"><QuickAssignee :task="n" :project-id="quick?.projectId.value" @changed="quick?.changed()" /></span>
              <span v-if="n.blocked" class="bad">{{ $t('taskNode.blocked', { p0: n.blockedBy.length }) }}</span>
              <span v-else-if="n.ready" class="ok">{{ $t('common.ready') }}</span>
              <QuickDate :task="n" short class="rmg-due" @changed="quick?.changed()" />
            </div>
          </div>
        </div>
      </el-collapse-item>
    </el-collapse>
    <div v-else class="rmg-empty" data-test="rm-groups-empty">{{ $t('roadmapDocGroups.empty') }}</div>
  </div>
</template>

<script setup>
import { $t } from '@/i18n'
import { ref, computed, watch, inject } from 'vue'
import { STATUS_LABELS, STATUS_TYPES, nodeTone } from './roadmapUtils.js'
import { docBadge } from '@/utils/taskDocSource.js'
import QuickAssignee from '@/components/admin/quick/QuickAssignee.vue'   // 0.7.9
import QuickDate from '@/components/admin/quick/QuickDate.vue'
const quick = inject('rmQuick', null)
import '@/assets/doc-filter-popper.css'

const props = defineProps({
  groups: { type: Array, default: () => [] }   // groupNodesByDoc() 的结果
})
defineEmits(['open-task', 'pick'])

const total = computed(() => props.groups.reduce((s, g) => s + g.total, 0))
const open = ref([])
// 默认全展开; 新出现的段也展开(用户收起的保持收起)
let known = new Set()
watch(() => props.groups.map(g => g.key), keys => {
  const fresh = keys.filter(k => !known.has(k))
  known = new Set(keys)
  open.value = [...open.value.filter(k => known.has(k)), ...fresh]
}, { immediate: true })
const allOpen = computed(() => props.groups.every(g => open.value.includes(g.key)))
function toggleAll() { open.value = allOpen.value ? [] : props.groups.map(g => g.key) }
function groupName(g) {
  if (g.kind === 'manual') return $t('tasks.manual_created')
  if (g.kind === 'orphan') return $t('roadmapDocGroups.orphan')
  return g.doc.title
}
</script>

<style scoped>
.rmg { border: 1px solid #eae7e2; border-radius: 10px; background: #fafaf9; padding: 8px 12px 12px; min-height: 260px; }
.rmg-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; color: #78716c; padding: 2px 0 6px; }
.rmg-collapse { border: none; --el-collapse-header-bg-color: transparent; --el-collapse-content-bg-color: transparent; }
.rmg-collapse :deep(.el-collapse-item__header) { height: auto; min-height: 40px; line-height: 1.3; padding: 6px 0; }
.rmg-collapse :deep(.el-collapse-item__content) { padding-bottom: 10px; }
.rmg-head { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; padding-right: 8px; flex-wrap: wrap; }
.rmg-name { font-size: 13px; font-weight: 600; color: #1c1917; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; max-width: 100%; flex: 1 1 160px; }
.rmg-name.muted { color: #78716c; }
.rmg-count { font-size: 12px; color: #57534e; white-space: nowrap; }
.rmg-done { font-size: 12px; color: #a8a29e; white-space: nowrap; }
.rmg-only { margin-left: auto; }
.rmg-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 8px; }
.rmg-card { background: #fff; border: 1.5px solid #d6d3d1; border-radius: 10px; padding: 8px 10px; font-size: 12px; cursor: pointer; min-width: 0; transition: box-shadow .15s; }
.rmg-card:hover, .rmg-card:focus-visible { box-shadow: 0 4px 14px rgba(28,25,23,.12); outline: none; }
.rmg-card.tone-done { background: #f0f9f1; border-color: #7bc496; }
.rmg-card.tone-active { background: #fff7ed; border-color: #d2521e; }
.rmg-card.tone-blocked { border-color: #e24b4a; }
.rmg-card.tone-idle { border-style: dashed; }
.rmg-card-head { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; }
.rmg-no { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #78716c; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.rmg-tag { height: 18px; line-height: 16px; padding: 0 5px; font-size: 10px; margin-left: auto; }
.rmg-card-title { font-weight: 600; font-size: 13px; line-height: 1.35; color: #1c1917; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
.rmg-card-foot { display: flex; align-items: center; gap: 8px; margin-top: 6px; color: #78716c; font-size: 11px; }
.rmg-who { overflow: hidden; min-width: 0; display: inline-flex; }
.rmg-due { margin-left: auto; }
.rmg-empty { display: flex; align-items: center; justify-content: center; min-height: 220px; color: #a8a29e; font-size: 13px; text-align: center; padding: 0 20px; }
.muted { color: #c0c4cc; } .ok { color: #2e7d4f; font-weight: 600; } .bad { color: #b91c1c; font-weight: 600; }
@media (max-width: 520px) { .rmg-cards { grid-template-columns: 1fr; } }
</style>
