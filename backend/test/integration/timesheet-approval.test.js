// 0.8.5 工时审批台: 按「人 + 日」逐条审, 看全信息, 能回复
//   ② 3 人 × 2 天共 7 条待审 → 队列 3 张卡, 每卡全部条目(项目 / 功能 / 来源文档第 N 条 / 工时 / 内容)
//   ⑥ 统计与队列一致(待审 7 / 3 人); 单日口径同样一致
//   ③ 通过 → APPROVED + approvedBy/At 落库; 驳回原因必填(≤500), 落库 + 报工人可见 + 通知; 改完重提后审批台仍显示上次驳回
//   ④ 回复 → 报工人详情可见(条数 / 内容), 列表 commentCount, 通知 + 审计; 报工人回复 → 审批人收到
//   范围: 非 ADMIN 审批人看不到自己的工时; 局外经理看不到; 工程师 403; 局外人看不到回复(404)
// 自建项目 / 账号(B085 前缀), after 里全删
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { api, createTestUser, uniqName, reqdocMd } from './helpers.js'

const R = '/api/fde/timesheets'
const TAG = `B085${process.pid % 10000}x${Date.now() % 100000}`
// 固定在很早的过去, 不和真实数据的日期撞(日期本身不重要)
const DAY1 = '2024-02-06'
const DAY2 = '2024-02-05'
const DAY3 = '2024-02-04'

