// OKR 2.0(okr27)0.8.15 OKR-20 风险提醒。路由 routes/okr27.js(GET /risk、GET /team/risk、POST /admin/risk-tick), cron 每天 09:00(上海)推送。
//
// 四条规则(口径见 docs/需求-OKR-2027-v2.md OKR-20 / 5.6), 「本月」= 今天所在的自然月:
//   ① KR_LAG           月度 KR 落后: 本月第 2 周起(周按周四归属, 本月的第 2 个 WEEK 周期周一 00:00 起),
//                      某条月度 KR 达成率 < 本月时间进度 − 20 个百分点(达成率 / 时间进度与「我的 OKR 树」同源: okr27Calc.computeOwnerYear)
//   ② PLAN_UNSUBMITTED 本周时间规划未提交: 本周一 18:00 起, 本周规划不存在或还没提交
//   ③ UNPLANNED_HIGH   上周计划外工时 > 实际工时的 30%: 上周已结算用结算快照, 否则按 OKR-11 实时匹配(和「我的本周」同一套 matchTimesheets);
//                      上周实际 0 不算; 上周早于新体系起始日不算
//   ④ NO_MONTH_KR      当月没有月度 KR: 每月 1 日起, 本月没有任何(未放弃的)月度 O 下的 KR
// 谁会被扫: 在职的工程师 / 组长 / 经理 + 本周有规划的人, 免提交名单(okr.exemptUserIds)整个跳过(不算、不推、不进团队名单)。
// 页面(GET /risk、/team/risk)每次实时算, 处理掉(提交了规划、补了月度 KR…)立刻消失; 推送只在每天 09:00 那一次扫描里发:
//   命中 → 本人每条规则一条站内通知(同一人同一规则同一天最多 1 次, 靠 okr27_risk_pushes 唯一键, 重启 / 手动重跑都不重发);
//   汇总 → 本人的主管(managersOf: 所在团队负责人 / 团队里的经理, 没有团队时回落 ADMIN)每天一条「团队 OKR 风险 N 项」。
import prisma from '../lib/prisma.js'
import { pushNotification } from '../lib/notify.js'
import { shanghaiDateKey } from './okrRules.js'
import { Okr27Error, keyToDate, dbDateKey, addDays, periodKey } from './okr27Rules.js'
import { okr27StartDate } from './okr27Periods.js'
import { exemptIds } from './okrExempt.js'
import { managersOf } from './okrPlanConfirm.js'
import { computeOwnerYear, workdayConfigOf } from './okr27Calc.js'
import { matchTimesheets, cents, hoursOf, shanghaiAt } from './okr27CalcRules.js'

export const RISK_RULES = ['KR_LAG', 'PLAN_UNSUBMITTED', 'UNPLANNED_HIGH', 'NO_MONTH_KR']
export const RULE_NO = { KR_LAG: 1, PLAN_UNSUBMITTED: 2, UNPLANNED_HIGH: 3, NO_MONTH_KR: 4 }
export const RULE_LEVEL = { KR_LAG: 'red', PLAN_UNSUBMITTED: 'red', UNPLANNED_HIGH: 'yellow', NO_MONTH_KR: 'yellow' }
export const RULE_LABEL = { KR_LAG: '月度 KR 落后', PLAN_UNSUBMITTED: '本周时间规划未提交', UNPLANNED_HIGH: '上周计划外工时过多', NO_MONTH_KR: '当月没有月度 KR' }
export const KR_LAG_GAP = 0.2
export const UNPLANNED_LIMIT = 0.3
export const PLAN_DEADLINE_HOUR = 18
export const SCAN_HOUR = 9
export const RISK_TYPE = 'OKR27_RISK'
export const RISK_SUMMARY_TYPE = 'OKR27_RISK_SUMMARY'
const SCAN_ROLES = ['FDE_ENGINEER', 'TEAM_LEAD', 'MANAGER']
const USER_SELECT = { id: true, name: true, username: true, avatarUrl: true, role: true }
const brief = u => (u ? { id: String(u.id), name: u.name || u.username, username: u.username, avatarUrl: u.avatarUrl ?? null, role: u.role } : null)
const pct = x => `${Math.round(Number(x) * 100)}%`
const sid = v => (v == null ? null : String(v))
const pad2 = n => String(n).padStart(2, '0')

