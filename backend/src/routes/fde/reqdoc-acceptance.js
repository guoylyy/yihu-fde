// 0.8.7 需求文档验收(老板 2026-12-25): 自动生成验收清单 → 客户 / 项目负责人签字 → 签字件传回来 → 标记验收
//   POST /api/fde/requirement-docs/:id/acceptance-checklist/ticket   换 2 分钟短票(新窗口打开打印视图 / <a download> 下 Excel 用, 浏览器带不了 Authorization 头)
//   GET  /api/fde/requirement-docs/:id/acceptance-checklist?format=xlsx|html   生成验收清单(默认 xlsx); Bearer 或 ?ticket=
//   POST /api/fde/requirement-docs/:id/acceptance-file               multipart 单文件(字段 file), 存 requirement_doc_attachment kind=ACCEPTANCE
//        白名单 pdf / jpg / jpeg / png / docx / xlsx(≤20MB) + 0.8.22 视频 mp4 / mov / webm(≤200MB, 看文件头); 超限 422 ATTACHMENT_TOO_LARGE
//        0.8.22 需求文档标「已上线」前必须至少有 1 份(requirement-docs.js exec-status → 422 DOC_ACCEPTANCE_FILE_REQUIRED)
//   POST /api/fde/requirement-docs/:id/accept  {accepted, note?}      标记 / 取消验收(ADMIN / 本项目负责人); 没有签字件 → 409 ACCEPTANCE_FILE_REQUIRED
// 可见性沿用附件口径(reqdoc-attachments.js accessDoc): 不存在 / 已删 → 404, 项目不在数据范围 → 403; 已作废 → 409(只读: 签字件仍可下载)
// 签字件的列表 / 下载 / 删除复用 0.8.2 附件接口(GET /:id/attachments 带 kind; /api/fde/attachments/:aid/...)
//   0.8.22 下载 GET /api/fde/attachments/:aid/download 只认 Bearer 或短票(视频票 30 分钟), 支持单段 Range → 206(<video> 拖动)
// 挂在 requirement-docs 路由之前(index.js), 自己做鉴权: 打印视图要认 ?ticket=, 不能先过 requirement-docs 的 internalAuth
import express from 'express'
import multer from 'multer'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import prisma from '../../lib/prisma.js'
import { internalAuth, requirePermission, hasPermission, signToken, verifyToken } from '../../lib/auth.js'
import { decodeOriginalName, sanitizeFilename, putPrivateFile, removePrivateFile } from '../../lib/storage.js'
import { logInternalAction } from '../../lib/audit.js'
import { getBrand } from '../../config/brand.js'
import { DocError, sendDocError } from '../../services/requirementDocs.js'
import { attachmentKey, attachmentView, mimeOf, contentDisposition } from '../../services/reqdocAttachments.js'
import {
  ACCEPTANCE_UPLOAD_MAX_BYTES, ACCEPTANCE_MAX_COUNT, ACCEPTANCE_EXTS, checkAcceptanceMeta, sniffAcceptance, acceptanceMaxBytes,
  canAccept, canUploadAcceptance, acceptanceView, buildChecklist, renderChecklistXlsx, renderChecklistHtml,
  checklistFilename, XLSX_TYPE
} from '../../services/reqdocAcceptance.js'
import { accessDoc, userNames, viewerOf, sha256File } from './reqdoc-attachments.js'

const TICKET_TTL_SECONDS = 120

