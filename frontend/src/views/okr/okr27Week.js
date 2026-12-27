// 0.8.10 OKR 2.0「我的本周」/ 周时间规划的前端纯函数(有单测): 周切换、新旧切换跳转、编辑表单 ↔ 接口、合计与提示、
// 添加条目去重、KR 下拉分组。校验与权限以后端为准(/api/okr/v27/time-plan, 错误码 8410–8431); 这里只决定界面怎么画。
import { isoWeekOf, weekKey, parseKey, shiftKey } from './okrUtils.js'

export const START_DATE = '2027-01-01'
export const ITEM_STATUSES = ['TODO', 'DOING', 'DONE']
export const WORK_CATEGORIES = ['MEETING', 'ROUTINE', 'OPS_SUPPORT', 'TRAINING']
export const REASON_TYPES = ['LEAVE', 'TRIP', 'TRAINING', 'OTHER']
export const CANDIDATE_TABS = ['tasks', 'pool', 'projects', 'chores', 'krs']
export const UNASSIGNED = 'UNASSIGNED'
export const PLAN_STATUS_TONE = { NONE: 'info', DRAFT: 'info', SUBMITTED: 'warning', IN_PROGRESS: 'primary', SETTLED: 'success' }
export const ITEM_STATUS_TONE = { TODO: 'info', DOING: 'warning', DONE: 'success' }
export const UNASSIGNED_REASON_RANGE = [4, 100]

const DAY = 24 * 3600 * 1000
const pad2 = n => String(n).padStart(2, '0')
const r2 = n => Math.round((Number(n) || 0) * 100) / 100

/** ISO 周的周一(日历日 YYYY-MM-DD) */
export function mondayOf(key) {
  const w = parseKey(key)
  if (!w) return null
  const jan4 = Date.UTC(w.year, 0, 4)
  const dow = new Date(jan4).getUTCDay() || 7
  const d = new Date(jan4 - (dow - 1) * DAY + (w.weekNo - 1) * 7 * DAY)
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
}

/** 旧周 OKR 的周(周一早于新体系起始日, 含 2026-W53; 2026-W53 跨年周在旧页照旧可写, 0.8.10a) */
export function isLegacyWeek(key, startDate = START_DATE) {
  const m = mondayOf(key)
  return !!m && m < startDate
}

/** 默认看哪一周: 本周; 本周还是旧体系(2026 年里)→ 新体系第一周(2027-W01) */
export function defaultWeekKey(now = new Date(), startDate = START_DATE) {
  let k = weekKey(isoWeekOf(now))
  for (let i = 0; i < 60 && isLegacyWeek(k, startDate); i++) k = shiftKey(k, 1)
  return k
}

export function validWeekKey(key) {
  return !!parseKey(key) && /^\d{4}-W\d{2}$/.test(String(key))
}

/**
 * 旧地址 /okr、/admin/okr 跳哪儿(OKR-13 / 16): 带了旧体系的周(2026 及以前, 如团队页 / 历史页 / 通知里的链接)→ 旧的只读页
 * /admin/okr/weekly(原样带参数); 其余一律「我的本周」
 */
export function legacyRedirect(query = {}, startDate = START_DATE) {
  const w = String(query.week || '')
  if (validWeekKey(w) && isLegacyWeek(w, startDate)) return { path: '/admin/okr/weekly', query }
  const q = { ...query }
  if (q.ownerId && !q.userId) q.userId = q.ownerId
  delete q.ownerId
  if (q.week && !validWeekKey(q.week)) delete q.week
  return { path: '/admin/okr/week', query: q }
}

export const fmtH = n => (n == null || n === '' ? '—' : `${r2(n)}h`)

// ---------------------------------------------------------------- 顶部 4 个数(OKR-13)

/**
 * 本周计划 / 已用 / 完成 / 验收(OKR-13, 0.8.11 口径): 完成 = 条目状态为完成(含有工时自动推进); 验收 = 本周验收通过的本人功能数
 * (VERIFIED 且验收时间在本周, 或所属文档本周签回); 没有 features(老接口)时验收显示「—」
 */
