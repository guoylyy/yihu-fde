// 集成测试 - 0.8.15 OKR 2.0 P1-b: 对齐视图(OKR-21)
//
// 测试年份: 2911–2919 里随机一年 Y(另用 Y+1 造一个「别的年份」的公司 O)。周期 generatePeriods 现建, 个人 O / KR 由 prisma 建, 收尾 dropYear。
// 造数: 1 公司 O(ADMIN A 建)+ 2 部门 O(D1 = 团队甲负责人 M1 建, D2 = A 给团队乙建, 都挂公司 O)+ 3 员工年度 O:
//   E1 → D1: 年 KR Y1(目标 10)← 1 月 KR m1(手填 4/10 = 0.4, 关联功能 T1)→ O = 0.4; 工时 T1 5h(APPROVED)+ 3h(SUBMITTED)= 8h, 另 2h 挂 T9(没关联, 不算)
//   E2 → D1: 年 KR 手填 5/10 → O = 0.5; 工时 2.25h × 2 = 4.5h(年 KR 直接关联 T2)
//   E3 → D2: 年 KR 手填 8/10 → O = 0.8; 工时 6.25h(年 KR 关联 T3)
//   → D1 = 平均(0.4, 0.5) = 0.45 / 8 + 4.5 = 12.5h; D2 = 0.8 / 6.25h; 公司 = 平均(0.45, 0.8) = 0.625 / 18.75h(子节点之和, 误差 0)
// 权限: M1(团队甲: E1 / E2)看 E3 只显示「1 人」; E1 只看得到自己。
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { createTestUser, api, uniqName } from './helpers.js'
import { generatePeriods } from '../../src/services/okr27Periods.js'
import { keyToDate } from '../../src/services/okr27Rules.js'

const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1))
const Y = rnd(2911, 2919)
const TAG = `unit-test-B0815a-${process.pid}`
const v27 = '/api/okr/v27'

async function dropYear(year, userIds) {
  const pids = (await prisma.okr27Period.findMany({ where: { year }, select: { id: true } })).map(p => p.id)
  if (userIds.length) await prisma.okr27KrLink.deleteMany({ where: { ownerId: { in: userIds.map(BigInt) } } })
  if (!pids.length) return
  const oids = (await prisma.okrObjective.findMany({ where: { periodId: { in: pids } }, select: { id: true } })).map(o => o.id)
  await prisma.okr27Alignment.deleteMany({ where: { OR: [{ objectiveId: { in: oids } }, { parentObjectiveId: { in: oids } }] } })
  await prisma.okr27KrSnapshot.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okrKeyResult.deleteMany({ where: { objectiveId: { in: oids } } })
  await prisma.okrObjective.deleteMany({ where: { id: { in: oids } } })
  await prisma.okrPlanAudit.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27GoalState.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27Period.deleteMany({ where: { id: { in: pids } } })
}

