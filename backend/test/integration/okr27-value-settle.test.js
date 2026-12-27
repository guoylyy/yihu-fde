// 集成测试 - 0.8.17: 交付价值月结快照(价值口径 B 不再漂移)
//
// 测试年份: 2871–2879 里随机一年 Y(周期现建, 收尾 dropYear, 快照随期级联删)。整个文件持有 okr27-value-method 锁(要改口径设置)。
// 造数: 工程师 E1(日费率 800)、E2(日费率 1000)、管理员 A、主管 M; 项目 P 预算 120000
//   结算前: E1 1 月 3h(1-05, 任务 T1)+ 3h(W 周一, T1)、E2 1 月 4h、E1 2 月 2h(2-10) → P 总工时 12h
//   W = 含 1-31 的那一周(可能跨到 2 月); E1 有 1 月目标, KR k 关联 T1
// 口径 B 下 1 月结算(Y-02-05 03:00 上海): E1 = 120000 × 6 ÷ 12 = 60000, E2 = 40000, k = 60000; 快照 2 行
// 补报: E1 1 月 +4h(1-31, T1)、E2 2 月 +2h → P 总工时 18h
//   1 月不变(60000 / 40000, 6h); 2 月 E1 = 120000 × 2 ÷ 18 = 13333.33(结算前是 20000); 全年 = 73333.33, lockedParts = [1 月]
//   W 周: 1 月那几天按快照口径与分母(12h)、只计结算前录入的 3h → 30000
// 切换口径 → A: 1 月仍 B 60000(locked), 2 月 E1 = 2 × 800 ÷ 8 = 200, 全年 60200; 快照还是 2 行
// ADMIN 重算 1 月: 按 A 重写(E1 10h → 1000, source RECALC, 写审计); 非 ADMIN 403; 未结算的月 409 VALUE_NOT_SETTLED
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { createTestUser, api, uniqName, acquireTestLock } from './helpers.js'
import { generatePeriods } from '../../src/services/okr27Periods.js'
import { keyToDate, dbDateKey } from '../../src/services/okr27Rules.js'
import { okr27KrSettleTick } from '../../src/services/okr27Calc.js'
import { personValue, teamValue, periodByKey } from '../../src/services/okr27Value.js'
import { VALUE_METHOD_KEY, VALUE_RECALC_KEY } from '../../src/services/okr27ValueRules.js'

const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1))
const Y = rnd(2871, 2879)
const TAG = `unit-test-B0817-${process.pid}`
const v27 = '/api/okr/v27'
const shNoon = k => new Date(`${k}T04:00:00.000Z`)
const sleep = ms => new Promise(r => setTimeout(r, ms))

async function dropYear(year, userIds) {
  const pids = (await prisma.okr27Period.findMany({ where: { year }, select: { id: true } })).map(p => p.id)
  if (userIds.length) await prisma.okr27KrLink.deleteMany({ where: { ownerId: { in: userIds.map(BigInt) } } })
  if (!pids.length) return
  await prisma.okr27KrSnapshot.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27ValueSnapshot.deleteMany({ where: { periodId: { in: pids } } })
  const oids = (await prisma.okrObjective.findMany({ where: { periodId: { in: pids } }, select: { id: true } })).map(o => o.id)
  await prisma.okrKeyResult.deleteMany({ where: { objectiveId: { in: oids } } })
  await prisma.okrObjective.deleteMany({ where: { id: { in: oids } } })
  await prisma.okr27GoalState.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27Period.deleteMany({ where: { id: { in: pids } } })
}

async function setMethod(m) {
  await prisma.appSetting.upsert({ where: { key: VALUE_METHOD_KEY }, update: { value: m }, create: { key: VALUE_METHOD_KEY, value: m } })
}

