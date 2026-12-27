// OKR 2.0(okr27)0.8.13 OKR-15 团队向下看 + 催交。路由 routes/okr27.js(GET /team/week、POST /team/remind)。
//
// 谁能看(服务端判, 不只藏按钮):
//   ADMIN(dataScope=ALL)                 → 全部(在职工程师 / 组长 / 经理, 免提交名单除外, 再加本周有规划的人)
//   有主管评分范围的(MANAGER, managerScoreScope 口径: 本团队成员, 不含自己与 ADMIN) → 本团队; ?team= 别的团队 → 403
//   项目负责人(projects.manager_id = 我)  → 只看挂在自己项目上的条目与工时(项目成员 + 本周在这些项目上有规划条目 / 工时的人)
//   其余                                  → 403「你没有查看该团队的权限」
//   ?project= 指定项目: ADMIN 或该项目负责人; 数字只算这个项目(PROJECT 模式), 否则是 TEAM 模式(整个人的数字)
// 每人一行的数字和个人页(「我的本周」)同一个来源, 保证一致:
//   计划 h = GET /time-plan 的 summary.plannedHours; 实际 h / 计划外占比 / 完成 / 验收 = GET /time-plan/actuals 的
//   totalHours / unplanned.ratio / features.doneItems / features.verified(已结算的周是结算快照); 月度 KR 平均达成 = 这一周可挂的
//   月度 KR(按周四所在月)的系统进度简单平均(没有月度 KR → null)。PROJECT 模式按项目实时过滤, 不给 KR 达成。
// 规划状态: 没有规划或没提交 → UNSUBMITTED(未提交); 提交时已过周一 24:00 → LATE(迟交); 其余 SUBMITTED(已提交)。
// 催交: 只给能看到这一行的人; 本人已提交 → 409; 过去的周 → 409; 同一个人 1 小时内只发一次(不管谁催、催哪周) → 429「1 小时内已提醒过」。
//   以 audit_logs(action = okr27.team.remind, resource = 被催的人)判 1 小时, 通知关掉了也不会被反复催; 同一进程内连点再加一把锁。
import prisma from '../lib/prisma.js'
import { getDataScope } from '../lib/auth.js'
import { pushNotification } from '../lib/notify.js'
import { shanghaiDateKey, weekKey } from './okrRules.js'
import { Okr27Error, keyToDate } from './okr27Rules.js'
import { managerScoreScope, scopeCovers, canManageOkrOf } from './okrAccess.js'
import { exemptIds } from './okrExempt.js'
import { loadPlan, linkableKrs, actuals, weekPhase } from './okr27Plan.js'
import { planSummary } from './okr27PlanRules.js'
import { progressMap } from './okr27Calc.js'

export const REMIND_TYPE = 'OKR27_PLAN_REMIND'
export const REMIND_ACTION = 'okr27.team.remind'
export const REMIND_COOLDOWN_MS = 60 * 60 * 1000
export const UNPLANNED_HIGH = 0.3
const CLOSED_PROJECT = ['CLOSED', 'CANCELLED']
const USER_SELECT = { id: true, name: true, username: true, avatarUrl: true, role: true }
const FORBIDDEN = '你没有查看该团队的权限'
const r4 = n => (n == null ? null : Math.round(n * 10000) / 10000)
const brief = u => (u ? { id: String(u.id), name: u.name || u.username, username: u.username, avatarUrl: u.avatarUrl ?? null, role: u.role } : null)
const isDigits = v => /^\d+$/.test(String(v ?? ''))

/** 查看人的范围: { isAdmin, scope(null = 全部 / Set), team(有团队范围), ledProjects, any } */
export async function teamAccess(viewer) {
  const isAdmin = getDataScope(viewer?.role) === 'ALL'
  const scope = isAdmin ? null : await managerScoreScope(viewer)
  const ledProjects = await prisma.project.findMany({
    where: { managerId: BigInt(viewer.id), deletedAt: null, status: { notIn: CLOSED_PROJECT } },
    select: { id: true, name: true, code: true }, orderBy: { id: 'desc' }
  })
  const team = isAdmin || (scope instanceof Set && scope.size > 0)
  return { isAdmin, scope, team, ledProjects, any: team || ledProjects.length > 0 }
}

