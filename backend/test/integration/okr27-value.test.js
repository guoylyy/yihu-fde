// 集成测试 - 0.8.16 OKR 2.0 P2: 交付价值折算(OKR-23)
//
// 测试年份: 2891–2899 里随机一年 Y(周期现建, 收尾 dropYear)。造数(1 月 = Y-01):
//   工程师 E(日费率 800, 团队甲, 主管 M)、同事 E2(团队乙, 没有日费率)、管理员 A
//   项目 P1 预算 100000; 项目 P2 没有预算
//   E 的工时: P1·T1 6h APPROVED、P1·T2 4h SUBMITTED、P2·T3 5h APPROVED; 不计: P1 3h DRAFT、P1 2h REJECTED、P1 1h 已删
//   E2 的工时: P1 10h APPROVED(只进 P1 的项目总工时) → P1 总工时 = 6 + 4 + 10 = 20h, P2 = 5h
//   验收: T1 VERIFIED 于 1 月, T3 VERIFIED 于 2 月(负责人都是 E)
//   KR: 1 月 KR k2(AUTO_HOURS)关联 T1, 上级 Q1 KR kq ← 年 KR ky
// 手算(1 月, E):
//   A = 15h × 800 ÷ 8 = 1500 元
//   B = P1 100000 × 10 ÷ 20 = 50000 元; P2 缺预算 →「—」(partial, missingProjects = [P2])
//   C = 项目 2 · 验收功能 1(T1) · 工时 15h
//   KR k2: 工时 T1 6h → A 600 / B 30000 / C 1 项目 · 1 功能 · 6h; kq、ky 汇总同 k2(同一条工时只算一次)
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { createTestUser, api, uniqName, acquireTestLock } from './helpers.js'
import { generatePeriods } from '../../src/services/okr27Periods.js'
import { keyToDate, addDays, dbDateKey } from '../../src/services/okr27Rules.js'
import { personValue, teamValue, periodByKey, recomputeYear } from '../../src/services/okr27Value.js'
import { VALUE_METHOD_KEY, VALUE_RECALC_KEY } from '../../src/services/okr27ValueRules.js'

const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1))
const Y = rnd(2891, 2899)
const TAG = `unit-test-B0816v-${process.pid}`
const v27 = '/api/okr/v27'

async function dropYear(year, userIds) {
  const pids = (await prisma.okr27Period.findMany({ where: { year }, select: { id: true } })).map(p => p.id)
  if (userIds.length) await prisma.okr27KrLink.deleteMany({ where: { ownerId: { in: userIds.map(BigInt) } } })
  if (!pids.length) return
  await prisma.okr27KrSnapshot.deleteMany({ where: { periodId: { in: pids } } })
  const oids = (await prisma.okrObjective.findMany({ where: { periodId: { in: pids } }, select: { id: true } })).map(o => o.id)
  await prisma.okrKeyResult.deleteMany({ where: { objectiveId: { in: oids } } })
  await prisma.okrObjective.deleteMany({ where: { id: { in: oids } } })
  await prisma.okr27GoalState.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27Period.deleteMany({ where: { id: { in: pids } } })
}

/** 上海时间某日中午 */
const shNoon = k => new Date(`${k}T04:00:00.000Z`)

