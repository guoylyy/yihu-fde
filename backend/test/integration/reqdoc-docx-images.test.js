// 0.8.3 Word(.docx) 需求文档里的图片要能显示(老板 2026-12-20「完善上传的 Word 文档的图片显示，现在图片完全不见了」)
//   ② 带 2 张图(png + 表格后的 jpg)的 docx 上传 → 正文 2 个 ![](/uploads/fde/docx/...); 文件在 UPLOAD_DIR 下; GET 200 且 sha256 一致
//   ④ 老文档(正文里没图)「重新解析」→ 图片补齐; 再点: 不改正文、不写新文件(幂等)
//   ⑤ 图片不影响功能解析: 带图 / 不带图 两份同内容 docx 解析出的功能条数一样
//   另: 预检 / 被拒的上传不落图片; 非 docx / 原件不在 → 409; 无权 404; 已作废 409
// 自建项目 + 账号(B083 前缀), after 里全删(含图片目录与原件)
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import prisma from '../../src/lib/prisma.js'
import { UPLOAD_DIR } from '../../src/lib/storage.js'
import { stripImages, docxImageDir } from '../../src/services/docxMarkdown.js'
import { makeDocx, TINY_PNG, TINY_JPG } from '../helpers/reqdoc-fixtures.js'
import { api, createTestUser, uniqName, BASE, TIMELINE } from './helpers.js'

const R = '/api/fde/requirement-docs'
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex')
const IMG_RE = /!\[[^\]]*\]\((\/uploads\/[^)]+)\)/g

