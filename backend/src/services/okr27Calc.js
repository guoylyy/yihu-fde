// OKR 2.0(okr27) P0-b1: KR 自动计算与逐级汇总(OKR-12)、月度结算快照、KR 明细(GET /krs/:id/breakdown)、我的 OKR 树(OKR-14)。
// 纯规则在 okr27CalcRules.js; 口径见 docs/需求-OKR-2027-v2.md 5.2 / 5.4。
//
// 一次算一个人一整年(年 / 季 / 月 O 与 KR、全年工时、全部 KR 关联), 页面上的年 / 季 / 月 / O / 个人达成率都从这里出:
//   AUTO_HOURS    = min(1, A ÷ T), A = 本人在关联功能 / 文档上的工时(work_date ∈ 期内); 结算前计 SUBMITTED + APPROVED(待审部分单列 pendingHours),
//                   结算快照只计 APPROVED。工时 → KR: 功能的直接关联 → 来源文档的关联 → 都没有不计(okr27CalcRules.krOfTimesheet)
//   AUTO_FEATURES = min(1, F ÷ T), F = 期内验收通过的关联功能数(去重, 只算负责人 = 本人): VERIFIED 且 verified_at ∈ 期内, 或文档 accepted_at ∈ 期内
//   MILESTONE / BINARY / PERCENT / NUMBER 沿用 krProgress(人填 currentValue)
//   有子 KR 的季 / 年 KR = Σ(p_子 × 拆解权重) ÷ Σ 权重(没开始的子周期按 0); O = Σ(KR × 权重); 个人某期 = Σ(O × 权重)(DROPPED 不计)
// 结算: 月 / 季 / 年周期过完后次月 5 日 02:00(okr27KrSettleTick, cron 每小时补跑)给该期每条 KR 写 okr27_kr_snapshots(SETTLED),
//   之后这条 KR 的数字只认快照(补录 / 审批工时不再改); period.settled_at 落库, 页面显示锁标「1 月已结算」。
// 单条 KR 算出异常时不抛给整页: 该条 error=true, 页面显示「计算失败」(不显示 0)。
// 0.8.14 OKR-17 主管复核: 某条 KR 有复核记录(okr27_kr_reviews, 只增不改, 最新一条生效)时, 这条 KR 的达成率 = 复核值,
//   系统值留在 systemProgress(页面灰显); 往上的季 / 年汇总、O、个人某期都按复核值重算(已结算的上级快照不动)。
//   结算快照 / auto_progress 写回存的都是系统值, 复核在读的时候套上去。
import prisma from '../lib/prisma.js'
import { shanghaiDateKey, krProgress, objectiveProgress, personProgress, parseMilestones, weekKey } from './okrRules.js'
import { Okr27Error, isAutoMetric, periodKey, dbDateKey, keyToDate, addDays, effectiveRollupWeights } from './okr27Rules.js'
import { okr27StartDate } from './okr27Periods.js'
import {
  cents, hoursOf, linkSegments, krOfTimesheet, featureCandidates, verifiedIn, ratio, rollupProgress, timeProgress, paceTone,
  periodSettleAt, matchTimesheets
} from './okr27CalcRules.js'
import { parseWorkdayConfig } from './okr27PlanRules.js'

const r4 = n => (n == null ? null : Math.round(n * 10000) / 10000)
const sid = v => (v == null ? null : String(v))
const LEVELS = ['YEAR', 'QUARTER', 'MONTH']
const LEVEL_ORDER = { MONTH: 0, QUARTER: 1, YEAR: 2 }
const USER_SELECT = { id: true, name: true, username: true, avatarUrl: true, role: true }
const brief = u => (u ? { id: String(u.id), name: u.name || u.username, username: u.username, avatarUrl: u.avatarUrl ?? null, role: u.role } : null)
/** DateTime → 上海日期 key */
const shKey = v => (v ? shanghaiDateKey(new Date(v)) : null)

export async function workdayConfigOf(db = prisma) {
  const row = await db.appSetting.findUnique({ where: { key: 'okr27.workdays' } }).catch(() => null)
  return parseWorkdayConfig(row?.value ?? null)
}

// ---------------------------------------------------------------- 取数