/** 文件开头 16 字节(视频内容嗅探用) */
async function readHead(file, n = 16) {
  const fh = await fs.promises.open(file, 'r')
  try {
    const buf = Buffer.alloc(n)
    const { bytesRead } = await fh.read(buf, 0, n, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}
const NOTE_MAX = 500
const uid = req => BigInt(req.user.userId ?? req.user.id)

function wrap(name, fn) {
  return async (req, res) => {
    try {
      await fn(req, res)
    } catch (e) {
      if (e instanceof DocError) return sendDocError(res, e)
      console.error(`[fde/reqdoc-acceptance ${name}]`, e)
      res.status(500).json({ code: 9001, message: e.message })
    }
  }
}

function assertWritable(doc, what) {
  if (doc.status === 'VOIDED') throw new DocError('DOC_VOIDED', `这份需求文档已作废：验收区只读，不能再${what}`)
}

const router = express.Router()

// ---------------- 验收清单 ----------------

/** 打印视图 / Excel 下载认 Bearer, 也认 ?ticket=(只对这一份文档有效) */
function checklistAuth(req, res, next) {
  const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : null
  if (!ticket) return internalAuth(req, res, next)
  const p = verifyToken(ticket)
  if (!p || p.type !== 'checklist_ticket' || String(p.docId) !== String(req.params.id) || !p.user) {
    return res.status(401).json({ code: 1002, message: '链接无效或已过期，请回到需求文档页面重新打开' })
  }
  req.user = { ...p.user }
  if (req.user.id == null && req.user.userId != null) req.user.id = req.user.userId
  next()
}

router.post('/:id/acceptance-checklist/ticket', internalAuth, requirePermission('project.view'), wrap('ticket', async (req, res) => {
  const { doc } = await accessDoc(req.user, req.params.id)
  if (doc.status === 'VOIDED') throw new DocError('DOC_VOIDED', '这份需求文档已作废，不再生成验收清单')
  const { iat, exp, ...user } = req.user
  const ticket = encodeURIComponent(signToken({ type: 'checklist_ticket', docId: String(doc.id), user }, `${TICKET_TTL_SECONDS}s`))
  const base = `/api/fde/requirement-docs/${doc.id}/acceptance-checklist`
  res.json({ code: 0, data: { xlsxUrl: `${base}?format=xlsx&ticket=${ticket}`, htmlUrl: `${base}?format=html&ticket=${ticket}`, expiresIn: TICKET_TTL_SECONDS } })
}))

router.get('/:id/acceptance-checklist', checklistAuth, requirePermission('project.view'), wrap('checklist', async (req, res) => {
  const format = String(req.query.format || 'xlsx').toLowerCase()
  if (!['xlsx', 'html'].includes(format)) throw new DocError('VALIDATION', 'format 只能是 xlsx 或 html')
  const { doc } = await accessDoc(req.user, req.params.id)
  if (doc.status === 'VOIDED') throw new DocError('DOC_VOIDED', '这份需求文档已作废，不再生成验收清单')
  const [project, tasks, me] = await Promise.all([
    prisma.project.findUnique({ where: { id: doc.projectId }, select: { code: true, name: true, customer: { select: { name: true } } } }),
    prisma.task.findMany({
      where: { requirementDocId: doc.id, deletedAt: null },
      select: { id: true, docItemNo: true, title: true, description: true, interactionRequirement: true, acceptanceCriteria: true }
    }),
    prisma.user.findUnique({ where: { id: uid(req) }, select: { name: true, username: true } })
  ])
  const data = buildChecklist({
    doc, project: project || {}, customerName: project?.customer?.name || null, tasks,
    exporterName: me?.name || me?.username || '', brandName: getBrand().platformName
  })
  await logInternalAction(req, 'REQDOC_CHECKLIST_EXPORT', {
    resourceType: 'requirement_doc', resourceId: doc.id,
    details: { docNo: doc.docNo, format, functionCount: data.functionCount }
  })
  res.setHeader('Cache-Control', 'private, no-store')
  if (format === 'html') {
    const nonce = crypto.randomBytes(12).toString('base64')
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    return res.send(renderChecklistHtml(data, { nonce }))
  }
  const buf = await renderChecklistXlsx(data)
  res.setHeader('Content-Type', XLSX_TYPE)
  res.setHeader('Content-Length', String(buf.length))
  res.setHeader('Content-Disposition', contentDisposition(checklistFilename(data, 'xlsx'), 'attachment'))
  res.send(buf)
}))

// ---------------- 签字件上传 ----------------
const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(os.tmpdir(), 'fde-uploads'),
    filename: (req, file, cb) => cb(null, `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${sanitizeFilename(file.originalname)}`)
  }),
  limits: { fileSize: ACCEPTANCE_UPLOAD_MAX_BYTES, files: 2 },   // 0.8.22 视频 ≤200MB; 文档 / 图片 ≤20MB 落盘后再判
  fileFilter: (req, file, cb) => {
    file.originalname = decodeOriginalName(file.originalname)
    req.acceptanceCurrent = file.originalname
    if (!['file', 'files'].includes(file.fieldname)) return cb(null, false)
    const bad = checkAcceptanceMeta({ name: file.originalname })
    if (bad) { req.acceptanceRejected = bad; return cb(null, false) }
    cb(null, true)
  }
})

