// 0.8.18: 后端全量测试里 okr-v5 偶发 500 的两处 MySQL 死锁回归(InnoDB LATEST DETECTED DEADLOCK 现场各抓到一次)
//
// 一、删 KR 不许锁到别人的 KR(POST /krs/:id/complete 500)
// 现场(InnoDB LATEST DETECTED DEADLOCK): 别的测试文件清理时 DELETE FROM okr_key_results WHERE objective_id IN (...)
// 走了全表扫描, 正在 completeKr 的事务(先 X 锁自己的 KR, 再插 okr_updates)与它互等, 被 InnoDB 回滚 → P2034 → 500。
// 这里把同样的时序固定下来: 事务里先改 K2, 另一连接用 deleteKeyResultsById 删 O1 的 60 条 KR, 事务再插 K2 的进展。
// 删的行占全表大头, 单条 DELETE ... IN 也会走全表扫描(实测同样死锁), 逐条主键删则不碰 K2。
// 二、两人同时保存周计划并挂项目(POST /plan 500)
// replaceObjectiveProjects 先按 objective_id 删关联再插。REPEATABLE READ 下两个还没有关联的 O 都在唯一索引尾部,
// 删除各在 supremum 上持一把 X 间隙锁(彼此兼容), 随后各自插入互等 → 一个被回滚。writePlan 的事务改成 READ COMMITTED(PLAN_TX)。
// 测试年份: 2998 W07(只本文件用)
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { deleteKeyResultsById } from '../../src/lib/okrKrDelete.js'
import { replaceObjectiveProjects } from '../../src/services/okrObjectiveProjects.js'
import { PLAN_TX } from '../../src/services/okr.js'
import { createTestUser, uniqName } from './helpers.js'

const YEAR = 2998
const WEEK = 7
const sleep = ms => new Promise(r => setTimeout(r, ms))

async function dropCycle() {
  const c = await prisma.okrCycle.findUnique({ where: { year_weekNo: { year: YEAR, weekNo: WEEK } } })
  if (!c) return
  const oids = (await prisma.okrObjective.findMany({ where: { cycleId: c.id }, select: { id: true } })).map(o => o.id)
  await prisma.okrUpdate.deleteMany({ where: { OR: [{ cycleId: c.id }, { objectiveId: { in: oids } }] } })
  const kids = (await prisma.okrKeyResult.findMany({ where: { objectiveId: { in: oids } }, select: { id: true } })).map(k => k.id)
  await deleteKeyResultsById(prisma, kids)
  await prisma.okrObjective.deleteMany({ where: { id: { in: oids } } })
  await prisma.okrCycle.delete({ where: { id: c.id } })
}

