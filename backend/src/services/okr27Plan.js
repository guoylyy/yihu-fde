// OKR 2.0(okr27)周时间规划(OKR-06 / 07 / 08 / 09)与「我的本周」的数据(OKR-13 的计划 h / 已用 h)。路由 routes/okr27.js。
//
// 一人一周一张规划(okr27_time_plans, 唯一 user + 周期), 条目整张替换(删掉的软删)。周 = okr27_periods 的 WEEK(ISO 周)。
//   - 只有新体系的周才有规划: 周一早于 okr27.startDate(2027-01-01)的周 → 422 PLAN_NOT_AVAILABLE(旧周 OKR; 跨年的 2026-W53 在旧周 OKR 照旧可写, 0.8.12)
//   - 过去的周只读(409 PLAN_WEEK_CLOSED); 本周与未来周可编辑; 已结算(SETTLED, P0-b)409 PLAN_SETTLED
//   - 草稿只查格式; 提交(及提交后的每次保存)按 OKR-09 校验: 合计 ≤ 可用工时(PLAN_OVER_CAPACITY 带小时数)、
//     每条挂功能或需求文档(事务类除外)、每条挂 KR 或写了 4–100 字说明的未归属。未归属只提示不拦(Q3)
//   - 提交即生效, 不要主管确认(Q2)。周一 24:00 后提交记迟交, 新体系首周不计
//   - 提交后按「人 + 功能 / 文档 → KR」写 okr27_kr_links(同一目标同一期只有一条有效关联, 换挂记 validTo)
//   - 状态: DRAFT → SUBMITTED → IN_PROGRESS(进入该周周一 00:00, okr27PlanTick 每小时推进; 读的时候也按日期现算)
//   - 0.8.11 计划 vs 实际(OKR-11 / 5.3): actuals 按 ① 功能 → ② 需求文档 → ③ 事务类分类 匹配本周工时, 匹配不上的是计划外;
//     下周一 02:00(okr27PlanSettleTick, cron 每小时补跑)把上周的计划 vs 实际存进 settle_snapshot, 状态 → SETTLED, 之后补录工时不改快照
//   - 0.8.11 计划外工时「加入下周规划」: 先存成下周的建议(okr27_plan_suggestions), 下周的规划页显示; 完整的下周建议是 OKR-10
//   - 0.8.14 OKR-18 已提交的规划再保存: 有计划层改动必须写原因(4–200 字, 422 CHANGE_REASON_REQUIRED), 字段级 旧 → 新 写进 okr_plan_audit
//     (target_type TIME_PLAN / TIME_ITEM, 见 okr27PlanChange.js); 已结算的周先于「过去的周只读」判断 → 409 PLAN_SETTLED
// 权限: 看 = 本人 / ADMIN / 主管评分范围 / 代管(同年度目标 assertCanView); 写 = 只有本人(助手只读, 路由 humanOnly)。
import prisma from '../lib/prisma.js'
import { pushNotification } from '../lib/notify.js'
import { shanghaiDateKey, parseWeek, weekRange, weekKey, krProgress } from './okrRules.js'
import { Okr27Error, periodKey, dbDateKey, keyToDate, addDays, isAutoMetric, quarterOfMonth } from './okr27Rules.js'
import { okr27StartDate, periodView } from './okr27Periods.js'
import { assertCanView } from './okr27Goals.js'
import { weekStartKey } from './okr27Switch.js'
import { matchTimesheets, itemActual, hoursOf, cents, weekSettleAt } from './okr27CalcRules.js'
import { progressMap } from './okr27Calc.js'
import { planChangeDiff, checkChangeReason, diffNames, auditRows } from './okr27PlanChange.js'
import {
  parseWorkdayConfig, defaultAvailableHours, weekWorkdays, isLateSubmit, deadlineOf, normalizeTimePlan, duplicateItems,
  planSummary, submitErrors, throwPlanErrors, autoItemStatus, isBridgeWeek, WORK_CATEGORIES, CATEGORY_LABEL, REASON_TYPE_LABEL
} from './okr27PlanRules.js'

export const WORKDAYS_KEY = 'okr27.workdays'
export const PAGE_SIZE = 50
const USER_SELECT = { id: true, name: true, username: true, avatarUrl: true, role: true }
const CLOSED_PROJECT = ['CLOSED', 'CANCELLED']
const r4 = n => (n == null ? null : Math.round(n * 10000) / 10000)
const num = v => (v == null ? null : Number(v))
const sid = v => (v == null ? null : String(v))

// ---------------------------------------------------------------- 周 / 人 / 配置

/**
 * week 参数 → { week, period, start, end, firstWeek }。格式不对 400; 旧体系的周 422; 周期没生成 404
 */
export async function resolveWeekPeriod(raw, now = new Date()) {
  const week = parseWeek(raw, now)
  if (!week) throw new Okr27Error('BAD_REQUEST', 'week 格式: current / next / prev / YYYY-Www(如 2027-W02)')
  const startDate = await okr27StartDate()
  const start = weekStartKey(week)
  if (start < startDate) {
    // 0.8.10a: 跨过起始日的那一周(2026-W53)属于旧年份, 旧的周 OKR 照旧可写 —— 提示去那儿交, 而不是「已归档只读」
    const bridge = isBridgeWeek(start, startDate)
    const msg = bridge
      ? `${weekKey(week)} 属于 ${week.year} 年，仍按旧的周 OKR 填写和提交；${startDate.slice(0, 4)} 年起每周提交时间规划`
      : `${startDate.slice(0, 4)} 年起每周提交时间规划；${weekKey(week)} 属于旧的周 OKR（已归档只读），请到「历史周 OKR」查看`
    throw new Okr27Error('PLAN_NOT_AVAILABLE', msg, { week: weekKey(week), startDate, bridge })
  }
  const period = await prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'WEEK', year: week.year, seq: week.weekNo } } })
  if (!period) throw new Okr27Error('PERIOD_NOT_FOUND', `${week.year} 年的 OKR 周期还没生成，请管理员在「OKR 设置 → 周期」里生成`)
  return { week, period, start, end: dbDateKey(period.endDate), firstWeek: addDays(start, -7) < startDate, startDate }
}

async function loadOwner(ownerId) {
  if (!/^\d+$/.test(String(ownerId ?? ''))) throw new Okr27Error('BAD_REQUEST', 'userId 不合法')
  const u = await prisma.user.findFirst({ where: { id: BigInt(ownerId), deletedAt: null }, select: USER_SELECT })
  if (!u) throw new Okr27Error('BAD_REQUEST', '用户不存在')
  return u
}

const brief = u => (u ? { id: String(u.id), name: u.name || u.username, username: u.username, avatarUrl: u.avatarUrl ?? null, role: u.role } : null)

export async function workdayConfig(db = prisma) {
  const row = await db.appSetting.findUnique({ where: { key: WORKDAYS_KEY } }).catch(() => null)
  return parseWorkdayConfig(row?.value ?? null)
}

/** 我的工程师档案 id + 我所在的项目(成员 / 负责人, 未删除、未关闭) */
export async function myContext(userId) {
  const uid = BigInt(userId)
  const eng = await prisma.engineer.findUnique({ where: { userId: uid }, select: { id: true } })
  const members = await prisma.projectMember.findMany({
    where: { leaveDate: null, OR: [{ userId: uid }, ...(eng ? [{ engineerId: eng.id }] : [])] },
    select: { projectId: true }
  })
  const managed = await prisma.project.findMany({ where: { managerId: uid, deletedAt: null }, select: { id: true } })
  const ids = [...new Set([...members.map(m => String(m.projectId)), ...managed.map(p => String(p.id))])]
  const live = ids.length
    ? await prisma.project.findMany({ where: { id: { in: ids.map(BigInt) }, deletedAt: null, status: { notIn: CLOSED_PROJECT } }, select: { id: true } })
    : []
  return { engineerId: eng ? eng.id : null, projectIds: new Set(live.map(p => String(p.id))) }
}

/** 周在今天的哪一边: PAST(周日已过)/ CURRENT / FUTURE */
export function weekPhase(wk, today) {
  if (today > wk.end) return 'PAST'
  if (today >= wk.start) return 'CURRENT'
  return 'FUTURE'
}

