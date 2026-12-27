// 集成测试 - 0.8.16 OKR 2.0 P2: 目标与规划模板(OKR-24)
//
// 测试年份: 2881–2889 里随机一年 Y(周期现建, 收尾 dropYear)。
//   员工 E / E2、管理员 A。A 建公共年度目标模板, E 建自己的周规划模板。
//   套用 = 页面把模板内容追加进草稿(不覆盖已有), 再走原来的保存接口 —— 这里按页面的做法拼出草稿, 存进去再读回来比对。
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { createTestUser, api, uniqName } from './helpers.js'
import { generatePeriods } from '../../src/services/okr27Periods.js'

const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1))
const Y = rnd(2881, 2889)
const WEEK = `${Y}-W06`
const TAG = `unit-test-B0816t-${process.pid}`
const v27 = '/api/okr/v27'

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
  const oids = (await prisma.okrObjective.findMany({ where: { periodId: { in: pids } }, select: { id: true } })).map(o => o.id)
  await prisma.okrKeyResult.deleteMany({ where: { objectiveId: { in: oids } } })
  await prisma.okrObjective.deleteMany({ where: { id: { in: oids } } })
  await prisma.okrPlanAudit.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27GoalState.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27Period.deleteMany({ where: { id: { in: pids } } })
}

const yearTpl = {
  objectives: [{ title: `${TAG} 交付能力`, weight: 50, keyResults: [
    { title: '全年投入工时', metricType: 'AUTO_HOURS', targetValue: 1000, unit: 'h', weight: 40 },
    { title: '验收功能', metricType: 'AUTO_FEATURES', targetValue: 50, unit: '个', weight: 30 },
    { title: '客户满意度', metricType: 'NUMBER', targetValue: 4.5, unit: '分', weight: 20 },
    { title: '经验文章', metricType: 'NUMBER', targetValue: 12, unit: '篇', weight: 10 }
  ] }]
}
const weekTpl = { items: [{ workCategory: 'MEETING', plannedHours: 2, expectedOutput: '周例会' }, { workCategory: 'ROUTINE', plannedHours: 1, expectedOutput: '写周报' }] }

