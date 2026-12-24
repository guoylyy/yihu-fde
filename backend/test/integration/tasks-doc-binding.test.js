// 0.7.4 功能与需求文档双向可见 + 功能看板按需求文档筛选
// 老板反馈: 「通过需求文档生成的功能没和文档绑定」「批准后看板筛选里没有需求文档」—— 数据层其实绑着, 缺的是呈现与筛选。
// 用例:
//   ① GET /tasks 每条带 requirementDoc {id, docNo, title, itemNo, status}; 手工创建的为 null
//   ② requirementDocId 单值 / 逗号多值(条数 = 各自之和) / none(只要手工创建) / 非法值忽略
//   ③ GET /tasks/filters: count 与列表一致, 按 count 降序; manualCount; 项目范围外的人看不到(0.7.5 起 0 条功能的文档也列, 见 tasks-filter-approved)
//   ④ GET /tasks/:id: requirementDoc 带 itemNo + 原文摘录(第几节第几条 + 那一行原文)
//   ⑤ GET /requirement-docs/:id: functions 带 taskStatus / assigneeName
// 自建一个项目 + 两份文档 + 一条手工功能, after 里全删
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { api, createTestUser, uniqName, TIMELINE } from './helpers.js'

const R = '/api/fde/requirement-docs'
const T = '/api/fde/tasks'
const mdOf = (title, rows) => `# ${title}\n\n## 一、背景\n\n说明\n\n## 二、范围\n\n本期\n\n## 三、角色\n\n仓管\n\n## 四、功能清单\n\n| 优先级 | 编号 | 功能名称 | 交互要求 | 验收标准 |\n|---|---|---|---|---|\n${rows.map(([no, name]) => `| P1 | ${no} | ${name} | 点开弹窗，保存成功提示 | 能用 |`).join('\n')}\n\n## 五、非功能需求\n\n| 编号 | 名称 |\n|---|---|\n| N-1 | 性能 |\n`