/** 页面显示的状态: 已提交且这周已开始 → 进行中(cron 每小时落库, 这里不等它) */
function effectiveStatus(plan, wk, today) {
  if (!plan) return 'NONE'
  if (plan.status === 'SUBMITTED' && today >= wk.start) return 'IN_PROGRESS'
  return plan.status
}

// ---------------------------------------------------------------- 可挂的 KR(OKR-08)

/**
 * 这一周能挂的 KR: 本人、O 未 DROPPED、周期覆盖本周的月度 / 季度 KR。
 * 跨月的周按周四所在月归属(period.monthOfWeek): 2027-W13 只能挂 4 月 / Q2 的 KR(5.5)
 */
export async function linkableKrs(ownerId, period, calc = null) {
  const month = period.monthOfWeek
  const year = period.year
  const [mp, qp] = await Promise.all([
    prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'MONTH', year, seq: month } } }),
    prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'QUARTER', year, seq: quarterOfMonth(month) } } })
  ])
  const pids = [mp, qp].filter(Boolean).map(p => p.id)
  const objs = pids.length
    ? await prisma.okrObjective.findMany({
      where: { periodId: { in: pids }, ownerId: BigInt(ownerId), level: 'PERSONAL', status: { not: 'DROPPED' } },
      include: { keyResults: { orderBy: { seq: 'asc' } } },
      orderBy: { seq: 'asc' }
    })
    : []
  const group = (p, level) => ({
    level, period: p ? periodKey(p) : null, exists: !!p,
    krs: objs.filter(o => p && String(o.periodId) === String(p.id)).flatMap(o => o.keyResults.map(k => ({
      id: String(k.id), title: k.title, objectiveId: String(o.id), objectiveTitle: o.title, level, period: periodKey(p), periodId: String(p.id),
      metricType: k.metricType,
      // 0.8.11: 有实时计算结果就用它(系统算, 含逐级汇总); 没有时回落到落库的 autoProgress / 人填进度
      progress: calc?.has(String(k.id)) ? calc.get(String(k.id)).progress : r4(isAutoMetric(k.metricType) ? (k.autoProgress ?? 0) : krProgress(k))
    })))
  })
  const out = { month: group(mp, 'MONTH'), quarter: group(qp, 'QUARTER') }
  out.byId = new Map([...out.month.krs, ...out.quarter.krs].map(k => [k.id, k]))
  return out
}

/** 不给 KR 下拉时(项目负责人只看项目条目)的空结构 */
function emptyKrs() {
  const g = level => ({ level, period: null, exists: false, krs: [] })
  return { month: g('MONTH'), quarter: g('QUARTER'), byId: new Map() }
}

/** 挂不上的 KR 说清楚为什么(别人的 / 年度 / 不覆盖本周) */
async function krNotLinkableMessage(krId, ownerId, i) {
  const k = await prisma.okrKeyResult.findUnique({ where: { id: BigInt(krId) }, select: { title: true, objective: { select: { ownerId: true, periodId: true, cycleId: true, status: true, period: { select: { type: true } } } } } })
  const n = `第 ${i + 1} 条`
  if (!k) return `${n}挂的 KR 不存在`
  if (String(k.objective.ownerId) !== String(ownerId)) return `${n}只能挂自己的 KR`
  if (k.objective.period?.type === 'YEAR') return `${n}不能直接挂年度 KR，请挂月度或季度 KR`
  if (k.objective.status === 'DROPPED') return `${n}挂的 KR 所在 O 已放弃`
  return `${n}只能挂覆盖本周的月度或季度 KR（本周按周四所在月归属）`
}

// ---------------------------------------------------------------- 条目展示

export async function decorate(items, { ownerId, krs }) {
  const taskIds = [...new Set(items.filter(i => i.taskId).map(i => i.taskId))]
  const docIds0 = items.filter(i => i.requirementDocId).map(i => i.requirementDocId)
  const tasks = taskIds.length
    ? await prisma.task.findMany({ where: { id: { in: taskIds.map(BigInt) } }, select: { id: true, title: true, status: true, projectId: true, requirementDocId: true, docItemNo: true, plannedStartAt: true, plannedEndAt: true, deletedAt: true } })
    : []
  const taskMap = new Map(tasks.map(t => [String(t.id), t]))
  const docIds = [...new Set([...docIds0.map(String), ...tasks.filter(t => t.requirementDocId).map(t => String(t.requirementDocId))])]
  const docs = docIds.length
    ? await prisma.requirementDoc.findMany({ where: { id: { in: docIds.map(BigInt) } }, select: { id: true, docNo: true, title: true, status: true, execStatus: true, acceptedAt: true, projectId: true, deletedAt: true } })
    : []
  const docMap = new Map(docs.map(d => [String(d.id), d]))
  const projIds = [...new Set([...items.map(i => i.projectId).filter(Boolean).map(String), ...tasks.map(t => String(t.projectId)), ...docs.map(d => String(d.projectId))])]
  const projs = projIds.length ? await prisma.project.findMany({ where: { id: { in: projIds.map(BigInt) } }, select: { id: true, name: true, code: true } }) : []
  const projMap = new Map(projs.map(p => [String(p.id), p]))
  // 挂的 KR 已经不在可挂范围(被删 / 换期)时也要显示标题
  const extraKr = items.filter(i => i.krId && !krs.byId.has(String(i.krId))).map(i => i.krId)
  const extra = extraKr.length
    ? await prisma.okrKeyResult.findMany({ where: { id: { in: extraKr.map(BigInt) } }, select: { id: true, title: true, objective: { select: { title: true } } } })
    : []
  const extraMap = new Map(extra.map(k => [String(k.id), { id: String(k.id), title: k.title, objectiveTitle: k.objective?.title ?? '', level: null, progress: null, stale: true }]))
  return items.map((it) => {
    const t = it.taskId ? taskMap.get(String(it.taskId)) : null
    const d = it.requirementDocId ? docMap.get(String(it.requirementDocId)) : (t?.requirementDocId ? docMap.get(String(t.requirementDocId)) : null)
    const p = projMap.get(String(it.projectId ?? t?.projectId ?? d?.projectId ?? ''))
    const kr = it.krId ? (krs.byId.get(String(it.krId)) || extraMap.get(String(it.krId)) || { id: String(it.krId), title: '', stale: true }) : null
    const status = it.statusSource === 'MANUAL' ? it.status : autoItemStatus(it, { task: t, doc: it.kind === 'REQ_DOC' ? d : null })
    const label = it.kind === 'TASK' ? (t?.title ?? `#${it.taskId}`) : it.kind === 'REQ_DOC' ? `${d?.docNo ? d.docNo + ' ' : ''}${d?.title ?? ''}` : CATEGORY_LABEL[it.workCategory] ?? it.workCategory
    return {
      id: String(it.id), seq: it.seq, kind: it.kind, label,
      taskId: sid(it.taskId), requirementDocId: sid(it.requirementDocId), workCategory: it.workCategory, projectId: sid(it.projectId ?? t?.projectId ?? d?.projectId),
      krId: sid(it.krId), plannedHours: num(it.plannedHours), expectedOutput: it.expectedOutput, status, statusSource: it.statusSource,
      unassignedReason: it.unassignedReason, carriedFromItemId: sid(it.carriedFromItemId),
      task: t ? { id: String(t.id), title: t.title, status: t.status, docItemNo: t.docItemNo, plannedStartAt: dbDateKey(t.plannedStartAt), plannedEndAt: dbDateKey(t.plannedEndAt), deleted: !!t.deletedAt } : null,
      doc: d ? { id: String(d.id), docNo: d.docNo, title: d.title, status: d.status, execStatus: d.execStatus, accepted: !!d.acceptedAt } : null,
      project: p ? { id: String(p.id), name: p.name, code: p.code } : null,
      kr
    }
  })
}

export const loadPlan = (db, ownerId, periodId) => db.okr27TimePlan.findUnique({
  where: { userId_periodId: { userId: BigInt(ownerId), periodId: BigInt(periodId) } },
  include: { items: { where: { deletedAt: null }, orderBy: { seq: 'asc' } } }
})

// ---------------------------------------------------------------- 读(GET /time-plan)

/**
 * GET /time-plan。projectScope(0.8.13 OKR-15): 项目负责人看别人 —— 只给挂在这些项目上的条目, 不给 KR 下拉 / 建议 / 可用工时原因;
 * 调用方(路由)负责判断能不能这么看
 */
