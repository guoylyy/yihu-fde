// 0.8.7 需求文档验收清单 → 签字 → 回传 → 标记验收(老板 2026-12-25)
//   ② 6 个功能的文档下载 xlsx: exceljs 读回 6 行明细、表头 8 列、含文档编号与三个日期、「验收结论」「甲方（客户）签字」; 短票只对这份文档有效
//   ③ html 打印视图: 200 + 表头 + 「打印」按钮 + CSP nonce; 0 功能的文档 html 有「（本需求文档尚未拆出功能）」
//   ④ 上传签字 pdf → kind=ACCEPTANCE、sha256 一致; 辅助附件区不受影响; 类型 / 重复 / 工程师上传拒绝; 无签字件标记 → 409 ACCEPTANCE_FILE_REQUIRED
//   ⑤ 标记验收 → acceptedAt/By 落库、列表 accepted=true、审计; 已验收删最后一份签字件 409; 取消 → 清空; 工程师 / 非负责人 PM 调 accept → 403
//   ⑥ 可见性: 局外人 403、已作废 → 清单 409 / 上传 / 标记 409(签字件仍可下载); 已删 404
// 自建项目 + 账号(B087 前缀), after 里全删(含落盘文件)
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import ExcelJS from 'exceljs'
import prisma from '../../src/lib/prisma.js'
import { removePrivateFile, PRIVATE_PREFIX, UPLOAD_DIR } from '../../src/lib/storage.js'
import { api, createTestUser, uniqName, reqdocMd, BASE, TIMELINE } from './helpers.js'

const R = '/api/fde/requirement-docs'
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex')
const PDF = Buffer.from('%PDF-1.4\n% B087 签字件 ' + crypto.randomBytes(16).toString('hex') + '\n%%EOF\n')
const PNG2 = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), crypto.randomBytes(64)])

