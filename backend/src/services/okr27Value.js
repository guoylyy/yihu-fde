// OKR 2.0(okr27) 0.8.16 OKR-23 交付价值折算 —— 取数 + 汇总到 KR / 人 / 月; 口径规则在 okr27ValueRules.js
//
// 口径存 app_settings okr27.valueMethod(A / B / C, 没有 = C)。数字不落库, 每次请求实时算, 所以「切换口径」= 改设置 +
// 跑一遍全年重算(recomputeYear: 把这一年有工时 / 有目标的人逐个算一遍, 记下人数与耗时到 okr27.valueRecalc), 页面上马上就是新口径。
//
// 汇总:
//   人 / 月 / 期: 本人(engineer)期内 SUBMITTED + APPROVED 的全部工时; 验收功能 = 负责人是本人、期内验收通过(VERIFIED 且 verified_at ∈ 期内,
//                或所属文档 accepted_at ∈ 期内, 与 AUTO_FEATURES 同口径)的功能; 项目数 = 这些工时与功能涉及的项目
//   KR: 工时按 OKR-12 的规则归到 KR(功能直接关联 → 来源文档关联, 按 KR 自己的期); 验收功能 = 这条 KR 的候选功能里期内验收的;
//       季 / 年 KR = 自己直接归属的 ∪ 子 KR 的(同一条工时 / 功能只算一次)
// 可见范围: 本人 / 主管评分范围(managerScoreScope)/ ADMIN; 其他人请求个人价值 403, 团队列表里不返回该人的价值字段。
import prisma from '../lib/prisma.js'
import { shanghaiDateKey } from './okrRules.js'
import { managerScoreScope, canSeeManagerScore } from './okrAccess.js'
import { Okr27Error, parsePeriodKey, periodKey, dbDateKey, keyToDate, addDays } from './okr27Rules.js'
import { computeOwnerYear } from './okr27Calc.js'
import { linkSegments, krOfTimesheet, featureCandidates, verifiedIn } from './okr27CalcRules.js'
import {
  VALUE_METHODS, DEFAULT_VALUE_METHOD, VALUE_METHOD_KEY, VALUE_RECALC_KEY, normalizeMethod, valueOf, valueByProject, slimValue
} from './okr27ValueRules.js'

const LEVEL_ORDER = { MONTH: 0, QUARTER: 1, YEAR: 2 }
const TS_STATUSES = ['SUBMITTED', 'APPROVED']
const sid = v => (v == null ? null : String(v))
const shKey = v => (v ? shanghaiDateKey(new Date(v)) : null)
/** 上海日期 key 的 00:00 → UTC 时刻 */
const shStart = k => new Date(keyToDate(k).getTime() - 8 * 3600e3)

// ---------------------------------------------------------------- 口径设置

export async function valueMethod(db = prisma) {
  const row = await db.appSetting.findUnique({ where: { key: VALUE_METHOD_KEY } }).catch(() => null)
  return normalizeMethod(row?.value) || DEFAULT_VALUE_METHOD
}

export async function lastRecalc(db = prisma) {
  const row = await db.appSetting.findUnique({ where: { key: VALUE_RECALC_KEY } }).catch(() => null)
  if (!row?.value) return null
  try { return JSON.parse(row.value) } catch { return null }
}

export async function valueSettings(viewer, { viaAssistant = false } = {}) {
  return {
    method: await valueMethod(), methods: VALUE_METHODS, defaultMethod: DEFAULT_VALUE_METHOD,
    recalc: await lastRecalc(), can: { edit: viewer?.role === 'ADMIN' && !viaAssistant }
  }
}