export async function planView({ viewer, viaAssistant = false, ownerId, wk, now = new Date(), projectScope = null }) {
  const owner = await loadOwner(ownerId)
  const mine = String(viewer.id) === String(owner.id)
  if (!mine && !projectScope) await assertCanView(viewer, owner, { viaAssistant })
  const today = shanghaiDateKey(now)
  const cfg = await workdayConfig()
  const defaultHours = defaultAvailableHours(wk.start, cfg)
  const plan = await loadPlan(prisma, owner.id, wk.period.id)
  const krs = projectScope ? emptyKrs() : await linkableKrs(owner.id, wk.period, await progressMap(owner.id, wk.period.year))
  const rawItems = plan ? plan.items.filter(i => !projectScope || (i.projectId != null && projectScope.has(String(i.projectId)))) : []
  const items = plan ? await decorate(rawItems, { ownerId: owner.id, krs }) : []
  const suggestions = projectScope ? [] : await suggestionsView(owner.id, wk.period.id, items)
  const prevP = mine && !viaAssistant ? await prevWeekPeriod(wk) : null
  const prevPlan = prevP ? await prisma.okr27TimePlan.findUnique({ where: { userId_periodId: { userId: owner.id, periodId: prevP.id } }, select: { id: true, _count: { select: { items: { where: { deletedAt: null } } } } } }) : null
  const available = plan ? Number(plan.availableHours) : defaultHours
  const phase = weekPhase(wk, today)
  const status = effectiveStatus(plan, wk, today)
  const weekStartAt = weekRange(wk.week.year, wk.week.weekNo).start
  const writable = mine && !viaAssistant && !projectScope && phase !== 'PAST' && status !== 'SETTLED'
  return {
    week: weekKey(wk.week),
    period: periodView(wk.period, today),
    belongs: { month: wk.period.monthOfWeek, quarter: quarterOfMonth(wk.period.monthOfWeek), monthKey: krs.month.period, quarterKey: krs.quarter.period },
    phase, firstWeek: wk.firstWeek,
    deadline: deadlineOf(weekStartAt, { firstWeek: wk.firstWeek }),
    owner: brief(owner),
    workdays: weekWorkdays(wk.start, cfg).length,
    defaultAvailableHours: defaultHours,
    plan: plan
      ? {
          id: String(plan.id), status, storedStatus: plan.status, availableHours: available,
          availableReasonType: projectScope ? null : plan.availableReasonType, availableReasonLabel: !projectScope && plan.availableReasonType ? REASON_TYPE_LABEL[plan.availableReasonType] : null,
          availableReason: projectScope ? null : plan.availableReason, note: projectScope ? null : plan.note,
          submittedAt: plan.submittedAt, lateSubmit: plan.lateSubmit, settledAt: plan.settledAt, updatedAt: plan.updatedAt
        }
      : null,
    status,
    items,
    summary: { ...planSummary(items, available), doneCount: items.filter(i => i.status === 'DONE').length },
    krOptions: { month: { ...krs.month }, quarter: { ...krs.quarter } },
    suggestions,
    // 0.8.13 OKR-10: 「复制上周未完成项」按钮 —— 上周没有规划(或没有条目)时置灰
    copyLast: { fromWeek: prevP ? periodKey(prevP) : null, hasPlan: !!prevPlan && prevPlan._count.items > 0 },
    ...(projectScope ? { projectScope: [...projectScope] } : {}),
    can: {
      edit: writable,
      // 0.8.14 OKR-18: 已结算的周「修改」按钮置灰「本周已结算，不能修改」; 已提交的规划保存要写原因; 本人 / 主管看修改记录
      settled: status === 'SETTLED',
      changeNeedsReason: writable && !!plan && plan.status !== 'DRAFT',
      // 草稿 / 还没建: 显示「提交规划」; 已提交后每次保存都按提交口径校验, 不再有单独的提交
      submit: writable && (status === 'NONE' || status === 'DRAFT')
    }
  }
}

// ---------------------------------------------------------------- 写(PUT /time-plan、POST /time-plan/submit)

/** 条目的功能 / 文档 / KR 合法性(查库)。已经在这张规划里的功能 / 文档不再查归属(中途被改派也能保留) */
async function validateTargets(ownerId, items, { existing, krs }) {
  const ctx = await myContext(ownerId)
  const keepTask = new Set(existing.filter(e => e.taskId).map(e => String(e.taskId)))
  const keepDoc = new Set(existing.filter(e => e.requirementDocId).map(e => String(e.requirementDocId)))
  const taskIds = [...new Set(items.filter(i => i.taskId).map(i => i.taskId))]
  const docIds = [...new Set(items.filter(i => i.requirementDocId).map(i => i.requirementDocId))]
  const tasks = taskIds.length ? await prisma.task.findMany({ where: { id: { in: taskIds.map(BigInt) } }, select: { id: true, title: true, projectId: true, assigneeId: true, deletedAt: true } }) : []
  const docs = docIds.length ? await prisma.requirementDoc.findMany({ where: { id: { in: docIds.map(BigInt) } }, select: { id: true, title: true, docNo: true, projectId: true, status: true, deletedAt: true } }) : []
  const taskMap = new Map(tasks.map(t => [String(t.id), t]))
  const docMap = new Map(docs.map(d => [String(d.id), d]))
  const errors = []
  const err = (path, message) => errors.push({ name: 'ITEM_INVALID', path, message })
  for (const [i, it] of items.entries()) {
    if (it.taskId) {
      const t = taskMap.get(it.taskId)
      if (!t || t.deletedAt) { err(`items.${i}.taskId`, `第 ${i + 1} 条功能不存在或已删除`); continue }
      it.projectId = String(t.projectId)
      if (keepTask.has(it.taskId)) continue
      const mineTask = ctx.engineerId != null && t.assigneeId != null && String(t.assigneeId) === String(ctx.engineerId)
      const openInMyProject = t.assigneeId == null && ctx.projectIds.has(String(t.projectId))
      if (!mineTask && !openInMyProject) err(`items.${i}.taskId`, `第 ${i + 1} 条「${t.title}」不是你的功能，不能排进你的规划`)
    } else if (it.requirementDocId) {
      const d = docMap.get(it.requirementDocId)
      if (!d || d.deletedAt) { err(`items.${i}.requirementDocId`, `第 ${i + 1} 条需求文档不存在或已删除`); continue }
      it.projectId = String(d.projectId)
      if (keepDoc.has(it.requirementDocId)) continue
      if (!ctx.projectIds.has(String(d.projectId))) err(`items.${i}.requirementDocId`, `第 ${i + 1} 条「${d.docNo || d.title}」不在你所在的项目里`)
      else if (d.status !== 'APPROVED') err(`items.${i}.requirementDocId`, `第 ${i + 1} 条「${d.docNo || d.title}」还没批准，不能排进规划`)
    } else {
      it.projectId = null
    }
  }
  throwPlanErrors(errors)
  for (const [i, it] of items.entries()) {
    if (it.krId && !krs.byId.has(it.krId)) throw new Okr27Error('KR_NOT_LINKABLE', await krNotLinkableMessage(it.krId, ownerId, i), { errors: [{ path: `items.${i}.krId`, error: 'KR_NOT_LINKABLE' }] })
  }
  return { taskMap, docMap }
}

/** 规划里的条目整张替换: 删掉的软删, 留下的按 id 更新, 新的建。liveTaskId 先全清再写, 避免换序时撞唯一键 */
async function writeItems(tx, planId, items, existing, now) {
  const keep = new Set(items.filter(i => i.id).map(i => i.id))
  const live = new Map(existing.map(e => [String(e.id), e]))
  const removed = existing.filter(e => !keep.has(String(e.id))).map(e => e.id)
  if (removed.length) await tx.okr27TimePlanItem.updateMany({ where: { id: { in: removed } }, data: { deletedAt: now, liveTaskId: null } })
  if (existing.length) await tx.okr27TimePlanItem.updateMany({ where: { planId, deletedAt: null }, data: { liveTaskId: null } })
  for (const it of items) {
    const data = {
      seq: it.seq, kind: it.kind,
      taskId: it.taskId ? BigInt(it.taskId) : null, liveTaskId: it.taskId ? BigInt(it.taskId) : null,
      requirementDocId: it.requirementDocId ? BigInt(it.requirementDocId) : null,
      projectId: it.projectId ? BigInt(it.projectId) : null,
      workCategory: it.workCategory, krId: it.krId ? BigInt(it.krId) : null,
      plannedHours: it.plannedHours, expectedOutput: it.expectedOutput,
      status: it.status || 'TODO', statusSource: it.statusSource, unassignedReason: it.unassignedReason,
      ...(it.carriedFromItemId ? { carriedFromItemId: BigInt(it.carriedFromItemId) } : {})
    }
    if (it.id && live.has(it.id)) await tx.okr27TimePlanItem.update({ where: { id: BigInt(it.id) }, data })
    else await tx.okr27TimePlanItem.create({ data: { ...data, planId } })
  }
}

