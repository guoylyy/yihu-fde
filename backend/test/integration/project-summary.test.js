// 0.7.0 P2-b 项目总结  GET / PUT /api/fde/projects/:id/summary
// 规则: ① 自动汇总三块 —— 交付了什么(本期 COMPLETED 流水, 按需求文档分组, 未挂文档的排最后) /
//          没交付什么(本期计划里没完成的, 带原因与延期天数; 晚于本期才完成的也算, 提前完成的不算) /
//          卡在哪(当前 BLOCKED, 带最近阻塞原因与起始时间) ② 四个数 + 完成率(计划内完成 / 计划) ③ 人写的一句话:
//          同一项目同一期间一条, 覆盖保存, 每次改动写 audit(带改前值) ④ 写 = project.edit, 看 = project.view + 数据范围(范围外 404)
//       ⑤ 期间缺省本月, 格式不对 400 ⑥ markdown 字段可直接粘群
// 用固定的过去月份 2025-05 + 直接写的流水造数, 结果与「今天」无关; 自建项目 + 三个账号, after 里全删
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { createDoc } from '../../src/services/requirementDocs.js'
import { parseMonth } from '../../src/services/deliveryLog.js'
import { api, createTestUser, uniqName } from './helpers.js'

const PERIOD = '2025-05'

