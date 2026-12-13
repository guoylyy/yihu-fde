// 0.7.6 规划页按需求文档: 左侧文档列表 / 右侧分组 / 选中文档后的功能顺序 —— 纯函数(不依赖 i18n / 路由, 方便单测)
// 数据源唯一: 左侧列表与各看板下拉都是 GET /tasks/filters 的 requirementDocs; 右侧是 GET /projects/:id/roadmap 的 nodes

/** 左侧排序档位: 已批准 → 待审批 → 历史 → 已驳回 → 草稿(垫底) */
const RAIL_RANK = { APPROVED: 0, PENDING_REVIEW: 1, LEGACY: 2, REJECTED: 3, DRAFT: 4, VOIDED: 5 }   // 0.7.7 已作废垫底
const ts = v => (v ? new Date(v).getTime() || 0 : 0)
const idDesc = (a, b) => {
  try { const d = BigInt(b.id) - BigInt(a.id); return d > 0n ? 1 : d < 0n ? -1 : 0 } catch { return String(b.id).localeCompare(String(a.id)) }
}

/** 左侧文档排序: 已批准在前, 同档按批准日期倒序(新批的在上), 再按 id 倒序; 草稿垫底 */
export function sortRailDocs(docs) {
  return [...(docs || [])].sort((a, b) =>
    ((RAIL_RANK[a.status] ?? 3) - (RAIL_RANK[b.status] ?? 3)) ||
    (ts(b.approvedAt) - ts(a.approvedAt)) ||
    idDesc(a, b)
  )
}

/** 左侧搜索: 按标题 / 文档编号过滤(不区分大小写, 忽略首尾空格) */
export function filterRailDocs(docs, keyword) {
  const k = String(keyword || '').trim().toLowerCase()
  if (!k) return docs || []
  return (docs || []).filter(d => String(d.title || '').toLowerCase().includes(k) || String(d.docNo || '').toLowerCase().includes(k))
}

/** 左侧「全部」那一行的条数 = 各文档 count 之和 + 手工创建(与整项目规划图 stats.total 同口径) */
export function railTotal(docs, manualCount = 0) {
  return (docs || []).reduce((s, d) => s + (Number(d.count) || 0), 0) + (Number(manualCount) || 0)
}

/** 0.7.8 ?debug=1 时 rail 底部那一行: GET /tasks/filters 的 debug 字段原样摊平 */
export function railDebugLine(d) {
  if (!d) return ''
  return `debug · role=${d.userRole} · scope=${d.scope} · projects=${d.visibleProjects} · docsInScope=${d.docsInScope} · docsByOwnership=${d.docsByOwnership}`
}

/** 文档清单编号的自然序: F-2 < F-10, 4.1 < 4.10; 有编号的排在无编号的前面 */
const collator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' })
export function compareDocItem(a, b) {
  const na = a.docItemNo ? String(a.docItemNo).trim() : '', nb = b.docItemNo ? String(b.docItemNo).trim() : ''
  if (na && !nb) return -1
  if (!na && nb) return 1
  if (na && nb) { const c = collator.compare(na, nb); if (c) return c }
  return ((a.sortOrder ?? 0) - (b.sortOrder ?? 0)) || (Number(a.id) - Number(b.id))
}

/** 选中文档后右侧顺序: 按 doc_item_no, 无编号的按 sort_order(external 跨文档前置垫底) */
export function orderDocNodes(nodes) {
  return [...(nodes || [])].sort((a, b) => ((a.external ? 1 : 0) - (b.external ? 1 : 0)) || compareDocItem(a, b))
}

/**
 * 未选文档时右侧分组: 每份文档一段(按左侧顺序), 手工创建一段垫底;
 * 节点的文档不在列表里(文档已删除)的归「其他」段。只出有功能的段。
 * 返回 [{ key, doc, kind: 'doc'|'manual'|'orphan', nodes, done, total }]
 */
export function groupNodesByDoc(nodes, docs) {
  const isDone = s => s === 'DONE' || s === 'VERIFIED'
  const buckets = new Map()
  for (const n of nodes || []) {
    if (n.external) continue
    const k = n.requirementDocId ? String(n.requirementDocId) : 'none'
    if (!buckets.has(k)) buckets.set(k, [])
    buckets.get(k).push(n)
  }
  const out = []
  const mk = (key, kind, doc, list) => ({ key, kind, doc, nodes: orderDocNodes(list), total: list.length, done: list.filter(n => isDone(n.status)).length })
  for (const d of sortRailDocs(docs)) {
    const list = buckets.get(String(d.id))
    if (list?.length) { out.push(mk(String(d.id), 'doc', d, list)); buckets.delete(String(d.id)) }
  }
  const manual = buckets.get('none'); buckets.delete('none')
  const orphan = [...buckets.values()].flat()
  if (orphan.length) out.push(mk('orphan', 'orphan', null, orphan))
  if (manual?.length) out.push(mk('none', 'manual', null, manual))
  return out
}

/** 规划页 ?doc= 只认一个: 数字 id 或 none; 其余当没选 */
export function parsePlanDoc(raw) {
  const v = String(Array.isArray(raw) ? raw[0] ?? '' : raw ?? '').trim()
  return /^(\d+|none)$/.test(v) ? v : ''
}

/** 文档详情「功能清单」直达(「去拆解功能」用) */
export function docFunctionsLink(docId) {
  return { path: `/admin/requirement-docs/${docId}`, query: { tab: 'functions' } }
}