describe('0.8.17 交付价值月结快照', () => {
  let E1, E2, A, M, team, P, T1, K, jan, W, engE1, engE2, unlock, saved
  const ts = (eng, day, hours, extra = {}) => prisma.timesheet.create({ data: { projectId: P.id, engineerId: eng.id, workDate: keyToDate(day), hours, status: 'APPROVED', workContent: `${TAG} 工时`, ...extra } })
  const snapCount = () => prisma.okr27ValueSnapshot.count({ where: { periodId: jan.id } })
  const val = async (uid, key) => (await personValue({ ownerId: uid, year: Y, period: key ? await periodByKey(key) : null }))

  before(async () => {
    unlock = await acquireTestLock('okr27-value-method')
    saved = await prisma.appSetting.findMany({ where: { key: { in: [VALUE_METHOD_KEY, VALUE_RECALC_KEY] } } })
    E1 = await createTestUser('FDE_ENGINEER', { name: `${TAG}-一号` })
    E2 = await createTestUser('FDE_ENGINEER', { name: `${TAG}-二号` })
    A = await createTestUser('ADMIN', { name: `${TAG}-管理员` })
    M = await createTestUser('MANAGER', { name: `${TAG}-主管` })
    team = await prisma.team.create({ data: { name: uniqName('b0817价值').slice(0, 50), status: 1, leaderId: BigInt(M.id) } })
    for (const u of [E1, E2, M]) await prisma.teamMembership.create({ data: { teamId: team.id, userId: BigInt(u.id) } })
    await dropYear(Y, [E1.id, E2.id])
    await generatePeriods(Y)
    jan = await prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'MONTH', year: Y, seq: 1 } } })
    W = await prisma.okr27Period.findFirst({ where: { type: 'WEEK', year: { in: [Y, Y + 1] }, startDate: { lte: keyToDate(`${Y}-01-31`) }, endDate: { gte: keyToDate(`${Y}-01-31`) } } })
    assert.ok(W, '含 1-31 的周')
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    P = await prisma.project.create({ data: { code: `B0817-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('unit-test-B0817 项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(M.id), createdBy: BigInt(M.id), budget: 120000 } })
    engE1 = await prisma.engineer.update({ where: { userId: BigInt(E1.id) }, data: { dailyRate: 800 } })
    engE2 = await prisma.engineer.update({ where: { userId: BigInt(E2.id) }, data: { dailyRate: 1000 } })
    T1 = await prisma.task.create({ data: { projectId: P.id, title: `${TAG} T1`, assigneeId: engE1.id, status: 'VERIFIED', verifiedAt: shNoon(`${Y}-01-20`) } })
    const mo = await prisma.okrObjective.create({ data: { periodId: jan.id, ownerId: BigInt(E1.id), title: `${TAG} 1 月`, weight: 100 } })
    K = await prisma.okrKeyResult.create({ data: { objectiveId: mo.id, seq: 1, title: '1 月投入', metricType: 'AUTO_HOURS', targetValue: 10, weight: 100 } })
    await prisma.okr27KrLink.create({ data: { ownerId: BigInt(E1.id), krId: K.id, targetType: 'TASK', targetId: T1.id, source: 'PLAN', validFrom: keyToDate(`${Y}-01-01`), createdBy: BigInt(E1.id) } })
    await ts(engE1, `${Y}-01-05`, 3, { taskId: T1.id })
    await ts(engE1, dbDateKey(W.startDate), 3, { taskId: T1.id })
    await ts(engE2, `${Y}-01-06`, 4, { workCategory: 'MEETING' })
    await ts(engE1, `${Y}-02-10`, 2, { workCategory: 'MEETING' })
  })

  after(async () => {
    try {
      await prisma.appSetting.deleteMany({ where: { key: { in: [VALUE_METHOD_KEY, VALUE_RECALC_KEY] } } })
      for (const row of saved || []) await prisma.appSetting.create({ data: { key: row.key, value: row.value, updatedBy: row.updatedBy } })
      const users = [E1, E2, A, M].filter(Boolean)
      await dropYear(Y, users.map(u => u.id)).catch(err => console.error(err))
      if (P) {
        await prisma.timesheet.deleteMany({ where: { projectId: P.id } }).catch(() => {})
        await prisma.task.deleteMany({ where: { projectId: P.id } }).catch(() => {})
        await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
      }
      await prisma.auditLog.deleteMany({ where: { userId: { in: users.map(u => BigInt(u.id)) } } }).catch(() => {})
      if (team) {
        await prisma.teamMembership.deleteMany({ where: { teamId: team.id } }).catch(() => {})
        await prisma.team.delete({ where: { id: team.id } }).catch(() => {})
      }
      for (const u of users) await u.cleanup()
    } finally { unlock?.() }
  })

  test('① 口径 B 下 1 月结算(次月 5 日 02:00 的 tick): 每人一行快照(2 行), 三种口径都存, 期 value_settled_at 落库', async () => {
    await setMethod('B')
    const before = await val(E1.id, `${Y}-02`)
    assert.equal(before.total.amount, 20000, '结算前 2 月 = 120000 × 2 ÷ 12')
    const early = await okr27KrSettleTick(new Date(`${Y}-02-04T17:00:00.000Z`), { years: [Y] }) // 上海 02-05 01:00, 还没到点
    assert.equal(early.settled.length, 0)
    const r = await okr27KrSettleTick(new Date(`${Y}-02-04T19:00:00.000Z`), { years: [Y] }) // 上海 02-05 03:00
    const jr = r.settled.find(s => s.period === `${Y}-01`)
    assert.ok(jr, JSON.stringify(r))
    assert.equal(jr.value, 2)
    assert.equal(await snapCount(), 2)
    const p = await prisma.okr27Period.findUnique({ where: { id: jan.id } })
    assert.ok(p.valueSettledAt)
    const s1 = await prisma.okr27ValueSnapshot.findUnique({ where: { periodId_userId: { periodId: jan.id, userId: BigInt(E1.id) } } })
    assert.deepEqual({ method: s1.method, hours: s1.hours, amount: s1.amount, source: s1.source }, { method: 'B', hours: 6, amount: 60000, source: 'SETTLE' })
    assert.equal(s1.detail.results.A.amount, 600, 'A 也存了: 6h × 800 ÷ 8')
    assert.equal(s1.detail.results.C.features, 1)
    assert.deepEqual(s1.detail.ctx.projects.map(([id, x]) => [id, x.budget, x.totalHours]), [[String(P.id), 120000, 12]], '冻结的分子分母')
    assert.equal(s1.result.byKr[String(K.id)].amount, 60000)
    const s2 = await prisma.okr27ValueSnapshot.findUnique({ where: { periodId_userId: { periodId: jan.id, userId: BigInt(E2.id) } } })
    assert.equal(s2.amount, 40000)
  })

  test('② 结算后补报工时: 1 月价值不变(读快照, 带 locked), 2 月变; 全年拼段; 团队列 / 跨月周同样不漂', async () => {
    await sleep(20)
    await ts(engE1, `${Y}-01-31`, 4, { taskId: T1.id })
    await ts(engE2, `${Y}-02-11`, 2, { workCategory: 'MEETING' })
    const jan1 = await val(E1.id, `${Y}-01`)
    assert.equal(jan1.total.amount, 60000)
    assert.equal(jan1.total.hours, 6)
    assert.equal(jan1.total.locked.method, 'B')
    assert.equal(jan1.total.locked.key, `${Y}-01`)
    assert.equal(jan1.byKr[String(K.id)].amount, 60000, '已结算期的 KR 价值也读快照')
    assert.ok(jan1.byKr[String(K.id)].locked)
    const feb1 = await val(E1.id, `${Y}-02`)
    assert.equal(feb1.total.amount, 13333.33, '2 月 = 120000 × 2 ÷ 18(分母随补报变)')
    assert.equal(feb1.total.locked, undefined)
    const year = await val(E1.id)
    assert.equal(year.total.amount, 73333.33)
    assert.equal(year.total.hours, 8)
    assert.deepEqual(year.total.lockedParts.map(x => x.key), [`${Y}-01`])
    assert.equal(year.total.formula.composed, true)
    assert.equal(year.byMonth[0].amount, 60000)
    assert.ok(year.byMonth[0].locked)
    assert.equal(year.byMonth[1].amount, 13333.33)
    const t = await teamValue({ viewer: { id: A.id, role: 'ADMIN' }, userIds: [E1.id, E2.id], period: await periodByKey(`${Y}-01`) })
    assert.equal(t.rows[E1.id].amount, 60000)
    assert.equal(t.rows[E2.id].amount, 40000)
    // 跨月周: 1 月那几天按快照口径与分母, 结算后补报的 1-31 那 4h 不算
    const w = await teamValue({ viewer: { id: A.id, role: 'ADMIN' }, userIds: [E1.id], period: await periodByKey(`${W.year}-W${String(W.seq).padStart(2, '0')}`) })
    assert.equal(w.rows[E1.id].hours, 3)
    assert.equal(w.rows[E1.id].amount, 30000)
  })

  test('③ 切换口径 B → A: 已结算的 1 月不变, 当月(2 月)按新口径; 快照条数不变', async () => {
    const r = await api(A.token).put(`${v27}/value-settings`, { method: 'A', year: Y })
    assert.equal(r.status, 200, r.message)
    assert.deepEqual(r.data.settings.locks.map(l => [l.key, l.people, l.methods.B]), [[`${Y}-01`, 2, 2]])
    const jan1 = await api(E1.token).get(`${v27}/value?scope=person&period=${Y}-01`)
    assert.equal(jan1.status, 200, jan1.message)
    assert.equal(jan1.data.method, 'A', '当前口径')
    assert.equal(jan1.data.total.method, 'B', '已结算月按结算时的口径')
    assert.equal(jan1.data.total.amount, 60000)
    const feb1 = await val(E1.id, `${Y}-02`)
    assert.equal(feb1.total.method, 'A')
    assert.equal(feb1.total.amount, 200)
    const year = await val(E1.id)
    assert.equal(year.total.amount, 60200)
    assert.equal(await snapCount(), 2)
    const s = await api(E1.token).get(`${v27}/value-settings?year=${Y}`)
    assert.equal(s.data.locks.length, 1)
    assert.equal(s.data.can.resettle, false)
  })

  test('④ ADMIN 重算已结算月(写审计): 按当前口径 A 覆盖快照; 非 ADMIN 403; 未结算 409 VALUE_NOT_SETTLED', async () => {
    const denied = await api(M.token).post(`${v27}/value-settings/resettle`, { period: `${Y}-01` })
    assert.equal(denied.status, 403)
    const open = await api(A.token).post(`${v27}/value-settings/resettle`, { period: `${Y}-03` })
    assert.equal(open.status, 409)
    assert.equal(open.code, 8450)
    const r = await api(A.token).post(`${v27}/value-settings/resettle`, { period: `${Y}-01` })
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.method, 'A')
    assert.equal(r.data.people, 2)
    assert.equal(r.data.before.methods.B, 2)
    assert.equal(r.data.after.methods.A, 2)
    assert.equal(await snapCount(), 2)
    const s1 = await prisma.okr27ValueSnapshot.findUnique({ where: { periodId_userId: { periodId: jan.id, userId: BigInt(E1.id) } } })
    assert.deepEqual({ method: s1.method, hours: s1.hours, amount: s1.amount, source: s1.source, by: String(s1.recalcBy) }, { method: 'A', hours: 10, amount: 1000, source: 'RECALC', by: String(A.id) })
    const jan1 = await val(E1.id, `${Y}-01`)
    assert.equal(jan1.total.amount, 1000)
    assert.equal(jan1.total.locked.source, 'RECALC')
    const audit = await prisma.auditLog.findFirst({ where: { userId: BigInt(A.id), action: 'okr27.value.resettle' } })
    assert.ok(audit, '写了审计')
  })
})
