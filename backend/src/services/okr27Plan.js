// OKR 2.0(okr27)周时间规划(OKR-06 / 07 / 08 / 09)与「我的本周」的数据(OKR-13 的计划 h / 已用 h)。路由 routes/okr27.js。
//
// 一人一周一张规划(okr27_time_plans, 唯一 user + 周期), 条目整张替换(删掉的软删)。周 = okr27_periods 的 WEEK(ISO 周)。
//   - 只有新体系的周才有规划: 周一早于 okr27.startDate(2027-01-01)的周 → 422 PLAN_NOT_AVAILABLE(旧周 OKR 只读归档)
//   - 过去的周只读(409 PLAN_WEEK_CLOSED); 本周与未来周可编辑; 已结算(SETTLED, P0-b)409 PLAN_SETTLED
//   - 草稿只查格式; 提交(及提交后的每次保存)按 OKR-09 校验: 合计 ≤ 可用工时(PLAN_OVER_CAPACITY 带小时数)、
//     每条挂功能或需求文档(事务类除外)、每条挂 KR 或写了 4–100 字说明的未归属。未归属只提示不拦(Q3)
//   - 提交即生效, 不要主管确认(Q2)。周一 24:00 后提交记迟交, 新体系首周不计
//   - 提交后按「人 + 功能 / 文档 → KR」写 okr27_kr_links(同一目标同一期只有一条有效关联, 换挂记 validTo)
//   - 状态: DRAFT → SUBMITTED → IN_PROGRESS(进入该周周一 00:00, okr27PlanTick 每小时推进; 读的时候也按日期现算)
// 权限: 看 = 本人 / ADMIN / 主管评分范围 / 代管(同年度目标 assertCanView); 写 = 只有本人(助手只读, 路由 humanOnly)。
import prisma from '../lib/prisma.js'
import { shanghaiDateKey, parseWeek, weekRange, weekKey, krProgress } from './okrRules.js'
import { Okr27Error, periodKey, dbDateKey, keyToDate, addDays, isAutoMetric, quarterOfMonth } from './okr27Rules.js'
import { okr27StartDate, periodView } from './okr27Periods.js'
import { assertCanView } from './okr27Goals.js'
import { weekStartKey } from './okr27Switch.js'
import {
  parseWorkdayConfig, defaultAvailableHours, weekWorkdays, isLateSubmit, deadlineOf, normalizeTimePlan, duplicateItems,
  planSummary, submitErrors, throwPlanErrors, autoItemStatus, WORK_CATEGORIES, CATEGORY_LABEL, REASON_TYPE_LABEL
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
    throw new Okr27Error('PLAN_NOT_AVAILABLE', `${startDate.slice(0, 4)} 年起每周提交时间规划；${weekKey(week)} 属于旧的周 OKR（已归档只读），请到「历史周 OKR」查看`, { week: weekKey(week), startDate })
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
function weekPhase(wk, today) {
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
export async function linkableKrs(ownerId, period) {
  const month = period.monthOfWeek
  const year = period.year
  const [mp, qp] = await Promise.all([
    prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'MONTH', year, seq: month } } }),
    prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'QUARTER', year, seq: quarterOfMonth(month) } } })
  ])
  const pids = [mp, qp].filter(Boolean).map(p => p.id)
  const objs = pids.length
    ? await prisma.okrObjective.findMany({
      where: { periodId: { in: pids }, ownerId: BigInt(ownerId), status: { not: 'DROPPED' } },
      include: { keyResults: { orderBy: { seq: 'asc' } } },
      orderBy: { seq: 'asc' }
    })
    : []
  const group = (p, level) => ({
    level, period: p ? periodKey(p) : null, exists: !!p,
    krs: objs.filter(o => p && String(o.periodId) === String(p.id)).flatMap(o => o.keyResults.map(k => ({
      id: String(k.id), title: k.title, objectiveId: String(o.id), objectiveTitle: o.title, level, period: periodKey(p), periodId: String(p.id),
      metricType: k.metricType, progress: r4(isAutoMetric(k.metricType) ? (k.autoProgress ?? 0) : krProgress(k))
    })))
  })
  const out = { month: group(mp, 'MONTH'), quarter: group(qp, 'QUARTER') }
  out.byId = new Map([...out.month.krs, ...out.quarter.krs].map(k => [k.id, k]))
  return out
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

async function decorate(items, { ownerId, krs }) {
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
      unassignedReason: it.unassignedReason,
      task: t ? { id: String(t.id), title: t.title, status: t.status, docItemNo: t.docItemNo, plannedStartAt: dbDateKey(t.plannedStartAt), plannedEndAt: dbDateKey(t.plannedEndAt), deleted: !!t.deletedAt } : null,
      doc: d ? { id: String(d.id), docNo: d.docNo, title: d.title, status: d.status, execStatus: d.execStatus, accepted: !!d.acceptedAt } : null,
      project: p ? { id: String(p.id), name: p.name, code: p.code } : null,
      kr
    }
  })
}

const loadPlan = (db, ownerId, periodId) => db.okr27TimePlan.findUnique({
  where: { userId_periodId: { userId: BigInt(ownerId), periodId: BigInt(periodId) } },
  include: { items: { where: { deletedAt: null }, orderBy: { seq: 'asc' } } }
})

// ---------------------------------------------------------------- 读(GET /time-plan)

