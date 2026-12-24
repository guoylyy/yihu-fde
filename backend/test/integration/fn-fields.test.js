// 0.7.9 功能带上文档里的说明与验收 + 行内快速指派与排期
// 老板: 「整理了功能过后, 没有把功能的描述和要求同步到功能描述里, 也没有快速指派执行人和完成时间的操作」
//   ① 五列表格(编号/名称/说明/验收/优先级) → 生成后逐字段落库(说明 / 验收 / 优先级 / 编号 / 排序)
//   ② 两列表格 → 说明有值、验收为空, extract / confirm 都带 NO_ACCEPTANCE 提示, 不报错
//   ③ 回填(仅 ADMIN): 老数据(标题「F1 xxx」、说明 / 编号全空)按标题配上 → 补说明 + 编号; 再跑 filled=0; 手工改过的说明不覆盖
//   ④ 候选人: 项目成员 + 本部门工程师, 停用的不列, 按姓名 / 工号搜
//   ⑤ 行内改负责人 → 返回 assigneeName, 写审计 TASK_UPDATE; 改回来再留一条
//   ⑥ 批量 PATCH /tasks/bulk: 3 条一次指派 + 完成时间 → 3 条都变, 3 条审计; 一条不合法整批不动
//   ⑦ 详情里改优先级 → 再取仍是新值
// 自建项目 + 账号(B079 前缀), after 里全删
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { api, createTestUser, uniqName, TIMELINE } from './helpers.js'

const R = '/api/fde/requirement-docs'
const T = '/api/fde/tasks'

const MD_FIVE = `# B079 五列文档

## 四、功能清单

| 编号 | 功能名称 | 说明 | 交互要求 | 验收标准 | 优先级 |
|---|---|---|---|---|---|
| F-01 | 装箱日报汇总 | 按日期区间汇总各工段完成箱数 | 主管点「汇总」选区间，表格刷新 | 选区间后合计正确<br>导出与页面一致 | P0 |
| F-02 | 试搭通知单 | 按现场模板生成 PDF | 点「生成」后下载 PDF | 下载可打开 | 高 |
| F-03 | 库位推荐 | 按品类推荐空库位 | 入库页自动带出推荐库位 | 推荐的库位为空 | P2 |
| F-04 | 出库复核 | 出库前二次扫码 | 扫错红字提示并震动 | 扫错给出提示 | 低 |
`

const MD_TWO = `# B079 两列文档

## 功能

| 功能 | 描述 |
|---|---|
| 巡检打卡 | 到店定位打卡 |
| 巡检报告 | 每日汇总推送 |
`

// RD-0001 同款写法: 对照表只有「功能 / 落在哪里 / 现有基础」, 说明写在各自的「### F1 xxx」小节里
const MD_LEGACY = `# B079 老文档

## 业务规则

### 装箱节点

- 装箱节点 = 客户交期 − 提前天数。

## 功能需求

| 功能 | 落在哪里 | 现有基础 |
|---|---|---|
| F1 工作中心与标准周期 | 系统设置 | 现有 11 道工序 |
| F2 装箱节点 | 订单管理 | 已有排单接口 |
| F3 自动倒排 | 订单详情页 | 已有计划字段 |

### F1 工作中心与标准周期

- 维护工作中心清单：名称、顺序、负责人。

**交互需求**

- 每行一个工作中心，可拖动调整顺序。

### F2 装箱节点

- 订单导入时按客户交期自动带出装箱节点。

**验收标准**

- ☐ 填客户交期后装箱节点自动算出
- ☐ 冻结期内不能改

### F3 自动倒排

- 装箱节点确定后自动生成各工作中心的要求完成日。
`