/** 一个人一年要用的全部数据(一次查齐, 树 / 明细 / 结算共用) */
async function loadOwnerYear(ownerId, year) {
  const uid = BigInt(ownerId)
  const periods = await prisma.okr27Period.findMany({ where: { year, type: { in: [...LEVELS, 'WEEK'] } } })
  const goalPeriods = periods.filter(p => LEVELS.includes(p.type))
  const objs = goalPeriods.length
    ? await prisma.okrObjective.findMany({ where: { ownerId: uid, level: 'PERSONAL', periodId: { in: goalPeriods.map(p => p.id) } }, include: { keyResults: { orderBy: { seq: 'asc' } } }, orderBy: { seq: 'asc' } })
    : []
  const krIds = objs.flatMap(o => o.keyResults.map(k => k.id))
  const [snapshots, links, eng, state, reviewRows, noteRows] = await Promise.all([
    krIds.length ? prisma.okr27KrSnapshot.findMany({ where: { krId: { in: krIds }, kind: 'SETTLED' } }) : [],
    krIds.length ? prisma.okr27KrLink.findMany({ where: { ownerId: uid, krId: { in: krIds } } }) : [],
    prisma.engineer.findUnique({ where: { userId: uid }, select: { id: true } }),
    (() => {
      const yp = periods.find(p => p.type === 'YEAR')
      return yp ? prisma.okr27GoalState.findUnique({ where: { periodId_ownerId: { periodId: yp.id, ownerId: uid } } }) : null
    })(),
    krIds.length ? prisma.okr27KrReview.findMany({ where: { krId: { in: krIds } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }) : [],
    krIds.length ? prisma.okr27KrNote.findMany({ where: { krId: { in: krIds }, userId: uid } }) : []
  ])
  // 复核: 每条 KR(按它自己的期)最新一条生效, count = 这条 KR 的复核次数
  const krPeriodOf = new Map(objs.flatMap(o => o.keyResults.map(k => [String(k.id), String(o.periodId)])))
  const reviews = new Map()
  for (const r of reviewRows) {
    const id = String(r.krId)
    if (String(r.periodId) !== krPeriodOf.get(id)) continue
    if (reviews.has(id)) reviews.get(id).count++
    else reviews.set(id, { ...r, count: 1 })
  }
  const reviewers = reviews.size ? await prisma.user.findMany({ where: { id: { in: [...new Set([...reviews.values()].map(r => r.reviewerId))] } }, select: USER_SELECT }) : []
  const reviewerMap = new Map(reviewers.map(u => [String(u.id), brief(u)]))
  for (const r of reviews.values()) r.reviewer = reviewerMap.get(String(r.reviewerId)) ?? { id: String(r.reviewerId), name: null }
  const notes = new Map(noteRows.filter(n => String(n.periodId) === krPeriodOf.get(String(n.krId))).map(n => [String(n.krId), { content: n.content, updatedAt: n.updatedAt }]))
  // 全年工时(前后各多取 7 天: 跨年的周); 只取本人、未删、SUBMITTED / APPROVED
  const from = addDays(`${year}-01-01`, -7)
  const to = addDays(`${year}-12-31`, 7)
  const rows = eng
    ? await prisma.timesheet.findMany({
      where: { engineerId: eng.id, deletedAt: null, status: { in: ['SUBMITTED', 'APPROVED'] }, workDate: { gte: keyToDate(from), lte: keyToDate(to) } },
      // createdAt: 0.8.17 价值月结 —— 已结算月里的「部分区间」(周视图)只认结算前录入的工时
      select: { id: true, taskId: true, projectId: true, workCategory: true, workDate: true, hours: true, status: true, workContent: true, createdAt: true },
      orderBy: [{ workDate: 'asc' }, { id: 'asc' }]
    })
    : []
  const timesheets = rows.map(r => ({ ...r, id: String(r.id), taskId: sid(r.taskId), projectId: sid(r.projectId), workDate: dbDateKey(r.workDate), hours: Number(r.hours) }))
  const linkDocIds = links.filter(l => l.targetType === 'REQ_DOC').map(l => l.targetId)
  const taskIds = [...new Set([...timesheets.filter(t => t.taskId).map(t => t.taskId), ...links.filter(l => l.targetType === 'TASK').map(l => String(l.targetId))])]
  const taskRows = taskIds.length || linkDocIds.length
    ? await prisma.task.findMany({
      where: { OR: [...(taskIds.length ? [{ id: { in: taskIds.map(BigInt) } }] : []), ...(linkDocIds.length ? [{ requirementDocId: { in: linkDocIds } }] : [])] },
      select: { id: true, title: true, status: true, verifiedAt: true, completedAt: true, requirementDocId: true, assigneeId: true, projectId: true, deletedAt: true, docItemNo: true }
    })
    : []
  const tasks = new Map(taskRows.map(t => [String(t.id), { ...t, id: String(t.id), requirementDocId: sid(t.requirementDocId), assigneeId: sid(t.assigneeId), projectId: sid(t.projectId) }]))
  const docIds = [...new Set([...linkDocIds.map(String), ...taskRows.filter(t => t.requirementDocId).map(t => String(t.requirementDocId))])]
  const docRows = docIds.length ? await prisma.requirementDoc.findMany({ where: { id: { in: docIds.map(BigInt) } }, select: { id: true, docNo: true, title: true, acceptedAt: true, deletedAt: true, projectId: true } }) : []
  const docs = new Map(docRows.map(d => [String(d.id), d]))
  const taskDoc = new Map([...tasks.values()].filter(t => t.requirementDocId).map(t => [t.id, t.requirementDocId]))
  return {
    year, periods, objs, snapshots, eng, state, timesheets, tasks, docs, taskDoc, reviews, notes,
    links: links.map(l => ({ id: String(l.id), krId: String(l.krId), targetType: l.targetType, targetId: String(l.targetId), validFrom: dbDateKey(l.validFrom), validTo: dbDateKey(l.validTo), planId: sid(l.planId) }))
  }
}

// ---------------------------------------------------------------- 计算

/**
 * 算一个人一年的全部 KR / O / 期。
 * opts.settlePeriodIds: 这几期按「结算」口径算(只计 APPROVED, 不看已有快照) —— okr27KrSettleTick 用
 * opts.detail: 带明细(参与计算的工时 / 功能), 明细抽屉与结算快照用
 * 返回 { data, krs: Map<krId, r>, objectives: Map<oId, r>, periods: Map<periodId, r> }
 */
export async function computeOwnerYear(ownerId, year, { now = new Date(), settlePeriodIds = null, detail = false, config = null, data = null } = {}) {
  const d = data || await loadOwnerYear(ownerId, year)
  const today = shanghaiDateKey(now)
  const cfg = config || await workdayConfigOf()
  const periodById = new Map(d.periods.map(p => [String(p.id), p]))
  const settleSet = new Set([...(settlePeriodIds || [])].map(String))
  const snapByKr = new Map(d.snapshots.map(s => [String(s.krId), s]))
  const krRows = d.objs.flatMap(o => o.keyResults.map(k => ({ ...k, id: String(k.id), parentKrId: sid(k.parentKrId), periodId: String(o.periodId), objectiveId: String(o.id) })))
  const krPeriod = new Map(krRows.map(k => [k.id, k.periodId]))
  const children = new Map()
  for (const k of krRows) {
    if (!k.parentKrId || !krPeriod.has(k.parentKrId)) continue
    if (!children.has(k.parentKrId)) children.set(k.parentKrId, [])
    children.get(k.parentKrId).push(k)
  }
  for (const list of children.values()) list.sort((a, b) => Number(BigInt(a.id) - BigInt(b.id)))
  const segCache = new Map()
  const segsOf = (p) => {
    const key = String(p.id)
    if (!segCache.has(key)) {
      const mine = d.links.filter(l => krPeriod.get(l.krId) === key)
      segCache.set(key, linkSegments(mine, dbDateKey(p.startDate), dbDateKey(p.endDate)))
    }
    return segCache.get(key)
  }
  const engId = d.eng ? String(d.eng.id) : null
  const out = new Map()
  const reviews = d.reviews || new Map()
  /** 有复核: 达成率换成复核值, 系统值留在 systemProgress(上级汇总读 out 里的 progress, 所以自然按复核值重算) */
  const put = (id, r) => {
    const rv = reviews.get(id)
    if (rv && !r.error) {
      r.systemProgress = r.progress
      r.progress = r4(rv.reviewedProgress)
      r.review = { id: String(rv.id), progress: r4(rv.reviewedProgress), systemProgress: r.systemProgress, autoProgressAtReview: rv.autoProgress == null ? null : r4(rv.autoProgress), reason: rv.reason, reviewer: rv.reviewer, at: rv.createdAt, count: rv.count }
    }
    out.set(id, r)
  }

  const leaf = (k, p, settling) => {
    const S = dbDateKey(p.startDate)
    const E = dbDateKey(p.endDate)
    const target = k.targetValue
    if (k.metricType === 'AUTO_HOURS') {
      const segs = segsOf(p)
      let total = 0
      let pending = 0
      const ids = []
      for (const t of d.timesheets) {
        if (t.workDate < S || t.workDate > E || !t.taskId) continue
        if (settling && t.status !== 'APPROVED') continue
        if (krOfTimesheet(t, segs, d.taskDoc) !== k.id) continue
        const c = cents(t.hours)
        total += c
        if (t.status !== 'APPROVED') pending += c
        ids.push(t.id)
      }
      const value = hoursOf(total)
      return { value, progress: ratio(value, target), pendingHours: hoursOf(pending), source: 'AUTO', formula: { kind: 'HOURS', value, target }, detail: { timesheetIds: ids } }
    }
    if (k.metricType === 'AUTO_FEATURES') {
      const segs = segsOf(p)
      const cands = featureCandidates(k.id, segs, [...d.tasks.values()])
      const counted = []
      const verified = new Map()
      for (const id of cands) {
        const t = d.tasks.get(id)
        if (!t || t.deletedAt || !engId || t.assigneeId !== engId) continue
        const doc = t.requirementDocId ? d.docs.get(t.requirementDocId) : null
        const how = verifiedIn({ status: t.status, verifiedKey: shKey(t.verifiedAt), docAcceptedKey: doc && !doc.deletedAt ? shKey(doc.acceptedAt) : null }, S, E)
        if (how) { counted.push(id); verified.set(id, how) }
      }
      const value = counted.length
      return { value, progress: ratio(value, target), pendingHours: 0, source: 'AUTO', formula: { kind: 'FEATURES', value, target }, detail: { taskIds: counted, candidateTaskIds: [...cands], how: Object.fromEntries(verified) } }
    }
    const value = Number(k.currentValue || 0)
    return { value, progress: krProgress(k), pendingHours: 0, source: 'MANUAL', formula: { kind: k.metricType, value, target, ...(k.metricType === 'MILESTONE' ? { stages: (parseMilestones(k.milestones) || []).length } : {}) }, detail: null }
  }

  // 月 → 季 → 年(子 KR 总在更低一层, 先算)
  const ordered = [...krRows].sort((a, b) => LEVEL_ORDER[periodById.get(a.periodId)?.type] - LEVEL_ORDER[periodById.get(b.periodId)?.type])
  for (const k of ordered) {
    const p = periodById.get(k.periodId)
    if (!p) continue
    const settling = settleSet.has(k.periodId)
    const snap = settling ? null : snapByKr.get(k.id)
    const base = { id: k.id, periodId: k.periodId, objectiveId: k.objectiveId, level: p.type, metricType: k.metricType, target: k.targetValue, unit: k.unit, auto: isAutoMetric(k.metricType) }
    try {
      if (snap) {
        put(k.id, { ...base, value: snap.value, progress: r4(snap.progress), pendingHours: 0, settled: true, settledAt: snap.computedAt, source: 'SNAPSHOT', formula: snap.detail?.formula ?? null, detail: snap.detail ?? null, children: snap.detail?.children ?? null })
        continue
      }
      const kids = children.get(k.id) || []
      if (kids.length) {
        const parts = kids.map(c => ({ id: c.id, progress: out.get(c.id)?.error ? 0 : (out.get(c.id)?.progress ?? 0), rollupWeight: c.rollupWeight, value: out.get(c.id)?.value ?? null, pendingHours: out.get(c.id)?.pendingHours ?? 0 }))
        const progress = rollupProgress(parts)
        const same = kids.every(c => c.metricType === k.metricType) && isAutoMetric(k.metricType)
        const value = same ? hoursOf(parts.reduce((s, x) => s + cents(x.value), 0)) : null
        const pend = hoursOf(parts.reduce((s, x) => s + cents(x.pendingHours), 0))
        const roll = { ...base, value, progress: r4(progress), pendingHours: pend, settled: false, source: 'ROLLUP', formula: { kind: 'ROLLUP', children: kids.length }, children: parts.map(x => ({ id: x.id, progress: r4(x.progress), weight: null, reviewed: !!out.get(x.id)?.review })), detail: null }
        // 生效权重(展示用)
        const ws = effectiveRollupWeights(kids)
        roll.children.forEach((c, i) => { c.weight = ws[i] })
        put(k.id, roll)
        continue
      }
      const r = leaf(k, p, settling)
      put(k.id, { ...base, ...r, progress: r4(r.progress), settled: false })
    } catch (e) {
      console.error('[okr27Calc] KR', k.id, e)
      out.set(k.id, { ...base, value: null, progress: null, pendingHours: 0, settled: false, source: 'ERROR', error: true, formula: null, detail: null })
    }
  }
  if (!detail) for (const r of out.values()) if (r.source !== 'SNAPSHOT') r.detail = null

  // O / 期
  const objectives = new Map()
  for (const o of d.objs) {
    const krs = o.keyResults.map(k => ({ weight: k.weight, metricType: 'NUMBER', targetValue: 1, currentValue: out.get(String(k.id))?.progress ?? 0, status: null }))
    objectives.set(String(o.id), { id: String(o.id), periodId: String(o.periodId), progress: krs.length ? r4(objectiveProgress({ keyResults: krs })) : null })
  }
  const periods = new Map()
  for (const p of d.periods) {
    if (!LEVELS.includes(p.type)) continue
    const S = dbDateKey(p.startDate)
    const E = dbDateKey(p.endDate)
    const mine = d.objs.filter(o => String(o.periodId) === String(p.id))
    const prog = mine.length ? personProgress(mine.map(o => ({ status: o.status, weight: o.weight, keyResults: [{ weight: 1, metricType: 'NUMBER', targetValue: 1, currentValue: objectives.get(String(o.id))?.progress ?? 0 }] }))) : null
    const time = timeProgress(S, E, today, cfg)
    periods.set(String(p.id), { id: String(p.id), type: p.type, key: periodKey(p), start: S, end: E, progress: prog == null ? null : r4(prog), timeProgress: time, tone: paceTone(prog, time), settledAt: p.settledAt ?? null, current: today >= S && today <= E })
  }
  for (const r of out.values()) {
    const p = periods.get(r.periodId)
    r.timeProgress = p?.timeProgress ?? null
    r.tone = r.error ? null : paceTone(r.progress, r.timeProgress)
  }
  for (const r of objectives.values()) {
    const p = periods.get(r.periodId)
    r.timeProgress = p?.timeProgress ?? null
    r.tone = paceTone(r.progress, r.timeProgress)
  }
  return { data: d, krs: out, objectives, periods, today }
}

/** 页面用的 KR 计算结果(去掉明细) */
export function calcView(r) {
  if (!r) return null
  return {
    value: r.value, target: r.target, progress: r.progress, pendingHours: r.pendingHours || 0, source: r.source,
    settled: !!r.settled, settledAt: r.settledAt ?? null, error: !!r.error, formula: r.formula,
    timeProgress: r.timeProgress, tone: r.tone, children: r.children ?? null,
    // 0.8.14 OKR-17: 有复核时 progress = 复核值, systemProgress = 系统值(灰显), review = 最新一条复核
    systemProgress: r.systemProgress ?? r.progress ?? null, review: r.review ?? null
  }
}

/** 某人某年 KR 的进度 Map<krId, progress>(周规划 KR 下拉 / 目标页用); 算失败返回空 Map */
export async function progressMap(ownerId, year) {
  try {
    const c = await computeOwnerYear(ownerId, year)
    return new Map([...c.krs].map(([id, r]) => [id, r]))
  } catch (e) {
    console.error('[okr27Calc progressMap]', e)
    return new Map()
  }
}

// ---------------------------------------------------------------- 结算(次月 5 日 02:00)

/**
 * 到点的月 / 季 / 年周期(期末次月 5 日 02:00 已过、还没结算)逐个结算: 该期有目标的每个人重算一遍(只计 APPROVED),
 * 每条 KR upsert 一份 SETTLED 快照(value / progress / detail), 再落价值快照(0.8.17), 期 settled_at 落库。按 月 → 季 → 年 的顺序(季度汇总用已结算的月)。
 * opts.years: 只给测试用(注入未来时间时只碰自己的测试年份); 缺省 = 不早于 okr27.startDate 的年份
 */
export async function okr27KrSettleTick(now = new Date(), { years = null } = {}) {
  const startYear = Number((await okr27StartDate()).slice(0, 4))
  const where = { type: { in: LEVELS }, settledAt: null, ...(years ? { year: { in: years } } : { year: { gte: startYear } }) }
  const due = (await prisma.okr27Period.findMany({ where }))
    .filter(p => periodSettleAt(dbDateKey(p.endDate)).getTime() <= now.getTime())
    .sort((a, b) => LEVEL_ORDER[a.type] - LEVEL_ORDER[b.type] || a.startDate - b.startDate)
  const out = []
  const config = await workdayConfigOf()
  for (const p of due) {
    const owners = await prisma.okrObjective.findMany({ where: { periodId: p.id, level: 'PERSONAL' }, select: { ownerId: true }, distinct: ['ownerId'] })
    let snaps = 0
    for (const { ownerId } of owners) {
      const c = await computeOwnerYear(ownerId, p.year, { now, settlePeriodIds: [p.id], detail: true, config })
      for (const r of c.krs.values()) {
        if (r.periodId !== String(p.id)) continue
        const detail = { ...(r.detail || {}), formula: r.formula, ...(r.children ? { children: r.children } : {}), source: r.source, ...(r.error ? { error: true } : {}) }
        // 快照存系统值(复核在读的时候套上去; 有复核时 detail.reviewed 留个记号)
        const sys = r.systemProgress ?? r.progress
        if (r.review) detail.reviewed = { progress: r.review.progress, reviewId: r.review.id }
        await prisma.okr27KrSnapshot.upsert({
          where: { krId_periodId_kind: { krId: BigInt(r.id), periodId: p.id, kind: 'SETTLED' } },
          create: { krId: BigInt(r.id), periodId: p.id, ownerId, kind: 'SETTLED', value: r.value, target: r.target, progress: sys, detail, computedAt: now },
          update: { value: r.value, target: r.target, progress: sys, detail, computedAt: now }
        })
        if (r.auto) await prisma.okrKeyResult.update({ where: { id: BigInt(r.id) }, data: { autoValue: r.value, autoProgress: sys, autoComputedAt: now } })
        snaps++
      }
    }
    // 0.8.17: 同时冻结「交付价值」(okr27_value_snapshots, 每人一行, 三种口径都算)。失败只记日志、不挡 KR 结算(该期价值继续实时算)
    let value = null
    try {
      const { settleValuePeriod } = await import('./okr27Value.js')
      value = await settleValuePeriod(p, { now })
    } catch (e) { console.error('[okr27 value settle]', periodKey(p), e.message) }
    await prisma.okr27Period.update({ where: { id: p.id }, data: { settledAt: now, status: 'SETTLED' } })
    out.push({ period: periodKey(p), owners: owners.length, snapshots: snaps, value: value ? value.people : null })
  }
  return { settled: out }
}

/**
 * 每小时: 把当年进行中的自动类型 KR 的系统值写回 okr_key_results.auto_value / auto_progress(目标页、导出等老读法用);
 * 页面上的数字仍以实时计算为准。已结算的不动
 */
export async function okr27CalcTick(now = new Date(), { userIds = null, year = null } = {}) {
  const startYear = Number((await okr27StartDate()).slice(0, 4))
  const y = year ?? Number(shanghaiDateKey(now).slice(0, 4))
  if (y < startYear) return { skipped: 'before-start', updated: 0 }
  const pids = (await prisma.okr27Period.findMany({ where: { year: y, type: { in: LEVELS } }, select: { id: true } })).map(p => p.id)
  if (!pids.length) return { updated: 0 }
  const owners = await prisma.okrObjective.findMany({ where: { periodId: { in: pids }, level: 'PERSONAL', ...(userIds ? { ownerId: { in: userIds.map(BigInt) } } : {}) }, select: { ownerId: true }, distinct: ['ownerId'] })
  const config = await workdayConfigOf()
  let updated = 0
  for (const { ownerId } of owners) {
    const c = await computeOwnerYear(ownerId, y, { now, config })
    for (const r of c.krs.values()) {
      if (!r.auto || r.settled || r.error) continue
      await prisma.okrKeyResult.update({ where: { id: BigInt(r.id) }, data: { autoValue: r.value, autoProgress: r.systemProgress ?? r.progress, autoComputedAt: now } })
      updated++
    }
  }
  return { owners: owners.length, updated }
}

// ---------------------------------------------------------------- 明细(GET /krs/:id/breakdown)

/** 这条 KR 与它的子孙 KR 的 id(季 → 月, 年 → 季 → 月) */
function descendants(krId, krRows) {
  const out = [String(krId)]
  for (let i = 0; i < out.length; i++) {
    for (const k of krRows) if (k.parentKrId != null && String(k.parentKrId) === out[i]) out.push(String(k.id))
  }
  return out
}

/** 工时行 → 周 key(ISO 周) */
function isoWeekKeyOf(dayKey) {
  const d = keyToDate(dayKey)
  const dow = d.getUTCDay() || 7
  const th = new Date(d.getTime() + (4 - dow) * 86400e3)
  const y = th.getUTCFullYear()
  const jan1 = Date.UTC(y, 0, 1)
  const w = Math.ceil(((th.getTime() - jan1) / 86400e3 + 1) / 7)
  return weekKey({ year: y, weekNo: w })
}

/**
 * KR 明细抽屉: 功能(状态 / 验收) · 工时(每周投入 + 逐条) · 周规划条目(哪几周挂了它, 计划 / 实际)。
 * 有子 KR 的季 / 年 KR: 汇总子孙叶子 KR 的明细。工时合计 = 叶子 AUTO_HOURS 的实际值之和; 验收功能数 = AUTO_FEATURES 的值
 */
export async function krBreakdown({ krId, now = new Date() }) {
  const kr = await prisma.okrKeyResult.findUnique({ where: { id: BigInt(krId) }, include: { objective: { include: { period: true } } } })
  if (!kr || !kr.objective?.period) throw new Okr27Error('BAD_REQUEST', 'KR 不存在或不是年 / 季 / 月目标的 KR')
  const ownerId = String(kr.objective.ownerId)
  const year = kr.objective.period.year
  const c = await computeOwnerYear(ownerId, year, { now, detail: true })
  const d = c.data
  const krRows = d.objs.flatMap(o => o.keyResults.map(k => ({ ...k, periodId: String(o.periodId), objectiveTitle: o.title })))
  const ids = descendants(kr.id, krRows)
  const self = c.krs.get(String(kr.id))
  const leaves = ids.map(id => c.krs.get(id)).filter(r => r && r.source !== 'ROLLUP' && !(r.source === 'SNAPSHOT' && r.detail?.source === 'ROLLUP'))
  const tsIds = new Set(leaves.flatMap(r => r.detail?.timesheetIds || []))
  const countedTasks = new Set(leaves.flatMap(r => r.detail?.taskIds || []))
  const candTasks = new Set(leaves.flatMap(r => r.detail?.candidateTaskIds || []))
  const how = Object.assign({}, ...leaves.map(r => r.detail?.how || {}))
  // 快照里的工时 id 可能已不在「当前 SUBMITTED / APPROVED」里(被驳回 / 删了): 按 id 补查, 仍按快照显示
  const tsMap = new Map(d.timesheets.map(t => [t.id, t]))
  const missing = [...tsIds].filter(id => !tsMap.has(id))
  if (missing.length) {
    const extra = await prisma.timesheet.findMany({ where: { id: { in: missing.map(BigInt) } }, select: { id: true, taskId: true, projectId: true, workCategory: true, workDate: true, hours: true, status: true, workContent: true } })
    for (const r of extra) tsMap.set(String(r.id), { ...r, id: String(r.id), taskId: sid(r.taskId), projectId: sid(r.projectId), workDate: dbDateKey(r.workDate), hours: Number(r.hours) })
  }
  const rows = [...tsIds].map(id => tsMap.get(id)).filter(Boolean).sort((a, b) => (a.workDate < b.workDate ? -1 : a.workDate > b.workDate ? 1 : 0))
  const hoursByTask = new Map()
  for (const r of rows) if (r.taskId) hoursByTask.set(r.taskId, (hoursByTask.get(r.taskId) || 0) + cents(r.hours))
  const taskIds = [...new Set([...hoursByTask.keys(), ...candTasks, ...countedTasks])]
  const missTask = taskIds.filter(id => !d.tasks.has(id))
  if (missTask.length) {
    const extra = await prisma.task.findMany({ where: { id: { in: missTask.map(BigInt) } }, select: { id: true, title: true, status: true, verifiedAt: true, completedAt: true, requirementDocId: true, assigneeId: true, projectId: true, deletedAt: true, docItemNo: true } })
    for (const t of extra) d.tasks.set(String(t.id), { ...t, id: String(t.id), requirementDocId: sid(t.requirementDocId), assigneeId: sid(t.assigneeId), projectId: sid(t.projectId) })
  }
  const projIds = [...new Set([...rows.map(r => r.projectId), ...taskIds.map(id => d.tasks.get(id)?.projectId)].filter(Boolean))]
  const projs = projIds.length ? await prisma.project.findMany({ where: { id: { in: projIds.map(BigInt) } }, select: { id: true, name: true } }) : []
  const projMap = new Map(projs.map(p => [String(p.id), p.name]))
  const taskView = (id) => {
    const t = d.tasks.get(id)
    const doc = t?.requirementDocId ? d.docs.get(t.requirementDocId) : null
    return {
      id, title: t?.title ?? `#${id}`, status: t?.status ?? null, deleted: !!t?.deletedAt, verifiedAt: t?.verifiedAt ?? null,
      project: t?.projectId ? { id: t.projectId, name: projMap.get(t.projectId) ?? null } : null,
      doc: doc ? { id: String(doc.id), docNo: doc.docNo, title: doc.title, acceptedAt: doc.acceptedAt } : null,
      hours: hoursOf(hoursByTask.get(id) || 0),
      counted: countedTasks.has(id), verifiedBy: how[id] ?? null
    }
  }
  const byWeek = new Map()
  for (const r of rows) {
    const w = isoWeekKeyOf(r.workDate)
    const x = byWeek.get(w) || { week: w, cents: 0, pendingCents: 0, count: 0 }
    x.cents += cents(r.hours)
    if (r.status !== 'APPROVED') x.pendingCents += cents(r.hours)
    x.count++
    byWeek.set(w, x)
  }
  // 周规划条目: 挂了这条 KR(或子孙)的条目, 带那一周的计划 / 实际(实际按 OKR-11 匹配)
  const items = await prisma.okr27TimePlanItem.findMany({
    where: { krId: { in: ids.map(BigInt) }, deletedAt: null, plan: { userId: BigInt(ownerId) } },
    include: { plan: { include: { period: true, items: { where: { deletedAt: null } } } } },
    orderBy: [{ planId: 'asc' }, { seq: 'asc' }]
  })
  const planActual = new Map()
  const planItems = items.map((it) => {
    const p = it.plan
    const S = dbDateKey(p.period.startDate)
    const E = dbDateKey(p.period.endDate)
    if (!planActual.has(String(p.id))) {
      const weekRows = d.timesheets.filter(t => t.workDate >= S && t.workDate <= E)
      planActual.set(String(p.id), matchTimesheets(p.items.map(x => ({ id: String(x.id), kind: x.kind, taskId: sid(x.taskId), requirementDocId: sid(x.requirementDocId), workCategory: x.workCategory })), weekRows, { taskDoc: d.taskDoc }))
    }
    const m = planActual.get(String(p.id)).items.get(String(it.id))
    const t = it.taskId ? d.tasks.get(String(it.taskId)) : null
    const doc = it.requirementDocId ? d.docs.get(String(it.requirementDocId)) : null
    return {
      id: String(it.id), week: periodKey(p.period), planStatus: p.status, kind: it.kind, krId: String(it.krId),
      taskId: sid(it.taskId), requirementDocId: sid(it.requirementDocId), workCategory: it.workCategory,
      label: it.kind === 'TASK' ? (t?.title ?? `#${it.taskId}`) : it.kind === 'REQ_DOC' ? `${doc?.docNo ? doc.docNo + ' ' : ''}${doc?.title ?? ''}` : it.workCategory,
      plannedHours: it.plannedHours == null ? null : Number(it.plannedHours), actualHours: m ? hoursOf(m.cents) : 0
    }
  })
  const owner = await prisma.user.findUnique({ where: { id: BigInt(ownerId) }, select: USER_SELECT })
  const leafHours = leaves.filter(r => r.metricType === 'AUTO_HOURS').reduce((s, r) => s + cents(r.value), 0)
  return {
    kr: { id: String(kr.id), title: kr.title, metricType: kr.metricType, unit: kr.unit, targetValue: kr.targetValue, objectiveTitle: kr.objective.title, parentKrId: sid(kr.parentKrId) },
    period: { id: String(kr.objective.period.id), type: kr.objective.period.type, key: periodKey(kr.objective.period), start: dbDateKey(kr.objective.period.startDate), end: dbDateKey(kr.objective.period.endDate), settledAt: kr.objective.period.settledAt },
    owner: brief(owner),
    calc: calcView(self),
    leafKrIds: leaves.map(r => r.id),
    tasks: taskIds.map(taskView).sort((a, b) => Number(b.counted) - Number(a.counted) || b.hours - a.hours),
    hours: {
      total: hoursOf(rows.reduce((s, r) => s + cents(r.hours), 0)),
      autoHours: hoursOf(leafHours),
      pending: hoursOf(rows.filter(r => r.status !== 'APPROVED').reduce((s, r) => s + cents(r.hours), 0)),
      byWeek: [...byWeek.values()].sort((a, b) => (a.week < b.week ? -1 : 1)).map(x => ({ week: x.week, hours: hoursOf(x.cents), pendingHours: hoursOf(x.pendingCents), count: x.count })),
      rows: rows.map(r => ({ id: r.id, workDate: r.workDate, hours: r.hours, status: r.status, taskId: r.taskId, task: r.taskId ? (d.tasks.get(r.taskId)?.title ?? null) : null, project: r.projectId ? projMap.get(r.projectId) ?? null : null, content: r.workContent }))
    },
    features: { counted: countedTasks.size, candidates: candTasks.size },
    planItems
  }
}

// ---------------------------------------------------------------- 我的 OKR 树(OKR-14)

/**
 * 年 → 季 → 月 → 周 四层树。每层 O / KR 带自动算出的进度、时间进度与颜色; 周是该周时间规划的计划 h / 实际 h。
 * banner: 年度目标还没有 → NO_YEAR_GOALS; 有但没确认(DRAFT / SUBMITTED)→ YEAR_UNCONFIRMED
 */
export async function ownerTree({ ownerId, year, now = new Date(), can = null }) {
  const c = await computeOwnerYear(ownerId, year, { now })
  const d = c.data
  const today = c.today
  const owner = await prisma.user.findUnique({ where: { id: BigInt(ownerId) }, select: USER_SELECT })
  const krView = (k, o) => ({
    id: String(k.id), seq: k.seq, title: k.title, metricType: k.metricType, unit: k.unit, targetValue: k.targetValue, weight: k.weight,
    parentKrId: sid(k.parentKrId), objectiveId: String(o.id), calc: calcView(c.krs.get(String(k.id))),
    // 0.8.14 OKR-17 自评备注(本人写; 看得到这棵树的人都能看)
    note: d.notes?.get(String(k.id)) ?? null
  })
  const objView = o => ({
    id: String(o.id), seq: o.seq, title: o.title, weight: o.weight, status: o.status, parentObjectiveId: sid(o.parentObjectiveId),
    progress: c.objectives.get(String(o.id))?.progress ?? null, tone: c.objectives.get(String(o.id))?.tone ?? null,
    keyResults: o.keyResults.map(k => krView(k, o))
  })
  const node = (p) => {
    const r = c.periods.get(String(p.id))
    return {
      id: String(p.id), type: p.type, key: periodKey(p), seq: p.seq, start: r.start, end: r.end,
      progress: r.progress, timeProgress: r.timeProgress, tone: r.tone, current: r.current, settledAt: p.settledAt ?? null,
      objectives: d.objs.filter(o => String(o.periodId) === String(p.id)).map(objView)
    }
  }
  // 周: 本人这一年的时间规划(计划 h)+ 每周实际工时(SUBMITTED + APPROVED)
  const weekPs = d.periods.filter(p => p.type === 'WEEK').sort((a, b) => a.seq - b.seq)
  const plans = weekPs.length
    ? await prisma.okr27TimePlan.findMany({ where: { userId: BigInt(ownerId), periodId: { in: weekPs.map(p => p.id) } }, include: { items: { where: { deletedAt: null }, select: { plannedHours: true, krId: true } } } })
    : []
  const planBy = new Map(plans.map(p => [String(p.periodId), p]))
  const weekNode = (p) => {
    const S = dbDateKey(p.startDate)
    const E = dbDateKey(p.endDate)
    const plan = planBy.get(String(p.id))
    const actual = d.timesheets.filter(t => t.workDate >= S && t.workDate <= E).reduce((s, t) => s + cents(t.hours), 0)
    const status = !plan ? 'NONE' : (plan.status === 'SUBMITTED' && today >= S ? 'IN_PROGRESS' : plan.status)
    return {
      id: String(p.id), key: periodKey(p), seq: p.seq, start: S, end: E, monthOfWeek: p.monthOfWeek, current: today >= S && today <= E,
      status, lateSubmit: !!plan?.lateSubmit,
      plannedHours: plan ? hoursOf(plan.items.reduce((s, i) => s + cents(i.plannedHours), 0)) : 0,
      actualHours: hoursOf(actual), itemCount: plan?.items.length ?? 0
    }
  }
  const yp = d.periods.find(p => p.type === 'YEAR')
  if (!yp) throw new Okr27Error('PERIOD_NOT_FOUND', `${year} 年的 OKR 周期还没生成，请管理员在「OKR 设置 → 周期」里生成`)
  const quarters = d.periods.filter(p => p.type === 'QUARTER').sort((a, b) => a.seq - b.seq)
  const months = d.periods.filter(p => p.type === 'MONTH').sort((a, b) => a.seq - b.seq)
  const yearObjs = d.objs.filter(o => String(o.periodId) === String(yp.id))
  const st = d.state?.status ?? 'DRAFT'
  const banner = !yearObjs.length ? 'NO_YEAR_GOALS' : (['CONFIRMED', 'LOCKED'].includes(st) ? null : 'YEAR_UNCONFIRMED')
  return {
    year, today, owner: brief(owner),
    // 0.8.14: 「写备注」(本人)/「复核」(主管评分范围 / ADMIN)按钮
    can: can || { note: false, review: false },
    yearState: { status: yearObjs.length ? st : 'NONE', confirmedAt: d.state?.confirmedAt ?? null },
    banner,
    tree: {
      ...node(yp),
      children: quarters.map(q => ({
        ...node(q),
        children: months.filter(m => Math.floor((m.seq - 1) / 3) + 1 === q.seq).map(m => ({
          ...node(m),
          weeks: weekPs.filter(w => w.monthOfWeek === m.seq).map(weekNode)
        }))
      }))
    }
  }
}


// ---------------------------------------------------------------- 工时归属(0.8.15 对齐视图 / 团队月度导出)

/**
 * 工时 → KR / 年度 O 的归属。c = computeOwnerYear 的结果(用它的 data, 不再查库)。
 * 每条工时(本人、SUBMITTED + APPROVED、挂了功能)按 月 → 季 → 年 的顺序找「人 + 功能 / 文档 → KR」关联(krOfTimesheet),
 * 第一层命中就归那条 KR(一条工时只算一次, 不会同时算给月度 KR 和它的季度上级); KR 再沿 parentKrId → 上级 O(parentObjectiveId)找到年度 O。
 * range: 只算 work_date ∈ [from, to](缺省 = 全年)。按分累加, 合计误差 0。
 * 返回 { byKr: Map<krId, cents>, byYearObjective: Map<oId, cents>, totalCents, attributedCents }
 */
export function hoursAttribution(c, { from = null, to = null } = {}) {
  const d = c.data
  const F = from || `${d.year}-01-01`
  const T = to || `${d.year}-12-31`
  const goalPeriods = d.periods.filter(p => LEVELS.includes(p.type))
  const periodById = new Map(d.periods.map(p => [String(p.id), p]))
  const krRows = d.objs.flatMap(o => o.keyResults.map(k => ({ id: String(k.id), parentKrId: sid(k.parentKrId), objectiveId: String(o.id), periodId: String(o.periodId) })))
  const krById = new Map(krRows.map(k => [k.id, k]))
  const objById = new Map(d.objs.map(o => [String(o.id), o]))
  const segs = new Map()
  for (const p of goalPeriods) {
    const pid = String(p.id)
    segs.set(pid, linkSegments(d.links.filter(l => krById.get(l.krId)?.periodId === pid), dbDateKey(p.startDate), dbDateKey(p.endDate)))
  }
  const ordered = goalPeriods
    .map(p => ({ id: String(p.id), type: p.type, start: dbDateKey(p.startDate), end: dbDateKey(p.endDate) }))
    .sort((a, b) => LEVEL_ORDER[a.type] - LEVEL_ORDER[b.type])
  const typeOfObj = o => periodById.get(String(o.periodId))?.type
  const rootCache = new Map()
  const rootOf = (krId) => {
    if (rootCache.has(krId)) return rootCache.get(krId)
    let k = krById.get(krId)
    const seen = new Set()
    while (k?.parentKrId && krById.has(k.parentKrId) && !seen.has(k.parentKrId)) { seen.add(k.id); k = krById.get(k.parentKrId) }
    let o = k ? objById.get(k.objectiveId) : null
    const seenO = new Set()
    while (o && typeOfObj(o) !== 'YEAR' && o.parentObjectiveId != null && objById.has(String(o.parentObjectiveId)) && !seenO.has(String(o.id))) {
      seenO.add(String(o.id))
      o = objById.get(String(o.parentObjectiveId))
    }
    const out = o && typeOfObj(o) === 'YEAR' ? String(o.id) : null
    rootCache.set(krId, out)
    return out
  }
  const byKr = new Map()
  const byYearObjective = new Map()
  let total = 0
  let attributed = 0
  for (const t of d.timesheets) {
    if (t.workDate < F || t.workDate > T) continue
    const ct = cents(t.hours)
    total += ct
    if (!t.taskId) continue
    for (const p of ordered) {
      if (t.workDate < p.start || t.workDate > p.end) continue
      const kr = krOfTimesheet(t, segs.get(p.id), d.taskDoc)
      if (!kr) continue
      byKr.set(kr, (byKr.get(kr) || 0) + ct)
      const root = rootOf(kr)
      if (root) byYearObjective.set(root, (byYearObjective.get(root) || 0) + ct)
      attributed += ct
      break
    }
  }
  return { byKr, byYearObjective, totalCents: total, attributedCents: attributed }
}