export function topStats(view, actuals) {
  const done = actuals?.features ? actuals.features.doneItems : (view?.summary?.doneCount ?? 0)
  return [
    { key: 'planned', value: fmtH(view?.summary?.plannedHours ?? 0) },
    { key: 'used', value: actuals ? fmtH(actuals.totalHours ?? actuals.total) : '—', sub: actuals?.pendingHours ? actuals.pendingHours : null },
    { key: 'done', value: String(done ?? 0) },
    { key: 'accepted', value: actuals?.features ? String(actuals.features.verified) : '—' }
  ]
}

/** actuals.items 里这一条(按条目 id; 0.8.11 完整匹配) */
export function actualRow(item, actuals) {
  return (actuals?.items || []).find(x => String(x.itemId) === String(item.id)) || null
}

/** 条目的实际 h: 有完整匹配用它(功能 → 文档 → 事务类); 老接口回落到按功能汇总 */
export function actualOf(item, actuals) {
  if (!actuals) return null
  const row = actualRow(item, actuals)
  if (row) return row.actualHours
  if (item.kind !== 'TASK') return null
  const hit = (actuals.byTask || []).find(x => String(x.taskId) === String(item.taskId))
  return hit ? hit.hours : 0
}

/** 偏差显示: +1h / −2h / 0h(没有计划 → —) */
export function fmtDiff(d) {
  if (d == null) return '—'
  const v = r2(d)
  if (v > 0) return `+${v}h`
  if (v < 0) return `−${Math.abs(v)}h`
  return '0h'
}

/** 执行率: 112.5% / 100%(没有计划 → 空) */
export function fmtRate(rate) {
  if (rate == null) return ''
  return `${Math.round(rate * 1000) / 10}%`
}

/**
 * 条目的实际 / 偏差单元格: { actual, diff, rate, tone }。tone: overrun(偏差 > +30%, 橙)/ idle(实际 0 且已过周三, 灰「未开工」)/ ''
 * 状态用匹配后的(有工时自动推成进行中)
 */
export function actualCell(item, actuals) {
  const row = actualRow(item, actuals)
  if (!row) return { actual: actualOf(item, actuals), diff: null, rate: null, tone: '', status: item.status }
  const tone = row.flags?.overrun ? 'overrun' : row.flags?.notStarted ? 'idle' : ''
  return { actual: row.actualHours, diff: row.diff, rate: row.rate, tone, status: row.status || item.status }
}

/** 计划外一行: 6h · 占 15%(没有就 null) */
export function unplannedLine(actuals) {
  const u = actuals?.unplanned
  if (!u || !(u.hours > 0)) return null
  return { hours: u.hours, pct: Math.round((u.ratio || 0) * 100), count: u.count ?? (u.rows || []).length, rows: u.rows || [] }
}

/** 计划外明细行的「功能」列: 功能名 / 事务类分类 / — */
export function unplannedWhat(row) {
  return row?.task?.title || row?.categoryLabel || '—'
}

/** 「工时更新于 10:32」的时间(上海时区 HH:mm) */
export function updatedHm(at) {
  if (!at) return ''
  const d = new Date(new Date(at).getTime() + 8 * 3600e3)
  if (Number.isNaN(d.getTime())) return ''
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`
}

/** 下周建议 → 选择器里的候选(交给编辑抽屉加进条目); 只挂了项目的建议不能直接加(返回 null) */
export function candidateFromSuggestion(s) {
  if (!s) return null
  if (s.kind === 'TASK' && s.taskId) return { kind: 'TASK', taskId: String(s.taskId), title: s.label, project: s.project || null }
  if (s.kind === 'CHORE' && s.workCategory) return { kind: 'CHORE', workCategory: s.workCategory }
  return null
}

// ---------------------------------------------------------------- 编辑表单

let seq = 0
const uid = () => `i${Date.now().toString(36)}${(seq++).toString(36)}`

/** 条目的副标题: 项目 · RD-xxxx 第 N 条 */
export function itemSub(it) {
  const parts = []
  if (it.project?.name) parts.push(it.project.name)
  if (it.doc?.docNo && it.kind === 'TASK') parts.push(it.task?.docItemNo ? `${it.doc.docNo} #${it.task.docItemNo}` : it.doc.docNo)
  return parts.join(' · ')
}

function krChoiceOf(it) {
  if (it.krId) return String(it.krId)
  if (it.unassignedReason || it.kind === 'CHORE') return UNASSIGNED
  return ''
}

