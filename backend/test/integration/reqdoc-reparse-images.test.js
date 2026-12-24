// 0.8.4 已上传的 Word 文档「重新解析（补图）」POST /requirement-docs/:id/reparse-images
//   ② 已批准、带 8 个功能的老 docx(正文无图)→ reparse-images → 正文出图; 功能仍 8 条、状态仍 APPROVED、版本不变、审批记录条数不变、评论 / 标注不动
//   ③ 幂等: 再调一次 → 图片文件数不变、md 不变、不写 audit
//   ⑤ 越权: 非 ADMIN 且非项目负责人 → 403; 项目负责人可以; 局外人 404
//   另: 已批准文档走老的 reparse-docx → 409 DOC_NOT_EDITABLE; 已作废 409 DOC_VOIDED; 已删除 409 DOC_DELETED; md 文档 409 DOCX_SOURCE_MISSING
// 自建项目 + 账号(B084 前缀), after 里全删(含图片目录与原件)
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import prisma from '../../src/lib/prisma.js'
import { UPLOAD_DIR } from '../../src/lib/storage.js'
import { stripImages, docxImageDir } from '../../src/services/docxMarkdown.js'
import { makeDocx, TINY_JPG } from '../helpers/reqdoc-fixtures.js'
import { api, createTestUser, uniqName, BASE, TIMELINE } from './helpers.js'

const R = '/api/fde/requirement-docs'
const IMG_RE = /!\[[^\]]*\]\((\/uploads\/[^)]+)\)/g
const refs = md => [...String(md || '').matchAll(IMG_RE)].map(m => m[1])
const salt = () => crypto.randomBytes(6).toString('hex')

/** 1×1 纯色 PNG(颜色不同 → 内容不同, 不会被按内容去重合并) */
function colorPng(r, g, b) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0)
    return Buffer.concat([len, td, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2   // 8 bit RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.from([0, r, g, b]))), chunk('IEND', Buffer.alloc(0))
  ])
}

