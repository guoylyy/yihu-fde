// 集成测试 - 0.8.15 OKR 2.0 P1-b: 风险提醒(OKR-20)
//
// 测试年份: 2921–2929 里随机一年, 3 月(按周四归属的 3 月各周 MW[0..]), 「现在」一律注入(?asOf= / okr27RiskTick(now, { userIds })),
// 扫描只给本文件的人(userIds), 不碰别人。人物都在团队 T(负责人 M)里, managersOf 不会回落到真实 ADMIN。
// 规则 × 用例(命中 2 + 不命中 2):
//   ① KR_LAG           命中: E1(3 月 KR 10%)、E3(时间进度 − 22 个百分点)@ MW[2] 周一;  不命中: E2(时间进度 − 18, 只是黄)、E1 @ MW[0](本月第 1 周)
//   ② PLAN_UNSUBMITTED 命中: E4(没建)、E5(草稿)@ MW[2] 周一 19:00;                 不命中: E6(已提交)、E4 @ 周一 17:00
//   ③ UNPLANNED_HIGH   (上周 = MW[1]) 命中: E7(计划 T1, 计划外 3 / 5 = 60%)、E8(没规划, 4h 全计划外);
//                      不命中: E9(计划外 3 / 10 = 30%, 不超过)、E10(上周 0 工时)
//   ④ NO_MONTH_KR      命中: E4(没有)、E11(只有已放弃的 3 月 O)@ 3 月 1 日;      不命中: E1、E2(有 3 月 KR)
// 推送: 同一天跑两遍 → 通知表条数不变(同一人同一规则每天 1 条) + 主管 M 每天 1 条汇总; 第二天再跑 → 再推一遍。
// 免提交名单: E12 进名单 → 不扫、不推、不进团队名单(拿 okr-exempt 测试锁, 收尾还原)。
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { createTestUser, api, uniqName, acquireTestLock, deleteKrsOfObjectives } from './helpers.js'
import { generatePeriods } from '../../src/services/okr27Periods.js'
import { addDays, dbDateKey, keyToDate } from '../../src/services/okr27Rules.js'
import { timeProgress, shanghaiAt } from '../../src/services/okr27CalcRules.js'
import { parseWorkdayConfig } from '../../src/services/okr27PlanRules.js'
import { okr27RiskTick, scanRisks, RISK_TYPE, RISK_SUMMARY_TYPE } from '../../src/services/okr27Risk.js'
import { EXEMPT_KEY } from '../../src/services/okrExempt.js'

const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1))
const Y = rnd(2921, 2929)
const TAG = `unit-test-B0815r-${process.pid}`
const v27 = '/api/okr/v27'
const iso = d => d.toISOString()

async function dropYear(year, userIds) {
  const pids = (await prisma.okr27Period.findMany({ where: { year }, select: { id: true } })).map(p => p.id)
  const plans = pids.length ? (await prisma.okr27TimePlan.findMany({ where: { periodId: { in: pids } }, select: { id: true } })).map(p => p.id) : []
  if (plans.length) {
    await prisma.okr27KrLink.deleteMany({ where: { planId: { in: plans } } })
    await prisma.okr27TimePlanItem.deleteMany({ where: { planId: { in: plans } } })
    await prisma.okr27TimePlan.deleteMany({ where: { id: { in: plans } } })
  }
  if (userIds.length) {
    await prisma.okr27KrLink.deleteMany({ where: { ownerId: { in: userIds.map(BigInt) } } })
    await prisma.okr27RiskPush.deleteMany({ where: { userId: { in: userIds.map(BigInt) } } })
  }
  if (!pids.length) return
  await prisma.okr27KrSnapshot.deleteMany({ where: { periodId: { in: pids } } })
  const oids = (await prisma.okrObjective.findMany({ where: { periodId: { in: pids } }, select: { id: true } })).map(o => o.id)
  await prisma.okr27Alignment.deleteMany({ where: { objectiveId: { in: oids } } })
  await deleteKrsOfObjectives(oids)
  await prisma.okrObjective.deleteMany({ where: { id: { in: oids } } })
  await prisma.okrPlanAudit.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27GoalState.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27Period.deleteMany({ where: { id: { in: pids } } })
}

