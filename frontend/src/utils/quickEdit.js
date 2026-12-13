// 0.7.9 快速管理(行内 / 卡片 / 弹窗 / 批量)的纯逻辑: 候选人搜索与分组、指派请求体、乐观更新与回滚、说明首句、日期快捷项
// 不碰网络与 UI, 便于单测; 组件里的保存流程见 composables/useQuickEdit.js

export const QUICK_STATUSES = ['TODO', 'QUEUED', 'IN_PROGRESS', 'DONE', 'VERIFIED', 'BLOCKED']
export const QUICK_PRIORITIES = ['URGENT', 'HIGH', 'MEDIUM', 'LOW']

/** 姓名 / 工号(username)模糊匹配, 与后端 matchPerson 同口径 */
export function matchPerson(p, q) {
  const s = String(q || '').replace(/\s+/g, '').toLowerCase()
  if (!s) return true
  return [p.name, p.username].some(v => String(v || '').replace(/\s+/g, '').toLowerCase().includes(s))
}

/** 候选人分两组: 项目成员 / 本部门; 空组不出 */
export function groupPeople(list, q = '') {
  const hit = (list || []).filter(p => matchPerson(p, q))
  return [
    { key: 'member', items: hit.filter(p => p.source !== 'dept') },
    { key: 'dept', items: hit.filter(p => p.source === 'dept') }
  ].filter(g => g.items.length)
}

/** 选中的人 → PUT / bulk 的负责人字段: 有工程师档案传 assigneeId, 没有传 assigneeUserId(后端自动补档案); null = 取消负责人 */
export function assigneePatch(person) {
  if (!person) return { assigneeId: null }
  return person.engineerId ? { assigneeId: String(person.engineerId) } : { assigneeUserId: String(person.userId) }
}

/** 当前负责人是不是这个人(engineerId 或 userId 对上) */
export function isCurrentAssignee(task, person) {
  if (!task) return false
  if (!person) return !task.assigneeId
  if (person.engineerId && task.assigneeId != null && String(task.assigneeId) === String(person.engineerId)) return true
  return !!(task.assignee?.userId && String(task.assignee.userId) === String(person.userId))
}

/** 乐观更新: 先改本地, 返回回滚函数(失败时恢复原值) */
export function applyOptimistic(target, patch) {
  const prev = {}
  for (const k of Object.keys(patch)) prev[k] = target[k]
  Object.assign(target, patch)
  return () => Object.assign(target, prev)
}

/** 本地显示用的负责人字段(列表行 / 卡片 / 弹窗都认 assignee {id, name, userId}) */
export function assigneeLocal(person, engineerId) {
  if (!person) return { assigneeId: null, assignee: null }
  const id = engineerId ?? person.engineerId ?? null
  return { assigneeId: id, assignee: { id, name: person.name, userId: person.userId } }
}

/** 日期只要日历日(YYYY-MM-DD); 空 → null */
export const dayOf = v => (v ? String(v).slice(0, 10) : null)

/** 日期快捷项: 今天 / 明天 / 本周五(过了周五给下周五) / 下周一 —— 返回 [{key, date}] */
export function dateShortcuts(now = new Date()) {
  const d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const add = n => { const d = new Date(d0); d.setDate(d.getDate() + n); return d }
  const fmt = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const dow = d0.getDay()   // 0 = 周日
  const toFri = (5 - dow + 7) % 7
  const toMon = ((1 - dow + 7) % 7) || 7
  return [
    { key: 'today', date: fmt(d0) },
    { key: 'tomorrow', date: fmt(add(1)) },
    { key: 'friday', date: fmt(add(toFri)) },
    { key: 'next_monday', date: fmt(add(toMon)) }
  ]
}

/** 是否逾期: 有日期、日期早于今天、还没做完 */
export function isOverdue(due, status, now = new Date()) {
  if (!due || ['DONE', 'VERIFIED', 'ARCHIVED'].includes(status)) return false
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  return dayOf(due) < today
}

/**
 * 说明首句(列表里标题下面那行灰字): 去掉 Markdown 记号(标题 / 列表 / 加粗 / 表格 / 复选框),
 * 跳过表格行, 取第一个非空行里到第一个句号 / 问号 / 叹号 / 分号为止, 超过 max 截断加省略号
 */
export function firstSentence(md, max = 60) {
  const lines = String(md || '').split(/\r?\n/)
  for (const raw of lines) {
    let l = raw.trim()
    if (!l || l.startsWith('|') || /^(```|~~~)/.test(l)) continue   // 表格行不当句子(表头「看板 | 使用者」读不通)
    l = l.replace(/^#{1,6}\s+/, '').replace(/^(?:[-*+]|\d{1,3}[.)、])\s+/, '').replace(/^[☐☑✅□]\s*/, '')
      .replace(/\*\*|__|`/g, '').trim()
    if (!l) continue
    const m = /[。！？；!?;]/.exec(l)
    const s = m ? l.slice(0, m.index + 1) : l
    return s.length > max ? s.slice(0, max) + '…' : s
  }
  return ''
}

/** 批量操作二次确认里的「影响 N 条」与目标值文案参数 */
export function bulkSummary(kind, rows, value) {
  return { kind, n: rows.length, value: value ?? '' }
}

/** 列表显示用: 标题本身已以编号开头(老数据「F1 工作中心与标准周期」)时去掉重复的编号, 编号另用徽标显示; 只影响显示 */
export function titleWithoutNo(title, no) {
  const t = String(title || '')
  if (!no) return t
  const esc = String(no).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const rest = t.replace(new RegExp(`^${esc}(?:[\\s.、:：)）]+)`), '')
  return rest && rest !== t ? rest : t
}