describe('0.8.15 OKR-21 对齐视图', () => {
  let E1, E2, E3, M1, A, teamA, teamB, P
  let a, m1, e1, e2
  const O = {}
  const T = {}
  const per = (type, seq, year = Y) => prisma.okr27Period.findUnique({ where: { type_year_seq: { type, year, seq } } })

  before(async () => {
    E1 = await createTestUser('FDE_ENGINEER', { name: `${TAG}-E1` })
    E2 = await createTestUser('FDE_ENGINEER', { name: `${TAG}-E2` })
    E3 = await createTestUser('FDE_ENGINEER', { name: `${TAG}-E3` })
    M1 = await createTestUser('MANAGER', { name: `${TAG}-M1` })
    A = await createTestUser('ADMIN', { name: `${TAG}-A` })
    a = api(A.token); m1 = api(M1.token); e1 = api(E1.token); e2 = api(E2.token)
    teamA = await prisma.team.create({ data: { name: uniqName('b0815甲').slice(0, 50), status: 1, leaderId: BigInt(M1.id) } })
    teamB = await prisma.team.create({ data: { name: uniqName('b0815乙').slice(0, 50), status: 1 } })
    for (const u of [E1, E2]) await prisma.teamMembership.create({ data: { teamId: teamA.id, userId: BigInt(u.id) } })
    await prisma.teamMembership.create({ data: { teamId: teamB.id, userId: BigInt(E3.id) } })

    for (const y of [Y, Y + 1]) await dropYear(y, [E1.id, E2.id, E3.id])
    await generatePeriods(Y)
    await generatePeriods(Y + 1)
    const [yp, jan] = await Promise.all([per('YEAR', 1), per('MONTH', 1)])

    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    P = await prisma.project.create({ data: { code: `B0815A-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('unit-test-B0815a 项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(M1.id), createdBy: BigInt(M1.id) } })
    for (const k of ['T1', 'T2', 'T3', 'T9']) T[k] = await prisma.task.create({ data: { projectId: P.id, title: `${TAG} ${k}` } })
    const yearO = async (u, title, current) => {
      const o = await prisma.okrObjective.create({ data: { periodId: yp.id, ownerId: BigInt(u.id), title: `${TAG} ${title}`, weight: 100 } })
      const kr = await prisma.okrKeyResult.create({ data: { objectiveId: o.id, seq: 1, title: `${title} KR`, metricType: 'NUMBER', targetValue: 10, currentValue: current, weight: 100 } })
      return { o, kr }
    }
    const link = (u, kr, task) => prisma.okr27KrLink.create({ data: { ownerId: BigInt(u.id), krId: kr.id, targetType: 'TASK', targetId: task.id, source: 'MANUAL', validFrom: keyToDate(`${Y}-01-01`), createdBy: BigInt(u.id) } })
    const eng = async u => (await prisma.engineer.findUnique({ where: { userId: BigInt(u.id) } })).id
    const ts = async (u, day, hours, task, status = 'APPROVED') => prisma.timesheet.create({ data: { projectId: P.id, engineerId: await eng(u), workDate: keyToDate(`${Y}-01-${String(day).padStart(2, '0')}`), hours, status, taskId: task.id, workContent: `${TAG} 工时` } })
    // E1: 年 O ← 1 月 O / KR(0.4)挂 T1
    const y1 = await yearO(E1, 'E1 年度', 0)
    O.e1 = y1.o
    const mo = await prisma.okrObjective.create({ data: { periodId: jan.id, ownerId: BigInt(E1.id), title: `${TAG} E1 1 月`, weight: 100, parentObjectiveId: y1.o.id } })
    const m1kr = await prisma.okrKeyResult.create({ data: { objectiveId: mo.id, seq: 1, title: 'E1 1 月 KR', metricType: 'NUMBER', targetValue: 10, currentValue: 4, weight: 100, parentKrId: y1.kr.id } })
    await link(E1, m1kr, T.T1)
    await ts(E1, 11, 5, T.T1)
    await ts(E1, 12, 3, T.T1, 'SUBMITTED')
    await ts(E1, 13, 2, T.T9)
    // E2 / E3: 年 KR 直接挂功能
    const y2 = await yearO(E2, 'E2 年度', 5)
    O.e2 = y2.o
    await link(E2, y2.kr, T.T2)
    await ts(E2, 11, 2.25, T.T2)
    await ts(E2, 12, 2.25, T.T2)
    const y3 = await yearO(E3, 'E3 年度', 8)
    O.e3 = y3.o
    await link(E3, y3.kr, T.T3)
    await ts(E3, 14, 6.25, T.T3)
  })

  after(async () => {
    const users = [E1, E2, E3, M1, A].filter(Boolean)
    for (const y of [Y, Y + 1]) await dropYear(y, users.map(u => u.id)).catch(e => console.error(e))
    for (const u of users) {
      const e = await prisma.engineer.findUnique({ where: { userId: BigInt(u.id) } }).catch(() => null)
      if (e) await prisma.timesheet.deleteMany({ where: { engineerId: e.id } }).catch(() => {})
    }
    if (P) {
      await prisma.task.deleteMany({ where: { projectId: P.id } }).catch(() => {})
      await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    }
    await prisma.auditLog.deleteMany({ where: { userId: { in: users.map(u => BigInt(u.id)) } } }).catch(() => {})
    for (const t of [teamA, teamB].filter(Boolean)) {
      await prisma.teamMembership.deleteMany({ where: { teamId: t.id } }).catch(() => {})
      await prisma.team.delete({ where: { id: t.id } }).catch(() => {})
    }
    for (const u of users) await u.cleanup()
  })

  test('① 建公司 O(只有 ADMIN)/ 部门 O(ADMIN 或该部门负责人)', async () => {
    const no = await e1.post(`${v27}/align-goals`, { level: 'COMPANY', year: Y, title: '员工建公司 O' })
    assert.equal(no.status, 403)
    assert.equal(no.code, 8442)
    const c = await a.post(`${v27}/align-goals`, { level: 'COMPANY', year: Y, title: `${TAG} 公司：全年交付 40 个项目` })
    assert.equal(c.status, 200, JSON.stringify(c))
    O.company = c.data
    const d1 = await m1.post(`${v27}/align-goals`, { level: 'DEPT', year: Y, teamId: String(teamA.id), title: `${TAG} 甲部门：交付 20 个`, parentObjectiveId: O.company.id })
    assert.equal(d1.status, 200, JSON.stringify(d1))
    O.d1 = d1.data
    const notLeader = await m1.post(`${v27}/align-goals`, { level: 'DEPT', year: Y, teamId: String(teamB.id), title: '不是我的部门' })
    assert.equal(notLeader.status, 403)
    const d2 = await a.post(`${v27}/align-goals`, { level: 'DEPT', year: Y, teamId: String(teamB.id), title: `${TAG} 乙部门：交付 20 个`, parentObjectiveId: O.company.id })
    assert.equal(d2.status, 200)
    O.d2 = d2.data
    const bad = await a.post(`${v27}/align-goals`, { level: 'DEPT', year: Y, teamId: String(teamB.id), title: '挂部门 O', parentObjectiveId: O.d1.id })
    assert.equal(bad.status, 422)
    assert.equal(bad.code, 8441)
    // 公司 / 部门 O 不进管理员 / 负责人自己的个人目标
    const mine = await a.get(`${v27}/goals?level=YEAR&period=${Y}`)
    assert.equal(mine.status, 200)
    assert.equal(mine.data.objectives.length, 0, 'ADMIN 的个人年度目标里没有公司 O')
    const list = await e1.get(`${v27}/align-goals?year=${Y}`)
    assert.deepEqual(list.data.goals.map(g => g.level).sort(), ['COMPANY', 'DEPT', 'DEPT'])
    assert.equal(list.data.can.createCompany, false)
  })

  test('② 对齐: 只能指向当年的公司 / 部门 O, 否则 422; 只能改自己的', async () => {
    const other = await a.post(`${v27}/align-goals`, { level: 'COMPANY', year: Y + 1, title: `${TAG} 明年的公司 O` })
    assert.equal(other.status, 200)
    const cross = await e1.put(`${v27}/goals/${O.e1.id}/alignment`, { parentObjectiveId: other.data.id })
    assert.equal(cross.status, 422)
    assert.equal(cross.code, 8441)
    assert.match(cross.message, new RegExp(`只能对齐到 ${Y} 年`))
    const toPersonal = await e1.put(`${v27}/goals/${O.e1.id}/alignment`, { parentObjectiveId: String(O.e2.id) })
    assert.equal(toPersonal.status, 422)
    const notMine = await e2.put(`${v27}/goals/${O.e1.id}/alignment`, { parentObjectiveId: O.d1.id })
    assert.equal(notMine.status, 403)
    for (const [cli, o, parent] of [[e1, O.e1, O.d1], [e2, O.e2, O.d1], [a, O.e3, O.d2]]) {
      const r = await cli.put(`${v27}/goals/${o.id}/alignment`, { parentObjectiveId: parent.id })
      assert.equal(r.status, 200, JSON.stringify(r))
      assert.equal(r.data.parent.id, parent.id)
    }
    const g = await e1.get(`${v27}/goals?level=YEAR&period=${Y}`)
    assert.equal(g.data.objectives[0].alignment.id, O.d1.id)
    assert.equal(g.data.can.align, true)
    // 挂着人的公司 O 不能删
    const del = await a.del(`${v27}/align-goals/${O.company.id}`)
    assert.equal(del.status, 409)
    assert.equal(del.code, 8444)
    assert.equal((await a.del(`${v27}/align-goals/${other.data.id}`)).status, 200)
  })

  const find = (nodes, id) => {
    for (const n of nodes) {
      if (n.id === String(id)) return n
      const x = find(n.children || [], id)
      if (x) return x
    }
    return null
  }

  test('③ 对齐树: 1 公司 + 2 部门 + 3 员工, 投入 h = 子节点之和(误差 0), 达成 % 核对', async () => {
    const r = await a.get(`${v27}/align?year=${Y}`)
    assert.equal(r.status, 200)
    const root = r.data.roots.find(n => n.id === O.company.id)
    assert.ok(root)
    assert.equal(root.type, 'COMPANY')
    const d1 = find([root], O.d1.id)
    const d2 = find([root], O.d2.id)
    const p1 = find([root], O.e1.id)
    const p2 = find([root], O.e2.id)
    const p3 = find([root], O.e3.id)
    assert.equal(p1.hours, 8)
    assert.equal(p1.progress, 0.4)
    assert.equal(p2.hours, 4.5)
    assert.equal(p2.progress, 0.5)
    assert.equal(p3.hours, 6.25)
    assert.equal(p3.progress, 0.8)
    assert.equal(d1.hours, 12.5)
    assert.equal(d1.progress, 0.45)
    assert.equal(d1.people, 2)
    assert.equal(d2.hours, 6.25)
    assert.equal(root.hours, 18.75)
    assert.equal(root.progress, 0.625)
    assert.equal(root.people, 3)
    // 每个节点: 投入 = 子节点之和(分为单位, 严格相等)
    const walk = (n) => {
      if (n.children.length) assert.equal(n.hoursCents, n.children.reduce((s, c) => s + c.hoursCents, 0), n.title)
      n.children.forEach(walk)
    }
    walk(root)
    assert.equal(p1.link, `/admin/okr/tree?year=${Y}&userId=${E1.id}`)
  })

  test('④ 没权限看的人只显示「1 人」, 不展开明细', async () => {
    const r = await m1.get(`${v27}/align?year=${Y}`)
    assert.equal(r.status, 200)
    const root = r.data.roots.find(n => n.id === O.company.id)
    const p3 = find([root], O.e3.id)
    assert.equal(p3.visible, false)
    assert.equal(p3.label, '1 人')
    assert.equal(p3.user, null)
    assert.equal(p3.title, null)
    assert.equal(p3.link, null)
    assert.equal(root.hours, 18.75, '数字照样计入上级')
    assert.equal(find([root], O.e1.id).visible, true)
    const mine = await e1.get(`${v27}/align?year=${Y}`)
    const r1 = mine.data.roots.find(n => n.id === O.company.id)
    assert.equal(find([r1], O.e1.id).visible, true)
    assert.equal(find([r1], O.e2.id).label, '1 人')
  })

  test('⑤ 取消对齐 → 不出现在对齐视图里', async () => {
    const r = await e2.put(`${v27}/goals/${O.e2.id}/alignment`, { parentObjectiveId: null })
    assert.equal(r.status, 200)
    assert.equal(r.data.parent, null)
    const t = await a.get(`${v27}/align?year=${Y}`)
    const root = t.data.roots.find(n => n.id === O.company.id)
    assert.equal(find([root], O.e2.id), null)
    assert.equal(find([root], O.d1.id).hours, 8)
    assert.equal(root.hours, 14.25)
  })
})
