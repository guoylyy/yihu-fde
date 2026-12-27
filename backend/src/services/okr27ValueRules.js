// OKR 2.0(okr27) 0.8.16 OKR-23 交付价值折算 —— 纯规则(不碰库), 口径见 docs/需求-OKR-2027-v2.md OKR-23 / 待确认 Q1(老板定默认 C)
//
//   A 工时成本   = 工时 × 工程师日费率 ÷ 8(engineers.daily_rate; 为空 → 「—」+ 缺少费率)
//   B 预算分摊   = Σ_项目 项目预算 × 本人在该项目的工时 ÷ 项目总工时(projects.budget; 项目总工时 = 该项目全部 SUBMITTED + APPROVED 工时,
//                  不限人、不限期)。等价于「功能价值 = 预算 × 功能工时 ÷ 项目总工时, 再按工时归到人」。预算为空的项目这部分「—」
//   C 不折算金额 = 项目数 + 验收功能数 + 工时(默认)
// 工时一律只算 SUBMITTED + APPROVED(与 OKR-12 结算前口径一致); 金额按分取整(每个项目先取整再相加)。
import { cents, hoursOf } from './okr27CalcRules.js'

export const VALUE_METHODS = ['A', 'B', 'C']
export const DEFAULT_VALUE_METHOD = 'C'
export const VALUE_METHOD_KEY = 'okr27.valueMethod'
export const VALUE_RECALC_KEY = 'okr27.valueRecalc'

/** 'a' / 'B' → 'A' / 'B'; 不认识 → null */
export function normalizeMethod(raw) {
  const m = String(raw ?? '').trim().toUpperCase()
  return VALUE_METHODS.includes(m) ? m : null
}

const num = v => (v == null || v === '' ? null : Number(v))
/** 元 → 分(整数) */
const yuanCents = v => Math.round(Number(v) * 100)

/**
 * 一组工时 + 验收功能 → 交付价值
 * rows:     [{ projectId, hours }](已筛到期内)
 * features: [{ id, projectId }](期内验收通过的功能, 已去重)
 * ctx:      { method, dailyRate: number|null, projects: Map<projectId, { id, name, budget: number|null, totalHours: number }> }
 * 返回 { method, hours, projects, features, amount(元, C 或全部缺数据时 null), missing: 'RATE'|'BUDGET'|null, partial, missingProjects, formula }
 */
export function valueOf(rows = [], features = [], ctx = {}) {
  const method = normalizeMethod(ctx.method) || DEFAULT_VALUE_METHOD
  const byProject = new Map()
  let totalCents = 0
  for (const r of rows) {
    const c = cents(r.hours)
    totalCents += c
    const pid = r.projectId == null ? null : String(r.projectId)
    byProject.set(pid, (byProject.get(pid) || 0) + c)
  }
  const projectIds = new Set([...byProject.keys(), ...features.map(f => (f.projectId == null ? null : String(f.projectId)))].filter(Boolean))
  const hours = hoursOf(totalCents)
  const base = { method, hours, projects: projectIds.size, features: features.length }
  if (method === 'C') {
    return { ...base, amount: null, missing: null, partial: false, missingProjects: [], formula: { method, projects: base.projects, features: base.features, hours } }
  }
  if (method === 'A') {
    const rate = num(ctx.dailyRate)
    if (!(rate > 0)) {
      return { ...base, amount: null, missing: 'RATE', partial: false, missingProjects: [], formula: { method, hours, rate: null, amount: null } }
    }
    // 金额(分) = 工时 × 日费率(分) ÷ 8 = 工时(百分之一小时) × 日费率(分) ÷ 800, 按分取整
    const amountCents = Math.round((totalCents * yuanCents(rate)) / 800)
    const amount = amountCents / 100
    return { ...base, amount, missing: null, partial: false, missingProjects: [], formula: { method, hours, rate, amount } }
  }
  // B
  const parts = []
  let known = 0
  let anyKnown = false
  const missingProjects = []
  for (const [pid, c] of byProject) {
    if (!c) continue
    const p = pid ? ctx.projects?.get(pid) : null
    const budget = num(p?.budget)
    const totalHours = num(p?.totalHours)
    const totalC = totalHours == null ? 0 : cents(totalHours)
    if (budget > 0 && totalC > 0) {
      const partCents = Math.round((yuanCents(budget) * c) / totalC)
      known += partCents
      anyKnown = true
      parts.push({ projectId: pid, name: p?.name ?? null, hours: hoursOf(c), budget, totalHours, amount: partCents / 100 })
    } else {
      missingProjects.push({ id: pid, name: p?.name ?? null })
      parts.push({ projectId: pid, name: p?.name ?? null, hours: hoursOf(c), budget: budget > 0 ? budget : null, totalHours, amount: null })
    }
  }
  parts.sort((a, b) => (b.hours - a.hours) || String(a.projectId).localeCompare(String(b.projectId)))
  const allMissing = !anyKnown && missingProjects.length > 0
  return {
    ...base,
    amount: allMissing ? null : known / 100,
    missing: allMissing ? 'BUDGET' : null,
    partial: anyKnown && missingProjects.length > 0,
    missingProjects,
    formula: { method, parts }
  }
}