// ---------------------------------------------------------------- 纯规则(test/lib/okr27-risk.test.js)

/** ① 落后: 达成率 < 时间进度 − 20 个百分点(严格小于; 任一为空不算) */
export function krLagHit(progress, timeProgress) {
  if (progress == null || timeProgress == null) return false
  return Number(progress) < Number(timeProgress) - KR_LAG_GAP - 1e-9
}

/** ③ 计划外 > 实际 × 30%(严格大于; 实际 0 不算) */
export function unplannedHit(unplannedCents, totalCents) {
  return totalCents > 0 && unplannedCents > totalCents * UNPLANNED_LIMIT + 1e-9
}

/** ② 本周一 18:00(上海)起 */
export function planDeadlinePassed(weekStartKey, now) {
  return now.getTime() >= shanghaiAt(weekStartKey, PLAN_DEADLINE_HOUR).getTime()
}

/** ① 本月第 2 周起: weekStarts = 本月(按周四归属)各周周一, 升序; 今天 ≥ 第 2 周周一 */
export function fromSecondWeek(weekStarts, today) {
  const s = [...weekStarts].sort()
  return s.length >= 2 && today >= s[1]
}

/** ?asOf=: 'YYYY-MM-DD' → 当天 09:00(上海, 和每日扫描同一时刻); 'YYYY-MM-DDTHH:mm' 没时区按上海; 带时区原样。不合法 null */
export function parseAsOf(raw) {
  if (raw == null || raw === '') return null
  const s = String(raw).trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return shanghaiAt(s, SCAN_HOUR)
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s)
  if (m) return new Date(shanghaiAt(m[1], 0).getTime() + (Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4] || 0)) * 1000)
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d
}

/** 一条命中的文案(和页面 / 通知同一句) */
export function riskMessage(rule, x) {
  if (rule === 'KR_LAG') return `${x.month} 月 KR“${x.krTitle}”落后：${pct(x.progress)} / 时间 ${pct(x.timeProgress)}`
  if (rule === 'PLAN_UNSUBMITTED') return `${x.week} 时间规划还没提交${x.draft ? '（还是草稿）' : ''}`
  if (rule === 'UNPLANNED_HIGH') return `上周（${x.week}）计划外工时 ${x.unplannedHours}h，占实际 ${x.totalHours}h 的 ${pct(x.ratio)}（超过 30%）`
  return `${x.month} 月还没有月度 KR，周规划无法挂月度目标`
}

const LEVEL_ORDER = { red: 0, yellow: 1 }
export const sortItems = items => [...items].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || RULE_NO[a.rule] - RULE_NO[b.rule])

// ---------------------------------------------------------------- 扫描

/** 并发跑, 每批 n 个 */
async function mapLimit(list, n, fn) {
  const out = new Array(list.length)
  let i = 0
  const worker = async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k], k) } }
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, worker))
  return out
}

/** 扫描对象: userIds 给定 → 这些人(在职、未删); 否则 在职工程师 / 组长 / 经理 + 本周有规划的人。都去掉免提交名单 */
async function scanUsers({ userIds, curWeek }) {
  const exempt = await exemptIds()
  let ids
  if (userIds) ids = [...new Set(userIds.map(String))]
  else {
    const [us, plans] = await Promise.all([
      prisma.user.findMany({ where: { role: { in: SCAN_ROLES }, status: 1, deletedAt: null }, select: { id: true } }),
      curWeek ? prisma.okr27TimePlan.findMany({ where: { periodId: curWeek.id }, select: { userId: true } }) : []
    ])
    ids = [...new Set([...us.map(u => String(u.id)), ...plans.map(p => String(p.userId))])]
  }
  const live = ids.filter(id => /^\d+$/.test(id) && !exempt.has(id))
  const users = live.length ? await prisma.user.findMany({ where: { id: { in: live.map(BigInt) }, status: 1, deletedAt: null }, select: USER_SELECT }) : []
  return { users, exempt }
}

