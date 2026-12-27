// 0.7.8 需求文档在规划页 / 筛选里必须看得见
// 老板: 「我上传了需求文档, 审批也通过了, 规划页左侧和下拉框里还是没有它」—— 根因是项目 scope(文档在别的项目) + 旧缓存。
//   ① 自己创建 / 提交的文档永远可见: 项目在 scope 外(被移出成员)也并进 GET /tasks/filters, byOwnership=true, 带 projectName
//   ② scope 仍生效: 非成员工程师看不到别人在别的项目里的文档(带不带 projectId 都看不到)
//   ③ 0 份文档的项目: otherProjectDocs = 同一可见口径下其他项目的文档份数(== 全局列表里不在本项目的份数)
//   ④ 「全部功能」口径: 各文档 count 之和 + manualCount == 本项目功能总数(2 份文档 3 + 2 → 5)
//   ⑤ debug: { userRole, scope, visibleProjects, docsInScope, docsByOwnership }
//   ⑥ 自己的文档被删 / 所在项目被删 → 不再并入
// 自建项目 + 账号(B077 前缀), after 里全删
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { api, createTestUser, uniqName, reqdocMd, TIMELINE } from './helpers.js'
import { filterScopeLabel } from '../../src/routes/fde/tasks.js'

const R = '/api/fde/requirement-docs'
const T = '/api/fde/tasks'