export async function planView({ viewer, viaAssistant = false, ownerId, wk, now = new Date() }) {
  const owner = await loadOwner(ownerId)
  const mine = String(viewer.id) === String(owner.id)
  if (!mine) await assertCanView(viewer, owner, { viaAssistant })
  const today = shanghaiDateKey(now)
  const cfg = await workdayConfig()
  const defaultHours = defaultAvailableHours(wk.start, cfg)
  const plan = await loadPlan(prisma, owner.id, wk.period.id)
  const krs = await linkableKrs(owner.id, wk.period)
  const items = plan ? await decorate(plan.items, { ownerId: owner.id, krs }) : []
  const available = plan ? Number(plan.availableHours) : defaultHours
  const phase = weekPhase(wk, today)
  const status = effectiveStatus(plan, wk, today)
  const weekStartAt = weekRange(wk.week.year, wk.week.weekNo).start
  const writable = mine && !viaAssistant && phase !== 'PAST' && status !== 'SETTLED'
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
          availableReasonType: plan.availableReasonType, availableReasonLabel: plan.availableReasonType ? REASON_TYPE_LABEL[plan.availableReasonType] : null,
          availableReason: plan.availableReason, note: plan.note,
          submittedAt: plan.submittedAt, lateSubmit: plan.lateSubmit, settledAt: plan.settledAt, updatedAt: plan.updatedAt
        }
      : null,
    status,
    items,
    summary: { ...planSummary(items, available), doneCount: items.filter(i => i.status === 'DONE').length },
    krOptions: { month: { ...krs.month }, quarter: { ...krs.quarter } },
    can: {
      edit: writable,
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
      status: it.status || 'TODO', statusSource: it.statusSource, unassignedReason: it.unassignedReason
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
      await writeItems(tx, plan.id, input.items, plan.items, now)
      const firstSubmit = submit && plan.status === 'DRAFT'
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

const taskRow = (t, { projMap, docMap, inPlan, suggest }) => {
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

const TASK_SELECT = { id: true, title: true, status: true, projectId: true, requirementDocId: true, docItemNo: true, plannedStartAt: true, plannedEndAt: true, assigneeId: true }

async function projectAndDocMaps(tasks, extraDocIds = []) {
  const projIds = [...new Set(tasks.map(t => String(t.projectId)))]
  const docIds = [...new Set([...tasks.filter(t => t.requirementDocId).map(t => String(t.requirementDocId)), ...extraDocIds.map(String)])]
  const [projs, docs] = await Promise.all([
    projIds.length ? prisma.project.findMany({ where: { id: { in: projIds.map(BigInt) } }, select: { id: true, name: true } }) : [],
    docIds.length ? prisma.requirementDoc.findMany({ where: { id: { in: docIds.map(BigInt) } }, select: { id: true, docNo: true, title: true } }) : []
  ])
  return { projMap: new Map(projs.map(p => [String(p.id), p])), docMap: new Map(docs.map(d => [String(d.id), d])) }
}

/** 上次挂的 KR: 功能自己的有效关联 → 它来源需求文档的关联; 只给本周能挂的 */
async function suggestedKrs(ownerId, tasks, krs) {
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
  const krs = await linkableKrs(userId, wk.period)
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

// ---------------------------------------------------------------- 已用工时(OKR-13 顶部「已用 h」; 完整匹配留 P0-b)

/**
 * 这个人本周 SUBMITTED + APPROVED、未删除的工时(work_date 落在周一到周日), 按功能 / 分类汇总。
 * 计划 vs 实际的完整匹配(按文档、计划外)是 P0-b 的 OKR-11
 */
export async function actuals({ ownerId, wk, now = new Date() }) {
  const eng = await prisma.engineer.findUnique({ where: { userId: BigInt(ownerId) }, select: { id: true } })
  const empty = { week: weekKey(wk.week), totalHours: 0, approvedHours: 0, pendingHours: 0, count: 0, byTask: [], byCategory: [], otherHours: 0, updatedAt: now }
  if (!eng) return empty
  const rows = await prisma.timesheet.findMany({
    where: { engineerId: eng.id, deletedAt: null, status: { in: ['SUBMITTED', 'APPROVED'] }, workDate: { gte: keyToDate(wk.start), lte: keyToDate(wk.end) } },
    select: { id: true, taskId: true, workCategory: true, hours: true, status: true }
  })
  const r2 = n => Math.round(n * 100) / 100
  const byTask = new Map()
  const byCat = new Map()
  let other = 0
  for (const r of rows) {
    const h = Number(r.hours)
    if (r.taskId != null) byTask.set(String(r.taskId), (byTask.get(String(r.taskId)) || 0) + h)
    else if (r.workCategory) byCat.set(r.workCategory, (byCat.get(r.workCategory) || 0) + h)
    else other += h
  }
  const titles = byTask.size ? await prisma.task.findMany({ where: { id: { in: [...byTask.keys()].map(BigInt) } }, select: { id: true, title: true } }) : []
  const tm = new Map(titles.map(t => [String(t.id), t.title]))
  const total = rows.reduce((s, r) => s + Number(r.hours), 0)
  const approved = rows.filter(r => r.status === 'APPROVED').reduce((s, r) => s + Number(r.hours), 0)
  return {
    ...empty,
    totalHours: r2(total), approvedHours: r2(approved), pendingHours: r2(total - approved), count: rows.length,
    byTask: [...byTask].map(([taskId, h]) => ({ taskId, title: tm.get(taskId) ?? null, hours: r2(h) })).sort((a, b) => b.hours - a.hours),
    byCategory: [...byCat].map(([workCategory, h]) => ({ workCategory, label: CATEGORY_LABEL[workCategory] ?? workCategory, hours: r2(h) })),
    otherHours: r2(other)
  }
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
