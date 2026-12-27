// OKR 2.0(okr27) P1-a(0.8.14)OKR-19: 周结算卡(开发结果与验收内容)。路由 GET /week-settlement、POST /week-settlement/note。
//
// 不单独落表: 每次读的时候从「结算快照(已结算的周)/ 实时计划 vs 实际(没结算的周)」+ 本周的功能 / 文档数据现算。
//   功能 —— 本周状态变为 DONE / VERIFIED 的、负责人是我(assignee = 我的工程师档案)的功能: delivery_log 本周有 COMPLETED,
//          或 verified_at / completed_at 落在本周(DONE → VERIFIED 不写 COMPLETED, 直接造的数据也没有流水)。去重, 不含已删除。
//          每个带验收状态: 已验收(VERIFIED / 已归档 / 所属文档已签回验收)/ 待验收(DONE)/ 验收打回(本周完成过、现在又回到未完成)
//   文档 —— 本周 accepted_at(验收签回, 0.8.7)或 launched_at(标记上线, 0.8.8)落在本周、负责人(owner_id)是我的需求文档, 未删除
//   工时 —— = OKR-11 的实际合计(已结算的周取快照的 total): 按项目(timesheet.project)/ 按 KR(条目挂的 KR, 没挂的「未归属」)/ 计划外
//          三种拆法各自加起来都 = 合计(按分累加, 误差 0)
//   计划 vs 实际 —— 条目表(计划 h / 实际 h / 偏差 / 状态), 已结算的取快照
//   补充说明 —— okr27_weekly_notes(一人一周一条, ≤500 字), 只能本人写; 没有规划的人也能写
// 看: 本人 / ADMIN / 主管评分范围 / 代管(同年度目标 assertCanView), 其余 403。补充说明只能写已经开始的周(未来周 409 WEEK_NOT_STARTED)。
import prisma from '../lib/prisma.js'
import { shanghaiDateKey, weekRange, weekKey } from './okrRules.js'
import { Okr27Error, periodKey } from './okr27Rules.js'
import { assertCanView } from './okr27Goals.js'
import { loadPlan, actuals, computeWeekActuals, decorate, weekPhase } from './okr27Plan.js'
import { cents, hoursOf } from './okr27CalcRules.js'
import { checkNoteInput } from './okr27Review.js'

const USER_SELECT = { id: true, name: true, username: true, avatarUrl: true, role: true }
const brief = u => (u ? { id: String(u.id), name: u.name || u.username, username: u.username, avatarUrl: u.avatarUrl ?? null, role: u.role } : null)
const FINISHED = ['DONE', 'VERIFIED', 'ARCHIVED']

/** 纯函数: 功能的验收状态 ACCEPTED(已验收)/ PENDING(待验收)/ REJECTED(验收打回) */
export function acceptanceState(task, doc) {
  if (task.status === 'VERIFIED' || task.status === 'ARCHIVED') return 'ACCEPTED'
  if (doc && !doc.deletedAt && doc.acceptedAt) return 'ACCEPTED'
  if (task.status === 'DONE') return 'PENDING'
  return 'REJECTED'
}

/** 纯函数: 计划 vs 实际的条目 → 按 KR 汇总(没挂 KR 的进「未归属」)+ 计划外一档; 合计 = 计划内实际 + 计划外 */
export function hoursByKr(items, unplannedHours) {
  const m = new Map()
  for (const it of items) {
    const k = it.krId ?? ''
    m.set(k, (m.get(k) || 0) + cents(it.actualHours))
  }
  const rows = [...m].map(([krId, c]) => ({ krId: krId || null, hours: hoursOf(c) })).filter(r => r.hours > 0 || r.krId)
  return { rows, unplannedHours: hoursOf(cents(unplannedHours)) }
}

async function ownerOf(ownerId) {
  if (!/^\d+$/.test(String(ownerId ?? ''))) throw new Okr27Error('BAD_REQUEST', 'userId 不合法')
  const u = await prisma.user.findFirst({ where: { id: BigInt(ownerId), deletedAt: null }, select: USER_SELECT })
  if (!u) throw new Okr27Error('BAD_REQUEST', '用户不存在')
  return u
}