describe('0.8.16 OKR-23 交付价值折算', () => {
  let E, E2, M, A, team, team2, P1, P2
  const K = {}
  const T = {}
  const per = (type, seq) => prisma.okr27Period.findUnique({ where: { type_year_seq: { type, year: Y, seq } } })
  let jan

  before(async () => {
    E = await createTestUser('FDE_ENGINEER', { name: `${TAG}-张三` })
    E2 = await createTestUser('FDE_ENGINEER', { name: `${TAG}-同事` })
    M = await createTestUser('MANAGER', { name: `${TAG}-主管` })
    A = await createTestUser('ADMIN', { name: `${TAG}-管理员` })
    team = await prisma.team.create({ data: { name: uniqName('b0816价值甲').slice(0, 50), status: 1, leaderId: BigInt(M.id) } })
    team2 = await prisma.team.create({ data: { name: uniqName('b0816价值乙').slice(0, 50), status: 1 } })
    await prisma.teamMembership.create({ data: { teamId: team.id, userId: BigInt(E.id) } })
    await prisma.teamMembership.create({ data: { teamId: team.id, userId: BigInt(M.id) } })
    await prisma.teamMembership.create({ data: { teamId: team2.id, userId: BigInt(E2.id) } })
    await dropYear(Y, [E.id, E2.id])
    await generatePeriods(Y)
    const [yp, q1, janP] = await Promise.all([per('YEAR', 1), per('QUARTER', 1), per('MONTH', 1)])
    jan = janP
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    const mk = (suffix, budget) => prisma.project.create({ data: { code: `B0816V${suffix}-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName(`unit-test-B0816v 项目${suffix}`), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(M.id), createdBy: BigInt(M.id), budget } })
    P1 = await mk('1', 100000)
    P2 = await mk('2', null)
    const engE = await prisma.engineer.update({ where: { userId: BigInt(E.id) }, data: { dailyRate: 800 } })
    const engE2 = await prisma.engineer.findUnique({ where: { userId: BigInt(E2.id) } })
    await prisma.engineer.update({ where: { id: engE2.id }, data: { dailyRate: null } })
    const S = dbDateKey(jan.startDate) // Y-01-01
    T.T1 = await prisma.task.create({ data: { projectId: P1.id, title: `${TAG} T1`, assigneeId: engE.id, status: 'VERIFIED', verifiedAt: shNoon(addDays(S, 9)) } })
    T.T2 = await prisma.task.create({ data: { projectId: P1.id, title: `${TAG} T2`, assigneeId: engE.id } })
    T.T3 = await prisma.task.create({ data: { projectId: P2.id, title: `${TAG} T3`, assigneeId: engE.id, status: 'VERIFIED', verifiedAt: shNoon(`${Y}-02-10`) } })
    const yo = await prisma.okrObjective.create({ data: { periodId: yp.id, ownerId: BigInt(E.id), title: `${TAG} 年度`, weight: 100 } })
    K.y = await prisma.okrKeyResult.create({ data: { objectiveId: yo.id, seq: 1, title: '年度投入', metricType: 'AUTO_HOURS', targetValue: 100, weight: 100 } })
    const qo = await prisma.okrObjective.create({ data: { periodId: q1.id, ownerId: BigInt(E.id), title: `${TAG} Q1`, weight: 100, parentObjectiveId: yo.id } })
    K.q = await prisma.okrKeyResult.create({ data: { objectiveId: qo.id, seq: 1, title: 'Q1 投入', metricType: 'AUTO_HOURS', targetValue: 30, weight: 100, parentKrId: K.y.id } })
    const mo = await prisma.okrObjective.create({ data: { periodId: jan.id, ownerId: BigInt(E.id), title: `${TAG} 1 月`, weight: 100, parentObjectiveId: qo.id } })
    K.k2 = await prisma.okrKeyResult.create({ data: { objectiveId: mo.id, seq: 1, title: '1 月投入', metricType: 'AUTO_HOURS', targetValue: 10, weight: 100, parentKrId: K.q.id } })
    await prisma.okr27KrLink.create({ data: { ownerId: BigInt(E.id), krId: K.k2.id, targetType: 'TASK', targetId: T.T1.id, source: 'PLAN', validFrom: keyToDate(S), createdBy: BigInt(E.id) } })
    const ts = (eng, project, day, hours, status, extra = {}) => prisma.timesheet.create({ data: { projectId: project.id, engineerId: eng, workDate: keyToDate(addDays(S, day)), hours, status, workContent: `${TAG} 工时`, ...extra } })
    await ts(engE.id, P1, 4, 6, 'APPROVED', { taskId: T.T1.id })
    await ts(engE.id, P1, 5, 4, 'SUBMITTED', { taskId: T.T2.id })
    await ts(engE.id, P2, 6, 5, 'APPROVED', { taskId: T.T3.id })
    await ts(engE.id, P1, 7, 3, 'DRAFT', { taskId: T.T2.id })
    await ts(engE.id, P1, 8, 2, 'REJECTED', { taskId: T.T2.id })
    await ts(engE.id, P1, 9, 1, 'APPROVED', { taskId: T.T2.id, deletedAt: new Date() })
    await ts(engE2.id, P1, 4, 10, 'APPROVED', { workCategory: 'MEETING' })
  })

  after(async () => {
    const users = [E, E2, M, A].filter(Boolean)
    await dropYear(Y, users.map(u => u.id)).catch(err => console.error(err))
    for (const u of users) {
      const eng = await prisma.engineer.findUnique({ where: { userId: BigInt(u.id) } }).catch(() => null)
      if (eng) await prisma.timesheet.deleteMany({ where: { engineerId: eng.id } }).catch(() => {})
    }
    for (const p of [P1, P2].filter(Boolean)) {
      await prisma.timesheet.deleteMany({ where: { projectId: p.id } }).catch(() => {})
      await prisma.task.deleteMany({ where: { projectId: p.id } }).catch(() => {})
      await prisma.project.delete({ where: { id: p.id } }).catch(() => {})
    }
    await prisma.auditLog.deleteMany({ where: { userId: { in: users.map(u => BigInt(u.id)) } } }).catch(() => {})
    for (const t of [team, team2].filter(Boolean)) {
      await prisma.teamMembership.deleteMany({ where: { teamId: t.id } }).catch(() => {})
      await prisma.team.delete({ where: { id: t.id } }).catch(() => {})
    }
    for (const u of users) await u.cleanup()
  })

  test('① 三种口径各与手算一致(1 月, 个人): A 1500 / B 50000(P2 缺预算 —) / C 2 项目 · 1 功能 · 15h', async () => {
    const period = await periodByKey(`${Y}-01`)
    const a = await personValue({ ownerId: E.id, year: Y, method: 'A', period })
    assert.equal(a.total.hours, 15)
    assert.equal(a.total.amount, 1500)
    assert.deepEqual(a.total.formula, { method: 'A', hours: 15, rate: 800, amount: 1500 })

    const b = await personValue({ ownerId: E.id, year: Y, method: 'B', period })
    assert.equal(b.total.amount, 50000)
    assert.equal(b.total.partial, true)
    assert.deepEqual(b.total.missingProjects.map(p => p.id), [String(P2.id)])
    const p1 = b.total.formula.parts.find(p => p.projectId === String(P1.id))
    assert.deepEqual({ hours: p1.hours, budget: p1.budget, totalHours: p1.totalHours, amount: p1.amount }, { hours: 10, budget: 100000, totalHours: 20, amount: 50000 })
    const rowP2 = b.byProject.find(r => r.project.id === String(P2.id))
    assert.equal(rowP2.amount, null, '缺预算的项目显示 —')
    assert.equal(rowP2.missing, 'BUDGET')

    const c = await personValue({ ownerId: E.id, year: Y, method: 'C', period })
    assert.deepEqual({ projects: c.total.projects, features: c.total.features, hours: c.total.hours, amount: c.total.amount }, { projects: 2, features: 1, hours: 15, amount: null })
  })

  test('② 汇总到 KR / 月 / 年: k2 = T1 6h(A 600 / B 30000), Q1 / 年 KR 同 k2 不重复; 年度验收功能 2(T1 1 月 + T3 2 月)', async () => {
    const b = await personValue({ ownerId: E.id, year: Y, method: 'B' })
    assert.equal(b.byKr[String(K.k2.id)].amount, 30000)
    assert.equal(b.byKr[String(K.q.id)].amount, 30000)
    assert.equal(b.byKr[String(K.y.id)].hours, 6)
    const a = await personValue({ ownerId: E.id, year: Y, method: 'A' })
    assert.equal(a.byKr[String(K.k2.id)].amount, 600)
    const c = await personValue({ ownerId: E.id, year: Y, method: 'C' })
    assert.deepEqual({ p: c.byKr[String(K.k2.id)].projects, f: c.byKr[String(K.k2.id)].features, h: c.byKr[String(K.k2.id)].hours }, { p: 1, f: 1, h: 6 })
    assert.equal(c.total.features, 2)
    assert.equal(c.byMonth.length, 12)
    assert.equal(c.byMonth[0].hours, 15)
    assert.equal(c.byMonth[1].features, 1, '2 月验收 T3')
    assert.equal(c.byMonth[1].hours, 0)
    // 团队列(批量): 与个人一致
    const t = await teamValue({ viewer: { id: A.id, role: 'ADMIN' }, userIds: [E.id, E2.id], period: await periodByKey(`${Y}-01`), method: 'A' })
    assert.equal(t.rows[E.id].amount, 1500)
    assert.equal(t.rows[E2.id].amount, null, 'E2 没有日费率 → —')
    assert.equal(t.rows[E2.id].missing, 'RATE')
  })

  test('③ 反例: 价值只对本人 / 主管 / ADMIN 可见 —— 同事看个人价值 403, 团队列里不返回字段; 主管能看', async () => {
    const r = await api(E2.token).get(`${v27}/value?scope=person&userId=${E.id}&year=${Y}`)
    assert.equal(r.status, 403)
    const mine = await api(E.token).get(`${v27}/value?scope=person&year=${Y}&period=${Y}-01`)
    assert.equal(mine.status, 200, mine.message)
    assert.ok(mine.data.total)
    const byM = await api(M.token).get(`${v27}/value?scope=person&userId=${E.id}&year=${Y}`)
    assert.equal(byM.status, 200, byM.message)
    const team = await api(E2.token).get(`${v27}/value?scope=team&period=${Y}-01&userIds=${E.id},${E2.id}`)
    assert.equal(team.status, 200, team.message)
    assert.deepEqual(Object.keys(team.data.rows), [String(E2.id)], '只返回自己的, 看不见的人没有这个字段')
    assert.equal(team.data.hidden, 1)
    const byMTeam = await api(M.token).get(`${v27}/value?scope=team&period=${Y}-01&userIds=${E.id},${E2.id}`)
    assert.ok(byMTeam.data.rows[String(E.id)], '主管看本团队')
    assert.equal(byMTeam.data.rows[String(E2.id)], undefined, '别的团队不返回')
  })

  test('④ 切换口径(ADMIN, 二次确认后 PUT): 存设置 + 全年重算(人数 / 耗时)→ 接口按新口径出数; 非 ADMIN 403', async () => {
    const unlock = await acquireTestLock('okr27-value-method')
    const saved = await prisma.appSetting.findMany({ where: { key: { in: [VALUE_METHOD_KEY, VALUE_RECALC_KEY] } } })
    try {
      const denied = await api(M.token).put(`${v27}/value-settings`, { method: 'A', year: Y })
      assert.equal(denied.status, 403)
      const bad = await api(A.token).put(`${v27}/value-settings`, { method: 'D', year: Y })
      assert.equal(bad.status, 400)
      const r = await api(A.token).put(`${v27}/value-settings`, { method: 'A', year: Y })
      assert.equal(r.status, 200, r.message)
      const d = r.data
      assert.equal(d.method, 'A')
      assert.ok(d.recalc.people >= 2, `重算人数 ${d.recalc.people}`)
      assert.equal(d.recalc.errors, 0)
      assert.ok(d.recalc.ms < 60000, `重算 ${d.recalc.ms}ms ≤ 1 分钟`)
      assert.equal(d.settings.method, 'A')
      const v = await api(E.token).get(`${v27}/value?scope=person&period=${Y}-01`)
      assert.equal(v.data.method, 'A')
      assert.equal(v.data.total.amount, 1500)
      const s = await api(E.token).get(`${v27}/value-settings`)
      assert.equal(s.data.method, 'A')
      assert.equal(s.data.can.edit, false)
      // 直接调 recomputeYear: 只算这一年
      const re = await recomputeYear(Y, { method: 'B' })
      assert.equal(re.method, 'B')
      assert.ok(re.totals.amount >= 50000)
    } finally {
      await prisma.appSetting.deleteMany({ where: { key: { in: [VALUE_METHOD_KEY, VALUE_RECALC_KEY] } } })
      for (const row of saved) await prisma.appSetting.create({ data: { key: row.key, value: row.value, updatedBy: row.updatedBy } })
      unlock()
    }
  })
})