/** ADMIN 切换口径: 存设置 → 全年重算(返回人数 / 耗时)。口径没变也重算一遍(当「手动重算」用) */
export async function setValueMethod({ viewer, method, year, now = new Date() }) {
  if (viewer?.role !== 'ADMIN') throw new Okr27Error('VALUE_FORBIDDEN', '只有管理员能切换价值口径')
  const m = normalizeMethod(method)
  if (!m) throw new Okr27Error('BAD_REQUEST', '价值口径只能是 A / B / C')
  const before = await valueMethod()
  await prisma.appSetting.upsert({
    where: { key: VALUE_METHOD_KEY },
    update: { value: m, updatedBy: BigInt(viewer.id) },
    create: { key: VALUE_METHOD_KEY, value: m, updatedBy: BigInt(viewer.id) }
  })
  const recalc = await recomputeYear(year, { method: m, now })
  const info = { ...recalc, from: before, by: String(viewer.id) }
  await prisma.appSetting.upsert({
    where: { key: VALUE_RECALC_KEY },
    update: { value: JSON.stringify(info).slice(0, 1000), updatedBy: BigInt(viewer.id) },
    create: { key: VALUE_RECALC_KEY, value: JSON.stringify(info).slice(0, 1000), updatedBy: BigInt(viewer.id) }
  })
  return { method: m, previous: before, recalc: info }
}

// ---------------------------------------------------------------- 可见范围

/** 价值字段: 本人 / 主管评分范围 / ADMIN(managerScoreScope 对 dataScope=ALL 返回 null = 全部) */
export async function valueScope(viewer) {
  return managerScoreScope(viewer)
}
export const canSeeValue = (viewer, ownerId, scope) => canSeeManagerScore(viewer, ownerId, scope)

// ---------------------------------------------------------------- 取数

/** 项目: 名称 / 预算 / 项目总工时(全部人、全部期的 SUBMITTED + APPROVED) */
export async function projectContext(projectIds) {
  const ids = [...new Set([...projectIds].filter(Boolean).map(String))]
  if (!ids.length) return new Map()
  const big = ids.map(BigInt)
  const [rows, sums] = await Promise.all([
    prisma.project.findMany({ where: { id: { in: big } }, select: { id: true, name: true, budget: true } }),
    prisma.timesheet.groupBy({ by: ['projectId'], where: { projectId: { in: big }, deletedAt: null, status: { in: TS_STATUSES } }, _sum: { hours: true } })
  ])
  const total = new Map(sums.map(s => [String(s.projectId), Number(s._sum.hours || 0)]))
  return new Map(rows.map(p => [String(p.id), { id: String(p.id), name: p.name, budget: p.budget == null ? null : Number(p.budget), totalHours: total.get(String(p.id)) || 0 }]))
}

/** 一批工程师在 [S, E] 内验收通过的功能(负责人 = 工程师; 功能未删) → Map<engId, [{ id, projectId, verifiedKey, docAcceptedKey }]> */
export async function verifiedFeatures(engIds, S, E) {
  const ids = [...new Set(engIds.filter(Boolean).map(String))]
  const out = new Map(ids.map(id => [id, []]))
  if (!ids.length) return out
  const from = shStart(S)
  const to = shStart(addDays(E, 1))
  const docs = await prisma.requirementDoc.findMany({ where: { deletedAt: null, acceptedAt: { gte: from, lt: to } }, select: { id: true } })
  const docIds = docs.map(d => d.id)
  const rows = await prisma.task.findMany({
    where: {
      assigneeId: { in: ids.map(BigInt) }, deletedAt: null,
      OR: [{ status: 'VERIFIED', verifiedAt: { gte: from, lt: to } }, ...(docIds.length ? [{ requirementDocId: { in: docIds } }] : [])]
    },
    select: { id: true, projectId: true, assigneeId: true, status: true, verifiedAt: true, requirementDocId: true }
  })
  const docRows = rows.some(r => r.requirementDocId)
    ? await prisma.requirementDoc.findMany({ where: { id: { in: [...new Set(rows.filter(r => r.requirementDocId).map(r => r.requirementDocId))] } }, select: { id: true, acceptedAt: true, deletedAt: true } })
    : []
  const acc = new Map(docRows.map(d => [String(d.id), d.deletedAt ? null : shKey(d.acceptedAt)]))
  for (const t of rows) {
    const f = { id: String(t.id), projectId: sid(t.projectId), status: t.status, verifiedKey: shKey(t.verifiedAt), docAcceptedKey: t.requirementDocId ? acc.get(String(t.requirementDocId)) ?? null : null }
    if (!verifiedIn(f, S, E)) continue
    out.get(String(t.assigneeId))?.push(f)
  }
  return out
}

