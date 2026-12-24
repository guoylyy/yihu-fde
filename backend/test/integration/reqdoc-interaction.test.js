// 0.8.1 需求文档每个功能必须包含「交互要求」(老板 2026-12-20)
//   ② 六列文档上传 → extract 带 interaction → 生成功能 → 详情 / 功能清单看得到交互要求原文
//   ③ 五列(无交互)文档 → 上传提示 W_NO_INTERACTION; 生成时 422 INTERACTION_REQUIRED, 指到第 N 条
//      个别行没写 → 同样 422, 指到那一条(不是第 1 条)
//   ④ waiveInteraction:true → 放行, 功能标「交互待补」, 审计 REQDOC_INTERACTION_WAIVE 恰好 1 条
//   ⑤ 老数据(无交互、未豁免)读取不报错: 功能清单 interaction=null / interactionPending=true; 详情 / 导出也不报错
//   ⑥ 小节里的「交互：」块也抓; 回填只填空; PUT /tasks/:id 补上交互要求后不再「交互待补」
// 自建项目 + 账号(B081 前缀), after 里全删
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { api, createTestUser, uniqName, BASE, TIMELINE } from './helpers.js'

const R = '/api/fde/requirement-docs'
const T = '/api/fde/tasks'

const MD_SIX = t => `# ${t}

## 四、功能清单

| 编号 | 功能名称 | 说明 | 交互要求 | 验收标准 | 优先级 |
|---|---|---|---|---|---|
| F-01 | 装箱日报汇总 | 按日期区间汇总 | 主管在日报页选日期区间（结束日不能早于开始日，否则标红）→ 点「查询」→ 表格刷新；无数据显示空态 | 合计与明细一致 | P0 |
| F-02 | 箱号扫码录入 | 扫码即入库 | 工人扫码 → 成功列表顶部插入一行并提示「已入库」；重复箱号红字「该箱号已入库」 | 1 秒内出现 | P0 |
| F-03 | 异常上报 | 拍照上报 | 点「异常上报」→ 弹窗选类型（必选）+ 照片 → 提交成功提示「已上报」；失败保留已填内容 | 主管 5 分钟内收到 | P1 |
`
const MD_FIVE = t => `# ${t}

## 四、功能清单

| 编号 | 功能名称 | 说明 | 验收标准 | 优先级 |
|---|---|---|---|---|
| F-01 | 装箱日报汇总 | 按日期区间汇总 | 合计正确 | P0 |
| F-02 | 箱号扫码录入 | 扫码即入库 | 1 秒内 | P0 |
| F-03 | 异常上报 | 拍照上报 | 5 分钟内 | P1 |
`
// 第 2 行交互要求空着, 第 3 条在小节里用「交互：」写
const MD_GAP = t => `# ${t}

## 四、功能清单

| 编号 | 功能名称 | 说明 | 交互说明 | 验收标准 |
|---|---|---|---|---|
| F-01 | 日报汇总 | 汇总 | 点「查询」刷新表格 | 合计正确 |
| F-02 | 扫码录入 | 扫码 |  | 1 秒内 |
| F-03 | 异常上报 | 拍照 |  | 5 分钟内 |

### F-03 异常上报

现场发现破损时拍照。

交互：工人点「上报」弹窗拍照，提交成功提示「已上报」
`

