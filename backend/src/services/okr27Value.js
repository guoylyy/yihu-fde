// OKR 2.0(okr27) 0.8.16 OKR-23 交付价值折算 —— 取数 + 汇总到 KR / 人 / 月; 口径规则在 okr27ValueRules.js
//
// 0.8.17: 月结时(okr27KrSettleTick)每人每月一行快照落 okr27_value_snapshots(三种口径都算, method = 结算时口径), 已结算月读快照;
//        跨已结算月的区间(年 / 季 / 跨月周)由 rangeValue 拼段。下面「不落库」只指未结算的月。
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
  VALUE_METHODS, DEFAULT_VALUE_METHOD, VALUE_METHOD_KEY, VALUE_RECALC_KEY, normalizeMethod, valueOf, valueByProject, slimValue,
  splitByMonths, composeValue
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

export async function valueSettings(viewer, { viaAssistant = false, year = null } = {}) {
  const edit = viewer?.role === 'ADMIN' && !viaAssistant
  return {
    method: await valueMethod(), methods: VALUE_METHODS, defaultMethod: DEFAULT_VALUE_METHOD,
    recalc: await lastRecalc(), can: { edit, resettle: edit },
    // 0.8.17: 该年已结算(价值已冻结)的期; 切换口径只影响其余的月
    year, locks: year ? await valueLocks(year) : []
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

// ---------------------------------------------------------------- 个人: 取数(各口径共用)

/**
 * 某人某年算价值要的全部数据(与口径无关): 全年工时、验收功能、KR 归属(工时 / 功能集合)、项目上下文、日费率。
 * personValue 和月结快照(settleValuePeriod)共用; calc 可传入已算好的 computeOwnerYear 结果
 */
export async function personBase({ ownerId, year, now = new Date(), calc = null, period = null }) {
  const c = calc || await computeOwnerYear(ownerId, year, { now })
  const d = c.data
  const engId = d.eng ? String(d.eng.id) : null
  const eng = engId ? await prisma.engineer.findUnique({ where: { id: BigInt(engId) }, select: { dailyRate: true } }) : null
  const yearP = d.periods.find(p => p.type === 'YEAR')
  const YS = yearP ? dbDateKey(yearP.startDate) : `${year}-01-01`
  const YE = yearP ? dbDateKey(yearP.endDate) : `${year}-12-31`
  const lo = period && period.start < YS ? period.start : YS
  const hi = period && period.end > YE ? period.end : YE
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
  return { d, engId, dailyRate: eng?.dailyRate == null ? null : Number(eng.dailyRate), YS, YE, ts, feats, krRows, periodById, tsSet, ftSet, taskFeat, tsById, projects }
}

/** 某个 KR 的价值(工时 / 功能按 OKR-12 归属) */
function krValue(base, krId, ctx) {
  const rows = [...base.tsSet.get(krId)].map(id => base.tsById.get(id)).filter(Boolean)
  const fs = [...base.ftSet.get(krId)].map(id => base.taskFeat.get(id)).filter(Boolean)
  return slimValue(valueOf(rows, fs, ctx))
}

// ---------------------------------------------------------------- 0.8.17 月结快照: 读

const idsOf = (rows, feats) => ({
  projectIds: [...new Set([...rows.map(r => r.projectId), ...feats.map(f => f.projectId)].filter(v => v != null).map(String))],
  featureIds: [...new Set(feats.map(f => String(f.id)))]
})
/** 按项目拆, 每个项目带上自己的功能 id(拼段时按 id 去重) */
const projectsOf = (rows, feats, ctx) => valueByProject(rows, feats, ctx).map(p => ({ ...slimProject(p), featureIds: feats.filter(f => String(f.projectId) === p.project.id).map(f => String(f.id)) }))

/** 一段实时数据 → 拼段用的一段 */
function livePart(key, rows, feats, ctx, withProjects) {
  return { key, value: valueOf(rows, feats, ctx), ...idsOf(rows, feats), locked: null, byProject: withProjects ? projectsOf(rows, feats, ctx) : null }
}
const lockOf = snap => ({ method: snap.method, settledAt: snap.settledAt, source: snap.source })
/** 快照里冻结的分子分母 → 计算上下文(已结算月里的一部分区间用) */
function frozenCtx(snap, liveCtx) {
  const projects = new Map(liveCtx.projects)
  for (const [id, p] of snap.detail?.ctx?.projects || []) projects.set(String(id), p)
  return { method: snap.method, dailyRate: snap.detail?.ctx?.dailyRate ?? null, projects }
}

/**
 * 一段区间 [S, E] 的价值, 已结算的月读快照:
 *   整月已结算 → 该月快照(结算时的口径与数字; 这人那个月没有快照 = 结算时没有数据 → 0, 也锁定)
 *   已结算月里的一部分(如跨月的周)→ 用该月快照的口径和分母(日费率 / 预算 / 项目累计工时), 只计结算前录入的工时
 *   未结算的部分 → 当前口径实时算(全部未结算时与 0.8.16 完全一样)
 * months: 区间涉及的已结算月; snaps: Map<periodId, 快照行>(这个人的)
 */
export function rangeValue({ S, E, rows, feats, ctx, months = [], snaps = new Map(), withProjects = false }) {
  const inR = (A, B) => rows.filter(t => t.workDate >= A && t.workDate <= B)
  const fIn = (A, B) => feats.filter(f => verifiedIn(f, A, B))
  const split = splitByMonths(S, E, months)
  if (!split.whole.length && !split.partial.length) {
    const r = inR(S, E)
    const f = fIn(S, E)
    return { value: valueOf(r, f, ctx), byProject: withProjects ? projectsOf(r, f, ctx) : null }
  }
  const parts = []
  const zero = m => ({ key: m.key, value: valueOf([], [], ctx), projectIds: [], featureIds: [], locked: { method: ctx.method, settledAt: m.valueSettledAt, source: 'SETTLE', empty: true }, byProject: withProjects ? [] : null })
  for (const m of split.whole) {
    const snap = snaps.get(String(m.id))
    if (!snap) { parts.push(zero(m)); continue }
    parts.push({ key: m.key, value: snap.result?.total ?? valueOf([], [], ctx), projectIds: snap.detail?.projectIds || [], featureIds: snap.detail?.featureIds || [], locked: lockOf(snap), byProject: withProjects ? (snap.result?.byProject || []) : null })
  }
  for (const { month: m, start: a, end: b } of split.partial) {
    const snap = snaps.get(String(m.id))
    if (!snap) { parts.push(zero(m)); continue }
    // 结算前录入的才算: 以快照行实际写入的时刻为界(updated_at, 墙上时间; 重算会刷新它)
    const cut = new Date(snap.updatedAt || m.valueSettledAt).getTime()
    const r = inR(a, b).filter(t => !t.createdAt || new Date(t.createdAt).getTime() <= cut)
    const f = fIn(a, b)
    parts.push({ ...livePart(m.key, r, f, frozenCtx(snap, ctx), withProjects), locked: lockOf(snap) })
  }
  if (split.live.length) {
    const inLive = k => split.live.some(([a, b]) => k >= a && k <= b)
    const r = rows.filter(t => inLive(t.workDate))
    const f = feats.filter(x => split.live.some(([a, b]) => verifiedIn(x, a, b)))
    parts.push(livePart('LIVE', r, f, ctx, withProjects))
  }
  const value = composeValue(parts, ctx.method)
  let byProject = null
  if (withProjects) {
    const byPid = new Map()
    for (const p of parts) {
      for (const x of p.byProject || []) {
        const pid = x.project.id
        if (!byPid.has(pid)) byPid.set(pid, { project: x.project, parts: [] })
        byPid.get(pid).parts.push({ key: p.key, value: x, projectIds: [pid], featureIds: x.featureIds || [], locked: p.locked })
      }
    }
    byProject = [...byPid.values()].map(({ project, parts: ps }) => ({ project, ...slimValue(composeValue(ps, ctx.method)) }))
      .sort((a, b) => (b.hours - a.hours) || a.project.id.localeCompare(b.project.id))
  }
  return { value, byProject }
}

/** 某段时间涉及的「价值已结算」的月(上海日期 key) */
export async function settledMonths(S, E) {
  const rows = await prisma.okr27Period.findMany({
    where: { type: 'MONTH', valueSettledAt: { not: null }, startDate: { lte: keyToDate(E) }, endDate: { gte: keyToDate(S) } },
    select: { id: true, type: true, year: true, seq: true, startDate: true, endDate: true, valueSettledAt: true }
  })
  return rows.map(p => ({ id: String(p.id), key: periodKey(p), start: dbDateKey(p.startDate), end: dbDateKey(p.endDate), valueSettledAt: p.valueSettledAt }))
}

/** 一批人在这些期的快照 → Map<userId, Map<periodId, 快照>> */
export async function snapshotsOf(userIds, periodIds) {
  const out = new Map()
  if (!userIds.length || !periodIds.length) return out
  const rows = await prisma.okr27ValueSnapshot.findMany({ where: { userId: { in: userIds.map(BigInt) }, periodId: { in: periodIds.map(BigInt) } } })
  for (const r of rows) {
    const u = String(r.userId)
    if (!out.has(u)) out.set(u, new Map())
    out.get(u).set(String(r.periodId), r)
  }
  return out
}

// ---------------------------------------------------------------- 个人(年 → 月 / KR / 项目)

/**
 * 某人某年的交付价值: total(整年或指定期)+ byMonth(12 个月)+ byProject + byKr(每条年 / 季 / 月 KR)
 * opts.method: 不传 = 当前设置(只影响未结算的月); opts.period: 只看这一期(周 / 月 / 季; 不传 = 整年)
 * 0.8.17: 已结算的月读快照(带 locked), 跨已结算月的合计带 lockedParts; 已结算期的 KR 读该期快照
 */
export async function personValue({ ownerId, year, method = null, period = null, now = new Date(), calc = null }) {
  const m = normalizeMethod(method) || await valueMethod()
  const base = await personBase({ ownerId, year, now, calc, period })
  const { d, YS, YE } = base
  const S = period ? period.start : YS
  const E = period ? period.end : YE
  const ctx = { method: m, dailyRate: base.dailyRate, projects: base.projects }
  const lo = S < YS ? S : YS
  const hi = E > YE ? E : YE
  const months = await settledMonths(lo, hi)
  // 本年已结算的季 / 年(KR 价值读快照)
  const settledIds = [...months.map(x => x.id), ...d.periods.filter(p => p.valueSettledAt && p.type !== 'MONTH').map(p => String(p.id))]
  const snaps = (await snapshotsOf([String(ownerId)], settledIds)).get(String(ownerId)) || new Map()
  const range = (A, B, withProjects = false) => rangeValue({ S: A, E: B, rows: base.ts, feats: base.feats, ctx, months, snaps, withProjects })

  const tot = range(S, E, true)
  const byMonth = period
    ? null
    : d.periods.filter(p => p.type === 'MONTH').sort((a, b) => a.seq - b.seq).map((p) => {
      const MS = dbDateKey(p.startDate)
      const ME = dbDateKey(p.endDate)
      return { key: periodKey(p), start: MS, end: ME, ...slimValue(range(MS, ME).value) }
    })
  const byKr = {}
  for (const k of base.krRows) {
    const snap = snaps.get(k.periodId)
    const frozen = snap?.result?.byKr?.[k.id]
    byKr[k.id] = frozen ? { ...frozen, locked: { key: periodKey(base.periodById.get(k.periodId)), ...lockOf(snap) } } : krValue(base, k.id, ctx)
  }
  return {
    method: m, year, period: period ? { key: period.key, type: period.type, start: S, end: E } : { key: String(year), type: 'YEAR', start: S, end: E },
    dailyRate: m === 'A' ? ctx.dailyRate : undefined,
    total: slimValue(tot.value), byMonth, byProject: tot.byProject, byKr
  }
}

const slimProject = p => ({ project: p.project, ...slimValue(p) })

// ---------------------------------------------------------------- 团队(一期, 多个人)

/**
 * 团队页「交付价值」列: 一批人在 [S, E] 内的价值(批量取数, 不按人逐个查)。
 * 只返回看得见的人(本人 / 主管评分范围 / ADMIN); 其余人在 rows 里没有(页面那一格显示空)
 * 0.8.17: 涉及已结算的月时按 rangeValue 读快照(过去的周 / 月不随补报工时变化)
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
      select: { engineerId: true, projectId: true, hours: true, workDate: true, createdAt: true }
    })
    : []
  const feats = await verifiedFeatures(engIds.map(String), period.start, period.end)
  const projects = await projectContext([...rows.map(r => r.projectId), ...[...feats.values()].flat().map(f => f.projectId)])
  const months = await settledMonths(period.start, period.end)
  const snaps = months.length ? await snapshotsOf(visible, months.map(x => x.id)) : new Map()
  const byEng = new Map()
  for (const r of rows) {
    const k = String(r.engineerId)
    if (!byEng.has(k)) byEng.set(k, [])
    byEng.get(k).push({ projectId: String(r.projectId), hours: Number(r.hours), workDate: dbDateKey(r.workDate), createdAt: r.createdAt })
  }
  for (const uid of visible) {
    const e = engOf.get(uid)
    const ctx = { method: m, dailyRate: e?.dailyRate == null ? null : Number(e.dailyRate), projects }
    const r = rangeValue({ S: period.start, E: period.end, rows: e ? byEng.get(String(e.id)) || [] : [], feats: e ? feats.get(String(e.id)) || [] : [], ctx, months, snaps: snaps.get(uid) || new Map() })
    out.rows[uid] = slimValue(r.value)
  }
  return out
}

// ---------------------------------------------------------------- 0.8.17 月结快照: 写

/**
 * 给一期(月 / 季 / 年)落价值快照, 每人一行(okr27_value_snapshots), 三种口径都算(A / B / C), method = 当前口径(之后只按它展示)。
 * 月: 这个月有工时(SUBMITTED / APPROVED)的人 ∪ 当年有个人目标的人; 季 / 年: 本期有个人目标的人(季 / 年只冻结 KR 价值, 合计永远由月拼出来)。
 * 最后写 period.value_settled_at。okr27KrSettleTick 在标记期已结算之前调用; ADMIN「重算已结算月」也走这里(source = RECALC)。
 */
export async function settleValuePeriod(period, { now = new Date(), method = null, source = 'SETTLE', by = null, extraUserIds = [] } = {}) {
  const m = normalizeMethod(method) || await valueMethod()
  const S = dbDateKey(period.startDate)
  const E = dbDateKey(period.endDate)
  const owners = new Set(extraUserIds.map(String))
  if (period.type === 'MONTH') {
    const yearPeriods = await prisma.okr27Period.findMany({ where: { year: period.year, type: { in: ['YEAR', 'QUARTER', 'MONTH'] } }, select: { id: true } })
    const [goalOwners, tsEngs] = await Promise.all([
      prisma.okrObjective.findMany({ where: { periodId: { in: yearPeriods.map(p => p.id) }, level: 'PERSONAL' }, select: { ownerId: true }, distinct: ['ownerId'] }),
      prisma.timesheet.findMany({ where: { deletedAt: null, status: { in: TS_STATUSES }, workDate: { gte: keyToDate(S), lte: keyToDate(E) } }, select: { engineerId: true }, distinct: ['engineerId'] })
    ])
    const engUsers = tsEngs.length ? await prisma.engineer.findMany({ where: { id: { in: tsEngs.map(r => r.engineerId) } }, select: { userId: true } }) : []
    for (const o of goalOwners) owners.add(String(o.ownerId))
    for (const e of engUsers) owners.add(String(e.userId))
  } else {
    const goalOwners = await prisma.okrObjective.findMany({ where: { periodId: period.id, level: 'PERSONAL' }, select: { ownerId: true }, distinct: ['ownerId'] })
    for (const o of goalOwners) owners.add(String(o.ownerId))
  }
  let n = 0
  for (const ownerId of owners) {
    const base = await personBase({ ownerId, year: period.year, now, period: { start: S, end: E } })
    const rows = base.ts.filter(t => t.workDate >= S && t.workDate <= E)
    const feats = base.feats.filter(f => verifiedIn(f, S, E))
    const krs = base.krRows.filter(k => k.periodId === String(period.id))
    const results = {}
    for (const mm of VALUE_METHODS) {
      const ctx = { method: mm, dailyRate: base.dailyRate, projects: base.projects }
      results[mm] = {
        total: slimValue(valueOf(rows, feats, ctx)),
        byProject: projectsOf(rows, feats, ctx),
        byKr: Object.fromEntries(krs.map(k => [k.id, krValue(base, k.id, ctx)]))
      }
    }
    const r = results[m]
    const ids = idsOf(rows, feats)
    const usedProjects = [...new Set([...ids.projectIds, ...krs.flatMap(k => [...base.tsSet.get(k.id)].map(id => base.tsById.get(id)?.projectId))].filter(Boolean).map(String))]
    const detail = {
      results: Object.fromEntries(VALUE_METHODS.map(mm => [mm, results[mm].total])),
      ...ids,
      ctx: { dailyRate: base.dailyRate, projects: usedProjects.map(id => [id, base.projects.get(id) ?? null]).filter(([, p]) => p) }
    }
    const data = {
      method: m, hours: r.total.hours, amount: r.total.amount, features: r.total.features, projects: r.total.projects,
      result: { total: r.total, byProject: r.byProject, byKr: r.byKr }, detail, source, settledAt: now, recalcBy: by ? BigInt(by) : null
    }
    await prisma.okr27ValueSnapshot.upsert({
      where: { periodId_userId: { periodId: period.id, userId: BigInt(ownerId) } },
      create: { periodId: period.id, userId: BigInt(ownerId), ...data },
      update: data
    })
    n++
  }
  await prisma.okr27Period.update({ where: { id: period.id }, data: { valueSettledAt: now } })
  return { period: periodKey(period), method: m, people: n }
}

/** 某期快照的合计(重算前后对比 / 设置页) */
async function snapshotTotals(periodId) {
  const rows = await prisma.okr27ValueSnapshot.findMany({ where: { periodId: BigInt(periodId) }, select: { method: true, hours: true, amount: true, features: true } })
  const methods = {}
  for (const r of rows) methods[r.method] = (methods[r.method] || 0) + 1
  return {
    people: rows.length, methods,
    hours: Math.round(rows.reduce((s, r) => s + r.hours, 0) * 100) / 100,
    amount: rows.some(r => r.amount != null) ? Math.round(rows.reduce((s, r) => s + (r.amount || 0), 0) * 100) / 100 : null,
    features: rows.reduce((s, r) => s + r.features, 0)
  }
}

/**
 * ADMIN 显式「重算已结算月(写审计)」: 按当前口径、当前数据重算这一期的快照并覆盖(原来有快照的人也一起重算)。
 * 只能重算已经做过价值快照的期(否则 409 VALUE_NOT_SETTLED)。返回前后合计, 路由写审计 okr27.value.resettle
 */
export async function resettleValuePeriod({ viewer, key, now = new Date() }) {
  if (viewer?.role !== 'ADMIN') throw new Okr27Error('VALUE_FORBIDDEN', '只有管理员能重算已结算月的价值')
  const k = parsePeriodKey(key)
  if (!k || k.type === 'WEEK') throw new Okr27Error('BAD_REQUEST', 'period 格式: 2027-01 / 2027-Q1 / 2027')
  const p = await prisma.okr27Period.findUnique({ where: { type_year_seq: { type: k.type, year: k.year, seq: k.seq } } })
  if (!p) throw new Okr27Error('PERIOD_NOT_FOUND', `${periodKey(k)} 的 OKR 周期还没生成`)
  if (!p.valueSettledAt) throw new Okr27Error('VALUE_NOT_SETTLED', `${periodKey(p)} 还没结算, 价值本来就是实时算的`)
  const before = await snapshotTotals(p.id)
  const existing = await prisma.okr27ValueSnapshot.findMany({ where: { periodId: p.id }, select: { userId: true } })
  const r = await settleValuePeriod(p, { now, source: 'RECALC', by: viewer.id, extraUserIds: existing.map(x => String(x.userId)) })
  const after = await snapshotTotals(p.id)
  return { period: periodKey(p), method: r.method, people: r.people, before, after, settledAt: now }
}

/** 设置页: 某年已结算(价值已冻结)的期, 每期按口径的人数 */
export async function valueLocks(year) {
  const ps = await prisma.okr27Period.findMany({ where: { year, type: { in: ['MONTH', 'QUARTER', 'YEAR'] }, valueSettledAt: { not: null } }, orderBy: [{ type: 'asc' }, { seq: 'asc' }] })
  const out = []
  for (const p of ps.sort((a, b) => (LEVEL_ORDER[a.type] - LEVEL_ORDER[b.type]) || a.seq - b.seq)) {
    const t = await snapshotTotals(p.id)
    const src = await prisma.okr27ValueSnapshot.findFirst({ where: { periodId: p.id }, orderBy: { updatedAt: 'desc' }, select: { source: true } })
    out.push({ key: periodKey(p), type: p.type, settledAt: p.valueSettledAt, people: t.people, methods: t.methods, source: src?.source ?? null })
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
