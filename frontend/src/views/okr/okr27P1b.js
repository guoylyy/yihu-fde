// 0.8.15 OKR 2.0(P1-b)前端纯函数: 风险条 / 团队风险(OKR-20)、对齐树(OKR-21)、导出(OKR-22)。
// 后端契约: GET /api/okr/v27/risk、/team/risk、/align、/align-goals、PUT /goals/:id/alignment、GET /export(见 backend/src/routes/okr27.js)。
import { fileNameFromDisposition } from './okrFe5.js'

// ---------------------------------------------------------------- 风险(OKR-20)

export const RISK_RULES = ['KR_LAG', 'PLAN_UNSUBMITTED', 'UNPLANNED_HIGH', 'NO_MONTH_KR']
export const RISK_CLASS = { red: 'is-danger', yellow: 'is-warn' }
export const RISK_TAG = { red: 'danger', yellow: 'warning' }

/** '/admin/okr/week?week=2027-W06' → { path, query }(router-link 用); 空 → null */
export function routeOf(link) {
  if (!link) return null
  const [path, qs = ''] = String(link).split('?')
  return { path, query: Object.fromEntries(new URLSearchParams(qs)) }
}

/** 我的本周顶部的红 / 黄条: 每条命中一条, 红在前(后端已排好) */
export function riskBars(data) {
  if (!data || data.exempt || !Array.isArray(data.items)) return []
  return data.items.map((it, i) => ({
    key: `${it.rule}-${it.data?.krId || i}`, rule: it.rule, level: it.level, cls: RISK_CLASS[it.level] || 'is-warn',
    message: it.message, to: routeOf(it.link)
  }))
}

/** 团队页「风险 6」徽标: total = 人 × 规则的命中数; 0 不显示 */
export const riskBadge = data => (data && data.total > 0 ? data.total : 0)

/** 团队风险分组里「去看」: 点人进他的「我的本周」(只读, 带 from=team) */
export function riskPersonLink(person, week) {
  return { path: '/admin/okr/week', query: { userId: person.user.id, ...(week ? { week } : {}), from: 'team' } }
}

// ---------------------------------------------------------------- 对齐(OKR-21)

export const fmtPct = v => (v == null ? '—' : `${Math.round(Number(v) * 100)}%`)
export const fmtHours = v => `${Math.round((Number(v) || 0) * 100) / 100}h`

/** 树压成带层级的行(展开的才往下): [{ node, depth, hasKids, open }] */
export function flattenTree(roots = [], open = new Set()) {
  const out = []
  const walk = (n, depth) => {
    const hasKids = !!n.children?.length
    const isOpen = hasKids && open.has(n.id)
    out.push({ node: n, depth, hasKids, open: isOpen })
    if (isOpen) for (const c of n.children) walk(c, depth + 1)
  }
  for (const r of roots) walk(r, 0)
  return out
}

/** 默认展开: 公司 / 部门 O 全展开(个人是叶子) */
export function defaultOpen(roots = []) {
  const s = new Set()
  const walk = (n) => { if (n.children?.length) { s.add(n.id); n.children.forEach(walk) } }
  roots.forEach(walk)
  return s
}

/** 节点名: 公司 / 部门 O 的标题; 个人 = 「姓名 · O 标题」, 看不了 = 「1 人」 */
export function nodeLabel(n) {
  if (n.type !== 'PERSON') return n.title
  if (!n.visible) return n.label || '1 人'
  return `${n.label} · ${n.title}`
}

/** 「对齐到」下拉: 公司 O 在前, 部门 O 带部门名 */
export function alignOptions(goals = [], t = k => k) {
  return [...goals]
    .sort((a, b) => (a.level === b.level ? 0 : a.level === 'COMPANY' ? -1 : 1))
    .map(g => ({ value: g.id, level: g.level, label: `${t(`okr27.align.level.${g.level}`)}${g.team?.name ? `（${g.team.name}）` : ''} · ${g.title}` }))
}

/** 新建公司 / 部门 O 表单校验: 标题 2–200; 部门要选团队 */
export function alignGoalErrors(form, t = k => k) {
  const e = {}
  const title = String(form?.title || '').trim()
  if (title.length < 2 || title.length > 200) e.title = t('okr27.align.err_title')
  if (form?.level === 'DEPT' && !form.teamId) e.teamId = t('okr27.align.err_team')
  return e
}

// ---------------------------------------------------------------- 导出(OKR-22)

export const EXPORT_SCOPES = ['personal-year', 'team-month', 'week-plan']
/** 各页能导出的范围: 我的本周 = 周规划 + 个人年度; 我的 OKR = 个人年度; 团队 = 团队月度 */
export const PAGE_SCOPES = { week: ['week-plan', 'personal-year'], tree: ['personal-year'], team: ['team-month'] }

/** 导出参数(只带该范围要的) */
export function exportParams({ scope, format = 'xlsx', week, year, month, userId, team } = {}) {
  const q = { scope, format }
  if (scope === 'personal-year') Object.assign(q, { year, userId })
  else if (scope === 'team-month') Object.assign(q, { month, team })
  else Object.assign(q, { week, userId })
  return Object.fromEntries(Object.entries(q).filter(([, v]) => v != null && v !== ''))
}

export const exportUrl27 = params => '/api/okr/v27/export?' + new URLSearchParams(exportParams(params)).toString()

/** 团队月度导出的默认月: 这一周的归属月(周四所在月); 没有就用周 key 的年 + 1 月 */
export function defaultMonth(weekKey, monthOfWeek) {
  const m = /^(\d{4})-W\d{2}$/.exec(String(weekKey || ''))
  if (!m) return ''
  return `${m[1]}-${String(monthOfWeek || 1).padStart(2, '0')}`
}

/**
 * 拉文件并触发下载(fetch blob + <a download>)。失败抛带后端文案的 Error(403「无权导出该成员」原样透出)。
 * 返回 { name, size, split }: split = 'month' | 'chunk' | null(数据较多已拆表)
 */
export async function download27(params, deps = {}) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch
  const token = deps.token ?? (globalThis.localStorage?.getItem('fde_internal_token') || '')
  const doc = deps.doc || globalThis.document
  const urlApi = deps.urlApi || globalThis.URL
  const res = await fetchImpl(exportUrl27(params), { headers: token ? { Authorization: 'Bearer ' + token } : {} })
  if (!res.ok) {
    let msg = ''
    try { msg = (await res.json())?.message || '' } catch { /* 不是 JSON */ }
    const err = new Error(msg || `HTTP ${res.status}`)
    err.status = res.status
    throw err
  }
  const blob = await res.blob()
  const name = fileNameFromDisposition(res.headers.get('Content-Disposition'), `OKR-${params.scope}.${params.format || 'xlsx'}`)
  const href = urlApi.createObjectURL(blob)
  const a = doc.createElement('a')
  a.href = href
  a.download = name
  a.style.display = 'none'
  doc.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => urlApi.revokeObjectURL(href), 1000)
  return { name, size: blob.size, split: res.headers.get('X-Okr-Export-Split') || null }
}