async function postForm(token, url, fields, file) {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v))
  if (file) fd.append('file', new Blob([file.buffer]), file.name)
  const r = await fetch(`${BASE}${url}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd })
  const d = await r.json()
  return { status: r.status, code: d.code, error: d.error, message: d.message, data: d.data, details: d.details }
}
const md = (text, name) => ({ buffer: Buffer.from(text, 'utf8'), name })

describe('0.8.1 需求文档功能必须带交互要求', () => {
  let PM, BOSS, CUSTOMER, P
  const D = {}

  before(async () => {
    ;[PM, BOSS] = await Promise.all([
      createTestUser('MANAGER', { name: uniqName('B081 负责人') }),
      createTestUser('ADMIN', { name: uniqName('B081 老板') })
    ])
    CUSTOMER = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(CUSTOMER, '库里至少要有一个客户')
    P = await prisma.project.create({
      data: { code: `B081-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('B081 项目'), customerId: CUSTOMER.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
  })

  after(async () => {
    if (!P) return
    const docs = (await prisma.requirementDoc.findMany({ where: { projectId: P.id }, select: { id: true } })).map(d => d.id)
    const tids = (await prisma.task.findMany({ where: { projectId: P.id }, select: { id: true } })).map(t => t.id)
    await prisma.auditLog.deleteMany({ where: { OR: [{ resourceType: 'requirement_doc', resourceId: { in: docs } }, { resourceType: 'task', resourceId: { in: tids } }] } })
    await prisma.deliveryLog.deleteMany({ where: { functionId: { in: tids } } })
    await prisma.activity.deleteMany({ where: { entity: 'task', entityId: { in: tids } } })
    await prisma.task.deleteMany({ where: { projectId: P.id } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: docs } } })
    await prisma.requirementDoc.deleteMany({ where: { id: { in: docs } } })
    await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    for (const u of [PM, BOSS].filter(Boolean)) await u.cleanup()
  })

  const fns = doc => prisma.task.findMany({ where: { requirementDocId: BigInt(doc.id), deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] })

  test('② 六列文档上传 → 解析出 interaction → 生成功能 → 详情 / 功能清单看得到交互要求原文', async () => {
    const pre = await postForm(PM.token, `${R}/validate`, { projectId: P.id }, md(MD_SIX('B081 六列'), 'six.md'))
    assert.equal(pre.data.verdict, 'PASS', JSON.stringify(pre.data.warnings))
    const c = await postForm(PM.token, R, { ...TIMELINE, projectId: P.id }, md(MD_SIX('B081 六列'), 'six.md'))
    assert.equal(c.status, 200, c.message)
    D.six = c.data
    const ex = await api(PM.token).post(`${R}/${D.six.id}/extract`)
    assert.equal(ex.status, 200, ex.message)
    assert.deepEqual(ex.data.tableHeader, ['编号', '功能名称', '说明', '交互要求', '验收标准', '优先级'])
    assert.ok(ex.data.items.every(i => i.interaction), '每条都带 interaction')
    assert.equal(ex.data.items[1].interaction, '工人扫码 → 成功列表顶部插入一行并提示「已入库」；重复箱号红字「该箱号已入库」')
    assert.deepEqual(ex.data.warnings, [])
    const cf = await api(PM.token).post(`${R}/${D.six.id}/functions/confirm`, { items: ex.data.items })
    assert.equal(cf.status, 200, cf.message)
    assert.equal(cf.data.created, 3)
    assert.equal(cf.data.interactionWaived, 0)
    const rows = await fns(D.six)
    assert.deepEqual(rows.map(t => t.interactionRequirement), ex.data.items.map(i => i.interaction))
    assert.ok(rows.every(t => t.interactionWaived === false))
    const t = await api(PM.token).get(`${T}/${rows[0].id}`)
    assert.equal(t.status, 200, t.message)
    assert.equal(t.data.interactionRequirement, ex.data.items[0].interaction, '功能详情带交互要求原文')
    const list = await api(PM.token).get(`${R}/${D.six.id}/functions`)
    assert.deepEqual(list.data.list.map(f => [f.itemNo, f.interactionPending, f.interactionWaived]), [['F-01', false, false], ['F-02', false, false], ['F-03', false, false]])
    assert.equal(list.data.list[2].interaction, ex.data.items[2].interaction)
    console.log(`ℹ ② 六列: ${rows.map(r => `${r.docItemNo}=${r.interactionRequirement.slice(0, 16)}…`).join(' | ')}`)
  })

  test('③ 五列(无交互)文档 → 上传提示 W_NO_INTERACTION; 生成时 422 INTERACTION_REQUIRED 指到第 1 条, 不落库', async () => {
    const pre = await postForm(PM.token, `${R}/validate`, { projectId: P.id }, md(MD_FIVE('B081 五列'), 'five.md'))
    assert.equal(pre.status, 200)
    assert.equal(pre.data.verdict, 'WARN')
    const w = pre.data.warnings.find(x => x.code === 'W_NO_INTERACTION')
    assert.ok(w, JSON.stringify(pre.data.warnings))
    assert.equal(w.level, 'WARN')
    assert.match(w.message, /3 个功能都没写交互要求/)
    assert.equal(w.data.noColumn, true)
    assert.equal(w.data.missing.length, 3)
    assert.equal(w.suggestions.length, 3)
    const c = await postForm(PM.token, R, { ...TIMELINE, projectId: P.id }, md(MD_FIVE('B081 五列'), 'five.md'))
    assert.equal(c.status, 200, '默认(非严格)只提示, 仍能建文档')
    D.five = c.data
    assert.ok(c.data.validation.warnings.some(x => x.code === 'W_NO_INTERACTION'))
    const ex = await api(PM.token).post(`${R}/${D.five.id}/extract`)
    assert.deepEqual(ex.data.warnings.map(x => x.code), ['NO_INTERACTION'])
    assert.ok(ex.data.validation.warnings.some(x => x.code === 'W_NO_INTERACTION'))

    const cf = await api(PM.token).post(`${R}/${D.five.id}/functions/confirm`, { items: ex.data.items })
    assert.equal(cf.status, 422)
    assert.equal(cf.raw.error, 'INTERACTION_REQUIRED')
    assert.equal(cf.code, 8326)
    assert.equal(cf.message, '本文档第 1 条功能「装箱日报汇总」缺少交互要求（共 3 条缺：第 1、2、3 条）；请补「谁点哪、出现什么、怎么校验、成功/失败提示」')
    assert.deepEqual(cf.raw.data.missing.map(m => [m.index, m.itemNo, m.name]), [[1, 'F-01', '装箱日报汇总'], [2, 'F-02', '箱号扫码录入'], [3, 'F-03', '异常上报']])
    assert.equal(cf.raw.data.canWaive, true)
    assert.equal((await fns(D.five)).length, 0, '422 不落库')
    console.log(`ℹ ③ 422 ${cf.raw.error}: ${cf.message}`)
  })

  test('③b 个别行没写 → 422 指到那一条(第 2 条); 小节里的「交互：」也算写了', async () => {
    const c = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P.id), title: uniqName('B081 缺一行'), contentMd: MD_GAP('B081 缺一行'), docType: 'MD' })
    assert.equal(c.status, 200, c.message)
    D.gap = c.data
    const v = await api(PM.token).post(`${R}/validate`, { contentMd: MD_GAP('B081 缺一行') })
    assert.match(v.data.warnings.find(x => x.code === 'W_NO_INTERACTION').message, /^缺交互要求：第 2 条「扫码录入」没写交互要求/)
    assert.deepEqual(v.data.warnings.find(x => x.code === 'W_NO_INTERACTION').data.missing, [{ index: 2, itemNo: 'F-02', name: '扫码录入' }])
    const ex = await api(PM.token).post(`${R}/${D.gap.id}/extract`)
    assert.deepEqual(ex.data.items.map(i => i.interaction), ['点「查询」刷新表格', null, '工人点「上报」弹窗拍照，提交成功提示「已上报」'])
    assert.equal(ex.data.items[2].description, '拍照\n\n现场发现破损时拍照。', '交互块不混进说明')
    const cf = await api(PM.token).post(`${R}/${D.gap.id}/functions/confirm`, { items: ex.data.items })
    assert.equal(cf.status, 422)
    assert.equal(cf.message, '本文档第 2 条功能「扫码录入」缺少交互要求；请补「谁点哪、出现什么、怎么校验、成功/失败提示」')
    assert.deepEqual(cf.raw.data.missing, [{ index: 2, itemNo: 'F-02', name: '扫码录入' }])
    // 补上那一条就过
    const fixed = ex.data.items.map((i, k) => (k === 1 ? { ...i, interaction: '工人扫码，成功提示「已入库」' } : i))
    const ok = await api(PM.token).post(`${R}/${D.gap.id}/functions/confirm`, { items: fixed })
    assert.equal(ok.status, 200, ok.message)
    assert.equal(ok.data.created, 3)
    // 同编号再确认、不带交互要求: 已有的不算缺, 也不被清空
    const again = await api(PM.token).post(`${R}/${D.gap.id}/functions/confirm`, { items: [{ itemNo: 'F-02', name: '扫码录入（改名）' }] })
    assert.equal(again.status, 200, again.message)
    assert.equal(again.data.updated, 1)
    const f2 = (await fns(D.gap)).find(t => t.docItemNo === 'F-02')
    assert.deepEqual([f2.title, f2.interactionRequirement], ['扫码录入（改名）', '工人扫码，成功提示「已入库」'])
  })

  test('④ waiveInteraction:true → 放行, 功能标「交互待补」, 审计 1 条; 补上后不再待补', async () => {
    const ex = await api(PM.token).post(`${R}/${D.five.id}/extract`)
    const items = ex.data.items.map((i, k) => (k === 0 ? { ...i, interaction: '主管点「查询」刷新' } : i))
    const ok = await api(PM.token).post(`${R}/${D.five.id}/functions/confirm`, { items, waiveInteraction: true })
    assert.equal(ok.status, 200, ok.message)
    assert.equal(ok.data.created, 3)
    assert.equal(ok.data.interactionWaived, 2)
    assert.deepEqual(ok.data.waivedItems.map(w => [w.index, w.itemNo]), [[2, 'F-02'], [3, 'F-03']])
    const rows = await fns(D.five)
    assert.deepEqual(rows.map(t => [t.docItemNo, t.interactionRequirement, t.interactionWaived]), [
      ['F-01', '主管点「查询」刷新', false], ['F-02', null, true], ['F-03', null, true]
    ])
    const audits = await prisma.auditLog.findMany({ where: { action: 'REQDOC_INTERACTION_WAIVE', resourceType: 'requirement_doc', resourceId: BigInt(D.five.id) } })
    assert.equal(audits.length, 1, '审计恰好 1 条')
    assert.equal(audits[0].details.count, 2)
    assert.deepEqual(audits[0].details.functions.map(f => [f.index, f.itemNo, f.name, !!f.taskId]), [[2, 'F-02', '箱号扫码录入', true], [3, 'F-03', '异常上报', true]])
    const list = await api(PM.token).get(`${R}/${D.five.id}/functions`)
    assert.deepEqual(list.data.list.map(f => [f.itemNo, f.interactionPending, f.interactionWaived]), [['F-01', false, false], ['F-02', true, true], ['F-03', true, true]])
    console.log(`ℹ ④ 豁免 ${ok.data.interactionWaived} 条, 审计 ${audits.length} 条 #${audits[0].id}: ${JSON.stringify(audits[0].details.functions)}`)

    // 功能详情里补交互要求 → 不再待补
    const put = await api(PM.token).put(`${T}/${rows[1].id}`, { interactionRequirement: '  工人扫码，成功震动提示  ' })
    assert.equal(put.status, 200, put.message)
    const t2 = await prisma.task.findUnique({ where: { id: rows[1].id } })
    assert.deepEqual([t2.interactionRequirement, t2.interactionWaived], ['工人扫码，成功震动提示', false])
    assert.equal((await api(PM.token).put(`${T}/${rows[1].id}`, { interactionRequirement: 'x'.repeat(20001) })).status, 400)
  })

  test('⑤ 老数据(无交互、未豁免) → 功能清单 / 详情 / 导出都不报错, 显示待补', async () => {
    const c = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P.id), title: uniqName('B081 老文档'), contentMd: MD_FIVE('B081 老文档'), docType: 'MD' })
    D.old = c.data
    // 模拟 0.8.0 之前入库的功能: 直接写库, 没有交互要求、也没豁免标记
    for (const [k, name] of ['装箱日报汇总', '箱号扫码录入'].entries()) {
      await prisma.task.create({ data: { projectId: P.id, requirementDocId: BigInt(D.old.id), title: name, docItemNo: `F-0${k + 1}`, status: 'TODO', createdBy: BigInt(PM.id), sortOrder: k } })
    }
    const list = await api(PM.token).get(`${R}/${D.old.id}/functions`)
    assert.equal(list.status, 200, list.message)
    assert.deepEqual(list.data.list.map(f => [f.interaction, f.interactionWaived, f.interactionPending]), [[null, false, true], [null, false, true]])
    const detail = await api(PM.token).get(`${R}/${D.old.id}`)
    assert.equal(detail.status, 200, detail.message)
    const t = await api(PM.token).get(`${T}/${list.data.list[0].id}`)
    assert.equal(t.status, 200)
    assert.equal(t.data.interactionRequirement, null)
    const exp = await fetch(`${BASE}${R}/${D.old.id}/export`, { headers: { Authorization: `Bearer ${PM.token}` } })
    assert.equal(exp.status, 200)
    assert.ok((await exp.text()).includes('| 编号 | 功能名称 | 说明 | 交互要求 | 验收标准 | 优先级 | 状态 |'))
    // 功能列表接口照常
    const tl = await api(PM.token).get(`${T}?projectId=${P.id}&page_size=50`)
    assert.equal(tl.status, 200, tl.message)
  })

  test('⑥ 回填: 交互要求只填空, 补上后清掉「交互待补」; 手工写过的不覆盖', async () => {
    // D.five 的 F-02 / F-03 是豁免的(F-02 已在 ④ 手工补过); 把正文换成六列后回填
    await prisma.requirementDoc.update({ where: { id: BigInt(D.five.id) }, data: { contentMd: MD_SIX('B081 五列') } })
    const r = await api(BOSS.token).post(`${R}/${D.five.id}/backfill-functions`)
    assert.equal(r.status, 200, r.message)
    const rows = await fns(D.five)
    assert.deepEqual(rows.map(t => [t.docItemNo, t.interactionWaived]), [['F-01', false], ['F-02', false], ['F-03', false]])
    assert.equal(rows[0].interactionRequirement, '主管点「查询」刷新', '有值的不覆盖')
    assert.equal(rows[1].interactionRequirement, '工人扫码，成功震动提示', '手工补过的不覆盖')
    assert.match(rows[2].interactionRequirement, /^点「异常上报」/)
    assert.deepEqual(r.data.changes.find(x => x.itemNo === 'F-03').fields, ['interactionRequirement'])
    assert.ok(!r.data.changes.some(x => x.itemNo === 'F-02' && x.fields.includes('interactionRequirement')))
  })
})