/**
 * 提交后写「人 + 功能 / 文档 → KR」关联(5.2)。
 * 同一目标已有挂同一条 KR 的有效关联 → 不动; 同一期(同一个月 / 季度)另一条 KR 的有效关联 → 记 validTo(本周一前一天)后新建;
 * 本规划自己先前写的、现在条目里已经没有的关联 → 删掉(同一周内的更正, 不算历史)。返回 { created, closed, removed }
 */
async function writeKrLinks(tx, { ownerId, planId, items, weekStart, krs }) {
  const pairs = items
    .filter(i => i.krId && (i.taskId || i.requirementDocId))
    .map(i => ({ targetType: i.taskId ? 'TASK' : 'REQ_DOC', targetId: i.taskId || i.requirementDocId, krId: i.krId }))
  const out = { created: 0, closed: 0, removed: 0 }
  const want = new Set(pairs.map(p => `${p.targetType}:${p.targetId}:${p.krId}`))
  const mineBefore = await tx.okr27KrLink.findMany({ where: { planId, validTo: null } })
  const stale = mineBefore.filter(l => !want.has(`${l.targetType}:${l.targetId}:${l.krId}`)).map(l => l.id)
  if (stale.length) out.removed = (await tx.okr27KrLink.deleteMany({ where: { id: { in: stale } } })).count
  const from = keyToDate(weekStart)
  const dayBefore = keyToDate(addDays(weekStart, -1))
  const periodOfKr = new Map()
  const periodIdOf = async (krId) => {
    const k = String(krId)
    if (krs.byId.has(k)) return krs.byId.get(k).periodId
    if (!periodOfKr.has(k)) {
      const r = await tx.okrKeyResult.findUnique({ where: { id: BigInt(k) }, select: { objective: { select: { periodId: true } } } })
      periodOfKr.set(k, r?.objective?.periodId != null ? String(r.objective.periodId) : null)
    }
    return periodOfKr.get(k)
  }
  for (const p of pairs) {
    const active = await tx.okr27KrLink.findMany({ where: { ownerId: BigInt(ownerId), targetType: p.targetType, targetId: BigInt(p.targetId), validTo: null } })
    if (active.some(a => String(a.krId) === p.krId)) continue
    const myPeriod = await periodIdOf(p.krId)
    for (const a of active) {
      if (await periodIdOf(a.krId) !== myPeriod) continue
      await tx.okr27KrLink.update({ where: { id: a.id }, data: { validTo: dbDateKey(a.validFrom) >= weekStart ? from : dayBefore } })
      out.closed++
    }
    await tx.okr27KrLink.create({ data: { ownerId: BigInt(ownerId), krId: BigInt(p.krId), targetType: p.targetType, targetId: BigInt(p.targetId), source: 'PLAN', planId, validFrom: from, createdBy: BigInt(ownerId) } })
    out.created++
  }
  return out
}

/** 重复条目 → 409, 提示「xx 已在规划中」 */
async function throwDuplicates(dups) {
  if (!dups.length) return
  const d = dups[0]
  let name = d.id
  if (d.kind === 'TASK') name = (await prisma.task.findUnique({ where: { id: BigInt(d.id) }, select: { title: true } }))?.title ?? name
  else name = (await prisma.requirementDoc.findUnique({ where: { id: BigInt(d.id) }, select: { docNo: true, title: true } }).then(x => x?.docNo || x?.title)) ?? name
  throw new Okr27Error('ITEM_DUPLICATED', `「${name}」已在规划中`, { errors: dups.map(x => ({ path: x.path, error: 'ITEM_DUPLICATED' })), kind: d.kind, id: d.id })
}

/**
 * 保存(PUT)/ 提交(submit)。body = { availableHours?, availableReasonType?, availableReason?, note?, items }
 * 返回 { planId, status, submitted, lateSubmit, summary, links }
 */
export async function savePlan({ userId, wk, body, submit = false, now = new Date() }) {
  const today = shanghaiDateKey(now)
  const settledRow = await prisma.okr27TimePlan.findUnique({ where: { userId_periodId: { userId: BigInt(userId), periodId: wk.period.id } }, select: { status: true } })
  if (settledRow?.status === 'SETTLED') throw new Okr27Error('PLAN_SETTLED', `${weekKey(wk.week)} 已结算，不能修改`)
  if (weekPhase(wk, today) === 'PAST') throw new Okr27Error('PLAN_WEEK_CLOSED', `${weekKey(wk.week)} 已经过去，规划只读`)
  const cfg = await workdayConfig()
  const defaultHours = defaultAvailableHours(wk.start, cfg)
  const { plan: input, errors } = normalizeTimePlan(body, { defaultHours })
  throwPlanErrors(errors)
  await throwDuplicates(duplicateItems(input.items))
  const before = await loadPlan(prisma, userId, wk.period.id)
  const krs = await linkableKrs(userId, wk.period)
  await validateTargets(userId, input.items, { existing: before?.items || [], krs })
  const weekStartAt = weekRange(wk.week.year, wk.week.weekNo).start

  try {
    return await prisma.$transaction(async (tx) => {
      const key = { userId: BigInt(userId), periodId: wk.period.id }
      await tx.okr27TimePlan.upsert({ where: { userId_periodId: key }, create: { ...key, availableHours: defaultHours, status: 'DRAFT' }, update: {} })
      await tx.$queryRaw`SELECT id FROM okr27_time_plans WHERE user_id = ${key.userId} AND period_id = ${key.periodId} FOR UPDATE`
      const plan = await tx.okr27TimePlan.findUnique({ where: { userId_periodId: key }, include: { items: { where: { deletedAt: null } } } })
      if (plan.status === 'SETTLED') throw new Okr27Error('PLAN_SETTLED', `${weekKey(wk.week)} 已结算，不能修改`)
      const effective = submit || plan.status !== 'DRAFT'
      if (effective) throwPlanErrors(submitErrors(input.items, input.availableHours))
      const firstSubmit = submit && plan.status === 'DRAFT'
      // 0.8.14 OKR-18: 提交之后的保存 —— 逐字段 diff, 有改动就要原因并留痕
      let changes = []
      if (plan.status !== 'DRAFT') {
        const names = await diffNames(tx, plan.items, input.items)
        changes = planChangeDiff(
          { availableHours: plan.availableHours, availableReasonType: plan.availableReasonType, availableReason: plan.availableReason, items: plan.items },
          { availableHours: input.availableHours, availableReasonType: input.availableReasonType, availableReason: input.availableReason, items: input.items },
          names
        )
        if (changes.length) {
          const reason = checkChangeReason(body?.changeReason ?? body?.reason)
          await tx.okrPlanAudit.createMany({ data: auditRows(changes, { periodId: wk.period.id, ownerId: userId, actorId: userId, reason, now }) })
        }
      }
      await writeItems(tx, plan.id, input.items, plan.items, now)
      const lateSubmit = firstSubmit ? isLateSubmit(weekStartAt, now, { firstWeek: wk.firstWeek }) : plan.lateSubmit
      const saved = await tx.okr27TimePlan.update({
        where: { id: plan.id },
        data: {
          availableHours: input.availableHours, availableReasonType: input.availableReasonType, availableReason: input.availableReason,
          note: input.note, operatorId: null,
          ...(firstSubmit ? { status: 'SUBMITTED', submittedAt: now, lateSubmit } : {})
        }
      })
      const links = effective ? await writeKrLinks(tx, { ownerId: userId, planId: plan.id, items: input.items, weekStart: wk.start, krs }) : null
      return {
        planId: String(saved.id), status: saved.status, submitted: firstSubmit, resaved: effective && !firstSubmit, lateSubmit: saved.lateSubmit,
        summary: planSummary(input.items, input.availableHours), links,
        changes: changes.map(c => ({ action: c.action, targetType: c.targetType, targetRef: c.targetRef, field: c.field, before: c.before, after: c.after, line: c.line })),
        changedFrom: before ? { items: before.items.length, availableHours: Number(before.availableHours) } : null
      }
    }, { timeout: 20000 })
  } catch (e) {
    // 并发加了同一个功能: 唯一键 (plan_id, live_task_id) 兜底
    if (e?.code === 'P2002') throw new Okr27Error('ITEM_DUPLICATED', '同一个功能已在规划中', { kind: 'TASK' })
    throw e
  }
}