/** 期内验收的功能(从一个人的功能列表里按 [S, E] 再筛) */
const featuresIn = (list, S, E) => list.filter(f => verifiedIn(f, S, E))

/** period key(2027 / 2027-Q1 / 2027-01 / 2027-W02)→ 周期行 */
export async function periodByKey(raw) {
  const k = parsePeriodKey(raw)
  if (!k) throw new Okr27Error('BAD_REQUEST', 'period 格式: 2027 / 2027-Q1 / 2027-01 / 2027-W02')
  const p = await prisma.okr27Period.findUnique({ where: { type_year_seq: { type: k.type, year: k.year, seq: k.seq } } })
  if (!p) throw new Okr27Error('PERIOD_NOT_FOUND', `${periodKey(k)} 的 OKR 周期还没生成`)
  return { id: String(p.id), type: p.type, year: p.year, seq: p.seq, key: periodKey(p), start: dbDateKey(p.startDate), end: dbDateKey(p.endDate) }
}

// ---------------------------------------------------------------- 个人(年 → 月 / KR / 项目)

/**
 * 某人某年的交付价值: total(整年或指定期)+ byMonth(12 个月)+ byProject + byKr(每条年 / 季 / 月 KR)
 * opts.method: 不传 = 当前设置; opts.period: 只看这一期(周 / 月 / 季; 不传 = 整年)
 */
