// 0.7.0 P2-b 需求文档标注  POST /:id/annotations、GET /:id/annotations、POST /annotations/:id/resolve
// 规则: ① 看得到文档的人都能标(工程师成员也行), 记当前版本号与作者; 刷新(重新 GET)仍在, 按位置排
//       ② 校验: 空原文 / 偏移不对 → 400; 没正文的文档 → 400; 数据范围外 404
//       ③ 标记已解决: 不删, resolved_at / resolved_by 有值, 写 audit; 再置 false 重新打开; 重复置 true 不刷时间
//       ④ 文档版本变了: 旧标注 stale=true(前端按 quote 重新找)
// 自建项目 + 三个账号, after 里全删
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { createDoc } from '../../src/services/requirementDocs.js'
import { api, createTestUser, uniqName } from './helpers.js'

const R = '/api/fde/requirement-docs'

describe('需求文档标注 P2-b', () => {
  let PM, ENG, OUT, P, doc, emptyDoc
  let pm, eng, out
  before(async () => {
    ;[PM, ENG, OUT] = await Promise.all([
      createTestUser('MANAGER', { name: uniqName('标注经理') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('标注工程师') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('局外工程师') })
    ])
    pm = api(PM.token); eng = api(ENG.token); out = api(OUT.token)
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    P = await prisma.project.create({
      data: { code: `UT-AN-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('标注项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
    const engRow = await prisma.engineer.findUnique({ where: { userId: BigInt(ENG.id) } })
    await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(ENG.id), engineerId: engRow.id, roleInProject: 'DEV' } })
    doc = await createDoc(prisma, { projectId: P.id, title: '标注RD', docType: 'MD', contentMd: '# 标注RD\n\n客户现有仓库靠纸质单据流转。\n\n本期只做成品仓。\n', createdBy: BigInt(PM.id) })
    emptyDoc = await createDoc(prisma, { projectId: P.id, title: '扫描件', docType: 'PDF', contentMd: null, createdBy: BigInt(PM.id) })
  })
  after(async () => {
    if (!P) return
    const docs = await prisma.requirementDoc.findMany({ where: { projectId: P.id }, select: { id: true } })
    const anns = await prisma.docAnnotation.findMany({ where: { docId: { in: docs.map(d => d.id) } }, select: { id: true } })
    await prisma.auditLog.deleteMany({ where: { resourceType: 'doc_annotation', resourceId: { in: anns.map(a => a.id) } } })
    await prisma.docAnnotation.deleteMany({ where: { docId: { in: docs.map(d => d.id) } } })
    await prisma.requirementDoc.deleteMany({ where: { projectId: P.id } })
    await prisma.projectMember.deleteMany({ where: { projectId: P.id } })
    await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    for (const u of [PM, ENG, OUT].filter(Boolean)) await u.cleanup()
  })

  const body = (quote, start, extra = {}) => ({ quote, startOffset: start, endOffset: start + quote.length, ...extra })
  let a1, a2

  test('① 标注: 经理 / 工程师成员都能标; 记版本与作者; 重新 GET 仍在, 按位置排', async () => {
    const r1 = await eng.post(`${R}/${doc.id}/annotations`, body('本期只做成品仓', 26, { anchorRef: '5' }))
    assert.equal(r1.status, 200, r1.message)
    a1 = r1.data
    assert.equal(a1.docVersion, 1)
    assert.equal(a1.authorName, ENG.name)
    assert.equal(a1.anchorRef, '5')
    assert.equal(a1.resolved, false)
    assert.equal(a1.stale, false)
    const r2 = await pm.post(`${R}/${doc.id}/annotations`, body('纸质单据', 11))
    assert.equal(r2.status, 200, r2.message)
    a2 = r2.data
    const list = await pm.get(`${R}/${doc.id}/annotations`)
    assert.equal(list.status, 200)
    assert.deepEqual(list.data.list.map(a => a.quote), ['纸质单据', '本期只做成品仓'], '按起点排')
    assert.equal(list.data.openCount, 2)
    const audit = await prisma.auditLog.findFirst({ where: { resourceType: 'doc_annotation', resourceId: BigInt(a1.id) } })
    assert.equal(audit.action, 'REQDOC_ANNOTATION_CREATE')
  })

  test('② 校验与范围: 偏移对不上 / 空原文 → 400; 没正文的文档 400; 范围外 404; 不存在的标注 404', async () => {
    assert.equal((await pm.post(`${R}/${doc.id}/annotations`, { quote: '纸质', startOffset: 11, endOffset: 20 })).status, 400)
    assert.equal((await pm.post(`${R}/${doc.id}/annotations`, { quote: ' ', startOffset: 0, endOffset: 1 })).status, 400)
    assert.equal((await pm.post(`${R}/${emptyDoc.id}/annotations`, body('x', 0))).status, 400)
    assert.equal((await out.post(`${R}/${doc.id}/annotations`, body('纸质', 11))).status, 404)
    assert.equal((await out.get(`${R}/${doc.id}/annotations`)).status, 404)
    assert.equal((await out.post(`${R}/annotations/${a1.id}/resolve`, {})).status, 404)
    assert.equal((await pm.post(`${R}/annotations/999999999999/resolve`, {})).status, 404)
    assert.equal((await pm.post(`${R}/annotations/${a1.id}/resolve`, { resolved: 'yes' })).status, 400)
  })

  test('③ 标记已解决: 不删, 记谁何时; 重复置不刷时间; 可重新打开; 每次变化写 audit', async () => {
    const r = await pm.post(`${R}/annotations/${a1.id}/resolve`, {})
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.resolved, true)
    assert.equal(r.data.resolvedByName, PM.name)
    const again = await eng.post(`${R}/annotations/${a1.id}/resolve`, { resolved: true })
    assert.equal(new Date(again.data.resolvedAt).getTime(), new Date(r.data.resolvedAt).getTime(), '重复置不刷时间 / 解决人')
    assert.equal(again.data.resolvedByName, PM.name)
    const list = await pm.get(`${R}/${doc.id}/annotations`)
    assert.equal(list.data.total, 2, '已解决的不删')
    assert.equal(list.data.openCount, 1)
    const re = await eng.post(`${R}/annotations/${a1.id}/resolve`, { resolved: false })
    assert.equal(re.data.resolved, false)
    assert.equal(re.data.resolvedBy, null)
    const audits = await prisma.auditLog.findMany({ where: { resourceType: 'doc_annotation', resourceId: BigInt(a1.id) }, orderBy: { id: 'asc' } })
    assert.deepEqual(audits.map(a => a.action), ['REQDOC_ANNOTATION_CREATE', 'REQDOC_ANNOTATION_RESOLVE', 'REQDOC_ANNOTATION_REOPEN'])
  })

  test('④ 文档版本变了: 旧标注 stale=true', async () => {
    await prisma.requirementDoc.update({ where: { id: doc.id }, data: { version: 2 } })
    const list = await pm.get(`${R}/${doc.id}/annotations`)
    assert.ok(list.data.list.every(a => a.stale && a.docVersion === 1))
    const r = await pm.post(`${R}/${doc.id}/annotations`, body('客户', 9))
    assert.equal(r.data.docVersion, 2)
    assert.equal(r.data.stale, false)
  })
})