describe('项目总结 P2-b', () => {
  let PM, ENG, OUT, P, doc, doc2
  let pm, eng, out
  const F = {}
  const url = (q = `?period=${PERIOD}`) => `/api/fde/projects/${P.id}/summary${q}`

  before(async () => {
    ;[PM, ENG, OUT] = await Promise.all([
      createTestUser('MANAGER', { name: uniqName('总结经理') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('总结工程师') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('局外工程师') })
    ])
    pm = api(PM.token); eng = api(ENG.token); out = api(OUT.token)
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(customer, '库里至少要有一个客户')
    P = await prisma.project.create({
      data: { code: `UT-PS-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('总结项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
    const engRow = await prisma.engineer.findUnique({ where: { userId: BigInt(ENG.id) } })
    await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(ENG.id), engineerId: engRow.id, roleInProject: 'DEV' } })
    doc = await createDoc(prisma, { projectId: P.id, title: '仓储一期', docType: 'MD', contentMd: '# 仓储一期\n', createdBy: BigInt(PM.id) })
    doc2 = await createDoc(prisma, { projectId: P.id, title: '报表', docType: 'MD', contentMd: '# 报表\n', createdBy: BigInt(PM.id) })

    const mk = (no, data) => prisma.task.create({
      data: { projectId: P.id, title: data.title, docItemNo: no, createdBy: BigInt(PM.id), requirementDocId: doc.id, assigneeId: engRow.id, ...data }
    }).then(t => { F[no] = t.id; return t })
    const ev = (no, event, at, note = null) => prisma.deliveryLog.create({ data: { functionId: F[no], event, occurredAt: new Date(at), note } })

    await mk('F-01', { title: '入库单', status: 'DONE', dueDate: new Date('2025-05-10') })
    await ev('F-01', 'COMPLETED', '2025-05-08T02:00:00Z')
    await mk('F-02', { title: '出库单', status: 'IN_PROGRESS', dueDate: new Date('2025-05-20') })
    await mk('F-03', { title: '盘点', status: 'DONE', dueDate: new Date('2025-05-25') })
    await ev('F-03', 'COMPLETED', '2025-06-02T02:00:00Z')            // 晚于本期才完成
    await mk('F-04', { title: '对接 ERP', status: 'BLOCKED' })
    await ev('F-04', 'BLOCKED', '2025-05-15T03:00:00Z', '等客户接口')
    await mk('F-05', { title: '标签打印', status: 'DONE', dueDate: new Date('2025-05-03') })
    await ev('F-05', 'COMPLETED', '2025-04-28T02:00:00Z')            // 提前(上期)完成
    await mk('F-06', { title: '月报', status: 'DONE', requirementDocId: doc2.id })
    await ev('F-06', 'COMPLETED', '2025-05-30T09:00:00Z')            // 计划外完成, 另一份文档
    await mk('F-07', { title: '临时修数', status: 'DONE', requirementDocId: null, docItemNo: null })
    await ev('F-07', 'COMPLETED', '2025-05-12T09:00:00Z')            // 未挂需求文档
  })

  after(async () => {
    if (!P) return
    const tasks = await prisma.task.findMany({ where: { projectId: P.id }, select: { id: true } })
    const rows = await prisma.projectSummary.findMany({ where: { projectId: P.id }, select: { id: true } })
    await prisma.auditLog.deleteMany({ where: { resourceType: 'project_summary', resourceId: { in: rows.map(r => r.id) } } })
    await prisma.projectSummary.deleteMany({ where: { projectId: P.id } })
    await prisma.deliveryLog.deleteMany({ where: { functionId: { in: tasks.map(t => t.id) } } })
    await prisma.task.deleteMany({ where: { projectId: P.id } })
    await prisma.requirementDoc.deleteMany({ where: { projectId: P.id } })
    await prisma.projectMember.deleteMany({ where: { projectId: P.id } })
    await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    for (const u of [PM, ENG, OUT].filter(Boolean)) await u.cleanup()
  })

  test('① ② 三块 + 四个数: 交付按文档分组(未挂文档最后); 没交付含进行中逾期与晚交; 提前完成不算; 阻塞带原因与起始', async () => {
    const r = await pm.get(url())
    assert.equal(r.status, 200, r.message)
    const d = r.data
    assert.equal(d.period, PERIOD)
    assert.equal(d.project.id, String(P.id))

    assert.deepEqual(d.delivered.map(g => g.docNo), [doc.docNo, doc2.docNo, null], '按文档编号, 未挂文档排最后')
    assert.equal(d.delivered[0].docTitle, '仓储一期')
    assert.deepEqual(d.delivered[0].functions.map(f => f.name), ['入库单'])
    assert.equal(new Date(d.delivered[0].functions[0].completedAt).toISOString(), '2025-05-08T02:00:00.000Z')
    assert.deepEqual(d.delivered[1].functions.map(f => f.name), ['月报'])
    assert.deepEqual(d.delivered[2].functions.map(f => f.name), ['临时修数'])

    const nd = Object.fromEntries(d.notDelivered.map(f => [f.name, f]))
    assert.deepEqual(Object.keys(nd).sort(), ['出库单', '盘点'], '标签打印上期已完成, 不算本期没交付')
    assert.equal(nd['出库单'].reasonCode, 'IN_PROGRESS')
    assert.equal(nd['出库单'].plan, '2025-05-20')
    assert.equal(nd['出库单'].overdue, true)
    assert.ok(nd['出库单'].delayDays > 500, '至今未完成: 延期天数按到现在算')
    assert.equal(nd['盘点'].reasonCode, 'LATE')
    assert.match(nd['盘点'].reason, /06-02 才完成/)
    assert.equal(nd['盘点'].delayDays, 8, '截止 05-25 当日结束 → 06-02 10:00(北京) 完成 = 7 天 10 小时 → 8')
    assert.equal(d.notDelivered[0].name, '出库单', '延期天数多的在前')

    assert.equal(d.blocked.length, 1)
    assert.equal(d.blocked[0].name, '对接 ERP')
    assert.equal(d.blocked[0].note, '等客户接口')
    assert.equal(new Date(d.blocked[0].since).toISOString(), '2025-05-15T03:00:00.000Z')

    assert.deepEqual(d.stats, { completed: 3, planned: 4, plannedDone: 1, notDelivered: 2, rate: 25, blockedCount: 1 })
    assert.equal(d.summary, null)
    assert.equal(d.canEdit, true)
  })

  test('⑥ markdown: 标题 + 数字行 + 三块, 可直接粘群', async () => {
    const { data } = await pm.get(url())
    const md = data.markdown
    assert.match(md, new RegExp(`^\\*\\*【项目总结】${P.name}（${P.code}）· ${PERIOD}\\*\\*`))
    assert.match(md, /本期完成 3 个 · 计划 4 个 · 完成率 25% · 阻塞 1 个/)
    assert.match(md, new RegExp(`- ${doc.docNo} 仓储一期：入库单`))
    assert.match(md, /- 未关联需求文档：临时修数/)
    assert.match(md, /- 出库单（计划 2025-05-20，延期 \d+ 天）：进行中，未完成（已过截止日）/)
    assert.match(md, /- 对接 ERP：等客户接口（05-15 起）/)
    assert.doesNotMatch(md, /一句话：/, '没写一句话时不出这一行')
  })

  test('③ 一句话: 保存后刷新仍在; 覆盖保存仍是一条; 每次写 audit, 第二次带改前值', async () => {
    const s1 = await pm.put(`/api/fde/projects/${P.id}/summary`, { period: PERIOD, headline: '  五月交付三个功能，\n ERP 卡在客户  ', note: '下周催接口' })
    assert.equal(s1.status, 200, s1.message)
    assert.equal(s1.data.summary.headline, '五月交付三个功能， ERP 卡在客户', '压成一行')
    assert.equal(s1.data.summary.updatedByName, PM.name)
    assert.match(s1.data.markdown, /一句话：五月交付三个功能， ERP 卡在客户/)
    assert.match(s1.data.markdown, /补充：下周催接口$/)

    const again = await eng.get(url())
    assert.equal(again.data.summary.headline, '五月交付三个功能， ERP 卡在客户', '别人刷新也看得到')
    assert.equal(again.data.canEdit, false, '工程师只读')

    const s2 = await pm.put(`/api/fde/projects/${P.id}/summary`, { period: PERIOD, headline: '改过的结论', note: '' })
    assert.equal(s2.status, 200, s2.message)
    assert.equal(s2.data.summary.headline, '改过的结论')
    assert.equal(s2.data.summary.note, null)
    const rows = await prisma.projectSummary.findMany({ where: { projectId: P.id } })
    assert.equal(rows.length, 1, '同一项目同一期间唯一')
    const audits = await prisma.auditLog.findMany({ where: { resourceType: 'project_summary', resourceId: rows[0].id }, orderBy: { id: 'asc' } })
    assert.deepEqual(audits.map(a => a.action), ['PROJECT_SUMMARY_CREATE', 'PROJECT_SUMMARY_UPDATE'])
    assert.equal(audits[1].details.before.headline, '五月交付三个功能， ERP 卡在客户')
    assert.equal(audits[1].details.after.headline, '改过的结论')

    // 别的期间互不影响
    const other = await pm.get(url('?period=2025-04'))
    assert.equal(other.data.summary, null)
  })

  test('④ 权限: 工程师不能写(403); 数据范围外 404; 不存在的项目 404', async () => {
    const w = await eng.put(`/api/fde/projects/${P.id}/summary`, { period: PERIOD, headline: '越权' })
    assert.equal(w.status, 403)
    const o = await out.get(url())
    assert.equal(o.status, 404)
    const n = await pm.get('/api/fde/projects/999999999999/summary')
    assert.equal(n.status, 404)
  })

  test('⑤ 期间: 缺省本月(东八区); 格式不对 / 缺 period / 一句话过长 → 400', async () => {
    const cur = await pm.get(url(''))
    assert.equal(cur.status, 200, cur.message)
    assert.equal(cur.data.period, parseMonth(null).key)
    assert.equal(cur.data.blocked.length, 1, '阻塞是「当前」的, 不随期间变')
    assert.equal((await pm.get(url('?period=2025-13'))).status, 400)
    assert.equal((await pm.get(url('?period=202505'))).status, 400)
    assert.equal((await pm.put(`/api/fde/projects/${P.id}/summary`, { headline: 'x' })).status, 400)
    assert.equal((await pm.put(`/api/fde/projects/${P.id}/summary`, { period: PERIOD, headline: '长'.repeat(201) })).status, 400)
    assert.equal((await pm.put(`/api/fde/projects/${P.id}/summary`, { period: PERIOD, headline: 3 })).status, 400)
  })
})
