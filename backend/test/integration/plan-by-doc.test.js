// 0.7.6 规划页按需求文档 —— 筛选口径统一
// 老板: 「规划页左侧筛选项和右侧内容不匹配, 按需求文档筛不出来; 项目看板也没有按需求文档筛选」
// 规划页左侧 / 项目看板 / 全局看板 都只调 GET /tasks/filters, 这里断言三处数字一致:
//   ① /tasks/filters?projectId 的文档数 = 本项目可列文档数; 每份文档 count == 规划 roadmap?requirementDocId 的 stats.total == GET /tasks?requirementDocId 的 total
//   ② 多选两份 = 两者之和; 手工创建 manualCount == roadmap?requirementDocId=none == /tasks?requirementDocId=none
//   ③ 归档 / 删除的功能三处都不算
//   ④ 整项目规划图每个节点带 requirementDocId / docItemNo / sortOrder, 按文档归组后各组条数 == filters count
//   ⑤ 跨文档前置作为 external 节点带出, 不计入该文档的 stats.total
//   ⑥ 不带 projectId(全局看板)时同一份文档的 count 不变
// 自建项目 + 账号, after 里全删
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { api, createTestUser, uniqName, TIMELINE } from './helpers.js'

const R = '/api/fde/requirement-docs'
const T = '/api/fde/tasks'
const mdOf = (title, rows) => `# ${title}\n\n## 四、功能清单\n\n| 编号 | 功能名称 | 交互要求 |\n|---|---|---|\n${rows.map(([no, name]) => `| ${no} | ${name} | 点开弹窗，保存成功提示 |`).join('\n')}\n`

