// 集成测试 - 0.8.13 OKR 2.0(okr27) OKR-15 团队向下看 + 催交
//
// 测试年份: 2951–2959 里随机一年(远期: 周是未来周, 能提交、能催)。周期 generatePeriods 现建; 规划 / 工时 / KR 部分由 prisma 建, 收尾 dropYear。
// 造数前缀 unit-test-B0813T。人物:
//   主管 M(团队甲负责人)、工程师 A(甲, 未提交)、B(甲, 迟交)、C(甲, 正常提交)
//   主管 M2(团队乙负责人)、工程师 X(乙) —— M 看不到 X / 团队乙
//   工程师 PL(项目 P 的负责人, 不带团队)—— 只看 P 上的条目与工时; 工程师 N(什么都不负责)→ 403
// 年度目标: B = SUBMITTED(M 能确认), A = DRAFT(M 能代填)
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { createTestUser, api, uniqName, TIMELINE } from './helpers.js'
import { generatePeriods } from '../../src/services/okr27Periods.js'
import { addDays, dbDateKey, keyToDate } from '../../src/services/okr27Rules.js'

const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1))
const Y = rnd(2951, 2959)
const TAG = `unit-test-B0813T-${process.pid}`
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-6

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
  await prisma.okrKeyResult.deleteMany({ where: { objectiveId: { in: oids } } })
  await prisma.okrObjective.deleteMany({ where: { id: { in: oids } } })
  await prisma.okrPlanAudit.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27GoalState.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27Period.deleteMany({ where: { id: { in: pids } } })
}

