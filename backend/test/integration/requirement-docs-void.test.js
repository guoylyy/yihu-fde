// 0.7.7 需求文档「移除 / 作废」+ 作废审批(老板: 「需求文档需要有移除或者作废的功能, 同样也要审批, 如果是草稿的就不要审批了」)
// 用例矩阵:
//   ① 草稿删除: 删除 → 列表默认消失、库内 deleted_at / deleted_by 非空、功能解除绑定转手工; 「已删除」筛得到; ADMIN 恢复后回来、功能挂回
//   ② 已驳回: 项目负责人(非创建人)可删
//   ③ 审批中直接删 → 409 DELETE_NOT_ALLOWED(next=REVOKE); 撤回后再删 200
//   ④ 已批准直接删 → 409(next=VOID)
//   ⑤ 已批准作废 DETACH: 3 个功能 → 申请 → 另一管理员批准 → VOIDED; 3 个功能仍在、requirementDocId 空、fromVoidedDoc、detachedDoc 带原文档号;
//      文档筛选不再出现(includeVoided=1 才有); 文档只读(评论 / 改内容 / 删除 409)
//   ⑥ 已批准作废 ARCHIVE: 2 个功能 → 通过后 ARCHIVED, 看板默认不显示
//   ⑦ 驳回作废: 文档仍 APPROVED, 轨迹 VOID_SUBMIT + VOID_REJECT; 驳回要意见; 可再申请
//   ⑧ 权限: 工程师删别人草稿 403 / 工程师提作废 403 / 商务(非负责人)审批作废 403 / ADMIN 自提自批 200(selfApproved) / 负责人删工程师草稿 200 / 工程师恢复 403
//   ⑨ 重复申请 409 VOID_PENDING(含并发两条只成一条)
//   ⑩ 参数: 原因 < 5 字 400, handleFunctions 非法 400, 草稿申请作废 400
// 造数用 B077 前缀, 自建项目 + 账号, after 里全删
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { api, createTestUser, uniqName, TIMELINE } from './helpers.js'

const R = '/api/fde/requirement-docs'
const T = '/api/fde/tasks'
const mdOf = (title, n) => `# ${title}\n\n## 四、功能清单\n\n| 编号 | 功能名称 | 交互要求 |\n|---|---|---|\n${Array.from({ length: n }, (_, i) => `| F-${i + 1} | B077 功能 ${i + 1} | 点开弹窗 |`).join('\n')}\n`

