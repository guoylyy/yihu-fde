// 0.7.6 「按需求文档筛选」的唯一数据源: GET /tasks/filters
// 全局功能看板 / 项目功能看板 / 规划页左侧 / 规划页 ?doc= 深链 都走这里, 参数与返回结构完全相同:
//   带 projectId 只列本项目文档; 不带按用户可见范围; archived=true 时 count 只数归档的
import { ref, computed } from 'vue'
import { fde } from '@/api/index.js'

export function useDocFilters() {
  const docs = ref([])
  const manualCount = ref(0)
  const counts = ref({ approvedCount: 0, pendingCount: 0, emptyCount: 0, draftCount: 0, legacyCount: 0 })
  const otherProjectDocs = ref(null)   // 0.7.8 带 projectId 时: 同一可见口径下其他项目的文档份数(空态「你名下可见的文档 N 份」)
  const debug = ref(null)              // 0.7.8 { userRole, scope, visibleProjects, docsInScope, docsByOwnership }(?debug=1 时显示)
  const loaded = ref(false)
  const loading = ref(false)
  let seq = 0

  async function load({ projectId = '', archived = false, includeVoided = false } = {}) {
    const my = ++seq
    loading.value = true
    try {
      const params = {}
      if (projectId) params.projectId = String(projectId)
      if (archived) params.archived = 'true'
      if (includeVoided) params.includeVoided = '1'   // 0.7.7 已作废默认不列(规划页「显示已作废」)
      const r = await fde.tasks.filters(params)
      if (my !== seq) return   // 切项目时旧请求晚回来, 丢掉
      docs.value = r.requirementDocs || []
      manualCount.value = r.manualCount || 0
      otherProjectDocs.value = r.otherProjectDocs ?? null
      debug.value = r.debug || null
      counts.value = {
        approvedCount: r.approvedCount || 0, pendingCount: r.pendingCount || 0, emptyCount: r.emptyCount || 0,
        draftCount: r.draftCount || 0, legacyCount: r.legacyCount || 0
      }
      loaded.value = true
    } catch { /* 筛选项拉不到不挡页面 */ } finally { if (my === seq) loading.value = false }
  }

  /** 下拉顶部汇总(tasks.filter_reqdoc_summary 的参数) */
  const summary = computed(() => ({
    total: docs.value.length, approved: counts.value.approvedCount, pending: counts.value.pendingCount, empty: counts.value.emptyCount
  }))

  return { docs, manualCount, otherProjectDocs, debug, counts, summary, loaded, loading, load }
}