describe('0.8.15 OKR-20 风险提醒', () => {
  const U = {}
  let M, A, team, P, T1, T2, mar, MW
  let unlockExempt = null
  let exemptBefore = null
  const NAMES = ['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7', 'E8', 'E9', 'E10', 'E11', 'E12']
  const ids = () => NAMES.map(n => U[n].id)
  const per = (type, seq) => prisma.okr27Period.findUnique({ where: { type_year_seq: { type, year: Y, seq } } })
  const monday = i => dbDateKey(MW[i].startDate)
  // MW[2] 周一 19:00 / 17:00(上海)
  let AT, AT_EARLY, AT_FIRST_WEEK, AT_DAY1
  let tp // MW[2] 周一 的 3 月时间进度

  before(async () => {
    for (const n of NAMES) U[n] = await createTestUser('FDE_ENGINEER', { name: `${TAG}-${n}` })
    M = await createTestUser('MANAGER', { name: `${TAG}-主管M` })
    A = await createTestUser('ADMIN', { name: `${TAG}-管理员A` })
    team = await prisma.team.create({ data: { name: uniqName('b0815风险').slice(0, 50), status: 1, leaderId: BigInt(M.id) } })
    for (const n of NAMES) await prisma.teamMembership.create({ data: { teamId: team.id, userId: BigInt(U[n].id) } })

    await dropYear(Y, [...ids(), M.id, A.id])
    await generatePeriods(Y)
    mar = await per('MONTH', 3)
    MW = await prisma.okr27Period.findMany({ where: { type: 'WEEK', year: Y, monthOfWeek: 3 }, orderBy: { seq: 'asc' } })
    assert.ok(MW.length >= 4)
    AT = shanghaiAt(monday(2), 19)
    AT_EARLY = shanghaiAt(monday(2), 17)
    AT_FIRST_WEEK = shanghaiAt(addDays(monday(0), 1), 9)
    AT_DAY1 = shanghaiAt(`${Y}-03-01`, 9)
    const cfgRow = await prisma.appSetting.findUnique({ where: { key: 'okr27.workdays' } })
    tp = timeProgress(dbDateKey(mar.startDate), dbDateKey(mar.endDate), monday(2), parseWorkdayConfig(cfgRow?.value ?? null))
    assert.ok(tp > 0.3 && tp < 0.9, `时间进度 ${tp}`)

    // 3 月 O / KR(NUMBER 目标 100, 手填当前值决定达成率)
    const monthKr = async (u, current, { status = 'ON_TRACK' } = {}) => {
      const o = await prisma.okrObjective.create({ data: { periodId: mar.id, ownerId: BigInt(u.id), title: `${TAG} 3 月`, weight: 100, status } })
      return prisma.okrKeyResult.create({ data: { objectiveId: o.id, seq: 1, title: `${u.name.split('-').pop()} 交付`, metricType: 'NUMBER', targetValue: 100, currentValue: current, weight: 100 } })
    }
    await monthKr(U.E1, 10)
    await monthKr(U.E2, Math.round((tp - 0.18) * 100))
    await monthKr(U.E3, Math.floor((tp - 0.22) * 100))
    for (const n of ['E5', 'E6', 'E7', 'E8', 'E9', 'E10', 'E12']) await monthKr(U[n], 100)
    await monthKr(U.E11, 0, { status: 'DROPPED' })

    // 规划(本周 = MW[2]): E5 草稿, E6 已提交; 其余在 MW[2] 都提交上(只让 ② 落在 E4 / E5)
    const plan = (u, w, data = {}) => prisma.okr27TimePlan.create({ data: { userId: BigInt(u.id), periodId: w.id, availableHours: 40, status: 'SUBMITTED', submittedAt: new Date(), ...data } })
    await plan(U.E5, MW[2], { status: 'DRAFT', submittedAt: null })
    for (const n of ['E1', 'E2', 'E3', 'E6', 'E7', 'E8', 'E9', 'E10', 'E11', 'E12']) await plan(U[n], MW[2])

    // 上周(MW[1])工时: 功能 T1 在 E7 / E9 的规划里, T2 是计划外
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    P = await prisma.project.create({ data: { code: `B0815R-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('unit-test-B0815r 项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(M.id), createdBy: BigInt(M.id) } })
    T1 = await prisma.task.create({ data: { projectId: P.id, title: `${TAG} T1` } })
    T2 = await prisma.task.create({ data: { projectId: P.id, title: `${TAG} T2` } })
    const eng = async u => (await prisma.engineer.findUnique({ where: { userId: BigInt(u.id) } })).id
    const ts = async (u, day, hours, task) => prisma.timesheet.create({ data: { projectId: P.id, engineerId: await eng(u), workDate: keyToDate(addDays(monday(1), day)), hours, status: 'APPROVED', taskId: task.id, workContent: `${TAG} 工时` } })
    for (const n of ['E7', 'E9']) {
      const p = await plan(U[n], MW[1])
      await prisma.okr27TimePlanItem.create({ data: { planId: p.id, seq: 1, kind: 'TASK', taskId: T1.id, liveTaskId: T1.id, projectId: P.id, plannedHours: 4, unassignedReason: '测试条目' } })
    }
    await ts(U.E7, 0, 2, T1); await ts(U.E7, 1, 3, T2) // 3 / 5 = 60%
    await ts(U.E8, 0, 4, T2) // 没规划: 4 / 4
    await ts(U.E9, 0, 7, T1); await ts(U.E9, 1, 3, T2) // 3 / 10 = 30%, 不超过
    // E10: 上周没有工时
  })

  after(async () => {
    if (unlockExempt) {
      await prisma.appSetting.update({ where: { key: EXEMPT_KEY }, data: { value: exemptBefore ?? '[]' } }).catch(() => {})
      unlockExempt()
    }
    const all = [...NAMES.map(n => U[n]), M, A].filter(Boolean)
    await dropYear(Y, all.map(u => u.id)).catch(e => console.error(e))
    for (const u of all) {
      const e = await prisma.engineer.findUnique({ where: { userId: BigInt(u.id) } }).catch(() => null)
      if (e) await prisma.timesheet.deleteMany({ where: { engineerId: e.id } }).catch(() => {})
    }
    if (P) {
      await prisma.task.deleteMany({ where: { projectId: P.id } }).catch(() => {})
      await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    }
    await prisma.auditLog.deleteMany({ where: { userId: { in: all.map(u => BigInt(u.id)) } } }).catch(() => {})
    if (team) {
      await prisma.teamMembership.deleteMany({ where: { teamId: team.id } }).catch(() => {})
      await prisma.team.delete({ where: { id: team.id } }).catch(() => {})
    }
    for (const u of all) await u.cleanup()
  })

  const hits = async (now, rule) => {
    const r = await scanRisks({ now, userIds: ids() })
    const out = new Set()
    for (const [uid, v] of r.byUser) if (v.items.some(i => i.rule === rule)) out.add(NAMES.find(n => U[n].id === uid))
    return out
  }

  test('① 月度 KR 落后: 命中 E1(10%)/ E3(−22pp); 不命中 E2(−18pp)与本月第 1 周的 E1', async () => {
    const h = await hits(AT, 'KR_LAG')
    assert.ok(h.has('E1') && h.has('E3'), [...h].join(','))
    assert.ok(!h.has('E2'))
    const first = await hits(AT_FIRST_WEEK, 'KR_LAG')
    assert.ok(!first.has('E1'), '本月第 1 周不算落后')
    // 页面文案 + 去处理链接(实时接口, ?asOf=)
    const r = await api(U.E1.token).get(`${v27}/risk?asOf=${encodeURIComponent(iso(AT))}`)
    assert.equal(r.status, 200)
    const it = r.data.items.find(i => i.rule === 'KR_LAG')
    assert.ok(it, JSON.stringify(r.data.items))
    assert.equal(it.level, 'red')
    assert.equal(it.message, `3 月 KR“E1 交付”落后：10% / 时间 ${Math.round(tp * 100)}%`)
    assert.equal(it.link, `/admin/okr/tree?year=${Y}`)
  })

  test('② 本周规划未提交: 周一 19:00 命中 E4(没建)/ E5(草稿); 不命中 E6(已提交)与 17:00 的 E4', async () => {
    const h = await hits(AT, 'PLAN_UNSUBMITTED')
    assert.ok(h.has('E4') && h.has('E5'))
    assert.ok(!h.has('E6'))
    assert.ok(!(await hits(AT_EARLY, 'PLAN_UNSUBMITTED')).has('E4'), '18:00 前不算')
    // 处理掉(提交)后下次扫描自动消失
    const p = await prisma.okr27TimePlan.findFirst({ where: { userId: BigInt(U.E5.id), periodId: MW[2].id } })
    await prisma.okr27TimePlan.update({ where: { id: p.id }, data: { status: 'SUBMITTED', submittedAt: new Date() } })
    assert.ok(!(await hits(AT, 'PLAN_UNSUBMITTED')).has('E5'), '提交后消失')
    await prisma.okr27TimePlan.update({ where: { id: p.id }, data: { status: 'DRAFT', submittedAt: null } })
  })

  test('③ 上周计划外 > 30%: 命中 E7(60%)/ E8(没规划 100%); 不命中 E9(正好 30%)/ E10(0 工时)', async () => {
    const r = await scanRisks({ now: AT, userIds: ids() })
    const of = n => r.byUser.get(U[n].id).items.find(i => i.rule === 'UNPLANNED_HIGH')
    assert.ok(of('E7') && of('E8'))
    assert.ok(!of('E9') && !of('E10'))
    assert.equal(of('E7').data.unplannedHours, 3)
    assert.equal(of('E7').data.totalHours, 5)
    assert.equal(of('E7').level, 'yellow')
    assert.match(of('E7').message, /计划外工时 3h，占实际 5h 的 60%/)
    // 已结算的周用结算快照(补录不改): E9 快照 6 / 10 → 命中
    const p = await prisma.okr27TimePlan.findFirst({ where: { userId: BigInt(U.E9.id), periodId: MW[1].id } })
    await prisma.okr27TimePlan.update({ where: { id: p.id }, data: { status: 'SETTLED', settledAt: new Date(), settleSnapshot: { items: [], total: 10, unplanned: { hours: 6, ratio: 0.6 } } } })
    assert.ok((await hits(AT, 'UNPLANNED_HIGH')).has('E9'))
    await prisma.okr27TimePlan.update({ where: { id: p.id }, data: { status: 'SUBMITTED', settledAt: null, settleSnapshot: null } })
  })

  test('④ 当月没有月度 KR: 3 月 1 日命中 E4(没有)/ E11(只有放弃的 O); 不命中 E1 / E2', async () => {
    const h = await hits(AT_DAY1, 'NO_MONTH_KR')
    assert.ok(h.has('E4') && h.has('E11'))
    assert.ok(!h.has('E1') && !h.has('E2'))
    const r = await api(U.E4.token).get(`${v27}/risk?asOf=${Y}-03-01`)
    const it = r.data.items.find(i => i.rule === 'NO_MONTH_KR')
    assert.equal(it.message, '3 月还没有月度 KR，周规划无法挂月度目标')
    assert.equal(it.link, `/admin/okr/goals?level=MONTH&period=${Y}-03`)
  })

  test('推送: 同一天跑两遍通知条数不变(同人同规则 1 条)、主管 1 条汇总; 第二天再推一次', async () => {
    const count = (u, type) => prisma.notification.count({ where: { userId: BigInt(u.id), type } })
    const r1 = await okr27RiskTick(AT, { userIds: ids() })
    assert.ok(r1.pushed > 0 && r1.summaries === 1, JSON.stringify(r1))
    const n4 = await count(U.E4, RISK_TYPE)
    assert.equal(n4, 2, 'E4: 规划未提交 + 没有月度 KR 各一条')
    assert.equal(await count(U.E1, RISK_TYPE), 1)
    assert.equal(await count(U.E6, RISK_TYPE), 0, 'E6 没有风险')
    assert.equal(await count(M, RISK_SUMMARY_TYPE), 1)
    const r2 = await okr27RiskTick(new Date(AT.getTime() + 3600e3), { userIds: ids() })
    assert.equal(r2.pushed, 0)
    assert.equal(r2.skipped, r1.pushed)
    assert.equal(await count(U.E4, RISK_TYPE), 2, '同一天第二遍不重发')
    assert.equal(await count(M, RISK_SUMMARY_TYPE), 1)
    assert.equal(await prisma.okr27RiskPush.count({ where: { userId: BigInt(U.E4.id) } }), 2)
    const n = await prisma.notification.findFirst({ where: { userId: BigInt(M.id), type: RISK_SUMMARY_TYPE } })
    assert.match(n.title, /^团队 OKR 风险 \d+ 项（\d+ 人）$/)
    assert.match(n.body, /② 本周时间规划未提交：.*E4/)
    // 第二天(周二 09:00)再扫: 还没处理的照样再推一次
    await okr27RiskTick(shanghaiAt(addDays(monday(2), 1), 9), { userIds: ids() })
    assert.equal(await count(U.E4, RISK_TYPE), 4)
    assert.equal(await count(M, RISK_SUMMARY_TYPE), 2)
  })

  test('团队风险: 主管按规则分组; 工程师 403; ADMIN 按团队筛', async () => {
    const r = await api(M.token).get(`${v27}/team/risk?asOf=${encodeURIComponent(iso(AT))}`)
    assert.equal(r.status, 200)
    const g = Object.fromEntries(r.data.groups.map(x => [x.rule, x]))
    assert.deepEqual(r.data.groups.map(x => x.no), [1, 2, 3, 4])
    const names = rule => g[rule].people.map(p => p.user.name.split('-').pop()).sort()
    assert.deepEqual(names('PLAN_UNSUBMITTED'), ['E4', 'E5'])
    assert.ok(names('KR_LAG').includes('E1') && names('KR_LAG').includes('E3'))
    assert.deepEqual(names('UNPLANNED_HIGH'), ['E7', 'E8'])
    assert.equal(r.data.total, r.data.groups.reduce((s, x) => s + x.count, 0))
    const e = await api(U.E1.token).get(`${v27}/team/risk?asOf=${encodeURIComponent(iso(AT))}`)
    assert.equal(e.status, 403)
    assert.equal(e.code, 8432)
    const a = await api(A.token).get(`${v27}/team/risk?team=${team.id}&asOf=${encodeURIComponent(iso(AT))}`)
    assert.equal(a.status, 200)
    // ADMIN 筛这个团队 = 主管看到的 + 负责人 M 自己(主管看不到自己)
    const others = a.data.groups.flatMap(gr => gr.people.filter(p => p.user.id !== M.id).map(p => `${gr.rule}:${p.user.id}`)).sort()
    const mine = r.data.groups.flatMap(gr => gr.people.map(p => `${gr.rule}:${p.user.id}`)).sort()
    assert.deepEqual(others, mine)
  })

  test('免提交名单: 不扫、不推、不进团队名单', async () => {
    unlockExempt = await acquireTestLock('okr-exempt')
    const row = await prisma.appSetting.findUnique({ where: { key: EXEMPT_KEY } })
    exemptBefore = row?.value ?? null
    const list = (() => { try { return JSON.parse(row?.value || '[]').map(String) } catch { return [] } })()
    await prisma.appSetting.upsert({ where: { key: EXEMPT_KEY }, update: { value: JSON.stringify([...list, U.E12.id, U.E4.id]) }, create: { key: EXEMPT_KEY, value: JSON.stringify([U.E12.id, U.E4.id]) } })
    try {
      const before = await prisma.notification.count({ where: { userId: BigInt(U.E4.id), type: RISK_TYPE } })
      const r = await okr27RiskTick(shanghaiAt(addDays(monday(2), 2), 9), { userIds: ids() })
      assert.equal(r.scanned, NAMES.length - 2)
      assert.equal(await prisma.notification.count({ where: { userId: BigInt(U.E4.id), type: RISK_TYPE } }), before, 'E4 进名单后不再推')
      // 只数风险提醒自己的两种通知: 全量并发跑时别的文件的群发提醒(按全体在职用户发)也可能落到 E12 头上(0.8.17 / 0.8.18 各撞到一次)
      assert.equal(await prisma.notification.count({ where: { userId: BigInt(U.E12.id), type: { in: [RISK_TYPE, RISK_SUMMARY_TYPE] } } }), 0)
      const mine = await api(U.E4.token).get(`${v27}/risk?asOf=${encodeURIComponent(iso(AT))}`)
      assert.equal(mine.data.exempt, true)
      assert.equal(mine.data.items.length, 0)
      const t = await api(M.token).get(`${v27}/team/risk?asOf=${encodeURIComponent(iso(AT))}`)
      assert.ok(!t.data.groups.some(gr => gr.people.some(p => p.user.id === U.E4.id)), '团队名单里没有 E4')
    } finally {
      if (exemptBefore === null) await prisma.appSetting.update({ where: { key: EXEMPT_KEY }, data: { value: JSON.stringify(list) } })
      else await prisma.appSetting.update({ where: { key: EXEMPT_KEY }, data: { value: exemptBefore } })
      unlockExempt()
      unlockExempt = null
    }
  })
})