/** GET /time-plan → 编辑表单 */
export function formFromView(view) {
  const p = view?.plan
  return {
    availableHours: p ? Number(p.availableHours) : Number(view?.defaultAvailableHours ?? 40),
    availableReasonType: p?.availableReasonType || '',
    availableReason: p?.availableReason || '',
    note: p?.note || '',
    items: (view?.items || []).map(it => ({
      key: uid(), id: it.id, kind: it.kind, taskId: it.taskId, requirementDocId: it.requirementDocId, workCategory: it.workCategory,
      label: it.label, sub: itemSub(it), krChoice: krChoiceOf(it), plannedHours: it.plannedHours ?? null,
      expectedOutput: it.expectedOutput || '', status: it.status || 'TODO', statusSource: it.statusSource || 'AUTO',
      unassignedReason: it.unassignedReason || '', carriedFromItemId: it.carriedFromItemId || null, needsKr: false
    }))
  }
}

/** 编辑表单 → PUT / submit 的请求体 */
export function toPlanPayload(form) {
  return {
    availableHours: form.availableHours === '' || form.availableHours == null ? null : Number(form.availableHours),
    availableReasonType: form.availableReasonType || null,
    availableReason: String(form.availableReason || '').trim() || null,
    note: String(form.note || '').trim() || null,
    items: form.items.map(it => {
      const kr = it.krChoice && it.krChoice !== UNASSIGNED ? it.krChoice : null
      return {
        ...(it.id ? { id: it.id } : {}),
        kind: it.kind,
        ...(it.kind === 'TASK' ? { taskId: it.taskId } : {}),
        ...(it.kind === 'REQ_DOC' ? { requirementDocId: it.requirementDocId } : {}),
        ...(it.kind === 'CHORE' ? { workCategory: it.workCategory } : {}),
        krId: kr,
        plannedHours: it.plannedHours === '' || it.plannedHours == null ? null : Number(it.plannedHours),
        expectedOutput: String(it.expectedOutput || '').trim() || null,
        unassignedReason: kr ? null : (String(it.unassignedReason || '').trim() || null),
        ...(it.carriedFromItemId ? { carriedFromItemId: String(it.carriedFromItemId) } : {}),
        ...(it.statusSource === 'MANUAL' ? { status: it.status, statusSource: 'MANUAL' } : {})
      }
    })
  }
}

/** 可用 · 已排 · 剩, 超了多少; 未归属条数 / 小时 / 占比(%) */
export function formSummary(form) {
  const planned = r2(form.items.reduce((s, it) => s + (Number(it.plannedHours) || 0), 0))
  const available = r2(form.availableHours)
  const un = form.items.filter(it => !it.krChoice || it.krChoice === UNASSIGNED)
  const unassignedHours = r2(un.reduce((s, it) => s + (Number(it.plannedHours) || 0), 0))
  return {
    plannedHours: planned, availableHours: available, remainingHours: r2(available - planned),
    over: planned > available + 1e-9, overHours: planned > available ? r2(planned - available) : 0,
    unassignedCount: un.length, unassignedHours, unassignedPct: planned > 0 ? Math.round((unassignedHours / planned) * 100) : 0
  }
}

/** 超可用工时的红字(文档原文) */
export function overCapacityParams(s) {
  return { p0: s.plannedHours, p1: s.availableHours, p2: s.overHours }
}

/** 提交前的未归属确认: 有未归属条目才弹 */
export function unassignedConfirm(s) {
  return s.unassignedCount ? { p0: s.unassignedCount, p1: s.unassignedHours, p2: s.unassignedPct } : null
}

/** 可用工时改了没(和默认值比): 改了才要选原因 */
export function availableChanged(form, defaultHours) {
  return Math.abs(Number(form.availableHours) - Number(defaultHours)) > 1e-9
}

/** 前端先拦的: 未归属条目的说明长度(后端同样 422); 返回出错的条目下标 */
export function missingReasons(form) {
  const [lo, hi] = UNASSIGNED_REASON_RANGE
  return form.items
    .map((it, i) => ({ it, i }))
    .filter(({ it }) => it.krChoice === UNASSIGNED || !it.krChoice)
    .filter(({ it }) => { const n = String(it.unassignedReason || '').trim().length; return n < lo || n > hi })
    .map(({ i }) => i)
}

