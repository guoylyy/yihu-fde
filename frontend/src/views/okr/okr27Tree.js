// 0.8.11 OKR 2.0「我的 OKR」树(OKR-14)与 KR 明细抽屉的前端纯函数(有单测)。数字全部来自后端自动计算(/api/okr/v27/tree、/krs/:id/breakdown);
// 这里只决定怎么画: 百分比、颜色、默认展开、公式文案、已结算 / 含待审标记、跳转链接。
export const TONES = ['green', 'yellow', 'red']
export const DRAWER_TABS = ['tasks', 'hours', 'items']
const MONTH_RE = /^\d{4}-(\d{2})$/
const QUARTER_RE = /^\d{4}-Q(\d)$/

const r2 = n => Math.round((Number(n) || 0) * 100) / 100

/** 0.62 → '62%'; null → '—' */
export function pct(p) {
  if (p == null || Number.isNaN(Number(p))) return '—'
  return `${Math.round(Number(p) * 100)}%`
}

/** 进度条宽度(0–100 的数字) */
export function barWidth(p) {
  if (p == null) return 0
  return Math.max(0, Math.min(100, Math.round(Number(p) * 1000) / 10))
}

/** 默认展开: 当年 + 当季 + 当月; 这一年还没开始(或已过去)时展开第一季 / 第一个月 */
export function defaultExpanded(tree) {
  const out = new Set()
  if (!tree) return out
  out.add(tree.key)
  const q = (tree.children || []).find(c => c.current) || (tree.children || [])[0]
  if (!q) return out
  out.add(q.key)
  const m = (q.children || []).find(c => c.current) || (q.children || [])[0]
  if (m) out.add(m.key)
  return out
}

/** 周期名: 2027 年 / Q1 / 1 月 */
export function periodLabel(node, t = k => k) {
  if (!node) return ''
  if (node.type === 'YEAR') return t('okr27.tree.year_label', { p0: node.key })
  let m = QUARTER_RE.exec(node.key)
  if (node.type === 'QUARTER' && m) return `Q${m[1]}`
  m = MONTH_RE.exec(node.key)
  if (node.type === 'MONTH' && m) return t('okr27.tree.month_label', { p0: Number(m[1]) })
  return node.key
}

/** 「1 月已结算」/「Q1 已结算」/「2027 年已结算」 */
export function settledLabel(node, t = k => k) {
  if (!node) return ''
  return t('okr27.tree.settled', { p0: periodLabel(node, t) })
}

/**
 * KR 公式(悬停看): 实际 31h ÷ 目标 50h / 已验收 3 ÷ 目标 5 / 子 KR 加权(3 条)/ 已完成阶段 1 ÷ 4 / 6 ÷ 10
 */
export function formulaText(calc, t = k => k) {
  const f = calc?.formula
  if (!f) return ''
  if (f.kind === 'HOURS') return t('okr27.tree.f_hours', { p0: r2(f.value), p1: r2(f.target) })
  if (f.kind === 'FEATURES') return t('okr27.tree.f_features', { p0: f.value, p1: f.target })
  if (f.kind === 'ROLLUP') return t('okr27.tree.f_rollup', { p0: f.children })
  if (f.kind === 'MILESTONE') return t('okr27.tree.f_milestone', { p0: r2(f.value), p1: r2(f.target) })
  if (f.kind === 'BINARY') return t(Number(calc.progress) >= 1 ? 'okr27.tree.f_binary_done' : 'okr27.tree.f_binary_todo')
  return t('okr27.tree.f_manual', { p0: r2(f.value), p1: r2(f.target) })
}

/**
 * KR 进度旁的小字: { main: '62% · 系统算', pending: '含待审 4h' | null, settled: bool, error: bool }
 * 算失败: main = 「计算失败，已通知管理员」(不显示 0)
 */
export function calcBadge(calc, t = k => k) {
  if (!calc) return { main: '—', pending: null, settled: false, error: false }
  if (calc.error) return { main: t('okr27.tree.calc_failed'), pending: null, settled: false, error: true }
  const sys = calc.source === 'MANUAL' ? t('okr27.tree.manual') : t('okr27.tree.sys')
  return {
    main: `${pct(calc.progress)} · ${sys}`,
    pending: !calc.settled && calc.pendingHours > 0 ? t('okr27.week.pending_hours', { p0: r2(calc.pendingHours) }) : null,
    settled: !!calc.settled,
    error: false
  }
}

/** 「时间已过 x%」 */
export function timeText(time, t = k => k) {
  if (time == null) return ''
  return t('okr27.tree.time_passed', { p0: Math.round(Number(time) * 100) })
}

/** 颜色 class(进度条 / 百分比): tone-green / tone-yellow / tone-red */
export function toneClass(tone) {
  return TONES.includes(tone) ? `tone-${tone}` : ''
}

/** 树里全部 KR 按 id 索引(链路校验 / 定位用): Map<id, { ...kr, level, periodKey }> */
export function krIndex(tree) {
  const out = new Map()
  const walk = (n) => {
    if (!n) return
    for (const o of n.objectives || []) for (const k of o.keyResults || []) out.set(String(k.id), { ...k, level: n.type, periodKey: n.key, objectiveTitle: o.title })
    for (const c of n.children || []) walk(c)
  }
  walk(tree)
  return out
}

/** 从某条 KR 往上走到年度: [月 KR, 季 KR, 年 KR] */
export function krChain(index, id) {
  const out = []
  let k = index.get(String(id))
  const seen = new Set()
  while (k && !seen.has(k.id)) {
    seen.add(k.id)
    out.push(k)
    k = k.parentKrId ? index.get(String(k.parentKrId)) : null
  }
  return out
}

/** 周那一行: 跳到「我的本周」(看别人带 userId) */
export function weekLink(week, userId) {
  return { path: '/admin/okr/week', query: { week: week.key, ...(userId ? { userId: String(userId) } : {}) } }
}

/** 目标页链接(编辑年 / 季 / 月目标) */
export function goalLink(node, userId) {
  return { path: '/admin/okr/goals', query: { level: node.type, period: node.key, ...(userId ? { userId: String(userId) } : {}) } }
}

/** 明细抽屉里功能那一行的验收文案 key: 已验收 / 文档已签回 / 待验收 / 进行中 */
export function featureState(task) {
  if (task?.verifiedBy === 'VERIFIED') return 'verified'
  if (task?.verifiedBy === 'DOC_ACCEPTED') return 'doc_accepted'
  if (task?.status === 'VERIFIED') return 'verified_other'
  if (task?.status === 'DONE') return 'pending'
  return 'doing'
}

/** 功能 / 工时 / 周规划条目的跳转 */
export const taskLink = id => ({ path: '/admin/tasks', query: { open: String(id) } })
export const timesheetLink = row => ({ path: '/admin/timesheets', query: { detail: String(row.id) } })