describe('0.8.5 工时审批台', () => {
  let ADMIN, M, M2, A, B, C, OUT, P, T1, T2, DOC
  const ids = {}   // 名字 → 工时 id
  const allIds = () => Object.values(ids)

  async function report(user, key, workDate, hours, taskId, content) {
    const r = await api(user.token).post(R, { projectId: String(P.id), workDate, hours, taskId: String(taskId), workContent: content || `${TAG} ${key} 工作内容`, location: '上海' })
    assert.equal(r.code, 0, `${key}: ${r.message}`)
    assert.equal(r.data.status, 'SUBMITTED')
    ids[key] = String(r.data.id)
  }

  before(async () => {
    ;[ADMIN, M, M2, A, B, C, OUT] = await Promise.all([
      createTestUser('ADMIN', { name: uniqName('B085 老板') }),
      createTestUser('MANAGER', { name: uniqName('B085 负责人') }),
      createTestUser('MANAGER', { name: uniqName('B085 局外经理') }),
      createTestUser('FDE_ENGINEER', { name: `${TAG} 张三` }),
      createTestUser('FDE_ENGINEER', { name: `${TAG} 李四` }),
      createTestUser('FDE_ENGINEER', { name: `${TAG} 王五` }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B085 局外人') })
    ])
    const CUSTOMER = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(CUSTOMER, '库里至少要有一个客户')
    P = await prisma.project.create({
      // 名字带 unit-test- 前缀: timesheets.test.js 会「借」列表里第一个非 unit-test 项目记工时(2026-06-26), 借到这里就会多出卡片(q 也搜项目名)
      data: { code: `B085-${process.pid}-${Date.now()}`.slice(0, 50), name: `unit-test-${TAG} 项目`, customerId: CUSTOMER.id, status: 'IN_PROGRESS', managerId: BigInt(M.id), createdBy: BigInt(M.id) }
    })
    for (const u of [A, B, C]) await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(u.id), roleInProject: 'DEV' } })
    DOC = await prisma.requirementDoc.create({
      data: { projectId: P.id, docNo: 'RD-0001', title: `${TAG} 需求`, docType: 'MD', contentMd: reqdocMd(`${TAG} 需求`, 3), status: 'APPROVED', createdBy: BigInt(M.id) }
    })
    T1 = await prisma.task.create({ data: { projectId: P.id, title: `${TAG} 需求 功能2`, requirementDocId: DOC.id, docItemNo: 'F-02' } })
    T2 = await prisma.task.create({ data: { projectId: P.id, title: `${TAG} 手工功能` } })

    // A: DAY1 × 3, B: DAY1 × 2, C: DAY2 × 2 —— 7 条 / 3 人 / 2 天 / 3 张卡
    await report(A, 'a1', DAY1, 2, T1.id)
    await report(A, 'a2', DAY1, 3, T2.id)
    await report(A, 'a3', DAY1, 1.5, T1.id)
    await report(B, 'b1', DAY1, 4, T2.id)
    await report(B, 'b2', DAY1, 4, T1.id)
    await report(C, 'c1', DAY2, 6, T2.id)
    await report(C, 'c2', DAY2, 2, T1.id)
  })

  after(async () => {
    if (P) {
      const ts = await prisma.timesheet.findMany({ where: { projectId: P.id }, select: { id: true } })
      const tids = ts.map(t => t.id)
      await prisma.auditLog.deleteMany({ where: { resourceType: 'timesheet', resourceId: { in: tids } } }).catch(() => {})
      await prisma.activity.deleteMany({ where: { entity: 'timesheet', entityId: { in: tids } } }).catch(() => {})
      await prisma.timesheetComment.deleteMany({ where: { timesheetId: { in: tids } } })
      await prisma.timesheet.deleteMany({ where: { projectId: P.id } })
      await prisma.task.deleteMany({ where: { projectId: P.id } })
      await prisma.requirementDoc.deleteMany({ where: { projectId: P.id } })
      await prisma.projectMember.deleteMany({ where: { projectId: P.id } })
      await prisma.activity.deleteMany({ where: { entity: 'project', entityId: P.id } }).catch(() => {})
      await prisma.project.delete({ where: { id: P.id } })
    }
    for (const u of [ADMIN, M, M2, A, B, C, OUT]) if (u) await u.cleanup()
  })

  test('② ⑥ 队列 3 张卡 / 统计 待审 7 · 3 人(全部日期); 每卡全部条目带全信息', async () => {
    const a = api(ADMIN.token)
    const s = await a.get(`${R}/approval-queue/summary?date=all&q=${encodeURIComponent(TAG)}`)
    assert.equal(s.code, 0, s.message)
    assert.equal(s.data.date, 'all')
    assert.equal(s.data.pending, 7)
    assert.equal(s.data.pendingPeople, 3)
    assert.equal(s.data.pendingHours, 22.5)
    assert.equal(s.data.reviewed, 0)

    const q = await a.get(`${R}/approval-queue?date=all&q=${encodeURIComponent(TAG)}`)
    assert.equal(q.code, 0, q.message)
    assert.equal(q.data.status, 'PENDING')
    assert.equal(q.data.total, 3)
    assert.equal(q.data.list.length, 3)
    assert.equal(q.data.nextCursor, null)
    const cards = q.data.list
    // 日期新的在前, 同一天先提交的在前
    assert.deepEqual(cards.map(c => [c.name, c.date, c.entries.length]), [
      [A.name, DAY1, 3], [B.name, DAY1, 2], [C.name, DAY2, 2]
    ])
    assert.equal(cards.reduce((n, c) => n + c.counts.pending, 0), s.data.pending, '统计与队列一致')
    assert.equal(new Set(cards.map(c => c.engineerId)).size, s.data.pendingPeople)
    const ca = cards[0]
    assert.equal(ca.totalHours, 6.5)
    assert.equal(ca.status, 'PENDING')
    assert.ok(ca.submittedAt)
    const e1 = ca.entries.find(e => e.id === ids.a1)
    assert.equal(e1.project.name, `unit-test-${TAG} 项目`)
    assert.equal(e1.task.title, T1.title)
    assert.equal(e1.hours, 2)
    assert.equal(e1.workContent, `${TAG} a1 工作内容`)
    assert.equal(e1.location, '上海')
    assert.equal(e1.canDecide, true)
    assert.deepEqual({ docNo: e1.doc.docNo, index: e1.doc.index, itemNo: e1.doc.itemNo }, { docNo: 'RD-0001', index: 2, itemNo: 'F-02' })
    assert.equal(ca.entries.find(e => e.id === ids.a2).doc, null, '手工功能没有来源文档')
  })

  test('⑥ 单日口径: DAY1 → 2 张卡 / 待审 5 · 2 人; 分页 cursor', async () => {
    const a = api(ADMIN.token)
    const s = await a.get(`${R}/approval-queue/summary?date=${DAY1}&q=${encodeURIComponent(TAG)}`)
    assert.deepEqual([s.data.date, s.data.pending, s.data.pendingPeople], [DAY1, 5, 2])
    const q = await a.get(`${R}/approval-queue?date=${DAY1}&q=${encodeURIComponent(TAG)}`)
    assert.equal(q.data.list.length, 2)
    const p1 = await a.get(`${R}/approval-queue?date=all&q=${encodeURIComponent(TAG)}&limit=2`)
    assert.equal(p1.data.list.length, 2)
    assert.equal(p1.data.nextCursor, '2')
    const p2 = await a.get(`${R}/approval-queue?date=all&q=${encodeURIComponent(TAG)}&limit=2&cursor=2`)
    assert.deepEqual(p2.data.list.map(c => c.name), [C.name])
    assert.equal(p2.data.nextCursor, null)
    // 不传 date = 最近一个有待审的日子
    const d = await a.get(`${R}/approval-queue/summary`)
    assert.equal(d.data.date, d.data.latestPendingDate || d.data.date)
    assert.match(d.data.date, /^\d{4}-\d{2}-\d{2}$/)
    // 搜项目编号 / 功能标题也能命中
    const byTask = await a.get(`${R}/approval-queue/summary?date=all&q=${encodeURIComponent('手工功能')}`)
    assert.ok(byTask.data.pending >= 3)
    // 非法参数 400
    assert.equal((await a.get(`${R}/approval-queue?status=XX`)).status, 400)
    assert.equal((await a.get(`${R}/approval-queue?date=2024-13-99x`)).status, 400)
  })

  test('③ 通过 1 条 → APPROVED + approvedBy/At 落库; 不能重复审批', async () => {
    const a = api(ADMIN.token)
    const r = await a.post(`${R}/${ids.a1}/approve`, {})
    assert.equal(r.code, 0, r.message)
    const row = await prisma.timesheet.findUnique({ where: { id: BigInt(ids.a1) } })
    assert.equal(row.status, 'APPROVED')
    assert.equal(String(row.approvedBy), ADMIN.id)
    assert.ok(row.approvedAt instanceof Date)
    const again = await a.post(`${R}/${ids.a1}/approve`, {})
    assert.equal(again.status, 400)
  })

  test('③ 驳回: 原因必填 ≤500; 落库 + 留痕; 报工人列表 / 详情可见; 通知带原因', async () => {
    const a = api(ADMIN.token)
    assert.equal((await a.post(`${R}/${ids.b1}/reject`, {})).status, 400)
    assert.equal((await a.post(`${R}/${ids.b1}/reject`, { reason: '   ' })).status, 400)
    assert.equal((await a.post(`${R}/${ids.b1}/reject`, { reason: '字'.repeat(501) })).status, 400)
    assert.equal((await prisma.timesheet.findUnique({ where: { id: BigInt(ids.b1) } })).status, 'SUBMITTED', '校验失败不改状态')

    const reason = `${TAG} 工作内容太笼统, 请写清做了哪个接口`
    const r = await a.post(`${R}/${ids.b1}/reject`, { reason })
    assert.equal(r.code, 0, r.message)
    const row = await prisma.timesheet.findUnique({ where: { id: BigInt(ids.b1) } })
    assert.deepEqual([row.status, row.rejectReason, row.lastRejectReason, String(row.lastRejectedBy)], ['REJECTED', reason, reason, ADMIN.id])

    const b = api(B.token)
    const list = await b.get(`${R}?status=REJECTED`)
    assert.equal(list.data.list.find(x => String(x.id) === ids.b1)?.rejectReason, reason)
    const detail = await b.get(`${R}/${ids.b1}`)
    assert.equal(detail.code, 0, detail.message)
    assert.equal(detail.data.rejectReason, reason)
    assert.equal(detail.data.approvedByName, ADMIN.name)
    assert.equal(detail.data.viewerRole, 'OWNER')
    const n = await prisma.notification.findFirst({ where: { userId: BigInt(B.id), type: 'TIMESHEET_REJECTED' }, orderBy: { id: 'desc' } })
    assert.ok(n && n.body.includes(reason))
    assert.ok(n.link.includes(`detail=${ids.b1}`))

    // 统计跟着变: 待审 5(7 - 通过 1 - 驳回 1), 已审 2
    const s = await a.get(`${R}/approval-queue/summary?date=all&q=${encodeURIComponent(TAG)}`)
    assert.deepEqual([s.data.pending, s.data.pendingPeople, s.data.approved, s.data.rejected, s.data.reviewed], [5, 3, 1, 1, 2])
    const rej = await a.get(`${R}/approval-queue?date=all&status=REJECTED&q=${encodeURIComponent(TAG)}`)
    assert.deepEqual(rej.data.list.map(c => c.name), [B.name])
    assert.equal(rej.data.list[0].entries.length, 2, '卡片仍显示这个人当天全部条目')

    // 报工人改完重提 → 待审; 本轮原因清空, 审批台显示「上次驳回」原因与驳回人
    const put = await b.put(`${R}/${ids.b1}`, { workContent: `${TAG} b1 改: 写了订单导出接口` })
    assert.equal(put.code, 0, put.message)
    const after = await prisma.timesheet.findUnique({ where: { id: BigInt(ids.b1) } })
    assert.deepEqual([after.status, after.rejectReason, after.lastRejectReason], ['SUBMITTED', null, reason])
    const q = await a.get(`${R}/approval-queue?date=${DAY1}&q=${encodeURIComponent(TAG)}`)
    const e = q.data.list.find(c => c.name === B.name).entries.find(x => x.id === ids.b1)
    assert.equal(e.status, 'SUBMITTED')
    assert.deepEqual([e.lastReject.reason, e.lastReject.byName], [reason, ADMIN.name])
  })

  test('④ 回复: 报工人详情可见, 列表 commentCount, 通知 + 审计; 报工人回 → 审批人收到; 局外人 404', async () => {
    const a = api(ADMIN.token)
    assert.equal((await a.post(`${R}/${ids.c1}/comments`, { content: '  ' })).status, 400)
    const content = `${TAG} 6 小时的联调辛苦了, 明天把联调结论写进文档`
    const r = await a.post(`${R}/${ids.c1}/comments`, { content })
    assert.equal(r.code, 0, r.message)
    assert.equal(r.data.authorName, ADMIN.name)

    const c = api(C.token)
    const lc = await c.get(`${R}/${ids.c1}/comments`)
    assert.equal(lc.code, 0, lc.message)
    assert.deepEqual(lc.data.list.map(x => [x.content, x.authorName]), [[content, ADMIN.name]])
    const detail = await c.get(`${R}/${ids.c1}`)
    assert.equal(detail.data.comments.length, 1)
    const mine = await c.get(`${R}?page_size=50`)
    assert.equal(mine.data.list.find(x => String(x.id) === ids.c1).commentCount, 1)
    assert.equal(mine.data.list.find(x => String(x.id) === ids.c2).commentCount, 0)
    const n = await prisma.notification.findFirst({ where: { userId: BigInt(C.id), type: 'TIMESHEET_COMMENT' } })
    assert.ok(n && n.body.includes(content.slice(0, 20)))
    const audit = await prisma.auditLog.findFirst({ where: { action: 'TIMESHEET_COMMENT', resourceId: BigInt(ids.c1) } })
    assert.ok(audit, '回复写审计')

    // 审批台卡片里带上回复
    const q = await a.get(`${R}/approval-queue?date=${DAY2}&q=${encodeURIComponent(TAG)}`)
    assert.equal(q.data.list[0].entries.find(e => e.id === ids.c1).comments.length, 1)

    // 报工人回复 → 审批人收到
    const back = await c.post(`${R}/${ids.c1}/comments`, { content: `${TAG} 收到` })
    assert.equal(back.code, 0, back.message)
    const n2 = await prisma.notification.findFirst({ where: { userId: BigInt(ADMIN.id), type: 'TIMESHEET_COMMENT' } })
    assert.ok(n2, '审批人收到报工人的回复')
    assert.equal((await c.get(`${R}/${ids.c1}/comments`)).data.list.length, 2)

    // 局外工程师看不到也回不了
    const o = api(OUT.token)
    assert.equal((await o.get(`${R}/${ids.c1}/comments`)).status, 404)
    assert.equal((await o.post(`${R}/${ids.c1}/comments`, { content: 'x' })).status, 404)
    assert.equal((await o.get(`${R}/${ids.c1}`)).status, 404)
  })

  test('范围: 项目负责人看得到但不含自己的; 局外经理看不到; 工程师 403', async () => {
    // 负责人自己也报一条(DAY3)
    await report(M, 'm1', DAY3, 1, T2.id)
    const adminS = await api(ADMIN.token).get(`${R}/approval-queue/summary?date=all&q=${encodeURIComponent(TAG)}`)
    assert.equal(adminS.data.pending, 7, 'ADMIN 看得到负责人自己的那条(5 + b1 重提 + m1)')
    const mS = await api(M.token).get(`${R}/approval-queue/summary?date=all&q=${encodeURIComponent(TAG)}`)
    assert.equal(mS.code, 0, mS.message)
    assert.equal(mS.data.pending, 6, '负责人看不到自己的')
    const mQ = await api(M.token).get(`${R}/approval-queue?date=all&q=${encodeURIComponent(TAG)}`)
    assert.ok(!mQ.data.list.some(c => c.entries.some(e => e.id === ids.m1)))
    const m2 = await api(M2.token).get(`${R}/approval-queue?date=all&q=${encodeURIComponent(TAG)}`)
    assert.equal(m2.code, 0, m2.message)
    assert.equal(m2.data.list.length, 0, '局外经理看不到别的项目')
    assert.equal((await api(M2.token).post(`${R}/${ids.c2}/comments`, { content: 'x' })).status, 404)
    assert.equal((await api(A.token).get(`${R}/approval-queue`)).status, 403)
    assert.equal((await api(A.token).post(`${R}/${ids.a2}/reject`, { reason: 'x' })).status, 403)
    // 负责人通过别人的
    const ok = await api(M.token).post(`${R}/${ids.a2}/approve`, {})
    assert.equal(ok.code, 0, ok.message)
  })
})
