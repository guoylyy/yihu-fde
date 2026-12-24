// 0.8.2 需求文档辅助附件(老板 2026-12-20「每个需求文档还可能要上传一些辅助的附件, 比如 html、pdf、excel 之类的」)
//   ② 一次传 3 个(pdf / html / xlsx) → 列表 3 条; 下载 pdf 拿到原文件(sha256 一致); html inline + CSP sandbox; xlsx attachment
//   ③ exe / 25MB → 422 明确文案(整批不入库); 同文件重复(已有 / 同批) → 409; 超 20 个 → 422 TOO_MANY_ATTACHMENTS
//   ④ 无权用户(不在项目里) → 列表 / 下载 / 上传 / 删除 403; 非上传人删除 → 403; 删除后列表不显示、再下载 404
//      私有目录不能经 /uploads 静态地址直接拿到; 短票下载只对那一个附件有效
//   ⑤ 已作废文档: 列表可看、可下载, 上传 / 删除 409; 软删的文档 → 404; 硬删文档 → 附件行级联删除
// 自建项目 + 账号(B082 前缀), after 里全删(含落盘文件)
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import prisma from '../../src/lib/prisma.js'
import fs from 'node:fs'
import path from 'node:path'
import { removePrivateFile, privateFilePath, PRIVATE_PREFIX, UPLOAD_DIR } from '../../src/lib/storage.js'
import { api, createTestUser, uniqName, reqdocMd, BASE, TIMELINE } from './helpers.js'

const R = '/api/fde/requirement-docs'
const A = '/api/fde/attachments'

const sha = buf => crypto.createHash('sha256').update(buf).digest('hex')
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% B082 ' + crypto.randomBytes(16).toString('hex') + '\n%%EOF\n')
const HTML = Buffer.from(`<!doctype html><html><body><h1>B082 原型</h1><script>document.title='x'</script><!-- ${crypto.randomBytes(8).toString('hex')} --></body></html>`)
const XLSX = Buffer.concat([Buffer.from('PK\u0003\u0004'), crypto.randomBytes(2048)]) // 只看扩展名, 内容随意

async function postFiles(token, url, files) {
  const fd = new FormData()
  for (const f of files) fd.append('files', new Blob([f.buffer]), f.name)
  const r = await fetch(`${BASE}${url}`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: fd })
  const d = await r.json()
  return { status: r.status, code: d.code, error: d.error, message: d.message, data: d.data }
}