/** 这些项目这一周涉及的人: 在项目里的成员 + 本周在项目上有规划条目 / 已提交工时的人。返回 Set<userId> */
export async function projectPeople(projectIds, wk) {
  const pids = [...projectIds].map(BigInt)
  if (!pids.length) return new Set()
  const [members, items, ts] = await Promise.all([
    prisma.projectMember.findMany({ where: { projectId: { in: pids }, leaveDate: null }, select: { userId: true, engineerId: true } }),
    prisma.okr27TimePlanItem.findMany({ where: { deletedAt: null, projectId: { in: pids }, plan: { periodId: wk.period.id } }, select: { plan: { select: { userId: true } } } }),
    prisma.timesheet.findMany({
      where: { projectId: { in: pids }, deletedAt: null, status: { in: ['SUBMITTED', 'APPROVED'] }, workDate: { gte: keyToDate(wk.start), lte: keyToDate(wk.end) } },
      select: { engineerId: true }, distinct: ['engineerId']
    })
  ])
  const ids = new Set()
  for (const m of members) if (m.userId != null) ids.add(String(m.userId))
  for (const i of items) ids.add(String(i.plan.userId))
  const engIds = [...new Set([...members.filter(m => m.userId == null && m.engineerId != null).map(m => m.engineerId), ...ts.map(t => t.engineerId)].map(String))]
  if (engIds.length) {
    const engs = await prisma.engineer.findMany({ where: { id: { in: engIds.map(BigInt) } }, select: { userId: true } })
    for (const e of engs) if (e.userId != null) ids.add(String(e.userId))
  }
  return ids
}

/**
 * 看别人「我的本周」时的项目范围(项目负责人口径): 显式 projectId → ADMIN 或该项目负责人才行; 否则 = 我负责的、这个人这周涉及的项目。
 * 返回 Set<projectId>; 不是项目负责人 / 这个人不在我的项目里 → null(调用方再走 403)
 */
export async function projectScopeFor(viewer, ownerId, wk, projectId = null) {
  const acc = await teamAccess(viewer)
  if (projectId != null && projectId !== '') {
    if (!isDigits(projectId)) throw new Okr27Error('BAD_REQUEST', 'projectId 不合法')
    if (!acc.isAdmin && !acc.ledProjects.some(p => String(p.id) === String(projectId))) throw new Okr27Error('TEAM_FORBIDDEN', '只能看自己负责的项目')
    return new Set([String(projectId)])
  }
  if (!acc.ledProjects.length) return null
  const mine = new Set(acc.ledProjects.map(p => String(p.id)))
  const people = await projectPeople(mine, wk)
  return people.has(String(ownerId)) ? mine : null
}

/** TEAM 模式的人: ADMIN = 在职工程师 / 组长 / 经理(免提交除外)+ 本周有规划的人; 其余 = 主管评分范围 */
export async function teamPeople(acc, wk) {
  if (!acc.isAdmin) return new Set(acc.scope)
  const exempt = await exemptIds()
  const [us, plans] = await Promise.all([
    prisma.user.findMany({ where: { role: { in: ['FDE_ENGINEER', 'TEAM_LEAD', 'MANAGER'] }, status: 1, deletedAt: null }, select: { id: true } }),
    prisma.okr27TimePlan.findMany({ where: { periodId: wk.period.id }, select: { userId: true } })
  ])
  return new Set([...us.map(u => String(u.id)), ...plans.map(p => String(p.userId))].filter(id => !exempt.has(id)))
}

/** 筛选下拉: 团队(ADMIN 全部, 其余 = 我所在 / 我带的团队)、项目(ADMIN 全部进行中的, 其余 = 我负责的) */
async function filterOptions(viewer, acc) {
  const me = BigInt(viewer.id)
  const teams = acc.team
    ? await prisma.team.findMany({
      where: { deletedAt: null, status: 1, ...(acc.isAdmin ? {} : { OR: [{ members: { some: { userId: me } } }, { leaderId: me }] }) },
      select: { id: true, name: true }, orderBy: { id: 'asc' }, take: 200
    })
    : []
  const projects = acc.isAdmin
    ? await prisma.project.findMany({ where: { deletedAt: null, status: { notIn: CLOSED_PROJECT } }, select: { id: true, name: true, code: true }, orderBy: { id: 'desc' }, take: 300 })
    : acc.ledProjects
  return { teams: teams.map(t => ({ id: String(t.id), name: t.name })), projects: projects.map(p => ({ id: String(p.id), name: p.name, code: p.code })) }
}

