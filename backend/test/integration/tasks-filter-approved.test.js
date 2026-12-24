// 0.7.5 新审批通过的需求文档必须出现在看板 / 规划的需求文档筛选里(哪怕还没有功能)
// 老板实测: 上传 → 审批通过 → 看板「需求文档」下拉里找不到 —— 0.7.4 的 /tasks/filters 只列 count>0 的文档。
// 用例:
//   ① /tasks/filters 列出范围内 APPROVED / PENDING_REVIEW / DRAFT / LEGACY 全部文档, **0 条功能的也在**(修复点);
//      REJECTED 只在还挂着功能时列; 删除的不列; 每项带 count / legacy / approvedAt
//   ② 排序: 已批准优先 → count 降序 → approvedAt 降序
//   ③ 汇总 approvedCount / pendingCount / emptyCount (+ draftCount / legacyCount)
//   ④ 范围外的人看不到; 成员看得到 0 条的已批准文档
//   ⑤ GET /tasks?requirementDocId=<0 条的文档> → 200 + 空列表
//   ⑥ 已批准 0 条的文档可以首次拆解(0.7.5 例外), 生成后 count 跟着变、筛出来的条数一致; 之后恢复只读
//   ⑦ 规划 GET /projects/:id/roadmap?requirementDocId= : 0 条 → 200 空图; 有功能 → 只含该文档的; none → 手工; 别项目的文档 404; 非法 400
// 自建项目 + 账号, after 里全删
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { api, createTestUser, uniqName, TIMELINE } from './helpers.js'

const R = '/api/fde/requirement-docs'
const T = '/api/fde/tasks'
const mdOf = (title, rows) => `# ${title}\n\n## 四、功能清单\n\n| 编号 | 功能名称 | 交互要求 |\n|---|---|---|\n${rows.map(([no, name]) => `| ${no} | ${name} | 点开弹窗，保存成功提示 |`).join('\n')}\n`
const ids = docs => docs.map(d => String(d.id))

