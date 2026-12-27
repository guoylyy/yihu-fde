// 集成测试 - 0.8.10 OKR-16 新旧切换: 周 OKR 写接口按 okr27.startDate(默认 2027-01-01)拦下
//   2026 年及以前(含 2026-W53)→ 409 ARCHIVED; 2027-W01 起 → 410 WEEKLY_OKR_RETIRED(助手调用也是 410); 读照常
//
// 只打真实的 2026 / 2027 周(测试后端的 OKR27_SWITCH_BYPASS_YEARS 放行的是存量用例的远古 / 远期年份, 不含这两年)。
// 切换在落库前拦下, 不会写进真实周。按 id 拦的接口(KR / O / 评分)要一条挂在 2026 周上的 O: 用测试账号在 2026-W05 建,
// 周期是本测试建的才删。回滚开关(okr27.startDate=off)是全局设置, 不在并发的集成测试里切, 在服务层用假 db 验证。
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { createTestUser, api } from './helpers.js'
import { signToken } from '../../src/lib/auth.js'
import { weekRange } from '../../src/services/okrRules.js'
import { switchConfig } from '../../src/services/okr27Switch.js'

const plan = [{ title: 'unit-test-切换', keyResults: [{ title: '交付件数', metricType: 'NUMBER', targetValue: 2, unit: '个' }] }]