/** 按项目拆开(「交付价值」明细里每个项目一行; 缺费率 / 预算的那行 amount = null) */
export function valueByProject(rows = [], features = [], ctx = {}) {
  const ids = new Set([...rows.map(r => String(r.projectId)), ...features.map(f => String(f.projectId))].filter(v => v && v !== 'null'))
  return [...ids].map((pid) => {
    const p = ctx.projects?.get(pid)
    const v = valueOf(rows.filter(r => String(r.projectId) === pid), features.filter(f => String(f.projectId) === pid), ctx)
    return { project: { id: pid, name: p?.name ?? null, budget: num(p?.budget) }, ...v }
  }).sort((a, b) => (b.hours - a.hours) || a.project.id.localeCompare(b.project.id))
}

/** 只留页面要的字段(formula 留着做悬停公式; locked / lockedParts = 0.8.17 月结快照标记) */
export function slimValue(v) {
  if (!v) return null
  const out = { method: v.method, hours: v.hours, projects: v.projects, features: v.features, amount: v.amount, missing: v.missing, partial: v.partial, missingProjects: v.missingProjects, formula: v.formula }
  if (v.locked) out.locked = v.locked
  if (v.lockedParts?.length) out.lockedParts = v.lockedParts
  return out
}

// ---------------------------------------------------------------- 0.8.17 月结快照: 拼段

/**
 * 一段区间按自然月切开, 分成「已结算的整月 / 已结算月里的一部分 / 未结算(实时)」三类。
 * months: 已做价值快照的月 [{ id, key, start, end, valueSettledAt }](start / end = 上海日期 key)
 * 返回 { whole: [month], partial: [{ month, start, end }], live: [[a, b], ...] }(live 是没被已结算月盖住的子区间)
 */
export function splitByMonths(S, E, months = []) {
  const whole = []
  const partial = []
  const covered = []
  for (const m of [...months].sort((a, b) => (a.start < b.start ? -1 : 1))) {
    if (m.end < S || m.start > E) continue
    const a = m.start > S ? m.start : S
    const b = m.end < E ? m.end : E
    if (a === m.start && b === m.end) whole.push(m)
    else partial.push({ month: m, start: a, end: b })
    covered.push([a, b])
  }
  const live = []
  let cur = S
  for (const [a, b] of covered) {
    if (a > cur) live.push([cur, dayBefore(a)])
    const next = dayAfter(b)
    if (next > cur) cur = next
  }
  if (cur <= E) live.push([cur, E])
  return { whole, partial, live }
}
const shift = (k, d) => { const t = new Date(`${k}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10) }
const dayBefore = k => shift(k, -1)
const dayAfter = k => shift(k, 1)

/**
 * 多段价值拼成一个(年 / 季 / 跨月的周, 其中有的月已结算):
 *   工时相加; 项目数、验收功能数按 id 去重; 金额 = 有金额的段相加(全都没有 → null);
 *   展示口径 = method(当前口径, 只影响未结算段); 已结算段保留各自结算时的口径与数字。
 * parts: [{ key, value(valueOf 结果), projectIds, featureIds, locked: { method, settledAt, source } | null }]
 * 只有一段时原样返回(带上 locked)。
 */
export function composeValue(parts = [], method = DEFAULT_VALUE_METHOD) {
  const m = normalizeMethod(method) || DEFAULT_VALUE_METHOD
  const ps = parts.filter(Boolean)
  if (ps.length === 1) {
    const p = ps[0]
    return { ...p.value, ...(p.locked ? { locked: { key: p.key, ...p.locked } } : {}) }
  }
  const projectIds = new Set()
  const featureIds = new Set()
  let hoursC = 0
  let amountC = 0
  let anyAmount = false
  let noAmountPart = false // 有工时 / 功能却没有金额的段(缺费率 / 预算, 或该月按 C 结算)
  let partialPart = false
  const reasons = []
  const missingProjects = new Map()
  for (const p of ps) {
    const v = p.value || {}
    hoursC += cents(v.hours || 0)
    for (const id of p.projectIds || []) projectIds.add(String(id))
    for (const id of p.featureIds || []) featureIds.add(String(id))
    const busy = (v.hours || 0) > 0 || (v.features || 0) > 0
    if (v.amount != null) { amountC += Math.round(v.amount * 100); anyAmount = true } else if (busy) {
      noAmountPart = true
      if (v.missing) reasons.push(v.missing)
    }
    if (v.partial) partialPart = true
    for (const mp of v.missingProjects || []) missingProjects.set(String(mp.id), mp)
  }
  const hours = hoursOf(hoursC)
  const formula = {
    method: m,
    composed: true,
    parts: ps.map(p => ({ key: p.key, method: p.value?.method ?? m, locked: !!p.locked, settledAt: p.locked?.settledAt ?? null, hours: p.value?.hours ?? 0, amount: p.value?.amount ?? null, missing: p.value?.missing ?? null, formula: p.value?.formula ?? null }))
  }
  const out = {
    method: m, hours, projects: projectIds.size, features: featureIds.size,
    amount: anyAmount && m !== 'C' ? amountC / 100 : null,
    missing: null, partial: false,
    missingProjects: [...missingProjects.values()],
    formula,
    lockedParts: ps.filter(p => p.locked).map(p => ({ key: p.key, ...p.locked }))
  }
  if (m === 'C') return out // C 只看项目数 / 功能数 / 工时
  if (!anyAmount) out.missing = reasons[0] ?? null
  else out.partial = noAmountPart || partialPart
  return out
}