describe('0.7.4 功能 ↔ 需求文档 绑定可见 + 按文档筛选', () => {
  let PM, ENG, OUT, P, D1, D2, manual

  before(async () => {
    ;[PM, ENG, OUT] = await Promise.all([
      createTestUser('MANAGER', { name: uniqName('绑定负责人') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('绑定工程师') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('绑定局外人') })
    ])
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(customer, '库里至少要有一个客户')
    P = await prisma.project.create({
      data: { code: `UT-DOCBIND-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('绑定项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
    const eng = await prisma.engineer.findUnique({ where: { userId: BigInt(ENG.id) } })
    await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(ENG.id), engineerId: eng.id, roleInProject: 'DEV' } })

    const mk = async (title, rows) => {
      const r = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P.id), title, contentMd: mdOf(title, rows), docType: 'MD' })
      assert.equal(r.status, 200, r.message)
      const ex = await api(PM.token).post(`${R}/${r.data.id}/extract`)
      assert.equal(ex.status, 200, ex.message)
      assert.equal(ex.data.items.length, rows.length)
      const c = await api(PM.token).post(`${R}/${r.data.id}/functions/confirm`, { items: ex.data.items })
      assert.equal(c.status, 200, c.message)
      return { ...r.data, functionIds: c.data.createdIds.map(String) }
    }
    D1 = await mk(uniqName('绑定文档甲'), [['F-01', '装箱日报汇总'], ['F-02', '试搭通知单 PDF'], ['F-03', '箱号扫码录入']])
    D2 = await mk(uniqName('绑定文档乙'), [['F-01', '入库'], ['F-02', '出库']])
    // 第二份文档的 F-02 指派给工程师, 看 assigneeName
    await prisma.task.update({ where: { id: BigInt(D2.functionIds[1]) }, data: { assigneeId: eng.id, status: 'IN_PROGRESS' } })
    const m = await api(PM.token).post(T, { projectId: String(P.id), title: uniqName('手工功能') })
    assert.equal(m.status, 200, m.message)
    manual = m.data
  })

  after(async () => {
    const all = (await prisma.requirementDoc.findMany({ where: { projectId: P?.id ?? -1n }, select: { id: true } })).map(d => d.id)
    await prisma.auditLog.deleteMany({ where: { resourceType: 'requirement_doc', resourceId: { in: all } } })
    const tids = (await prisma.task.findMany({ where: { projectId: P?.id ?? -1n }, select: { id: true } })).map(t => t.id)
    await prisma.deliveryLog.deleteMany({ where: { functionId: { in: tids } } })
    await prisma.activity.deleteMany({ where: { OR: [{ entity: 'task', entityId: { in: tids } }, { actorId: { in: [PM, ENG, OUT].filter(Boolean).map(u => BigInt(u.id)) } }] } })
    await prisma.task.deleteMany({ where: { projectId: P?.id ?? -1n } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: all } } })
    await prisma.requirementDoc.deleteMany({ where: { id: { in: all } } })
    if (P) {
      await prisma.projectMember.deleteMany({ where: { projectId: P.id } })
      await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    }
    for (const u of [PM, ENG, OUT].filter(Boolean)) await u.cleanup()
  })

  const list = (q, who = PM) => api(who.token).get(`${T}?projectId=${P.id}&page_size=100${q ? `&${q}` : ''}`)

  test('① 列表每条带 requirementDoc; 手工创建的为 null', async () => {
    const r = await list('')
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.total, 6)
    const byId = new Map(r.data.list.map(t => [String(t.id), t]))
    const f = byId.get(D1.functionIds[0])
    assert.deepEqual(
      { id: String(f.requirementDoc.id), docNo: f.requirementDoc.docNo, title: f.requirementDoc.title, itemNo: f.requirementDoc.itemNo, status: f.requirementDoc.status },
      { id: String(D1.id), docNo: D1.docNo, title: D1.title, itemNo: 'F-01', status: 'DRAFT' }
    )
    assert.equal(byId.get(String(manual.id)).requirementDoc, null)
  })

  test('② requirementDocId 单值 / 多值 / none / 非法值', async () => {
    const one = await list(`requirementDocId=${D1.id}`)
    assert.equal(one.data.total, 3)
    assert.ok(one.data.list.every(t => String(t.requirementDoc?.id) === String(D1.id)))
    const two = await list(`requirementDocId=${D1.id},${D2.id}`)
    assert.equal(two.data.total, 3 + 2, '两份文档 = 两者之和')
    const none = await list('requirementDocId=none')
    assert.deepEqual(none.data.list.map(t => String(t.id)), [String(manual.id)])
    const mixed = await list(`requirementDocId=none,${D2.id}`)
    assert.equal(mixed.data.total, 1 + 2)
    const bad = await list('requirementDocId=abc')
    assert.equal(bad.status, 200)
    assert.equal(bad.data.total, 6, '非法值忽略, 不报错')
  })

  test('③ /tasks/filters: 文档 + 数量(降序) + 手工数; 范围外的人看不到', async () => {
    const r = await api(PM.token).get(`${T}/filters?projectId=${P.id}`)
    assert.equal(r.status, 200, r.message)
    const docs = r.data.requirementDocs
    assert.deepEqual(docs.map(d => [String(d.id), d.count]), [[String(D1.id), 3], [String(D2.id), 2]])
    assert.equal(docs[0].title, D1.title)
    assert.equal(docs[0].docNo, D1.docNo)
    assert.equal(String(docs[0].projectId), String(P.id))
    assert.equal(docs[0].projectName, P.name)
    assert.equal(r.data.manualCount, 1)
    // 不带 projectId: 全范围里也有这两份, 数量一致
    const all = await api(PM.token).get(`${T}/filters`)
    const hit = all.data.requirementDocs.filter(d => [String(D1.id), String(D2.id)].includes(String(d.id)))
    assert.deepEqual(hit.map(d => d.count).sort(), [2, 3])
    // 0.7.5: 已批准优先 → count 降序(同为已批准 / 同为未批准内部按 count 降序)
    const docsAll = all.data.requirementDocs
    for (let i = 1; i < docsAll.length; i++) {
      const a = docsAll[i - 1], b = docsAll[i]
      const ra = a.status === 'APPROVED' ? 0 : 1, rb = b.status === 'APPROVED' ? 0 : 1
      assert.ok(ra < rb || (ra === rb && a.count >= b.count), '已批准优先, 再按 count 降序')
    }
    // 成员能看到, 局外工程师看不到
    const mine = await api(ENG.token).get(`${T}/filters`)
    assert.ok(mine.data.requirementDocs.some(d => String(d.id) === String(D1.id)))
    const out = await api(OUT.token).get(`${T}/filters`)
    assert.equal(out.status, 200)
    assert.ok(!out.data.requirementDocs.some(d => [String(D1.id), String(D2.id)].includes(String(d.id))))
  })

  test('④ 功能详情: 来源文档 + 第几节第几条 + 原文那一行', async () => {
    const r = await api(PM.token).get(`${T}/${D1.functionIds[2]}`)
    assert.equal(r.status, 200, r.message)
    const d = r.data.requirementDoc
    assert.equal(String(d.id), String(D1.id))
    assert.equal(d.title, D1.title)
    assert.equal(d.itemNo, 'F-03')
    assert.equal(d.deleted, false)
    assert.equal(d.excerpt.sectionNo, '4')
    assert.equal(d.excerpt.sectionTitle, '四、功能清单')
    assert.equal(d.excerpt.index, 3)
    assert.match(d.excerpt.text, /F-03 \| 箱号扫码录入/)
    assert.ok(d.excerpt.line > 0)
    const m = await api(PM.token).get(`${T}/${manual.id}`)
    assert.equal(m.data.requirementDoc, null)
  })

  test('⑤ 需求文档详情 functions 带 taskStatus / assigneeName', async () => {
    const r = await api(PM.token).get(`${R}/${D2.id}`)
    assert.equal(r.status, 200, r.message)
    const [a, b] = r.data.functions
    assert.equal(a.taskStatus, 'TODO')
    assert.equal(a.assigneeName, null)
    assert.equal(b.taskStatus, 'IN_PROGRESS')
    assert.equal(b.assigneeName, ENG.name)
    assert.equal(String(b.id), D2.functionIds[1])
  })
})