async function download(token, url) {
  const r = await fetch(`${BASE}${url}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
  const buf = Buffer.from(await r.arrayBuffer())
  return { status: r.status, buf, headers: r.headers, json: () => JSON.parse(buf.toString('utf8')) }
}

describe('0.8.2 需求文档辅助附件', () => {
  let PM, ENG, OUT, BOSS, CUSTOMER, P
  let DOC
  const keys = new Set()

  before(async () => {
    ;[PM, ENG, OUT, BOSS] = await Promise.all([
      createTestUser('MANAGER', { name: uniqName('B082 负责人') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B082 成员') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B082 局外人') }),
      createTestUser('ADMIN', { name: uniqName('B082 老板') })
    ])
    CUSTOMER = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(CUSTOMER, '库里至少要有一个客户')
    P = await prisma.project.create({
      data: { code: `B082-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('B082 项目'), customerId: CUSTOMER.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
    const eng = await prisma.engineer.findUnique({ where: { userId: BigInt(ENG.id) } })
    await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(ENG.id), engineerId: eng.id, roleInProject: 'DEV' } })
    const c = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P.id), title: uniqName('B082 文档'), contentMd: reqdocMd('B082 文档'), docType: 'MD' })
    assert.equal(c.code, 0, c.message)
    DOC = c.data
  })

  after(async () => {
    if (!P) return
    const docs = (await prisma.requirementDoc.findMany({ where: { projectId: P.id }, select: { id: true } })).map(d => d.id)
    const atts = await prisma.requirementDocAttachment.findMany({ where: { docId: { in: docs } }, select: { storageKey: true } })
    for (const k of [...keys, ...atts.map(a => a.storageKey)]) if (k.startsWith(PRIVATE_PREFIX + '/')) await removePrivateFile(k)
    for (const id of docs) fs.rmSync(path.join(UPLOAD_DIR, PRIVATE_PREFIX, 'reqdoc-attachments', String(id)), { recursive: true, force: true })
    await prisma.auditLog.deleteMany({ where: { resourceType: 'requirement_doc', resourceId: { in: docs } } })
    await prisma.requirementDocAttachment.deleteMany({ where: { docId: { in: docs } } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: docs } } })
    await prisma.requirementDoc.deleteMany({ where: { id: { in: docs } } })
    await prisma.projectMember.deleteMany({ where: { projectId: P.id } })
    await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    for (const u of [PM, ENG, OUT, BOSS].filter(Boolean)) await u.cleanup()
  })

  const listOf = async (token, docId = DOC.id) => api(token).get(`${R}/${docId}/attachments`)

  let pdfAtt, htmlAtt, xlsxAtt

  test('② 一次传 pdf / html / xlsx → 列表 3 条; pdf 下载 sha256 一致; html inline + sandbox; xlsx 走附件下载', async () => {
    const empty = await listOf(ENG.token)
    assert.equal(empty.status, 200)
    assert.equal(empty.data.total, 0)
    assert.equal(empty.data.max, 20)
    assert.equal(empty.data.canUpload, true)

    const up = await postFiles(ENG.token, `${R}/${DOC.id}/attachments`, [
      { buffer: PDF, name: 'B082 需求原型说明.pdf' },
      { buffer: HTML, name: 'B082-原型.html' },
      { buffer: XLSX, name: 'B082 字段清单.xlsx' }
    ])
    assert.equal(up.status, 200, up.message)
    assert.equal(up.data.list.length, 3)
    assert.equal(up.data.total, 3)
    for (const a of up.data.list) keys.add((await prisma.requirementDocAttachment.findUnique({ where: { id: BigInt(a.id) } })).storageKey)

    const list = await listOf(ENG.token)
    assert.equal(list.data.total, 3)
    ;[pdfAtt, htmlAtt, xlsxAtt] = list.data.list
    assert.equal(pdfAtt.fileName, 'B082 需求原型说明.pdf', '中文文件名原样保存')
    assert.equal(pdfAtt.sizeBytes, PDF.length)
    assert.equal(pdfAtt.sha256, sha(PDF))
    assert.equal(pdfAtt.uploadedByName, ENG.name)
    assert.ok(pdfAtt.uploadedAt)
    assert.equal(pdfAtt.mime, 'application/pdf')
    assert.equal(pdfAtt.preview, true)
    assert.equal(htmlAtt.preview, true)
    assert.equal(xlsxAtt.preview, false)
    assert.equal(xlsxAtt.canDelete, true, '上传人能删')

    const pdf = await download(ENG.token, pdfAtt.downloadUrl)
    assert.equal(pdf.status, 200)
    assert.equal(sha(pdf.buf), sha(PDF), 'pdf 下载回来 sha256 与原件一致')
    assert.match(pdf.headers.get('content-disposition'), /^inline;/)
    assert.match(pdf.headers.get('content-type'), /application\/pdf/)

    const html = await download(ENG.token, htmlAtt.downloadUrl)
    assert.equal(html.status, 200)
    assert.equal(sha(html.buf), sha(HTML))
    assert.match(html.headers.get('content-disposition'), /^inline;/)
    assert.match(html.headers.get('content-type'), /text\/html/)
    assert.match(html.headers.get('content-security-policy'), /^sandbox/, 'html 预览必须 sandbox(不透明源, 读不到登录态)')
    assert.doesNotMatch(html.headers.get('content-security-policy'), /allow-same-origin/)
    assert.equal(html.headers.get('x-content-type-options'), 'nosniff')

    const xlsx = await download(PM.token, xlsxAtt.downloadUrl)
    assert.equal(xlsx.status, 200)
    assert.equal(sha(xlsx.buf), sha(XLSX))
    assert.match(xlsx.headers.get('content-disposition'), /^attachment;/)
    assert.match(xlsx.headers.get('content-disposition'), /filename\*=UTF-8''B082%20%E5%AD%97%E6%AE%B5/)

    // 审计一条上传
    const audits = await prisma.auditLog.count({ where: { action: 'REQDOC_ATTACHMENT_UPLOAD', resourceType: 'requirement_doc', resourceId: BigInt(DOC.id) } })
    assert.equal(audits, 1)
  })

  test('② 短票: 不带头也能打开(新窗口预览), 只对那一个附件有效; 私有目录不经 /uploads 静态托管', async () => {
    const t = await api(ENG.token).post(`${A}/${htmlAtt.id}/ticket`)
    assert.equal(t.status, 200, t.message)
    assert.equal(t.data.preview, true)
    const ok = await download(null, t.data.url)
    assert.equal(ok.status, 200)
    assert.equal(sha(ok.buf), sha(HTML))
    // 拿 html 的票去下 pdf → 401
    const ticket = new URL(t.data.url, BASE).searchParams.get('ticket')
    const wrong = await download(null, `${A}/${pdfAtt.id}/download?ticket=${encodeURIComponent(ticket)}`)
    assert.equal(wrong.status, 401)
    // 登录 token 当票用也不行(type 不对)
    const asTicket = await download(null, `${A}/${pdfAtt.id}/download?ticket=${encodeURIComponent(ENG.token)}`)
    assert.equal(asTicket.status, 401)
    // 没有任何凭证 → 401
    assert.equal((await download(null, pdfAtt.downloadUrl)).status, 401)
    // 静态地址: private/ 一律 404(含大小写 / 编码绕过)
    const key = [...keys][0]
    assert.ok(fs.existsSync(privateFilePath(key)), '文件确实落盘了(下面的 404 是拦截, 不是文件不存在)')
    for (const p of [key, key.replace(/^private/, 'PRIVATE'), key.replace(/^private/, '%70rivate'), `./${key}`]) {
      const r = await fetch(`${BASE}/uploads/${p.split('/').map(s => (s.startsWith('%') || s === '.' ? s : encodeURIComponent(s))).join('/')}`)
      assert.equal(r.status, 404, `静态地址 ${p} 不能拿到私有附件`)
    }
  })

  test('③ exe / 25MB → 422 明确文案(整批不入库); 同文件重复 → 409; 超 20 个 → 422', async () => {
    const exe = await postFiles(ENG.token, `${R}/${DOC.id}/attachments`, [
      { buffer: Buffer.from('ok'), name: 'B082 好文件.txt' },
      { buffer: Buffer.from('MZ\x90\x00'), name: 'B082 安装包.exe' }
    ])
    assert.equal(exe.status, 422)
    assert.equal(exe.error, 'ATTACHMENT_TYPE')
    assert.equal(exe.code, 8340)
    assert.match(exe.message, /B082 安装包\.exe/)
    assert.match(exe.message, /\.exe/)
    assert.match(exe.message, /pdf/)
    assert.equal(exe.data.rejected[0].fileName, 'B082 安装包.exe')
    assert.equal((await listOf(ENG.token)).data.total, 3, '整批拒绝: 合格的 txt 也不入库')

    const big = await postFiles(ENG.token, `${R}/${DOC.id}/attachments`, [{ buffer: Buffer.alloc(25 * 1024 * 1024, 7), name: 'B082 大表.xlsx' }])
    assert.equal(big.status, 422)
    assert.equal(big.error, 'ATTACHMENT_TOO_LARGE')
    assert.equal(big.code, 8341)
    assert.match(big.message, /B082 大表\.xlsx/)
    assert.match(big.message, /20\.0 MB/)
    assert.equal((await listOf(ENG.token)).data.total, 3)

    const dup = await postFiles(PM.token, `${R}/${DOC.id}/attachments`, [{ buffer: PDF, name: '换了个名字.pdf' }])
    assert.equal(dup.status, 409)
    assert.equal(dup.error, 'ATTACHMENT_DUPLICATE')
    assert.equal(dup.code, 8343)
    assert.match(dup.message, /换了个名字\.pdf/)
    assert.match(dup.message, /B082 需求原型说明\.pdf/)

    const sameBatch = Buffer.from('B082 同批重复 ' + Date.now())
    const dup2 = await postFiles(PM.token, `${R}/${DOC.id}/attachments`, [{ buffer: sameBatch, name: 'a.txt' }, { buffer: sameBatch, name: 'b.txt' }])
    assert.equal(dup2.status, 409)
    assert.equal(dup2.data.rejected[0].fileName, 'b.txt')
    assert.equal((await listOf(ENG.token)).data.total, 3)

    // 数量上限: 直接写库补到 19 个, 再传 2 个 → 422; 传 1 个 → 正好 20
    const fill = Array.from({ length: 16 }, (_, i) => ({
      docId: BigInt(DOC.id), fileName: `B082 占位${i}.txt`, mime: 'text/plain', sizeBytes: 1, sha256: sha(Buffer.from(`fill-${i}-${Date.now()}`)),
      storageKey: `private/reqdoc-attachments/${DOC.id}/b082-fill-${i}`, uploadedBy: BigInt(PM.id)
    }))
    await prisma.requirementDocAttachment.createMany({ data: fill })
    assert.equal((await listOf(ENG.token)).data.total, 19)
    const many = await postFiles(PM.token, `${R}/${DOC.id}/attachments`, [{ buffer: Buffer.from('m1' + Date.now()), name: 'm1.txt' }, { buffer: Buffer.from('m2' + Date.now()), name: 'm2.txt' }])
    assert.equal(many.status, 422)
    assert.equal(many.error, 'TOO_MANY_ATTACHMENTS')
    assert.equal(many.code, 8342)
    assert.match(many.message, /最多 20 个/)
    assert.match(many.message, /还能传 1 个/)
    const one = await postFiles(PM.token, `${R}/${DOC.id}/attachments`, [{ buffer: Buffer.from('m1' + Date.now()), name: 'm1.txt' }])
    assert.equal(one.status, 200, one.message)
    keys.add((await prisma.requirementDocAttachment.findUnique({ where: { id: BigInt(one.data.list[0].id) } })).storageKey)
    assert.equal(one.data.total, 20)
    const full = await postFiles(PM.token, `${R}/${DOC.id}/attachments`, [{ buffer: Buffer.from('m3' + Date.now()), name: 'm3.txt' }])
    assert.equal(full.status, 422)
    assert.match(full.message, /已经满了/)
    // 清掉占位, 回到 3 + 1
    await prisma.requirementDocAttachment.deleteMany({ where: { docId: BigInt(DOC.id), storageKey: { contains: 'b082-fill-' } } })
  })

  test('④ 无权用户 403; 非上传人删除 403; 删除后列表不显示、再下载 404', async () => {
    assert.equal((await listOf(OUT.token)).status, 403)
    assert.equal((await download(OUT.token, pdfAtt.downloadUrl)).status, 403)
    const outDl = await download(OUT.token, pdfAtt.downloadUrl)
    assert.equal(outDl.json().error, 'FORBIDDEN')
    assert.equal((await api(OUT.token).post(`${A}/${pdfAtt.id}/ticket`)).status, 403)
    assert.equal((await postFiles(OUT.token, `${R}/${DOC.id}/attachments`, [{ buffer: Buffer.from('x'), name: 'x.txt' }])).status, 403)
    assert.equal((await api(OUT.token).del(`${A}/${pdfAtt.id}`)).status, 403)

    // PM 传的 m1.txt: 成员 ENG(非上传人、非负责人) 删 → 403; 老板(ADMIN)能看能删
    const m1 = (await listOf(ENG.token)).data.list.find(a => a.fileName === 'm1.txt')
    assert.equal(m1.canDelete, false)
    assert.equal((await api(ENG.token).del(`${A}/${m1.id}`)).status, 403)
    assert.equal((await api(BOSS.token).del(`${A}/${m1.id}`)).status, 200)

    // 上传人删自己的 pdf; 负责人删成员的 xlsx
    const d1 = await api(ENG.token).del(`${A}/${pdfAtt.id}`)
    assert.equal(d1.status, 200, d1.message)
    const d2 = await api(PM.token).del(`${A}/${xlsxAtt.id}`)
    assert.equal(d2.status, 200, d2.message)
    const after = await listOf(ENG.token)
    assert.deepEqual(after.data.list.map(a => a.fileName), ['B082-原型.html'])
    assert.equal((await download(ENG.token, pdfAtt.downloadUrl)).status, 404)
    assert.equal((await api(ENG.token).del(`${A}/${pdfAtt.id}`)).status, 404)
    const row = await prisma.requirementDocAttachment.findUnique({ where: { id: BigInt(pdfAtt.id) } })
    assert.ok(row.deletedAt, '软删')
    assert.equal(String(row.deletedBy), ENG.id)
    // 删了之后同一文件可以再传
    const again = await postFiles(ENG.token, `${R}/${DOC.id}/attachments`, [{ buffer: PDF, name: 'B082 需求原型说明.pdf' }])
    assert.equal(again.status, 200, again.message)
    keys.add((await prisma.requirementDocAttachment.findUnique({ where: { id: BigInt(again.data.list[0].id) } })).storageKey)
  })

  test('⑤ 已作废文档可看可下载, 不可上传 / 删除(409); 软删文档 404; 硬删文档附件级联', async () => {
    await prisma.requirementDoc.update({ where: { id: BigInt(DOC.id) }, data: { status: 'VOIDED' } })
    const l = await listOf(ENG.token)
    assert.equal(l.status, 200)
    assert.equal(l.data.total, 2)
    assert.equal(l.data.canUpload, false)
    assert.ok(l.data.list.every(a => a.canDelete === false))
    assert.equal((await download(ENG.token, l.data.list[0].downloadUrl)).status, 200)
    const up = await postFiles(ENG.token, `${R}/${DOC.id}/attachments`, [{ buffer: Buffer.from('v' + Date.now()), name: 'v.txt' }])
    assert.equal(up.status, 409)
    assert.equal(up.error, 'DOC_VOIDED')
    assert.match(up.message, /已作废/)
    assert.equal((await api(ENG.token).del(`${A}/${l.data.list[0].id}`)).status, 409)

    await prisma.requirementDoc.update({ where: { id: BigInt(DOC.id) }, data: { deletedAt: new Date() } })
    assert.equal((await listOf(ENG.token)).status, 404)
    assert.equal((await download(ENG.token, l.data.list[0].downloadUrl)).status, 404)
    await prisma.requirementDoc.update({ where: { id: BigInt(DOC.id) }, data: { deletedAt: null, status: 'DRAFT' } })

    // 另建一份文档带附件, 硬删 → 附件行跟着没了
    const c = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P.id), title: uniqName('B082 级联'), contentMd: reqdocMd('B082 级联'), docType: 'MD' })
    const up2 = await postFiles(PM.token, `${R}/${c.data.id}/attachments`, [{ buffer: Buffer.from('c' + Date.now()), name: 'c.md' }])
    assert.equal(up2.status, 200, up2.message)
    keys.add((await prisma.requirementDocAttachment.findUnique({ where: { id: BigInt(up2.data.list[0].id) } })).storageKey)
    await prisma.auditLog.deleteMany({ where: { resourceType: 'requirement_doc', resourceId: BigInt(c.data.id) } })
    await prisma.requirementDoc.delete({ where: { id: BigInt(c.data.id) } })
    assert.equal(await prisma.requirementDocAttachment.count({ where: { docId: BigInt(c.data.id) } }), 0)
    fs.rmSync(path.join(UPLOAD_DIR, PRIVATE_PREFIX, 'reqdoc-attachments', String(c.data.id)), { recursive: true, force: true })
  })
})