describe('0.8.10 OKR-16 周 OKR 新旧切换', () => {
  let E, A, e, a, bot
  let cycle, createdCycle = false, obj, kr

  before(async () => {
    E = await createTestUser('FDE_ENGINEER', { name: 'unit-test-b0810-切换E' })
    A = await createTestUser('ADMIN', { name: 'unit-test-b0810-切换老板' })
    e = api(E.token); a = api(A.token)
    bot = api(signToken({ type: 'internal', userId: E.id, username: E.username, role: 'FDE_ENGINEER', via: 'mcp' }))
    cycle = await prisma.okrCycle.findUnique({ where: { year_weekNo: { year: 2026, weekNo: 5 } } })
    if (!cycle) {
      const { start, end } = weekRange(2026, 5)
      cycle = await prisma.okrCycle.create({ data: { year: 2026, weekNo: 5, startDate: start, endDate: end, status: 'REVIEW' } })
      createdCycle = true
    }
    obj = await prisma.okrObjective.create({ data: { cycleId: cycle.id, ownerId: BigInt(E.id), title: 'unit-test-切换 O', weight: 100, submittedAt: new Date() } })
    kr = await prisma.okrKeyResult.create({ data: { objectiveId: obj.id, title: '交付件数', metricType: 'NUMBER', targetValue: 2, weight: 100 } })
  })

  after(async () => {
    if (obj) {
      await prisma.okrUpdate.deleteMany({ where: { objectiveId: obj.id } }).catch(() => {})
      await prisma.okrScore.deleteMany({ where: { objectiveId: obj.id } }).catch(() => {})
      await prisma.okrKeyResult.deleteMany({ where: { objectiveId: obj.id } }).catch(() => {})
      await prisma.okrObjective.delete({ where: { id: obj.id } }).catch(() => {})
    }
    if (createdCycle && cycle && !(await prisma.okrObjective.count({ where: { cycleId: cycle.id } }))) await prisma.okrCycle.delete({ where: { id: cycle.id } }).catch(() => {})
    for (const u of [E, A].filter(Boolean)) {
      await prisma.auditLog.deleteMany({ where: { userId: BigInt(u.id) } }).catch(() => {})
      await u.cleanup()
    }
  })

  test('① 2027-W01 调旧 /plan、/plan/submit → 410 WEEKLY_OKR_RETIRED; 助手调用同样 410(不是 403)', async () => {
    for (const path of ['/api/okr/plan?week=2027-W01', '/api/okr/plan/submit?week=2027-W01']) {
      const r = await e.post(path, { objectives: plan })
      assert.equal(r.status, 410, path)
      assert.equal(r.code, 8431)
      assert.equal(r.raw.error, 'WEEKLY_OKR_RETIRED')
      assert.equal(r.message, '2027 年起周 OKR 停用，请提交时间规划')
      assert.equal(r.raw.data.redirect, '/admin/okr/week')
    }
    const viaBot = await bot.post('/api/okr/plan?week=2027-W05', { objectives: plan })
    assert.equal(viaBot.status, 410)
    const copy = await e.post('/api/okr/plan/copy-from-week', { fromWeek: '2026-W50', toWeek: '2027-W02' })
    assert.equal(copy.status, 410)
    assert.equal(await prisma.okrCycle.count({ where: { year: 2027, weekNo: { in: [1, 2, 5] }, objectives: { some: { ownerId: BigInt(E.id) } } } }), 0)
  })

  test('② 2026-W50 / 2026-W53 调旧写接口 → 409 ARCHIVED; 评分 / KR 进展 / 归档也一样', async () => {
    for (const w of ['2026-W50', '2026-W53']) {
      const r = await e.post(`/api/okr/plan?week=${w}`, { objectives: plan })
      assert.equal(r.status, 409, w)
      assert.equal(r.code, 8430)
      assert.equal(r.raw.error, 'ARCHIVED')
      assert.equal(r.message, '2026 年及以前的周 OKR 已归档，只读')
    }
    const confirm = await e.post('/api/okr/plan/confirm-owner', { week: '2026-W50' })
    assert.equal(confirm.status, 409)
    const patch = await e.patch(`/api/okr/krs/${kr.id}`, { currentValue: 1 })
    assert.equal(patch.status, 409)
    const complete = await e.post(`/api/okr/krs/${kr.id}/complete`, { done: true })
    assert.equal(complete.status, 409)
    const self = await e.post('/api/okr/self-score', { objectiveId: String(obj.id), score: 80 })
    assert.equal(self.status, 409)
    const upd = await e.post(`/api/okr/objectives/${obj.id}/updates`, { content: '进展' })
    assert.equal(upd.status, 409)
    const mgr = await a.post('/api/okr/manager-score', { objectiveId: String(obj.id), score: 80 })
    assert.equal(mgr.status, 409)
    const close = await a.post('/api/okr/cycle/close-by-score', { week: '2026-W05' })
    assert.equal(close.status, 409)
    const reopen = await a.post('/api/okr/cycle/reopen', { week: '2026-W05', reason: 'x' })
    assert.equal(reopen.status, 409)
    const db = await prisma.okrKeyResult.findUnique({ where: { id: kr.id } })
    assert.equal(db.currentValue, 0, '没写进去')
    assert.equal(await prisma.okrScore.count({ where: { objectiveId: obj.id } }), 0)
  })

  test('③ 读 2026 照常: 能看到 O, 写入口全关并带 weeklySwitch; 2027 的周带 RETIRED', async () => {
    const r = await e.get('/api/okr/my?week=2026-W05')
    assert.equal(r.status, 200, r.message)
    assert.ok(r.data.objectives.some(o => o.title === 'unit-test-切换 O'))
    assert.equal(r.data.weeklySwitch.state, 'ARCHIVED')
    assert.equal(r.data.weeklySwitch.message, '2026 年及以前的周 OKR 已归档，只读')
    for (const k of ['edit', 'progress', 'selfScore', 'confirmOwner']) assert.equal(r.data.can[k], false, k)
    const next = await e.get('/api/okr/my?week=2027-W02')
    assert.equal(next.status, 200)
    assert.equal(next.data.weeklySwitch.state, 'RETIRED')
    assert.equal(next.data.can.create, false)
    const hist = await e.get('/api/okr/history?weeks=4')
    assert.equal(hist.status, 200)
  })

  test('④ 年 / 季 / 月目标的写接口不受影响(无周期的 O 不归周 OKR 管); 回滚开关 off 关闭切换', async () => {
    const goals = await e.get('/api/okr/v27/goals?level=YEAR&period=2027')
    assert.equal(goals.status, 200, goals.message)
    const fake = v => ({ appSetting: { findUnique: async () => (v == null ? null : { value: v }) } })
    assert.deepEqual(await switchConfig(fake('off')), { enabled: false, startDate: '2027-01-01' })
    assert.deepEqual(await switchConfig(fake(null)), { enabled: true, startDate: '2027-01-01' })
    assert.deepEqual(await switchConfig(fake('2027-02-01')), { enabled: true, startDate: '2027-02-01' })
  })
})