/** 时间上下文: 今天 / 本周 / 上周 / 本月 / 本月各周 */
async function scanContext(now) {
  const today = shanghaiDateKey(now)
  const startDate = await okr27StartDate()
  const ctx = { now, today, startDate, before: today < startDate, curWeek: null, prevWeek: null, month: null, monthWeeks: [] }
  if (ctx.before) return ctx
  const y = Number(today.slice(0, 4))
  const mo = Number(today.slice(5, 7))
  const d = keyToDate(today)
  const [curWeek, month, monthWeeks] = await Promise.all([
    prisma.okr27Period.findFirst({ where: { type: 'WEEK', startDate: { lte: d }, endDate: { gte: d } } }),
    prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'MONTH', year: y, seq: mo } } }),
    prisma.okr27Period.findMany({ where: { type: 'WEEK', year: y, monthOfWeek: mo }, orderBy: { seq: 'asc' } })
  ])
  ctx.curWeek = curWeek && dbDateKey(curWeek.startDate) >= startDate ? curWeek : null
  if (ctx.curWeek) {
    const prevStart = addDays(dbDateKey(ctx.curWeek.startDate), -7)
    if (prevStart >= startDate) ctx.prevWeek = await prisma.okr27Period.findFirst({ where: { type: 'WEEK', startDate: keyToDate(prevStart) } })
  }
  ctx.month = month && dbDateKey(month.startDate) >= startDate ? month : null
  ctx.monthWeeks = monthWeeks
  return ctx
}

/** ② 本周未提交 */
async function rulePlan(ctx, users, push) {
  const w = ctx.curWeek
  if (!w || !users.length) return
  const start = dbDateKey(w.startDate)
  if (!planDeadlinePassed(start, ctx.now)) return
  const plans = await prisma.okr27TimePlan.findMany({ where: { periodId: w.id, userId: { in: users.map(u => u.id) } }, select: { userId: true, submittedAt: true, status: true } })
  const byUser = new Map(plans.map(p => [String(p.userId), p]))
  const key = periodKey(w)
  for (const u of users) {
    const p = byUser.get(String(u.id))
    if (p?.submittedAt) continue
    const data = { week: key, draft: !!p }
    push(u, { rule: 'PLAN_UNSUBMITTED', data, link: `/admin/okr/week?week=${key}` })
  }
}

/** ③ 上周计划外 > 30%(结算快照优先, 否则实时匹配; 一次查齐所有人) */
async function ruleUnplanned(ctx, users, push) {
  const w = ctx.prevWeek
  if (!w || !users.length) return
  const S = dbDateKey(w.startDate)
  const E = dbDateKey(w.endDate)
  const key = periodKey(w)
  const uids = users.map(u => u.id)
  const [plans, engs] = await Promise.all([
    prisma.okr27TimePlan.findMany({
      where: { periodId: w.id, userId: { in: uids } },
      select: { userId: true, status: true, settleSnapshot: true, items: { where: { deletedAt: null }, select: { id: true, kind: true, taskId: true, requirementDocId: true, workCategory: true } } }
    }),
    prisma.engineer.findMany({ where: { userId: { in: uids } }, select: { id: true, userId: true } })
  ])
  const planBy = new Map(plans.map(p => [String(p.userId), p]))
  const engOf = new Map(engs.map(e => [String(e.userId), String(e.id)]))
  const live = users.filter((u) => {
    const p = planBy.get(String(u.id))
    return !(p?.status === 'SETTLED' && p.settleSnapshot) && engOf.has(String(u.id))
  })
  const rows = live.length
    ? await prisma.timesheet.findMany({
      where: { engineerId: { in: live.map(u => BigInt(engOf.get(String(u.id)))) }, deletedAt: null, status: { in: ['SUBMITTED', 'APPROVED'] }, workDate: { gte: keyToDate(S), lte: keyToDate(E) } },
      select: { id: true, engineerId: true, taskId: true, workCategory: true, hours: true, status: true }
    })
    : []
  const taskIds = [...new Set(rows.filter(r => r.taskId != null).map(r => String(r.taskId)))]
  const tasks = taskIds.length ? await prisma.task.findMany({ where: { id: { in: taskIds.map(BigInt) } }, select: { id: true, requirementDocId: true } }) : []
  const taskDoc = new Map(tasks.filter(t => t.requirementDocId != null).map(t => [String(t.id), String(t.requirementDocId)]))
  const rowsByEng = new Map()
  for (const r of rows) {
    const k = String(r.engineerId)
    if (!rowsByEng.has(k)) rowsByEng.set(k, [])
    rowsByEng.get(k).push({ id: String(r.id), taskId: sid(r.taskId), workCategory: r.workCategory, hours: Number(r.hours), status: r.status })
  }
  for (const u of users) {
    const p = planBy.get(String(u.id))
    let un
    let total
    if (p?.status === 'SETTLED' && p.settleSnapshot) {
      un = cents(p.settleSnapshot.unplanned?.hours ?? 0)
      total = cents(p.settleSnapshot.total ?? p.settleSnapshot.totalHours ?? 0)
    } else {
      const eng = engOf.get(String(u.id))
      if (!eng) continue
      const items = (p?.items || []).map(i => ({ id: String(i.id), kind: i.kind, taskId: sid(i.taskId), requirementDocId: sid(i.requirementDocId), workCategory: i.workCategory }))
      const m = matchTimesheets(items, rowsByEng.get(eng) || [], { taskDoc })
      un = m.unplannedCents
      total = m.totalCents
    }
    if (!unplannedHit(un, total)) continue
    push(u, { rule: 'UNPLANNED_HIGH', data: { week: key, unplannedHours: hoursOf(un), totalHours: hoursOf(total), ratio: Math.round((un / total) * 10000) / 10000 }, link: `/admin/okr/week?week=${key}` })
  }
}