/** 选择器里的一行 → 新条目(计划工时空着待填; 带出上次挂的 KR) */
export function itemFromCandidate(c, t = k => k) {
  if (c.kind === 'CHORE') {
    const label = t(`okr27.week.category.${c.workCategory}`)
    return { key: uid(), id: null, kind: 'CHORE', workCategory: c.workCategory, label, krChoice: UNASSIGNED, plannedHours: null, expectedOutput: '', status: 'TODO', statusSource: 'AUTO', unassignedReason: label }
  }
  if (c.kind === 'REQ_DOC') {
    return { key: uid(), id: null, kind: 'REQ_DOC', requirementDocId: String(c.requirementDocId), label: `${c.docNo ? c.docNo + ' ' : ''}${c.title}`, sub: c.project?.name || '', krChoice: '', plannedHours: null, expectedOutput: '', status: 'TODO', statusSource: 'AUTO', unassignedReason: '' }
  }
  const sub = [c.project?.name, c.doc?.docNo ? (c.docItemNo ? `${c.doc.docNo} #${c.docItemNo}` : c.doc.docNo) : null].filter(Boolean).join(' · ')
  return { key: uid(), id: null, kind: 'TASK', taskId: String(c.taskId), label: c.title, sub, krChoice: c.suggestedKrId ? String(c.suggestedKrId) : '', plannedHours: null, expectedOutput: '', status: 'TODO', statusSource: 'AUTO', unassignedReason: '' }
}

/** 选择器里置灰: 已在本周规划里(服务端标 inPlan)或已在表单里 */
export function inForm(form, c) {
  if (c.kind === 'TASK') return form.items.some(it => it.kind === 'TASK' && String(it.taskId) === String(c.taskId))
  if (c.kind === 'REQ_DOC') return form.items.some(it => it.kind === 'REQ_DOC' && String(it.requirementDocId) === String(c.requirementDocId))
  return false
}

export function candidateKey(c) {
  if (c.kind === 'TASK') return `T${c.taskId}`
  if (c.kind === 'REQ_DOC') return `D${c.requirementDocId}`
  return `C${c.workCategory}`
}

/** 加进表单: 重复的功能 / 文档跳过; 返回 { added, skipped } */
export function addToForm(form, picked, t) {
  let added = 0
  let skipped = 0
  for (const c of picked) {
    if (inForm(form, c)) { skipped++; continue }
    form.items.push(itemFromCandidate(c, t))
    added++
  }
  return { added, skipped }
}

/** 拖动排序: from → to */
export function moveTo(list, from, to) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list
  const [x] = list.splice(from, 1)
  list.splice(to, 0, x)
  return list
}

// ---------------------------------------------------------------- KR 下拉(OKR-08)

/** 「O 标题 › KR 标题 · 当前 %」 */
export function krOptionLabel(k) {
  const pct = k.progress == null ? '' : ` · ${Math.round(k.progress * 100)}%`
  return `${k.objectiveTitle} › ${k.title}${pct}`
}

/** 按 月度 KR / 季度 KR 分组(空组不出) */
export function krGroups(view) {
  const out = []
  for (const lv of ['month', 'quarter']) {
    const g = view?.krOptions?.[lv]
    if (g?.krs?.length) out.push({ level: lv, period: g.period, options: g.krs.map(k => ({ value: k.id, label: krOptionLabel(k) })) })
  }
  return out
}

/** 下拉里没有可挂的 KR 时: 提示去拆解(本月还没有月度 KR) */
export function krEmptyHint(view) {
  const m = view?.krOptions?.month
  if (m?.krs?.length) return null
  return { period: m?.period || view?.belongs?.monthKey || null, link: { path: '/admin/okr/goals', query: { level: 'MONTH', ...(m?.period ? { period: m.period } : {}) } } }
}

/** KR 链接: 跳到 OKR 目标页对应的月 / 季 */
export function krLink(kr) {
  if (!kr?.period) return null
  return { path: '/admin/okr/goals', query: { level: kr.level || (String(kr.period).includes('Q') ? 'QUARTER' : 'MONTH'), period: kr.period } }
}

/** 条目链接: 功能 → 功能详情; 需求文档 → 文档详情 */
export function itemLink(it) {
  if (it.kind === 'TASK' && it.taskId) return { path: '/admin/tasks', query: { open: String(it.taskId) } }
  if (it.kind === 'REQ_DOC' && it.requirementDocId) return { path: `/admin/requirement-docs/${it.requirementDocId}` }
  return null
}