// ---------------------------------------------------------------- 取数来源(OKR-07)

export const taskRow = (t, { projMap, docMap, inPlan, suggest }) => {
  const d = t.requirementDocId ? docMap.get(String(t.requirementDocId)) : null
  const p = projMap.get(String(t.projectId))
  return {
    kind: 'TASK', taskId: String(t.id), title: t.title, status: t.status,
    plannedStartAt: dbDateKey(t.plannedStartAt), plannedEndAt: dbDateKey(t.plannedEndAt),
    project: p ? { id: String(p.id), name: p.name } : null,
    doc: d ? { id: String(d.id), docNo: d.docNo, title: d.title } : null,
    docItemNo: t.docItemNo ?? null,
    inPlan: inPlan.tasks.has(String(t.id)),
    suggestedKrId: suggest.get(String(t.id)) ?? null
  }
}

export const TASK_SELECT = { id: true, title: true, status: true, projectId: true, requirementDocId: true, docItemNo: true, plannedStartAt: true, plannedEndAt: true, assigneeId: true }

export async function projectAndDocMaps(tasks, extraDocIds = []) {
  const projIds = [...new Set(tasks.map(t => String(t.projectId)))]
  const docIds = [...new Set([...tasks.filter(t => t.requirementDocId).map(t => String(t.requirementDocId)), ...extraDocIds.map(String)])]
  const [projs, docs] = await Promise.all([
    projIds.length ? prisma.project.findMany({ where: { id: { in: projIds.map(BigInt) } }, select: { id: true, name: true } }) : [],
    docIds.length ? prisma.requirementDoc.findMany({ where: { id: { in: docIds.map(BigInt) } }, select: { id: true, docNo: true, title: true } }) : []
  ])
  return { projMap: new Map(projs.map(p => [String(p.id), p])), docMap: new Map(docs.map(d => [String(d.id), d])) }
}

/** 上次挂的 KR: 功能自己的有效关联 → 它来源需求文档的关联; 只给本周能挂的 */
export async function suggestedKrs(ownerId, tasks, krs) {
  const out = new Map()
  if (!tasks.length) return out
  const links = await prisma.okr27KrLink.findMany({
    where: {
      ownerId: BigInt(ownerId), validTo: null,
      OR: [
        { targetType: 'TASK', targetId: { in: tasks.map(t => t.id) } },
        { targetType: 'REQ_DOC', targetId: { in: tasks.filter(t => t.requirementDocId).map(t => t.requirementDocId) } }
      ]
    },
    orderBy: { id: 'desc' }
  })
  const ok = links.filter(l => krs.byId.has(String(l.krId)))
  for (const t of tasks) {
    const own = ok.find(l => l.targetType === 'TASK' && String(l.targetId) === String(t.id))
    const viaDoc = t.requirementDocId ? ok.find(l => l.targetType === 'REQ_DOC' && String(l.targetId) === String(t.requirementDocId)) : null
    const hit = own || viaDoc
    if (hit) out.set(String(t.id), String(hit.krId))
  }
  return out
}

/** 搜索词命中的需求文档 id(按文档号 / 标题) */
async function docIdsMatching(q, projectIds) {
  if (!q || !projectIds.length) return []
  const rows = await prisma.requirementDoc.findMany({ where: { projectId: { in: projectIds }, deletedAt: null, OR: [{ docNo: { contains: q } }, { title: { contains: q } }] }, select: { id: true }, take: 200 })
  return rows.map(r => r.id)
}

/**
 * GET /time-plan/candidates?week=&tab=tasks|pool|projects|chores|krs&q=&page=
 *   tasks   我的功能: 分配给我(assignee = 我的工程师档案)、未删除、不是 VERIFIED
 *   pool    需求池: 我所在项目里已批准、执行状态不是已上线、未删除的需求文档(可整份挑, 也可展开挑功能)
 *   projects 我所在的项目(成员 / 负责人, 未关闭), 展开看功能
 *   chores  事务类: 会议沟通 / 日常事务 / 运维支持 / 学习培训
 *   krs     我本周能挂的月度 / 季度 KR, 展开看已挂的功能(按 KR 反查)
 * 展开里的功能只列「我的」或「还没分配的」, 别人的功能不出现。单页 50 条; 已在本周规划里的标 inPlan
 */