async function postForm(token, url, fields, file) {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v))
  if (file) fd.append('file', new Blob([file.buffer]), file.name)
  const r = await fetch(`${BASE}${url}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd })
  const d = await r.json()
  return { status: r.status, code: d.code, error: d.error, message: d.message, data: d.data }
}

const salt = () => crypto.randomBytes(6).toString('hex')
const FN_TABLE = [
  ['编号', '功能名称', '说明', '交互要求', '验收标准', '优先级'],
  ['F-01', '装箱登记', '登记装箱', '点「登记」弹窗, 填完点保存, 成功提示', '能登记', 'P0'],
  ['F-02', '装箱查询', '按单号查', '输入单号点查询, 列表刷新', '能查到', 'P1'],
  ['F-03', '装箱导出', '导出 Excel', '点导出, 浏览器下载文件', '能导出', 'P1']
]
const blocks = (title, withImages) => [
  { h1: title }, { p: `B083 背景 ${salt()}` },
  ...(withImages ? [{ img: { data: TINY_PNG, ext: 'png', alt: '业务流程图' } }] : []),
  { h2: '四、功能清单' }, { table: FN_TABLE },
  ...(withImages ? [{ img: { data: TINY_JPG, ext: 'jpg' } }] : []),
  { p: '以上。' }
]

describe('0.8.3 docx 图片显示', () => {
  let PM, OUT, P, CUSTOMER
  const dirs = new Set()   // UPLOAD_DIR 下要清的图片目录
  const keys = new Set()   // 原件 key(after 里从库读)

  before(async () => {
    ;[PM, OUT] = await Promise.all([
      createTestUser('MANAGER', { name: uniqName('B083 负责人') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B083 局外人') })
    ])
    CUSTOMER = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(CUSTOMER, '库里至少要有一个客户')
    P = await prisma.project.create({
      data: { code: `B083-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('B083 项目'), customerId: CUSTOMER.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
  })

  after(async () => {
    if (!P) return
    const docs = await prisma.requirementDoc.findMany({ where: { projectId: P.id }, select: { id: true, originalFile: true } })
    const ids = docs.map(d => d.id)
    for (const d of docs) if (d.originalFile) keys.add(d.originalFile)
    for (const k of keys) fs.rmSync(path.join(UPLOAD_DIR, k), { force: true })
    for (const d of dirs) fs.rmSync(path.join(UPLOAD_DIR, d), { recursive: true, force: true })
    await prisma.auditLog.deleteMany({ where: { resourceType: 'requirement_doc', resourceId: { in: ids } } })
    await prisma.task.deleteMany({ where: { requirementDocId: { in: ids } } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: ids } } })
    await prisma.requirementDoc.deleteMany({ where: { id: { in: ids } } })
    await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    for (const u of [PM, OUT].filter(Boolean)) await u.cleanup()
  })

  const upload = async (buf, title) => {
    dirs.add(docxImageDir(buf))
    const r = await postForm(PM.token, R, { ...TIMELINE, projectId: P.id, title }, { buffer: buf, name: `${title}.docx` })
    assert.equal(r.status, 200, r.message)
    const d = await api(PM.token).get(`${R}/${r.data.id}`)
    return d.data
  }

  let withImg   // 带图文档详情
  let plainCount

  test('② 上传带 2 张图的 docx → 正文 2 个 ![](/uploads/fde/docx/...); 文件落盘; GET 200 + sha256 一致', async () => {
    const buf = await makeDocx(blocks(uniqName('B083 带图'), true))
    withImg = await upload(buf, uniqName('B083 带图'))
    const srcs = [...withImg.contentMd.matchAll(IMG_RE)].map(m => m[1])
    const dir = docxImageDir(buf)
    assert.deepEqual(srcs, [`/uploads/${dir}/img-1.png`, `/uploads/${dir}/img-2.jpg`])
    assert.ok(!withImg.contentMd.includes('data:'), '正文里不放 data URI')
    assert.match(withImg.contentMd, /\| F-03 \|[^\n]*\n\n!\[\]\([^)]*img-2\.jpg\)/, 'jpg 紧跟表格之后单独成段')
    for (const [src, want] of [[srcs[0], TINY_PNG], [srcs[1], TINY_JPG]]) {
      const onDisk = path.join(UPLOAD_DIR, src.replace(/^\/uploads\//, ''))
      assert.ok(fs.existsSync(onDisk), `${onDisk} 存在`)
      assert.equal(sha(fs.readFileSync(onDisk)), sha(want))
      const r = await fetch(`${BASE}${src}`)
      assert.equal(r.status, 200, src)
      const got = Buffer.from(await r.arrayBuffer())
      assert.equal(sha(got), sha(want), `${src} 内容一致`)
      console.log(`ℹ ${src} sha256=${sha(got)}`)
    }
  })

  test('⑤ 功能解析不受图片影响: 带图 / 不带图 同内容 docx 拆出的功能条数相同(3)', async () => {
    const plain = await upload(await makeDocx(blocks(uniqName('B083 无图'), false)), uniqName('B083 无图'))
    const a = await api(PM.token).post(`${R}/${withImg.id}/extract`, {})
    const b = await api(PM.token).post(`${R}/${plain.id}/extract`, {})
    assert.equal(a.code, 0, a.message)
    assert.equal(b.code, 0, b.message)
    plainCount = b.data.items.length
    assert.equal(a.data.items.length, plainCount)
    assert.equal(plainCount, 3)
    assert.deepEqual(a.data.items.map(i => [i.itemNo, i.name, i.interaction]), b.data.items.map(i => [i.itemNo, i.name, i.interaction]))
    assert.ok(a.data.items.every(i => !/!\[/.test(JSON.stringify(i))), '功能字段里没有图片')
    console.log(`ℹ 功能条数: 带图 ${a.data.items.length} / 无图 ${plainCount}`)
  })

  test('④ 老文档(正文无图)点「重新解析」→ 图片补齐; 再点不改正文、不写新文件(幂等)', async () => {
    const buf = await makeDocx(blocks(uniqName('B083 老文档'), true))
    const doc = await upload(buf, uniqName('B083 老文档'))
    // 模拟 0.8.2 及以前上传的: 正文里图片被丢了
    const oldMd = stripImages(doc.contentMd).replace(/\n{3,}/g, '\n\n')
    await prisma.requirementDoc.update({ where: { id: BigInt(doc.id) }, data: { contentMd: oldMd } })
    const dir = path.join(UPLOAD_DIR, docxImageDir(buf))
    fs.rmSync(dir, { recursive: true, force: true })   // 老文档当年也没存图片

    const r1 = await api(PM.token).post(`${R}/${doc.id}/reparse-docx`, {})
    assert.equal(r1.code, 0, r1.message)
    assert.equal(r1.data.changed, true)
    assert.equal(r1.data.added, 2)
    assert.equal(r1.data.images, 2)
    assert.equal(r1.data.written, 2)
    assert.equal(r1.data.contentMd, doc.contentMd, '补图后 = 新上传的转换结果')
    const files1 = fs.readdirSync(dir).sort()
    assert.deepEqual(files1, ['img-1.png', 'img-2.jpg'])
    const mt = fs.statSync(path.join(dir, 'img-1.png')).mtimeMs

    const r2 = await api(PM.token).post(`${R}/${doc.id}/reparse-docx`, {})
    assert.equal(r2.code, 0, r2.message)
    assert.deepEqual([r2.data.changed, r2.data.added, r2.data.written, r2.data.reused], [false, 0, 0, 2])
    assert.deepEqual(fs.readdirSync(dir).sort(), files1, '不产生重复文件')
    assert.equal(fs.statSync(path.join(dir, 'img-1.png')).mtimeMs, mt)
    const fresh = await api(PM.token).get(`${R}/${doc.id}`)
    assert.equal(fresh.data.contentMd, doc.contentMd)
    assert.equal(fresh.data.status, doc.status, '状态不变')
    assert.equal(fresh.data.version, doc.version, '版本不变')
    const audits = await prisma.auditLog.count({ where: { resourceType: 'requirement_doc', resourceId: BigInt(doc.id), action: 'REQDOC_REPARSE_DOCX' } })
    assert.equal(audits, 1, '只有真有变化的那次记 audit')
  })

  test('重新解析的边界: md 文档 / 原件不在 → 409 DOCX_SOURCE_MISSING; 局外人 404; 已作废 409', async () => {
    const md = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P.id), title: uniqName('B083 md'), contentMd: '# x\n\n正文', docType: 'MD' })
    assert.equal(md.code, 0, md.message)
    const a = await api(PM.token).post(`${R}/${md.data.id}/reparse-docx`, {})
    assert.equal(a.status, 409)
    assert.equal(a.raw.error, 'DOCX_SOURCE_MISSING')

    const doc = await upload(await makeDocx(blocks(uniqName('B083 丢原件'), true)), uniqName('B083 丢原件'))
    const row = await prisma.requirementDoc.findUnique({ where: { id: BigInt(doc.id) } })
    const out = await api(OUT.token).post(`${R}/${doc.id}/reparse-docx`, {})
    assert.equal(out.status, 404, '不在项目里的人看不到')
    fs.rmSync(path.join(UPLOAD_DIR, row.originalFile), { force: true })
    const b = await api(PM.token).post(`${R}/${doc.id}/reparse-docx`, {})
    assert.equal(b.status, 409)
    assert.equal(b.raw.error, 'DOCX_SOURCE_MISSING')
    assert.match(b.message, /原件已不在/)

    await prisma.requirementDoc.update({ where: { id: BigInt(doc.id) }, data: { status: 'VOIDED' } })
    const c = await api(PM.token).post(`${R}/${doc.id}/reparse-docx`, {})
    assert.equal(c.status, 409)
    assert.equal(c.raw.error, 'DOC_VOIDED')
  })

  test('预检 / 被拒的上传不落图片文件', async () => {
    const buf = await makeDocx(blocks(uniqName('B083 预检'), true))
    dirs.add(docxImageDir(buf))
    const v = await postForm(PM.token, `${R}/validate`, { projectId: P.id }, { buffer: buf, name: 'B083 预检.docx' })
    assert.equal(v.status, 200, v.message)
    assert.equal(v.data.blocked, false)
    assert.ok(!fs.existsSync(path.join(UPLOAD_DIR, docxImageDir(buf))), '预检不落盘')

    const bad = await makeDocx([{ h1: uniqName('B083 没功能') }, { p: salt() }, { img: { data: TINY_PNG, ext: 'png' } }])
    dirs.add(docxImageDir(bad))
    const r = await postForm(PM.token, R, { ...TIMELINE, projectId: P.id }, { buffer: bad, name: 'B083 没功能.docx' })
    assert.equal(r.status, 422)
    assert.ok(!fs.existsSync(path.join(UPLOAD_DIR, docxImageDir(bad))), '校验不过不落盘')
  })
})