/** ④ 当月没有月度 KR / ① 月度 KR 落后(只算有月度 KR 的人, 一人一次 computeOwnerYear) */
async function ruleMonth(ctx, users, push) {
  const mp = ctx.month
  if (!mp || !users.length) return { computed: 0 }
  const mo = mp.seq
  const objs = await prisma.okrObjective.findMany({
    where: { periodId: mp.id, level: 'PERSONAL', status: { not: 'DROPPED' }, ownerId: { in: users.map(u => u.id) } },
    select: { id: true, ownerId: true, keyResults: { select: { id: true, title: true } } }
  })
  const krsOf = new Map()
  for (const o of objs) {
    const k = String(o.ownerId)
    if (!krsOf.has(k)) krsOf.set(k, [])
    krsOf.get(k).push(...o.keyResults)
  }
  const withKr = []
  for (const u of users) {
    if ((krsOf.get(String(u.id)) || []).length) withKr.push(u)
    else push(u, { rule: 'NO_MONTH_KR', data: { month: mo, period: periodKey(mp) }, link: `/admin/okr/goals?level=MONTH&period=${periodKey(mp)}` })
  }
  const weekStarts = ctx.monthWeeks.map(w => dbDateKey(w.startDate))
  if (!fromSecondWeek(weekStarts, ctx.today) || !withKr.length) return { computed: 0 }
  const config = await workdayConfigOf()
  await mapLimit(withKr, 8, async (u) => {
    let c
    try {
      c = await computeOwnerYear(String(u.id), mp.year, { now: ctx.now, config })
    } catch (e) {
      console.error('[okr27Risk] compute', String(u.id), e.message)
      return
    }
    for (const k of krsOf.get(String(u.id))) {
      const r = c.krs.get(String(k.id))
      if (!r || r.error || !krLagHit(r.progress, r.timeProgress)) continue
      push(u, { rule: 'KR_LAG', data: { month: mo, period: periodKey(mp), krId: String(k.id), krTitle: k.title, progress: r.progress, timeProgress: r.timeProgress }, link: `/admin/okr/tree?year=${mp.year}` })
    }
  })
  return { computed: withKr.length }
}

/**
 * 扫一遍。返回 { ctx, users, byUser: Map<userId, { user, items }>, exempt:Set, ms }
 * items: [{ rule, no, level, label, message, data, link }]
 */