async function postForm(token, url, fields, file) {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v))
  if (file) fd.append('file', new Blob([file.buffer]), file.name)
  const r = await fetch(`${BASE}${url}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd })
  const d = await r.json()
  return { status: r.status, code: d.code, error: d.error, message: d.message, data: d.data }
}

const FN_TABLE = [
  ['编号', '功能名称', '说明', '交互要求', '验收标准', '优先级'],
  ...Array.from({ length: 8 }, (_, i) => [`F-0${i + 1}`, `B084 功能${i + 1}`, `说明${i + 1}`, `点「按钮${i + 1}」弹窗, 填完点保存, 成功提示`, `能完成${i + 1}`, i < 3 ? 'P0' : 'P1'])
]
/** 3 张图: 背景后一张 png、功能表后一张 jpg、结尾一张 png */
const blocks = title => [
  { h1: title }, { p: `B084 背景 ${salt()}` },
  { img: { data: colorPng(200, 30, 30), ext: 'png', alt: '业务流程图' } },
  { h2: '四、功能清单' }, { table: FN_TABLE },
  { img: { data: TINY_JPG, ext: 'jpg' } },
  { p: '附: 界面原型' },
  { img: { data: colorPng(30, 30, 200), ext: 'png', alt: '原型' } },
  { p: '以上。' }
]

describe('0.8.4 已批准 Word 文档 重新解析（补图）', () => {
  let ADMIN, PM, PM2, ENG, OUT, P, CUSTOMER
  const dirs = new Set()
  const keys = new Set()

  before(async () => {
    ;[ADMIN, PM, PM2, ENG, OUT] = await Promise.all([
      createTestUser('ADMIN', { name: uniqName('B084 管理员') }),
      createTestUser('MANAGER', { name: uniqName('B084 负责人') }),
      createTestUser('MANAGER', { name: uniqName('B084 别的经理') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B084 工程师') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B084 局外人') })
    ])
    CUSTOMER = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(CUSTOMER, '库里至少要有一个客户')
    P = await prisma.project.create({
      data: { code: `B084-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('B084 项目'), customerId: CUSTOMER.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
    await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(PM2.id), roleInProject: 'PM' } })
    await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(ENG.id), roleInProject: 'DEV' } })
  })

  after(async () => {
    if (!P) return
    const docs = await prisma.requirementDoc.findMany({ where: { projectId: P.id }, select: { id: true, originalFile: true } })
    const ids = docs.map(d => d.id)
    for (const d of docs) if (d.originalFile) keys.add(d.originalFile)
    for (const k of keys) fs.rmSync(path.join(UPLOAD_DIR, k), { force: true })
    for (const d of dirs) fs.rmSync(path.join(UPLOAD_DIR, d), { recursive: true, force: true })
    await prisma.auditLog.deleteMany({ where: { resourceType: 'requirement_doc', resourceId: { in: ids } } })
    await prisma.docAnnotation.deleteMany({ where: { docId: { in: ids } } })
    await prisma.docComment.deleteMany({ where: { docId: { in: ids } } })
    const taskIds = (await prisma.task.findMany({ where: { requirementDocId: { in: ids } }, select: { id: true } })).map(t => t.id)
    await prisma.auditLog.deleteMany({ where: { resourceType: 'task', resourceId: { in: taskIds } } }).catch(() => {})
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: ids } } })
    await prisma.requirementDoc.deleteMany({ where: { id: { in: ids } } })
    await prisma.projectMember.deleteMany({ where: { projectId: P.id } })
    await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    for (const u of [ADMIN, PM, PM2, ENG, OUT].filter(Boolean)) await u.cleanup()
  })

  /** 上传带图 docx → 模拟 0.8.2 及以前(正文无图、图片没落盘)→ 拆 8 个功能 → 提交 → 负责人批准 */
  async function approvedOldDocx(label) {
    const title = uniqName(`B084 ${label}`)
    const buf = await makeDocx(blocks(title))
    dirs.add(docxImageDir(buf))
    const up = await postForm(PM.token, R, { ...TIMELINE, projectId: P.id, title }, { buffer: buf, name: `${title}.docx` })
    assert.equal(up.status, 200, up.message)
    const id = up.data.id
    const fresh = (await api(PM.token).get(`${R}/${id}`)).data
    const withImages = fresh.contentMd
    const oldMd = stripImages(withImages).replace(/\n{3,}/g, '\n\n')
    await prisma.requirementDoc.update({ where: { id: BigInt(id) }, data: { contentMd: oldMd } })
    fs.rmSync(path.join(UPLOAD_DIR, docxImageDir(buf)), { recursive: true, force: true })
    const ex = await api(PM.token).post(`${R}/${id}/extract`, {})
    assert.equal(ex.status, 200, ex.message)
    assert.equal(ex.data.items.length, 8)
    const cf = await api(PM.token).post(`${R}/${id}/functions/confirm`, { items: ex.data.items })
    assert.equal(cf.status, 200, cf.message)
    assert.equal(cf.data.created, 8)
    assert.equal((await api(PM.token).post(`${R}/${id}/submit`)).status, 200)
    const ap = await api(PM.token).post(`${R}/${id}/approve`, { comment: 'B084 批准' })
    assert.equal(ap.status, 200, ap.message)
    return { id, buf, withImages, oldMd }
  }

  const snapshot = async id => {
    const docId = BigInt(id)
    const doc = await prisma.requirementDoc.findUnique({ where: { id: docId } })
    const tasks = await prisma.task.findMany({ where: { requirementDocId: docId, deletedAt: null }, orderBy: { id: 'asc' } })
    return {
      status: doc.status, version: doc.version, contentMd: doc.contentMd,
      functions: tasks.length,
      tasks: tasks.map(t => [String(t.id), t.title, t.status, t.description, t.interactionRequirement, t.updatedAt.toISOString()]),
      approvals: await prisma.docApproval.count({ where: { docId } }),
      comments: (await prisma.docComment.findMany({ where: { docId }, orderBy: { id: 'asc' } })).map(c => JSON.stringify([String(c.id), c.body, c.anchorType, c.anchorRef, c.anchorQuote, c.resolvedAt])),
      annotations: (await prisma.docAnnotation.findMany({ where: { docId }, orderBy: { id: 'asc' } })).map(a => JSON.stringify([String(a.id), a.quote, a.startOffset, a.endOffset, a.anchorRef]))
    }
  }

  let D   // ② 那份文档

  test('② 已批准 + 8 功能的老 docx → reparse-images(ADMIN) → 正文出 3 图; 功能 8 / APPROVED / 版本 / 审批条数 / 评论 / 标注都不变', async () => {
    D = await approvedOldDocx('已批准老文档')
    const docId = BigInt(D.id)
    // 已有评论 + 标注(不能被动)
    await prisma.docComment.create({ data: { docId, docVersion: 1, anchorType: 'LINE', anchorRef: '3', anchorQuote: 'B084 背景', authorId: BigInt(PM.id), body: 'B084 评论' } })
    await prisma.docAnnotation.create({ data: { docId, docVersion: 1, anchorRef: '3', quote: 'B084 背景', startOffset: 5, endOffset: 12, authorId: BigInt(PM.id) } })
    const before = await snapshot(D.id)
    assert.equal(before.status, 'APPROVED')
    assert.equal(before.functions, 8)
    assert.equal(refs(before.contentMd).length, 0, '旧逻辑正文无图')

    const r = await api(ADMIN.token).post(`${R}/${D.id}/reparse-images`, {})
    assert.equal(r.status, 200, r.message)
    assert.deepEqual([r.data.changed, r.data.added, r.data.images, r.data.written, r.data.imageRefsBefore, r.data.imageRefs], [true, 3, 3, 3, 0, 3])
    assert.equal(r.data.contentMd, D.withImages, '补图后 = 新逻辑上传的转换结果')

    const after = await snapshot(D.id)
    assert.equal(refs(after.contentMd).length, 3)
    assert.equal(stripImages(after.contentMd).replace(/\n{3,}/g, '\n\n'), D.oldMd, '文字一字不改')
    for (const k of ['status', 'version', 'functions', 'tasks', 'approvals', 'comments', 'annotations']) assert.deepEqual(after[k], before[k], `${k} 不变`)
    for (const src of refs(after.contentMd)) {
      const res = await fetch(`${BASE}${src}`)
      assert.equal(res.status, 200, src)
    }
    const audit = await prisma.auditLog.findFirst({ where: { resourceType: 'requirement_doc', resourceId: docId, action: 'REQDOC_REPARSE_IMAGES' } })
    assert.ok(audit, '写了 audit REQDOC_REPARSE_IMAGES')
    console.log(`ℹ ② 图片引用 ${before.contentMd.length ? refs(before.contentMd).length : 0} → ${refs(after.contentMd).length}; 功能 ${before.functions} → ${after.functions}; 状态 ${before.status} → ${after.status}; 审批记录 ${before.approvals} → ${after.approvals}; 评论 ${before.comments.length} → ${after.comments.length}; 标注 ${before.annotations.length} → ${after.annotations.length}`)
  })

  test('③ 幂等: 再调一次(项目负责人)→ changed=false、图片文件数不变、md 不变、不再写 audit', async () => {
    const dir = path.join(UPLOAD_DIR, docxImageDir(D.buf))
    const files = fs.readdirSync(dir).sort()
    const mtimes = files.map(f => fs.statSync(path.join(dir, f)).mtimeMs)
    const md = (await snapshot(D.id)).contentMd
    const r = await api(PM.token).post(`${R}/${D.id}/reparse-images`, {})
    assert.equal(r.status, 200, r.message)
    assert.deepEqual([r.data.changed, r.data.added, r.data.written, r.data.reused, r.data.imageRefs], [false, 0, 0, 3, 3])
    assert.deepEqual(fs.readdirSync(dir).sort(), files, '不产生重复图片文件')
    assert.deepEqual(files.map(f => fs.statSync(path.join(dir, f)).mtimeMs), mtimes, '文件没被重写')
    assert.equal((await snapshot(D.id)).contentMd, md, 'md 不变')
    const n = await prisma.auditLog.count({ where: { resourceType: 'requirement_doc', resourceId: BigInt(D.id), action: 'REQDOC_REPARSE_IMAGES' } })
    assert.equal(n, 1, '没变化不写 audit')
    console.log(`ℹ ③ 图片文件 ${files.length} 个: ${files.join(', ')}`)
  })

  test('⑤ 越权: 项目里的工程师 / 非负责人经理 → 403; 局外人 404; 已批准文档走老 reparse-docx → 409', async () => {
    for (const who of [ENG, PM2]) {
      const r = await api(who.token).post(`${R}/${D.id}/reparse-images`, {})
      assert.equal(r.status, 403, `${who.name}: ${r.message}`)
      assert.equal(r.raw.error, 'FORBIDDEN')
    }
    const out = await api(OUT.token).post(`${R}/${D.id}/reparse-images`, {})
    assert.equal(out.status, 404)
    const old = await api(PM.token).post(`${R}/${D.id}/reparse-docx`, {})
    assert.equal(old.status, 409)
    assert.equal(old.raw.error, 'DOC_NOT_EDITABLE')
    assert.match(old.message, /重新解析（补图）/)
  })

  test('边界: md 文档 → 409 DOCX_SOURCE_MISSING; 已作废 → 409 DOC_VOIDED; 已删除 → 409 DOC_DELETED', async () => {
    const md = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P.id), title: uniqName('B084 md'), contentMd: '# x\n\n正文', docType: 'MD' })
    assert.equal(md.code, 0, md.message)
    const a = await api(ADMIN.token).post(`${R}/${md.data.id}/reparse-images`, {})
    assert.equal(a.status, 409)
    assert.equal(a.raw.error, 'DOCX_SOURCE_MISSING')

    const v = await approvedOldDocx('作废')
    await prisma.requirementDoc.update({ where: { id: BigInt(v.id) }, data: { status: 'VOIDED' } })
    const b = await api(ADMIN.token).post(`${R}/${v.id}/reparse-images`, {})
    assert.equal(b.status, 409)
    assert.equal(b.raw.error, 'DOC_VOIDED')

    await prisma.requirementDoc.update({ where: { id: BigInt(v.id) }, data: { status: 'APPROVED', deletedAt: new Date(), deletedBy: BigInt(ADMIN.id) } })
    const c = await api(ADMIN.token).post(`${R}/${v.id}/reparse-images`, {})
    assert.equal(c.status, 409)
    assert.equal(c.raw.error, 'DOC_DELETED')
    assert.equal(c.code, 8351)
    const still = await prisma.requirementDoc.findUnique({ where: { id: BigInt(v.id) } })
    assert.equal(refs(still.contentMd).length, 0, '被拒时正文没动')
  })
})
