// 0.7.4 功能 ↔ 需求文档 双向可见: 列表「来源文档」列 / 看板「需求文档」筛选 / 功能详情来源行 共用的纯函数
// (不依赖 i18n / 路由, 方便单测)

/** URL ?doc=408,527 ↔ 选中的文档 id 数组(字符串, 去重, 只认数字和 none) */
export function parseDocQuery(raw) {
  const parts = (Array.isArray(raw) ? raw.join(',') : String(raw ?? '')).split(',').map(s => s.trim())
  return [...new Set(parts.filter(s => /^\d+$/.test(s) || s === 'none'))]
}
export function docQueryValue(ids) {
  return (ids || []).map(String).filter(Boolean).join(',')
}

/** 文档在下拉 / 列 里的显示名: RD-0002 装箱系统 需求文档 v1(没有编号只显示标题) */
export function docLabel(doc) {
  if (!doc) return ''
  return [doc.docNo, doc.title].filter(Boolean).join(' ')
}

/**
 * 看板下拉的选项: 选了项目时只列该项目的文档; 已选中的始终保留(否则 el-select 会显示裸 id)
 * docs: GET /tasks/filters 的 requirementDocs(已按 count 降序)
 */
export function docFilterOptions(docs, { projectId, selected = [] } = {}) {
  const sel = new Set((selected || []).map(String))
  return (docs || []).filter(d => !projectId || String(d.projectId) === String(projectId) || sel.has(String(d.id)))
}

/** 跳文档详情并高亮这条功能 */
export function docLinkOf(docId, taskId) {
  return { path: `/admin/requirement-docs/${docId}`, query: taskId != null ? { fn: String(taskId) } : {} }
}

/** 原文摘录: 表格行去掉首尾竖线、单元格之间留「 | 」; 列表项去掉列表符号; 其余原样 */
export function excerptText(text) {
  const s = String(text || '').trim()
  if (/^\|/.test(s)) {
    return s.replace(/^\|/, '').replace(/\|\s*$/, '').split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').replace(/<br\s*\/?>/gi, ' ').trim()).filter(Boolean).join(' | ')
  }
  return s.replace(/^([-*+]|\d{1,3}[.)])\s+/, '')
}

/** 筛选是否生效(给手机端折叠按钮显示「已筛选 N 项」) */
export function activeFilterCount(values) {
  return (values || []).filter(v => (Array.isArray(v) ? v.length > 0 : !!v)).length
}

// ---------------- 0.7.5 0 条功能的文档也进下拉 ----------------

/** 下拉里的文档状态徽标: 已批准(绿) / 待审批(黄) / 草稿(灰) / 历史(浅灰) / 已驳回(红); 文案 key 在 tasks.doc_badge.* */
const DOC_BADGE = { APPROVED: 'approved', PENDING_REVIEW: 'pending', DRAFT: 'draft', LEGACY: 'legacy', REJECTED: 'rejected', VOIDED: 'voided' }
export function docBadge(status) {
  const k = DOC_BADGE[status] || 'draft'
  return { key: `tasks.doc_badge.${k}`, cls: `doc-badge--${k}` }
}

/** 0 条功能(置灰但可选) */
export function isEmptyDoc(doc) {
  return !!doc && !doc.count
}

/**
 * 选中的文档全都是 0 条功能时, 返回要引导去拆解的那份文档(选了多份取第一份); 否则 null。
 * 选了「手工创建」或任何一份有功能的文档 → null(列表空是别的筛选造成的, 不该引导去拆解)
 * selected: 选中的 id(字符串); docs: GET /tasks/filters 的 requirementDocs
 */
export function emptyDocGuide(selected, docs) {
  const sel = (selected || []).map(String)
  if (!sel.length || sel.includes('none')) return null
  const byId = new Map((docs || []).map(d => [String(d.id), d]))
  const picked = sel.map(id => byId.get(id))
  if (picked.some(d => !d || d.count)) return null
  return picked[0]
}

// ---------------- 0.7.7 来源文档已作废 ----------------
/**
 * 功能的来源文档被作废(DETACH)后解除了绑定: 返回 {docId, docNo, title} 供灰标「来源文档已作废 · RD-0003」与悬浮全名; 否则 null。
 * t: GET /tasks 列表项 / 详情(fromVoidedDoc + detachedDoc)
 */
export function voidedSource(t) {
  if (!t || !t.fromVoidedDoc || t.requirementDoc) return null
  const d = t.detachedDoc || {}
  return { docId: d.id ?? null, docNo: d.docNo || null, title: d.title || null }
}

/**
 * 0.8.1 从需求文档来的功能没写交互要求(入库时豁免 / 0.8.1 之前的老数据) → 列表 / 卡片在来源文档旁显示「交互待补」小标。
 * 手工创建(不挂文档)的功能不提示
 */
export function interactionMissing(t) {
  if (!t || !(t.requirementDocId || t.requirementDoc)) return false
  return !String(t.interactionRequirement ?? t.interaction ?? '').trim()
}