describe('0.7.9 功能字段 + 回填 + 快速指派 / 批量', () => {
  let BOSS, PM, WANG, LI, OFF, OUT, CUSTOMER, P
  const D = {}
  const mk = (tag) => prisma.project.create({
    data: { code: `B079-${tag}-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName(`B079 ${tag}`), customerId: CUSTOMER.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
  })
  const createDoc = async (title, md) => {
    const r = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P.id), title, contentMd: md, docType: 'MD' })
    assert.equal(r.status, 200, r.message)
    return r.data
  }
  const fns = async (doc) => (await prisma.task.findMany({ where: { requirementDocId: BigInt(doc.id), deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }))
  const engOf = async (u) => (await prisma.engineer.findUnique({ where: { userId: BigInt(u.id) } })).id

  before(async () => {
    ;[BOSS, PM, WANG, LI, OFF, OUT] = await Promise.all([
      createTestUser('ADMIN', { name: uniqName('B079 老板') }),
      createTestUser('MANAGER', { name: uniqName('B079 负责人') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B079 王工') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B079 李工') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B079 停用') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B079 外人') })
    ])
    CUSTOMER = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(CUSTOMER, '库里至少要有一个客户')
    P = await mk('main')
    for (const u of [PM, WANG, LI, OFF]) {
      await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(u.id), engineerId: await engOf(u), roleInProject: 'DEV' } })
    }
    await prisma.user.update({ where: { id: BigInt(OFF.id) }, data: { status: 0 } })
  })

  after(async () => {
    if (!P) return
    const docs = (await prisma.requirementDoc.findMany({ where: { projectId: P.id }, select: { id: true } })).map(d => d.id)
    const tids = (await prisma.task.findMany({ where: { projectId: P.id }, select: { id: true } })).map(t => t.id)
    const users = [BOSS, PM, WANG, LI, OFF, OUT].filter(Boolean)
    await prisma.auditLog.deleteMany({ where: { OR: [{ resourceType: 'requirement_doc', resourceId: { in: docs } }, { resourceType: 'task', resourceId: { in: tids } }] } })
    await prisma.deliveryLog.deleteMany({ where: { functionId: { in: tids } } })
    await prisma.activity.deleteMany({ where: { OR: [{ entity: 'task', entityId: { in: tids } }, { actorId: { in: users.map(u => BigInt(u.id)) } }] } })
    await prisma.task.deleteMany({ where: { projectId: P.id } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: docs } } })
    await prisma.requirementDoc.deleteMany({ where: { id: { in: docs } } })
    await prisma.projectMember.deleteMany({ where: { projectId: P.id } })
    await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    for (const u of users) await u.cleanup()
  })

  test('① 五列表格 → 4 个功能逐字段落库(说明 / 验收 / 优先级 / 编号 / 排序)', async () => {
    D.five = await createDoc(uniqName('B079 五列'), MD_FIVE)
    const ex = await api(PM.token).post(`${R}/${D.five.id}/extract`)
    assert.equal(ex.status, 200, ex.message)
    assert.equal(ex.data.items.length, 4)
    assert.deepEqual(ex.data.warnings, [], '有验收列: 不提示')
    const c = await api(PM.token).post(`${R}/${D.five.id}/functions/confirm`, { items: ex.data.items })
    assert.equal(c.status, 200, c.message)
    assert.equal(c.data.created, 4)
    const rows = await fns(D.five)
    assert.deepEqual(rows.map(t => [t.docItemNo, t.title, t.description, t.priority, t.sortOrder]), [
      ['F-01', '装箱日报汇总', '按日期区间汇总各工段完成箱数', 'URGENT', 0],
      ['F-02', '试搭通知单', '按现场模板生成 PDF', 'HIGH', 1],
      ['F-03', '库位推荐', '按品类推荐空库位', 'MEDIUM', 2],
      ['F-04', '出库复核', '出库前二次扫码', 'LOW', 3]
    ])
    assert.deepEqual(rows[0].acceptanceCriteria, [{ acNo: 'AC-1', text: '选区间后合计正确' }, { acNo: 'AC-2', text: '导出与页面一致' }])
    assert.deepEqual(rows[3].acceptanceCriteria, [{ acNo: 'AC-1', text: '扫错给出提示' }])
    assert.deepEqual(rows.map(t => [t.interactionRequirement, t.interactionWaived]), [
      ['主管点「汇总」选区间，表格刷新', false], ['点「生成」后下载 PDF', false], ['入库页自动带出推荐库位', false], ['扫错红字提示并震动', false]
    ])
    for (const t of rows) console.log(`ℹ ① ${t.docItemNo} | ${t.title} | 说明=${t.description} | 验收=${JSON.stringify(t.acceptanceCriteria)} | 优先级=${t.priority} | 排序=${t.sortOrder}`)
  })

  test('② 两列表格 → 说明有值、验收为空, extract / confirm 都带「没有验收标准列」提示', async () => {
    D.two = await createDoc(uniqName('B079 两列'), MD_TWO)
    const ex = await api(PM.token).post(`${R}/${D.two.id}/extract`)
    assert.equal(ex.status, 200, ex.message)
    assert.deepEqual(ex.data.warnings.map(w => w.code), ['NO_ACCEPTANCE', 'NO_INTERACTION'])
    assert.equal(ex.data.warnings[0].message, '本文档没有验收标准列，建议补充')
    // 0.8.1 两列表格没有交互要求: 这里显式豁免(交互要求的 422 另见 reqdoc-interaction.test.js)
    const c = await api(PM.token).post(`${R}/${D.two.id}/functions/confirm`, { items: ex.data.items, waiveInteraction: true })
    assert.equal(c.status, 200, c.message)
    assert.equal(c.data.warnings[0].code, 'NO_ACCEPTANCE')
    const rows = await fns(D.two)
    assert.deepEqual(rows.map(t => [t.title, t.description, t.acceptanceCriteria]), [['巡检打卡', '到店定位打卡', null], ['巡检报告', '每日汇总推送', null]])
  })

  test('③ 回填: 老数据按标题配上 → 补说明 + 编号(+验收); 再跑 filled=0; 手工改过的不覆盖; 非 ADMIN 403', async () => {
    D.legacy = await createDoc(uniqName('B079 老文档'), MD_LEGACY)
    // 模拟 0.7.8 之前的入库: 只有名称(带 F1 前缀), 说明 / 编号 / 验收全空
    const c = await api(PM.token).post(`${R}/${D.legacy.id}/functions/confirm`, {
      items: ['F1 工作中心与标准周期', 'F2 装箱节点', 'F3 自动倒排'].map(name => ({ name })), waiveInteraction: true
    })
    assert.equal(c.status, 200, c.message)
    assert.equal((await api(PM.token).post(`${R}/${D.legacy.id}/submit`)).status, 200)
    assert.equal((await api(PM.token).post(`${R}/${D.legacy.id}/approve`, {})).status, 200)
    let rows = await fns(D.legacy)
    assert.ok(rows.every(t => !t.description && !t.docItemNo))
    // F3 手工写过说明: 回填不能覆盖
    await prisma.task.update({ where: { id: rows[2].id }, data: { description: '手工写的说明' } })

    const deny = await api(PM.token).post(`${R}/${D.legacy.id}/backfill-functions`)
    assert.equal(deny.status, 403, '项目负责人也不行, 只有 ADMIN')

    const r1 = await api(BOSS.token).post(`${R}/${D.legacy.id}/backfill-functions`)
    assert.equal(r1.status, 200, r1.message)
    assert.equal(r1.data.matched, 3)
    assert.equal(r1.data.filled, 3)
    assert.equal(r1.data.skipped, 0)
    rows = await fns(D.legacy)
    assert.deepEqual(rows.map(t => t.docItemNo), ['F1', 'F2', 'F3'])
    assert.ok(rows[0].description.startsWith('- 维护工作中心清单：名称、顺序、负责人。'), rows[0].description)
    // 0.8.1 小节里的「**交互需求**」块回填进交互要求(只填空), 不再混在说明里; 补上后不再「交互待补」
    assert.ok(!rows[0].description.includes('**交互需求**'), rows[0].description)
    assert.deepEqual([rows[0].interactionRequirement, rows[0].interactionWaived], ['- 每行一个工作中心，可拖动调整顺序。', false])
    assert.deepEqual(rows.slice(1).map(t => [t.interactionRequirement, t.interactionWaived]), [[null, true], [null, true]], 'F2 / F3 文档里没写交互, 仍是交互待补')
    assert.ok(r1.data.changes.find(x => x.itemNo === 'F1').fields.includes('interactionRequirement'))
    assert.ok(rows[0].description.includes('- 落在哪里：系统设置'))
    assert.ok(!rows[1].description.includes('客户交期 − 提前天数'), 'F2 用的是「### F2 装箱节点」, 不是同名的业务规则小节')
    assert.deepEqual(rows[1].acceptanceCriteria, [{ acNo: 'AC-1', text: '填客户交期后装箱节点自动算出' }, { acNo: 'AC-2', text: '冻结期内不能改' }])
    assert.equal(rows[2].description, '手工写的说明', '手工改过的说明不覆盖')
    assert.deepEqual(r1.data.changes.find(x => x.itemNo === 'F3').fields, ['docItemNo'])
    const audit = await prisma.auditLog.findFirst({ where: { action: 'REQDOC_FUNCTIONS_BACKFILL', resourceId: BigInt(D.legacy.id) } })
    assert.equal(audit.details.filled, 3)
    console.log(`ℹ ③ 第一次 matched=${r1.data.matched} filled=${r1.data.filled} skipped=${r1.data.skipped}`)

    const r2 = await api(BOSS.token).post(`${R}/${D.legacy.id}/backfill-functions`)
    assert.equal(r2.status, 200, r2.message)
    assert.deepEqual([r2.data.matched, r2.data.filled, r2.data.skipped], [3, 0, 3], '幂等: 再跑一次什么都不补')
    console.log(`ℹ ③ 第二次 matched=${r2.data.matched} filled=${r2.data.filled} skipped=${r2.data.skipped}`)
  })

  test('④ 候选人: 项目成员 + 本部门工程师, 停用的不列, 按姓名 / 工号搜', async () => {
    const r = await api(PM.token).get(`${T}/assignable?projectId=${P.id}`)
    assert.equal(r.status, 200, r.message)
    const byId = new Map(r.data.list.map(p => [p.userId, p]))
    assert.equal(byId.get(WANG.id)?.source, 'member')
    assert.equal(byId.get(LI.id)?.source, 'member')
    assert.ok(!byId.has(OFF.id), '停用的人不列')
    // 库里测试账号多, 部门候选可能超过 200 条上限: 用搜索把范围缩到 B079
    const b = await api(PM.token).get(`${T}/assignable?projectId=${P.id}&q=B079`)
    const inB = new Map(b.data.list.map(p => [p.userId, p]))
    assert.equal(inB.get(OUT.id)?.source, 'dept', '不是成员的在职工程师作为本部门候选(操作人没进任何团队时 = 全部在职工程师)')
    assert.ok(!inB.has(OFF.id), '搜索时停用的人也不列')
    const idx = (id) => b.data.list.findIndex(p => p.userId === id)
    assert.ok(idx(WANG.id) >= 0 && idx(WANG.id) < idx(OUT.id), '成员排在部门候选前面')
    const s1 = await api(PM.token).get(`${T}/assignable?projectId=${P.id}&q=${encodeURIComponent(WANG.name)}`)
    assert.ok(s1.data.list.some(p => p.userId === WANG.id))
    assert.ok(!s1.data.list.some(p => p.userId === LI.id))
    const s2 = await api(PM.token).get(`${T}/assignable?projectId=${P.id}&q=${LI.username}`)
    assert.deepEqual(s2.data.list.map(p => p.userId), [LI.id], '按工号(username)搜')
    const m = await api(PM.token).get(`/api/fde/projects/${P.id}/members?dept=0`)
    assert.equal(m.status, 200, m.message)
    assert.deepEqual(new Set(m.data.list.map(p => p.source)), new Set(['member']))
    assert.ok(m.data.list.some(p => p.userId === WANG.id))
    const outsider = await api(OUT.token).get(`/api/fde/projects/${P.id}/members`)
    assert.equal(outsider.status, 404, '非成员工程师看不到这个项目的人员')
  })

  test('⑤ 行内改负责人 → assigneeName + 审计 TASK_UPDATE; 改回来再留一条', async () => {
    const [t] = await fns(D.five)
    const wangEng = await engOf(WANG)
    const r = await api(PM.token).put(`${T}/${t.id}`, { assigneeId: String(wangEng), via: 'quick' })
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.assigneeName, WANG.name)
    const again = await api(PM.token).get(`${T}/${t.id}`)
    assert.equal(again.data.assignee.name, WANG.name, '刷新后仍是王工')
    const back = await api(PM.token).put(`${T}/${t.id}`, { assigneeId: null, via: 'quick' })
    assert.equal(back.status, 200, back.message)
    const logs = await prisma.auditLog.findMany({ where: { action: 'TASK_UPDATE', resourceType: 'task', resourceId: t.id }, orderBy: { id: 'asc' } })
    assert.equal(logs.length, 2)
    assert.deepEqual(logs[0].details.fields, ['assigneeId'])
    assert.deepEqual([logs[0].details.before.assigneeId, logs[0].details.after.assigneeId], [null, String(wangEng)])
    assert.deepEqual([logs[1].details.before.assigneeId, logs[1].details.after.assigneeId], [String(wangEng), null])
    assert.equal(logs[1].details.via, 'quick')
    // 停用的人不能被指派
    const off = await api(PM.token).put(`${T}/${t.id}`, { assigneeId: String(await engOf(OFF)) })
    assert.equal(off.status, 400)
  })

  test('⑥ 批量: 3 条一次指派王工 + 完成时间 2026-12-31 → 都变, 每条一条审计; 一条不合法整批不动', async () => {
    const rows = (await fns(D.five)).slice(0, 3)
    const ids = rows.map(t => String(t.id))
    const r = await api(PM.token).patch(`${T}/bulk`, { ids, set: { assigneeUserId: WANG.id, dueDate: '2026-12-31' } })
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.updated, 3)
    assert.equal(r.data.assigneeName, WANG.name)
    const after1 = await prisma.task.findMany({ where: { id: { in: rows.map(t => t.id) } } })
    const wangEng = await engOf(WANG)
    assert.ok(after1.every(t => String(t.assigneeId) === String(wangEng) && t.dueDate.toISOString().slice(0, 10) === '2026-12-31'))
    const logs = await prisma.auditLog.findMany({ where: { action: 'TASK_BULK_UPDATE', resourceId: { in: rows.map(t => t.id) } } })
    assert.equal(logs.length, 3)
    assert.ok(logs.every(l => l.details.batchSize === 3 && l.details.fields.includes('assigneeId') && l.details.after.dueDate === '2026-12-31'))

    // 再发一次同样的 → 0 条变化, 不多写审计
    const same = await api(PM.token).patch(`${T}/bulk`, { ids, set: { assigneeUserId: WANG.id, dueDate: '2026-12-31' } })
    assert.deepEqual([same.data.updated, same.data.unchanged], [0, 3])
    assert.equal(await prisma.auditLog.count({ where: { action: 'TASK_BULK_UPDATE', resourceId: { in: rows.map(t => t.id) } } }), 3)

    // 批量状态: TODO → IN_PROGRESS, 写交付流水
    const st = await api(PM.token).patch(`${T}/bulk`, { ids, set: { status: 'IN_PROGRESS' } })
    assert.equal(st.status, 200, st.message)
    assert.equal(await prisma.deliveryLog.count({ where: { functionId: { in: rows.map(t => t.id) }, event: 'STARTED' } }), 3)

    // 原子性: 置已验收但都不是 DONE → 403, 一条都不改
    const v = await api(PM.token).patch(`${T}/bulk`, { ids, set: { status: 'VERIFIED', priority: 'LOW' } })
    assert.equal(v.status, 403)
    assert.equal(v.data.blocked.length, 3)
    assert.ok((await prisma.task.findMany({ where: { id: { in: rows.map(t => t.id) } } })).every(t => t.status === 'IN_PROGRESS' && t.priority !== 'LOW'))
    // 混进一个不存在 / 无权的 id → 404, 整批不动
    const bad = await api(PM.token).patch(`${T}/bulk`, { ids: [...ids, '999999999999'], set: { priority: 'LOW' } })
    assert.equal(bad.status, 404)
    assert.deepEqual(bad.data.missing, ['999999999999'])
    assert.equal(await prisma.task.count({ where: { id: { in: rows.map(t => t.id) }, priority: 'LOW' } }), 0)
    // 非成员工程师: 范围外 → 404
    const out = await api(OUT.token).patch(`${T}/bulk`, { ids, set: { priority: 'LOW' } })
    assert.equal(out.status, 404)
    // 参数校验
    assert.equal((await api(PM.token).patch(`${T}/bulk`, { ids, set: {} })).status, 400)
    assert.equal((await api(PM.token).patch(`${T}/bulk`, { ids, set: { dueDate: '12/31' } })).status, 400)
    assert.equal((await api(PM.token).patch(`${T}/bulk`, { ids: [], set: { priority: 'LOW' } })).status, 400)
    assert.equal((await api(PM.token).patch(`${T}/bulk`, { ids, set: { assigneeUserId: OFF.id } })).status, 400, '停用的人不能批量指派')
  })

  test('⑦ 弹窗里改优先级 → 再取仍是新值, 审计记 priority', async () => {
    const t = (await fns(D.five))[3]
    const r = await api(PM.token).put(`${T}/${t.id}`, { priority: 'URGENT', via: 'quick' })
    assert.equal(r.status, 200, r.message)
    const again = await api(PM.token).get(`${T}/${t.id}`)
    assert.equal(again.data.priority, 'URGENT')
    const log = await prisma.auditLog.findFirst({ where: { action: 'TASK_UPDATE', resourceId: t.id }, orderBy: { id: 'desc' } })
    assert.deepEqual([log.details.before.priority, log.details.after.priority], ['LOW', 'URGENT'])
  })
})