describe('0.7.6 规划页按需求文档: 左侧 / 右侧 / 看板 三处条数一致', () => {
  let BOSS, PM, P
  const D = {}   // a(3 条) / b(2 条) / empty(已批准 0 条) / draft(草稿 0 条)
  let manual, archivedId, deletedId

  before(async () => {
    ;[BOSS, PM] = await Promise.all([
      createTestUser('ADMIN', { name: uniqName('规划老板') }),
      createTestUser('MANAGER', { name: uniqName('规划负责人') })
    ])
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(customer, '库里至少要有一个客户')
    P = await prisma.project.create({
      data: { code: `UT-PLAN76-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('规划项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
    const create = async (title, rows = [['F-01', '占位']]) => {
      const r = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P.id), title, contentMd: mdOf(title, rows), docType: 'MD' })
      assert.equal(r.status, 200, r.message)
      return r.data
    }
    const generate = async (doc) => {
      const ex = await api(PM.token).post(`${R}/${doc.id}/extract`)
      assert.equal(ex.status, 200, ex.message)
      const c = await api(PM.token).post(`${R}/${doc.id}/functions/confirm`, { items: ex.data.items })
      assert.equal(c.status, 200, c.message)
      return c.data.createdIds.map(String)
    }
    const approve = async doc => {
      const s = await api(PM.token).post(`${R}/${doc.id}/submit`); assert.equal(s.status, 200, s.message)
      const a = await api(PM.token).post(`${R}/${doc.id}/approve`, {}); assert.equal(a.status, 200, a.message)
    }
    D.a = await create(uniqName('B076 仓储'), [['F-01', '入库'], ['F-02', '出库'], ['F-03', '盘点'], ['F-04', '归档掉的']])
    D.a.functionIds = await generate(D.a)
    await approve(D.a)
    D.b = await create(uniqName('B076 运输'), [['T-01', '派车'], ['T-02', '签收'], ['T-03', '删掉的']])
    D.b.functionIds = await generate(D.b)
    D.empty = await create(uniqName('B076 空文档'))
    await approve(D.empty)
    D.draft = await create(uniqName('B076 草稿'))
    // A 的第 4 条归档、B 的第 3 条删除 —— 三处都不该算
    archivedId = D.a.functionIds[3]
    deletedId = D.b.functionIds[2]
    await prisma.task.update({ where: { id: BigInt(archivedId) }, data: { archivedAt: new Date() } })
    await prisma.task.update({ where: { id: BigInt(deletedId) }, data: { deletedAt: new Date() } })
    const m = await api(PM.token).post(T, { projectId: String(P.id), title: uniqName('B076 手工功能') })
    assert.equal(m.status, 200, m.message)
    manual = m.data
    // 跨文档前置: A-01 → B-01(BLOCKS)
    const dep = await api(PM.token).post('/api/fde/task-dependencies', { predecessorId: D.a.functionIds[0], successorId: D.b.functionIds[0], type: 'BLOCKS' })
    assert.equal(dep.status, 200, dep.message)
  })

  after(async () => {
    if (!P) return
    const all = (await prisma.requirementDoc.findMany({ where: { projectId: P.id }, select: { id: true } })).map(d => d.id)
    await prisma.auditLog.deleteMany({ where: { resourceType: 'requirement_doc', resourceId: { in: all } } })
    const tids = (await prisma.task.findMany({ where: { projectId: P.id }, select: { id: true } })).map(t => t.id)
    await prisma.taskDependency.deleteMany({ where: { OR: [{ predecessorId: { in: tids } }, { successorId: { in: tids } }] } })
    await prisma.deliveryLog.deleteMany({ where: { functionId: { in: tids } } })
    await prisma.activity.deleteMany({ where: { OR: [{ entity: 'task', entityId: { in: tids } }, { actorId: { in: [BOSS, PM].filter(Boolean).map(u => BigInt(u.id)) } }] } })
    await prisma.task.deleteMany({ where: { projectId: P.id } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: all } } })
    await prisma.requirementDoc.deleteMany({ where: { id: { in: all } } })
    await prisma.projectMember.deleteMany({ where: { projectId: P.id } })
    await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    for (const u of [BOSS, PM].filter(Boolean)) await u.cleanup()
  })

  const filters = async (q = `projectId=${P.id}`, who = PM) => {
    const r = await api(who.token).get(`${T}/filters${q ? `?${q}` : ''}`)
    assert.equal(r.status, 200, r.message)
    return r.data
  }
  const roadmap = async (doc) => {
    const r = await api(PM.token).get(`/api/fde/projects/${P.id}/roadmap${doc ? `?requirementDocId=${doc}` : ''}`)
    assert.equal(r.status, 200, r.message)
    return r.data
  }
  const listTotal = async (doc) => {
    const r = await api(PM.token).get(`${T}?projectId=${P.id}&requirementDocId=${doc}&page_size=100`)
    assert.equal(r.status, 200, r.message)
    return { total: r.data.total, ids: r.data.list.map(t => String(t.id)) }
  }

  test('① 每份文档: filters count == 规划 stats.total == 列表 total', async () => {
    const f = await filters()
    const mine = [D.a, D.b, D.empty, D.draft].map(d => String(d.id)).sort()
    assert.deepEqual(f.requirementDocs.map(d => String(d.id)).sort(), mine, '左侧文档数 == 本项目可列文档数(含 0 条)')
    const expect = { [D.a.id]: 3, [D.b.id]: 2, [D.empty.id]: 0, [D.draft.id]: 0 }
    for (const d of f.requirementDocs) {
      const rm = await roadmap(d.id)
      const ls = await listTotal(d.id)
      assert.equal(d.count, expect[d.id], `${d.title} 的 count`)
      assert.equal(rm.stats.total, d.count, `${d.title}: 规划右侧条数 == 左侧 count`)
      assert.equal(ls.total, d.count, `${d.title}: 看板筛选条数 == 左侧 count`)
      const focus = rm.nodes.filter(n => !n.external).map(n => n.id).sort()
      assert.deepEqual(focus, [...ls.ids].sort(), `${d.title}: 规划与看板是同一批功能`)
    }
  })

  test('② 多选两份 = 两者之和; 手工创建三处一致', async () => {
    const f = await filters()
    const cnt = id => f.requirementDocs.find(d => String(d.id) === String(id)).count
    const both = await listTotal(`${D.a.id},${D.b.id}`)
    assert.equal(both.total, cnt(D.a.id) + cnt(D.b.id))
    assert.equal(f.manualCount, 1)
    assert.equal((await roadmap('none')).stats.total, f.manualCount)
    const none = await listTotal('none')
    assert.equal(none.total, f.manualCount)
    assert.deepEqual(none.ids, [String(manual.id)])
  })

  test('③ 归档 / 删除的功能三处都不算', async () => {
    const whole = await roadmap()
    const ids = new Set(whole.nodes.map(n => n.id))
    assert.ok(!ids.has(archivedId), '归档的不进规划图')
    assert.ok(!ids.has(deletedId), '删除的不进规划图')
    assert.ok(!(await listTotal(D.a.id)).ids.includes(archivedId))
  })

  test('④ 整项目图: 节点带 requirementDocId / docItemNo / sortOrder, 按文档归组后条数与 filters 一致', async () => {
    const f = await filters()
    const whole = await roadmap()
    for (const n of whole.nodes) {
      assert.ok('requirementDocId' in n && 'docItemNo' in n && 'sortOrder' in n, `#${n.id} 缺文档字段`)
    }
    const groups = new Map()
    for (const n of whole.nodes) groups.set(n.requirementDocId || 'none', (groups.get(n.requirementDocId || 'none') || 0) + 1)
    for (const d of f.requirementDocs) assert.equal(groups.get(String(d.id)) || 0, d.count, `${d.title} 分组条数`)
    assert.equal(groups.get('none') || 0, f.manualCount)
    assert.equal(whole.stats.total, f.requirementDocs.reduce((s, d) => s + d.count, 0) + f.manualCount, '全部 = 各文档之和 + 手工')
    const a1 = whole.nodes.find(n => n.id === D.a.functionIds[0])
    assert.equal(a1.requirementDocId, String(D.a.id))
    assert.equal(a1.docItemNo, 'F-01')
    assert.equal(typeof a1.sortOrder, 'number')
  })

  test('⑤ 跨文档前置作为 external 带出, 不计入该文档条数', async () => {
    const rm = await roadmap(D.b.id)
    const ext = rm.nodes.filter(n => n.external)
    assert.deepEqual(ext.map(n => n.id), [D.a.functionIds[0]])
    assert.equal(ext[0].requirementDocId, String(D.a.id), 'external 节点也带来源文档(前端显示「跨文档前置 · 文档名」)')
    assert.equal(rm.stats.total, 2)
  })

  test('⑦ doneCount: 每份文档已完成的条数, 与规划图里 DONE / VERIFIED 的节点数一致', async () => {
    const done = D.a.functionIds[1]
    await prisma.task.update({ where: { id: BigInt(done) }, data: { status: 'DONE' } })
    try {
      const f = await filters()
      const a = f.requirementDocs.find(d => String(d.id) === String(D.a.id))
      assert.equal(a.doneCount, 1)
      const rm = await roadmap(D.a.id)
      assert.equal(rm.stats.done, a.doneCount)
      for (const d of f.requirementDocs) assert.ok(d.doneCount <= d.count)
    } finally {
      await prisma.task.update({ where: { id: BigInt(done) }, data: { status: 'TODO' } })
    }
  })

  test('⑥ 不带 projectId(全局看板)时同一份文档 count 不变', async () => {
    const local = await filters()
    const global = await filters('', BOSS)
    for (const d of local.requirementDocs) {
      const g = global.requirementDocs.find(x => String(x.id) === String(d.id))
      assert.ok(g, `${d.title} 全局下拉里也要有`)
      assert.equal(g.count, d.count)
    }
  })
})