export async function teamMemberIds(teamId) {
  const t = await prisma.team.findFirst({ where: { id: BigInt(teamId), deletedAt: null }, select: { id: true, leaderId: true, members: { select: { userId: true } } } })
  if (!t) return null
  const ids = new Set(t.members.map(m => String(m.userId)))
  if (t.leaderId != null) ids.add(String(t.leaderId))
  return ids
}

/** 1 小时内被催过的人 → Map<userId, 最近一次时间> */
async function recentReminds(userIds, now) {
  if (!userIds.length) return new Map()
  const rows = await prisma.auditLog.findMany({
    where: { action: REMIND_ACTION, resourceType: 'user', resourceId: { in: userIds.map(BigInt) }, createdAt: { gte: new Date(now.getTime() - REMIND_COOLDOWN_MS) } },
    select: { resourceId: true, createdAt: true }, orderBy: { createdAt: 'desc' }
  })
  const out = new Map()
  for (const r of rows) if (!out.has(String(r.resourceId))) out.set(String(r.resourceId), r.createdAt)
  return out
}

/** 并发跑(50 人团队 2 秒内): 每批 n 个 */
async function mapLimit(list, n, fn) {
  const out = new Array(list.length)
  let i = 0
  const worker = async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k], k) } }
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, worker))
  return out
}

/** 一个人这周的一行(数字与个人页同源) */
async function personRow({ user, wk, now, projectIds, withKr }) {
  const plan = await loadPlan(prisma, user.id, wk.period.id)
  const items = plan ? plan.items.filter(i => !projectIds || (i.projectId != null && projectIds.has(String(i.projectId)))) : []
  const act = await actuals({ ownerId: String(user.id), wk, now, projectIds })
  let monthKrAvg = null
  let monthKrCount = 0
  if (withKr) {
    const krs = await linkableKrs(user.id, wk.period, await progressMap(String(user.id), wk.period.year))
    const ps = krs.month.krs.map(k => k.progress).filter(p => p != null && Number.isFinite(Number(p)))
    monthKrCount = krs.month.krs.length
    monthKrAvg = ps.length ? r4(ps.reduce((s, p) => s + Number(p), 0) / ps.length) : null
  }
  const submission = !plan || !plan.submittedAt ? 'UNSUBMITTED' : plan.lateSubmit ? 'LATE' : 'SUBMITTED'
  return {
    user: brief(user),
    submission,
    planStatus: plan ? (plan.status === 'SUBMITTED' && shanghaiDateKey(now) >= wk.start ? 'IN_PROGRESS' : plan.status) : 'NONE',
    submittedAt: plan?.submittedAt ?? null,
    plannedHours: planSummary(items, 0).plannedHours,
    actualHours: act.totalHours ?? act.total ?? 0,
    pendingHours: act.pendingHours ?? 0,
    unplannedHours: act.unplanned?.hours ?? 0,
    unplannedRatio: act.unplanned?.ratio ?? 0,
    doneCount: act.features ? act.features.doneItems : 0,
    verifiedCount: act.features ? act.features.verified : 0,
    monthKrAvg, monthKrCount,
    source: act.source
  }
}

/**
 * GET /team/week?week=&team=&project=&onlyUnsubmitted=1&unplannedOver=1
 * 返回 { week, period, mode: TEAM|PROJECT, projectScope?, filters, rows, summary, can }
 */