/** 本周完成的我的功能(带验收状态) */
async function weekFeatures(engId, wk) {
  if (!engId) return []
  const range = weekRange(wk.week.year, wk.week.weekNo)
  const inRange = { gte: range.start, lte: range.end }
  const logs = await prisma.deliveryLog.findMany({ where: { event: 'COMPLETED', occurredAt: inRange }, select: { functionId: true, occurredAt: true } })
  const logIds = [...new Set(logs.map(l => String(l.functionId)))]
  const tasks = await prisma.task.findMany({
    where: {
      assigneeId: engId, deletedAt: null,
      OR: [
        ...(logIds.length ? [{ id: { in: logIds.map(BigInt) } }] : []),
        { verifiedAt: inRange },
        { completedAt: inRange, status: { in: ['DONE', 'VERIFIED'] } }
      ]
    },
    select: { id: true, title: true, status: true, docItemNo: true, projectId: true, requirementDocId: true, completedAt: true, verifiedAt: true },
    orderBy: { id: 'asc' }
  })
  const docIds = [...new Set(tasks.filter(t => t.requirementDocId).map(t => String(t.requirementDocId)))]
  const projIds = [...new Set(tasks.map(t => String(t.projectId)))]
  const [docs, projs] = await Promise.all([
    docIds.length ? prisma.requirementDoc.findMany({ where: { id: { in: docIds.map(BigInt) } }, select: { id: true, docNo: true, title: true, acceptedAt: true, deletedAt: true } }) : [],
    projIds.length ? prisma.project.findMany({ where: { id: { in: projIds.map(BigInt) } }, select: { id: true, name: true } }) : []
  ])
  const dm = new Map(docs.map(d => [String(d.id), d]))
  const pm = new Map(projs.map(p => [String(p.id), p.name]))
  const lastLog = new Map()
  for (const l of logs) {
    const k = String(l.functionId)
    if (!lastLog.has(k) || lastLog.get(k) < l.occurredAt) lastLog.set(k, l.occurredAt)
  }
  return tasks.map((t) => {
    const doc = t.requirementDocId ? dm.get(String(t.requirementDocId)) : null
    return {
      id: String(t.id), title: t.title, status: t.status, docItemNo: t.docItemNo,
      project: { id: String(t.projectId), name: pm.get(String(t.projectId)) ?? null },
      doc: doc ? { id: String(doc.id), docNo: doc.docNo, title: doc.title, accepted: !!doc.acceptedAt && !doc.deletedAt } : null,
      completedAt: lastLog.get(String(t.id)) ?? t.completedAt ?? t.verifiedAt ?? null,
      verifiedAt: t.verifiedAt,
      acceptance: acceptanceState(t, doc),
      reopened: !FINISHED.includes(t.status)
    }
  })
}

/** 本周交付的我负责的文档(签回验收 / 标记上线落在本周) */
async function weekDocs(ownerId, wk) {
  const range = weekRange(wk.week.year, wk.week.weekNo)
  const rows = await prisma.requirementDoc.findMany({
    where: {
      ownerId: BigInt(ownerId), deletedAt: null,
      OR: [{ acceptedAt: { gte: range.start, lte: range.end } }, { launchedAt: { gte: new Date(`${wk.start}T00:00:00Z`), lte: new Date(`${wk.end}T00:00:00Z`) } }]
    },
    select: { id: true, docNo: true, title: true, projectId: true, acceptedAt: true, launchedAt: true, execStatus: true },
    orderBy: { id: 'asc' }
  })
  const projs = rows.length ? await prisma.project.findMany({ where: { id: { in: [...new Set(rows.map(r => r.projectId))] } }, select: { id: true, name: true } }) : []
  const pm = new Map(projs.map(p => [String(p.id), p.name]))
  const inWeekKey = (k) => k && k >= wk.start && k <= wk.end
  return rows.map(d => {
    const acc = d.acceptedAt ? shanghaiDateKey(new Date(d.acceptedAt)) : null
    const lau = d.launchedAt ? new Date(d.launchedAt).toISOString().slice(0, 10) : null
    return {
      id: String(d.id), docNo: d.docNo, title: d.title, project: { id: String(d.projectId), name: pm.get(String(d.projectId)) ?? null },
      acceptedAt: d.acceptedAt, launchedAt: lau, execStatus: d.execStatus,
      events: [...(inWeekKey(acc) ? ['ACCEPTED'] : []), ...(inWeekKey(lau) ? ['LAUNCHED'] : [])]
    }
  })
}

/**
 * GET /week-settlement?week=&userId=。返回 { week, owner, plan, source, features, docs, hours, items, note, can }
 */
