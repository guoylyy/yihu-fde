// 集成测试 - 0.8.13 OKR 2.0(okr27) 年度目标自动锁定(文档 5.1)+ 主管代填(Q6)
//
// 测试年份: 2941–2949 里随机一年。周期 generatePeriods 现建; 年度状态行由 prisma 直接建; 收尾 dropYear。造数前缀 unit-test-B0813L。
// 自动锁定直接调 okr27YearLockTick(注入时间 + years / userIds 过滤), 只碰本文件的人和年份 —— 不调 ADMIN 的手动接口(它扫全库)。
// app_settings okr27.yearLockDate 只在「设成昨天」那条用例里临时改, 用完还原(只有本文件用这个键)。
// 人物: 主管 M(团队甲负责人), 工程师 E1–E5(团队甲)→ managersOf = M, 通知不会落到库里真实的 ADMIN 身上。
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { createTestUser, api, uniqName, acquireTestLock } from './helpers.js'
import { generatePeriods } from '../../src/services/okr27Periods.js'
import { YEAR_LOCK_KEY } from '../../src/services/okr27Rules.js'
import { okr27YearLockTick } from '../../src/services/okr27YearLock.js'

const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1))
const Y = rnd(2941, 2949)
const TAG = `unit-test-B0813L-${process.pid}`
const DAY = 24 * 3600 * 1000
const at = s => new Date(s)

async function dropYear(year) {
  const pids = (await prisma.okr27Period.findMany({ where: { year }, select: { id: true } })).map(p => p.id)
  if (!pids.length) return
  const oids = (await prisma.okrObjective.findMany({ where: { periodId: { in: pids } }, select: { id: true } })).map(o => o.id)
  await prisma.okrKeyResult.deleteMany({ where: { objectiveId: { in: oids } } })
  await prisma.okrObjective.deleteMany({ where: { id: { in: oids } } })
  await prisma.okrPlanAudit.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okrPlanChange.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27GoalState.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.auditLog.deleteMany({ where: { resourceType: 'okr27_period', resourceId: { in: pids } } })
  await prisma.okr27Period.deleteMany({ where: { id: { in: pids } } })
}

const kr = (title, extra = {}) => ({ title, metricType: 'NUMBER', targetValue: 10, unit: '个', weight: 50, ...extra })
const validYear = () => [{ title: `${TAG} 交付`, weight: 100, keyResults: [kr('交付功能'), kr('分享次数')] }]

