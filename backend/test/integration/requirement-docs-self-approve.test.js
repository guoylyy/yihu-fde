// 0.7.3 管理员 / 项目负责人 / 总经理可以批准自己提交的需求文档(老板 2026-12-13 口径, 覆盖需求文档 v1.3 §4.6)
// 用例矩阵(每条一个断言主旨):
//   ① ADMIN 提交 → 本人批准 → 200, selfApproved=true(该 ADMIN 不是本项目负责人)
//   ② 项目负责人提交 → 本人批准 → 200, selfApproved=true
//   ③ 项目负责人提交 → 别的 ADMIN 批准 → 200, selfApproved=false
//   ④ 工程师提交 → 本人批准 → 403, 原错误码不变(工程师没有 milestone.manage: 1003)
//   ⑤ 商务(MANAGER 角色、项目成员、非本项目负责人)提交 → 本人批准 → 403 SELF_APPROVAL_FORBIDDEN 8302
//   ⑥ 非本项目负责人、同公司的 ADMIN → 批准工程师提交的文档 → 200, selfApproved=false
//   ⑦ 审批轨迹: 提交 + 批准两条, 自批那条 selfApproved=true; 审计 summary「自批（ADMIN）」/「自批（项目负责人）」; 导出轨迹带「（自批）」
//   ⑧ 详情 viewerSelfApprove 与后端判定一致
// 自建一个项目 + 五个账号, after 里全删
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { api, createTestUser, uniqName, BASE, TIMELINE } from './helpers.js'

const R = '/api/fde/requirement-docs'
const MD = '# 自批验证 需求文档\n\n## 四、功能清单\n\n| 优先级 | 编号 | 功能名称 | 验收标准 |\n|---|---|---|---|\n| P0 | F-01 | 自批验证功能 | 能批 |\n'

