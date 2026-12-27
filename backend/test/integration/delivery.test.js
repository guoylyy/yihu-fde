// 0.7.0 P1-c 交付三视图 + 交付清单导出 + 历史任务迁移 /api/fde/delivery
// 规则: ① 功能状态真变化才写 delivery_log(重复提交同一状态不写) ② 完成只认流水里的 COMPLETED, 不按 completedAt 回算
//       ③ 周 / 月数字与 SQL 直接数 delivery_log 一致 ④ 导出 UTF-8 BOM + 中文列名; P2-a: CSV 首行即表头, 口径走
//       X-Export-Basis 头与 Markdown 开头, 补「项目名称」「计划」列, 文件名 交付清单_<项目编号>_<YYYY-MM>, 无数据 204
//       ⑤ 迁移默认 dryRun 不写; 实跑 orphan=0; 再跑 archived/attached=0(幂等); 已有 LEGACY 复用
// 自建三个项目(P 主项目 / PL 带里程碑的历史项目 / PL2 已有 LEGACY 文档的历史项目) + 四个账号, after 里全删。
// 迁移一律带 projectIds 只迁自己的项目, 不动共享库里的别人数据
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { createDoc } from '../../src/services/requirementDocs.js'
import { parseWeek, parseMonth, parseDay, bucketsInPeriod } from '../../src/services/deliveryLog.js'
import { api, createTestUser, uniqName, seedMilestone, BASE, TIMELINE, seedEvidence } from './helpers.js'

const D = '/api/fde/delivery'
const R = '/api/fde/requirement-docs'