describe('0.7.8 需求文档可见性: 自己提交的必见 + scope + 空态计数 + debug', () => {
  let BOSS, PM, ENG
  const P = {}   // one(工程师是成员, 2 份文档 3+2) / other(工程师从未加入, PM 的文档) / left(工程师上传后被移出) / empty(0 份文档, 工程师是成员) / gone(工程师的文档所在项目被删)
  const D = {}

  const mkProject = (tag) => prisma.project.create({
    data: { code: `B077-${tag}-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName(`B077 ${tag}`), customerId: CUSTOMER.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
  })
  let CUSTOMER, engRow
  const join = (p) => prisma.projectMember.create({ data: { projectId: p.id, userId: BigInt(ENG.id), engineerId: engRow.id, roleInProject: 'DEV' } })
  const create = async (who, p, title) => {
    const r = await api(who.token).post(R, { ...TIMELINE, projectId: String(p.id), title, contentMd: reqdocMd(title), docType: 'MD' })
    assert.equal(r.status, 200, r.message)
    return r.data
  }
  const confirm = async (doc, n) => {
    const items = Array.from({ length: n }, (_, i) => ({ itemNo: `F-0${i + 1}`, name: `B077 功能${i + 1}`, interaction: '点开弹窗' }))
    const c = await api(PM.token).post(`${R}/${doc.id}/functions/confirm`, { items })
    assert.equal(c.status, 200, c.message)
  }
  const approve = async (doc, submitter = PM) => {
    const s = await api(submitter.token).post(`${R}/${doc.id}/submit`); assert.equal(s.status, 200, s.message)
    const a = await api(PM.token).post(`${R}/${doc.id}/approve`, {}); assert.equal(a.status, 200, a.message)
  }

  before(async () => {
    ;[BOSS, PM, ENG] = await Promise.all([
      createTestUser('ADMIN', { name: uniqName('B077 老板') }),
      createTestUser('MANAGER', { name: uniqName('B077 负责人') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B077 工程师') })
    ])
    CUSTOMER = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(CUSTOMER, '库里至少要有一个客户')
    engRow = await prisma.engineer.findUnique({ where: { userId: BigInt(ENG.id) } })
    for (const tag of ['one', 'other', 'left', 'empty', 'gone']) P[tag] = await mkProject(tag)
    await join(P.one); await join(P.left); await join(P.empty); await join(P.gone)

    // one: 2 份已批准文档 3 + 2 个功能(一份是工程师自己上传的)
    D.a = await create(PM, P.one, uniqName('B077 仓储')); await confirm(D.a, 3); await approve(D.a)
    D.b = await create(ENG, P.one, uniqName('B077 运输')); await confirm(D.b, 2); await approve(D.b, ENG)
    // other: 别人的文档, 工程师不是成员
    D.other = await create(PM, P.other, uniqName('B077 别人的'))
    await approve(D.other)
    // left: 工程师上传 + 提交, PM 拆 1 个功能并批准, 然后工程师被移出成员; 同项目另有一份 PM 的
    D.mine = await create(ENG, P.left, uniqName('B077 我上传的'))
    await confirm(D.mine, 1)
    await approve(D.mine, ENG)
    D.pmLeft = await create(PM, P.left, uniqName('B077 负责人的'))
    // gone: 工程师的草稿 + 一份已删草稿, 之后项目被删
    D.goneDoc = await create(ENG, P.gone, uniqName('B077 项目被删'))
    D.deleted = await create(ENG, P.left, uniqName('B077 我删掉的'))
    const del = await api(ENG.token).del(`${R}/${D.deleted.id}`)
    assert.equal(del.status, 200, del.message)
    await prisma.projectMember.deleteMany({ where: { projectId: { in: [P.left.id, P.gone.id] }, userId: BigInt(ENG.id) } })
    await prisma.project.update({ where: { id: P.gone.id }, data: { deletedAt: new Date() } })
  })

  after(async () => {
    const pids = Object.values(P).map(p => p.id)
    if (!pids.length) return
    const all = (await prisma.requirementDoc.findMany({ where: { projectId: { in: pids } }, select: { id: true } })).map(d => d.id)
    const tids = (await prisma.task.findMany({ where: { projectId: { in: pids } }, select: { id: true } })).map(t => t.id)
    const users = [BOSS, PM, ENG].filter(Boolean)
    await prisma.auditLog.deleteMany({ where: { resourceType: 'requirement_doc', resourceId: { in: all } } })
    await prisma.deliveryLog.deleteMany({ where: { functionId: { in: tids } } })
    await prisma.activity.deleteMany({ where: { OR: [{ entity: 'task', entityId: { in: tids } }, { actorId: { in: users.map(u => BigInt(u.id)) } }] } })
    await prisma.task.deleteMany({ where: { projectId: { in: pids } } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: all } } })
    await prisma.requirementDoc.deleteMany({ where: { id: { in: all } } })
    await prisma.projectMember.deleteMany({ where: { projectId: { in: pids } } })
    await prisma.project.deleteMany({ where: { id: { in: pids } } }).catch(() => {})
    for (const u of users) await u.cleanup()
  })

  const filters = async (who, q = '') => {
    const r = await api(who.token).get(`${T}/filters${q ? `?${q}` : ''}`)
    assert.equal(r.status, 200, r.message)
    return r.data
  }
  const ids = f => f.requirementDocs.map(d => String(d.id))

  test('① 自己上传的文档: 被移出项目后仍在全局下拉和该项目 rail 里, byOwnership + projectName + count', async () => {
    const g = await filters(ENG)
    const mine = g.requirementDocs.find(d => String(d.id) === String(D.mine.id))
    assert.ok(mine, '全局下拉里有自己上传的文档')
    assert.equal(mine.byOwnership, true)
    assert.equal(mine.projectName, P.left.name, '带项目名, 知道它在哪个项目')
    assert.equal(mine.status, 'APPROVED')
    assert.equal(mine.count, 1, '功能数照数')
    assert.ok(mine.approvedAt, '批准时间照带')
    assert.ok(!ids(g).includes(String(D.pmLeft.id)), '同项目别人的文档不并入')
    const r = await filters(ENG, `projectId=${P.left.id}`)
    assert.deepEqual(ids(r), [String(D.mine.id)], '在该项目页面也看得到(只看到自己的)')
    assert.equal(r.manualCount, 0)
    // scope 内的自己文档不重复、不标 byOwnership
    const inOne = g.requirementDocs.filter(d => String(d.id) === String(D.b.id))
    assert.equal(inOne.length, 1)
    assert.equal(inOne[0].byOwnership, false)
  })

  test('② scope 生效: 非成员工程师看不到别的项目里别人的文档', async () => {
    const g = await filters(ENG)
    assert.ok(!ids(g).includes(String(D.other.id)), '全局下拉没有')
    const one = await filters(ENG, `projectId=${P.one.id}`)
    assert.deepEqual(ids(one).sort(), [D.a.id, D.b.id].map(String).sort(), '项目 1 页面只有项目 1 的文档')
    const other = await filters(ENG, `projectId=${P.other.id}`)
    assert.deepEqual(ids(other), [], '直接带项目 2 的 id 也看不到')
    // ADMIN 能看到全部
    const boss = await filters(BOSS, `projectId=${P.other.id}`)
    assert.deepEqual(ids(boss), [String(D.other.id)])
    const bossAll = await filters(BOSS)
    for (const d of [D.a, D.b, D.other, D.mine, D.pmLeft]) assert.ok(ids(bossAll).includes(String(d.id)), `ADMIN 全局下拉有 ${d.title}`)
  })

  test('③ 0 份文档的项目: otherProjectDocs == 全局可见列表里其他项目的份数', async () => {
    const e = await filters(ENG, `projectId=${P.empty.id}`)
    assert.deepEqual(e.requirementDocs, [])
    const g = await filters(ENG)
    const expect = g.requirementDocs.filter(d => String(d.projectId) !== String(P.empty.id) && ['APPROVED', 'PENDING_REVIEW', 'DRAFT', 'LEGACY'].includes(d.status)).length
    assert.equal(e.otherProjectDocs, expect, '空态的 N 与全局接口一致')
    assert.ok(e.otherProjectDocs >= 3, 'a + b + 自己上传的(scope 外)')
    assert.equal((await filters(ENG)).otherProjectDocs, null, '不带 projectId 时为 null')
  })

  test('④ 「全部功能」= 各文档 count 之和 + 手工创建 == 本项目功能总数(3 + 2 → 5)', async () => {
    const f = await filters(PM, `projectId=${P.one.id}`)
    const byId = new Map(f.requirementDocs.map(d => [String(d.id), d.count]))
    assert.equal(byId.get(String(D.a.id)), 3)
    assert.equal(byId.get(String(D.b.id)), 2)
    const sum = f.requirementDocs.reduce((s, d) => s + d.count, 0)
    assert.equal(sum, 5)
    assert.equal(f.manualCount, 0)
    const list = await api(PM.token).get(`${T}?projectId=${P.one.id}&page_size=100`)
    assert.equal(list.status, 200, list.message)
    assert.equal(list.data.total, sum + f.manualCount, '与功能列表总数一致')
    const rm = await api(PM.token).get(`/api/fde/projects/${P.one.id}/roadmap`)
    assert.equal(rm.status, 200, rm.message)
    assert.equal(rm.data.stats.total, sum + f.manualCount, '与整项目规划图一致')
  })

  test('⑤ debug: 角色 / scope / 可见项目数 / scope 内文档数 / 按归属并入数', async () => {
    const e = await filters(ENG)
    assert.equal(e.debug.userRole, 'FDE_ENGINEER')
    assert.equal(e.debug.scope, 'OWN_RECORDS')
    assert.equal(e.debug.visibleProjects, await prisma.projectMember.count({ where: { userId: BigInt(ENG.id), project: { deletedAt: null } } }))
    assert.equal(e.debug.docsByOwnership, 1, '只有被移出项目里自己那份')
    assert.equal(e.debug.docsInScope + e.debug.docsByOwnership, e.requirementDocs.length)
    // 全库项目数是共享状态: 全量并发跑时别的文件随时在建 / 删项目(0.8.18 出现过 200 !== 199)。
    // 前后各数一次把接口那一刻夹住, 不拿接口返回后才数的单个值硬比
    const live = { where: { deletedAt: null } }
    const countBefore = await prisma.project.count(live)
    const b = await filters(BOSS)
    const countAfter = await prisma.project.count(live)
    assert.equal(b.debug.scope, 'ALL')
    assert.equal(b.debug.docsByOwnership, 0)
    assert.ok(b.debug.visibleProjects >= Math.min(countBefore, countAfter) && b.debug.visibleProjects <= Math.max(countBefore, countAfter),
      `ADMIN 可见项目数 ${b.debug.visibleProjects} 应在调用前后的全库项目数 ${countBefore}..${countAfter} 之间`)
    const m = await filters(PM, `projectId=${P.one.id}`)
    assert.equal(m.debug.scope, 'OWN_PROJECTS')
    assert.equal(m.debug.docsInScope, 2)
    assert.equal(filterScopeLabel('TEAM'), 'OWN_RECORDS')
    assert.equal(filterScopeLabel(undefined), 'OWN_RECORDS')
  })

  test('⑥ 自己的文档已删 / 所在项目已删 → 不并入', async () => {
    const g = await filters(ENG)
    assert.ok(!ids(g).includes(String(D.deleted.id)), '已删的草稿不列')
    assert.ok(!ids(g).includes(String(D.goneDoc.id)), '项目已删不列')
    const gone = await filters(ENG, `projectId=${P.gone.id}`)
    assert.deepEqual(ids(gone), [])
  })
})
