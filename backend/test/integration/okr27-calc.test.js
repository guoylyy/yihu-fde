// 集成测试 - 0.8.11 OKR 2.0(okr27) P0-b1: 工时自动匹配(OKR-11)+ 自动达成计算与月结(OKR-12)+ 我的 OKR 树(OKR-14)
//
// 测试年份: 2971–2979 里随机一年(远期: 周是「未来周」能提交; 结算用注入时间 + years 过滤, 只碰这一年)。周期由 generatePeriods 现建,
// 年 / 季 / 月 O、KR 由 prisma 直接建, 收尾 dropYear 一并删(规划、条目、KR 关联、快照、建议、O / KR、周期)。
// 人物: 工程师 E(项目成员, 团队甲) / 工程师 E2(同项目, 看不了 E) / 主管 M(团队甲负责人 + 项目经理, 能看 E, 能验收)。
// 造数口径 = 验收清单 ②~⑥:
//   W06 规划 2 条: 功能 A 计划 8h、文档 D 计划 4h(都挂月度 KR m1 = AUTO_HOURS 目标 20h);
//   工时: A 9h(APPROVED)、D 下的功能 B 3h(SUBMITTED)、计划外功能 C 2h; 另有 A 上的 DRAFT 5h / REJECTED 4h(不计)。A 也在文档 D 下(验证一条工时只匹配一次)
//   → 计划内 9 + 3 = 12h、计划外 2h、合计 14h(验收清单原文写「计划内 11h + 计划外 2h = 13h」, 9 + 3 算错了, 按实际加和断言)
//   月度 m2 = AUTO_FEATURES 目标 4: 6 个功能直接挂 m2, 本月验收通过 3 个(2 个 VERIFIED + 1 个文档签回), 另 3 个不算(未验收 / 别人的 / 上月验收)
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { createTestUser, api, uniqName, TIMELINE, deleteKrsOfObjectives, seedEvidence } from './helpers.js'
import { generatePeriods } from '../../src/services/okr27Periods.js'
import { addDays, dbDateKey, keyToDate } from '../../src/services/okr27Rules.js'
import { okr27PlanSettleTick } from '../../src/services/okr27Plan.js'
import { computeOwnerYear, okr27KrSettleTick, okr27CalcTick } from '../../src/services/okr27Calc.js'
import { shanghaiAt } from '../../src/services/okr27CalcRules.js'

const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1))
const Y = rnd(2971, 2979)
const WEEK = `${Y}-W06`
const NEXT = `${Y}-W07`
const TAG = `unit-test-B0811-${process.pid}`
const near = (a, b, eps = 0.01) => Math.abs(Number(a) - Number(b)) <= eps

async function dropYear(year, userIds) {
  const pids = (await prisma.okr27Period.findMany({ where: { year }, select: { id: true } })).map(p => p.id)
  const plans = pids.length ? (await prisma.okr27TimePlan.findMany({ where: { periodId: { in: pids } }, select: { id: true } })).map(p => p.id) : []
  if (plans.length) {
    await prisma.okr27KrLink.deleteMany({ where: { planId: { in: plans } } })
    await prisma.okr27TimePlanItem.deleteMany({ where: { planId: { in: plans } } })
    await prisma.okr27TimePlan.deleteMany({ where: { id: { in: plans } } })
  }
  if (userIds.length) await prisma.okr27KrLink.deleteMany({ where: { ownerId: { in: userIds.map(BigInt) } } })
  if (!pids.length) return
  await prisma.okr27KrSnapshot.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27PlanSuggestion.deleteMany({ where: { periodId: { in: pids } } })
  const oids = (await prisma.okrObjective.findMany({ where: { periodId: { in: pids } }, select: { id: true } })).map(o => o.id)
  await deleteKrsOfObjectives(oids)
  await prisma.okrObjective.deleteMany({ where: { id: { in: oids } } })
  await prisma.okrPlanAudit.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27GoalState.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27Period.deleteMany({ where: { id: { in: pids } } })
}