describe('0.7.3 需求文档自批', () => {
  let BOSS, BOSS2, PM, BIZ, ENG, P

  before(async () => {
    ;[BOSS, BOSS2, PM, BIZ, ENG] = await Promise.all([
      createTestUser('ADMIN', { name: uniqName('自批老板') }),
      createTestUser('ADMIN', { name: uniqName('自批老板2') }),
      createTestUser('MANAGER', { name: uniqName('自批负责人') }),
      createTestUser('MANAGER', { name: uniqName('自批商务') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('自批工程师') })
    ])
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(customer, '库里至少要有一个客户')
    P = await prisma.project.create({
      data: { code: `UT-RDSELF-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('自批项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
    await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(BIZ.id), roleInProject: 'PM' } })
    await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(ENG.id), roleInProject: 'DEV' } })
  })

  after(async () => {
    const all = (await prisma.requirementDoc.findMany({ where: { projectId: P?.id ?? -1n }, select: { id: true } })).map(d => d.id)
    await prisma.auditLog.deleteMany({ where: { resourceType: 'requirement_doc', resourceId: { in: all } } })
    await prisma.task.deleteMany({ where: { projectId: P?.id ?? -1n } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: all } } })
    await prisma.requirementDoc.deleteMany({ where: { id: { in: all } } })
    if (P) {
      await prisma.projectMember.deleteMany({ where: { projectId: P.id } })
      await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    }
    for (const u of [BOSS, BOSS2, PM, BIZ, ENG].filter(Boolean)) await u.cleanup()
  })

  /** who 新建并提交一份文档, 返回文档 */
  const submitted = async who => {
    const r = await api(who.token).post(R, { ...TIMELINE, projectId: String(P.id), title: uniqName('自批RD'), contentMd: MD, docType: 'MD' })
    assert.equal(r.status, 200, r.message)
    const s = await api(who.token).post(`${R}/${r.data.id}/submit`)
    assert.equal(s.status, 200, s.message)
    return r.data
  }
  const approvalsOf = docId => prisma.docApproval.findMany({ where: { docId: BigInt(docId) }, orderBy: { id: 'asc' } })
  const approveAudit = docId => prisma.auditLog.findFirst({ where: { resourceType: 'requirement_doc', resourceId: BigInt(docId), action: 'REQDOC_APPROVE' } })

  test('① ADMIN 提交 → ADMIN 本人批准 → 200, selfApproved=true', async () => {
    const d = await submitted(BOSS)
    const r = await api(BOSS.token).post(`${R}/${d.id}/approve`, { comment: '自己批' })
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.status, 'APPROVED')
    assert.equal(r.data.approval.selfApproved, true)
    const last = (await approvalsOf(d.id)).at(-1)
    assert.equal(last.action, 'APPROVE')
    assert.equal(last.selfApproved, true)
    const audit = await approveAudit(d.id)
    assert.equal(audit.details.selfApproved, true)
    assert.deepEqual(audit.details.selfApproveBasis, ['ADMIN'])
    assert.equal(audit.details.summary, '自批（ADMIN）')
  })

  test('② 项目负责人提交 → 本人批准 → 200, selfApproved=true', async () => {
    const d = await submitted(PM)
    const r = await api(PM.token).post(`${R}/${d.id}/approve`)
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.approval.selfApproved, true)
    assert.equal((await approvalsOf(d.id)).at(-1).selfApproved, true)
    const audit = await approveAudit(d.id)
    assert.deepEqual(audit.details.selfApproveBasis, ['PROJECT_MANAGER'])
    assert.equal(audit.details.summary, '自批（项目负责人）')
  })

  test('③ 项目负责人提交 → 别的 ADMIN 批准 → 200, selfApproved=false', async () => {
    const d = await submitted(PM)
    const r = await api(BOSS2.token).post(`${R}/${d.id}/approve`)
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.approval.selfApproved, false)
    assert.equal((await approvalsOf(d.id)).at(-1).selfApproved, false)
    const audit = await approveAudit(d.id)
    assert.equal(audit.details.selfApproved, undefined, '非自批不写自批标记')
    assert.equal(audit.details.summary, undefined)
  })

  test('④ 工程师提交 → 本人批准 → 403, 原错误码不变(1003 缺少 milestone.manage), 状态不变', async () => {
    const d = await submitted(ENG)
    const r = await api(ENG.token).post(`${R}/${d.id}/approve`)
    assert.equal(r.status, 403)
    assert.equal(r.code, 1003)
    assert.equal((await prisma.requirementDoc.findUnique({ where: { id: BigInt(d.id) } })).status, 'PENDING_REVIEW')
  })

  test('⑤ 商务(MANAGER、非本项目负责人)提交 → 本人批准 → 403 SELF_APPROVAL_FORBIDDEN 8302', async () => {
    const d = await submitted(BIZ)
    const r = await api(BIZ.token).post(`${R}/${d.id}/approve`)
    assert.equal(r.status, 403)
    assert.equal(r.raw.error, 'SELF_APPROVAL_FORBIDDEN')
    assert.equal(r.code, 8302)
    assert.equal((await prisma.requirementDoc.findUnique({ where: { id: BigInt(d.id) } })).status, 'PENDING_REVIEW')
    assert.equal((await approvalsOf(d.id)).length, 1, '失败的批准不写 doc_approval')
    // 撤回不受影响: 提交人照样能撤回
    const rv = await api(BIZ.token).post(`${R}/${d.id}/revoke`)
    assert.equal(rv.status, 200, rv.message)
  })

  test('⑥ 非本项目负责人、同公司的 ADMIN → 批准(工程师提交的) → 200, selfApproved=false', async () => {
    const d = await submitted(ENG)
    const r = await api(BOSS.token).post(`${R}/${d.id}/approve`)
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.approval.selfApproved, false)
  })

  test('⑦ 审批轨迹完整: 提交 + 批准两条, 自批那条看得出 selfApproved; 导出带「（自批）」', async () => {
    const d = await submitted(PM)
    await api(PM.token).post(`${R}/${d.id}/approve`, { comment: '负责人自批' })
    const detail = await api(PM.token).get(`${R}/${d.id}`)
    assert.equal(detail.status, 200, detail.message)
    const trail = detail.data.approvals
    assert.deepEqual(trail.map(a => [a.action, a.selfApproved]), [['SUBMIT', false], ['APPROVE', true]])
    assert.equal(trail[1].operatorName, PM.name)
    const list = await api(PM.token).get(`${R}?projectId=${P.id}`)
    assert.equal(list.data.list.find(x => String(x.id) === String(d.id)).lastDecision.selfApproved, true)
    const ex = await fetch(`${BASE}${R}/${d.id}/export`, { headers: { Authorization: `Bearer ${PM.token}` } })
    const md = await ex.text()
    assert.match(md, /批准（自批）/)
  })

  test('⑧ 详情 viewerSelfApprove: ADMIN / 负责人 allowed, 商务 / 工程师不 allowed', async () => {
    const d = await submitted(PM)
    const view = async who => (await api(who.token).get(`${R}/${d.id}`)).data.viewerSelfApprove
    assert.deepEqual(await view(BOSS), { allowed: true, basis: ['ADMIN'] })
    assert.deepEqual(await view(PM), { allowed: true, basis: ['PROJECT_MANAGER'] })
    assert.deepEqual(await view(BIZ), { allowed: false, basis: [] })
    assert.deepEqual(await view(ENG), { allowed: false, basis: [] })
  })
})