describe('0.8.16 OKR-24 目标与规划模板', () => {
  let E, E2, A
  let e, e2, a
  const ids = []

  before(async () => {
    E = await createTestUser('FDE_ENGINEER', { name: `${TAG}-员工` })
    E2 = await createTestUser('FDE_ENGINEER', { name: `${TAG}-同事` })
    A = await createTestUser('ADMIN', { name: `${TAG}-管理员` })
    e = api(E.token); e2 = api(E2.token); a = api(A.token)
    await dropYear(Y, [E.id, E2.id])
    await generatePeriods(Y)
  })

  after(async () => {
    const users = [E, E2, A].filter(Boolean)
    await prisma.okrTemplate.deleteMany({ where: { userId: { in: users.map(u => BigInt(u.id)) } } }).catch(() => {})
    await dropYear(Y, users.map(u => u.id)).catch(err => console.error(err))
    await prisma.auditLog.deleteMany({ where: { userId: { in: users.map(u => BigInt(u.id)) } } }).catch(() => {})
    for (const u of users) await u.cleanup()
  })

  test('① 维护与可见: ADMIN 建公共年度模板, 员工建自己的周规划模板; 列表 = 内置 + 公共 + 我的(看不到别人的私有); 老的周 OKR 模板不受影响', async () => {
    const pub = await a.post(`${v27}/templates`, { kind: 'YEAR_GOAL', name: `${TAG} FDE 工程师`, roleTag: 'FDE 工程师', isPublic: true, content: yearTpl })
    assert.equal(pub.status, 200, pub.message)
    assert.equal(pub.data.isPublic, true)
    assert.deepEqual(pub.data.counts, { objectives: 1, krs: 4 })
    ids.push(pub.data.id)
    const mine = await e.post(`${v27}/templates`, { kind: 'WEEK_PLAN', name: `${TAG} 固定事务`, content: weekTpl })
    assert.equal(mine.status, 200, mine.message)
    assert.deepEqual(mine.data.counts, { items: 2, hours: 3 })
    ids.push(mine.data.id)
    const other = await e2.post(`${v27}/templates`, { kind: 'WEEK_PLAN', name: `${TAG} 同事私有`, content: weekTpl })
    assert.equal(other.status, 200, other.message)
    ids.push(other.data.id)

    const yl = await e.get(`${v27}/templates?kind=YEAR_GOAL`)
    assert.equal(yl.status, 200)
    assert.ok(yl.data.templates.some(t => t.id === pub.data.id && t.isPublic && !t.can.edit), '员工能看能套用公共模板, 不能改')
    assert.ok(yl.data.templates.some(t => t.builtin && t.roleTag === '项目经理'), '内置岗位模板')
    const wl = await e.get(`${v27}/templates?kind=WEEK_PLAN`)
    const names = wl.data.templates.map(t => t.name)
    assert.ok(names.includes(`${TAG} 固定事务`))
    assert.ok(!names.includes(`${TAG} 同事私有`), '看不到别人的私有模板')
    assert.ok(wl.data.templates.find(t => t.id === mine.data.id).can.edit)
    // 老的周 OKR 模板接口只列 WEEKLY_OKR
    const legacy = await e.get('/api/okr/templates')
    assert.equal(legacy.status, 200)
    assert.ok(!legacy.data.some(t => t.id === mine.data.id))
    // 格式校验
    const bad = await e.post(`${v27}/templates`, { kind: 'WEEK_PLAN', name: 'x', content: { items: [{ workCategory: 'MEETING', plannedHours: 0.3 }] } })
    assert.equal(bad.status, 422)
    assert.equal(bad.raw.error, 'TEMPLATE_INVALID')
  })

  test('② 套用年度模板: 追加进草稿, 不覆盖已有 O; 存草稿后读回 = 已有 O + 模板 O(4 条 KR 一致)', async () => {
    const tpl = (await e.get(`${v27}/templates/${ids[0]}`)).data
    const existing = { title: `${TAG} 已有 O`, weight: 50, keyResults: [
      { title: '已有 KR1', metricType: 'NUMBER', targetValue: 3, unit: '个', weight: 50 },
      { title: '已有 KR2', metricType: 'NUMBER', targetValue: 2, unit: '个', weight: 50 }
    ] }
    const draft = [existing, ...tpl.content.objectives.map(o => ({ ...o, keyResults: o.keyResults.map(k => ({ ...k })) }))]
    const r = await e.post(`${v27}/goals`, { level: 'YEAR', period: String(Y), objectives: draft })
    assert.equal(r.status, 200, r.message)
    const back = (await e.get(`${v27}/goals?level=YEAR&period=${Y}`)).data.objectives
    assert.equal(back.length, 2)
    assert.equal(back[0].title, existing.title, '已有的 O 还在第一位')
    const got = back[1]
    assert.equal(got.title, yearTpl.objectives[0].title)
    assert.deepEqual(got.keyResults.map(k => [k.title, k.metricType, Number(k.targetValue), k.unit, Number(k.weight)]),
      yearTpl.objectives[0].keyResults.map(k => [k.title, k.metricType, k.targetValue, k.unit, k.weight]))
  })

  test('③ 套用周规划模板: 已有条目保留, 追加 2 条事务(例会 2h / 周报 1h), 读回一致', async () => {
    const tpl = (await e.get(`${v27}/templates/${ids[1]}`)).data
    const base = [{ kind: 'CHORE', workCategory: 'TRAINING', plannedHours: 4, unassignedReason: '学习培训', expectedOutput: '已有条目' }]
    const r0 = await e.put(`${v27}/time-plan?week=${WEEK}`, { items: base })
    assert.equal(r0.status, 200, r0.message)
    const items = [...r0.data.items.map(it => ({ id: it.id, kind: it.kind, workCategory: it.workCategory, plannedHours: it.plannedHours, unassignedReason: it.unassignedReason, expectedOutput: it.expectedOutput })),
      ...tpl.content.items.map(it => ({ kind: 'CHORE', ...it }))]
    const r = await e.put(`${v27}/time-plan?week=${WEEK}`, { items })
    assert.equal(r.status, 200, r.message)
    assert.deepEqual(r.data.items.map(it => [it.workCategory, Number(it.plannedHours), it.expectedOutput]),
      [['TRAINING', 4, '已有条目'], ['MEETING', 2, '周例会'], ['ROUTINE', 1, '写周报']])
  })

  test('④ 反例: 员工改 / 删别人的模板 403, 改公共模板 403, 建公共模板 403, 改内置模板 403; ADMIN 能改公共的', async () => {
    const [pubId, mineId, otherId] = ids
    assert.equal((await e.put(`${v27}/templates/${otherId}`, { name: '偷改' })).status, 403)
    assert.equal((await e.del(`${v27}/templates/${otherId}`)).status, 403)
    const pubEdit = await e.put(`${v27}/templates/${pubId}`, { name: '偷改公共' })
    assert.equal(pubEdit.status, 403)
    assert.equal(pubEdit.raw.error, 'TEMPLATE_FORBIDDEN')
    assert.equal((await e.post(`${v27}/templates`, { kind: 'WEEK_PLAN', name: 'x', isPublic: true, content: weekTpl })).status, 403)
    assert.equal((await e.put(`${v27}/templates/builtin-fde`, { name: 'x' })).status, 403)
    assert.equal((await e.get(`${v27}/templates/${otherId}`)).status, 404, '别人的私有模板看不到')
    const ok1 = await e.put(`${v27}/templates/${mineId}`, { name: `${TAG} 固定事务 v2` })
    assert.equal(ok1.status, 200)
    const ok2 = await a.put(`${v27}/templates/${pubId}`, { roleTag: 'FDE' })
    assert.equal(ok2.status, 200)
    assert.equal(ok2.data.roleTag, 'FDE')
    const name = (await prisma.okrTemplate.findUnique({ where: { id: BigInt(otherId) } })).name
    assert.equal(name, `${TAG} 同事私有`, '别人的模板没被改')
    assert.equal((await e.del(`${v27}/templates/${mineId}`)).status, 200)
  })
})
