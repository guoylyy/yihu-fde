// 0.8.5 工时审批台纯函数(单测见 test/views/timesheet-approval.test.js)
//   键盘: A 通过当前条目 / Shift+A 本卡全通过 / R 驳回当前条目 / Enter(→) 下一张卡 / Shift+Enter(←) 上一张 / ↑↓(J K) 切换条目 / C 写回复
//   输入框 / 文本框 / 可编辑区域里按键一律不拦; 带 Ctrl / ⌘ / Alt 的组合键不拦(留给浏览器)

export const STATUS_OPTIONS = ['PENDING', 'APPROVED', 'REJECTED', 'ALL']
export const REJECT_MAX = 500
export const COMMENT_MAX = 1000

const TYPING_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])

/** 按键 → 动作名; 不处理返回 null */
export function keyAction(e) {
  if (!e || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return null
  const t = e.target
  if (t && (TYPING_TAGS.has(t.tagName) || t.isContentEditable)) return null
  const k = e.key
  // 焦点在按钮 / 链接上时 Enter 会触发它本身的点击, 不再当「下一张」
  if (k === 'Enter' && t && (t.tagName === 'BUTTON' || t.tagName === 'A')) return null
  if (k === 'Enter') return e.shiftKey ? 'prev' : 'next'
  if (k === 'ArrowRight') return 'next'
  if (k === 'ArrowLeft') return 'prev'
  if (k === 'ArrowDown' || k === 'j' || k === 'J') return 'down'
  if (k === 'ArrowUp' || k === 'k' || k === 'K') return 'up'
  if (k === 'a' || k === 'A') return e.shiftKey ? 'approveCard' : 'approve'
  if (k === 'r' || k === 'R') return 'reject'
  if (k === 'c' || k === 'C') return 'reply'
  return null
}

/** 卡片里还能审的条目下标 */
export function pendingIndexes(card) {
  return (card?.entries || []).map((e, i) => (e.canDecide && e.status === 'SUBMITTED' ? i : -1)).filter(i => i >= 0)
}

/** 卡片初始焦点: 第一条待审; 没有待审就第 0 条 */
export function firstFocus(card) {
  const p = pendingIndexes(card)
  return p.length ? p[0] : 0
}

/** 审完 current 之后焦点去哪: 后面的下一条待审, 没有就从头找; 都审完返回 -1 */
export function nextPendingAfter(card, current) {
  const p = pendingIndexes(card)
  if (!p.length) return -1
  return p.find(i => i > current) ?? p[0]
}

/** 下一张还有待审的卡(从 from 之后找, 不回绕); 没有返回 -1 */
export function nextPendingCard(cards, from) {
  for (let i = from + 1; i < (cards || []).length; i++) if (pendingIndexes(cards[i]).length) return i
  return -1
}

/** 卡片状态(与后端 cardStatus 同口径): 有待审 PENDING / 有驳回 REJECTED / 否则 APPROVED */
export function cardStatus(entries) {
  if ((entries || []).some(e => e.status === 'SUBMITTED')) return 'PENDING'
  if ((entries || []).some(e => e.status === 'REJECTED')) return 'REJECTED'
  return 'APPROVED'
}

/** 本地改完条目状态后, 重算卡片的合计 / 计数 / 状态 */
export function recomputeCard(card) {
  const counts = { pending: 0, approved: 0, rejected: 0 }
  for (const e of card.entries) counts[{ SUBMITTED: 'pending', APPROVED: 'approved', REJECTED: 'rejected' }[e.status]]++
  const sum = arr => Number(arr.reduce((s, e) => s + Number(e.hours || 0), 0).toFixed(2))
  card.counts = counts
  card.totalHours = sum(card.entries.filter(e => e.status !== 'REJECTED'))
  card.pendingHours = sum(card.entries.filter(e => e.status === 'SUBMITTED'))
  card.status = cardStatus(card.entries)
  return card
}

/** 驳回原因前端校验: 返回 i18n key 或 null */
export function rejectReasonError(reason) {
  const r = String(reason ?? '').trim()
  if (!r) return 'tsApproval.reason_required'
  if ([...r].length > REJECT_MAX) return 'tsApproval.reason_too_long'
  return null
}

/** 来源需求文档位置: { docNo, index } → 显示「RD-0001 第 2 条」; 没定位到第几条只显示文档号 */
export function docRefParams(doc) {
  if (!doc || !doc.docNo) return null
  return { docNo: doc.docNo, index: doc.index ?? null }
}

/** 路由 query → 筛选条件(date: 'YYYY-MM-DD' | 'all' | ''=后端定) */
export function filtersFromQuery(query = {}) {
  const date = String(query.date || '')
  const status = String(query.status || 'PENDING').toUpperCase()
  return {
    date: date === 'all' || /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '',
    status: STATUS_OPTIONS.includes(status) ? status : 'PENDING',
    q: String(query.q || '').slice(0, 100)
  }
}

/** 筛选条件 → 接口参数(空值不传) */
export function queueParams({ date, status, q }, cursor) {
  const p = {}
  if (date) p.date = date
  if (status) p.status = status
  if (q && q.trim()) p.q = q.trim()
  if (cursor) p.cursor = cursor
  return p
}

/** 'HH:mm' 或 'MM-DD HH:mm'(不是今天时) */
export function shortTime(v, now = new Date()) {
  if (!v) return ''
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return ''
  const p2 = n => String(n).padStart(2, '0')
  const hm = `${p2(d.getHours())}:${p2(d.getMinutes())}`
  const same = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  return same ? hm : `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${hm}`
}