export async function scanRisks({ now = new Date(), userIds = null } = {}) {
  const t0 = Date.now()
  const ctx = await scanContext(now)
  const { users, exempt } = await scanUsers({ userIds, curWeek: ctx.curWeek })
  const byUser = new Map(users.map(u => [String(u.id), { user: brief(u), items: [] }]))
  if (ctx.before) return { ctx, users, byUser, exempt, ms: Date.now() - t0 }
  const push = (u, { rule, data, link }) => {
    byUser.get(String(u.id)).items.push({ rule, no: RULE_NO[rule], level: RULE_LEVEL[rule], label: RULE_LABEL[rule], message: riskMessage(rule, data), data, link })
  }
  await rulePlan(ctx, users, push)
  await ruleUnplanned(ctx, users, push)
  await ruleMonth(ctx, users, push)
  for (const v of byUser.values()) v.items = sortItems(v.items)
  return { ctx, users, byUser, exempt, ms: Date.now() - t0 }
}

const ctxView = ctx => ({
  asOf: ctx.now, today: ctx.today,
  week: ctx.curWeek ? periodKey(ctx.curWeek) : null,
  prevWeek: ctx.prevWeek ? periodKey(ctx.prevWeek) : null,
  month: ctx.month ? periodKey(ctx.month) : null
})

/** GET /risk: 我的风险(实时) */
export async function myRisks({ userId, now = new Date() }) {
  if ((await exemptIds()).has(String(userId))) return { ...ctxView(await scanContext(now)), exempt: true, items: [], counts: { red: 0, yellow: 0 } }
  const r = await scanRisks({ now, userIds: [String(userId)] })
  const items = r.byUser.get(String(userId))?.items || []
  return { ...ctxView(r.ctx), exempt: false, items, counts: { red: items.filter(i => i.level === 'red').length, yellow: items.filter(i => i.level === 'yellow').length } }
}

/**
 * 按规则分组: [{ rule, no, level, label, count, people:[{ user, items }] }](四条规则都给, 没人命中 count = 0);
 * total = 人 × 规则的命中数(「风险 6」徽标), people = 有风险的人数
 */
export function groupByRule(byUser) {
  const groups = RISK_RULES.map(rule => ({ rule, no: RULE_NO[rule], level: RULE_LEVEL[rule], label: RULE_LABEL[rule], count: 0, people: [] }))
  const at = Object.fromEntries(groups.map(g => [g.rule, g]))
  const hit = new Set()
  for (const { user, items } of byUser.values()) {
    for (const rule of RISK_RULES) {
      const mine = items.filter(i => i.rule === rule)
      if (!mine.length) continue
      at[rule].people.push({ user, items: mine })
      hit.add(user.id)
    }
  }
  for (const g of groups) {
    g.people.sort((a, b) => String(a.user.name).localeCompare(String(b.user.name), 'zh'))
    g.count = g.people.length
  }
  return { groups, total: groups.reduce((s, g) => s + g.count, 0), people: hit.size }
}

/** GET /team/risk: 主管看本团队(ADMIN 全部), 名单口径同 GET /team/week 的 TEAM 模式; 只有项目负责人身份的 403 */
export async function teamRisks({ viewer, teamId = null, now = new Date(), teamAccess, teamMemberIds }) {
  const acc = await teamAccess(viewer)
  if (!acc.team) throw new Okr27Error('TEAM_FORBIDDEN', '只有主管 / 管理员能看团队风险')
  let ids = null
  if (!acc.isAdmin) ids = new Set(acc.scope)
  if (teamId != null && teamId !== '') {
    if (!/^\d+$/.test(String(teamId))) throw new Okr27Error('BAD_REQUEST', 'team 不合法')
    const members = await teamMemberIds(teamId)
    if (!members) throw new Okr27Error('BAD_REQUEST', '团队不存在')
    if (!acc.isAdmin) {
      const mine = await prisma.team.count({ where: { id: BigInt(teamId), deletedAt: null, OR: [{ members: { some: { userId: BigInt(viewer.id) } } }, { leaderId: BigInt(viewer.id) }] } })
      if (!mine) throw new Okr27Error('TEAM_FORBIDDEN', '你没有查看该团队的权限')
    }
    ids = ids ? new Set([...ids].filter(id => members.has(id))) : members
  }
  const r = await scanRisks({ now, userIds: ids ? [...ids] : null })
  return { ...ctxView(r.ctx), scanned: r.users.length, ...groupByRule(r.byUser), ms: r.ms }
}

// ---------------------------------------------------------------- 每天 09:00 推送