export async function personValue({ ownerId, year, method = null, period = null, now = new Date(), calc = null }) {
  const m = normalizeMethod(method) || await valueMethod()
  const c = calc || await computeOwnerYear(ownerId, year, { now })
  const d = c.data
  const engId = d.eng ? String(d.eng.id) : null
  const eng = engId ? await prisma.engineer.findUnique({ where: { id: BigInt(engId) }, select: { dailyRate: true } }) : null
  const yearP = d.periods.find(p => p.type === 'YEAR')
  const YS = yearP ? dbDateKey(yearP.startDate) : `${year}-01-01`
  const YE = yearP ? dbDateKey(yearP.endDate) : `${year}-12-31`
  const S = period ? period.start : YS
  const E = period ? period.end : YE
  const lo = S < YS ? S : YS
  const hi = E > YE ? E : YE
  const ts = d.timesheets.filter(t => t.workDate >= lo && t.workDate <= hi)
  const feats = engId ? (await verifiedFeatures([engId], lo, hi)).get(engId) : []

  // KR: 工时 / 功能归属(按 KR 自己的期)
  const periodById = new Map(d.periods.map(p => [String(p.id), p]))
  const krRows = d.objs.flatMap(o => o.keyResults.map(k => ({ id: String(k.id), periodId: String(o.periodId), parentKrId: sid(k.parentKrId) })))
  const krPeriod = new Map(krRows.map(k => [k.id, k.periodId]))
  const tsSet = new Map(krRows.map(k => [k.id, new Set()]))
  const ftSet = new Map(krRows.map(k => [k.id, new Set()]))
  const tasks = [...d.tasks.values()]
  const taskFeat = new Map()
  for (const pid of new Set(krRows.map(k => k.periodId))) {
    const p = periodById.get(pid)
    if (!p) continue
    const PS = dbDateKey(p.startDate)
    const PE = dbDateKey(p.endDate)
    const segs = linkSegments(d.links.filter(l => krPeriod.get(l.krId) === pid), PS, PE)
    for (const t of d.timesheets) {
      if (t.workDate < PS || t.workDate > PE || !t.taskId) continue
      const kr = krOfTimesheet(t, segs, d.taskDoc)
      if (kr && krPeriod.get(kr) === pid) tsSet.get(kr).add(t.id)
    }
    for (const k of krRows.filter(x => x.periodId === pid)) {
      for (const id of featureCandidates(k.id, segs, tasks)) {
        const t = d.tasks.get(id)
        if (!t || t.deletedAt || !engId || t.assigneeId !== engId) continue
        const doc = t.requirementDocId ? d.docs.get(t.requirementDocId) : null
        const f = { id, projectId: t.projectId, status: t.status, verifiedKey: shKey(t.verifiedAt), docAcceptedKey: doc && !doc.deletedAt ? shKey(doc.acceptedAt) : null }
        if (!verifiedIn(f, PS, PE)) continue
        taskFeat.set(id, f)
        ftSet.get(k.id).add(id)
      }
    }
  }
  // 季 / 年 KR ∪= 子 KR
  const ordered = [...krRows].sort((a, b) => (LEVEL_ORDER[periodById.get(a.periodId)?.type] ?? 9) - (LEVEL_ORDER[periodById.get(b.periodId)?.type] ?? 9))
  for (const k of ordered) {
    if (!k.parentKrId || !tsSet.has(k.parentKrId)) continue
    for (const id of tsSet.get(k.id)) tsSet.get(k.parentKrId).add(id)
    for (const id of ftSet.get(k.id)) ftSet.get(k.parentKrId).add(id)
  }
  const tsById = new Map(d.timesheets.map(t => [t.id, t]))
  const projects = await projectContext([...ts.map(t => t.projectId), ...feats.map(f => f.projectId), ...[...taskFeat.values()].map(f => f.projectId), ...[...tsSet.values()].flatMap(s => [...s].map(id => tsById.get(id)?.projectId))])
  const ctx = { method: m, dailyRate: eng?.dailyRate == null ? null : Number(eng.dailyRate), projects }

  const rowsIn = (A, B) => ts.filter(t => t.workDate >= A && t.workDate <= B)
  const totalRows = rowsIn(S, E)
  const totalFeats = featuresIn(feats, S, E)
  const total = valueOf(totalRows, totalFeats, ctx)
  const byMonth = period
    ? null
    : d.periods.filter(p => p.type === 'MONTH').sort((a, b) => a.seq - b.seq).map((p) => {
      const MS = dbDateKey(p.startDate)
      const ME = dbDateKey(p.endDate)
      return { key: periodKey(p), start: MS, end: ME, ...slimValue(valueOf(rowsIn(MS, ME), featuresIn(feats, MS, ME), ctx)) }
    })
  const byKr = {}
  for (const k of krRows) {
    const rows = [...tsSet.get(k.id)].map(id => tsById.get(id)).filter(Boolean)
    const fs = [...ftSet.get(k.id)].map(id => taskFeat.get(id)).filter(Boolean)
    byKr[k.id] = slimValue(valueOf(rows, fs, ctx))
  }
  return {
    method: m, year, period: period ? { key: period.key, type: period.type, start: S, end: E } : { key: String(year), type: 'YEAR', start: S, end: E },
    dailyRate: m === 'A' ? ctx.dailyRate : undefined,
    total: slimValue(total), byMonth, byProject: valueByProject(totalRows, totalFeats, ctx).map(slimProject), byKr
  }
}

const slimProject = p => ({ project: p.project, ...slimValue(p) })

// ---------------------------------------------------------------- 团队(一期, 多个人)

/**
 * 团队页「交付价值」列: 一批人在 [S, E] 内的价值(批量取数, 不按人逐个查)。
 * 只返回看得见的人(本人 / 主管评分范围 / ADMIN); 其余人在 rows 里没有(页面那一格显示空)
 */