export async function candidates({ userId, wk, tab, q: rawQ, page: rawPage }) {
  const q = String(rawQ ?? '').trim().slice(0, 100)
  const page = Math.max(1, Number.parseInt(rawPage, 10) || 1)
  const skip = (page - 1) * PAGE_SIZE
  const ctx = await myContext(userId)
  const plan = await loadPlan(prisma, userId, wk.period.id)
  const inPlan = {
    tasks: new Set((plan?.items || []).filter(i => i.taskId).map(i => String(i.taskId))),
    docs: new Set((plan?.items || []).filter(i => i.requirementDocId).map(i => String(i.requirementDocId)))
  }
  const krs = await linkableKrs(userId, wk.period, tab === 'krs' ? await progressMap(userId, wk.period.year) : null)
  const projectIds = [...ctx.projectIds].map(BigInt)
  const visibleTask = ctx.engineerId != null
    ? { OR: [{ assigneeId: ctx.engineerId }, { assigneeId: null, projectId: { in: projectIds } }] }
    : { assigneeId: null, projectId: { in: projectIds } }
  const base = { tab, page, pageSize: PAGE_SIZE, q }

  if (tab === 'chores') {
    return { ...base, total: WORK_CATEGORIES.length, rows: WORK_CATEGORIES.map(c => ({ kind: 'CHORE', workCategory: c, label: CATEGORY_LABEL[c] })) }
  }

  if (tab === 'tasks') {
    if (ctx.engineerId == null) return { ...base, total: 0, rows: [], noEngineer: true }
    const docHits = await docIdsMatching(q, projectIds)
    const where = {
      assigneeId: ctx.engineerId, deletedAt: null, status: { not: 'VERIFIED' },
      ...(q ? { OR: [{ title: { contains: q } }, { project: { name: { contains: q } } }, ...(docHits.length ? [{ requirementDocId: { in: docHits } }] : [])] } : {})
    }
    const [total, tasks] = await Promise.all([
      prisma.task.count({ where }),
      prisma.task.findMany({ where, select: TASK_SELECT, orderBy: [{ plannedEndAt: 'asc' }, { id: 'desc' }], skip, take: PAGE_SIZE })
    ])
    const maps = await projectAndDocMaps(tasks)
    const suggest = await suggestedKrs(userId, tasks, krs)
    return { ...base, total, rows: tasks.map(t => taskRow(t, { ...maps, inPlan, suggest })) }
  }

  if (tab === 'pool') {
    if (!projectIds.length) return { ...base, total: 0, rows: [] }
    const where = {
      projectId: { in: projectIds }, status: 'APPROVED', execStatus: { not: 'LAUNCHED' }, deletedAt: null,
      ...(q ? { OR: [{ docNo: { contains: q } }, { title: { contains: q } }] } : {})
    }
    const [total, docs] = await Promise.all([
      prisma.requirementDoc.count({ where }),
      prisma.requirementDoc.findMany({ where, select: { id: true, docNo: true, title: true, projectId: true, launchAt: true, execStatus: true }, orderBy: [{ launchAt: 'asc' }, { id: 'desc' }], skip, take: PAGE_SIZE })
    ])
    const tasks = docs.length
      ? await prisma.task.findMany({ where: { requirementDocId: { in: docs.map(d => d.id) }, deletedAt: null, status: { not: 'VERIFIED' }, ...visibleTask }, select: TASK_SELECT, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] })
      : []
    const maps = await projectAndDocMaps(tasks, docs.map(d => d.id))
    const projs = await prisma.project.findMany({ where: { id: { in: [...new Set(docs.map(d => d.projectId))] } }, select: { id: true, name: true } })
    const pm = new Map(projs.map(p => [String(p.id), p]))
    const suggest = await suggestedKrs(userId, tasks, krs)
    return {
      ...base, total,
      rows: docs.map(d => ({
        kind: 'REQ_DOC', requirementDocId: String(d.id), docNo: d.docNo, title: d.title, launchAt: dbDateKey(d.launchAt), execStatus: d.execStatus,
        project: pm.get(String(d.projectId)) ? { id: String(d.projectId), name: pm.get(String(d.projectId)).name } : null,
        inPlan: inPlan.docs.has(String(d.id)),
        tasks: tasks.filter(t => String(t.requirementDocId) === String(d.id)).map(t => taskRow(t, { ...maps, inPlan, suggest }))
      }))
    }
  }

  if (tab === 'projects') {
    if (!projectIds.length) return { ...base, total: 0, rows: [] }
    const where = { id: { in: projectIds }, ...(q ? { OR: [{ name: { contains: q } }, { code: { contains: q } }] } : {}) }
    const [total, projs] = await Promise.all([
      prisma.project.count({ where }),
      prisma.project.findMany({ where, select: { id: true, name: true, code: true, status: true }, orderBy: { id: 'desc' }, skip, take: PAGE_SIZE })
    ])
    // 已上线文档下没人领的功能不再列(需求池同口径); 分给我的照常列
    const launched = projs.length
      ? (await prisma.requirementDoc.findMany({ where: { projectId: { in: projs.map(p => p.id) }, execStatus: 'LAUNCHED' }, select: { id: true } })).map(d => d.id)
      : []
    const tasks = projs.length
      ? (await prisma.task.findMany({ where: { projectId: { in: projs.map(p => p.id) }, deletedAt: null, status: { not: 'VERIFIED' }, ...visibleTask }, select: TASK_SELECT, orderBy: [{ plannedEndAt: 'asc' }, { id: 'desc' }], take: 500 }))
        .filter(t => !(t.assigneeId == null && t.requirementDocId != null && launched.some(id => String(id) === String(t.requirementDocId))))
      : []
    const maps = await projectAndDocMaps(tasks)
    const suggest = await suggestedKrs(userId, tasks, krs)
    return {
      ...base, total,
      rows: projs.map(p => ({
        kind: 'PROJECT', project: { id: String(p.id), name: p.name, code: p.code, status: p.status },
        tasks: tasks.filter(t => String(t.projectId) === String(p.id)).map(t => taskRow(t, { ...maps, inPlan, suggest }))
      }))
    }
  }

  if (tab === 'krs') {
    const all = [...krs.month.krs, ...krs.quarter.krs].filter(k => !q || k.title.includes(q) || k.objectiveTitle.includes(q))
    const links = all.length
      ? await prisma.okr27KrLink.findMany({ where: { ownerId: BigInt(userId), validTo: null, krId: { in: all.map(k => BigInt(k.id)) } } })
      : []
    const taskIds = links.filter(l => l.targetType === 'TASK').map(l => l.targetId)
    const docIds = links.filter(l => l.targetType === 'REQ_DOC').map(l => l.targetId)
    const tasks = taskIds.length || docIds.length
      ? await prisma.task.findMany({
        where: { deletedAt: null, status: { not: 'VERIFIED' }, OR: [{ id: { in: taskIds } }, ...(docIds.length ? [{ requirementDocId: { in: docIds }, ...visibleTask }] : [])] },
        select: TASK_SELECT
      })
      : []
    const maps = await projectAndDocMaps(tasks, docIds)
    const rows = all.slice(skip, skip + PAGE_SIZE).map((k) => {
      const mine = links.filter(l => String(l.krId) === k.id)
      const tIds = new Set(mine.filter(l => l.targetType === 'TASK').map(l => String(l.targetId)))
      const dIds = new Set(mine.filter(l => l.targetType === 'REQ_DOC').map(l => String(l.targetId)))
      const suggest = new Map()
      const ts = tasks.filter(t => tIds.has(String(t.id)) || (t.requirementDocId && dIds.has(String(t.requirementDocId))))
      for (const t of ts) suggest.set(String(t.id), k.id)
      return {
        kind: 'KR', kr: k,
        docs: [...dIds].map(id => maps.docMap.get(id)).filter(Boolean).map(d => ({ id: String(d.id), docNo: d.docNo, title: d.title, inPlan: inPlan.docs.has(String(d.id)) })),
        tasks: ts.map(t => taskRow(t, { ...maps, inPlan, suggest }))
      }
    })
    return { ...base, total: all.length, rows, empty: { month: !krs.month.krs.length, quarter: !krs.quarter.krs.length } }
  }

  throw new Okr27Error('BAD_REQUEST', 'tab 只能是 tasks / pool / projects / chores / krs')
}

// ---------------------------------------------------------------- 计划 vs 实际(OKR-11 / 5.3)

const TS_SELECT = { id: true, taskId: true, projectId: true, workCategory: true, workDate: true, hours: true, status: true, workContent: true }

/** 计划外工时那一行要「加入下周规划」时的目标: 功能 T / 事务类 C / 只挂了项目 P */
export function suggestionTarget(row) {
  if (row.taskId != null) return { key: `T${row.taskId}`, kind: 'TASK' }
  if (row.workCategory) return { key: `C${row.workCategory}`, kind: 'CHORE' }
  return { key: `P${row.projectId}`, kind: 'CHORE' }
}

/** 上一周的周期行(没生成 / 早于新体系起始日 → null) */
export async function prevWeekPeriod(wk) {
  const k = addDays(wk.start, -7)
  if (wk.startDate && k < wk.startDate) return null
  return prisma.okr27Period.findFirst({ where: { type: 'WEEK', startDate: keyToDate(k) } })
}

/** 规划行 / 周期行 → wk(resolveWeekPeriod 的同款结构) */
export function wkOfPeriod(period) {
  return { week: { year: period.year, weekNo: period.seq }, period, start: dbDateKey(period.startDate), end: dbDateKey(period.endDate) }
}

/** 下一周的周期行(没生成 → null) */
async function nextWeekPeriod(wk) {
  const k = addDays(wk.start, 7)
  return prisma.okr27Period.findFirst({ where: { type: 'WEEK', startDate: keyToDate(k) } })
}

/**
 * 实时算一周的计划 vs 实际。plan = 规划行(含未删条目), null = 没有规划(全部计划外)。
 * 返回 { items:[{ itemId, plannedHours, actualHours, diff, rate, status, flags }], unplanned:{ hours, ratio, rows }, total, plannedActualHours, ... }
 * 不变式: plannedActualHours + unplanned.hours = total(按分累加, 误差 0)
 */