function receiveFile(req, res, next) {
  upload.any()(req, res, (err) => {
    if (!err) return next()
    if (err.code === 'LIMIT_FILE_SIZE') {
      const name = req.acceptanceCurrent || '文件'
      const bad = checkAcceptanceMeta({ name, size: Math.max(Number(req.headers['content-length']) || 0, acceptanceMaxBytes(name) + 1) })
      return sendDocError(res, new DocError('ATTACHMENT_TOO_LARGE', bad.message, { rejected: [bad] }))
    }
    if (err.code === 'LIMIT_FILE_COUNT') return sendDocError(res, new DocError('VALIDATION', '一次只传一份签字件'))
    sendDocError(res, new DocError('VALIDATION', `上传失败: ${err.message}`))
  })
}

router.post('/:id/acceptance-file', internalAuth, requirePermission('project.view'), receiveFile, wrap('upload', async (req, res) => {
  const files = (req.files || []).filter(f => ['file', 'files'].includes(f.fieldname))
  let storedKey = null
  try {
    const { doc, managerId } = await accessDoc(req.user, req.params.id)
    const viewer = viewerOf(req, managerId)
    if (!canUploadAcceptance({ ...viewer, canManageDocs: hasPermission(req.user, 'milestone.manage') })) {
      throw new DocError('FORBIDDEN', '只有管理员、项目负责人或有文档审批权的项目经理能上传签字件')
    }
    assertWritable(doc, '上传签字件')
    if (req.acceptanceRejected) throw new DocError('ATTACHMENT_TYPE', req.acceptanceRejected.message, { rejected: [req.acceptanceRejected] })
    if (!files.length) throw new DocError('VALIDATION', '没收到文件（multipart 字段名 file）')
    if (files.length > 1) throw new DocError('VALIDATION', '一次只传一份签字件')
    const f = files[0]
    const bad = checkAcceptanceMeta({ name: f.originalname, size: f.size })
    if (bad) throw new DocError(bad.error, bad.message, { rejected: [bad] })
    const fake = sniffAcceptance(f.originalname, await readHead(f.path))
    if (fake) throw new DocError(fake.error, fake.message, { rejected: [fake] })

    const fileName = f.originalname.slice(0, 255)
    const sha256 = await sha256File(f.path)
    storedKey = attachmentKey(doc.id, sha256, sanitizeFilename(fileName), Date.now())
    await putPrivateFile(storedKey, f.path)

    const created = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM requirement_doc WHERE id = ${doc.id} FOR UPDATE`
      const fresh = await tx.requirementDoc.findUnique({ where: { id: doc.id }, select: { status: true, deletedAt: true } })
      if (!fresh || fresh.deletedAt) throw new DocError('NOT_FOUND', '需求文档不存在或已删除')
      assertWritable(fresh, '上传签字件')
      const existing = await tx.requirementDocAttachment.findMany({ where: { docId: doc.id, deletedAt: null, kind: 'ACCEPTANCE' }, select: { fileName: true, sha256: true } })
      const dup = existing.find(a => a.sha256 === sha256)
      if (dup) throw new DocError('ATTACHMENT_DUPLICATE', `「${fileName}」和已有签字件「${dup.fileName}」是同一个文件（内容完全相同），不用重复上传`, { rejected: [{ fileName, sameAs: dup.fileName }] })
      if (existing.length >= ACCEPTANCE_MAX_COUNT) throw new DocError('TOO_MANY_ATTACHMENTS', `每份需求文档最多 ${ACCEPTANCE_MAX_COUNT} 份签字件，已经满了；先删掉不用的再传`, { max: ACCEPTANCE_MAX_COUNT })
      return tx.requirementDocAttachment.create({
        data: { docId: doc.id, kind: 'ACCEPTANCE', fileName, mime: mimeOf(fileName), sizeBytes: f.size, sha256, storageKey: storedKey, uploadedBy: uid(req) }
      })
    })
    storedKey = null // 已入库

    await logInternalAction(req, 'REQDOC_ACCEPTANCE_UPLOAD', {
      resourceType: 'requirement_doc', resourceId: doc.id,
      details: { docNo: doc.docNo, attachmentId: String(created.id), fileName: created.fileName, sizeBytes: created.sizeBytes, sha256: created.sha256 }
    })
    const names = await userNames([uid(req)])
    const total = await prisma.requirementDocAttachment.count({ where: { docId: doc.id, deletedAt: null, kind: 'ACCEPTANCE' } })
    res.json({ code: 0, data: { ...attachmentView(created, { names, viewer }), total, exts: ACCEPTANCE_EXTS } })
  } finally {
    for (const f of req.files || []) fs.promises.unlink(f.path).catch(() => {})
    if (storedKey) await removePrivateFile(storedKey)
  }
}))

// ---------------- 标记 / 取消验收 ----------------
router.post('/:id/accept', internalAuth, requirePermission('project.view'), wrap('accept', async (req, res) => {
  const { doc, managerId } = await accessDoc(req.user, req.params.id)
  if (!canAccept(viewerOf(req, managerId))) throw new DocError('FORBIDDEN', '只有管理员或本项目负责人能标记 / 取消验收')
  const body = req.body || {}
  if (typeof body.accepted !== 'boolean') throw new DocError('VALIDATION', 'accepted 必填(true 标记验收通过 / false 取消验收)')
  const note = body.note == null ? null : String(body.note).trim().slice(0, NOTE_MAX) || null
  assertWritable(doc, body.accepted ? '标记验收' : '取消验收')

  const out = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM requirement_doc WHERE id = ${doc.id} FOR UPDATE`
    const fresh = await tx.requirementDoc.findUnique({ where: { id: doc.id } })
    if (!fresh || fresh.deletedAt) throw new DocError('NOT_FOUND', '需求文档不存在或已删除')
    assertWritable(fresh, body.accepted ? '标记验收' : '取消验收')
    const files = await tx.requirementDocAttachment.findMany({ where: { docId: doc.id, kind: 'ACCEPTANCE', deletedAt: null }, select: { id: true, fileName: true } })
    if (body.accepted) {
      if (!files.length) throw new DocError('ACCEPTANCE_FILE_REQUIRED', '还没有签字件：先把签好字的验收清单传上来，再标记验收通过')
      if (fresh.acceptedAt) return { doc: fresh, changed: false, files }
      return { doc: await tx.requirementDoc.update({ where: { id: doc.id }, data: { acceptedAt: new Date(), acceptedBy: uid(req) } }), changed: true, files, before: fresh }
    }
    if (!fresh.acceptedAt) return { doc: fresh, changed: false, files }
    return { doc: await tx.requirementDoc.update({ where: { id: doc.id }, data: { acceptedAt: null, acceptedBy: null } }), changed: true, files, before: fresh }
  })

  if (out.changed) {
    await logInternalAction(req, body.accepted ? 'REQDOC_ACCEPT' : 'REQDOC_UNACCEPT', {
      resourceType: 'requirement_doc', resourceId: doc.id,
      details: {
        docNo: doc.docNo, note,
        acceptanceFiles: out.files.map(f => ({ id: String(f.id), fileName: f.fileName })),
        ...(body.accepted ? {} : { acceptedAtBefore: out.before.acceptedAt, acceptedByBefore: out.before.acceptedBy != null ? String(out.before.acceptedBy) : null })
      }
    })
  }
  const names = await userNames([out.doc.acceptedBy])
  res.json({ code: 0, data: { id: doc.id, ...acceptanceView(out.doc, names), changed: out.changed, acceptanceCount: out.files.length } })
}))

export default router
