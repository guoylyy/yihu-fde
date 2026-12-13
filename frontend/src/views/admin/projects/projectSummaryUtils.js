// 0.7.0 P2-b 项目总结页的纯逻辑(不碰 DOM, node --test 直接测)

/** 当前东八区月份 YYYY-MM */
export function currentMonth(now = new Date()) {
  return new Date(now.getTime() + 8 * 3600e3).toISOString().slice(0, 7)
}

/** YYYY-MM 是否合法 */
export function isMonth(s) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(s || ''))
  return !!m && Number(m[2]) >= 1 && Number(m[2]) <= 12
}

/** 上半屏四个数(完成率单独画进度条); 数据没回来时全是 — */
export function statCards(stats) {
  const s = stats || {}
  const v = n => (n == null ? '—' : n)
  return [
    { key: 'completed', label: 'projectSummary.stat_completed', value: v(s.completed), tone: 'ok' },
    { key: 'planned', label: 'projectSummary.stat_planned', value: v(s.planned), tone: '' },
    { key: 'notDelivered', label: 'projectSummary.stat_not_delivered', value: v(s.notDelivered), tone: s.notDelivered ? 'warn' : '' },
    { key: 'blocked', label: 'projectSummary.stat_blocked', value: v(s.blockedCount), tone: s.blockedCount ? 'bad' : '' }
  ]
}

/** 完成率展示: null(没有计划) → —; 进度条用 0 */
export function rateText(rate) { return rate == null ? '—' : `${rate}%` }
export function ratePercent(rate) { return rate == null ? 0 : Math.max(0, Math.min(100, Number(rate) || 0)) }

/** 东八区 MM-DD / MM-DD HH:mm */
export function cstMd(t) {
  if (!t) return ''
  return new Date(new Date(t).getTime() + 8 * 3600e3).toISOString().slice(5, 10)
}
export function cstMdHm(t) {
  if (!t) return ''
  const s = new Date(new Date(t).getTime() + 8 * 3600e3).toISOString()
  return `${s.slice(5, 10)} ${s.slice(11, 16)}`
}

/** 阻塞了几天(不足一天算 0) */
export function daysSince(t, now = new Date()) {
  if (!t) return 0
  return Math.max(0, Math.floor((now - new Date(t)) / 86400e3))
}

/**
 * 未交付原因 → { key, params } 交给 $t。后端 reason 是中文口径句, 前端按 reasonCode 翻译(英文界面不出中文);
 * 阻塞原因(note)原样带上; 过了截止日的追加「已过截止日」
 */
export function reasonOf(item) {
  const code = item?.reasonCode
  if (code === 'LATE') return { key: 'projectSummary.reason_late', params: { d: cstMd(item.completedAt) }, overdue: false }
  const base = {
    BLOCKED: item?.note ? 'projectSummary.reason_blocked_note' : 'projectSummary.reason_blocked',
    IN_PROGRESS: 'projectSummary.reason_in_progress',
    REWORK: 'projectSummary.reason_rework'
  }[code] || 'projectSummary.reason_not_started'
  return { key: base, params: { note: item?.note || '' }, overdue: !!item?.overdue }
}

/** 可以复制到剪贴板吗(只在安全上下文 / localhost 有 navigator.clipboard) */
export async function copyText(text, { nav = globalThis.navigator, doc = globalThis.document } = {}) {
  if (nav?.clipboard?.writeText) {
    try { await nav.clipboard.writeText(text); return true } catch { /* 落到兜底 */ }
  }
  if (!doc?.createElement) return false
  const ta = doc.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  doc.body.appendChild(ta)
  ta.select()
  let ok = false
  try { ok = doc.execCommand('copy') } catch { ok = false }
  ta.remove()
  return ok
}