export async function teamValue({ viewer, userIds, period, method = null }) {
  const m = normalizeMethod(method) || await valueMethod()
  const scope = await valueScope(viewer)
  const wanted = [...new Set(userIds.map(String))].filter(id => /^\d+$/.test(id))
  const visible = wanted.filter(id => canSeeValue(viewer, id, scope))
  const out = { method: m, period: { key: period.key, type: period.type, start: period.start, end: period.end }, rows: {}, hidden: wanted.length - visible.length }
  if (!visible.length) return out
  const engs = await prisma.engineer.findMany({ where: { userId: { in: visible.map(BigInt) } }, select: { id: true, userId: true, dailyRate: true } })
  const engOf = new Map(engs.map(e => [String(e.userId), e]))
  const engIds = engs.map(e => e.id)
  const rows = engIds.length
    ? await prisma.timesheet.findMany({
      where: { engineerId: { in: engIds }, deletedAt: null, status: { in: TS_STATUSES }, workDate: { gte: keyToDate(period.start), lte: keyToDate(period.end) } },
      select: { engineerId: true, projectId: true, hours: true }
    })
    : []
  const feats = await verifiedFeatures(engIds.map(String), period.start, period.end)
  const projects = await projectContext([...rows.map(r => r.projectId), ...[...feats.values()].flat().map(f => f.projectId)])
  const byEng = new Map()
  for (const r of rows) {
    const k = String(r.engineerId)
    if (!byEng.has(k)) byEng.set(k, [])
    byEng.get(k).push({ projectId: String(r.projectId), hours: Number(r.hours) })
  }
  for (const uid of visible) {
    const e = engOf.get(uid)
    const ctx = { method: m, dailyRate: e?.dailyRate == null ? null : Number(e.dailyRate), projects }
    out.rows[uid] = slimValue(valueOf(e ? byEng.get(String(e.id)) || [] : [], e ? feats.get(String(e.id)) || [] : [], ctx))
  }
  return out
}

// ---------------------------------------------------------------- 全年重算(切换口径时)

/**
 * 把某年所有「有工时或有目标」的人按新口径算一遍(年 / 月 / KR / 项目), 返回人数、合计与耗时。
 * 数字本来就是实时算的, 这一遍的意义: 切换后马上校验每个人都算得出来(算不出的计入 errors), 并给出「重算完成 · N 人 · x 秒」
 */
export async function recomputeYear(year, { method = null, now = new Date() } = {}) {
  const t0 = Date.now()
  const m = normalizeMethod(method) || await valueMethod()
  const periods = await prisma.okr27Period.findMany({ where: { year, type: { in: ['YEAR', 'QUARTER', 'MONTH'] } }, select: { id: true, type: true, startDate: true, endDate: true } })
  const yp = periods.find(p => p.type === 'YEAR')
  const S = yp ? dbDateKey(yp.startDate) : `${year}-01-01`
  const E = yp ? dbDateKey(yp.endDate) : `${year}-12-31`
  const [goalOwners, tsEngs] = await Promise.all([
    periods.length ? prisma.okrObjective.findMany({ where: { periodId: { in: periods.map(p => p.id) }, level: 'PERSONAL' }, select: { ownerId: true }, distinct: ['ownerId'] }) : [],
    prisma.timesheet.findMany({ where: { deletedAt: null, status: { in: TS_STATUSES }, workDate: { gte: keyToDate(S), lte: keyToDate(E) } }, select: { engineerId: true }, distinct: ['engineerId'] })
  ])
  const engUsers = tsEngs.length ? await prisma.engineer.findMany({ where: { id: { in: tsEngs.map(r => r.engineerId) } }, select: { userId: true } }) : []
  const owners = [...new Set([...goalOwners.map(o => String(o.ownerId)), ...engUsers.map(e => String(e.userId))])]
  let errors = 0
  let hours = 0
  let amount = 0
  let features = 0
  const CONCURRENCY = 4
  for (let i = 0; i < owners.length; i += CONCURRENCY) {
    const batch = owners.slice(i, i + CONCURRENCY)
    const res = await Promise.all(batch.map(id => personValue({ ownerId: id, year, method: m, now }).catch((e) => { console.error('[okr27Value recompute]', id, e.message); return null })))
    for (const r of res) {
      if (!r) { errors++; continue }
      hours += r.total.hours
      features += r.total.features
      if (r.total.amount != null) amount += r.total.amount
    }
  }
  return {
    year, method: m, people: owners.length, errors, ms: Date.now() - t0, at: new Date().toISOString(),
    totals: { hours: Math.round(hours * 100) / 100, features, amount: m === 'C' ? null : Math.round(amount * 100) / 100 }
  }
}
