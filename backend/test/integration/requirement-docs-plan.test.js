// 0.7.0 P2-a 功能清单排序 / 粗排计划 / 完成率口径  /api/fde/requirement-docs/:id/functions/...
// 规则: ① reorder 的 ids 必须恰好等于该文档当前全部功能(多 / 少 / 重复 / 别的文档的 → 422), 顺序落 sort_order 从 0 递增
//       ② 新确认入库的功能排在已有功能后面, 不打乱已排好的顺序; 重新确认不带 planBucket 时不清掉已设的计划
//       ③ plan: 粗排三档或具体日期二选一, 设一个清另一个; 只在 DRAFT / REJECTED / APPROVED 下能改(评审中 / LEGACY → 409)
//       ④ 完成率 = 完成(DONE|VERIFIED|ARCHIVED) / 全部功能 ⑤ 设成「本周」后周视图计划数 +1 ⑥ 写 audit; 数据范围外 404
// 自建两个项目 + 四个账号, after 里全删
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { createDoc } from '../../src/services/requirementDocs.js'
import { api, createTestUser, uniqName, reqdocMd, TIMELINE } from './helpers.js'

const R = '/api/fde/requirement-docs'

describe('需求文档 P2-a 功能排序 / 粗排计划', () => {
  let PM, BOSS, ENG, OUT, P, P2, doc, otherDoc
  let pm, boss
  const ids = {}          // itemNo → id(string)

  const fnOrder = async (id = doc.id) => (await pm.get(`${R}/${id}/functions`)).data.list.map(f => f.itemNo)
  const reorder = (list, as = pm, id = doc.id) => as.patch(`${R}/${id}/functions/reorder`, { ids: list })
  const plan = (taskId, body, as = pm, id = doc.id) => as.patch(`${R}/${id}/functions/${taskId}/plan`, body)

  before(async () => {
    ;[PM, BOSS, ENG, OUT] = await Promise.all([
      createTestUser('MANAGER', { name: uniqName('排序经理') }),
      createTestUser('ADMIN', { name: uniqName('排序老板') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('排序工程师') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('局外工程师') })
    ])
    pm = api(PM.token)
    boss = api(BOSS.token)
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(customer, '库里至少要有一个客户')
    const mk = tag => prisma.project.create({
      data: { code: `UT-RP${tag}-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName(`排序项目${tag}`), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
    P = await mk('A'); P2 = await mk('B')
    const eng = await prisma.engineer.findUnique({ where: { userId: BigInt(ENG.id) } })
    await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(ENG.id), engineerId: eng.id, roleInProject: 'DEV' } })

    const c = await pm.post(R, { ...TIMELINE, projectId: String(P.id), title: uniqName('排序RD'), contentMd: reqdocMd('排序RD'), docType: 'MD' })
    assert.equal(c.status, 200, c.message)
    doc = c.data
    const cf = await pm.post(`${R}/${doc.id}/functions/confirm`, {
      items: ['F-01', 'F-02', 'F-03', 'F-04'].map(no => ({ itemNo: no, name: `功能${no}`, interaction: '点开弹窗' }))
    })
    assert.equal(cf.status, 200, cf.message)
    for (const f of cf.data.functions) ids[f.itemNo] = String(f.id)

    const c2 = await pm.post(R, { ...TIMELINE, projectId: String(P.id), title: uniqName('另一份RD'), contentMd: reqdocMd('另一份'), docType: 'MD' })
    otherDoc = c2.data
    const cf2 = await pm.post(`${R}/${otherDoc.id}/functions/confirm`, { items: [{ itemNo: 'X-01', name: '别的文档的功能', interaction: '点开弹窗' }] })
    ids['X-01'] = String(cf2.data.functions[0].id)
  })

  after(async () => {
    const pids = [P, P2].filter(Boolean).map(p => p.id)
    const docs = await prisma.requirementDoc.findMany({ where: { projectId: { in: pids } }, select: { id: true } })
    const tasks = await prisma.task.findMany({ where: { projectId: { in: pids } }, select: { id: true } })
    await prisma.auditLog.deleteMany({ where: { resourceType: 'requirement_doc', resourceId: { in: docs.map(d => d.id) } } })
    await prisma.deliveryLog.deleteMany({ where: { functionId: { in: tasks.map(t => t.id) } } })
    await prisma.activity.deleteMany({ where: { entity: 'task', entityId: { in: tasks.map(t => t.id) } } }).catch(() => {})
    await prisma.task.deleteMany({ where: { projectId: { in: pids } } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: docs.map(d => d.id) } } })
    await prisma.requirementDoc.deleteMany({ where: { projectId: { in: pids } } })
    await prisma.projectMember.deleteMany({ where: { projectId: { in: pids } } })
    for (const id of pids) await prisma.project.delete({ where: { id } }).catch(() => {})
    for (const u of [PM, BOSS, ENG, OUT].filter(Boolean)) await u.cleanup()
  })

  test('① reorder: 新顺序落 sort_order(0 递增), 刷新后保持, 不动 updated_at; 写 audit', async () => {
    assert.deepEqual(await fnOrder(), ['F-01', 'F-02', 'F-03', 'F-04'])
    const before = await prisma.task.findMany({ where: { requirementDocId: BigInt(doc.id) }, select: { id: true, updatedAt: true } })
    const r = await reorder([ids['F-03'], ids['F-01'], ids['F-04'], ids['F-02']])
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.changed, true)
    assert.deepEqual(r.data.list.map(f => f.itemNo), ['F-03', 'F-01', 'F-04', 'F-02'])
    assert.deepEqual(r.data.list.map(f => f.sortOrder), [0, 1, 2, 3])
    // 刷新(重新 GET 详情 / 功能清单)顺序不变
    assert.deepEqual(await fnOrder(), ['F-03', 'F-01', 'F-04', 'F-02'])
    assert.deepEqual((await pm.get(`${R}/${doc.id}`)).data.functions.map(f => f.itemNo), ['F-03', 'F-01', 'F-04', 'F-02'])
    const after = await prisma.task.findMany({ where: { requirementDocId: BigInt(doc.id) }, select: { id: true, updatedAt: true } })
    const upd = new Map(before.map(t => [String(t.id), +t.updatedAt]))
    for (const t of after) assert.equal(+t.updatedAt, upd.get(String(t.id)), '排序不是内容修改, 不动 updated_at')

    const audit = await prisma.auditLog.findFirst({ where: { action: 'REQDOC_FUNCTIONS_REORDER', resourceType: 'requirement_doc', resourceId: BigInt(doc.id) }, orderBy: { id: 'desc' } })
    assert.ok(audit, '排序写 audit')
    const det = typeof audit.details === 'string' ? JSON.parse(audit.details) : audit.details
    assert.deepEqual(det.after, [ids['F-03'], ids['F-01'], ids['F-04'], ids['F-02']])

    // 同顺序再提交: 200, changed=false, 不再写 audit
    const n = await prisma.auditLog.count({ where: { action: 'REQDOC_FUNCTIONS_REORDER', resourceId: BigInt(doc.id) } })
    const same = await reorder([ids['F-03'], ids['F-01'], ids['F-04'], ids['F-02']])
    assert.equal(same.status, 200)
    assert.equal(same.data.changed, false)
    assert.equal(await prisma.auditLog.count({ where: { action: 'REQDOC_FUNCTIONS_REORDER', resourceId: BigInt(doc.id) } }), n)
  })

  test('① reorder 校验: 少一个 / 多一个 / 重复 / 混进别的文档的 → 422 REORDER_MISMATCH, 顺序不变; ids 不是数组 400', async () => {
    const cur = ['F-03', 'F-01', 'F-04', 'F-02']
    const cases = [
      [ids['F-03'], ids['F-01'], ids['F-04']],                               // 少
      [ids['F-03'], ids['F-01'], ids['F-04'], ids['F-02'], ids['X-01']],     // 多(别的文档)
      [ids['F-03'], ids['F-01'], ids['F-04'], ids['F-04']],                  // 重复(数量对但少了 F-02)
      [ids['F-03'], ids['F-01'], ids['F-04'], ids['X-01']],                  // 换成别的文档的
      [ids['F-03'], ids['F-01'], ids['F-04'], '999999999999']                // 不存在
    ]
    for (const list of cases) {
      const r = await reorder(list)
      assert.equal(r.status, 422, `${JSON.stringify(list)} → ${r.status} ${r.message}`)
      assert.equal(r.raw.error, 'REORDER_MISMATCH')
      assert.equal(r.code, 8310)
    }
    assert.deepEqual(await fnOrder(), cur)
    assert.equal((await pm.patch(`${R}/${doc.id}/functions/reorder`, { ids: 'x' })).status, 400)
    assert.equal((await pm.patch(`${R}/${doc.id}/functions/reorder`, {})).status, 400)
  })

  test('② 新确认入库的功能排到最后; 重新确认不带 planBucket 不清掉已设计划', async () => {
    const p = await plan(ids['F-01'], { planBucket: 'NEXT_WEEK' })
    assert.equal(p.status, 200, p.message)
    const cf = await pm.post(`${R}/${doc.id}/functions/confirm`, { items: [{ itemNo: 'F-01', name: '功能F-01 改名' }, { itemNo: 'F-05', name: '功能F-05', interaction: '点开弹窗' }] })
    assert.equal(cf.status, 200, cf.message)
    ids['F-05'] = String(cf.data.createdIds[0])
    const list = (await pm.get(`${R}/${doc.id}/functions`)).data.list
    assert.deepEqual(list.map(f => f.itemNo), ['F-03', 'F-01', 'F-04', 'F-02', 'F-05'])
    const f1 = list.find(f => f.itemNo === 'F-01')
    assert.equal(f1.name, '功能F-01 改名')
    assert.equal(f1.planBucket, 'NEXT_WEEK', '重新确认没带 planBucket, 计划保留')
    // 新功能加入后, 旧的 4 个 id 不再是「全部」→ 422
    assert.equal((await reorder([ids['F-03'], ids['F-01'], ids['F-04'], ids['F-02']])).status, 422)
  })

  test('③ plan: 三档 / 日期二选一, 设一个清另一个; 清空; 非法值 400; 别的文档的功能 404; 写 audit', async () => {
    let r = await plan(ids['F-02'], { dueDate: '2026-12-31' })
    assert.equal(r.status, 200, r.message)
    assert.deepEqual([r.data.function.planBucket, r.data.function.dueDate], [null, '2026-12-31'])
    r = await plan(ids['F-02'], { planBucket: 'THIS_MONTH' })
    assert.deepEqual([r.data.function.planBucket, r.data.function.dueDate], ['THIS_MONTH', null], '设档清日期')
    r = await plan(ids['F-02'], { dueDate: '2027-01-05' })
    assert.deepEqual([r.data.function.planBucket, r.data.function.dueDate], [null, '2027-01-05'], '设日期清档')
    const db = await prisma.task.findUnique({ where: { id: BigInt(ids['F-02']) } })
    assert.equal(db.planBucket, null)
    assert.equal(db.dueDate.toISOString().slice(0, 10), '2027-01-05')
    r = await plan(ids['F-02'], { planBucket: null, dueDate: null })
    assert.deepEqual([r.data.function.planBucket, r.data.function.dueDate], [null, null], '都给 null = 清空')
    // 不变的再提交: changed=false
    assert.equal((await plan(ids['F-02'], { planBucket: null })).data.changed, false)

    for (const bad of [{}, { planBucket: 'TODAY' }, { dueDate: '2026-02-30' }, { dueDate: '12/20' }, { planBucket: 'THIS_WEEK', dueDate: '2026-12-20' }]) {
      const b = await plan(ids['F-02'], bad)
      assert.equal(b.status, 400, `${JSON.stringify(bad)} → ${b.status}`)
    }
    assert.equal((await plan(ids['X-01'], { planBucket: 'THIS_WEEK' })).status, 404, '别的文档的功能')
    assert.equal((await plan('999999999999', { planBucket: 'THIS_WEEK' })).status, 404)

    const audit = await prisma.auditLog.findFirst({ where: { action: 'REQDOC_FUNCTION_PLAN', resourceId: BigInt(doc.id) }, orderBy: { id: 'desc' } })
    assert.ok(audit)
  })

  test('⑤ 设一行为「本周」→ 本周视图计划数 +1', async () => {
    const W = `/api/fde/delivery/week?projectId=${P.id}`
    const before = (await pm.get(W)).data.plannedCount
    const r = await plan(ids['F-04'], { planBucket: 'THIS_WEEK' })
    assert.equal(r.status, 200, r.message)
    const after = (await pm.get(W)).data.plannedCount
    assert.equal(after, before + 1)
    await plan(ids['F-04'], { planBucket: null })
    assert.equal((await pm.get(W)).data.plannedCount, before)
  })

  test('③ 状态限制: 评审中排序 / 改计划 → 409; 已批准可以; 已驳回可以; LEGACY 只读 409', async () => {
    const order = (await pm.get(`${R}/${doc.id}/functions`)).data.list.map(f => f.id)
    assert.equal((await pm.post(`${R}/${doc.id}/submit`, {})).status, 200)
    let r = await reorder([...order].reverse())
    assert.equal(r.status, 409, r.message)
    assert.equal(r.raw.error, 'DOC_NOT_EDITABLE')
    assert.equal((await plan(ids['F-03'], { planBucket: 'THIS_WEEK' })).status, 409)

    assert.equal((await boss.post(`${R}/${doc.id}/approve`, {})).status, 200)
    r = await reorder([...order].reverse())
    assert.equal(r.status, 200, `已批准可以排: ${r.message}`)
    assert.equal((await plan(ids['F-03'], { planBucket: 'THIS_WEEK' })).status, 200, '已批准可以设计划')

    // 已驳回: 另一份文档走 提交 → 驳回
    assert.equal((await pm.post(`${R}/${otherDoc.id}/submit`, {})).status, 200)
    assert.equal((await boss.post(`${R}/${otherDoc.id}/reject`, { comment: '再改改' })).status, 200)
    assert.equal((await plan(ids['X-01'], { dueDate: '2026-12-25' }, pm, otherDoc.id)).status, 200)
    assert.equal((await reorder([ids['X-01']], pm, otherDoc.id)).status, 200)

    // LEGACY
    const legacy = await createDoc(prisma, { projectId: P2.id, title: '历史', docType: 'MD', status: 'LEGACY', contentMd: '', createdBy: BigInt(PM.id) })
    const lt = await prisma.task.create({ data: { projectId: P2.id, requirementDocId: legacy.id, title: '历史功能', status: 'ARCHIVED', createdBy: BigInt(PM.id) } })
    r = await reorder([String(lt.id)], pm, legacy.id)
    assert.equal(r.status, 409)
    assert.equal((await plan(String(lt.id), { planBucket: 'THIS_WEEK' }, pm, legacy.id)).status, 409)
  })

  test('④ 完成率 = 完成(DONE|VERIFIED|ARCHIVED) / 全部功能; 详情 / 功能清单 / 列表口径一致', async () => {
    // 5 个功能: F-03 DONE, F-01 VERIFIED, F-04 ARCHIVED, F-02 IN_PROGRESS, F-05 TODO → 3/5 = 60%
    await prisma.task.update({ where: { id: BigInt(ids['F-03']) }, data: { status: 'DONE' } })
    await prisma.task.update({ where: { id: BigInt(ids['F-01']) }, data: { status: 'VERIFIED' } })
    await prisma.task.update({ where: { id: BigInt(ids['F-04']) }, data: { status: 'ARCHIVED' } })
    await prisma.task.update({ where: { id: BigInt(ids['F-02']) }, data: { status: 'IN_PROGRESS' } })
    const fn = (await pm.get(`${R}/${doc.id}/functions`)).data
    assert.deepEqual([fn.doneCount, fn.total, fn.completionRate], [3, 5, 60])
    assert.deepEqual(fn.list.filter(f => f.done).map(f => f.itemNo).sort(), ['F-01', 'F-03', 'F-04'])
    const d = (await pm.get(`${R}/${doc.id}`)).data
    assert.deepEqual([d.doneCount, d.functionCount, d.completionRate], [3, 5, 60])
    const row = (await pm.get(`${R}?projectId=${P.id}`)).data.list.find(x => String(x.id) === String(doc.id))
    assert.deepEqual([row.doneCount, row.functionCount], [3, 5])
  })

  test('⑥ 权限与数据范围: 不在项目里的工程师 404; 项目成员工程师能排序 / 设计划', async () => {
    const out = api(OUT.token)
    const order = (await pm.get(`${R}/${doc.id}/functions`)).data.list.map(f => String(f.id))
    assert.equal((await reorder(order, out)).status, 404)
    assert.equal((await plan(ids['F-02'], { planBucket: 'THIS_WEEK' }, out)).status, 404)
    const eng = api(ENG.token)
    assert.equal((await reorder([...order].reverse(), eng)).status, 200)
    assert.equal((await plan(ids['F-02'], { planBucket: 'NEXT_WEEK' }, eng)).status, 200)
  })
})