describe('0.8.13 年度目标自动锁定 + 主管代填', () => {
  const U = {}
  const C = {}
  let team, yearP

  const state = uid => prisma.okr27GoalState.findUnique({ where: { periodId_ownerId: { periodId: yearP.id, ownerId: BigInt(uid) } } })
  const setState = (uid, data) => prisma.okr27GoalState.upsert({
    where: { periodId_ownerId: { periodId: yearP.id, ownerId: BigInt(uid) } },
    create: { periodId: yearP.id, ownerId: BigInt(uid), ...data }, update: data
  })
  const tick = (now, keys) => okr27YearLockTick(now, { years: [Y], userIds: keys.map(k => U[k].id) })

  before(async () => {
    U.M = await createTestUser('MANAGER', { name: `${TAG}-主管M` })
    for (const k of ['E1', 'E2', 'E3', 'E4', 'E5']) U[k] = await createTestUser('FDE_ENGINEER', { name: `${TAG}-${k}` })
    for (const k of Object.keys(U)) C[k] = api(U[k].token)
    team = await prisma.team.create({ data: { name: uniqName('b0813l甲').slice(0, 50), status: 1, leaderId: BigInt(U.M.id) } })
    for (const k of Object.keys(U)) await prisma.teamMembership.create({ data: { teamId: team.id, userId: BigInt(U[k].id) } })
    await dropYear(Y)
    await generatePeriods(Y)
    yearP = await prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'YEAR', year: Y, seq: 1 } } })
  })

  after(async () => {
    await dropYear(Y).catch(err => console.error(err))
    const users = Object.values(U)
    await prisma.auditLog.deleteMany({ where: { userId: { in: users.map(u => BigInt(u.id)) } } }).catch(() => {})
    if (team) {
      await prisma.teamMembership.deleteMany({ where: { teamId: team.id } }).catch(() => {})
      await prisma.team.delete({ where: { id: team.id } }).catch(() => {})
    }
    for (const u of users) await u.cleanup()
  })

  test('⑤ 默认锁定日 01-15 24:00: 之前不锁(提前 3 天提醒本人 + 主管一次), 之后 SUBMITTED → LOCKED(系统); 写修改记录 / 审计 / 通知; 再保存 409', async () => {
    await setState(U.E1.id, { status: 'SUBMITTED', submittedAt: at(`${Y}-01-03T02:00:00Z`), submittedBy: BigInt(U.E1.id) })
    // 01-15 24:00 前 3 天以前: 什么都不做
    let r = await tick(at(`${Y}-01-12T08:00:00+08:00`), ['E1'])
    assert.deepEqual([r.locked.length, r.reminded.length], [0, 0])
    // 01-13 02:00(到期前 3 天内): 提醒一次, 不锁
    r = await tick(at(`${Y}-01-13T02:00:00+08:00`), ['E1'])
    assert.deepEqual([r.locked.length, r.reminded.length], [0, 1])
    const soon = await prisma.notification.findMany({ where: { type: 'OKR27_GOAL_LOCK_SOON', data: JSON.stringify({ period: String(Y), ownerId: U.E1.id }) } })
    assert.deepEqual(soon.map(n => String(n.userId)).sort(), [U.E1.id, U.M.id].sort())
    assert.ok(soon.find(n => String(n.userId) === U.E1.id).title.includes(`${Y}-01-16 00:00`))
    r = await tick(at(`${Y}-01-14T02:00:00+08:00`), ['E1'])
    assert.equal(r.reminded.length, 0) // 只提醒一次
    // 01-15 23:59 还不锁; 01-16 02:00 锁
    r = await tick(at(`${Y}-01-15T23:59:00+08:00`), ['E1'])
    assert.equal(r.locked.length, 0)
    assert.equal((await state(U.E1.id)).status, 'SUBMITTED')
    r = await tick(at(`${Y}-01-16T02:00:00+08:00`), ['E1'])
    assert.deepEqual(r.locked, [{ ownerId: U.E1.id, period: String(Y), reason: 'LOCK_DATE' }])
    const st = await state(U.E1.id)
    assert.equal(st.status, 'LOCKED')
    assert.equal(st.lockedBy, null) // 系统锁
    const trail = await prisma.okrPlanAudit.findFirst({ where: { periodId: yearP.id, ownerId: BigInt(U.E1.id), action: 'GOAL_LOCK' } })
    assert.ok(trail.afterText.includes('系统') && trail.afterText.includes('01-15'), trail.afterText)
    const audit = await prisma.auditLog.findFirst({ where: { action: 'okr27.goals.autolock', resourceId: yearP.id } })
    assert.equal(audit.details.ownerId, U.E1.id)
    assert.equal(audit.details.reason, 'LOCK_DATE')
    assert.equal(await prisma.notification.count({ where: { userId: BigInt(U.E1.id), type: 'OKR27_GOAL_LOCKED' } }), 1)
    // 锁定后直接保存 409, 页面按钮变「申请变更」
    const save = await C.E1.post('/api/okr/v27/goals', { level: 'YEAR', period: String(Y), objectives: validYear() })
    assert.equal(save.status, 409)
    assert.equal(save.code, 8405)
    const v = await C.E1.get(`/api/okr/v27/goals?level=YEAR&period=${Y}`)
    assert.equal(v.data.state.status, 'LOCKED')
    assert.equal(v.data.can.edit, false)
    assert.equal(v.data.can.requestChange, true)
    // 再跑不重复锁
    r = await tick(at(`${Y}-01-17T02:00:00+08:00`), ['E1'])
    assert.equal(r.locked.length, 0)
  })

  test('⑤ 主管确认满 7 天(锁定日之前)→ LOCKED(CONFIRMED_7D); 确认才 2 天的不锁, 到 7 天前 3 天时提醒', async () => {
    const now = at(`${Y}-01-05T03:00:00+08:00`)
    await setState(U.E2.id, { status: 'CONFIRMED', submittedAt: new Date(now - 10 * DAY), confirmedAt: new Date(now - 8 * DAY), confirmedBy: BigInt(U.M.id) })
    await setState(U.E3.id, { status: 'CONFIRMED', submittedAt: new Date(now - 3 * DAY), confirmedAt: new Date(now - 2 * DAY), confirmedBy: BigInt(U.M.id) })
    let r = await tick(now, ['E2', 'E3'])
    assert.deepEqual(r.locked.map(x => [x.ownerId, x.reason]), [[U.E2.id, 'CONFIRMED_7D']])
    assert.equal((await state(U.E2.id)).status, 'LOCKED')
    assert.equal((await state(U.E3.id)).status, 'CONFIRMED')
    assert.equal(r.reminded.length, 0) // E3 到期 = 确认 + 7 天 = now + 5 天, 提醒在 now + 2 天
    r = await tick(new Date(now.getTime() + 2.5 * DAY), ['E3'])
    assert.deepEqual([r.locked.length, r.reminded.length], [0, 1])
    r = await tick(new Date(now.getTime() + 5 * DAY + 60e3), ['E3'])
    assert.deepEqual(r.locked.map(x => x.reason), ['CONFIRMED_7D'])
    const trail = await prisma.okrPlanAudit.findFirst({ where: { periodId: yearP.id, ownerId: BigInt(U.E2.id), action: 'GOAL_LOCK' } })
    assert.ok(trail.afterText.includes('确认满 7 天'), trail.afterText)
  })

  test('⑤ 把 okr27.yearLockDate 设成「昨天」(上一年 12 月 = 提前锁这一年) → 跑一次就锁; 还原后按默认 01-15', async () => {
    const release = await acquireTestLock('okr27-year-lock-date')
    const old = await prisma.appSetting.findUnique({ where: { key: YEAR_LOCK_KEY } })
    try {
      await setState(U.E4.id, { status: 'SUBMITTED', submittedAt: at(`${Y - 1}-12-10T02:00:00Z`), submittedBy: BigInt(U.E4.id) })
      const today = at(`${Y - 1}-12-21T02:30:00+08:00`)
      let r = await tick(today, ['E4'])
      assert.equal(r.locked.length, 0) // 默认 01-15, 还早
      await prisma.appSetting.upsert({ where: { key: YEAR_LOCK_KEY }, create: { key: YEAR_LOCK_KEY, value: `${Y - 1}-12-20` }, update: { value: `${Y - 1}-12-20` } })
      const v = await C.E4.get(`/api/okr/v27/goals?level=YEAR&period=${Y}`)
      assert.equal(v.data.autoLock.lockDate, `${Y - 1}-12-20`)
      r = await tick(today, ['E4'])
      assert.deepEqual(r.locked.map(x => [x.ownerId, x.reason]), [[U.E4.id, 'LOCK_DATE']])
      assert.equal((await state(U.E4.id)).status, 'LOCKED')
      const save = await C.E4.post('/api/okr/v27/goals', { level: 'YEAR', period: String(Y), objectives: validYear() })
      assert.equal(save.status, 409)
    } finally {
      if (old) await prisma.appSetting.update({ where: { key: YEAR_LOCK_KEY }, data: { value: old.value } })
      else await prisma.appSetting.deleteMany({ where: { key: YEAR_LOCK_KEY } })
      release()
    }
    const v = await C.E4.get(`/api/okr/v27/year-lock?year=${Y}`)
    if (!old) assert.equal(v.data.lockDate, `${Y}-01-15`)
  })

  test('草稿不锁; 手动跑全库的接口只给 ADMIN(工程师 / 主管 403)', async () => {
    await setState(U.E5.id, { status: 'DRAFT' })
    const r = await tick(at(`${Y}-02-01T02:00:00+08:00`), ['E5'])
    assert.equal(r.locked.length, 0)
    assert.equal((await state(U.E5.id)).status, 'DRAFT')
    for (const k of ['E5', 'M']) {
      const x = await C[k].post('/api/okr/v27/admin/year-lock-tick', {})
      assert.equal(x.status, 403)
    }
  })

  test('⑥ 主管代填: M 替 E5 提交年度目标 → 成功; submitted_by / operator = M; 修改记录操作人 = M; E5 收到代填通知', async () => {
    const r = await C.M.post('/api/okr/v27/goals/submit', { period: String(Y), objectives: validYear(), targetUserId: U.E5.id })
    assert.equal(r.status, 200, r.message)
    assert.deepEqual(r.data.onBehalfOf, { ownerId: U.E5.id, operatorId: U.M.id })
    const st = await state(U.E5.id)
    assert.equal(st.status, 'SUBMITTED')
    assert.equal(String(st.submittedBy), U.M.id)
    assert.equal(String(st.operatorId), U.M.id)
    const trail = await prisma.okrPlanAudit.findFirst({ where: { periodId: yearP.id, ownerId: BigInt(U.E5.id), action: 'GOAL_SUBMIT' } })
    assert.equal(String(trail.actorId), U.M.id)
    assert.ok(trail.afterText.includes('主管代填'))
    const n = await prisma.notification.findMany({ where: { userId: BigInt(U.E5.id), type: 'OKR27_GOAL_PROXY' } })
    assert.equal(n.length, 1)
    assert.ok(n[0].title.includes('代填'))
    const o = await prisma.okrObjective.findFirst({ where: { periodId: yearP.id, ownerId: BigInt(U.E5.id) } })
    assert.ok(o)
    // 别的团队 / 工程师不能代填
    const bad = await C.E1.post('/api/okr/v27/goals/submit', { period: String(Y), objectives: validYear(), targetUserId: U.E5.id })
    assert.equal(bad.status, 403)
  })
})