/** 后端 422 的 data.errors → { path: message } */
export function planErrorsOf(err) {
  const out = {}
  for (const e of err?.data?.data?.errors || []) if (e?.path && !(e.path in out)) out[e.path] = e.message || err.message
  return out
}

/** 某个条目上的错误(任一字段) */
export function itemError(map, i) {
  const p = `items.${i}`
  return map[`${p}.plannedHours`] || map[`${p}.krId`] || map[`${p}.unassignedReason`] || map[`${p}.taskId`] || map[`${p}.requirementDocId`] || map[`${p}.expectedOutput`] || map[p] || ''
}

// ---------------------------------------------------------------- 0.8.13 复制上周未完成项 / 下周建议(OKR-10)

/** 编辑表单里已有的功能 / 文档(调 copy-last 时带上, 让后端按没保存的表单判重) */
export function formTargets(form) {
  return (form?.items || []).filter(it => it.kind !== 'CHORE').map(it => ({
    kind: it.kind, ...(it.kind === 'TASK' ? { taskId: String(it.taskId) } : { requirementDocId: String(it.requirementDocId) })
  }))
}

/** copy-last 的一条 → 表单条目: 计划工时按公式带好; 跨月 KR 被清空的标 needsKr(行上提示「请重新挂 KR」) */
export function itemFromCarry(c, t = k => k) {
  const isChore = c.kind === 'CHORE'
  const label = c.label || (isChore ? t(`okr27.week.category.${c.workCategory}`) : '')
  const krChoice = c.krId ? String(c.krId) : (c.unassignedReason || isChore ? UNASSIGNED : '')
  return {
    key: uid(), id: null, kind: c.kind, taskId: c.taskId ?? null, requirementDocId: c.requirementDocId ?? null, workCategory: c.workCategory ?? null,
    label, sub: itemSub(c), krChoice, plannedHours: c.plannedHours ?? null, expectedOutput: c.expectedOutput || '',
    status: 'TODO', statusSource: 'AUTO', unassignedReason: c.unassignedReason || (isChore && !c.krId ? label : ''),
    carriedFromItemId: c.carriedFromItemId || null, needsKr: !!c.needsKr
  }
}

/** 带入勾选的条目: 表单里已有的功能 / 文档跳过; 返回 { added, skipped } */
export function addCarried(form, picked, t) {
  let added = 0
  let skipped = 0
  for (const c of picked) {
    if (inForm(form, c)) { skipped++; continue }
    form.items.push(itemFromCarry(c, t))
    added++
  }
  return { added, skipped }
}

/** 弹窗底部合计(只算勾选的) */
export function carryTotal(items = [], selected = new Set()) {
  return r2(items.filter(x => selected.has(x.carriedFromItemId)).reduce((s, x) => s + (Number(x.plannedHours) || 0), 0))
}

/** 「复制上周」按钮: 上周没有规划 → 置灰 + 提示 */
export function copyLastState(view) {
  const c = view?.copyLast
  return { disabled: !c?.hasPlan, fromWeek: c?.fromWeek || null }
}

export const SUGGEST_SOURCES = ['UNPLANNED', 'SAVED', 'DUE_SOON', 'DOC_OWNER']

/** 下周建议一行 → 选择器候选(交给 itemFromCandidate); 不能直接加的(别人的功能)返回 null */
export function candidateFromSuggestRow(r) {
  if (!r || r.addable === false) return null
  if (r.kind === 'CHORE' && r.workCategory) return { kind: 'CHORE', workCategory: r.workCategory }
  if (r.kind === 'TASK' && r.taskId) {
    return { kind: 'TASK', taskId: String(r.taskId), title: r.title, project: r.project || null, doc: r.doc || null, docItemNo: r.docItemNo ?? null, suggestedKrId: r.suggestedKrId ?? null }
  }
  return null
}

/** 建议栏里去掉已经在表单里的 */
export function visibleSuggestions(rows = [], form) {
  return rows.filter(r => !(r.kind === 'TASK' && form?.items?.some(it => it.kind === 'TASK' && String(it.taskId) === String(r.taskId))) &&
    !(r.kind === 'CHORE' && form?.items?.some(it => it.kind === 'CHORE' && it.workCategory === r.workCategory)))
}