export async function computeWeekActuals({ ownerId, wk, plan, now = new Date(), projectIds = null }) {
  const today = shanghaiDateKey(now)
  const eng = await prisma.engineer.findUnique({ where: { userId: BigInt(ownerId) }, select: { id: true } })
  // 0.8.13 OKR-15 项目负责人: 只算挂在这些项目上的条目与工时(projectIds = 字符串集合)
  const inProj = projectIds ? { projectId: { in: [...projectIds].map(BigInt) } } : {}
  const raw = eng
    ? await prisma.timesheet.findMany({
      where: { engineerId: eng.id, deletedAt: null, status: { in: ['SUBMITTED', 'APPROVED'] }, workDate: { gte: keyToDate(wk.start), lte: keyToDate(wk.end) }, ...inProj },
      select: TS_SELECT, orderBy: [{ workDate: 'asc' }, { id: 'asc' }]
    })
    : []
  const rows = raw.map(r => ({ ...r, id: String(r.id), taskId: sid(r.taskId), projectId: sid(r.projectId), workDate: dbDateKey(r.workDate), hours: Number(r.hours) }))
  const planItems = (plan?.items || []).filter(i => !projectIds || (i.projectId != null && projectIds.has(String(i.projectId))))
  const taskIds = [...new Set([...rows.filter(r => r.taskId).map(r => r.taskId), ...planItems.filter(i => i.taskId).map(i => String(i.taskId))])]
  const tasks = taskIds.length ? await prisma.task.findMany({ where: { id: { in: taskIds.map(BigInt) } }, select: { id: true, title: true, status: true, requirementDocId: true, projectId: true } }) : []
  const taskMap = new Map(tasks.map(t => [String(t.id), t]))
  const taskDoc = new Map(tasks.filter(t => t.requirementDocId).map(t => [String(t.id), String(t.requirementDocId)]))
  const docIds = [...new Set(planItems.filter(i => i.requirementDocId).map(i => String(i.requirementDocId)))]
  const docs = docIds.length ? await prisma.requirementDoc.findMany({ where: { id: { in: docIds.map(BigInt) } }, select: { id: true, execStatus: true, acceptedAt: true } }) : []
  const docMap = new Map(docs.map(d => [String(d.id), d]))
  const items = planItems.map(i => ({ id: String(i.id), kind: i.kind, taskId: sid(i.taskId), requirementDocId: sid(i.requirementDocId), workCategory: i.workCategory, plannedHours: num(i.plannedHours), status: i.status, statusSource: i.statusSource, krId: sid(i.krId), projectId: sid(i.projectId) }))
  const m = matchTimesheets(items, rows, { taskDoc })
  const itemsOut = items.map((it) => {
    const a = m.items.get(it.id)
    const base = it.statusSource === 'MANUAL' ? it.status : autoItemStatus(it, { task: it.taskId ? taskMap.get(it.taskId) : null, doc: it.kind === 'REQ_DOC' ? docMap.get(it.requirementDocId) : null })
    return { itemId: it.id, kind: it.kind, krId: it.krId, ...itemActual({ plannedHours: it.plannedHours, actualCents: a.cents, pendingCents: a.pendingCents, baseStatus: base, statusSource: it.statusSource, weekStart: wk.start, today }), via: a.via, timesheetIds: a.rowIds }
  })
  // 计划外明细: 日期、项目、功能、内容; 已经加入下周建议的标 suggested
  const projIds = [...new Set(m.unplanned.map(r => r.projectId).filter(Boolean))]
  const projs = projIds.length ? await prisma.project.findMany({ where: { id: { in: projIds.map(BigInt) } }, select: { id: true, name: true } }) : []
  const projMap = new Map(projs.map(p => [String(p.id), p.name]))
  const nextP = await nextWeekPeriod(wk)
  const sugg = nextP ? await prisma.okr27PlanSuggestion.findMany({ where: { userId: BigInt(ownerId), periodId: nextP.id }, select: { targetKey: true } }) : []
  const suggested = new Set(sugg.map(x => x.targetKey))
  const unplannedRows = m.unplanned.map(r => ({
    id: r.id, workDate: r.workDate, hours: r.hours, status: r.status,
    project: r.projectId ? { id: r.projectId, name: projMap.get(r.projectId) ?? null } : null,
    task: r.taskId ? { id: r.taskId, title: taskMap.get(r.taskId)?.title ?? null } : null,
    workCategory: r.workCategory, categoryLabel: r.workCategory ? CATEGORY_LABEL[r.workCategory] ?? r.workCategory : null,
    content: String(r.workContent || '').slice(0, 200),
    suggested: suggested.has(suggestionTarget(r).key)
  }))
  // 本周完成 / 验收的功能(负责人 = 本人): 完成 = completed_at 落在本周; 验收 = VERIFIED 且 verified_at 落在本周, 或所属文档本周签回验收
  const range = weekRange(wk.week.year, wk.week.weekNo)
  const [doneTasks, verifiedTasks, acceptedDocs] = eng
    ? await Promise.all([
      prisma.task.count({ where: { assigneeId: eng.id, deletedAt: null, status: { in: ['DONE', 'VERIFIED'] }, completedAt: { gte: range.start, lte: range.end }, ...inProj } }),
      prisma.task.findMany({ where: { assigneeId: eng.id, deletedAt: null, status: 'VERIFIED', verifiedAt: { gte: range.start, lte: range.end }, ...inProj }, select: { id: true } }),
      prisma.requirementDoc.findMany({ where: { deletedAt: null, acceptedAt: { gte: range.start, lte: range.end } }, select: { id: true } })
    ])
    : [0, [], []]
  const viaDoc = acceptedDocs.length && eng
    ? await prisma.task.findMany({ where: { assigneeId: eng.id, deletedAt: null, requirementDocId: { in: acceptedDocs.map(d => d.id) }, ...inProj }, select: { id: true } })
    : []
  const verifiedIds = new Set([...verifiedTasks, ...viaDoc].map(t => String(t.id)))
  const approved = rows.filter(r => r.status === 'APPROVED').reduce((s, r) => s + cents(r.hours), 0)
  // 0.8.14 OKR-19 结算卡「按项目」: 本周全部实际工时按 timesheet.project 汇总(合计 = total)
  const byProj = new Map()
  for (const r of rows) byProj.set(r.projectId ?? '', (byProj.get(r.projectId ?? '') || 0) + cents(r.hours))
  const projIds2 = [...byProj.keys()].filter(k => k && !projMap.has(k))
  if (projIds2.length) for (const p of await prisma.project.findMany({ where: { id: { in: projIds2.map(BigInt) } }, select: { id: true, name: true } })) projMap.set(String(p.id), p.name)
  // 兼容 0.8.10 的字段(按功能 / 分类汇总)
  const byTask = new Map()
  const byCat = new Map()
  let other = 0
  for (const r of rows) {
    if (r.taskId != null) byTask.set(r.taskId, (byTask.get(r.taskId) || 0) + cents(r.hours))
    else if (r.workCategory) byCat.set(r.workCategory, (byCat.get(r.workCategory) || 0) + cents(r.hours))
    else other += cents(r.hours)
  }
  return {
    week: weekKey(wk.week), source: 'LIVE', updatedAt: now, planStatus: plan?.status ?? 'NONE',
    ...(projectIds ? { projectScope: [...projectIds] } : {}),
    items: itemsOut,
    unplanned: { hours: hoursOf(m.unplannedCents), ratio: m.totalCents ? r4(m.unplannedCents / m.totalCents) : 0, count: unplannedRows.length, rows: unplannedRows },
    total: hoursOf(m.totalCents),
    plannedActualHours: hoursOf(m.matchedCents),
    plannedHours: hoursOf(items.reduce((s, i) => s + cents(i.plannedHours), 0)),
    check: { matchedPlusUnplanned: hoursOf(m.matchedCents + m.unplannedCents), total: hoursOf(m.totalCents), ok: m.matchedCents + m.unplannedCents === m.totalCents },
    features: { done: doneTasks, verified: verifiedIds.size, doneItems: itemsOut.filter(i => i.status === 'DONE').length },
    nextWeek: nextP ? periodKey(nextP) : null,
    totalHours: hoursOf(m.totalCents), approvedHours: hoursOf(approved), pendingHours: hoursOf(m.totalCents - approved), count: rows.length,
    byTask: [...byTask].map(([taskId, c]) => ({ taskId, title: taskMap.get(taskId)?.title ?? null, hours: hoursOf(c) })).sort((a, b) => b.hours - a.hours),
    byCategory: [...byCat].map(([workCategory, c]) => ({ workCategory, label: CATEGORY_LABEL[workCategory] ?? workCategory, hours: hoursOf(c) })),
    otherHours: hoursOf(other),
    byProject: [...byProj].map(([projectId, c]) => ({ projectId: projectId || null, name: projectId ? projMap.get(projectId) ?? null : null, hours: hoursOf(c) })).sort((a, b) => b.hours - a.hours)
  }
}

/**
 * GET /time-plan/actuals: 已结算的周返回结算快照(source=SNAPSHOT, 补录工时不改); 其余实时算(source=LIVE)。live=true 强制实时
 */
export async function actuals({ ownerId, wk, now = new Date(), live = false, projectIds = null }) {
  const plan = await loadPlan(prisma, ownerId, wk.period.id)
  // 快照是整个人的, 只看项目范围(项目负责人)时一律实时按项目过滤
  if (plan?.status === 'SETTLED' && plan.settleSnapshot && !live && !projectIds) {
    return { ...plan.settleSnapshot, source: 'SNAPSHOT', settledAt: plan.settledAt, updatedAt: plan.settledAt }
  }
  return computeWeekActuals({ ownerId, wk, plan, now, projectIds })
}

// ---------------------------------------------------------------- 加入下周规划(先存成下周建议)

/**
 * POST /time-plan/suggestions { week, timesheetId }: 把本周一条计划外工时的功能 / 分类存成「下周建议」。
 * 只能本人; 工时要是本人这一周 SUBMITTED / APPROVED 的; 下周已经过去 409; 同一目标重复加 → 原样返回(幂等, hours 取本周该目标的计划外合计)
 */