/** 记一条推送; 同一人同一规则同一天已经有 → false(唯一键) */
async function claimPush(userId, rule, day, detail) {
  // INSERT IGNORE: 并发 / 重跑时撞唯一键不报错, 插进去了才算抢到
  const r = await prisma.okr27RiskPush.createMany({ data: [{ userId: BigInt(userId), rule, day: keyToDate(day), detail }], skipDuplicates: true })
  return r.count === 1
}

const TITLE = {
  KR_LAG: n => `OKR 风险：${n} 条月度 KR 落后`,
  PLAN_UNSUBMITTED: () => 'OKR 风险：本周时间规划还没提交',
  UNPLANNED_HIGH: () => 'OKR 风险：上周计划外工时超过 30%',
  NO_MONTH_KR: () => 'OKR 风险：当月还没有月度 KR'
}

/**
 * 扫一遍并推送(cron 每天 09:00; ADMIN 可手动 POST /admin/risk-tick)。
 * opts.userIds: 只扫这些人(测试用, 不碰别人)。返回 { scanned, hits, people, pushed, skipped, summaries, ms }
 */
export async function okr27RiskTick(now = new Date(), { userIds = null } = {}) {
  const t0 = Date.now()
  const r = await scanRisks({ now, userIds })
  const out = { asOf: now, day: r.ctx.today, scanned: r.users.length, hits: 0, people: 0, pushed: 0, skipped: 0, summaries: 0, scanMs: r.ms, ms: 0 }
  if (r.ctx.before) return { ...out, skippedReason: 'before-start' }
  const day = r.ctx.today
  const hitUsers = [...r.byUser.values()].filter(v => v.items.length)
  out.people = hitUsers.length
  const managerBox = new Map() // managerId → Map<rule, names[]>
  for (const { user, items } of hitUsers) {
    for (const rule of RISK_RULES) {
      const mine = items.filter(i => i.rule === rule)
      if (!mine.length) continue
      out.hits++
      const claimed = await claimPush(user.id, rule, day, { count: mine.length, messages: mine.map(i => i.message).slice(0, 10) })
      if (!claimed) { out.skipped++; continue }
      await pushNotification({
        userId: user.id, actorId: null, type: RISK_TYPE, channels: ['site'],
        data: { rule, day },
        title: TITLE[rule](mine.length),
        body: mine.map(i => i.message).join('；'),
        link: mine[0].link
      }).catch(e => console.error('[okr27 risk notify]', e.message))
      out.pushed++
    }
    for (const mid of await managersOf(user.id)) {
      if (!managerBox.has(mid)) managerBox.set(mid, new Map())
      const box = managerBox.get(mid)
      for (const rule of new Set(items.map(i => i.rule))) {
        if (!box.has(rule)) box.set(rule, [])
        box.get(rule).push(user.name)
      }
    }
  }
  for (const [mid, box] of managerBox) {
    const total = [...box.values()].reduce((s, l) => s + l.length, 0)
    const people = new Set([...box.values()].flat()).size
    const lines = RISK_RULES.filter(rule => box.has(rule)).map(rule => `${'①②③④'[RULE_NO[rule] - 1]} ${RULE_LABEL[rule]}：${box.get(rule).join('、')}`)
    if (!(await claimPush(mid, 'SUMMARY', day, { total, people, lines }))) continue
    await pushNotification({
      userId: mid, actorId: null, type: RISK_SUMMARY_TYPE, channels: ['site'],
      data: { day, total },
      title: `团队 OKR 风险 ${total} 项（${people} 人）`,
      body: lines.join('\n'),
      link: '/admin/okr/team-week?risk=1'
    }).catch(e => console.error('[okr27 risk summary notify]', e.message))
    out.summaries++
  }
  out.ms = Date.now() - t0
  return out
}

/** 每天 09:00(上海)之后当天第一次才跑; 返回要不要跑 + 当天 key(cron 用) */
export function riskTickDue(now, lastDay) {
  const sh = new Date(now.getTime() + 8 * 3600e3)
  const day = `${sh.getUTCFullYear()}-${pad2(sh.getUTCMonth() + 1)}-${pad2(sh.getUTCDate())}`
  return { due: sh.getUTCHours() >= SCAN_HOUR && lastDay !== day, day }
}