describe('0.8.11 OKR 2.0 工时匹配 + 自动计算 + 我的 OKR 树', () => {
  let E, E2, M
  let e, e2, m
  let engE, engE2, team, P
  let weekP, start, monthStart
  const T = {}
  const D = {}
  const K = {}
  const TS = {}
  const url = (p, qs = {}) => `/api/okr/v27${p}?${new URLSearchParams({ week: WEEK, ...qs })}`

  before(async () => {
    E = await createTestUser('FDE_ENGINEER', { name: `${TAG}-工程师E` })
    E2 = await createTestUser('FDE_ENGINEER', { name: `${TAG}-工程师E2` })
    M = await createTestUser('MANAGER', { name: `${TAG}-主管M` })
    e = api(E.token); e2 = api(E2.token); m = api(M.token)
    engE = await prisma.engineer.findUnique({ where: { userId: BigInt(E.id) } })
    engE2 = await prisma.engineer.findUnique({ where: { userId: BigInt(E2.id) } })
    team = await prisma.team.create({ data: { name: uniqName('b0811甲').slice(0, 50), status: 1, leaderId: BigInt(M.id) } })
    for (const u of [M, E]) await prisma.teamMembership.create({ data: { teamId: team.id, userId: BigInt(u.id) } })

    await dropYear(Y, [E.id, E2.id])
    await generatePeriods(Y)
    const per = (type, seq) => prisma.okr27Period.findUnique({ where: { type_year_seq: { type, year: Y, seq } } })
    weekP = await per('WEEK', 6)
    start = dbDateKey(weekP.startDate)
    assert.equal(weekP.monthOfWeek, 2) // W06 的周四总在 2 月
    monthStart = `${Y}-02-01`
    const [yP, q1, q2, q3, q4, jan, feb, mar] = await Promise.all([per('YEAR', 1), per('QUARTER', 1), per('QUARTER', 2), per('QUARTER', 3), per('QUARTER', 4), per('MONTH', 1), per('MONTH', 2), per('MONTH', 3)])
    const obj = async (periodId, title, krs, parentObjectiveId = null) => {
      const o = await prisma.okrObjective.create({ data: { periodId, ownerId: BigInt(E.id), title: `${TAG} ${title}`, weight: 100, parentObjectiveId } })
      const out = []
      for (const [i, k] of krs.entries()) {
        out.push(await prisma.okrKeyResult.create({
          data: {
            objectiveId: o.id, seq: i + 1, title: k.title, metricType: k.metricType, targetValue: k.target, currentValue: k.current ?? 0,
            weight: k.weight ?? 100 / krs.length, parentKrId: k.parent?.id ?? null, rollupWeight: k.rw ?? null
          }
        }))
      }
      return { o, krs: out }
    }
    const yo = await obj(yP.id, '年度交付', [
      { title: '全年投入 240h', metricType: 'AUTO_HOURS', target: 240, weight: 60 },
      { title: '全年验收 16 个功能', metricType: 'AUTO_FEATURES', target: 16, weight: 40 }
    ])
    ;[K.Y1, K.Y2] = yo.krs
    K.yearObj = yo.o
    const qo = await obj(q1.id, 'Q1 交付', [
      { title: 'Q1 投入 60h', metricType: 'AUTO_HOURS', target: 60, parent: K.Y1, rw: 40, weight: 50 },
      { title: 'Q1 验收 4 个', metricType: 'AUTO_FEATURES', target: 4, parent: K.Y2, weight: 50 }
    ], yo.o.id)
    ;[K.q1h, K.q1f] = qo.krs
    ;[K.q2h] = (await obj(q2.id, 'Q2', [{ title: 'Q2 手填', metricType: 'NUMBER', target: 10, current: 5, parent: K.Y1, rw: 20 }], yo.o.id)).krs
    ;[K.q3h] = (await obj(q3.id, 'Q3', [{ title: 'Q3 手填', metricType: 'NUMBER', target: 10, current: 2, parent: K.Y1, rw: 20 }], yo.o.id)).krs
    ;[K.q4h] = (await obj(q4.id, 'Q4', [{ title: 'Q4 手填', metricType: 'NUMBER', target: 10, current: 0, parent: K.Y1, rw: 20 }], yo.o.id)).krs
    ;[K.mJan] = (await obj(jan.id, '1 月', [{ title: '1 月手填', metricType: 'NUMBER', target: 10, current: 6, parent: K.q1h, rw: 50 }], qo.o.id)).krs
    ;[K.m1, K.m2] = (await obj(feb.id, '2 月', [
      { title: '本月投入 20h', metricType: 'AUTO_HOURS', target: 20, parent: K.q1h, rw: 30 },
      { title: '本月验收 4 个功能', metricType: 'AUTO_FEATURES', target: 4, parent: K.q1f }
    ], qo.o.id)).krs
    ;[K.mMar] = (await obj(mar.id, '3 月', [{ title: '3 月阶段', metricType: 'MILESTONE', target: 4, current: 1, parent: K.q1h, rw: 20 }], qo.o.id)).krs

    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    P = await prisma.project.create({ data: { code: `B0811-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('unit-test-B0811 项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(M.id), createdBy: BigInt(M.id) } })
    for (const [u, eng] of [[E, engE], [E2, engE2]]) await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(u.id), engineerId: eng.id, roleInProject: 'DEV' } })
    const doc = (title, extra) => prisma.requirementDoc.create({ data: { projectId: P.id, docNo: `RD-${String(rnd(1000, 9999))}${title.length}`, title: `${TAG} ${title}`, docType: 'MD', contentMd: '# x', createdBy: BigInt(M.id), proposedAt: keyToDate(TIMELINE.proposedAt), startedAt: keyToDate(TIMELINE.startedAt), launchAt: keyToDate(TIMELINE.launchAt), status: 'APPROVED', execStatus: 'IN_PROGRESS', ...extra } })
    D.d = await doc('文档D')
    D.accepted = await doc('本月签回的文档', { acceptedAt: new Date(`${Y}-02-10T04:00:00Z`) })
    const task = (title, extra = {}) => prisma.task.create({ data: { projectId: P.id, title: `${TAG} ${title}`, assigneeId: engE.id, ...extra } })
    T.a = await task('功能A', { requirementDocId: D.d.id })
    T.b = await task('功能B', { requirementDocId: D.d.id })
    T.c = await task('功能C')
    const inFeb = new Date(`${Y}-02-03T04:00:00Z`)
    T.f1 = await task('验收1', { status: 'VERIFIED', verifiedAt: inFeb })
    T.f2 = await task('验收2', { status: 'VERIFIED', verifiedAt: inFeb })
    T.f3 = await task('文档签回', { status: 'DONE', requirementDocId: D.accepted.id })
    T.f4 = await task('还没验收', { status: 'DONE' })
    T.f5 = await task('别人的', { status: 'VERIFIED', verifiedAt: inFeb, assigneeId: engE2.id })
    T.f6 = await task('上月验收', { status: 'VERIFIED', verifiedAt: new Date(`${Y}-01-20T04:00:00Z`) })
    T.flow = await task('走接口验收', { status: 'DONE' })
    for (const f of [T.f1, T.f2, T.f3, T.f4, T.f5, T.f6]) {
      await prisma.okr27KrLink.create({ data: { ownerId: BigInt(E.id), krId: K.m2.id, targetType: 'TASK', targetId: f.id, source: 'MANUAL', validFrom: keyToDate(monthStart), createdBy: BigInt(E.id) } })
    }
    const ts = (dayOffset, hours, status, extra = {}) => prisma.timesheet.create({ data: { projectId: P.id, engineerId: engE.id, workDate: keyToDate(addDays(start, dayOffset)), hours, status, workContent: `${TAG} 工时`, ...extra } })
    TS.a = await ts(0, 9, 'APPROVED', { taskId: T.a.id })
    TS.b = await ts(1, 3, 'SUBMITTED', { taskId: T.b.id })
    TS.c = await ts(2, 2, 'APPROVED', { taskId: T.c.id })
    TS.draft = await ts(2, 5, 'DRAFT', { taskId: T.a.id })
    TS.rejected = await ts(3, 4, 'REJECTED', { taskId: T.a.id })
  })

  after(async () => {
    const users = [E, E2, M].filter(Boolean)
    await dropYear(Y, users.map(u => u.id)).catch(err => console.error(err))
    if (engE) await prisma.timesheet.deleteMany({ where: { engineerId: engE.id } }).catch(() => {})
    if (P) {
      const tids = (await prisma.task.findMany({ where: { projectId: P.id }, select: { id: true } })).map(t => t.id)
      await prisma.deliveryLog.deleteMany({ where: { functionId: { in: tids } } }).catch(() => {})
      await prisma.activity.deleteMany({ where: { entity: 'task', entityId: { in: tids } } }).catch(() => {})
      await prisma.task.deleteMany({ where: { projectId: P.id } }).catch(() => {})
      await prisma.requirementDoc.deleteMany({ where: { projectId: P.id } }).catch(() => {})
      await prisma.projectMember.deleteMany({ where: { projectId: P.id } }).catch(() => {})
      await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    }
    await prisma.activity.deleteMany({ where: { actorId: { in: users.map(u => BigInt(u.id)) } } }).catch(() => {})
    await prisma.auditLog.deleteMany({ where: { userId: { in: users.map(u => BigInt(u.id)) } } }).catch(() => {})
    if (team) {
      await prisma.teamMembership.deleteMany({ where: { teamId: team.id } }).catch(() => {})
      await prisma.team.delete({ where: { id: team.id } }).catch(() => {})
    }
    for (const u of users) await u.cleanup()
  })

  test('② ⑥ 计划内 12h + 计划外 2h = 合计 14h(误差 0); A 偏差 +1h、执行率 112%; 驳回 / 草稿不计; A 也在文档 D 下但只匹配一次', async () => {
    const sub = await e.post('/api/okr/v27/time-plan/submit', {
      week: WEEK,
      items: [
        { kind: 'TASK', taskId: String(T.a.id), plannedHours: 8, krId: String(K.m1.id) },
        { kind: 'REQ_DOC', requirementDocId: String(D.d.id), plannedHours: 4, krId: String(K.m1.id) }
      ]
    })
    assert.equal(sub.status, 200, sub.message)
    assert.equal(sub.data.status, 'SUBMITTED')
    const r = await e.get(url('/time-plan/actuals'))
    assert.equal(r.status, 200, r.message)
    const a = r.data
    assert.equal(a.source, 'LIVE')
    assert.equal(a.total, 14)
    assert.equal(a.plannedActualHours, 12)
    assert.equal(a.unplanned.hours, 2)
    assert.equal(a.plannedActualHours + a.unplanned.hours, a.total)
    assert.equal(a.check.ok, true)
    assert.equal(a.pendingHours, 3)
    const [ia, id] = a.items
    assert.deepEqual([ia.plannedHours, ia.actualHours, ia.diff, ia.rate], [8, 9, 1, 1.125]) // 执行率 9 ÷ 8 = 112.5%
    assert.equal(ia.status, 'DOING') // 有工时 → 进行中
    assert.deepEqual(ia.timesheetIds, [String(TS.a.id)])
    assert.deepEqual([id.plannedHours, id.actualHours, id.diff, id.via], [4, 3, -1, 'REQ_DOC'])
    assert.deepEqual(id.timesheetIds, [String(TS.b.id)])
    assert.deepEqual(a.unplanned.rows.map(x => [x.id, x.hours, x.task?.id]), [[String(TS.c.id), 2, String(T.c.id)]])
    assert.equal(a.unplanned.rows[0].project.id, String(P.id))
    // 驳回 / 草稿不计: 14 里没有 A 的 5h / 4h
    const all = [...a.items.flatMap(x => x.timesheetIds), ...a.unplanned.rows.map(x => x.id)]
    assert.ok(!all.includes(String(TS.draft.id)) && !all.includes(String(TS.rejected.id)))
    assert.equal(new Set(all).size, all.length) // 每条只出现一次
  })

  test('计划外「加入下周规划」: 存成 W07 的建议(幂等); 下周规划页能看到; 本周计划外那一行标 suggested; 别人的工时 400', async () => {
    const r = await e.post('/api/okr/v27/time-plan/suggestions', { week: WEEK, timesheetId: String(TS.c.id) })
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.week, NEXT)
    assert.equal(r.data.targetKey, `T${T.c.id}`)
    assert.equal(r.data.hours, 2)
    const again = await e.post('/api/okr/v27/time-plan/suggestions', { week: WEEK, timesheetId: String(TS.c.id) })
    assert.equal(again.data.id, r.data.id)
    const nx = await e.get(`/api/okr/v27/time-plan?week=${NEXT}`)
    assert.equal(nx.status, 200, nx.message)
    assert.deepEqual(nx.data.suggestions.map(s => [s.taskId, s.hours, s.sourceWeek, s.inPlan]), [[String(T.c.id), 2, WEEK, false]])
    const a = await e.get(url('/time-plan/actuals'))
    assert.equal(a.data.unplanned.rows[0].suggested, true)
    const notMine = await e.post('/api/okr/v27/time-plan/suggestions', { week: WEEK, timesheetId: String(TS.a.id) })
    assert.equal(notMine.status, 400)
    const peer = await e2.post('/api/okr/v27/time-plan/suggestions', { week: WEEK, timesheetId: String(TS.c.id) })
    assert.equal(peer.status, 400)
  })

  test('③ 实时: AUTO_HOURS 目标 20h、实际 12h → 60%(含待审 3h); AUTO_FEATURES 目标 4、验收 3 → 75%; 目标页同一个数', async () => {
    const c = await computeOwnerYear(E.id, Y)
    const m1 = c.krs.get(String(K.m1.id))
    assert.deepEqual([m1.value, m1.progress, m1.pendingHours, m1.source, m1.settled], [12, 0.6, 3, 'AUTO', false])
    const m2 = c.krs.get(String(K.m2.id))
    assert.deepEqual([m2.value, m2.progress], [3, 0.75])
    const goals = await e.get(`/api/okr/v27/goals?level=MONTH&period=${Y}-02`)
    assert.equal(goals.status, 200, goals.message)
    const krs = goals.data.objectives[0].keyResults
    assert.deepEqual(krs.map(k => [k.progress, k.currentValue, k.calc.pendingHours]), [[0.6, 12, 3], [0.75, 3, 0]])
    // cron 写回 auto_value / auto_progress
    const tick = await okr27CalcTick(new Date(), { userIds: [E.id], year: Y })
    assert.ok(tick.updated >= 4)
    const row = await prisma.okrKeyResult.findUnique({ where: { id: K.m1.id } })
    assert.deepEqual([row.autoValue, row.autoProgress], [12, 0.6])
  })

  test('验收时间: 走接口转 VERIFIED 写 verified_at, 退回 DONE 清空', async () => {
    await seedEvidence(T.flow.id, M.id)   // 0.8.21 进入 VERIFIED 要先有验收材料
    const ok = await m.post(`/api/fde/tasks/${T.flow.id}/status`, { status: 'VERIFIED' })
    assert.equal(ok.status, 200, ok.message)
    const t1 = await prisma.task.findUnique({ where: { id: T.flow.id } })
    assert.ok(t1.verifiedAt && Math.abs(t1.verifiedAt.getTime() - Date.now()) < 120e3)
    const back = await m.post(`/api/fde/tasks/${T.flow.id}/status`, { status: 'DONE' })
    assert.equal(back.status, 200, back.message)
    const t2 = await prisma.task.findUnique({ where: { id: T.flow.id } })
    assert.equal(t2.verifiedAt, null)
  })

  test('周结算: 下周一 02:00 存快照 → SETTLED; 之后补录工时快照不变(live=1 才看得到)', async () => {
    const sunday = dbDateKey(weekP.endDate)
    const early = await okr27PlanSettleTick(shanghaiAt(addDays(sunday, 1), 1), { years: [Y], userIds: [E.id] })
    assert.equal(early.settled, 0) // 周一 01:00 还不到
    const r = await okr27PlanSettleTick(shanghaiAt(addDays(sunday, 1), 3), { years: [Y], userIds: [E.id] })
    assert.equal(r.settled, 1)
    const plan = await prisma.okr27TimePlan.findFirst({ where: { userId: BigInt(E.id), periodId: weekP.id } })
    assert.equal(plan.status, 'SETTLED')
    assert.equal(plan.settleSnapshot.total, 14)
    assert.equal(plan.settleSnapshot.items[0].diff, 1)
    assert.ok('features' in plan.settleSnapshot)
    TS.late = await prisma.timesheet.create({ data: { projectId: P.id, engineerId: engE.id, workDate: keyToDate(addDays(start, 1)), hours: 2, status: 'SUBMITTED', taskId: T.a.id, workContent: `${TAG} 补录` } })
    const snap = await e.get(url('/time-plan/actuals'))
    assert.equal(snap.data.source, 'SNAPSHOT')
    assert.equal(snap.data.total, 14)
    assert.equal(snap.data.items[0].actualHours, 9)
    const live = await e.get(url('/time-plan/actuals', { live: '1' }))
    assert.equal(live.data.source, 'LIVE')
    assert.equal(live.data.total, 16)
    assert.equal(live.data.check.ok, true)
    const again = await okr27PlanSettleTick(shanghaiAt(addDays(sunday, 2), 3), { years: [Y], userIds: [E.id] })
    assert.equal(again.settled, 0) // 幂等
    const view = await e.get(url('/time-plan'))
    assert.equal(view.data.status, 'SETTLED')
  })

  test('③ 月结: 次月 5 日 02:00 快照只计 APPROVED; 结算后补录工时 → 已结算数不变, 页面显示已结算', async () => {
    await prisma.timesheet.update({ where: { id: TS.b.id }, data: { status: 'APPROVED' } })
    const pre = await okr27KrSettleTick(shanghaiAt(`${Y}-03-05`, 1), { years: [Y] })
    assert.deepEqual(pre.settled.map(s => s.period), [`${Y}-01`]) // 2 月还不到(3-05 01:00)
    const r = await okr27KrSettleTick(shanghaiAt(`${Y}-03-05`, 3), { years: [Y] })
    assert.deepEqual(r.settled.map(s => s.period), [`${Y}-02`])
    const snap = await prisma.okr27KrSnapshot.findFirst({ where: { krId: K.m1.id, kind: 'SETTLED' } })
    assert.deepEqual([snap.value, snap.progress], [12, 0.6]) // A 9 + B 3(已批); 补录的 2h 还是 SUBMITTED, 不计
    assert.deepEqual([...snap.detail.timesheetIds].sort(), [String(TS.a.id), String(TS.b.id)].sort())
    const snap2 = await prisma.okr27KrSnapshot.findFirst({ where: { krId: K.m2.id, kind: 'SETTLED' } })
    assert.deepEqual([snap2.value, snap2.progress], [3, 0.75])
    assert.deepEqual([...snap2.detail.taskIds].sort(), [String(T.f1.id), String(T.f2.id), String(T.f3.id)].sort())
    await prisma.timesheet.create({ data: { projectId: P.id, engineerId: engE.id, workDate: keyToDate(addDays(start, 3)), hours: 1, status: 'APPROVED', taskId: T.a.id, workContent: `${TAG} 结算后补录` } })
    await prisma.timesheet.update({ where: { id: TS.late.id }, data: { status: 'APPROVED' } })
    const c = await computeOwnerYear(E.id, Y)
    const m1 = c.krs.get(String(K.m1.id))
    assert.deepEqual([m1.value, m1.progress, m1.settled, m1.source], [12, 0.6, true, 'SNAPSHOT'])
    const feb = await prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'MONTH', year: Y, seq: 2 } } })
    assert.ok(feb.settledAt)
    const goals = await e.get(`/api/okr/v27/goals?level=MONTH&period=${Y}-02`)
    assert.equal(goals.data.objectives[0].keyResults[0].calc.settled, true)
    assert.equal(goals.data.objectives[0].keyResults[0].progress, 0.6)
  })

  test('④ 季度 = 3 个月加权、年度 = 4 季加权(两组权重, ±0.01)', async () => {
    let c = await computeOwnerYear(E.id, Y)
    const p = id => c.krs.get(String(id)).progress
    // 用例 1: 月 50 / 30 / 20 → Q1h = 0.6×0.5 + 0.6×0.3 + 0.25×0.2 = 0.53; 年 40 / 20 / 20 / 20 → Y1 = 0.53×0.4 + 0.5×0.2 + 0.2×0.2 + 0 = 0.352
    assert.ok(near(p(K.q1h.id), 0.53), `q1h=${p(K.q1h.id)}`)
    assert.ok(near(p(K.q1f.id), 0.75))
    assert.ok(near(p(K.Y1.id), 0.352), `Y1=${p(K.Y1.id)}`)
    assert.ok(near(p(K.Y2.id), 0.75))
    assert.ok(near(c.objectives.get(String(K.yearObj.id)).progress, 0.352 * 0.6 + 0.75 * 0.4))
    const yp = await prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'YEAR', year: Y, seq: 1 } } })
    assert.ok(near(c.periods.get(String(yp.id)).progress, 0.5112))
    assert.equal(c.krs.get(String(K.q1h.id)).source, 'ROLLUP')
    // 用例 2: 权重全清空 → 均分: Q1h = (0.6 + 0.6 + 0.25) ÷ 3 = 0.4833; Y1 = (0.4833 + 0.5 + 0.2 + 0) ÷ 4 = 0.2958
    await prisma.okrKeyResult.updateMany({ where: { id: { in: [K.mJan.id, K.m1.id, K.mMar.id, K.q1h.id, K.q2h.id, K.q3h.id, K.q4h.id] } }, data: { rollupWeight: null } })
    c = await computeOwnerYear(E.id, Y)
    assert.ok(near(p(K.q1h.id), 0.4833), `q1h=${p(K.q1h.id)}`)
    assert.ok(near(p(K.Y1.id), 0.2958), `Y1=${p(K.Y1.id)}`)
    // 时间进度与颜色: 3 月底看 3 月(时间 100%, 阶段 25%)→ 红
    const atEnd = await computeOwnerYear(E.id, Y, { now: shanghaiAt(`${Y}-03-31`, 12) })
    const mar = atEnd.krs.get(String(K.mMar.id))
    assert.deepEqual([mar.timeProgress, mar.tone], [1, 'red'])
  })

  test('⑤ 我的 OKR 树: 年 → 季 → 月 → 周; 5 条链路 parent 一致; 年度未确认黄条; 明细抽屉工时合计 = KR 实际值、功能数 = 验收数; ≤ 2s', async () => {
    const t0 = Date.now()
    const r = await e.get(`/api/okr/v27/tree?year=${Y}`)
    assert.equal(r.status, 200, r.message)
    const tree = r.data.tree
    assert.equal(r.data.banner, 'YEAR_UNCONFIRMED')
    assert.equal(tree.type, 'YEAR')
    assert.equal(tree.children.length, 4)
    assert.equal(tree.children[0].children.length, 3)
    const krIndex = new Map()
    const walk = (n) => { for (const o of n.objectives) for (const k of o.keyResults) krIndex.set(k.id, { ...k, level: n.type }); for (const c of n.children || []) walk(c) }
    walk(tree)
    const chain = (id) => { const out = []; let k = krIndex.get(String(id)); while (k) { out.push(`${k.level}:${k.id}`); k = k.parentKrId ? krIndex.get(k.parentKrId) : null } return out }
    const lv = (lvl, kr) => `${lvl}:${kr.id}`
    assert.deepEqual(chain(K.mJan.id), [lv('MONTH', K.mJan), lv('QUARTER', K.q1h), lv('YEAR', K.Y1)])
    assert.deepEqual(chain(K.m1.id), [lv('MONTH', K.m1), lv('QUARTER', K.q1h), lv('YEAR', K.Y1)])
    assert.deepEqual(chain(K.mMar.id), [lv('MONTH', K.mMar), lv('QUARTER', K.q1h), lv('YEAR', K.Y1)])
    assert.deepEqual(chain(K.m2.id), [lv('MONTH', K.m2), lv('QUARTER', K.q1f), lv('YEAR', K.Y2)])
    assert.deepEqual(chain(K.q2h.id), [lv('QUARTER', K.q2h), lv('YEAR', K.Y1)])
    assert.equal(krIndex.get(String(K.m1.id)).calc.settled, true)
    assert.ok(near(krIndex.get(String(K.q1h.id)).calc.progress, 0.4833))
    const feb = tree.children[0].children[1]
    const w6 = feb.weeks.find(w => w.key === WEEK)
    assert.deepEqual([w6.status, w6.plannedHours, w6.itemCount], ['SETTLED', 12, 2])
    assert.equal(w6.actualHours, 17) // 14 + 补录 2 + 结算后补录 1(周视图照常显示实时实际)

    const b1 = await e.get(`/api/okr/v27/krs/${K.m1.id}/breakdown`)
    assert.equal(b1.status, 200, b1.message)
    assert.equal(b1.data.hours.total, b1.data.calc.value) // 工时合计 = AUTO_HOURS 实际值
    assert.equal(b1.data.hours.total, 12)
    assert.deepEqual(b1.data.hours.byWeek.map(x => [x.week, x.hours]), [[WEEK, 12]])
    assert.deepEqual(b1.data.planItems.map(x => [x.kind, x.plannedHours]), [['TASK', 8], ['REQ_DOC', 4]])
    assert.ok(b1.data.tasks.some(t => t.id === String(T.a.id) && t.hours === 9))
    const b2 = await e.get(`/api/okr/v27/krs/${K.m2.id}/breakdown`)
    assert.equal(b2.data.features.counted, b2.data.calc.value) // 功能数 = 验收数
    assert.equal(b2.data.features.counted, 3)
    assert.deepEqual(b2.data.tasks.filter(t => t.counted).map(t => t.verifiedBy).sort(), ['DOC_ACCEPTED', 'VERIFIED', 'VERIFIED'])
    const bq = await e.get(`/api/okr/v27/krs/${K.q1h.id}/breakdown`)
    assert.equal(bq.data.hours.total, 12) // 季度汇总子孙叶子的明细
    assert.ok(Date.now() - t0 < 2000 * 4, `${Date.now() - t0}ms`)
    const tt = Date.now()
    await e.get(`/api/okr/v27/tree?year=${Y}`)
    await e.get(`/api/okr/v27/krs/${K.m1.id}/breakdown`)
    assert.ok(Date.now() - tt < 2000, `展开 + 抽屉 ${Date.now() - tt}ms`)

    const yp = await prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'YEAR', year: Y, seq: 1 } } })
    await prisma.okr27GoalState.create({ data: { periodId: yp.id, ownerId: BigInt(E.id), status: 'CONFIRMED', confirmedAt: new Date() } })
    const r2 = await e.get(`/api/okr/v27/tree?year=${Y}`)
    assert.equal(r2.data.banner, null)
  })

  test('权限: 同事看不了树 / 明细(403); 主管能看; KR id 不合法 400', async () => {
    assert.equal((await e2.get(`/api/okr/v27/tree?year=${Y}&userId=${E.id}`)).status, 403)
    assert.equal((await e2.get(`/api/okr/v27/krs/${K.m1.id}/breakdown`)).status, 403)
    const mt = await m.get(`/api/okr/v27/tree?year=${Y}&userId=${E.id}`)
    assert.equal(mt.status, 200, mt.message)
    assert.equal(mt.data.owner.id, E.id)
    assert.equal((await m.get(`/api/okr/v27/krs/${K.m1.id}/breakdown`)).status, 200)
    assert.equal((await e.get('/api/okr/v27/krs/abc/breakdown')).status, 400)
  })
})