export async function weekSettlement({ viewer, viaAssistant = false, ownerId, wk, now = new Date() }) {
  const owner = await ownerOf(ownerId)
  const mine = String(viewer.id) === String(owner.id)
  if (!mine) await assertCanView(viewer, owner, { viaAssistant })
  const today = shanghaiDateKey(now)
  // 还没开始的周也能读(页面只在过去的周显示结算卡; 未来周读出来是空的实时数), phase 带给页面
  const phase = weekPhase(wk, today)
  const plan = await loadPlan(prisma, owner.id, wk.period.id)
  const a = await actuals({ ownerId: owner.id, wk, now })
  // 老快照(0.8.14 之前结算的)没有按项目拆: 实时补一份, 标 LIVE
  let byProject = a.byProject
  let byProjectSource = a.source
  if (!byProject) {
    const live = await computeWeekActuals({ ownerId: owner.id, wk, plan: a.unsubmitted ? null : plan, now })
    byProject = live.byProject
    byProjectSource = 'LIVE'
  }
  // 条目(老快照的 items 没有 krId, 用 planned 补)
  const plannedKr = new Map((a.planned || []).map(p => [p.itemId, p.krId]))
  const aItems = (a.items || []).map(i => ({ ...i, krId: i.krId !== undefined ? i.krId : (plannedKr.get(i.itemId) ?? null) }))
  const decorated = plan && !a.unsubmitted ? await decorate(plan.items, { ownerId: owner.id, krs: { byId: new Map() } }) : []
  const dmap = new Map(decorated.map(d => [d.id, d]))
  const items = aItems.map((i) => {
    const d = dmap.get(i.itemId)
    return {
      itemId: i.itemId, kind: i.kind, label: d?.label ?? `#${i.itemId}`, project: d?.project ?? null, krId: i.krId,
      kr: d?.kr ? { id: d.kr.id, title: d.kr.title, objectiveTitle: d.kr.objectiveTitle } : null,
      plannedHours: i.plannedHours, actualHours: i.actualHours, diff: i.diff, rate: i.rate, status: i.status, flags: i.flags ?? null
    }
  })
  const byKr = hoursByKr(aItems, a.unplanned?.hours ?? 0)
  const krIds = byKr.rows.filter(r => r.krId).map(r => r.krId)
  const krRows = krIds.length ? await prisma.okrKeyResult.findMany({ where: { id: { in: krIds.map(BigInt) } }, select: { id: true, title: true, objective: { select: { title: true } } } }) : []
  const km = new Map(krRows.map(k => [String(k.id), k]))
  const eng = await prisma.engineer.findUnique({ where: { userId: owner.id }, select: { id: true } })
  const [features, docs, noteRow] = await Promise.all([
    weekFeatures(eng?.id ?? null, wk),
    weekDocs(owner.id, wk),
    prisma.okr27WeeklyNote.findUnique({ where: { userId_periodId: { userId: owner.id, periodId: wk.period.id } } })
  ])
  const count = s => features.filter(f => f.acceptance === s).length
  const status = !plan ? 'NONE' : plan.status
  return {
    week: weekKey(wk.week), period: { key: periodKey(wk.period), start: wk.start, end: wk.end }, phase,
    owner: brief(owner),
    plan: plan ? { id: String(plan.id), status, submittedAt: plan.submittedAt, lateSubmit: plan.lateSubmit, settledAt: plan.settledAt } : null,
    settled: status === 'SETTLED', source: a.source, settledAt: a.source === 'SNAPSHOT' ? a.settledAt : null, unsubmitted: !!a.unsubmitted || !plan || status === 'DRAFT',
    features: { count: features.length, accepted: count('ACCEPTED'), pending: count('PENDING'), rejected: count('REJECTED'), items: features },
    docs: { count: docs.length, items: docs },
    hours: {
      total: a.total, plannedHours: a.plannedHours, plannedActualHours: a.plannedActualHours, unplannedHours: a.unplanned?.hours ?? 0,
      byProject, byProjectSource,
      byKr: byKr.rows.map(r => ({ ...r, title: r.krId ? (km.get(r.krId)?.title ?? `KR #${r.krId}`) : null, objectiveTitle: r.krId ? (km.get(r.krId)?.objective?.title ?? null) : null })),
      check: {
        byProject: hoursOf((byProject || []).reduce((s, r) => s + cents(r.hours), 0)),
        byKrPlusUnplanned: hoursOf(byKr.rows.reduce((s, r) => s + cents(r.hours), 0) + cents(byKr.unplannedHours))
      }
    },
    items,
    note: noteRow ? { content: noteRow.content, updatedAt: noteRow.updatedAt } : null,
    can: { note: mine && !viaAssistant }
  }
}

/** POST /week-settlement/note { week, content }: 本人; 这周要已经开始; ≤500 字, 空 = 清掉 */
export async function saveWeeklyNote({ userId, wk, content, now = new Date() }) {
  if (weekPhase(wk, shanghaiDateKey(now)) === 'FUTURE') throw new Okr27Error('WEEK_NOT_STARTED', `${weekKey(wk.week)} 还没开始，不能写补充说明`)
  const text = checkNoteInput(content)
  const key = { userId: BigInt(userId), periodId: wk.period.id }
  if (!text) {
    await prisma.okr27WeeklyNote.deleteMany({ where: key })
    return { week: weekKey(wk.week), note: null }
  }
  const row = await prisma.okr27WeeklyNote.upsert({ where: { userId_periodId: key }, create: { ...key, content: text }, update: { content: text, updatedAt: now } })
  return { week: weekKey(wk.week), note: { content: row.content, updatedAt: row.updatedAt } }
}