describe('交付三视图 / 导出 / 历史迁移 P1-c', () => {
  let PM, BOSS, ENG, OUT, P, PL, PL2, doc
  const F = {}            // itemNo → task id(BigInt)
  const L = {}            // 历史任务
  let pm, boss

  before(async () => {
    ;[PM, BOSS, ENG, OUT] = await Promise.all([
      createTestUser('MANAGER', { name: uniqName('交付经理') }),
      createTestUser('ADMIN', { name: uniqName('交付老板') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('交付工程师') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('局外工程师') })
    ])
    pm = api(PM.token)
    boss = api(BOSS.token)
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(customer, '库里至少要有一个客户')
    const mk = tag => prisma.project.create({
      data: { code: `UT-DL${tag}-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName(`交付项目${tag}`), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
    P = await mk('A'); PL = await mk('L'); PL2 = await mk('M')
    const eng = await prisma.engineer.findUnique({ where: { userId: BigInt(ENG.id) } })
    await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(ENG.id), engineerId: eng.id, roleInProject: 'DEV' } })

    // 需求文档 + 五个功能(粗排档各不相同)
    const c = await pm.post(R, { ...TIMELINE, projectId: String(P.id), title: uniqName('交付RD'), contentMd: '# 交付RD\n', docType: 'MD' })
    assert.equal(c.status, 200, c.message)
    doc = c.data
    const items = [
      { itemNo: 'F-01', name: '装箱日报', interaction: '点开弹窗，保存成功提示', acceptanceCriteria: '合计正确\n导出一致', planBucket: 'THIS_WEEK' },
      { itemNo: 'F-02', name: '通知单', interaction: '点开弹窗，保存成功提示', acceptanceCriteria: '可下载', planBucket: 'THIS_WEEK' },
      { itemNo: 'F-03', name: '扫码录入', interaction: '点开弹窗，保存成功提示', planBucket: 'NEXT_WEEK' },
      { itemNo: 'F-04', name: '月报', interaction: '点开弹窗，保存成功提示', planBucket: 'THIS_MONTH' },
      { itemNo: 'F-05', name: '=SUM(A1)', interaction: '点开弹窗，保存成功提示', planBucket: 'THIS_WEEK' }   // 公式开头: 导出要防注入
    ]
    const cf = await pm.post(`${R}/${doc.id}/functions/confirm`, { items })
    assert.equal(cf.status, 200, cf.message)
    for (const t of await prisma.task.findMany({ where: { requirementDocId: BigInt(doc.id) } })) F[t.docItemNo] = t.id
    for (const no of ['F-01', 'F-02', 'F-03', 'F-04']) {
      const r = await pm.put(`/api/fde/tasks/${F[no]}`, { assigneeUserId: ENG.id })
      assert.equal(r.code, 0, r.message)
    }
  })

  after(async () => {
    const pids = [P, PL, PL2].filter(Boolean).map(p => p.id)
    const tasks = await prisma.task.findMany({ where: { projectId: { in: pids } }, select: { id: true } })
    const docs = await prisma.requirementDoc.findMany({ where: { projectId: { in: pids } }, select: { id: true } })
    await prisma.deliveryLog.deleteMany({ where: { functionId: { in: tasks.map(t => t.id) } } })
    await prisma.auditLog.deleteMany({ where: { OR: [
      { resourceType: 'requirement_doc', resourceId: { in: docs.map(d => d.id) } },
      { resourceType: 'delivery', userId: BigInt(BOSS.id) }
    ] } })
    await prisma.activity.deleteMany({ where: { entity: 'task', entityId: { in: tasks.map(t => t.id) } } }).catch(() => {})
    await prisma.task.deleteMany({ where: { projectId: { in: pids } } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: docs.map(d => d.id) } } })
    await prisma.requirementDoc.deleteMany({ where: { projectId: { in: pids } } })
    await prisma.milestone.deleteMany({ where: { projectId: { in: pids } } })
    await prisma.projectMember.deleteMany({ where: { projectId: { in: pids } } })
    for (const id of pids) await prisma.project.delete({ where: { id } }).catch(() => {})
    for (const u of [PM, BOSS, ENG, OUT].filter(Boolean)) await u.cleanup()
  })

  const logsOf = async id => (await prisma.deliveryLog.findMany({ where: { functionId: BigInt(id) }, orderBy: { id: 'asc' } }))
  const eventsOf = async id => (await logsOf(id)).map(l => l.event)
  const status = (id, s, extra = {}) => pm.post(`/api/fde/tasks/${id}/status`, { status: s, ...extra })

  test('① 状态真变化才写流水: 开始 / 完成 / 验收不重复 / 阻塞带原因 / 解除 / 重开; 重复提交不写', async () => {
    // F-01: 开始 → 重复开始 → 完成 → 验收
    assert.equal((await status(F['F-01'], 'IN_PROGRESS')).code, 0)
    assert.equal((await status(F['F-01'], 'IN_PROGRESS')).code, 0)
    assert.equal((await pm.put(`/api/fde/tasks/${F['F-01']}`, { status: 'IN_PROGRESS' })).code, 0)
    assert.equal((await status(F['F-01'], 'DONE')).code, 0)
    await seedEvidence(F['F-01'], PM.id)   // 0.8.21 进入 VERIFIED 要先有验收材料
    assert.equal((await status(F['F-01'], 'VERIFIED')).code, 0)
    assert.deepEqual(await eventsOf(F['F-01']), ['STARTED', 'COMPLETED'])

    // F-02: 开始 → 阻塞(原因) → 恢复 → 再阻塞(新原因); 走 PUT 也记
    await status(F['F-02'], 'IN_PROGRESS')
    await status(F['F-02'], 'BLOCKED', { note: '等客户接口' })
    await pm.put(`/api/fde/tasks/${F['F-02']}`, { status: 'IN_PROGRESS' })
    await pm.put(`/api/fde/tasks/${F['F-02']}`, { status: 'BLOCKED', note: '等客户第二次' })
    await pm.put(`/api/fde/tasks/${F['F-02']}`, { status: 'BLOCKED', note: '重复提交' })
    const l2 = await logsOf(F['F-02'])
    assert.deepEqual(l2.map(l => l.event), ['STARTED', 'BLOCKED', 'UNBLOCKED', 'STARTED', 'BLOCKED'])
    assert.equal(l2[1].note, '等客户接口')
    assert.equal(l2[4].note, '等客户第二次')
    assert.equal(String(l2[0].operatorId), PM.id)

    // F-03: 直接完成 → 退回进行中(重开) → 再完成
    await status(F['F-03'], 'DONE')
    await status(F['F-03'], 'IN_PROGRESS')
    await status(F['F-03'], 'DONE')
    assert.deepEqual(await eventsOf(F['F-03']), ['COMPLETED', 'REOPENED', 'STARTED', 'COMPLETED'])

    // F-04: 开始; F-05: 只排队(QUEUED 不是交付事件)
    await status(F['F-04'], 'IN_PROGRESS')
    await status(F['F-05'], 'QUEUED')
    assert.deepEqual(await eventsOf(F['F-05']), [])

    // 直接建成已完成也记一条完成
    const t6 = await pm.post('/api/fde/tasks', { projectId: String(P.id), title: uniqName('直接完成'), status: 'DONE' })
    assert.equal(t6.code, 0, t6.message)
    F.T6 = BigInt(t6.data.id)
    assert.deepEqual(await eventsOf(F.T6), ['COMPLETED'])

    // 无效状态 ARCHIVED 不能手动置
    assert.equal((await status(F['F-05'], 'ARCHIVED')).status, 400)
  })

  test('② 不回算: completedAt 有值但没有 COMPLETED 流水的功能不算完成', async () => {
    const t7 = await prisma.task.create({ data: { projectId: P.id, requirementDocId: BigInt(doc.id), docItemNo: 'F-07', title: '只有完成时间', status: 'DONE', completedAt: new Date(), createdBy: BigInt(PM.id) } })
    F.T7 = t7.id
    const r = await pm.get(`${D}/today?projectId=${P.id}`)
    assert.equal(r.code, 0, r.message)
    assert.ok(!r.data.completed.some(x => x.id === String(t7.id)), '没有流水的完成不应出现在今日完成里')
  })

  test('③ 今日视图: 完成(去重) / 进行中 / 阻塞(带原因), 每项含功能名 / 所属需求文档 / 负责人 / 时间', async () => {
    const r = await pm.get(`${D}/today?projectId=${P.id}`)
    assert.equal(r.code, 0, r.message)
    const ids = list => list.map(x => x.id).sort()
    assert.deepEqual(ids(r.data.completed), [F['F-01'], F['F-03'], F.T6].map(String).sort())
    assert.deepEqual(ids(r.data.inProgress), [String(F['F-04'])])
    assert.deepEqual(ids(r.data.blocked), [String(F['F-02'])])
    const f1 = r.data.completed.find(x => x.id === String(F['F-01']))
    assert.equal(f1.name, '装箱日报')
    assert.equal(f1.itemNo, 'F-01')
    assert.equal(f1.docNo, doc.docNo)
    assert.ok(f1.docTitle)
    assert.equal(f1.assigneeName, ENG.name)
    assert.equal(f1.assigneeUserId, ENG.id)
    assert.ok(f1.time)
    assert.equal(r.data.blocked[0].reason, '等客户第二次')
    // 昨天: 今天才完成的不算
    const y = parseDay(null, new Date(Date.now() - 86400e3)).key
    const ry = await pm.get(`${D}/today?date=${y}&projectId=${P.id}`)
    assert.equal(ry.data.completed.length, 0)
    assert.equal((await pm.get(`${D}/today?date=2026-13-01`)).status, 400)
  })

  test('④ 本周: 完成数 = SQL 数 delivery_log 的 COMPLETED(按功能去重); 计划 / 按人 / 未完成原因', async () => {
    const w = parseWeek()
    const r = await pm.get(`${D}/week?week=${w.key}&projectId=${P.id}`)
    assert.equal(r.code, 0, r.message)
    const [{ c }] = await prisma.$queryRaw`SELECT COUNT(DISTINCT dl.function_id) AS c FROM delivery_log dl JOIN tasks t ON t.id = dl.function_id
      WHERE dl.event = 'COMPLETED' AND dl.occurred_at >= ${w.start} AND dl.occurred_at < ${w.end} AND t.project_id = ${P.id} AND t.deleted_at IS NULL`
    assert.equal(r.data.completedCount, Number(c))
    assert.equal(r.data.completedCount, 3)
    // 计划: THIS_WEEK 档的 F-01 / F-02 / F-05
    assert.equal(r.data.plannedCount, 3)
    assert.equal(r.data.plannedDoneCount, 1)
    const eng = r.data.byAssignee.find(a => a.userId === ENG.id)
    assert.equal(eng.count, 2)
    assert.equal(eng.name, ENG.name)
    assert.equal(r.data.byAssignee.find(a => a.userId === null).count, 1)
    const un = Object.fromEntries(r.data.unfinished.map(u => [u.itemNo, u]))
    assert.deepEqual(Object.keys(un).sort(), ['F-02', 'F-05'])
    assert.equal(un['F-02'].reasonCode, 'BLOCKED')
    assert.match(un['F-02'].reason, /等客户第二次/)
    assert.equal(un['F-02'].note, '等客户第二次')
    assert.equal(un['F-05'].note, null)
    assert.equal(un['F-05'].reasonCode, 'NOT_STARTED')
    assert.equal((await pm.get(`${D}/week?week=2026-W60`)).status, 400)
  })

  test('⑤ 本月: 完成率 / 按需求文档 / 与 SQL 一致', async () => {
    const m = parseMonth()
    const r = await pm.get(`${D}/month?month=${m.key}&projectId=${P.id}`)
    assert.equal(r.code, 0, r.message)
    const [{ c }] = await prisma.$queryRaw`SELECT COUNT(DISTINCT dl.function_id) AS c FROM delivery_log dl JOIN tasks t ON t.id = dl.function_id
      WHERE dl.event = 'COMPLETED' AND dl.occurred_at >= ${m.start} AND dl.occurred_at < ${m.end} AND t.project_id = ${P.id} AND t.deleted_at IS NULL`
    assert.equal(r.data.completedCount, Number(c))
    const buckets = bucketsInPeriod('month', m)
    const bucketOf = { 'F-01': 'THIS_WEEK', 'F-02': 'THIS_WEEK', 'F-03': 'NEXT_WEEK', 'F-04': 'THIS_MONTH', 'F-05': 'THIS_WEEK' }
    const planned = Object.keys(bucketOf).filter(k => buckets.includes(bucketOf[k]))
    assert.equal(r.data.plannedCount, planned.length)
    const plannedDone = planned.filter(k => ['F-01', 'F-03'].includes(k)).length
    assert.equal(r.data.completionRate, Math.round(plannedDone / planned.length * 100))
    const d = r.data.byDoc.find(x => x.docId === String(doc.id))
    assert.equal(d.docNo, doc.docNo)
    assert.ok(d.total >= planned.length)
    assert.equal(d.done, ['F-01', 'F-03'].length)
    assert.ok(r.data.byDoc.some(x => x.docId === null && x.done === 1), '没挂文档的直接完成功能单列一组')
  })

  test('⑥ 历史月份(2025-03): 全凭流水算完成 / 延期(晚完成 + 过期未完成)', async () => {
    await prisma.deliveryLog.create({ data: { functionId: F['F-01'], event: 'COMPLETED', occurredAt: new Date('2025-03-05T02:00:00Z') } })
    const t8 = await prisma.task.create({ data: { projectId: P.id, requirementDocId: BigInt(doc.id), docItemNo: 'F-08', title: '晚交的', status: 'DONE', dueDate: new Date('2025-03-10'), createdBy: BigInt(PM.id), assigneeId: (await prisma.engineer.findUnique({ where: { userId: BigInt(ENG.id) } })).id } })
    F.T8 = t8.id
    await prisma.deliveryLog.create({ data: { functionId: t8.id, event: 'COMPLETED', occurredAt: new Date('2025-03-12T02:00:00Z') } })
    await prisma.task.update({ where: { id: F['F-05'] }, data: { dueDate: new Date('2025-03-15') } })

    const r = await pm.get(`${D}/month?month=2025-03&projectId=${P.id}`)
    assert.equal(r.code, 0, r.message)
    assert.equal(r.data.completedCount, 2)          // F-01(注入) + F-08
    assert.equal(r.data.plannedCount, 2)            // 截止日在 3 月: F-08 / F-05
    assert.equal(r.data.completionRate, 50)
    const dl = Object.fromEntries(r.data.delayed.map(x => [x.itemNo, x]))
    assert.equal(dl['F-08'].delayType, 'LATE')
    assert.equal(dl['F-08'].delayDays, 2)
    assert.equal(dl['F-05'].delayType, 'OVERDUE')
    assert.equal(r.data.byDoc.length, 1)
    assert.deepEqual([r.data.byDoc[0].total, r.data.byDoc[0].done], [3, 2])
  })

  const recs0 = lines => lines.slice(1)
  test('⑦ 导出 CSV: BOM + 首行即表头 + 中文列名(含项目名称 / 计划) + 防公式注入; 口径在响应头; md 也能导; 行数与流水一致', async () => {
    const res = await fetch(`${BASE}${D}/export?month=2025-03&projectId=${P.id}&format=csv`, { headers: { Authorization: `Bearer ${PM.token}` } })
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type'), /text\/csv/)
    // 文件名: filename* 是 RFC 5987 编码的中文原名, filename 是 ASCII 兜底
    const cd = res.headers.get('content-disposition')
    const star = /filename\*=UTF-8''([^;]+)/.exec(cd)
    assert.ok(star, cd)
    assert.equal(decodeURIComponent(star[1]), `交付清单_${P.code}_2025-03.csv`)
    assert.ok(!/[()'*]/.test(star[1]), 'filename* 里 ( ) \' * 也要编码')
    assert.match(cd, /filename="delivery_[\x20-\x7E]+_2025-03\.csv"/)
    // 口径: URL 编码的中文放 X-Export-Basis
    const basis = decodeURIComponent(res.headers.get('x-export-basis') || '')
    assert.match(basis, /^口径：该月有交付流水.*共 2 条，其中该月完成 2 条/)
    const buf = Buffer.from(await res.arrayBuffer())
    assert.deepEqual([...buf.subarray(0, 3)], [0xEF, 0xBB, 0xBF], 'UTF-8 BOM')
    const lines = buf.toString('utf8').slice(1).trimEnd().split('\r\n')
    assert.equal(lines[0], '项目名称,需求文档编号,需求文档标题,文档开始时间,文档上线时间,功能编号,功能名称,交互要求,验收标准,计划,状态,负责人,完成时间', '首行就是表头')
    assert.ok(recs0(lines).find(l => l.includes(',F-01,')).includes(',点开弹窗，保存成功提示,'), '0.8.1 交互要求列')
    assert.ok(!buf.toString('utf8').includes('# 交付清单'), 'CSV 里不再有口径注释行')
    assert.equal(Number(res.headers.get('x-export-rows')), 2)
    const recs = lines.slice(1)   // 记录之间是 \r\n; 单元格里的换行是 \n(在引号里), 不会被切开
    assert.equal(recs.length, 2, '2025-03 有流水的只有 F-01 / F-08')
    const f1 = recs.find(l => l.includes(',F-01,'))
    assert.ok(f1.startsWith(`${P.name},${doc.docNo},`), f1)
    assert.ok(f1.includes(`,${TIMELINE.startedAt},${TIMELINE.launchAt},F-01,`), `0.8.6 文档开始 / 上线时间列: ${f1}`)
    assert.ok(f1.includes('"合计正确\n导出一致"') || f1.includes('合计正确'), f1)
    assert.ok(f1.includes(',本周,已验收,') && f1.includes(ENG.name) && f1.endsWith('2025-03-05 10:00'), `计划列 = 粗排档: ${f1}`)
    const f8 = recs.find(l => l.includes(',F-08,'))
    assert.ok(f8.includes(',2025-03-10,已完成,'), `计划列 = 日期: ${f8}`)

    // 没有交付记录的月份: 204, 不下空表(csv / md 都是)
    for (const fmt of ['csv', 'md']) {
      const empty = await fetch(`${BASE}${D}/export?month=2025-01&projectId=${P.id}&format=${fmt}`, { headers: { Authorization: `Bearer ${PM.token}` } })
      assert.equal(empty.status, 204, fmt)
      assert.equal(empty.headers.get('x-export-rows'), '0')
      assert.equal((await empty.arrayBuffer()).byteLength, 0)
    }

    // 本月: 行 = 本月有任何流水的功能(SQL 对数); F-05 名字以 = 开头被加 '
    const m = parseMonth()
    const res2 = await fetch(`${BASE}${D}/export?month=${m.key}&projectId=${P.id}`, { headers: { Authorization: `Bearer ${PM.token}` } })
    const text2 = (await res2.text()).replace(/^﻿/, '')
    const [{ c }] = await prisma.$queryRaw`SELECT COUNT(DISTINCT dl.function_id) AS c FROM delivery_log dl JOIN tasks t ON t.id = dl.function_id
      WHERE dl.occurred_at >= ${m.start} AND dl.occurred_at < ${m.end} AND t.project_id = ${P.id} AND t.deleted_at IS NULL`
    assert.equal(Number(res2.headers.get('x-export-rows')), Number(c))
    await status(F['F-05'], 'IN_PROGRESS')
    const text3 = await (await fetch(`${BASE}${D}/export?month=${m.key}&projectId=${P.id}`, { headers: { Authorization: `Bearer ${PM.token}` } })).text()
    assert.ok(text3.includes(",'=SUM(A1),"), '公式开头的单元格要加 \' 前缀')
    assert.ok(text2.length > 0)

    const md = await fetch(`${BASE}${D}/export?month=2025-03&projectId=${P.id}&format=md`, { headers: { Authorization: `Bearer ${PM.token}` } })
    const mdText = await md.text()
    assert.match(md.headers.get('content-type'), /text\/markdown/)
    assert.equal(decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(md.headers.get('content-disposition'))[1]), `交付清单_${P.code}_2025-03.md`)
    // 口径写在 Markdown 开头: 标题下第一段就是口径
    const mdLines = mdText.replace(/^\uFEFF/, '').split('\n')
    assert.match(mdLines[0], /^# 交付清单 2025-03 · /)
    assert.match(mdLines[2], /^> 口径：该月有交付流水/)
    assert.match(mdText, /\| 项目名称 \| 需求文档编号 \| 需求文档标题 \| 文档开始时间 \| 文档上线时间 \| 功能编号 \| 功能名称 \| 交互要求 \| 验收标准 \| 计划 \| 状态 \| 负责人 \| 完成时间 \|/)
    assert.equal((await pm.get(`${D}/export?month=2025-03&projectId=${P.id}&format=xlsx`)).status, 400)
  })

  test('⑧ 数据范围: 不在项目里的工程师看不到(404); 项目成员能看', async () => {
    assert.equal((await api(OUT.token).get(`${D}/today?projectId=${P.id}`)).status, 404)
    assert.equal((await api(OUT.token).get(`${D}/export?month=2025-03&projectId=${P.id}`)).status, 404)
    const own = await api(ENG.token).get(`${D}/week?projectId=${P.id}`)
    assert.equal(own.code, 0, own.message)
  })

  test('⑨ 历史迁移: 非 ADMIN 403; 默认 dryRun 不写; 实跑 orphan=0; 再跑 0/0; 已有 LEGACY 复用', async () => {
    // PL: 两个里程碑 + 四个历史任务(另有一个已删的不算); PL2: 已有一份 LEGACY
    const m1 = (await seedMilestone(PL.id, { name: '一期' })).data.id
    const m2 = (await seedMilestone(PL.id, { name: '二期' })).data.id
    const mkT = (p, title, st, extra = {}) => prisma.task.create({ data: { projectId: p.id, title, status: st, createdBy: BigInt(PM.id), ...extra } })
    L.a = await mkT(PL, '历史-完成', 'DONE', { milestoneId: BigInt(m1), completedAt: new Date('2025-01-02T02:00:00Z') })
    L.b = await mkT(PL, '历史-已验收', 'VERIFIED', { milestoneId: BigInt(m1), archivedAt: new Date('2025-02-01T00:00:00Z') })
    L.c = await mkT(PL, '历史-待开始', 'TODO', { milestoneId: BigInt(m2) })
    L.d = await mkT(PL, '历史-进行中', 'IN_PROGRESS')
    L.x = await mkT(PL, '历史-已删', 'DONE', { deletedAt: new Date() })
    const legacy2 = await createDoc(prisma, { projectId: PL2.id, status: 'LEGACY', title: 'PL2 历史', docType: 'MD', contentMd: '', createdBy: BigInt(PM.id) })
    L.e = await mkT(PL2, '历史2-完成', 'DONE')
    L.f = await mkT(PL2, '历史2-待开始', 'TODO')
    const only = [String(PL.id), String(PL2.id)]

    assert.equal((await pm.post(`${D}/migrate-legacy`, { projectIds: only, dryRun: false })).status, 403)

    const dry = await boss.post(`${D}/migrate-legacy`, { projectIds: only })
    assert.equal(dry.code, 0, dry.message)
    assert.equal(dry.data.dryRun, true)
    assert.deepEqual([dry.data.projects, dry.data.archived, dry.data.attached, dry.data.orphan], [2, 3, 6, 0])
    assert.deepEqual([dry.data.legacyCreated, dry.data.legacyReused], [1, 1])
    assert.equal(await prisma.requirementDoc.count({ where: { projectId: PL.id } }), 0, 'dryRun 不建文档')
    assert.equal((await prisma.task.findUnique({ where: { id: L.a.id } })).status, 'DONE', 'dryRun 不改状态')

    const run = await boss.post(`${D}/migrate-legacy`, { projectIds: only, dryRun: false })
    assert.equal(run.code, 0, run.message)
    assert.deepEqual([run.data.projects, run.data.archived, run.data.attached, run.data.orphan], [2, 3, 6, 0])

    const docL = await prisma.requirementDoc.findFirst({ where: { projectId: PL.id, deletedAt: null } })
    assert.equal(docL.status, 'LEGACY')
    assert.equal(docL.docType, 'MD')
    assert.equal(docL.title, `${PL.name} 历史需求文档`)
    assert.match(docL.contentMd, /## 一期（2）[\s\S]*## 二期（1）[\s\S]*## 未归属里程碑（1）/)
    assert.match(docL.contentMd, /历史-完成 \| 已完成（已归档） \| — \| 2025-01-02 10:00/)
    const a = await prisma.task.findUnique({ where: { id: L.a.id } })
    assert.equal(a.status, 'ARCHIVED')
    assert.ok(a.archivedAt)
    assert.equal(String(a.requirementDocId), String(docL.id))
    assert.equal(String(a.milestoneId), String(m1), '原里程碑关系保留')
    const b = await prisma.task.findUnique({ where: { id: L.b.id } })
    assert.equal(b.status, 'ARCHIVED')
    assert.equal(b.archivedAt.toISOString(), '2025-02-01T00:00:00.000Z', '原来就有归档时间的不覆盖')
    assert.equal((await prisma.task.findUnique({ where: { id: L.c.id } })).status, 'TODO', '未完成的不归档')
    assert.equal((await prisma.task.findUnique({ where: { id: L.x.id } })).requirementDocId, null, '已删的不动')
    for (const t of [L.e, L.f]) assert.equal(String((await prisma.task.findUnique({ where: { id: t.id } })).requirementDocId), String(legacy2.id), '已有 LEGACY 复用')
    assert.equal(await prisma.requirementDoc.count({ where: { projectId: PL2.id } }), 1)
    assert.equal(await prisma.deliveryLog.count({ where: { functionId: { in: [L.a.id, L.b.id, L.e.id] } } }), 0, '归档不写交付流水')
    const audits = await prisma.auditLog.findMany({ where: { action: 'LEGACY_MIGRATE', resourceType: 'requirement_doc', resourceId: { in: [docL.id, legacy2.id] } } })
    assert.equal(audits.length, 2)
    assert.ok(audits.some(x => x.details.archivedIds.includes(`${L.a.id}:DONE`)))

    const again = await boss.post(`${D}/migrate-legacy`, { projectIds: only, dryRun: false })
    assert.deepEqual([again.data.archived, again.data.attached, again.data.orphan], [0, 0, 0])
    assert.equal(await prisma.requirementDoc.count({ where: { projectId: PL.id } }), 1, '不重复建')

    // LEGACY 文档在需求文档列表里, 功能清单就是历史任务
    const list = await pm.get(`${R}?projectId=${PL.id}`)
    const it = list.data.list.find(d => d.status === 'LEGACY')
    assert.equal(it.functionCount, 4)
    // 主项目 P 不在 projectIds 里, 它的无文档功能没被动
    assert.equal((await prisma.task.findUnique({ where: { id: F.T6 } })).requirementDocId, null)
  })
})
