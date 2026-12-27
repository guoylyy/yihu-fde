// 0.8.8 需求文档执行状态 + 提交人 / 批准人 / 负责人(老板 2026-12-26)
//   ② 新建 → 提交 → 批准: execStatus NOT_STARTED → IN_PROGRESS; 负责人默认 = 项目负责人; 列表 submittedByName、详情 / 列表 approvedByName + approvedAt
//   ③ 标已上线(今天): LAUNCHED + launchedAt 落库 + 审计; ?execStatus=LAUNCHED 只剩已上线; 上线时间是昨天的已上线文档不算逾期
//   ④ 未上线且上线时间是昨天(已批准) → isOverdue=true / 逾期 1 天; 同样日期的草稿不算逾期
//   ⑤ 撤回上线 → IN_PROGRESS + launchedAt 清空; 工程师调 exec-status / owner → 403; 已作废 / 已删除 → 409; 草稿标上线 409; 日期晚于今天 400
//   ⑥ 负责人改派: /filters 给项目成员下拉; 改派后列表 / 详情显示新负责人 + 审计; 非成员 422
// 自建项目 + 账号(B088 前缀, 项目名 unit-test-), after 里全删
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { cstToday } from '../../src/services/requirementDocs.js'
import { api, createTestUser, uniqName, reqdocMd, TIMELINE, seedAcceptanceFile } from './helpers.js'

const R = '/api/fde/requirement-docs'
const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10)

