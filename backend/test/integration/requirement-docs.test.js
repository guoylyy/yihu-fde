// 0.7.0 P1-a 需求文档接口 /api/fde/requirement-docs
// 规则: ① docNo 项目内递增, LEGACY 每项目一份 ② 只有五条迁移, 其余 400 STATE_INVALID ③ 提交人≠批准人(403; 0.7.3 起 ADMIN / 项目负责人可自批, 见 requirement-docs-self-approve.test.js)、驳回必须带意见(422)
//       ④ 只有 DRAFT/REJECTED 能改, APPROVED 改 → 409 ⑤ extract 数 = 表格数据行数, 没章节 → 422 NO_FUNCTION_TABLE
//       ⑥ 评论无删除, resolved 只能置真/假 ⑦ 状态变化写 audit_log
// 自建两个项目 + 四个账号(PM=项目经理, PM2=另一个项目经理(成员), BOSS=ADMIN, ENG=不在项目里的工程师), after 里全删
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import prisma from '../../src/lib/prisma.js'
import { UPLOAD_DIR } from '../../src/lib/storage.js'
import { createDoc, DocError } from '../../src/services/requirementDocs.js'
import { api, createTestUser, uniqName, BASE, TIMELINE } from './helpers.js'
import { makeDocx, makePdf } from '../helpers/reqdoc-fixtures.js'

const R = '/api/fde/requirement-docs'

const MD = `# 装箱系统 需求文档 v1

## 一、背景
现场装箱靠手抄。

## 四、功能清单

| 优先级 | 编号 | 功能名称 | 验收标准 | 说明 | 交互说明 |
|---|---|---|---|---|---|
| P0 | F-01 | 装箱日报汇总 | 选区间后合计正确 | 按日期区间汇总各工段完成箱数 | 主管点「汇总」选区间，表格刷新 |
|  |  |  |  |  |  |
| P1 | F-02 | 试搭通知单 PDF | 下载可打开 | 按现场模板生成 | 点「生成」下载 PDF |
|---|---|---|---|---|---|
| 低 | F-03 | 箱号扫码录入 | 扫码即入库 | 手持终端 | 扫码后列表顶部出现新行 |

## 五、数据与接口影响
无
`