describe('0.8.18 删 KR 按主键逐条删, 不与进行中的 completeKr 事务死锁', () => {
  let U, cycle, o1, o2, k2

  before(async () => {
    await dropCycle()
    U = await createTestUser('FDE_ENGINEER')
    cycle = await prisma.okrCycle.create({
      data: { year: YEAR, weekNo: WEEK, startDate: new Date('2998-02-11T16:00:00Z'), endDate: new Date('2998-02-18T15:59:59.999Z'), status: 'IN_PROGRESS' }
    })
    o1 = await prisma.okrObjective.create({ data: { cycleId: cycle.id, ownerId: BigInt(U.id), title: 'unit-test-krlock O1(被清理)' } })
    await prisma.okrKeyResult.createMany({ data: Array.from({ length: 60 }, (_, i) => ({ objectiveId: o1.id, title: `unit-test-krlock K1-${i + 1}`, seq: i + 1 })) })
    o2 = await prisma.okrObjective.create({ data: { cycleId: cycle.id, ownerId: BigInt(U.id), title: 'unit-test-krlock O2(正在完成)' } })
    k2 = await prisma.okrKeyResult.create({ data: { objectiveId: o2.id, title: 'unit-test-krlock K2', metricType: 'BINARY', seq: 1 } })
  })

  after(async () => {
    await dropCycle()
    await U?.cleanup?.()
  })

  test('完成 K2 的事务进行中, 删 O1 的 60 条 KR: 事务正常提交, KR 全部删掉', async () => {
    let deleted = null
    let delErr = null
    await prisma.$transaction(async (tx) => {
      // 与 applyKrChange 同序: 先改 KR(持 X 锁), 再插进展, 再改 O 状态
      await tx.okrKeyResult.update({ where: { id: k2.id }, data: { currentValue: 1, status: 'DONE' } })
      const ids = (await prisma.okrKeyResult.findMany({ where: { objectiveId: o1.id }, select: { id: true } })).map(k => k.id)
      const del = deleteKeyResultsById(prisma, ids).then(n => { deleted = n }, e => { delErr = e })
      await sleep(300)
      await tx.okrUpdate.create({
        data: {
          cycleId: cycle.id, objectiveId: o2.id, krId: k2.id, date: new Date(), kind: 'MIDWEEK', content: 'unit-test-krlock',
          valueBefore: 0, valueAfter: 1, statusAfter: 'DONE', source: 'MANUAL', createdBy: BigInt(U.id)
        }
      })
      await tx.okrObjective.update({ where: { id: o2.id }, data: { status: 'DONE' } })
      return del
    }, { timeout: 20000 })
    assert.equal(delErr, null)
    assert.equal(deleted, 60)
    assert.equal(await prisma.okrKeyResult.count({ where: { objectiveId: o1.id } }), 0)
    const k = await prisma.okrKeyResult.findUnique({ where: { id: k2.id } })
    assert.equal(k.status, 'DONE')
    assert.equal(await prisma.okrUpdate.count({ where: { krId: k2.id } }), 1)
  })
})

describe('0.8.18 两人同时保存周计划挂项目: writePlan 事务(PLAN_TX)下关联表先删后插不死锁', () => {
  let U, V, cycle, customer, project
  const oids = []

  before(async () => {
    U = await createTestUser('FDE_ENGINEER')
    V = await createTestUser('FDE_ENGINEER')
    cycle = await prisma.okrCycle.findUnique({ where: { year_weekNo: { year: YEAR, weekNo: WEEK } } }) ||
      await prisma.okrCycle.create({ data: { year: YEAR, weekNo: WEEK, startDate: new Date('2998-02-11T16:00:00Z'), endDate: new Date('2998-02-18T15:59:59.999Z'), status: 'IN_PROGRESS' } })
    // 借最老的客户建自己的项目(别的文件会建删客户, 借最新的会撞)
    customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    project = await prisma.project.create({
      data: { code: `KRLOCK-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('krlock 项目'), customerId: customer.id, status: 'IN_PROGRESS', createdBy: BigInt(U.id) }
    })
  })

  after(async () => {
    await prisma.okrObjectiveProject.deleteMany({ where: { objectiveId: { in: oids } } })
    if (project) await prisma.project.delete({ where: { id: project.id } }).catch(() => {})
    await dropCycle()
    await U?.cleanup?.()
    await V?.cleanup?.()
  })

  test('两个刚建的 O 同时替换关联: 两个事务都提交, 各留一条关联', async () => {
    const save = (who) => prisma.$transaction(async (tx) => {
      const o = await tx.okrObjective.create({ data: { cycleId: cycle.id, ownerId: BigInt(who.id), title: `unit-test-krlock 挂项目 ${who.id}` } })
      oids.push(o.id)
      // 先删后插之间停一下, 让两边都先拿到删除时的锁再插, 时序与现场一致
      await tx.okrObjectiveProject.deleteMany({ where: { objectiveId: o.id } })
      await sleep(300)
      await replaceObjectiveProjects(tx, o.id, [String(project.id)], who.id)
      return o.id
    }, PLAN_TX)
    const rs = await Promise.allSettled([save(U), save(V)])
    assert.deepEqual(rs.map(r => r.status === 'fulfilled' ? 'ok' : `${r.reason?.code} ${r.reason?.message}`), ['ok', 'ok'])
    for (const r of rs) assert.equal(await prisma.okrObjectiveProject.count({ where: { objectiveId: r.value } }), 1)
  })
})