describe('0.7.7 需求文档移除 / 作废 + 作废审批', () => {
  let BOSS, BOSS2, PM, BIZ, ENG, ENG2, P

  before(async () => {
    ;[BOSS, BOSS2, PM, BIZ, ENG, ENG2] = await Promise.all([
      createTestUser('ADMIN', { name: uniqName('B077老板') }),
      createTestUser('ADMIN', { name: uniqName('B077老板2') }),
      createTestUser('MANAGER', { name: uniqName('B077负责人') }),
      createTestUser('MANAGER', { name: uniqName('B077商务') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B077工程师') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B077工程师2') })
    ])
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(customer, '库里至少要有一个客户')
    P = await prisma.project.create({
      data: { code: `B077-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('B077项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
    for (const [u, role] of [[BIZ, 'PM'], [ENG, 'DEV'], [ENG2, 'DEV']]) {
      await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(u.id), roleInProject: role } })
    }
  })

  after(async () => {
    const all = (await prisma.requirementDoc.findMany({ where: { projectId: P?.id ?? -1n }, select: { id: true } })).map(d => d.id)
    const taskIds = (await prisma.task.findMany({ where: { projectId: P?.id ?? -1n }, select: { id: true } })).map(t => t.id)
    await prisma.deliveryLog.deleteMany({ where: { functionId: { in: taskIds } } })
    await prisma.auditLog.deleteMany({ where: { resourceType: 'requirement_doc', resourceId: { in: all } } })
    await prisma.task.deleteMany({ where: { projectId: P?.id ?? -1n } })
    await prisma.docVoidRequest.deleteMany({ where: { docId: { in: all } } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: all } } })
    await prisma.docComment.deleteMany({ where: { docId: { in: all } } })
    await prisma.requirementDoc.deleteMany({ where: { id: { in: all } } })
    if (P) {
      await prisma.projectMember.deleteMany({ where: { projectId: P.id } })
      await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    }
    for (const u of [BOSS, BOSS2, PM, BIZ, ENG, ENG2].filter(Boolean)) await u.cleanup()
  })

  // ---------- 小工具 ----------
  /** who 建一份草稿(带 n 个已确认功能), 返回 {id, docNo, taskIds} */
  const draft = async (who, n = 0) => {
    const title = uniqName('B077RD')
    const r = await api(who.token).post(R, { ...TIMELINE, projectId: String(P.id), title, contentMd: mdOf(title, Math.max(n, 1)), docType: 'MD' })
    assert.equal(r.status, 200, r.message)
    let taskIds = []
    if (n) {
      const items = Array.from({ length: n }, (_, i) => ({ itemNo: `F-${i + 1}`, name: `B077 功能 ${i + 1}`, interaction: '点开弹窗' }))
      const c = await api(who.token).post(`${R}/${r.data.id}/functions/confirm`, { items })
      assert.equal(c.status, 200, c.message)
      taskIds = c.data.createdIds.map(String)
    }
    return { ...r.data, taskIds }
  }
  const submit = async (who, d) => {
    const s = await api(who.token).post(`${R}/${d.id}/submit`)
    assert.equal(s.status, 200, s.message)
  }
  /** PM 建 + 提交, BOSS 批准: 已批准且带 n 个功能 */
  const approved = async n => {
    const d = await draft(PM, n)
    await submit(PM, d)
    const a = await api(BOSS.token).post(`${R}/${d.id}/approve`)
    assert.equal(a.status, 200, a.message)
    return d
  }
  const dbDoc = id => prisma.requirementDoc.findUnique({ where: { id: BigInt(id) } })
  const dbTasks = ids => prisma.task.findMany({ where: { id: { in: ids.map(BigInt) } }, orderBy: { id: 'asc' } })
  const listIds = async (who, q = '') => (await api(who.token).get(`${R}?projectId=${P.id}${q}`)).data.list.map(x => String(x.id))
  const filterIds = async (q = '') => (await api(BOSS.token).get(`${T}/filters?projectId=${P.id}${q}`)).data.requirementDocs.map(x => String(x.id))
  const voidReq = (who, d, body = { reason: 'B077 客户取消本期需求', handleFunctions: 'DETACH' }) => api(who.token).post(`${R}/${d.id}/void-requests`, body)
  const approveVoid = (who, d, rid, comment) => api(who.token).post(`${R}/${d.id}/void-requests/${rid}/approve`, comment ? { comment } : {})
  const rejectVoid = (who, d, rid, comment) => api(who.token).post(`${R}/${d.id}/void-requests/${rid}/reject`, comment ? { comment } : {})

  test('① 草稿删除: 列表消失 / deleted_at 非空 / 「已删除」筛可见 / 功能转手工; ADMIN 恢复后回来且功能挂回', async () => {
    const d = await draft(ENG, 2)
    const del = await api(ENG.token).del(`${R}/${d.id}`)
    assert.equal(del.status, 200, del.message)
    assert.equal(del.data.detachedCount, 2)
    assert.ok(!(await listIds(ENG)).includes(String(d.id)), '默认列表不再出现')
    const row = await dbDoc(d.id)
    assert.ok(row.deletedAt, 'deleted_at 非空')
    assert.equal(String(row.deletedBy), String(ENG.id))
    assert.equal(row.status, 'DRAFT', '软删不改状态')
    const ts = await dbTasks(d.taskIds)
    assert.equal(ts.length, 2, '功能不删')
    assert.ok(ts.every(t => t.requirementDocId === null && String(t.detachedDocId) === String(d.id) && t.fromVoidedDoc === false && t.deletedAt === null))
    // 「已删除」筛 / includeDeleted 能看到, 且带删除人
    const onlyDeleted = await api(ENG.token).get(`${R}?projectId=${P.id}&status=DELETED`)
    const hit = onlyDeleted.data.list.find(x => String(x.id) === String(d.id))
    assert.ok(hit, 'status=DELETED 筛得到')
    assert.equal(hit.deleted, true)
    assert.equal(hit.deletedByName, ENG.name)
    assert.ok(onlyDeleted.data.list.every(x => x.deleted), 'status=DELETED 只列已删除')
    assert.ok((await listIds(ENG, '&includeDeleted=1')).includes(String(d.id)))
    assert.equal(hit.viewer.canRestore, false, '工程师不能恢复')
    // 详情 404(已删)
    assert.equal((await api(ENG.token).get(`${R}/${d.id}`)).status, 404)
    // 恢复(ADMIN)
    const rs = await api(BOSS.token).post(`${R}/${d.id}/restore`)
    assert.equal(rs.status, 200, rs.message)
    assert.equal(rs.data.reboundCount, 2)
    assert.ok((await listIds(ENG)).includes(String(d.id)), '恢复后回到列表')
    const back = await dbDoc(d.id)
    assert.equal(back.deletedAt, null)
    assert.equal(back.deletedBy, null)
    assert.ok((await dbTasks(d.taskIds)).every(t => String(t.requirementDocId) === String(d.id) && t.detachedDocId === null), '功能挂回')
    const trail = await prisma.auditLog.findMany({ where: { resourceType: 'requirement_doc', resourceId: BigInt(d.id), action: { in: ['REQDOC_DELETE', 'REQDOC_RESTORE'] } }, orderBy: { id: 'asc' } })
    assert.deepEqual(trail.map(a => a.action), ['REQDOC_DELETE', 'REQDOC_RESTORE'])
    // 恢复未删除的 → 400
    assert.equal((await api(BOSS.token).post(`${R}/${d.id}/restore`)).status, 400)
  })

  test('② 已驳回: 项目负责人(非创建人)可以删', async () => {
    const d = await draft(ENG)
    await submit(ENG, d)
    const rj = await api(BOSS.token).post(`${R}/${d.id}/reject`, { comment: 'B077 驳回' })
    assert.equal(rj.status, 200, rj.message)
    const list = await api(PM.token).get(`${R}?projectId=${P.id}`)
    assert.equal(list.data.list.find(x => String(x.id) === String(d.id)).viewer.canDelete, true)
    const del = await api(PM.token).del(`${R}/${d.id}`)
    assert.equal(del.status, 200, del.message)
    assert.ok((await dbDoc(d.id)).deletedAt)
  })

  test('③ 审批中直接删 → 409 提示先撤回; 撤回后再删成功', async () => {
    const d = await draft(ENG)
    await submit(ENG, d)
    const del = await api(ENG.token).del(`${R}/${d.id}`)
    assert.equal(del.status, 409)
    assert.equal(del.raw.error, 'DELETE_NOT_ALLOWED')
    assert.equal(del.code, 8312)
    assert.equal(del.data.next, 'REVOKE')
    assert.match(del.message, /撤回/)
    assert.equal((await dbDoc(d.id)).deletedAt, null)
    const rv = await api(ENG.token).post(`${R}/${d.id}/revoke`)
    assert.equal(rv.status, 200, rv.message)
    const del2 = await api(ENG.token).del(`${R}/${d.id}`)
    assert.equal(del2.status, 200, del2.message)
  })

  test('④ 已批准直接删 → 409(next=VOID, 只能申请作废)', async () => {
    const d = await approved(0)
    const del = await api(BOSS.token).del(`${R}/${d.id}`)
    assert.equal(del.status, 409)
    assert.equal(del.data.next, 'VOID')
    assert.match(del.message, /作废/)
  })

  test('⑤ 已批准作废 DETACH: 3 个功能保留并解除绑定, 文档 VOIDED 只读, 筛选里不再出现', async () => {
    const d = await approved(3)
    assert.ok((await filterIds()).includes(String(d.id)), '作废前筛选里有')
    const sub = await voidReq(BIZ, d)
    assert.equal(sub.status, 200, sub.message)
    assert.equal(sub.data.status, 'PENDING')
    assert.equal(sub.data.affectedCount, 3)
    assert.equal(sub.data.handleFunctions, 'DETACH')
    // 在途: 文档仍已批准, 详情带 voidRequest; 审批人看到可批
    const det = await api(BOSS2.token).get(`${R}/${d.id}`)
    assert.equal(det.data.status, 'APPROVED')
    assert.equal(String(det.data.voidRequest.id), String(sub.data.id))
    assert.equal(det.data.voidRequest.requestedByName, BIZ.name)
    assert.equal(det.data.viewer.canDecideVoid, true)
    assert.equal(det.data.viewer.selfDecideVoid, false)
    assert.equal((await api(BIZ.token).get(`${R}/${d.id}`)).data.viewer.canDecideVoid, false, '商务(非负责人)不能批')
    const ok = await approveVoid(BOSS2, d, sub.data.id, '同意作废')
    assert.equal(ok.status, 200, ok.message)
    assert.equal(ok.data.status, 'VOIDED')
    assert.equal(ok.data.affectedCount, 3)
    assert.equal(ok.data.selfApproved, false)
    const row = await dbDoc(d.id)
    assert.equal(row.status, 'VOIDED')
    assert.ok(row.voidedAt)
    assert.equal(String(row.voidedBy), String(BOSS2.id))
    assert.equal(row.voidReason, 'B077 客户取消本期需求')
    assert.equal(row.voidHandleFunctions, 'DETACH')
    const ts = await dbTasks(d.taskIds)
    assert.equal(ts.length, 3, '3 个功能仍在')
    assert.ok(ts.every(t => t.requirementDocId === null && t.fromVoidedDoc === true && String(t.detachedDocId) === String(d.id) && t.status === 'TODO' && t.deletedAt === null))
    // 功能侧: 列表 / 详情 带 fromVoidedDoc + 原文档号
    const tl = await api(BOSS.token).get(`${T}?projectId=${P.id}&page_size=100`)
    const mine = tl.data.list.filter(t => d.taskIds.includes(String(t.id)))
    assert.equal(mine.length, 3, '看板照常显示')
    assert.ok(mine.every(t => t.fromVoidedDoc === true && t.requirementDoc === null && t.detachedDoc?.docNo === d.docNo && t.detachedDoc.voided === true))
    const td = await api(BOSS.token).get(`${T}/${d.taskIds[0]}`)
    assert.equal(td.data.fromVoidedDoc, true)
    assert.equal(td.data.detachedDoc.docNo, d.docNo)
    // 筛选: 默认不再出现, includeVoided=1 才有
    assert.ok(!(await filterIds()).includes(String(d.id)), '文档筛选里不再出现')
    assert.ok((await filterIds('&includeVoided=1')).includes(String(d.id)))
    assert.ok(!(await listIds(BOSS)).includes(String(d.id)), '文档列表默认不含已作废')
    assert.ok((await listIds(BOSS, '&includeVoided=1')).includes(String(d.id)))
    assert.ok((await listIds(BOSS, '&status=VOIDED')).includes(String(d.id)))
    // 详情: 作废信息 + 当时挂着的功能
    const vd = await api(BOSS.token).get(`${R}/${d.id}`)
    assert.equal(vd.data.voided, true)
    assert.equal(vd.data.voidedByName, BOSS2.name)
    assert.equal(vd.data.voidRequest, null)
    assert.equal(vd.data.detachedFunctions.length, 3)
    assert.deepEqual(vd.data.approvals.map(a => a.action), ['SUBMIT', 'APPROVE', 'VOID_SUBMIT', 'VOID_APPROVE'])
    // 只读
    const cm = await api(BOSS.token).post(`${R}/${d.id}/comments`, { body: 'B077 作废后评论' })
    assert.equal(cm.status, 409)
    assert.equal(cm.raw.error, 'DOC_VOIDED')
    assert.equal((await api(BOSS.token).put(`${R}/${d.id}`, { title: 'x' })).status, 409)
    assert.equal((await api(BOSS.token).del(`${R}/${d.id}`)).status, 409)
    assert.equal((await voidReq(BOSS, d)).status, 400, '已作废不能再申请')
  })

  test('⑥ 已批准作废 ARCHIVE: 2 个功能一并归档, 看板默认不显示', async () => {
    const d = await approved(2)
    const sub = await voidReq(PM, d, { reason: 'B077 方案整体换掉', handleFunctions: 'ARCHIVE' })
    assert.equal(sub.status, 200, sub.message)
    const ok = await approveVoid(BOSS, d, sub.data.id)
    assert.equal(ok.status, 200, ok.message)
    assert.equal(ok.data.affectedCount, 2)
    const ts = await dbTasks(d.taskIds)
    assert.equal(ts.length, 2)
    assert.ok(ts.every(t => t.status === 'ARCHIVED' && t.archivedAt && String(t.requirementDocId) === String(d.id) && t.fromVoidedDoc === false))
    const tl = await api(BOSS.token).get(`${T}?projectId=${P.id}&page_size=100`)
    assert.ok(!tl.data.list.some(t => d.taskIds.includes(String(t.id))), '看板默认不显示归档')
    const arch = await api(BOSS.token).get(`${T}?projectId=${P.id}&archived=true&page_size=100`)
    assert.equal(arch.data.list.filter(t => d.taskIds.includes(String(t.id))).length, 2, '归档里看得到')
    assert.ok(!(await filterIds()).includes(String(d.id)))
    const vr = await prisma.docVoidRequest.findUnique({ where: { id: BigInt(sub.data.id) } })
    assert.equal(vr.status, 'APPROVED')
    assert.equal(vr.pendingSlot, null)
    assert.deepEqual(vr.affected.map(a => a.from), ['TODO', 'TODO'])
  })

  test('⑦ 驳回作废: 文档仍已批准, 轨迹 VOID_SUBMIT + VOID_REJECT; 驳回要意见; 可再申请', async () => {
    const d = await approved(1)
    const sub = await voidReq(BIZ, d)
    assert.equal(sub.status, 200, sub.message)
    const noComment = await rejectVoid(PM, d, sub.data.id)
    assert.equal(noComment.status, 422)
    const rj = await rejectVoid(PM, d, sub.data.id, 'B077 还要继续做')
    assert.equal(rj.status, 200, rj.message)
    assert.equal(rj.data.status, 'APPROVED')
    assert.equal((await dbDoc(d.id)).status, 'APPROVED')
    const trail = await prisma.docApproval.findMany({ where: { docId: BigInt(d.id), action: { startsWith: 'VOID_' } }, orderBy: { id: 'asc' } })
    assert.deepEqual(trail.map(a => a.action), ['VOID_SUBMIT', 'VOID_REJECT'])
    assert.equal(trail[0].comment, 'B077 客户取消本期需求')
    assert.equal(trail[1].comment, 'B077 还要继续做')
    assert.equal((await dbTasks(d.taskIds))[0].requirementDocId?.toString(), String(d.id), '功能不动')
    // 已驳回的那条不能再批
    assert.equal((await approveVoid(BOSS, d, sub.data.id)).status, 400)
    const again = await voidReq(BIZ, d)
    assert.equal(again.status, 200, again.message)
    assert.notEqual(String(again.data.id), String(sub.data.id))
  })

  test('⑧ 权限六条: 工程师删别人草稿 403 / 工程师提作废 403 / 商务审批作废 403 / 工程师恢复 403 / 负责人删工程师草稿 200 / ADMIN 自提自批 200', async () => {
    // a 工程师删别人的草稿
    const other = await draft(ENG2)
    const a = await api(ENG.token).del(`${R}/${other.id}`)
    assert.equal(a.status, 403)
    assert.equal(a.raw.error, 'FORBIDDEN')
    assert.equal((await dbDoc(other.id)).deletedAt, null)
    // b 工程师对已批准文档提作废(没有 milestone.manage)
    const d = await approved(1)
    const b = await voidReq(ENG, d)
    assert.equal(b.status, 403)
    assert.equal(b.code, 1003)
    // c 商务(MANAGER、项目成员、非负责人)审批作废
    const sub = await voidReq(BIZ, d)
    assert.equal(sub.status, 200, sub.message)
    const c = await approveVoid(BIZ, d, sub.data.id)
    assert.equal(c.status, 403)
    assert.equal(c.raw.error, 'FORBIDDEN')
    assert.equal((await rejectVoid(BIZ, d, sub.data.id, 'B077 越权驳回')).status, 403)
    assert.equal((await dbDoc(d.id)).status, 'APPROVED')
    await rejectVoid(PM, d, sub.data.id, 'B077 收尾')
    // d 工程师恢复
    await api(ENG2.token).del(`${R}/${other.id}`)
    const dd = await api(ENG.token).post(`${R}/${other.id}/restore`)
    assert.equal(dd.status, 403)
    // e 负责人删工程师的草稿
    const engDraft = await draft(ENG)
    const e = await api(PM.token).del(`${R}/${engDraft.id}`)
    assert.equal(e.status, 200, e.message)
    // f ADMIN 自提自批
    const own = await approved(1)
    const s2 = await voidReq(BOSS, own, { reason: 'B077 老板自己撤掉', handleFunctions: 'DETACH' })
    assert.equal(s2.status, 200, s2.message)
    const det = await api(BOSS.token).get(`${R}/${own.id}`)
    assert.equal(det.data.viewer.selfDecideVoid, true)
    const f = await approveVoid(BOSS, own, s2.data.id)
    assert.equal(f.status, 200, f.message)
    assert.equal(f.data.selfApproved, true)
    const last = await prisma.docApproval.findFirst({ where: { docId: BigInt(own.id), action: 'VOID_APPROVE' } })
    assert.equal(last.selfApproved, true)
    const audit = await prisma.auditLog.findFirst({ where: { resourceType: 'requirement_doc', resourceId: BigInt(own.id), action: 'REQDOC_VOID_APPROVE' } })
    assert.equal(audit.details.summary, '自批（ADMIN）')
  })

  test('⑨ 重复申请 → 409 VOID_PENDING; 并发两条只成一条', async () => {
    const d = await approved(0)
    const first = await voidReq(PM, d)
    assert.equal(first.status, 200, first.message)
    const dup = await voidReq(BIZ, d)
    assert.equal(dup.status, 409)
    assert.equal(dup.raw.error, 'VOID_PENDING')
    assert.equal(dup.code, 8311)
    await rejectVoid(BOSS, d, first.data.id, 'B077 并发前清掉')
    const both = await Promise.all([voidReq(PM, d), voidReq(BIZ, d)])
    assert.deepEqual(both.map(r => r.status).sort(), [200, 409])
    assert.equal(await prisma.docVoidRequest.count({ where: { docId: BigInt(d.id), status: 'PENDING' } }), 1)
  })

  test('⑩ 参数校验: 原因 < 5 字 400 / handleFunctions 非法 400 / 草稿申请作废 400', async () => {
    const d = await approved(0)
    const short = await voidReq(PM, d, { reason: '不要了', handleFunctions: 'DETACH' })
    assert.equal(short.status, 400)
    assert.match(short.message, /5/)
    assert.equal((await voidReq(PM, d, { reason: 'B077 理由足够长', handleFunctions: 'DELETE' })).status, 400)
    assert.equal((await voidReq(PM, d, { reason: 'B077 理由足够长' })).status, 400)
    const dr = await draft(PM)
    const onDraft = await voidReq(PM, dr)
    assert.equal(onDraft.status, 400)
    assert.match(onDraft.message, /直接删除/)
    assert.equal(await prisma.docVoidRequest.count({ where: { docId: { in: [BigInt(d.id), BigInt(dr.id)] } } }), 0)
  })
})