async function postForm(token, url, fields, file) {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v))
  if (file) fd.append('file', new Blob([file.buffer]), file.name)
  const r = await fetch(`${BASE}${url}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd })
  const d = await r.json()
  return { status: r.status, code: d.code, error: d.error, message: d.message, data: d.data }
}

describe('需求文档 P1-a', () => {
  let PM, PM2, BOSS, ENG, P, P2
  const docIds = []
  const uploadedKeys = []

  before(async () => {
    ;[PM, PM2, BOSS, ENG] = await Promise.all([
      createTestUser('MANAGER', { name: uniqName('RD经理') }),
      createTestUser('MANAGER', { name: uniqName('RD经理2') }),
      createTestUser('ADMIN', { name: uniqName('RD老板') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('RD工程师') })
    ])
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(customer, '库里至少要有一个客户')
    const mk = tag => prisma.project.create({
      data: { code: `UT-RD${tag}-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName(`RD项目${tag}`), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
    P = await mk('A')
    P2 = await mk('B')
    await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(PM2.id), roleInProject: 'PM' } })
  })

  after(async () => {
    const ids = (await prisma.requirementDoc.findMany({ where: { projectId: { in: [P?.id, P2?.id].filter(Boolean) } }, select: { id: true, originalFile: true } }))
    const all = ids.map(d => d.id)
    for (const d of ids) if (d.originalFile) uploadedKeys.push(d.originalFile)
    const comments = await prisma.docComment.findMany({ where: { docId: { in: all } }, select: { id: true } })
    await prisma.auditLog.deleteMany({ where: { OR: [
      { resourceType: 'requirement_doc', resourceId: { in: all } },
      { resourceType: 'doc_comment', resourceId: { in: comments.map(c => c.id) } }
    ] } })
    await prisma.task.deleteMany({ where: { projectId: { in: [P?.id, P2?.id].filter(Boolean) } } })
    await prisma.docComment.deleteMany({ where: { docId: { in: all } } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: all } } })
    await prisma.requirementDoc.deleteMany({ where: { id: { in: all } } })
    for (const p of [P, P2].filter(Boolean)) {
      await prisma.projectMember.deleteMany({ where: { projectId: p.id } })
      await prisma.project.delete({ where: { id: p.id } }).catch(() => {})
    }
    for (const k of uploadedKeys) fs.rmSync(path.resolve(UPLOAD_DIR, k), { force: true })
    for (const u of [PM, PM2, BOSS, ENG].filter(Boolean)) await u.cleanup()
  })

  const mkMd = async (who = PM, extra = {}) => {
    const r = await api(who.token).post(R, { ...TIMELINE, projectId: String(P.id), title: uniqName('RD'), contentMd: MD, docType: 'MD', ...extra })
    assert.equal(r.status, 200, r.message)
    docIds.push(r.data.id)
    return r.data
  }
  const auditsOf = async (docId, action) => prisma.auditLog.findMany({ where: { resourceType: 'requirement_doc', resourceId: BigInt(docId), ...(action ? { action } : {}) }, orderBy: { id: 'asc' } })

  test('① 在线新建 MD: docNo 项目内递增、另一项目从 RD-0001 起, 初始 DRAFT v1, 写 audit', async () => {
    const a = await mkMd()
    const b = await mkMd()
    assert.match(a.docNo, /^RD-\d{4}$/)
    assert.equal(Number(b.docNo.slice(3)), Number(a.docNo.slice(3)) + 1)
    assert.equal(a.status, 'DRAFT')
    assert.equal(a.version, 1)
    const c = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P2.id), title: 'P2 第一份', contentMd: '# x' })
    assert.equal(c.data.docNo, 'RD-0001')
    assert.equal((await auditsOf(a.id, 'REQDOC_CREATE')).length, 1)

    const noProject = await api(PM.token).post(R, { title: 'x', contentMd: '# x' })
    assert.equal(noProject.status, 400)
    assert.equal(noProject.raw.error, 'VALIDATION')
    const badType = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P.id), title: 'x', docType: 'PDF' })
    assert.equal(badType.status, 400)
  })

  test('① LEGACY 每项目只能一份(唯一约束), 普通文档不受限', async () => {
    const first = await createDoc(prisma, { projectId: P2.id, status: 'LEGACY', title: 'P2 历史需求文档', docType: 'MD', contentMd: '# 历史', createdBy: BigInt(PM.id) })
    assert.equal(first.legacySlot, 'LEGACY')
    await assert.rejects(
      createDoc(prisma, { projectId: P2.id, status: 'LEGACY', title: '第二份', docType: 'MD', createdBy: BigInt(PM.id) }),
      e => e instanceof DocError && e.kind === 'LEGACY_EXISTS'
    )
    // 绕过 service 直接写库也被唯一约束挡住
    await assert.rejects(
      prisma.requirementDoc.create({ data: { projectId: P2.id, docNo: 'RD-9999', status: 'LEGACY', legacySlot: 'LEGACY', title: 'x', docType: 'MD', createdBy: BigInt(PM.id) } }),
      e => e.code === 'P2002'
    )
    // 另一个项目可以有自己的 LEGACY
    const other = await createDoc(prisma, { projectId: P.id, status: 'LEGACY', title: 'P 历史', docType: 'MD', createdBy: BigInt(PM.id) })
    assert.equal(other.status, 'LEGACY')
    // LEGACY 不能提交
    const s = await api(PM.token).post(`${R}/${other.id}/submit`)
    assert.equal(s.status, 400)
    assert.equal(s.raw.error, 'STATE_INVALID')
  })

  test('上传 .md / .docx / .pdf: 原件都留存可下载; md 原文入库, docx 转 Markdown(表格保留), pdf 抽文本预览', async () => {
    const md = await postForm(PM.token, R, { ...TIMELINE, projectId: P.id }, { buffer: Buffer.from(MD), name: '装箱需求.md' })
    assert.equal(md.status, 200, md.message)
    docIds.push(md.data.id)
    assert.equal(md.data.docType, 'MD')
    assert.equal(md.data.title, '装箱系统 需求文档 v1', '没给 title 取一级标题')
    const mdDetail = await api(PM.token).get(`${R}/${md.data.id}`)
    assert.equal(mdDetail.data.contentMd, MD)
    assert.equal(mdDetail.data.originalName, '装箱需求.md')
    const dl = await fetch(`${BASE}${mdDetail.data.originalUrl}`)
    assert.equal(dl.status, 200)
    assert.equal(await dl.text(), MD)

    const docxBuf = await makeDocx([
      { h1: 'Word 需求文档' }, { h2: '一、背景' }, { p: '背景说明' }, { h2: '四、功能清单' },
      { table: [['编号', '功能名称', '说明', '验收标准', '优先级'], ['W-1', '工段看板', '按工段展示', '数字与日报一致', 'P1'], ['W-2', '异常上报', '扫码上报', '主管收到', 'P2']] },
      { h2: '五、数据与接口影响' }, { p: '无' }
    ])
    const dx = await postForm(PM.token, R, { ...TIMELINE, projectId: P.id, title: 'Word 版' }, { buffer: docxBuf, name: 'word需求.docx' })
    assert.equal(dx.status, 200, dx.message)
    docIds.push(dx.data.id)
    assert.equal(dx.data.docType, 'DOCX')
    assert.equal(dx.data.title, 'Word 版')
    const dxDetail = await api(PM.token).get(`${R}/${dx.data.id}`)
    assert.ok(dxDetail.data.contentMd.includes('| W-1 | 工段看板 | 按工段展示 | 数字与日报一致 | P1 |'), dxDetail.data.contentMd)
    const dxRaw = await fetch(`${BASE}${dxDetail.data.originalUrl}`)
    assert.equal(Buffer.from(await dxRaw.arrayBuffer()).length, docxBuf.length, '原件字节数一致')
    const dxExtract = await api(PM.token).post(`${R}/${dx.data.id}/extract`)
    assert.equal(dxExtract.data.total, 2)

    const pdf = await postForm(PM.token, R, { ...TIMELINE, projectId: P.id }, { buffer: makePdf(['Packing requirement PDF', 'F-01 Daily report P0', 'F-02 Scan box P1', 'F-03 Export P2']), name: 'scan.pdf' })
    assert.equal(pdf.status, 200, pdf.message)
    docIds.push(pdf.data.id)
    assert.equal(pdf.data.docType, 'PDF')
    assert.equal(pdf.data.title, 'scan')
    const pdfDetail = await api(PM.token).get(`${R}/${pdf.data.id}`)
    assert.ok(pdfDetail.data.contentMd.includes('Packing requirement PDF'))
    assert.ok(pdfDetail.data.originalUrl)
    assert.equal((await fetch(`${BASE}${pdfDetail.data.originalUrl}`)).status, 200)

    // 0.8.0 类型不对 → 422 REQDOC_FILE_TYPE(需求文档校验规则, 不再是 400 VALIDATION)
    const bad = await postForm(PM.token, R, { ...TIMELINE, projectId: P.id }, { buffer: Buffer.from('x'), name: 'a.txt' })
    assert.equal(bad.status, 422)
    assert.equal(bad.error, 'REQDOC_FILE_TYPE')
  })

  test('⑤ extract: 草稿数 = 数据行数(空行/分隔行不算), 按表头映射; 不落库; 没章节 → 422 NO_FUNCTION_TABLE', async () => {
    const d = await mkMd()
    const before = await prisma.task.count({ where: { requirementDocId: BigInt(d.id) } })
    const r = await api(PM.token).post(`${R}/${d.id}/extract`)
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.total, 3)
    assert.equal(r.data.items.length, 3)
    assert.deepEqual(r.data.items[0], { itemNo: 'F-01', name: '装箱日报汇总', description: '按日期区间汇总各工段完成箱数', interaction: '主管点「汇总」选区间，表格刷新', acceptanceCriteria: '选区间后合计正确', priority: 'URGENT', priorityRaw: 'P0', line: 10 })
    assert.equal(r.data.items[2].priority, 'LOW')
    assert.equal(await prisma.task.count({ where: { requirementDocId: BigInt(d.id) } }), before, 'extract 不落库')

    // 0.7.2 响应带来源: 用的哪条策略、哪个章节、表头、跳过的章节
    assert.equal(r.data.strategy, 'S1')
    assert.equal(r.data.sectionTitle, '## 四、功能清单')
    assert.deepEqual(r.data.tableHeader, ['优先级', '编号', '功能名称', '验收标准', '说明', '交互说明'])
    assert.deepEqual(r.data.skippedHeadings, [{ title: '## 一、背景', line: 3, reason: 'EXCLUDED' }])

    const none = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P.id), title: '没有功能清单', contentMd: '# x\n\n## 一、背景\n\n随便写写\n' })
    docIds.push(none.data.id)
    const e = await api(PM.token).post(`${R}/${none.data.id}/extract`)
    assert.equal(e.status, 422)
    assert.equal(e.raw.error, 'NO_FUNCTION_TABLE')
    assert.equal(e.code, 8305)
    // 0.7.2 ⑦ 错误里带全部标题(含跳过原因) + 建议文案
    assert.deepEqual(e.raw.details.headings, ['# x', '## 一、背景'])
    assert.deepEqual(e.raw.details.skippedHeadings.map(h => h.reason), ['DOC_TITLE', 'EXCLUDED'])
    assert.equal(e.raw.details.suggestion, '把功能写成一个表格（列：编号/名称/说明/交互要求/验收标准/优先级），或把标题改成含「功能」二字')
    assert.ok(e.message.includes('把标题改成含「功能」二字'))
  })

  test('0.7.2 「## 三、功能需求」写法: extract → S2 + 来源章节 → confirm 入库条数一致; LEGACY 仍不能解析', async () => {
    const md = '# 仓储升级需求说明书\n\n## 一、项目背景\n人工记账。\n\n## 三、功能需求\n\n| 序号 | 功能名称 | 描述 | 交互 |\n|---|---|---|---|\n| 1 | 入库扫码 | PDA 扫码 | 扫码后提示入库成功 |\n| 2 | 库位推荐 | 按品类 | 入库页带出推荐 |\n| 3 | 出库复核 | 二次扫码 | 扫错红字提示 |\n\n## 四、非功能需求\n\n| 编号 | 需求 |\n|---|---|\n| N1 | 性能 |\n'
    const d = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P.id), title: '功能需求写法', contentMd: md })
    assert.equal(d.status, 200, d.message)
    docIds.push(d.data.id)
    const r = await api(PM.token).post(`${R}/${d.data.id}/extract`)
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.strategy, 'S2')
    assert.equal(r.data.sectionTitle, '## 三、功能需求')
    assert.equal(r.data.total, 3)
    assert.deepEqual(r.data.items.map(i => i.name), ['入库扫码', '库位推荐', '出库复核'])
    assert.ok(r.data.skippedHeadings.some(h => h.title === '## 四、非功能需求' && h.reason === 'EXCLUDED'))
    const c = await api(PM.token).post(`${R}/${d.data.id}/functions/confirm`, { items: r.data.items })
    assert.equal(c.status, 200, c.message)
    assert.equal(c.data.created, 3)
    assert.equal(await prisma.task.count({ where: { requirementDocId: BigInt(d.data.id), deletedAt: null } }), 3)

    const legacy = await createDoc(prisma, { projectId: P.id, status: 'LEGACY', title: 'P 历史(功能需求写法)', docType: 'MD', contentMd: md, createdBy: BigInt(PM.id) })
      .catch(async e => {
        if (e.kind !== 'LEGACY_EXISTS') throw e
        return prisma.requirementDoc.findFirst({ where: { projectId: P.id, status: 'LEGACY' } })
      })
    const lx = await api(PM.token).post(`${R}/${legacy.id}/extract`)
    assert.equal(lx.status, 400)
    assert.equal(lx.raw.error, 'STATE_INVALID')
  })

  test('confirm: 改过 / 删过的草稿落 tasks(requirementDocId 指向本文档); 同编号再确认是更新不重复建; functions 含状态与完成率', async () => {
    const d = await mkMd()
    const { data: { items } } = await api(PM.token).post(`${R}/${d.id}/extract`)
    const picked = [{ ...items[0], name: '装箱日报汇总(按工段)', planBucket: 'THIS_WEEK' }, items[2]] // 删掉 F-02, 改 F-01
    const r = await api(PM.token).post(`${R}/${d.id}/functions/confirm`, { items: picked })
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.created, 2)
    const rows = await prisma.task.findMany({ where: { requirementDocId: BigInt(d.id) }, orderBy: { id: 'asc' } })
    assert.equal(rows.length, 2)
    assert.equal(rows[0].projectId, P.id)
    assert.equal(rows[0].title, '装箱日报汇总(按工段)')
    assert.equal(rows[0].docItemNo, 'F-01')
    assert.equal(rows[0].priority, 'URGENT')
    assert.equal(rows[0].planBucket, 'THIS_WEEK')
    assert.equal(rows[0].status, 'TODO')
    assert.deepEqual(rows[0].acceptanceCriteria, [{ acNo: 'AC-1', text: '选区间后合计正确' }])
    assert.equal(String(rows[0].createdBy), PM.id)

    // 同编号再确认: 更新, 不重复建; 新编号新建
    const again = await api(PM.token).post(`${R}/${d.id}/functions/confirm`, { items: [{ ...items[0], description: '改了说明' }, items[1]] })
    assert.equal(again.data.created, 1)
    assert.equal(again.data.updated, 1)
    assert.equal(await prisma.task.count({ where: { requirementDocId: BigInt(d.id) } }), 3)
    assert.equal((await prisma.task.findUnique({ where: { id: rows[0].id } })).description, '改了说明')

    await prisma.task.update({ where: { id: rows[0].id }, data: { status: 'DONE' } })
    const f = await api(PM.token).get(`${R}/${d.id}/functions`)
    assert.equal(f.data.total, 3)
    assert.equal(f.data.doneCount, 1)
    assert.equal(f.data.completionRate, 33)
    assert.equal(f.data.list[0].acceptanceCriteria, '选区间后合计正确')

    const bad = await api(PM.token).post(`${R}/${d.id}/functions/confirm`, { items: [{ itemNo: 'X' }] })
    assert.equal(bad.status, 400)
    const dup = await api(PM.token).post(`${R}/${d.id}/functions/confirm`, { items: [{ itemNo: 'A', name: 'a' }, { itemNo: 'A', name: 'b' }] })
    assert.equal(dup.status, 400)
    const empty = await api(PM.token).post(`${R}/${d.id}/functions/confirm`, { items: [] })
    assert.equal(empty.status, 400)
    assert.equal((await auditsOf(d.id, 'REQDOC_FUNCTIONS_CONFIRM')).length, 2)
  })

  test('② 五条合法迁移走通, 每步写 doc_approval + audit; 其余迁移 400 STATE_INVALID', async () => {
    const d = await mkMd()
    const bad = async (who, action, body) => {
      const r = await api(who.token).post(`${R}/${d.id}/${action}`, body)
      assert.equal(r.status, 400, `${action} 应 400, 实为 ${r.status} ${r.message}`)
      assert.equal(r.raw.error, 'STATE_INVALID')
      assert.equal(r.code, 8301)
    }
    // DRAFT: 只能 submit
    await bad(BOSS, 'approve')
    await bad(BOSS, 'reject', { comment: 'x' })
    await bad(PM, 'revoke')
    // DRAFT → PENDING_REVIEW
    let r = await api(PM.token).post(`${R}/${d.id}/submit`)
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.status, 'PENDING_REVIEW')
    await bad(PM, 'submit')
    // PENDING_REVIEW → DRAFT(撤回)
    r = await api(PM.token).post(`${R}/${d.id}/revoke`)
    assert.equal(r.data.status, 'DRAFT')
    const afterRevoke = await prisma.requirementDoc.findUnique({ where: { id: BigInt(d.id) } })
    assert.equal(afterRevoke.submittedBy, null)
    // → PENDING_REVIEW → REJECTED
    await api(PM.token).post(`${R}/${d.id}/submit`)
    r = await api(BOSS.token).post(`${R}/${d.id}/reject`, { comment: '验收标准太虚' })
    assert.equal(r.data.status, 'REJECTED')
    await bad(BOSS, 'approve')
    await bad(BOSS, 'reject', { comment: 'x' })
    await bad(PM, 'revoke')
    // REJECTED → PENDING_REVIEW → APPROVED
    r = await api(PM.token).post(`${R}/${d.id}/submit`)
    assert.equal(r.data.status, 'PENDING_REVIEW')
    r = await api(BOSS.token).post(`${R}/${d.id}/approve`, { comment: '同意' })
    assert.equal(r.data.status, 'APPROVED')
    // APPROVED: 什么都不能走
    await bad(PM, 'submit')
    await bad(BOSS, 'approve')
    await bad(BOSS, 'reject', { comment: 'x' })
    await bad(PM, 'revoke')

    const approvals = await prisma.docApproval.findMany({ where: { docId: BigInt(d.id) }, orderBy: { id: 'asc' } })
    assert.deepEqual(approvals.map(a => a.action), ['SUBMIT', 'REVOKE', 'SUBMIT', 'REJECT', 'SUBMIT', 'APPROVE'])
    assert.ok(approvals.every(a => a.docVersion === 1 && a.operatorName))
    assert.equal(approvals[3].comment, '验收标准太虚')
    assert.equal(String(approvals[5].operatorId), BOSS.id)
    // ⑦ 每次状态变化一条 audit
    const audits = await auditsOf(d.id)
    const statusAudits = audits.filter(a => /^REQDOC_(SUBMIT|APPROVE|REJECT|REVOKE)$/.test(a.action))
    assert.deepEqual(statusAudits.map(a => a.action), ['REQDOC_SUBMIT', 'REQDOC_REVOKE', 'REQDOC_SUBMIT', 'REQDOC_REJECT', 'REQDOC_SUBMIT', 'REQDOC_APPROVE'])
    assert.deepEqual(statusAudits.map(a => `${a.details.from}>${a.details.to}`), [
      'DRAFT>PENDING_REVIEW', 'PENDING_REVIEW>DRAFT', 'DRAFT>PENDING_REVIEW', 'PENDING_REVIEW>REJECTED', 'REJECTED>PENDING_REVIEW', 'PENDING_REVIEW>APPROVED'
    ])
    assert.equal(String(statusAudits[5].userId), BOSS.id)
  })

  test('③ 非 ADMIN / 非项目负责人的提交人不能自己批(403 SELF_APPROVAL_FORBIDDEN), 换人 200; 驳回不带意见 422', async () => {
    // PM2 是 MANAGER 角色、项目成员, 但不是 P 的 managerId → 不能自批
    const d = await mkMd(PM2)
    await api(PM2.token).post(`${R}/${d.id}/submit`)
    const self = await api(PM2.token).post(`${R}/${d.id}/approve`)
    assert.equal(self.status, 403)
    assert.equal(self.raw.error, 'SELF_APPROVAL_FORBIDDEN')
    assert.equal(self.code, 8302)
    const noComment = await api(BOSS.token).post(`${R}/${d.id}/reject`)
    assert.equal(noComment.status, 422)
    assert.equal(noComment.raw.error, 'COMMENT_REQUIRED')
    const blank = await api(BOSS.token).post(`${R}/${d.id}/reject`, { comment: '   ' })
    assert.equal(blank.status, 422)
    assert.equal((await prisma.requirementDoc.findUnique({ where: { id: BigInt(d.id) } })).status, 'PENDING_REVIEW', '失败的操作不改状态')
    const ok = await api(PM.token).post(`${R}/${d.id}/approve`)
    assert.equal(ok.status, 200, ok.message)
    assert.equal(ok.data.status, 'APPROVED')
    assert.equal(ok.data.approval.selfApproved, false)

    // 0.7.3 起 ADMIN 自己提交可以自己批(自批矩阵见 requirement-docs-self-approve.test.js); 这里只留撤回 / 无权限点两条
    const d2 = await mkMd(BOSS)
    await api(BOSS.token).post(`${R}/${d2.id}/submit`)
    // 只有提交人能撤回
    const notSubmitter = await api(PM.token).post(`${R}/${d2.id}/revoke`)
    assert.equal(notSubmitter.status, 403)
    // 工程师没有审批权限点
    const eng = await api(ENG.token).post(`${R}/${d2.id}/approve`)
    assert.equal(eng.status, 403)
    assert.equal(eng.code, 1003)
  })

  test('④ 只有 DRAFT / REJECTED 能改内容(创建人或 ADMIN); PENDING / APPROVED → 409; 改内容版本不变、写 audit 不写 doc_approval', async () => {
    const d = await mkMd()
    let r = await api(PM.token).put(`${R}/${d.id}`, { title: '改过的标题', contentMd: '# 改过\n' })
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.title, '改过的标题')
    assert.equal(r.data.contentMd, '# 改过\n')
    assert.equal(r.data.version, 1)
    const other = await api(PM2.token).put(`${R}/${d.id}`, { title: 'x' })
    assert.equal(other.status, 403)
    assert.equal(other.raw.error, 'FORBIDDEN')
    r = await api(BOSS.token).put(`${R}/${d.id}`, { contentMd: MD })
    assert.equal(r.status, 200, 'ADMIN 可改别人的草稿')
    const empty = await api(PM.token).put(`${R}/${d.id}`, { title: '  ' })
    assert.equal(empty.status, 400)

    await api(PM.token).post(`${R}/${d.id}/submit`)
    const pending = await api(PM.token).put(`${R}/${d.id}`, { title: 'x' })
    assert.equal(pending.status, 409)
    assert.equal(pending.raw.error, 'DOC_NOT_EDITABLE')

    await api(BOSS.token).post(`${R}/${d.id}/reject`, { comment: '再改改' })
    r = await api(PM.token).put(`${R}/${d.id}`, { contentMd: MD + '\n补一句\n' })
    assert.equal(r.status, 200, '驳回后可改')

    await api(PM.token).post(`${R}/${d.id}/submit`)
    await api(BOSS.token).post(`${R}/${d.id}/approve`)
    const approved = await api(BOSS.token).put(`${R}/${d.id}`, { title: 'x' })
    assert.equal(approved.status, 409)
    assert.equal(approved.raw.error, 'DOC_NOT_EDITABLE')
    assert.match(approved.message, /新版本/)

    const doc = await prisma.requirementDoc.findUnique({ where: { id: BigInt(d.id) } })
    assert.equal(doc.version, 1)
    assert.equal(doc.title, '改过的标题')
    assert.equal((await auditsOf(d.id, 'REQDOC_UPDATE')).length, 3)
    assert.deepEqual((await prisma.docApproval.findMany({ where: { docId: BigInt(d.id) } })).map(a => a.action).sort(), ['APPROVE', 'REJECT', 'SUBMIT', 'SUBMIT'])
  })

  test('⑥ 评论: 文档级 / 行级 / 回复; 正序含作者; resolved 只能置真假且留 audit; 没有删除接口', async () => {
    const d = await mkMd()
    const c1 = await api(PM2.token).post(`${R}/${d.id}/comments`, { body: '背景再写清楚点' })
    assert.equal(c1.status, 200, c1.message)
    assert.equal(c1.data.anchorType, 'DOC')
    assert.equal(c1.data.docVersion, 1)
    assert.equal(c1.data.authorName, PM2.name)
    const c2 = await api(BOSS.token).post(`${R}/${d.id}/comments`, { body: 'F-02 模板谁给?', anchorType: 'LINE', anchorRef: '13' })
    const c3 = await api(PM.token).post(`${R}/${d.id}/comments`, { body: '客户周三给', parentId: c2.data.id, anchorType: 'LINE', anchorRef: '13' })
    assert.equal(c3.data.parentId, c2.data.id)

    assert.equal((await api(PM.token).post(`${R}/${d.id}/comments`, { body: '' })).status, 400)
    assert.equal((await api(PM.token).post(`${R}/${d.id}/comments`, { body: 'x', anchorType: 'PIXEL' })).status, 400)
    const other = await mkMd()
    const foreign = await api(PM.token).post(`${R}/${other.id}/comments`, { body: 'x', parentId: c1.data.id })
    assert.equal(foreign.status, 400, '回复只能挂本文档的评论')

    let list = await api(PM.token).get(`${R}/${d.id}/comments`)
    assert.deepEqual(list.data.list.map(c => c.id), [c1.data.id, c2.data.id, c3.data.id])
    assert.equal(list.data.list[1].authorName, BOSS.name)
    assert.ok(list.data.list.every(c => c.resolved === false))

    let r = await api(PM.token).post(`${R}/comments/${c2.data.id}/resolve`, { resolved: true })
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.resolved, true)
    assert.equal(r.data.resolvedByName, PM.name)
    r = await api(PM.token).post(`${R}/comments/${c2.data.id}/resolve`, { resolved: false })
    assert.equal(r.data.resolved, false)
    assert.equal(r.data.resolvedAt, null)
    await api(BOSS.token).post(`${R}/comments/${c2.data.id}/resolve`, { resolved: true })
    assert.equal((await api(PM.token).post(`${R}/comments/${c2.data.id}/resolve`, { resolved: 'yes' })).status, 400)
    assert.equal((await api(PM.token).post(`${R}/comments/${c2.data.id}/resolve`, {})).status, 400)

    const trail = await prisma.auditLog.findMany({ where: { resourceType: 'doc_comment', resourceId: BigInt(c2.data.id) }, orderBy: { id: 'asc' } })
    assert.deepEqual(trail.map(a => a.action), ['REQDOC_COMMENT_CREATE', 'REQDOC_COMMENT_RESOLVE', 'REQDOC_COMMENT_REOPEN', 'REQDOC_COMMENT_RESOLVE'])

    // 没有删除接口; 评论还在
    const del = await api(PM.token).del(`${R}/comments/${c1.data.id}`, { allowMissingRoute: true })
    assert.equal(del.status, 404)
    const del2 = await api(BOSS.token).del(`${R}/${d.id}/comments/${c1.data.id}`, { allowMissingRoute: true })
    assert.equal(del2.status, 404)
    assert.ok(await prisma.docComment.findUnique({ where: { id: BigInt(c1.data.id) } }))

    list = await api(PM.token).get(`${R}/${d.id}/comments`)
    assert.equal(list.data.total, 3)
    assert.equal(list.data.openCount, 2)
    const detail = await api(PM.token).get(`${R}/${d.id}`)
    assert.equal(detail.data.commentCount, 3)
    assert.equal(detail.data.openCommentCount, 2)
  })

  test('列表 / 详情: 功能数、最近审批结论、审批轨迹', async () => {
    const d = await mkMd()
    const { data: { items } } = await api(PM.token).post(`${R}/${d.id}/extract`)
    await api(PM.token).post(`${R}/${d.id}/functions/confirm`, { items })
    await api(PM.token).post(`${R}/${d.id}/submit`)
    await api(BOSS.token).post(`${R}/${d.id}/reject`, { comment: '先补验收标准' })

    const list = await api(PM.token).get(`${R}?projectId=${P.id}`)
    assert.equal(list.status, 200, list.message)
    const row = list.data.list.find(x => x.id === d.id)
    assert.equal(row.functionCount, 3)
    assert.equal(row.doneCount, 0, '刚入库的功能都是 TODO')
    assert.equal(row.status, 'REJECTED')
    assert.equal(row.lastDecision.action, 'REJECT')
    assert.equal(row.lastDecision.comment, '先补验收标准')
    assert.equal(row.createdByName, PM.name)
    assert.ok(row.updatedAt)
    assert.equal(list.data.list.some(x => x.projectId !== String(P.id)), false, '只回本项目的')

    const detail = await api(PM.token).get(`${R}/${d.id}`)
    assert.equal(detail.data.contentMd, MD)
    assert.equal(detail.data.functions.length, 3)
    assert.equal(detail.data.functionCount, 3)
    assert.equal(detail.data.originalUrl, null, '在线新建没有原件')
    assert.deepEqual(detail.data.approvals.map(a => a.action), ['SUBMIT', 'REJECT'])

    assert.equal((await api(PM.token).get(R)).status, 400, 'projectId 必填')
  })

  test('数据范围: 不在项目里的工程师看不到(404), 不存在的 id 404', async () => {
    const d = await mkMd()
    const e = api(ENG.token)
    assert.equal((await e.get(`${R}/${d.id}`)).status, 404)
    assert.equal((await e.get(`${R}?projectId=${P.id}`)).status, 404)
    assert.equal((await e.post(`${R}/${d.id}/comments`, { body: 'x' })).status, 404)
    assert.equal((await e.post(R, { ...TIMELINE, projectId: String(P.id), title: 'x', contentMd: '# x' })).status, 404)
    assert.equal((await api(PM.token).get(`${R}/999999999999`)).status, 404)
    assert.equal((await api(PM.token).get(`${R}/abc`)).status, 404)
    // 进了项目就能看、能评论
    await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(ENG.id), roleInProject: 'MEMBER' } })
    assert.equal((await e.get(`${R}/${d.id}`)).status, 200)
    assert.equal((await e.post(`${R}/${d.id}/comments`, { body: '工程师看过了' })).status, 200)
  })

  test('P1-b2 标题: 不带 title 时取正文第一个「# 标题」(跳过代码块、去收尾 #), 没有一级标题才用文件名', async () => {
    const TABLE = '\n\n## 功能清单\n\n| 编号 | 功能名称 | 验收标准 |\n|---|---|---|\n| F-1 | 甲 | a |\n| F-2 | 乙 | b |\n| F-3 | 丙 | c |\n'
    const fenced = '```\n# 代码里的井号不算\n```\n\n# 真正的标题 ##\n\n正文' + TABLE
    const a = await postForm(PM.token, R, { ...TIMELINE, projectId: P.id }, { buffer: Buffer.from(fenced), name: 'rd.md' })
    assert.equal(a.status, 200, a.message)
    assert.equal(a.data.title, '真正的标题')
    const b = await postForm(PM.token, R, { ...TIMELINE, projectId: P.id }, { buffer: Buffer.from('## 只有二级标题\n正文' + TABLE), name: 'rd.md' })
    assert.equal(b.data.title, 'rd', '没有一级标题 → 文件名')
    const c = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P.id), title: '  ', contentMd: '# 在线写的标题\n\n正文' })
    assert.equal(c.status, 200, c.message)
    assert.equal(c.data.title, '在线写的标题')
  })

  test('P1-b2 批准后只读: 重新解析 / 确认入库只在 DRAFT / REJECTED; 评审中、已批准 → 409 DOC_NOT_EDITABLE, 功能不变', async () => {
    const d = await mkMd()
    const { data: { items } } = await api(PM.token).post(`${R}/${d.id}/extract`)
    await api(PM.token).post(`${R}/${d.id}/functions/confirm`, { items })
    await api(PM.token).post(`${R}/${d.id}/submit`)
    const blocked = async (label) => {
      const e = await api(PM.token).post(`${R}/${d.id}/extract`)
      assert.equal(e.status, 409, `${label} extract`)
      assert.equal(e.raw.error, 'DOC_NOT_EDITABLE')
      const c = await api(PM.token).post(`${R}/${d.id}/functions/confirm`, { items: [{ itemNo: 'F-09', name: '偷偷加一条' }] })
      assert.equal(c.status, 409, `${label} confirm`)
      assert.equal(c.raw.error, 'DOC_NOT_EDITABLE')
      return c
    }
    await blocked('PENDING_REVIEW')
    // 驳回后可以重新解析 / 确认
    await api(BOSS.token).post(`${R}/${d.id}/reject`, { comment: '补一条' })
    assert.equal((await api(PM.token).post(`${R}/${d.id}/extract`)).status, 200)
    await api(PM.token).post(`${R}/${d.id}/submit`)
    await api(BOSS.token).post(`${R}/${d.id}/approve`)
    const c = await blocked('APPROVED')
    assert.match(c.message, /新版本/)
    assert.equal(await prisma.task.count({ where: { requirementDocId: BigInt(d.id), deletedAt: null } }), 3, '功能清单没被改')
  })

  test('P1-b2 行级评论: SECTION / LINE / FUNCTION 锚点 + 原文片段; @ 只能 @ 本项目团队, 存 mentionedUserIds; 已解决 ⇄ 重新打开', async () => {
    const d = await mkMd()
    // 能 @ 的人 = 项目负责人 PM + 在册成员(PM2; ENG 是否在取决于「数据范围」用例有没有先跑); BOSS(ADMIN) 不在项目里
    const team = await api(PM.token).get(`${R}/${d.id}/mentionable`)
    assert.equal(team.status, 200, team.message)
    const teamIds = team.data.list.map(u => u.userId)
    assert.ok(teamIds.includes(PM.id) && teamIds.includes(PM2.id), JSON.stringify(teamIds))
    assert.equal(teamIds.includes(BOSS.id), false, 'ADMIN 能看文档, 但不在团队里不能被 @')
    assert.equal(team.data.list.find(u => u.userId === PM2.id).name, PM2.name)

    const sec = await api(BOSS.token).post(`${R}/${d.id}/comments`, { body: '背景太短', anchorType: 'SECTION', anchorRef: '一、背景', anchorQuote: '现场装箱靠手抄。' })
    assert.equal(sec.status, 200, sec.message)
    assert.deepEqual([sec.data.anchorType, sec.data.anchorRef, sec.data.anchorQuote], ['SECTION', '一、背景', '现场装箱靠手抄。'])
    assert.deepEqual(sec.data.mentionedUserIds, [])

    const line = await api(BOSS.token).post(`${R}/${d.id}/comments`, {
      body: `@${PM2.name} 这条的模板谁给?`, anchorType: 'LINE', anchorRef: '12', anchorQuote: '  试搭通知单 PDF \n  ', mentionedUserIds: [PM2.id, PM2.id]
    })
    assert.equal(line.status, 200, line.message)
    assert.equal(line.data.anchorQuote, '试搭通知单 PDF', '片段压空白')
    assert.deepEqual(line.data.mentionedUserIds, [PM2.id], '去重')
    assert.deepEqual(line.data.mentions, [{ userId: PM2.id, name: PM2.name }])
    const row = await prisma.docComment.findUnique({ where: { id: BigInt(line.data.id) } })
    assert.deepEqual(row.mentionedUserIds, [PM2.id], '库里存 userId 字符串数组')

    const fn = await api(PM.token).post(`${R}/${d.id}/comments`, { body: '要支持离线', anchorType: 'FUNCTION', anchorRef: 'F-03' })
    assert.equal(fn.data.anchorRef, 'F-03')
    assert.equal(fn.data.anchorQuote, null)

    // 校验: 非 DOC 必须有 anchorRef; LINE 必须是正整数; @ 团队外的人 400
    const bad = async (body, why) => assert.equal((await api(PM.token).post(`${R}/${d.id}/comments`, { body: 'x', ...body })).status, 400, why)
    await bad({ anchorType: 'SECTION' }, 'SECTION 没 anchorRef')
    await bad({ anchorType: 'LINE', anchorRef: 'abc' }, 'LINE 不是数字')
    await bad({ anchorType: 'LINE', anchorRef: '0' }, 'LINE 从 1 起')
    await bad({ mentionedUserIds: [BOSS.id] }, '@ 团队外的人')
    await bad({ mentionedUserIds: 'x' }, 'mentionedUserIds 不是数组')
    const doc0 = await api(PM.token).post(`${R}/${d.id}/comments`, { body: '文档级', anchorRef: '无视', anchorQuote: '无视' })
    assert.equal(doc0.data.anchorType, 'DOC')
    assert.equal(doc0.data.anchorQuote, null, 'DOC 不存片段')

    // 列表正序, 带锚点与 @ 的人名
    const list = await api(PM2.token).get(`${R}/${d.id}/comments`)
    assert.deepEqual(list.data.list.map(c => c.anchorType), ['SECTION', 'LINE', 'FUNCTION', 'DOC'])
    assert.equal(list.data.list[1].mentions[0].name, PM2.name)
    // 已解决 → 重新打开, 不提供删除
    let r = await api(PM2.token).post(`${R}/comments/${line.data.id}/resolve`, { resolved: true })
    assert.equal(r.data.resolved, true)
    assert.deepEqual(r.data.mentionedUserIds, [PM2.id])
    r = await api(PM2.token).post(`${R}/comments/${line.data.id}/resolve`, { resolved: false })
    assert.equal(r.data.resolved, false)
    assert.equal(r.data.resolvedBy, null)
  })

  test('P1-b2 功能详情带「所属需求文档」(id / docNo / 标题), 回跳用; 不是从文档来的功能为 null', async () => {
    const d = await mkMd()
    const { data: { items } } = await api(PM.token).post(`${R}/${d.id}/extract`)
    const conf = await api(PM.token).post(`${R}/${d.id}/functions/confirm`, { items: items.slice(0, 1) })
    const taskId = conf.data.createdIds[0]
    const t = await api(PM.token).get(`/api/fde/tasks/${taskId}`)
    assert.equal(t.status, 200, t.message)
    assert.equal(t.data.requirementDoc.id, d.id)
    assert.equal(t.data.requirementDoc.docNo, d.docNo)
    assert.ok(t.data.requirementDoc.title)
    assert.equal(t.data.docItemNo, 'F-01')
    const plain = await prisma.task.create({ data: { projectId: P.id, title: '不是从文档来的', status: 'TODO', createdBy: BigInt(PM.id) } })
    const t2 = await api(PM.token).get(`/api/fde/tasks/${plain.id}`)
    assert.equal(t2.data.requirementDoc, null)
  })

  test('导出 Markdown: 正文 + 功能清单表格 + 审批轨迹一行 + 评论摘要', async () => {
    const d = await mkMd()
    const { data: { items } } = await api(PM.token).post(`${R}/${d.id}/extract`)
    await api(PM.token).post(`${R}/${d.id}/functions/confirm`, { items })
    await api(PM.token).post(`${R}/${d.id}/submit`)
    await api(BOSS.token).post(`${R}/${d.id}/approve`, { comment: '按此执行' })
    await api(BOSS.token).post(`${R}/${d.id}/comments`, { body: 'F-03 要支持离线', anchorType: 'FUNCTION', anchorRef: 'F-03' })

    const r = await fetch(`${BASE}${R}/${d.id}/export`, { headers: { Authorization: `Bearer ${PM.token}` } })
    assert.equal(r.status, 200)
    assert.match(r.headers.get('content-type'), /text\/markdown/)
    assert.match(r.headers.get('content-disposition'), /attachment/)
    const md = await r.text()
    assert.ok(md.includes('## 四、功能清单'), '正文原样')
    assert.ok(md.includes('## 附：功能清单（系统确认）'))
    assert.ok(md.includes('| F-01 | 装箱日报汇总 | 按日期区间汇总各工段完成箱数 | 主管点「汇总」选区间，表格刷新 | 选区间后合计正确 | URGENT | TODO |'))
    const trail = md.split('\n').find(l => l.includes(' 提交（'))
    assert.ok(trail && trail.includes(`${PM.name} 提交`) && trail.includes(`${BOSS.name} 批准`) && trail.includes('「按此执行」'), trail)
    assert.ok(md.includes('共 1 条，已解决 0 条，未解决 1 条。'))
    assert.ok(md.includes('［FUNCTION F-03］'))
  })
})