describe('0.7.5 审批通过的 0 条功能文档出现在筛选里', () => {
  let BOSS, PM, ENG, OUT, P, P2
  const D = {}   // approvedEmpty / approvedOld / approvedFull / draft / pending / legacy / rejectedEmpty / rejectedFull / deleted / other
  let manual

  before(async () => {
    ;[BOSS, PM, ENG, OUT] = await Promise.all([
      createTestUser('ADMIN', { name: uniqName('筛选老板') }),
      createTestUser('MANAGER', { name: uniqName('筛选负责人') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('筛选工程师') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('筛选局外人') })
    ])
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(customer, '库里至少要有一个客户')
    const mkProject = tag => prisma.project.create({
      data: { code: `UT-FILT75${tag}-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName(`筛选项目${tag}`), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
    P = await mkProject('A')
    P2 = await mkProject('B')
    const eng = await prisma.engineer.findUnique({ where: { userId: BigInt(ENG.id) } })
    await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(ENG.id), engineerId: eng.id, roleInProject: 'DEV' } })

    const create = async (title, rows = [['F-01', '占位']], project = P) => {
      const r = await api(PM.token).post(R, { ...TIMELINE, projectId: String(project.id), title, contentMd: mdOf(title, rows), docType: 'MD' })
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
    const submit = async doc => { const s = await api(PM.token).post(`${R}/${doc.id}/submit`); assert.equal(s.status, 200, s.message) }
    const approve = async doc => { await submit(doc); const a = await api(PM.token).post(`${R}/${doc.id}/approve`, {}); assert.equal(a.status, 200, a.message) }
    const reject = async doc => { await submit(doc); const a = await api(BOSS.token).post(`${R}/${doc.id}/reject`, { comment: '再改改' }); assert.equal(a.status, 200, a.message) }

    // 批准后未拆解(0 条) —— 这次的修复点; approvedOld 是更早批的另一份 0 条, 看 approvedAt 降序
    D.approvedOld = await create(uniqName('B075 早批空文档'))
    await approve(D.approvedOld)
    await prisma.docApproval.updateMany({ where: { docId: BigInt(D.approvedOld.id), action: 'APPROVE' }, data: { decidedAt: new Date(Date.now() - 86400e3) } })
    D.approvedEmpty = await create(uniqName('B075 功能需求'))
    await approve(D.approvedEmpty)
    // 批准后拆了 2 条
    D.approvedFull = await create(uniqName('B075 已拆解'), [['F-01', '入库'], ['F-02', '出库']])
    await approve(D.approvedFull)
    D.approvedFull.functionIds = await generate(D.approvedFull)
    D.draft = await create(uniqName('B075 草稿'))
    D.pending = await create(uniqName('B075 待审批'))
    await submit(D.pending)
    D.legacy = await prisma.requirementDoc.create({
      data: { projectId: P.id, docNo: `RD-L${String(Date.now()).slice(-6)}`, title: uniqName('B075 历史'), docType: 'MD', contentMd: '# 历史', status: 'LEGACY', legacySlot: 'LEGACY', createdBy: BigInt(PM.id) }
    })
    D.rejectedEmpty = await create(uniqName('B075 驳回空'))
    await reject(D.rejectedEmpty)
    D.rejectedFull = await create(uniqName('B075 驳回有功能'))
    D.rejectedFull.functionIds = await generate(D.rejectedFull)
    await reject(D.rejectedFull)
    D.deleted = await create(uniqName('B075 已删'))
    await prisma.requirementDoc.update({ where: { id: BigInt(D.deleted.id) }, data: { deletedAt: new Date() } })
    D.other = await create(uniqName('B075 别项目'), [['F-01', '占位']], P2)
    const m = await api(PM.token).post(T, { projectId: String(P.id), title: uniqName('B075 手工功能') })
    assert.equal(m.status, 200, m.message)
    manual = m.data
  })

  after(async () => {
    const pids = [P, P2].filter(Boolean).map(p => p.id)
    const all = (await prisma.requirementDoc.findMany({ where: { projectId: { in: pids } }, select: { id: true } })).map(d => d.id)
    await prisma.auditLog.deleteMany({ where: { resourceType: 'requirement_doc', resourceId: { in: all } } })
    const tids = (await prisma.task.findMany({ where: { projectId: { in: pids } }, select: { id: true } })).map(t => t.id)
    await prisma.deliveryLog.deleteMany({ where: { functionId: { in: tids } } })
    await prisma.activity.deleteMany({ where: { OR: [{ entity: 'task', entityId: { in: tids } }, { actorId: { in: [BOSS, PM, ENG, OUT].filter(Boolean).map(u => BigInt(u.id)) } }] } })
    await prisma.task.deleteMany({ where: { projectId: { in: pids } } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: all } } })
    await prisma.requirementDoc.deleteMany({ where: { id: { in: all } } })
    for (const p of [P, P2].filter(Boolean)) {
      await prisma.projectMember.deleteMany({ where: { projectId: p.id } })
      await prisma.project.delete({ where: { id: p.id } }).catch(() => {})
    }
    for (const u of [BOSS, PM, ENG, OUT].filter(Boolean)) await u.cleanup()
  })

  const filters = (q = `projectId=${P.id}`, who = PM) => api(who.token).get(`${T}/filters${q ? `?${q}` : ''}`)

  test('① 0 条功能的已批准 / 草稿 / 待审批 / 历史文档都在; 驳回只列有功能的; 删除的不列', async () => {
    const r = await filters()
    assert.equal(r.status, 200, r.message)
    const byId = new Map(r.data.requirementDocs.map(d => [String(d.id), d]))
    // 修复点: 批准后还没拆解的文档必须出现, count = 0
    const e = byId.get(String(D.approvedEmpty.id))
    assert.ok(e, '批准后 0 条功能的文档必须出现在筛选里')
    assert.equal(e.count, 0)
    assert.equal(e.status, 'APPROVED')
    assert.equal(e.legacy, false)
    assert.ok(e.approvedAt && !Number.isNaN(new Date(e.approvedAt).getTime()), '已批准带 approvedAt')
    assert.equal(e.title, D.approvedEmpty.title)
    assert.equal(e.docNo, D.approvedEmpty.docNo)
    assert.equal(String(e.projectId), String(P.id))
    assert.equal(e.projectName, P.name)
    assert.equal(byId.get(String(D.draft.id))?.status, 'DRAFT')
    assert.equal(byId.get(String(D.draft.id)).count, 0)
    assert.equal(byId.get(String(D.draft.id)).approvedAt, null)
    assert.equal(byId.get(String(D.pending.id))?.status, 'PENDING_REVIEW')
    const l = byId.get(String(D.legacy.id))
    assert.ok(l, 'LEGACY 也列')
    assert.equal(l.legacy, true)
    assert.equal(l.status, 'LEGACY')
    assert.equal(byId.get(String(D.approvedFull.id))?.count, 2)
    assert.equal(byId.get(String(D.rejectedFull.id))?.count, 1, '驳回但挂着功能的仍可筛')
    assert.ok(!byId.has(String(D.rejectedEmpty.id)), '驳回且 0 条的不列')
    assert.ok(!byId.has(String(D.deleted.id)), '删除的不列')
    assert.ok(!byId.has(String(D.other.id)), 'projectId 收窄后别项目的不列')
    assert.equal(r.data.requirementDocs.length, 7, "3 已批准 + 草稿 + 待审批 + 历史 + 驳回有功能")
    assert.equal(r.data.manualCount, 1)
  })

  test('② 排序: 已批准优先 → count 降序 → approvedAt 降序', async () => {
    const r = await filters()
    const order = ids(r.data.requirementDocs)
    assert.deepEqual(order.slice(0, 3), [D.approvedFull.id, D.approvedEmpty.id, D.approvedOld.id].map(String))
    // 已批准之后: 有功能的(驳回 1 条)排在 0 条的前面
    assert.equal(order[3], String(D.rejectedFull.id))
    assert.deepEqual(new Set(order.slice(4)), new Set([D.draft.id, D.pending.id, D.legacy.id].map(String)))
  })

  test('③ 汇总: 已批准 / 待审批 / 空文档 / 草稿 / 历史', async () => {
    const r = await filters()
    assert.equal(r.data.approvedCount, 3)
    assert.equal(r.data.pendingCount, 1)
    assert.equal(r.data.emptyCount, 5, 'approvedEmpty + approvedOld + draft + pending + legacy')
    assert.equal(r.data.draftCount, 1)
    assert.equal(r.data.legacyCount, 1)
  })

  test('④ 范围: 成员看得到 0 条的已批准文档, 局外人看不到; 不带 projectId 时别项目的也在', async () => {
    const mine = await filters('', ENG)
    assert.equal(mine.status, 200)
    assert.ok(ids(mine.data.requirementDocs).includes(String(D.approvedEmpty.id)))
    assert.ok(!ids(mine.data.requirementDocs).includes(String(D.other.id)), '工程师不是 P2 成员')
    const out = await filters('', OUT)
    assert.equal(out.status, 200)
    assert.ok(!ids(out.data.requirementDocs).some(id => [D.approvedEmpty.id, D.draft.id, D.legacy.id].map(String).includes(id)))
    const pm = await filters('', PM)
    assert.ok(ids(pm.data.requirementDocs).includes(String(D.other.id)), '负责人两个项目都看得到')
  })

  test('⑤ GET /tasks?requirementDocId=<0 条文档> → 200 + 空列表', async () => {
    const r = await api(PM.token).get(`${T}?requirementDocId=${D.approvedEmpty.id}&page_size=100`)
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.total, 0)
    assert.deepEqual(r.data.list, [])
  })

  test('⑥ 给 0 条的文档生成 3 条后: count = 3, 筛出 3 条', async () => {
    const doc = await create3()
    const r = await filters()
    const d = r.data.requirementDocs.find(x => String(x.id) === String(doc.id))
    assert.equal(d.count, 3)
    assert.equal(ids(r.data.requirementDocs)[0], String(doc.id), '已批准里 count 最多, 排第一')
    const list = await api(PM.token).get(`${T}?requirementDocId=${doc.id}&page_size=100`)
    assert.equal(list.data.total, 3)
    assert.ok(list.data.list.every(t => String(t.requirementDoc?.id) === String(doc.id)))
    // 首次拆解之后恢复只读: 再解析 / 再确认 → 409
    const again = await api(PM.token).post(`${R}/${doc.id}/extract`)
    assert.equal(again.status, 409)
    assert.equal(again.raw.error, 'DOC_NOT_EDITABLE')
    const more = await api(PM.token).post(`${R}/${doc.id}/functions/confirm`, { items: [{ itemNo: 'F-09', name: '偷偷加一条', interaction: '点按钮' }] })
    assert.equal(more.status, 409)
    assert.equal(await prisma.task.count({ where: { requirementDocId: BigInt(doc.id), deletedAt: null } }), 3)
  })

  test('⑦ 规划 roadmap?requirementDocId=: 0 条 200 空图 / 有功能只含该文档 / none / 别项目 404 / 非法 400', async () => {
    const rm = q => api(PM.token).get(`/api/fde/projects/${P.id}/roadmap?${q}`)
    const empty = await rm(`requirementDocId=${D.approvedOld.id}`)
    assert.equal(empty.status, 200, empty.message)
    assert.deepEqual(empty.data.nodes, [])
    assert.equal(empty.data.requirementDoc.id, String(D.approvedOld.id))
    assert.equal(empty.data.requirementDoc.status, 'APPROVED')
    const full = await rm(`requirementDocId=${D.approvedFull.id}`)
    assert.equal(full.status, 200)
    assert.deepEqual(full.data.nodes.filter(n => !n.external).map(n => n.id).sort(), [...D.approvedFull.functionIds].sort())
    const none = await rm('requirementDocId=none')
    assert.equal(none.status, 200)
    assert.deepEqual(none.data.nodes.filter(n => !n.external).map(n => n.id), [String(manual.id)])
    const all = await rm('')
    assert.ok(all.data.nodes.length > full.data.nodes.length, '不传 = 整个项目')
    assert.equal(all.data.requirementDoc, null)
    assert.equal((await rm(`requirementDocId=${D.other.id}`)).status, 404, '别项目的文档')
    assert.equal((await rm(`requirementDocId=${D.deleted.id}`)).status, 404, '删除的文档')
    assert.equal((await rm('requirementDocId=abc')).status, 400)
  })

  // ⑥ 用: 拿 approvedEmpty 的同款流程再造一份「XXX 功能需求」(S2 两列表格), 批准后生成 3 条
  async function create3() {
    const title = uniqName('B075 三条功能需求')
    const r = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P.id), title, contentMd: mdOf(title, [['F-01', '登录'], ['F-02', '列表'], ['F-03', '导出']]), docType: 'MD' })
    assert.equal(r.status, 200, r.message)
    assert.equal((await api(PM.token).post(`${R}/${r.data.id}/submit`)).status, 200)
    assert.equal((await api(PM.token).post(`${R}/${r.data.id}/approve`, {})).status, 200)
    const before = await filters()
    assert.equal(before.data.requirementDocs.find(x => String(x.id) === String(r.data.id))?.count, 0, '生成前 0 条也在')
    const ex = await api(PM.token).post(`${R}/${r.data.id}/extract`)
    assert.equal(ex.status, 200, ex.message)
    assert.equal(ex.data.items.length, 3)
    const c = await api(PM.token).post(`${R}/${r.data.id}/functions/confirm`, { items: ex.data.items })
    assert.equal(c.status, 200, c.message)
    return r.data
  }
})