export async function teamWeek({ viewer, wk, teamId = null, projectId = null, onlyUnsubmitted = false, unplannedOver = false, now = new Date() }) {
  const acc = await teamAccess(viewer)
  if (!acc.any) throw new Okr27Error('TEAM_FORBIDDEN', FORBIDDEN)
  let mode = 'TEAM'
  let projectIds = null
  let people
  if (projectId != null && projectId !== '') {
    if (!isDigits(projectId)) throw new Okr27Error('BAD_REQUEST', 'project 不合法')
    if (!acc.isAdmin && !acc.ledProjects.some(p => String(p.id) === String(projectId))) throw new Okr27Error('TEAM_FORBIDDEN', `${FORBIDDEN}（只能看自己负责的项目）`)
    mode = 'PROJECT'
    projectIds = new Set([String(projectId)])
  } else if (!acc.team) {
    mode = 'PROJECT'
    projectIds = new Set(acc.ledProjects.map(p => String(p.id)))
  }
  if (mode === 'TEAM') {
    people = await teamPeople(acc, wk)
    if (teamId != null && teamId !== '') {
      if (!isDigits(teamId)) throw new Okr27Error('BAD_REQUEST', 'team 不合法')
      const members = await teamMemberIds(teamId)
      if (!members) throw new Okr27Error('BAD_REQUEST', '团队不存在')
      // MANAGER 只能筛自己所在 / 带的团队; 别的团队 403
      if (!acc.isAdmin) {
        const mine = await prisma.team.count({ where: { id: BigInt(teamId), deletedAt: null, OR: [{ members: { some: { userId: BigInt(viewer.id) } } }, { leaderId: BigInt(viewer.id) }] } })
        if (!mine) throw new Okr27Error('TEAM_FORBIDDEN', FORBIDDEN)
      }
      people = new Set([...people].filter(id => members.has(id)))
    }
  } else {
    people = await projectPeople(projectIds, wk)
  }
  const users = people.size
    ? await prisma.user.findMany({ where: { id: { in: [...people].map(BigInt) }, deletedAt: null }, select: USER_SELECT })
    : []
  const today = shanghaiDateKey(now)
  const phase = weekPhase(wk, today)
  const withKr = mode === 'TEAM'
  const rows = await mapLimit(users, 6, user => personRow({ user, wk, now, projectIds, withKr }))
  // 年度目标状态(确认 / 代填按钮; 只有 TEAM 模式)
  const yp = withKr ? await prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'YEAR', year: wk.period.year, seq: 1 } } }) : null
  const states = yp && users.length ? await prisma.okr27GoalState.findMany({ where: { periodId: yp.id, ownerId: { in: users.map(u => u.id) } } }) : []
  const stateOf = new Map(states.map(s => [String(s.ownerId), s]))
  const reminded = await recentReminds(users.map(u => String(u.id)), now)
  const self = String(viewer.id)
  for (const [i, r] of rows.entries()) {
    const u = users[i]
    const st = stateOf.get(r.user.id)
    const yearStatus = yp ? (st?.status ?? 'DRAFT') : null
    const notSelf = r.user.id !== self
    r.year = yp ? { period: String(yp.year), status: yearStatus, submittedAt: st?.submittedAt ?? null, operatorId: st?.operatorId != null ? String(st.operatorId) : null } : null
    r.remindedAt = reminded.get(r.user.id) ?? null
    r.can = {
      remind: r.submission === 'UNSUBMITTED' && phase !== 'PAST' && notSelf,
      confirmYear: !!yp && yearStatus === 'SUBMITTED' && scopeCovers(acc.scope, r.user.id) && (notSelf || acc.isAdmin),
      proxyYear: !!yp && yearStatus === 'DRAFT' && notSelf && await canManageOkrOf(viewer, r.user.id, { targetRole: u.role }),
      viewOkr: withKr && (acc.isAdmin || scopeCovers(acc.scope, r.user.id) || await canManageOkrOf(viewer, r.user.id, { targetRole: u.role }))
    }
  }
  const ORDER = { UNSUBMITTED: 0, LATE: 1, SUBMITTED: 2 }
  rows.sort((a, b) => ORDER[a.submission] - ORDER[b.submission] || String(a.user.name).localeCompare(String(b.user.name), 'zh'))
  const all = rows
  const shown = all.filter(r => (!onlyUnsubmitted || r.submission === 'UNSUBMITTED') && (!unplannedOver || r.unplannedRatio > UNPLANNED_HIGH + 1e-9))
  const sum = (list, k) => Math.round(list.reduce((s, r) => s + (Number(r[k]) || 0), 0) * 100) / 100
  return {
    week: weekKey(wk.week),
    period: { startDate: wk.start, endDate: wk.end, month: wk.period.monthOfWeek },
    phase, mode,
    ...(projectIds ? { projectScope: [...projectIds] } : {}),
    filters: { ...(await filterOptions(viewer, acc)), team: teamId ? String(teamId) : null, project: projectId ? String(projectId) : null, onlyUnsubmitted: !!onlyUnsubmitted, unplannedOver: !!unplannedOver },
    rows: shown,
    summary: {
      people: all.length, shown: shown.length,
      unsubmitted: all.filter(r => r.submission === 'UNSUBMITTED').length,
      late: all.filter(r => r.submission === 'LATE').length,
      submitted: all.filter(r => r.submission !== 'UNSUBMITTED').length,
      plannedHours: sum(all, 'plannedHours'), actualHours: sum(all, 'actualHours'),
      unplannedHigh: all.filter(r => r.unplannedRatio > UNPLANNED_HIGH + 1e-9).length
    },
    can: { remind: phase !== 'PAST', team: acc.team, projectOnly: mode === 'PROJECT' && !acc.team && !acc.isAdmin }
  }
}