async function postFile(token, url, buffer, name, field = 'file') {
  const fd = new FormData()
  fd.append(field, new Blob([buffer]), name)
  const r = await fetch(`${BASE}${url}`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: fd })
  const d = await r.json()
  return { status: r.status, code: d.code, error: d.error, message: d.message, data: d.data }
}
async function fetchRaw(token, url) {
  const r = await fetch(`${BASE}${url}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
  return { status: r.status, headers: r.headers, buf: Buffer.from(await r.arrayBuffer()) }
}
const cellText = v => (v && typeof v === 'object' && v.richText ? v.richText.map(t => t.text).join('') : String(v ?? ''))

describe('0.8.7 需求文档验收清单 / 签字件 / 标记验收', () => {
  let BOSS, PM, PM2, ENG, OUT, CUSTOMER, P
  let DOC, EMPTY
  const name6 = uniqName('B087 仓储验收')

  before(async () => {
    ;[BOSS, PM, PM2, ENG, OUT] = await Promise.all([
      createTestUser('ADMIN', { name: uniqName('B087 老板') }),
      createTestUser('MANAGER', { name: uniqName('B087 负责人') }),
      createTestUser('MANAGER', { name: uniqName('B087 项目经理') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B087 工程师') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B087 局外人') })
    ])
    CUSTOMER = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(CUSTOMER, '库里至少要有一个客户')
    P = await prisma.project.create({
      data: { code: `B087-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('B087 项目'), customerId: CUSTOMER.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
    for (const u of [PM2, ENG]) {
      const eng = await prisma.engineer.findUnique({ where: { userId: BigInt(u.id) } })
      await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(u.id), engineerId: eng.id, roleInProject: 'DEV' } })
    }
    const c = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P.id), title: name6, contentMd: reqdocMd(name6, 6), docType: 'MD' })
    assert.equal(c.code, 0, c.message)
    DOC = c.data
    // 6 个功能: 故意乱序提交, 清单按编号自然序(F-01..F-06)
    const items = [6, 2, 4, 1, 5, 3].map(i => ({
      itemNo: `F-0${i}`, name: `B087 功能${i}`, description: `说明${i}`, interaction: `交互${i}：点按钮弹窗`, acceptanceCriteria: `验收${i}`
    }))
    const cf = await api(PM.token).post(`${R}/${DOC.id}/functions/confirm`, { items })
    assert.equal(cf.status, 200, cf.message)
    const e = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P.id), title: uniqName('B087 空文档'), contentMd: reqdocMd('B087 空文档'), docType: 'MD' })
    assert.equal(e.code, 0, e.message)
    EMPTY = e.data
  })

  after(async () => {
    if (!P) return
    const docs = (await prisma.requirementDoc.findMany({ where: { projectId: P.id }, select: { id: true } })).map(d => d.id)
    const atts = await prisma.requirementDocAttachment.findMany({ where: { docId: { in: docs } }, select: { storageKey: true } })
    for (const k of atts.map(a => a.storageKey)) if (k.startsWith(PRIVATE_PREFIX + '/')) await removePrivateFile(k)
    for (const id of docs) fs.rmSync(path.join(UPLOAD_DIR, PRIVATE_PREFIX, 'reqdoc-attachments', String(id)), { recursive: true, force: true })
    const taskIds = (await prisma.task.findMany({ where: { projectId: P.id }, select: { id: true } })).map(t => t.id)
    await prisma.deliveryLog.deleteMany({ where: { functionId: { in: taskIds } } }).catch(() => {})
    await prisma.task.deleteMany({ where: { projectId: P.id } })
    await prisma.auditLog.deleteMany({ where: { resourceType: 'requirement_doc', resourceId: { in: docs } } })
    await prisma.requirementDocAttachment.deleteMany({ where: { docId: { in: docs } } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: docs } } })
    await prisma.requirementDoc.deleteMany({ where: { id: { in: docs } } })
    await prisma.projectMember.deleteMany({ where: { projectId: P.id } })
    await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    for (const u of [BOSS, PM, PM2, ENG, OUT].filter(Boolean)) await u.cleanup()
  })

  test('② xlsx: 6 行明细 / 表头 8 列 / 文档编号 + 三个日期 / 验收结论 + 甲方签字; 短票只对这份文档有效', async () => {
    const r = await fetchRaw(ENG.token, `${R}/${DOC.id}/acceptance-checklist?format=xlsx`)
    assert.equal(r.status, 200, r.buf.toString().slice(0, 200))
    assert.match(r.headers.get('content-type'), /spreadsheetml/)
    assert.match(r.headers.get('content-disposition'), /^attachment;.*filename\*=UTF-8''RD-/)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(r.buf)
    const ws = wb.worksheets[0]
    let header = 0
    ws.eachRow((row, n) => { if (cellText(row.getCell(1).value) === '序号') header = n })
    assert.ok(header > 0, '找得到表头行')
    const headers = []
    ws.getRow(header).eachCell(c => headers.push(cellText(c.value)))
    assert.deepEqual(headers, ['序号', '功能编号', '功能名称', '说明', '交互要求', '验收标准', '验收结果', '备注'])
    const rows = []
    for (let n = header + 1; n <= ws.rowCount; n++) {
      const v = ws.getRow(n).getCell(1).value
      if (typeof v !== 'number') break
      rows.push(ws.getRow(n).values.slice(1).map(cellText))
    }
    assert.equal(rows.length, 6, '6 行明细')
    assert.deepEqual(rows.map(x => x[1]), ['F-01', 'F-02', 'F-03', 'F-04', 'F-05', 'F-06'], '按功能编号排')
    assert.deepEqual(rows[0].slice(2, 7), ['B087 功能1', '说明1', '交互1：点按钮弹窗', '验收1', '□通过 □不通过'])
    const all = []
    ws.eachRow(row => row.eachCell(c => all.push(cellText(c.value))))
    const text = all.join('\n')
    for (const s of [DOC.docNo, name6, TIMELINE.proposedAt, TIMELINE.startedAt, TIMELINE.launchAt, '跨度 119 天', '功能总数：6', `导出人：${ENG.name}`, CUSTOMER.name, '验收结论', '甲方（客户）签字', '乙方（项目负责人）签字']) {
      assert.ok(text.includes(s), `xlsx 里应有「${s}」`)
    }
    assert.equal(ws.pageSetup.orientation, 'landscape')
    assert.equal(ws.pageSetup.fitToWidth, 1)
    assert.equal(ws.pageSetup.printTitlesRow, `${header}:${header}`)

    const t = await api(ENG.token).post(`${R}/${DOC.id}/acceptance-checklist/ticket`)
    assert.equal(t.status, 200, t.message)
    const viaTicket = await fetchRaw(null, t.data.xlsxUrl)
    assert.equal(viaTicket.status, 200, '短票不带头也能下')
    const wrongDoc = await fetchRaw(null, t.data.htmlUrl.replace(`/requirement-docs/${DOC.id}/`, `/requirement-docs/${EMPTY.id}/`))
    assert.equal(wrongDoc.status, 401, '短票换别的文档无效')
    assert.equal((await fetchRaw(null, `${R}/${DOC.id}/acceptance-checklist`)).status, 401, '不带头 / 票 → 401')
    assert.equal((await fetchRaw(ENG.token, `${R}/${DOC.id}/acceptance-checklist?format=pdf`)).status, 400)
    const audits = await prisma.auditLog.count({ where: { action: 'REQDOC_CHECKLIST_EXPORT', resourceId: BigInt(DOC.id) } })
    assert.ok(audits >= 2)
  })

  test('③ html: 200 + 表头 + 打印按钮 + CSP nonce; 0 功能 → 「（本需求文档尚未拆出功能）」', async () => {
    const r = await fetchRaw(PM.token, `${R}/${DOC.id}/acceptance-checklist?format=html`)
    assert.equal(r.status, 200)
    assert.match(r.headers.get('content-type'), /text\/html/)
    const html = r.buf.toString('utf8')
    for (const h of ['序号', '功能编号', '功能名称', '说明', '交互要求', '验收标准', '验收结果', '备注']) assert.ok(html.includes(`<th>${h}</th>`), h)
    assert.match(html, /data-test="print"/)
    assert.match(html, /window\.print\(\)/)
    assert.match(html, /@page \{ size: A4 landscape/)
    const nonce = /script-src 'nonce-([^']+)'/.exec(r.headers.get('content-security-policy'))?.[1]
    assert.ok(nonce && html.includes(`<script nonce="${nonce}">`), 'CSP nonce 与脚本一致')
    assert.equal((html.match(/<tr><td class="c">\d+<\/td>/g) || []).length, 6)

    const e = await fetchRaw(PM.token, `${R}/${EMPTY.id}/acceptance-checklist?format=html`)
    assert.equal(e.status, 200)
    assert.ok(e.buf.toString('utf8').includes('（本需求文档尚未拆出功能）'))
  })

  test('④ 上传签字 pdf → kind=ACCEPTANCE、sha256 一致; 辅助附件计数不受影响; 无签字件标记 → 409', async () => {
    const none = await api(PM.token).post(`${R}/${DOC.id}/accept`, { accepted: true })
    assert.equal(none.status, 409)
    assert.equal(none.raw.error, 'ACCEPTANCE_FILE_REQUIRED')
    assert.equal(none.code, 8370)

    assert.equal((await postFile(ENG.token, `${R}/${DOC.id}/acceptance-file`, PDF, 'x.pdf')).status, 403, '工程师不能传签字件')
    const bad = await postFile(PM.token, `${R}/${DOC.id}/acceptance-file`, Buffer.from('<html></html>'), '签字.html')
    assert.equal(bad.status, 422)
    assert.equal(bad.error, 'ATTACHMENT_TYPE')

    const up = await postFile(PM.token, `${R}/${DOC.id}/acceptance-file`, PDF, 'B087 验收清单-已签字.pdf')
    assert.equal(up.status, 200, up.message)
    assert.equal(up.data.kind, 'ACCEPTANCE')
    assert.equal(up.data.sha256, sha(PDF))
    assert.equal(up.data.fileName, 'B087 验收清单-已签字.pdf')
    const row = await prisma.requirementDocAttachment.findUnique({ where: { id: BigInt(up.data.id) } })
    assert.equal(row.kind, 'ACCEPTANCE')
    assert.equal(row.sha256, sha(PDF))

    const dl = await fetchRaw(ENG.token, up.data.downloadUrl)
    assert.equal(dl.status, 200)
    assert.equal(sha(dl.buf), sha(PDF), '下载回来 sha256 一致')

    const dup = await postFile(PM2.token, `${R}/${DOC.id}/acceptance-file`, PDF, '再传一次.pdf')
    assert.equal(dup.status, 409)
    assert.equal(dup.error, 'ATTACHMENT_DUPLICATE')
    const pm2 = await postFile(PM2.token, `${R}/${DOC.id}/acceptance-file`, PNG2, '签字页2.png')
    assert.equal(pm2.status, 200, '有文档审批权的 PM 能传')

    const list = await api(ENG.token).get(`${R}/${DOC.id}/attachments`)
    assert.equal(list.status, 200)
    assert.deepEqual(list.data.list.map(a => a.kind).sort(), ['ACCEPTANCE', 'ACCEPTANCE'])
    assert.equal(list.data.fileCount, 0)
    assert.equal(list.data.acceptanceCount, 2)
    assert.equal(list.data.acceptance.canUpload, false, '工程师视角不能传')
    assert.equal(list.data.acceptance.canAccept, false)
    const pmList = await api(PM.token).get(`${R}/${DOC.id}/attachments`)
    assert.deepEqual([pmList.data.acceptance.canUpload, pmList.data.acceptance.canAccept], [true, true])
    const pm2List = await api(PM2.token).get(`${R}/${DOC.id}/attachments`)
    assert.deepEqual([pm2List.data.acceptance.canUpload, pm2List.data.acceptance.canAccept], [true, false])
  })

  test('⑤ 标记验收 → 落库 + 列表 accepted; 已验收删最后一份签字件 409; 取消 → 清空; 工程师 / 非负责人 PM → 403', async () => {
    assert.equal((await api(ENG.token).post(`${R}/${DOC.id}/accept`, { accepted: true })).status, 403, '工程师 403')
    assert.equal((await api(PM2.token).post(`${R}/${DOC.id}/accept`, { accepted: true })).status, 403, '非负责人 PM 403')
    assert.equal((await api(PM.token).post(`${R}/${DOC.id}/accept`, {})).status, 400, 'accepted 必填')

    const ok = await api(PM.token).post(`${R}/${DOC.id}/accept`, { accepted: true, note: 'B087 客户已签' })
    assert.equal(ok.status, 200, ok.message)
    assert.equal(ok.data.accepted, true)
    assert.equal(ok.data.changed, true)
    assert.equal(ok.data.acceptedByName, PM.name)
    let row = await prisma.requirementDoc.findUnique({ where: { id: BigInt(DOC.id) } })
    assert.ok(row.acceptedAt, 'acceptedAt 落库')
    assert.equal(String(row.acceptedBy), PM.id, 'acceptedBy 落库')
    const again = await api(BOSS.token).post(`${R}/${DOC.id}/accept`, { accepted: true })
    assert.equal(again.data.changed, false, '重复标记幂等, 不改时间与人')
    assert.equal(again.data.acceptedByName, PM.name)

    const list = await api(ENG.token).get(`${R}?projectId=${P.id}`)
    const mine = list.data.list.find(d => String(d.id) === String(DOC.id))
    assert.equal(mine.accepted, true, '列表带 accepted(前端出「已验收」绿标)')
    assert.equal(mine.acceptedByName, PM.name)
    assert.equal(list.data.list.find(d => String(d.id) === String(EMPTY.id)).accepted, false)
    const detail = await api(PM.token).get(`${R}/${DOC.id}`)
    assert.equal(detail.data.accepted, true)
    assert.deepEqual([detail.data.viewer.canAccept, detail.data.viewer.canUploadAcceptance], [true, true])
    const engDetail = await api(ENG.token).get(`${R}/${DOC.id}`)
    assert.deepEqual([engDetail.data.viewer.canAccept, engDetail.data.viewer.canUploadAcceptance], [false, false])
    assert.equal(await prisma.auditLog.count({ where: { action: 'REQDOC_ACCEPT', resourceId: BigInt(DOC.id) } }), 1)

    // 已验收: 签字件可以删到剩一份, 最后一份删不掉
    const atts = (await api(PM.token).get(`${R}/${DOC.id}/attachments`)).data.list.filter(a => a.kind === 'ACCEPTANCE')
    assert.equal(atts.length, 2)
    assert.equal((await api(PM.token).del(`/api/fde/attachments/${atts[1].id}`)).status, 200)
    const last = await api(PM.token).del(`/api/fde/attachments/${atts[0].id}`)
    assert.equal(last.status, 409)
    assert.equal(last.raw.error, 'ACCEPTANCE_FILE_REQUIRED')

    const off = await api(BOSS.token).post(`${R}/${DOC.id}/accept`, { accepted: false })
    assert.equal(off.status, 200)
    assert.deepEqual([off.data.accepted, off.data.acceptedAt, off.data.changed], [false, null, true])
    row = await prisma.requirementDoc.findUnique({ where: { id: BigInt(DOC.id) } })
    assert.deepEqual([row.acceptedAt, row.acceptedBy], [null, null], '取消后清空')
    assert.equal(await prisma.auditLog.count({ where: { action: 'REQDOC_UNACCEPT', resourceId: BigInt(DOC.id) } }), 1)
    assert.equal((await api(PM.token).del(`/api/fde/attachments/${atts[0].id}`)).status, 200, '取消验收后能删')
  })

  test('⑥ 局外人 403; 已作废: 清单 / 上传 / 标记 409, 签字件仍可下载; 已删 404', async () => {
    assert.equal((await fetchRaw(OUT.token, `${R}/${DOC.id}/acceptance-checklist`)).status, 403)
    assert.equal((await api(OUT.token).post(`${R}/${DOC.id}/accept`, { accepted: true })).status, 403)
    assert.equal((await postFile(OUT.token, `${R}/${DOC.id}/acceptance-file`, PDF, 'x.pdf')).status, 403)

    const up = await postFile(PM.token, `${R}/${EMPTY.id}/acceptance-file`, PDF, '空文档签字.pdf')
    assert.equal(up.status, 200, up.message)
    await prisma.requirementDoc.update({ where: { id: BigInt(EMPTY.id) }, data: { status: 'VOIDED', voidedAt: new Date() } })
    const x = await fetchRaw(PM.token, `${R}/${EMPTY.id}/acceptance-checklist?format=html`)
    assert.equal(x.status, 409)
    assert.equal(JSON.parse(x.buf.toString()).error, 'DOC_VOIDED')
    assert.equal((await api(PM.token).post(`${R}/${EMPTY.id}/acceptance-checklist/ticket`)).status, 409)
    assert.equal((await postFile(PM.token, `${R}/${EMPTY.id}/acceptance-file`, PNG2, 'y.png')).status, 409)
    assert.equal((await api(PM.token).post(`${R}/${EMPTY.id}/accept`, { accepted: true })).status, 409)
    assert.equal((await fetchRaw(PM.token, up.data.downloadUrl)).status, 200, '作废后签字件仍可下载')
    const l = await api(PM.token).get(`${R}/${EMPTY.id}/attachments`)
    assert.deepEqual([l.data.acceptance.canUpload, l.data.acceptance.canAccept], [false, false])

    await prisma.requirementDoc.update({ where: { id: BigInt(EMPTY.id) }, data: { deletedAt: new Date() } })
    assert.equal((await fetchRaw(PM.token, `${R}/${EMPTY.id}/acceptance-checklist`)).status, 404)
    assert.equal((await api(PM.token).post(`${R}/${EMPTY.id}/accept`, { accepted: true })).status, 404)
  })
})