describe('0.8.8 需求文档执行状态 / 负责人 / 提交人 · 批准人', () => {
  let BOSS, PM, PM2, ENG, OUT, P
  const today = cstToday()
  const docs = {}

  async function newDoc(user, label) {
    const title = uniqName(`B088 ${label}`)
    const c = await api(user.token).post(R, { ...TIMELINE, projectId: String(P.id), title, contentMd: reqdocMd(title, 3), docType: 'MD' })
    assert.equal(c.code, 0, c.message)
    return c.data
  }
  async function approved(label) {
    const d = await newDoc(PM2, label)
    assert.equal((await api(PM2.token).post(`${R}/${d.id}/submit`, {})).code, 0)
    const a = await api(PM.token).post(`${R}/${d.id}/approve`, {})
    assert.equal(a.code, 0, a.message)
    return d
  }
  const list = (q = '') => api(PM.token).get(`${R}?projectId=${P.id}${q}`)
  const row = async (id, q = '') => (await list(q)).data.list.find(x => String(x.id) === String(id))

  before(async () => {
    ;[BOSS, PM, PM2, ENG, OUT] = await Promise.all([
      createTestUser('ADMIN', { name: uniqName('B088 老板') }),
      createTestUser('MANAGER', { name: uniqName('B088 负责人') }),
      createTestUser('MANAGER', { name: uniqName('B088 提交人') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B088 工程师') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B088 局外人') })
    ])
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(customer, '库里至少要有一个客户')
    P = await prisma.project.create({
      data: { code: `B088-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('unit-test-B088 项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
    for (const u of [PM2, ENG]) {
      const eng = await prisma.engineer.findUnique({ where: { userId: BigInt(u.id) } })
      await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(u.id), engineerId: eng.id, roleInProject: 'DEV' } })
    }
  })

  after(async () => {
    if (!P) return
    const ids = (await prisma.requirementDoc.findMany({ where: { projectId: P.id }, select: { id: true } })).map(d => d.id)
    await prisma.task.deleteMany({ where: { projectId: P.id } })
    await prisma.auditLog.deleteMany({ where: { resourceType: 'requirement_doc', resourceId: { in: ids } } })
    await prisma.docVoidRequest.deleteMany({ where: { docId: { in: ids } } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: ids } } })
    await prisma.requirementDoc.deleteMany({ where: { id: { in: ids } } })
    await prisma.projectMember.deleteMany({ where: { projectId: P.id } })
    await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    for (const u of [BOSS, PM, PM2, ENG, OUT].filter(Boolean)) await u.cleanup()
  })

  test('② 新建 → 提交 → 批准: 执行状态自动进行中; 负责人默认项目负责人; 列表提交人 / 批准人有名字', async () => {
    const d = await newDoc(PM2, '主流程')
    docs.main = d
    const r0 = await row(d.id)
    assert.equal(r0.execStatus, 'NOT_STARTED')
    assert.equal(r0.ownerId, null)
    assert.equal(r0.submittedByName, null, '草稿还没提交')
    assert.equal(r0.createdByName, PM2.name)

    assert.equal((await api(PM2.token).post(`${R}/${d.id}/submit`, {})).code, 0)
    assert.equal((await row(d.id)).submittedByName, PM2.name, '提交后列表带提交人')
    const a = await api(PM.token).post(`${R}/${d.id}/approve`, {})
    assert.equal(a.code, 0, a.message)
    assert.equal(a.data.execStatus, 'IN_PROGRESS')

    const db = await prisma.requirementDoc.findUnique({ where: { id: BigInt(d.id) } })
    assert.equal(db.execStatus, 'IN_PROGRESS')
    assert.equal(String(db.ownerId), String(PM.id), '负责人默认取项目负责人')

    const det = (await api(PM.token).get(`${R}/${d.id}`)).data
    assert.equal(det.execStatus, 'IN_PROGRESS')
    assert.equal(det.submittedByName, PM2.name)
    assert.equal(det.approvedByName, PM.name)
    assert.ok(det.approvedAt, '详情有批准日期')
    assert.equal(det.ownerName, PM.name)
    assert.equal(det.viewer.canManageExec, true)
    assert.equal(det.isOverdue, false)
    const r1 = await row(d.id)
    assert.deepEqual([r1.execStatus, r1.submittedByName, r1.approvedByName, r1.ownerName], ['IN_PROGRESS', PM2.name, PM.name, PM.name])
    assert.ok(r1.approvedAt)
    diag(`② doc ${d.docNo}: execStatus ${r0.execStatus} → ${det.execStatus}; 提交人 ${det.submittedByName}; 批准人 ${det.approvedByName} @ ${det.approvedAt}; 负责人 ${det.ownerName}`)
  })

  test('③ 标已上线(今天) → LAUNCHED + launchedAt 落库 + 审计; 筛「已上线」只剩这些; 上线时间是昨天的已上线不算逾期', async () => {
    const d = docs.main
    await seedAcceptanceFile(d.id, PM.id)   // 0.8.22 标上线前要有验收材料(见 reqdoc-launch-acceptance.test.js)
    const r = await api(PM.token).post(`${R}/${d.id}/exec-status`, { execStatus: 'LAUNCHED', launchedAt: today })
    assert.equal(r.code, 0, r.message)
    assert.equal(r.data.execStatus, 'LAUNCHED')
    assert.equal(r.data.launchedAt, today)
    assert.equal(r.data.changed, true)
    assert.equal(r.data.approvedByName, PM.name, '返回最新文档(含批准人)')
    const db = await prisma.requirementDoc.findUnique({ where: { id: BigInt(d.id) } })
    assert.equal(db.execStatus, 'LAUNCHED')
    assert.equal(db.launchedAt.toISOString().slice(0, 10), today)
    const audit = await prisma.auditLog.findFirst({ where: { resourceType: 'requirement_doc', resourceId: BigInt(d.id), action: 'REQDOC_EXEC_STATUS' }, orderBy: { id: 'desc' } })
    assert.ok(audit, '有审计 REQDOC_EXEC_STATUS')

    // 不传日期 = 今天; 重复标同一天 changed=false
    const again = await api(PM.token).post(`${R}/${d.id}/exec-status`, { execStatus: 'LAUNCHED' })
    assert.equal(again.data.changed, false)

    // 另一份: 还在进行中
    docs.running = await approved('进行中')
    const onlyLaunched = (await list('&execStatus=LAUNCHED')).data.list
    assert.deepEqual(onlyLaunched.map(x => x.id), [d.id], '筛已上线只剩已上线的')
    const inProgress = (await list('&execStatus=IN_PROGRESS')).data.list
    assert.ok(inProgress.some(x => x.id === docs.running.id) && !inProgress.some(x => x.id === d.id))
    const both = (await list('&execStatus=IN_PROGRESS,LAUNCHED&status=APPROVED')).data.list
    assert.equal(both.length, 2, '执行状态多选 + 评审状态叠加')
    assert.equal((await list('&execStatus=DONE')).status, 400)

    // 上线时间设成昨天的已上线文档 → 不出已逾期
    await prisma.requirementDoc.update({ where: { id: BigInt(d.id) }, data: { startedAt: new Date(`${shift(today, -10)}T00:00:00Z`), launchAt: new Date(`${shift(today, -1)}T00:00:00Z`) } })
    const launchedRow = await row(d.id)
    assert.equal(launchedRow.isOverdue, false)
    assert.equal(launchedRow.timeline.phase, 'LAUNCHED')
    assert.equal(launchedRow.timeline.overdueDays, 0)
    diag(`③ 已上线 ${d.docNo} launchedAt=${db.launchedAt.toISOString().slice(0, 10)}; 筛已上线 ${onlyLaunched.length} 条; launchAt=${launchedRow.launchAt} → isOverdue=${launchedRow.isOverdue}`)
  })

  test('④ 已批准未上线且上线时间是昨天 → 已逾期 1 天; 同日期的草稿不算逾期', async () => {
    const yest = { startedAt: new Date(`${shift(today, -10)}T00:00:00Z`), launchAt: new Date(`${shift(today, -1)}T00:00:00Z`) }
    await prisma.requirementDoc.update({ where: { id: BigInt(docs.running.id) }, data: yest })
    const r = await row(docs.running.id)
    assert.equal(r.isOverdue, true)
    assert.equal(r.timeline.phase, 'OVERDUE')
    assert.equal(r.timeline.overdueDays, 1)
    const det = (await api(PM.token).get(`${R}/${docs.running.id}`)).data
    assert.equal(det.isOverdue, true)

    docs.draft = await newDoc(PM2, '草稿')
    await prisma.requirementDoc.update({ where: { id: BigInt(docs.draft.id) }, data: yest })
    const dr = await row(docs.draft.id)
    assert.equal(dr.isOverdue, false, '没批准的不算逾期')
    assert.notEqual(dr.timeline.phase, 'OVERDUE')
    diag(`④ 未上线 ${docs.running.docNo} launchAt=${r.launchAt} → 已逾期 ${r.timeline.overdueDays} 天; 草稿 ${docs.draft.docNo} isOverdue=${dr.isOverdue}`)
  })

  test('⑤ 撤回上线 → 进行中 + 清日期; 工程师 403; 已作废 / 已删除 409; 草稿 409; 日期晚于今天 400', async () => {
    const d = docs.main
    const back = await api(PM.token).post(`${R}/${d.id}/exec-status`, { execStatus: 'IN_PROGRESS' })
    assert.equal(back.code, 0, back.message)
    assert.equal(back.data.execStatus, 'IN_PROGRESS')
    assert.equal(back.data.launchedAt, null)
    const db = await prisma.requirementDoc.findUnique({ where: { id: BigInt(d.id) } })
    assert.deepEqual([db.execStatus, db.launchedAt], ['IN_PROGRESS', null])
    assert.equal((await row(d.id)).isOverdue, true, '撤回后又按逾期口径算(上线时间昨天)')

    const e1 = await api(ENG.token).post(`${R}/${d.id}/exec-status`, { execStatus: 'LAUNCHED' })
    const e2 = await api(ENG.token).post(`${R}/${d.id}/owner`, { ownerId: String(ENG.id) })
    const e3 = await api(PM2.token).post(`${R}/${d.id}/exec-status`, { execStatus: 'LAUNCHED' })
    assert.deepEqual([e1.status, e2.status, e3.status], [403, 403, 403], '工程师 / 非负责人 PM → 403')
    const eDet = (await api(ENG.token).get(`${R}/${d.id}`)).data
    assert.equal(eDet.viewer.canManageExec, false)
    assert.equal(eDet.viewer.canEditOwner, false)

    const future = await api(PM.token).post(`${R}/${d.id}/exec-status`, { execStatus: 'LAUNCHED', launchedAt: shift(today, 1) })
    assert.equal(future.status, 400)
    const bad = await api(PM.token).post(`${R}/${d.id}/exec-status`, { execStatus: 'NOT_STARTED' })
    assert.equal(bad.status, 400)
    const draft = await api(PM.token).post(`${R}/${docs.draft.id}/exec-status`, { execStatus: 'LAUNCHED' })
    assert.equal(draft.status, 409)
    assert.equal(draft.raw?.error, 'EXEC_NOT_ALLOWED')

    // 管理员也能标
    await seedAcceptanceFile(docs.running.id, PM.id)
    const boss = await api(BOSS.token).post(`${R}/${docs.running.id}/exec-status`, { execStatus: 'LAUNCHED', launchedAt: shift(today, -2) })
    assert.equal(boss.code, 0, boss.message)
    assert.equal(boss.data.launchedAt, shift(today, -2))

    await prisma.requirementDoc.update({ where: { id: BigInt(docs.running.id) }, data: { status: 'VOIDED' } })
    const v1 = await api(PM.token).post(`${R}/${docs.running.id}/exec-status`, { execStatus: 'IN_PROGRESS' })
    const v2 = await api(PM.token).post(`${R}/${docs.running.id}/owner`, { ownerId: String(ENG.id) })
    assert.deepEqual([v1.status, v1.raw?.error, v2.status], [409, 'DOC_VOIDED', 409])
    await prisma.requirementDoc.update({ where: { id: BigInt(docs.draft.id) }, data: { deletedAt: new Date() } })
    const del = await api(PM.token).post(`${R}/${docs.draft.id}/owner`, { ownerId: String(ENG.id) })
    assert.deepEqual([del.status, del.raw?.error], [409, 'DOC_DELETED'])
    diag(`⑤ 撤回 → ${back.data.execStatus}/launchedAt=${back.data.launchedAt}; 工程师 ${e1.status}/${e2.status}; 作废 ${v1.status}; 已删 ${del.status}; 草稿 ${draft.status}; 未来日期 ${future.status}`)
  })

  test('⑥ 负责人改派: /filters 给项目成员; 改派后列表 / 详情显示新负责人 + 审计; 非成员 422', async () => {
    const f = await api(PM.token).get(`${R}/filters?projectId=${P.id}`)
    assert.equal(f.code, 0, f.message)
    const ownerIds = f.data.owners.map(o => String(o.id))
    for (const u of [PM, PM2, ENG]) assert.ok(ownerIds.includes(String(u.id)), `负责人下拉应有 ${u.name}`)
    assert.ok(!ownerIds.includes(String(OUT.id)))
    assert.deepEqual(f.data.execStatuses.map(x => x.value), ['NOT_STARTED', 'IN_PROGRESS', 'LAUNCHED'])
    assert.equal((await api(OUT.token).get(`${R}/filters?projectId=${P.id}`)).status, 404, '项目范围外看不到')

    const d = docs.main
    const r = await api(PM.token).post(`${R}/${d.id}/owner`, { ownerId: String(ENG.id) })
    assert.equal(r.code, 0, r.message)
    assert.equal(r.data.ownerName, ENG.name)
    assert.equal(r.data.changed, true)
    assert.equal((await row(d.id)).ownerName, ENG.name)
    assert.equal((await api(ENG.token).get(`${R}/${d.id}`)).data.ownerName, ENG.name)
    const audit = await prisma.auditLog.findFirst({ where: { resourceType: 'requirement_doc', resourceId: BigInt(d.id), action: 'REQDOC_OWNER' }, orderBy: { id: 'desc' } })
    assert.ok(audit, '有审计 REQDOC_OWNER')

    const out = await api(PM.token).post(`${R}/${d.id}/owner`, { ownerId: String(OUT.id) })
    assert.deepEqual([out.status, out.raw?.error], [422, 'OWNER_INVALID'])
    const clear = await api(BOSS.token).post(`${R}/${d.id}/owner`, { ownerId: null })
    assert.equal(clear.data.ownerId, null)
    diag(`⑥ 负责人下拉 ${f.data.owners.length} 人; 改派 → ${r.data.ownerName}; 非成员 ${out.status}`)
  })
})

function diag(msg) { console.log(`ℹ ${msg}`) }