const inflight = new Set()

/**
 * POST /team/remind { week, userId }: 催交时间规划。logAudit = 路由给的「写一条审计」(要 await, 1 小时判定靠它)
 * 返回 { user, week, remindedAt, nextAt }
 */
export async function remindPlan({ viewer, wk, userId, logAudit, now = new Date() }) {
  if (!isDigits(userId)) throw new Okr27Error('BAD_REQUEST', 'userId 必填')
  const uid = String(userId)
  if (uid === String(viewer.id)) throw new Okr27Error('BAD_REQUEST', '不用催自己')
  const target = await prisma.user.findFirst({ where: { id: BigInt(uid), deletedAt: null }, select: USER_SELECT })
  if (!target) throw new Okr27Error('BAD_REQUEST', '用户不存在')
  const acc = await teamAccess(viewer)
  let visible = acc.isAdmin || scopeCovers(acc.scope, uid)
  if (!visible && acc.ledProjects.length) visible = (await projectPeople(new Set(acc.ledProjects.map(p => String(p.id))), wk)).has(uid)
  if (!visible) throw new Okr27Error('TEAM_FORBIDDEN', FORBIDDEN)
  const name = target.name || target.username
  const key = weekKey(wk.week)
  if (weekPhase(wk, shanghaiDateKey(now)) === 'PAST') throw new Okr27Error('PLAN_WEEK_CLOSED', `${key} 已经过去，不能再提交，不用催`)
  const plan = await loadPlan(prisma, uid, wk.period.id)
  if (plan?.submittedAt) throw new Okr27Error('REMIND_NOT_NEEDED', `${name} 已提交 ${key} 时间规划，不用催`)
  if (inflight.has(uid)) throw new Okr27Error('REMIND_TOO_SOON', '1 小时内已提醒过', { user: brief(target) })
  inflight.add(uid)
  try {
    const last = (await recentReminds([uid], now)).get(uid)
    if (last) {
      throw new Okr27Error('REMIND_TOO_SOON', '1 小时内已提醒过', { user: brief(target), lastAt: last, nextAt: new Date(new Date(last).getTime() + REMIND_COOLDOWN_MS) })
    }
    await logAudit({ week: key, userId: uid })
    const me = await prisma.user.findUnique({ where: { id: BigInt(viewer.id) }, select: { name: true, username: true } })
    await pushNotification({
      userId: uid, actorId: String(viewer.id), type: REMIND_TYPE, channels: ['site'], data: { week: key },
      title: `请提交 ${key} 时间规划`,
      body: `${me?.name || me?.username || '主管'} 提醒你提交 ${key} 的时间规划（周一 24:00 前提交不算迟交）`,
      link: `/admin/okr/week?week=${key}`
    }).catch(e => console.error('[okr27 remind notify]', e.message))
    return { user: brief(target), week: key, remindedAt: now, nextAt: new Date(now.getTime() + REMIND_COOLDOWN_MS) }
  } finally {
    inflight.delete(uid)
  }
}