describe('0.8.13 OKR-15 团队向下看 + 催交', () => {
  const U = {}
  const C = {}
  const ENG = {}
  let teamA, teamB, P, P2, wk, WEEK
  const T = {}
  const K = {}
  const url = (p, qs = {}) => `/api/okr/v27${p}?${new URLSearchParams({ week: WEEK, ...qs })}`

  before(async () => {
    for (const [k, role] of [['M', 'MANAGER'], ['A', 'FDE_ENGINEER'], ['B', 'FDE_ENGINEER'], ['C', 'FDE_ENGINEER'], ['M2', 'MANAGER'], ['X', 'FDE_ENGINEER'], ['PL', 'FDE_ENGINEER'], ['N', 'FDE_ENGINEER']]) {
      U[k] = await createTestUser(role, { name: `${TAG}-${k}` })
      C[k] = api(U[k].token)
      ENG[k] = await prisma.engineer.findUnique({ where: { userId: BigInt(U[k].id) } })
    }
    teamA = await prisma.team.create({ data: { name: uniqName('b0813t甲').slice(0, 50), status: 1, leaderId: BigInt(U.M.id) } })
    teamB = await prisma.team.create({ data: { name: uniqName('b0813t乙').slice(0, 50), status: 1, leaderId: BigInt(U.M2.id) } })
    for (const k of ['M', 'A', 'B', 'C']) await prisma.teamMembership.create({ data: { teamId: teamA.id, userId: BigInt(U[k].id) } })
    for (const k of ['M2', 'X']) await prisma.teamMembership.create({ data: { teamId: teamB.id, userId: BigInt(U[k].id) } })

    await dropYear(Y, Object.values(U).map(u => u.id))
    await generatePeriods(Y)
    wk = await prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'WEEK', year: Y, seq: 10 } } })
    WEEK = `${Y}-W10`
    const start = dbDateKey(wk.startDate)
    const month = await prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'MONTH', year: Y, seq: wk.monthOfWeek } } })
    const yearP = await prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'YEAR', year: Y, seq: 1 } } })

    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    const mkProject = (n, managerId) => prisma.project.create({ data: { code: `B0813T-${n}-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName(`unit-test-B0813T ${n}`), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(managerId), createdBy: BigInt(managerId) } })
    P = await mkProject('P', U.PL.id)
    P2 = await mkProject('P2', U.M.id)
    for (const k of ['A', 'B', 'C']) {
      await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(U[k].id), engineerId: ENG[k].id, roleInProject: 'DEV' } })
      await prisma.projectMember.create({ data: { projectId: P2.id, userId: BigInt(U[k].id), engineerId: ENG[k].id, roleInProject: 'DEV' } })
    }
    const task = (proj, k, title, extra = {}) => prisma.task.create({ data: { projectId: proj.id, title: `${TAG} ${title}`, assigneeId: ENG[k].id, ...extra } })
    T.bP = await task(P, 'B', 'B 在 P')
    T.bP2 = await task(P2, 'B', 'B 在 P2')
    T.cP = await task(P, 'C', 'C 在 P', { status: 'DONE', completedAt: new Date(`${start}T04:00:00Z`) })
    T.cP2 = await task(P2, 'C', 'C 在 P2', { status: 'VERIFIED', completedAt: new Date(`${start}T05:00:00Z`), verifiedAt: new Date(`${addDays(start, 1)}T05:00:00Z`) })
    T.cUn = await task(P2, 'C', 'C 计划外')
    T.aP = await task(P, 'A', 'A 在 P')
    T.bUn = await task(P2, 'B', 'B 计划外')

    // C 的月度 KR(达成按系统算: 手填 NUMBER 6/10 → 60%, 3/10 → 30%, 平均 45%)
    const o = await prisma.okrObjective.create({ data: { periodId: month.id, ownerId: BigInt(U.C.id), title: `${TAG} C 月度`, weight: 100 } })
    K.c1 = await prisma.okrKeyResult.create({ data: { objectiveId: o.id, seq: 1, title: 'C KR1', metricType: 'NUMBER', targetValue: 10, currentValue: 6, weight: 50 } })
    K.c2 = await prisma.okrKeyResult.create({ data: { objectiveId: o.id, seq: 2, title: 'C KR2', metricType: 'NUMBER', targetValue: 10, currentValue: 3, weight: 50 } })

    const plan = async (k, data, items) => {
      const p = await prisma.okr27TimePlan.create({ data: { userId: BigInt(U[k].id), periodId: wk.id, availableHours: 40, ...data } })
      for (const [i, it] of items.entries()) {
        await prisma.okr27TimePlanItem.create({ data: { planId: p.id, seq: i + 1, kind: 'TASK', taskId: it.task.id, liveTaskId: it.task.id, projectId: it.task.projectId, plannedHours: it.hours, krId: it.kr?.id ?? null, unassignedReason: it.kr ? null : '测试未归属' } })
      }
      return p
    }
    // B 迟交: 计划 P 4h + P2 3h; C 正常: P 6h(DONE)+ P2 10h(VERIFIED)
    await plan('B', { status: 'SUBMITTED', submittedAt: new Date(), lateSubmit: true }, [{ task: T.bP, hours: 4 }, { task: T.bP2, hours: 3 }])
    await plan('C', { status: 'SUBMITTED', submittedAt: new Date(), lateSubmit: false }, [{ task: T.cP, hours: 6, kr: K.c1 }, { task: T.cP2, hours: 10, kr: K.c2 }])
    // A 只有草稿(未提交)
    await plan('A', { status: 'DRAFT' }, [{ task: T.aP, hours: 2 }])
    const ts = (k, day, hours, task, status = 'APPROVED') => prisma.timesheet.create({ data: { projectId: task.projectId, engineerId: ENG[k].id, workDate: keyToDate(addDays(start, day)), hours, status, workContent: `${TAG} 工时`, taskId: task.id } })
    await ts('B', 0, 2, T.bP)
    await ts('B', 1, 5, T.bP2, 'SUBMITTED')
    await ts('B', 3, 4, T.bUn) // 计划外 4 / 11 ≈ 36% > 30%
    await ts('C', 0, 6, T.cP)
    await ts('C', 1, 8, T.cP2)
    await ts('C', 2, 6, T.cUn) // 计划外 6 / 20 = 30%(不超 30%)
    await ts('A', 2, 3, T.aP)

    await prisma.okr27GoalState.create({ data: { periodId: yearP.id, ownerId: BigInt(U.B.id), status: 'SUBMITTED', submittedAt: new Date(), submittedBy: BigInt(U.B.id) } })
  })

  after(async () => {
    const users = Object.values(U)
    await dropYear(Y, users.map(u => u.id)).catch(err => console.error(err))
    for (const eng of Object.values(ENG).filter(Boolean)) await prisma.timesheet.deleteMany({ where: { engineerId: eng.id } }).catch(() => {})
    for (const p of [P, P2].filter(Boolean)) {
      await prisma.task.deleteMany({ where: { projectId: p.id } }).catch(() => {})
      await prisma.projectMember.deleteMany({ where: { projectId: p.id } }).catch(() => {})
      await prisma.project.delete({ where: { id: p.id } }).catch(() => {})
    }
    await prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: users.map(u => BigInt(u.id)) } }, { action: 'okr27.team.remind', resourceId: { in: users.map(u => BigInt(u.id)) } }] } }).catch(() => {})
    for (const t of [teamA, teamB].filter(Boolean)) {
      await prisma.teamMembership.deleteMany({ where: { teamId: t.id } }).catch(() => {})
      await prisma.team.delete({ where: { id: t.id } }).catch(() => {})
    }
    for (const u of users) await u.cleanup()
  })

  test('④ MANAGER 看本团队 3 行(未提交 / 迟交 / 正常), 每行数字与个人页一致', async () => {
    const r = await C.M.get(url('/team/week'))
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.mode, 'TEAM')
    const rows = Object.fromEntries(r.data.rows.map(x => [x.user.id, x]))
    assert.deepEqual(Object.keys(rows).sort(), [U.A.id, U.B.id, U.C.id].sort())
    assert.equal(rows[U.A.id].submission, 'UNSUBMITTED')
    assert.equal(rows[U.B.id].submission, 'LATE')
    assert.equal(rows[U.C.id].submission, 'SUBMITTED')
    assert.equal(r.data.rows[0].user.id, U.A.id) // 未提交排最前
    assert.deepEqual([r.data.summary.people, r.data.summary.unsubmitted, r.data.summary.late], [3, 1, 1])
    // 写死的期望: C 计划 16h、实际 20h、计划外 30%、完成 2(条目状态)、验收 1、月度 KR 平均 45%
    const c = rows[U.C.id]
    assert.deepEqual([c.plannedHours, c.actualHours, c.unplannedRatio, c.doneCount, c.verifiedCount], [16, 20, 0.3, 2, 1])
    assert.ok(near(c.monthKrAvg, 0.45), `monthKrAvg=${c.monthKrAvg}`)
    assert.deepEqual([rows[U.B.id].plannedHours, rows[U.B.id].actualHours, rows[U.B.id].pendingHours, rows[U.B.id].unplannedRatio], [7, 11, 5, 0.3636])
    assert.deepEqual([rows[U.A.id].plannedHours, rows[U.A.id].actualHours], [2, 3])
    // 与个人页(M 以主管身份看「我的本周」)逐项一致
    for (const k of ['A', 'B', 'C']) {
      const row = rows[U[k].id]
      const v = await C.M.get(url('/time-plan', { userId: U[k].id }))
      const a = await C.M.get(url('/time-plan/actuals', { userId: U[k].id }))
      assert.equal(v.status, 200, v.message)
      assert.equal(a.status, 200, a.message)
      assert.equal(row.plannedHours, v.data.summary.plannedHours, `${k} 计划 h`)
      assert.equal(row.actualHours, a.data.totalHours, `${k} 实际 h`)
      assert.equal(row.unplannedRatio, a.data.unplanned.ratio, `${k} 计划外占比`)
      assert.equal(row.doneCount, a.data.features.doneItems, `${k} 完成`)
      assert.equal(row.verifiedCount, a.data.features.verified, `${k} 验收`)
      const ps = v.data.krOptions.month.krs.map(x => x.progress)
      const avg = ps.length ? ps.reduce((s, p) => s + p, 0) / ps.length : null
      assert.ok(avg == null ? row.monthKrAvg == null : near(row.monthKrAvg, avg), `${k} 月度 KR 平均`)
      assert.equal(v.data.can.edit, false) // 只读
    }
    // 年度目标按钮: B 已提交 → 能确认; A 草稿 → 能代填
    assert.equal(rows[U.B.id].can.confirmYear, true)
    assert.equal(rows[U.A.id].can.proxyYear, true)
    assert.equal(rows[U.C.id].can.proxyYear, true)
    assert.equal(rows[U.A.id].can.remind, true)
    assert.equal(rows[U.C.id].can.remind, false)
    // 筛选: 只看未提交 / 计划外超 30%(C 恰好 30% 不算超)
    const only = await C.M.get(url('/team/week', { onlyUnsubmitted: '1' }))
    assert.deepEqual(only.data.rows.map(x => x.user.id), [U.A.id])
    const over = await C.M.get(url('/team/week', { unplannedOver: '1' }))
    assert.deepEqual(over.data.rows.map(x => x.user.id), [U.B.id])
    assert.equal(over.data.summary.unplannedHigh, 1)
  })

  test('④ MANAGER 看不到别的团队(?team=乙 → 403)、看不到别的团队的人(个人页 403); 没有任何范围的人 403「你没有查看该团队的权限」', async () => {
    const other = await C.M.get(url('/team/week', { team: String(teamB.id) }))
    assert.equal(other.status, 403)
    assert.equal(other.code, 8432)
    const mine = await C.M.get(url('/team/week', { team: String(teamA.id) }))
    assert.equal(mine.status, 200, mine.message)
    assert.equal(mine.data.rows.length, 3)
    const person = await C.M.get(url('/time-plan', { userId: U.X.id }))
    assert.equal(person.status, 403)
    const none = await C.N.get(url('/team/week'))
    assert.equal(none.status, 403)
    assert.equal(none.code, 8432)
    assert.equal(none.message, '你没有查看该团队的权限')
    const m2 = await C.M2.get(url('/team/week'))
    assert.deepEqual(m2.data.rows.map(x => x.user.id), [U.X.id])
  })

  test('项目负责人只看挂在自己项目上的条目与工时(个人页同口径, 只读); 看不了 OKR 树; ?project= 别人的项目 403', async () => {
    const r = await C.PL.get(url('/team/week'))
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.mode, 'PROJECT')
    assert.deepEqual(r.data.projectScope, [String(P.id)])
    const rows = Object.fromEntries(r.data.rows.map(x => [x.user.id, x]))
    assert.deepEqual(Object.keys(rows).sort(), [U.A.id, U.B.id, U.C.id].sort())
    // B: P 上计划 4h、工时 2h(P2 的 3h / 5h 不算); C: P 上 6h / 6h, 完成 1, 验收 0(P2 的验收不算); 不给 KR 达成
    assert.deepEqual([rows[U.B.id].plannedHours, rows[U.B.id].actualHours], [4, 2])
    assert.deepEqual([rows[U.C.id].plannedHours, rows[U.C.id].actualHours, rows[U.C.id].doneCount, rows[U.C.id].verifiedCount], [6, 6, 1, 0])
    assert.equal(rows[U.C.id].monthKrAvg, null)
    assert.equal(rows[U.C.id].year, null)
    const v = await C.PL.get(url('/time-plan', { userId: U.B.id }))
    assert.equal(v.status, 200, v.message)
    assert.deepEqual(v.data.items.map(i => i.taskId), [String(T.bP.id)])
    assert.equal(v.data.summary.plannedHours, rows[U.B.id].plannedHours)
    assert.deepEqual(v.data.projectScope, [String(P.id)])
    assert.equal(v.data.can.edit, false)
    assert.equal(v.data.krOptions.month.krs.length, 0)
    const a = await C.PL.get(url('/time-plan/actuals', { userId: U.B.id }))
    assert.equal(a.data.totalHours, rows[U.B.id].actualHours)
    const tree = await C.PL.get(`/api/okr/v27/tree?year=${Y}&userId=${U.B.id}`)
    assert.equal(tree.status, 403)
    const notMine = await C.PL.get(url('/team/week', { project: String(P2.id) }))
    assert.equal(notMine.status, 403)
    assert.equal(notMine.code, 8432)
    // 不在 PL 项目里的人(X)看不了
    const x = await C.PL.get(url('/time-plan', { userId: U.X.id }))
    assert.equal(x.status, 403)
  })

  test('④ 催交: 未提交的 A 发通知; 连点第二次 429「1 小时内已提醒过」; 已提交的 409; 别的团队 403', async () => {
    const r1 = await C.M.post('/api/okr/v27/team/remind', { week: WEEK, userId: U.A.id })
    assert.equal(r1.status, 200, r1.message)
    assert.equal(r1.data.user.id, U.A.id)
    const n = await prisma.notification.findMany({ where: { userId: BigInt(U.A.id), type: 'OKR27_PLAN_REMIND' } })
    assert.equal(n.length, 1)
    assert.ok(n[0].title.includes(WEEK))
    const r2 = await C.M.post('/api/okr/v27/team/remind', { week: WEEK, userId: U.A.id })
    assert.equal(r2.status, 429)
    assert.equal(r2.code, 8433)
    assert.equal(r2.message, '1 小时内已提醒过')
    assert.equal((await prisma.notification.count({ where: { userId: BigInt(U.A.id), type: 'OKR27_PLAN_REMIND' } })), 1)
    // 并发连点: 都被拦
    const both = await Promise.all([1, 2].map(() => C.M.post('/api/okr/v27/team/remind', { week: WEEK, userId: U.A.id })))
    assert.deepEqual(both.map(x => x.status), [429, 429])
    const row = (await C.M.get(url('/team/week'))).data.rows.find(x => x.user.id === U.A.id)
    assert.ok(row.remindedAt)
    const done = await C.M.post('/api/okr/v27/team/remind', { week: WEEK, userId: U.C.id })
    assert.equal(done.status, 409)
    assert.equal(done.code, 8434)
    const x = await C.M.post('/api/okr/v27/team/remind', { week: WEEK, userId: U.X.id })
    assert.equal(x.status, 403)
  })
})