export async function addSuggestion({ userId, wk, timesheetId, now = new Date() }) {
  if (!/^\d+$/.test(String(timesheetId ?? ''))) throw new Okr27Error('BAD_REQUEST', 'timesheetId 必填')
  const live = await actuals({ ownerId: userId, wk, now, live: true })
  const row = live.unplanned.rows.find(r => r.id === String(timesheetId))
  if (!row) throw new Okr27Error('BAD_REQUEST', '这条工时不是你本周的计划外工时')
  const nextP = await nextWeekPeriod(wk)
  if (!nextP) throw new Okr27Error('PERIOD_NOT_FOUND', '下周的 OKR 周期还没生成，请管理员在「OKR 设置 → 周期」里生成')
  if (shanghaiDateKey(now) > dbDateKey(nextP.endDate)) throw new Okr27Error('PLAN_WEEK_CLOSED', `${periodKey(nextP)} 已经过去，不能再加入`)
  const tgt = suggestionTarget({ taskId: row.task?.id ?? null, workCategory: row.workCategory, projectId: row.project?.id ?? null })
  const same = live.unplanned.rows.filter(r => suggestionTarget({ taskId: r.task?.id ?? null, workCategory: r.workCategory, projectId: r.project?.id ?? null }).key === tgt.key)
  const hours = hoursOf(same.reduce((s, r) => s + cents(r.hours), 0))
  const key = { userId: BigInt(userId), periodId: nextP.id, targetKey: tgt.key }
  const data = {
    kind: tgt.kind, taskId: row.task ? BigInt(row.task.id) : null, projectId: row.project ? BigInt(row.project.id) : null,
    workCategory: row.task ? null : (row.workCategory || null), sourceTimesheetId: BigInt(row.id), sourceWeek: weekKey(wk.week), hours
  }
  const saved = await prisma.okr27PlanSuggestion.upsert({ where: { userId_periodId_targetKey: key }, create: { ...key, ...data }, update: { hours, sourceWeek: data.sourceWeek } })
  return { id: String(saved.id), week: periodKey(nextP), targetKey: tgt.key, kind: tgt.kind, hours }
}

/** 某人某周的建议(规划页显示; 已在规划里的标 inPlan) */
async function suggestionsView(ownerId, periodId, items = []) {
  const rows = await prisma.okr27PlanSuggestion.findMany({ where: { userId: BigInt(ownerId), periodId: BigInt(periodId) }, orderBy: { id: 'asc' } })
  if (!rows.length) return []
  const taskIds = rows.filter(r => r.taskId).map(r => r.taskId)
  const tasks = taskIds.length ? await prisma.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, title: true, status: true, requirementDocId: true, docItemNo: true, projectId: true } }) : []
  const tm = new Map(tasks.map(t => [String(t.id), t]))
  const projIds = [...new Set([...rows.map(r => r.projectId), ...tasks.map(t => t.projectId)].filter(Boolean).map(String))]
  const projs = projIds.length ? await prisma.project.findMany({ where: { id: { in: projIds.map(BigInt) } }, select: { id: true, name: true } }) : []
  const pm = new Map(projs.map(p => [String(p.id), p.name]))
  const inTask = new Set(items.filter(i => i.taskId).map(i => String(i.taskId)))
  const inCat = new Set(items.filter(i => i.kind === 'CHORE').map(i => i.workCategory))
  return rows.map((r) => {
    const t = r.taskId ? tm.get(String(r.taskId)) : null
    const pid = sid(r.projectId ?? t?.projectId)
    return {
      id: String(r.id), kind: r.kind, targetKey: r.targetKey, taskId: sid(r.taskId), workCategory: r.workCategory,
      label: t ? t.title : (r.workCategory ? CATEGORY_LABEL[r.workCategory] ?? r.workCategory : (pm.get(pid) ?? '')),
      project: pid ? { id: pid, name: pm.get(pid) ?? null } : null, hours: num(r.hours), sourceWeek: r.sourceWeek,
      inPlan: r.taskId ? inTask.has(String(r.taskId)) : (r.workCategory ? inCat.has(r.workCategory) : false)
    }
  })
}

/** DELETE /time-plan/suggestions/:id: 本人删掉一条建议 */
export async function removeSuggestion({ userId, id }) {
  if (!/^\d+$/.test(String(id ?? ''))) throw new Okr27Error('BAD_REQUEST', 'id 不合法')
  const r = await prisma.okr27PlanSuggestion.deleteMany({ where: { id: BigInt(id), userId: BigInt(userId) } })
  return { removed: r.count }
}

// ---------------------------------------------------------------- 定时(OKR-09 状态推进)

/** 每小时: 已提交且这周已开始(周一 00:00 起)的规划 → IN_PROGRESS。结算(SETTLED)留 P0-b */
export async function okr27PlanTick(now = new Date(), { userIds = null } = {}) {
  const today = keyToDate(shanghaiDateKey(now))
  // userIds: 只给测试用(注入未来时间时不碰共享库里别人的规划)
  const r = await prisma.okr27TimePlan.updateMany({
    where: { status: 'SUBMITTED', period: { startDate: { lte: today } }, ...(userIds ? { userId: { in: userIds.map(BigInt) } } : {}) },
    data: { status: 'IN_PROGRESS' }
  })
  return { inProgress: r.count }
}

// ---------------------------------------------------------------- 周结算(5.3: 下周一 02:00)


/**
 * 每小时: 周日已过完且到了下周一 02:00(上海)的规划 → 存计划 vs 实际快照(settle_snapshot), 状态 → SETTLED。
 * 草稿(到周日仍未提交)也结算: 记 unsubmitted, 只出实际工时、全部算计划外(5.6)。快照含条目计划 / 实际 / 偏差、计划外、本周完成与验收功能数。
 * 之后补录 / 审批工时不改快照(actuals 对已结算的周返回快照)。opts.userIds / years 只给测试用
 */
export async function okr27PlanSettleTick(now = new Date(), { userIds = null, years = null } = {}) {
  const today = shanghaiDateKey(now)
  const plans = await prisma.okr27TimePlan.findMany({
    where: {
      status: { not: 'SETTLED' },
      period: { endDate: { lt: keyToDate(today) }, ...(years ? { year: { in: years } } : {}) },
      ...(userIds ? { userId: { in: userIds.map(BigInt) } } : {})
    },
    include: { period: true, items: { where: { deletedAt: null }, orderBy: { seq: 'asc' } } }
  })
  let settled = 0
  let notified = 0
  for (const p of plans) {
    if (weekSettleAt(dbDateKey(p.period.endDate)).getTime() > now.getTime()) continue
    const wk = wkOfPeriod(p.period)
    const unsubmitted = p.status === 'DRAFT'
    const snap = await computeWeekActuals({ ownerId: p.userId, wk, plan: unsubmitted ? null : p, now })
    const snapshot = JSON.parse(JSON.stringify({ ...snap, source: 'SNAPSHOT', unsubmitted, settledAt: now, planned: unsubmitted ? [] : p.items.map(i => ({ itemId: String(i.id), plannedHours: num(i.plannedHours), krId: sid(i.krId) })) }))
    const r = await prisma.okr27TimePlan.updateMany({ where: { id: p.id, status: { not: 'SETTLED' } }, data: { status: 'SETTLED', settledAt: now, settleSnapshot: snapshot } })
    settled += r.count
    // 0.8.14 OKR-19: 已提交规划的人收到「上周时间规划已结算」, 点进去是结算卡(草稿 / 没交的不发)
    if (r.count && !unsubmitted) {
      const key = periodKey(p.period)
      await pushNotification({
        userId: String(p.userId), actorId: null, type: SETTLED_NOTIFY, channels: ['site'], data: { week: key, planId: String(p.id) },
        title: `${key} 时间规划已结算`,
        body: `上周（${key}）的时间规划已结算：本周完成的功能、交付的文档和工时汇总已生成结算卡，可以补一段说明`,
        link: `/admin/okr/week?week=${key}&card=1`
      }).then(() => { notified++ }).catch(e => console.error('[okr27 settle notify]', e.message))
    }
  }
  return { settled, notified }
}

export const SETTLED_NOTIFY = 'OKR27_PLAN_SETTLED'
