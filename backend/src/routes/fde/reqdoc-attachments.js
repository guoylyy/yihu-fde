// 0.8.2 需求文档辅助附件(html / pdf / excel 等)
//   POST   /api/fde/requirement-docs/:id/attachments   multipart, 字段 files(可多个; file 也认), 全部合格才入库
//   GET    /api/fde/requirement-docs/:id/attachments   列表(已删不列) + 上限 / 白名单 / 当前用户能否上传
//   POST   /api/fde/attachments/:aid/ticket             换一个 2 分钟有效的下载地址(新窗口预览 / <a download> 用, 浏览器带不了 Authorization 头)
//   GET    /api/fde/attachments/:aid/download           鉴权下载(Bearer 或 ?ticket=); pdf / html inline, 其余 attachment
//   DELETE /api/fde/attachments/:aid                    软删(上传人 / ADMIN / 项目负责人)
// 规则: 看不到这份文档(项目不在数据范围) → 403; 文档 / 附件不存在或已删 → 404; 已作废文档可看可下载, 不能上传 / 删除(409 DOC_VOIDED)
// 文件存 UPLOAD_DIR/private/ 下, /uploads 静态托管对 private/ 一律 404(index.js); html 下载带 CSP sandbox, 脚本跑在不透明源里读不到登录态
import express from 'express'
import multer from 'multer'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import prisma from '../../lib/prisma.js'
import { internalAuth, requirePermission, hasPermission, buildScopeWhere, signToken, verifyToken } from '../../lib/auth.js'
import { buildScopedWhere } from '../../lib/scopedQuery.js'
import { decodeOriginalName, sanitizeFilename, putPrivateFile, privateFilePath, removePrivateFile } from '../../lib/storage.js'
import { logInternalAction } from '../../lib/audit.js'
import { DocError, sendDocError } from '../../services/requirementDocs.js'
import {
  ATTACHMENT_MAX_BYTES, ATTACHMENT_MAX_COUNT, ATTACHMENT_EXTS, INLINE_EXTS,
  checkAttachmentMeta, countIssue, duplicateIssues, canDeleteAttachment, attachmentsWritable,
  attachmentKey, attachmentView, mimeOf, dispositionOf, contentDisposition, isVideoName
} from '../../services/reqdocAttachments.js'
import { parseRange } from '../../services/taskAcceptance.js'   // 0.8.22 单段 Range 解析(与功能验收材料同口径)
import {
  ACCEPTANCE_EXTS, ACCEPTANCE_MAX_BYTES, ACCEPTANCE_VIDEO_MAX_BYTES, ACCEPTANCE_VIDEO_EXTS, ACCEPTANCE_MAX_COUNT, canAccept, canUploadAcceptance, acceptanceWritable
} from '../../services/reqdocAcceptance.js'

const TICKET_TTL_SECONDS = 120
const VIDEO_TICKET_TTL_SECONDS = 30 * 60   // 0.8.22 视频在新窗口里边播边拖(每次拖动都是带同一张票的 Range 请求), 2 分钟不够

function toBigInt(v) {
  try { const b = BigInt(String(v)); return b > 0n ? b : null } catch { return null }
}
const uid = req => BigInt(req.user.userId ?? req.user.id)

function wrap(name, fn) {
  return async (req, res) => {
    try {
      await fn(req, res)
    } catch (e) {
      if (e instanceof DocError) return sendDocError(res, e)
      console.error(`[fde/reqdoc-attachments ${name}]`, e)
      res.status(500).json({ code: 9001, message: e.message })
    }
  }
}

/** 文档 + 项目负责人; 不存在 / 已删 → 404, 项目不在当前用户数据范围 → 403(0.8.7 验收接口共用) */
export async function accessDoc(user, docIdRaw) {
  const id = toBigInt(docIdRaw)
  const doc = id ? await prisma.requirementDoc.findFirst({ where: { id, deletedAt: null } }) : null
  if (!doc) throw new DocError('NOT_FOUND', '需求文档不存在或已删除')
  const project = await prisma.project.findFirst({ where: { id: doc.projectId, deletedAt: null }, select: { id: true, managerId: true } })
  if (!project) throw new DocError('NOT_FOUND', '需求文档所在项目不存在或已删除')
  const scope = await buildScopeWhere(user, 'project')
  const visible = await prisma.project.findFirst({ where: buildScopedWhere({ id: project.id }, scope), select: { id: true } })
  if (!visible) throw new DocError('FORBIDDEN', '你没有这份需求文档所在项目的权限，看不了它的附件')
  return { doc, managerId: project.managerId }
}

/** 附件 + 所属文档的访问校验; 附件不存在 / 已删 → 404 */
async function accessAttachment(user, aidRaw) {
  const id = toBigInt(aidRaw)
  const att = id ? await prisma.requirementDocAttachment.findFirst({ where: { id, deletedAt: null } }) : null
  if (!att) throw new DocError('NOT_FOUND', '附件不存在或已删除')
  const { doc, managerId } = await accessDoc(user, att.docId)
  return { att, doc, managerId }
}

export async function userNames(ids) {
  const list = [...new Set(ids.filter(v => v != null).map(String))]
  if (!list.length) return new Map()
  const users = await prisma.user.findMany({ where: { id: { in: list.map(BigInt) } }, select: { id: true, name: true, username: true } })
  return new Map(users.map(u => [String(u.id), u.name || u.username]))
}

export const viewerOf = (req, managerId) => ({ userId: uid(req), role: req.user.role, managerId })

// ---------------- 上传 ----------------
const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(os.tmpdir(), 'fde-uploads'),
    filename: (req, file, cb) => cb(null, `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${sanitizeFilename(file.originalname)}`)
  }),
  // files 多给 1: 超过上限也让请求读完, 由业务给 422 TOO_MANY_ATTACHMENTS(带明确文案), 而不是 multer 的笼统报错
  limits: { fileSize: ATTACHMENT_MAX_BYTES, files: ATTACHMENT_MAX_COUNT + 1 },
  fileFilter: (req, file, cb) => {
    file.originalname = decodeOriginalName(file.originalname)
    req.attachmentCurrent = file.originalname // 超大时 multer 只说 LIMIT_FILE_SIZE, 靠它知道是哪个文件
    if (!['files', 'file'].includes(file.fieldname)) return cb(null, false)
    const bad = checkAttachmentMeta({ name: file.originalname })
    if (bad) {
      ;(req.attachmentRejected ||= []).push(bad)
      return cb(null, false)
    }
    cb(null, true)
  }
})

function receiveFiles(req, res, next) {
  upload.any()(req, res, (err) => {
    if (!err) return next()
    if (err.code === 'LIMIT_FILE_SIZE') {
      const name = req.attachmentCurrent || '文件'
      const size = Math.max(Number(req.headers['content-length']) || 0, ATTACHMENT_MAX_BYTES + 1)
      const bad = checkAttachmentMeta({ name, size })
      return sendDocError(res, new DocError('ATTACHMENT_TOO_LARGE', bad.message, { rejected: [bad] }))
    }
    if (err.code === 'LIMIT_FILE_COUNT') {
      return sendDocError(res, new DocError('TOO_MANY_ATTACHMENTS', `一次最多传 ${ATTACHMENT_MAX_COUNT} 个附件`, { max: ATTACHMENT_MAX_COUNT }))
    }
    sendDocError(res, new DocError('VALIDATION', `上传失败: ${err.message}`))
  })
}

export function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256')
    fs.createReadStream(file).on('error', reject).on('data', d => h.update(d)).on('end', () => resolve(h.digest('hex')))
  })
}

export const docAttachmentsRouter = express.Router({ mergeParams: true })

docAttachmentsRouter.get('/', requirePermission('project.view'), wrap('list', async (req, res) => {
  const { doc, managerId } = await accessDoc(req.user, req.params.id)
  const rows = await prisma.requirementDocAttachment.findMany({
    where: { docId: doc.id, deletedAt: null },
    orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }]
  })
  const names = await userNames(rows.map(r => r.uploadedBy))
  const viewer = viewerOf(req, managerId)
  const writable = attachmentsWritable(doc)
  res.json({
    code: 0,
    data: {
      // 0.8.7 kind: FILE 辅助附件 / ACCEPTANCE 签字验收件(前端分两区显示; max / exts / canUpload 说的是辅助附件)
      list: rows.map(a => ({ ...attachmentView(a, { names, viewer }), canDelete: writable && canDeleteAttachment(a, viewer) })),
      total: rows.length,
      fileCount: rows.filter(a => a.kind !== 'ACCEPTANCE').length,
      acceptanceCount: rows.filter(a => a.kind === 'ACCEPTANCE').length,
      max: ATTACHMENT_MAX_COUNT, maxBytes: ATTACHMENT_MAX_BYTES, exts: ATTACHMENT_EXTS, inlineExts: INLINE_EXTS,
      canUpload: writable && hasPermission(req.user, 'task.create'),
      acceptance: {
        max: ACCEPTANCE_MAX_COUNT, maxBytes: ACCEPTANCE_MAX_BYTES, exts: ACCEPTANCE_EXTS,
        videoExts: ACCEPTANCE_VIDEO_EXTS, videoMaxBytes: ACCEPTANCE_VIDEO_MAX_BYTES,   // 0.8.22 视频
        canUpload: acceptanceWritable(doc) && canUploadAcceptance({ ...viewer, canManageDocs: hasPermission(req.user, 'milestone.manage') }),
        canAccept: acceptanceWritable(doc) && canAccept(viewer),
        accepted: !!doc.acceptedAt, acceptedAt: doc.acceptedAt || null
      },
      docStatus: doc.status
    }
  })
}))

docAttachmentsRouter.post('/', requirePermission('task.create'), receiveFiles, wrap('upload', async (req, res) => {
  const files = (req.files || []).filter(f => ['files', 'file'].includes(f.fieldname))
  const stored = []
  try {
    const { doc, managerId } = await accessDoc(req.user, req.params.id)
    if (doc.status === 'VOIDED') throw new DocError('DOC_VOIDED', '这份需求文档已作废：附件只能查看，不能再上传')

    const rejected = req.attachmentRejected || []
    if (rejected.length) {
      const msg = rejected.length === 1 ? rejected[0].message : `${rejected.length} 个文件类型不支持：${rejected.map(r => `「${r.fileName}」`).join('、')}。附件只收 ${ATTACHMENT_EXTS.join(' / ')}`
      throw new DocError('ATTACHMENT_TYPE', msg, { rejected })
    }
    if (!files.length) throw new DocError('VALIDATION', '没收到文件（multipart 字段名 files，可一次传多个）')
    for (const f of files) {
      const bad = checkAttachmentMeta({ name: f.originalname, size: f.size })
      if (bad) throw new DocError(bad.error, bad.message, { rejected: [bad] })
    }

    const incoming = await Promise.all(files.map(async f => ({ file: f, fileName: f.originalname.slice(0, 255), sha256: await sha256File(f.path) })))
    const now = Date.now()
    // 先落存储(私有目录), 入库失败再删掉
    for (const [i, x] of incoming.entries()) {
      x.key = attachmentKey(doc.id, x.sha256, sanitizeFilename(x.fileName), now + i)
      await putPrivateFile(x.key, x.file.path)
      stored.push(x.key)
    }

    const created = await prisma.$transaction(async tx => {
      // 锁住文档行: 并发上传时数量 / 去重判断不被穿透
      await tx.$queryRaw`SELECT id FROM requirement_doc WHERE id = ${doc.id} FOR UPDATE`
      const fresh = await tx.requirementDoc.findUnique({ where: { id: doc.id }, select: { status: true, deletedAt: true } })
      if (!fresh || fresh.deletedAt) throw new DocError('NOT_FOUND', '需求文档不存在或已删除')
      if (fresh.status === 'VOIDED') throw new DocError('DOC_VOIDED', '这份需求文档已作废：附件只能查看，不能再上传')
      const existing = await tx.requirementDocAttachment.findMany({ where: { docId: doc.id, deletedAt: null, kind: 'FILE' }, select: { fileName: true, sha256: true } })
      const dups = duplicateIssues(incoming, existing)
      if (dups.length) {
        const msg = dups.length === 1 ? dups[0].message : `${dups.length} 个文件重复：${dups.map(d => `「${d.fileName}」`).join('、')}（内容和已有附件完全相同）`
        throw new DocError('ATTACHMENT_DUPLICATE', msg, { rejected: dups })
      }
      const tooMany = countIssue(existing.length, incoming.length)
      if (tooMany) throw new DocError('TOO_MANY_ATTACHMENTS', tooMany, { max: ATTACHMENT_MAX_COUNT, existing: existing.length, adding: incoming.length })
      const out = []
      for (const x of incoming) {
        out.push(await tx.requirementDocAttachment.create({
          data: { docId: doc.id, kind: 'FILE', fileName: x.fileName, mime: mimeOf(x.fileName), sizeBytes: x.file.size, sha256: x.sha256, storageKey: x.key, uploadedBy: uid(req) }
        }))
      }
      return out
    })
    stored.length = 0 // 已入库, 不再回滚文件

    await logInternalAction(req, 'REQDOC_ATTACHMENT_UPLOAD', {
      resourceType: 'requirement_doc', resourceId: doc.id,
      details: { docNo: doc.docNo, attachments: created.map(a => ({ id: String(a.id), fileName: a.fileName, sizeBytes: a.sizeBytes, sha256: a.sha256 })) }
    })
    const names = await userNames([uid(req)])
    const viewer = viewerOf(req, managerId)
    const total = await prisma.requirementDocAttachment.count({ where: { docId: doc.id, deletedAt: null, kind: 'FILE' } })
    res.json({ code: 0, data: { list: created.map(a => attachmentView(a, { names, viewer })), total } })
  } finally {
    for (const f of req.files || []) fs.promises.unlink(f.path).catch(() => {})
    for (const key of stored) await removePrivateFile(key)
  }
}))

// ---------------- 下载 / 删除 ----------------
export const attachmentsRouter = express.Router()

/** 下载接口认 Bearer, 也认 ?ticket=(POST /:aid/ticket 换来的 2 分钟短票, 只对这一个附件有效) */
function downloadAuth(req, res, next) {
  const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : null
  if (!ticket) return internalAuth(req, res, next)
  const p = verifyToken(ticket)
  if (!p || p.type !== 'attachment_ticket' || String(p.aid) !== String(req.params.aid) || !p.user) {
    return res.status(401).json({ code: 1002, message: '下载链接无效或已过期，请回到页面重新点开' })
  }
  req.user = { ...p.user }
  if (req.user.id == null && req.user.userId != null) req.user.id = req.user.userId
  next()
}

attachmentsRouter.post('/:aid/ticket', internalAuth, requirePermission('project.view'), wrap('ticket', async (req, res) => {
  const { att } = await accessAttachment(req.user, req.params.aid)
  const { iat, exp, ...user } = req.user
  const ttl = isVideoName(att.fileName) ? VIDEO_TICKET_TTL_SECONDS : TICKET_TTL_SECONDS
  const ticket = signToken({ type: 'attachment_ticket', aid: String(att.id), user }, `${ttl}s`)
  res.json({
    code: 0,
    data: {
      url: `/api/fde/attachments/${att.id}/download?ticket=${encodeURIComponent(ticket)}`,
      expiresIn: ttl, preview: dispositionOf(att.fileName) === 'inline', fileName: att.fileName
    }
  })
}))

attachmentsRouter.get('/:aid/download', downloadAuth, requirePermission('project.view'), wrap('download', async (req, res) => {
  const { att } = await accessAttachment(req.user, req.params.aid)
  let file
  try { file = privateFilePath(att.storageKey) } catch { throw new DocError('NOT_FOUND', '附件文件不存在') }
  const stat = await fs.promises.stat(file).catch(() => null)
  if (!stat) throw new DocError('NOT_FOUND', '附件文件已丢失，请联系上传人重新上传')
  // 下载方式只看扩展名(pdf / html / 视频 → inline 新窗口预览); 内容是用户传的, 一律 sandbox + nosniff, 不进缓存
  res.setHeader('Content-Type', mimeOf(att.fileName))
  res.setHeader('Content-Disposition', contentDisposition(att.fileName))
  res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-popups allow-forms allow-modals allow-downloads')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Attachment-Sha256', att.sha256)
  res.setHeader('Accept-Ranges', 'bytes')
  // 0.8.22 单段 Range → 206(视频拖动); 越界 416; 没有 / 不认识 / 多段 → 整个文件 200
  const range = parseRange(req.headers.range, stat.size)
  if (range === 'UNSATISFIABLE') {
    res.setHeader('Content-Range', `bytes */${stat.size}`)
    return res.status(416).end()
  }
  if (range) {
    res.status(206)
    res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${stat.size}`)
    res.setHeader('Content-Length', String(range.end - range.start + 1))
    return fs.createReadStream(file, { start: range.start, end: range.end }).on('error', () => res.destroy()).pipe(res)
  }
  res.setHeader('Content-Length', String(stat.size))
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res)
}))

attachmentsRouter.delete('/:aid', internalAuth, requirePermission('project.view'), wrap('delete', async (req, res) => {
  const { att, doc, managerId } = await accessAttachment(req.user, req.params.aid)
  if (!canDeleteAttachment(att, viewerOf(req, managerId))) throw new DocError('FORBIDDEN', '只有上传人本人、管理员或项目负责人能删除这个附件')
  if (doc.status === 'VOIDED') throw new DocError('DOC_VOIDED', '这份需求文档已作废：附件只能查看，不能删除')
  const now = new Date()
  const r = await prisma.$transaction(async tx => {
    // 0.8.7 已验收的文档至少留一份签字件: 删最后一份 → 409(先取消验收再删); 锁文档行, 与「标记验收」/「标记上线」互斥
    // 0.8.22 已上线的文档同理(上线的前提是有验收材料): 删最后一份 → 409(先撤回上线再删)
    if (att.kind === 'ACCEPTANCE') {
      await tx.$queryRaw`SELECT id FROM requirement_doc WHERE id = ${doc.id} FOR UPDATE`
      const fresh = await tx.requirementDoc.findUnique({ where: { id: doc.id }, select: { acceptedAt: true, execStatus: true } })
      const left = await tx.requirementDocAttachment.count({ where: { docId: doc.id, kind: 'ACCEPTANCE', deletedAt: null, id: { not: att.id } } })
      if (fresh?.acceptedAt && left === 0) throw new DocError('ACCEPTANCE_FILE_REQUIRED', '这份需求文档已验收，至少要保留一份签字件；确实要删，先「取消验收」')
      if (fresh?.execStatus === 'LAUNCHED' && left === 0) throw new DocError('ACCEPTANCE_FILE_REQUIRED', '这份需求文档已上线，至少要保留一份验收材料；确实要删，先「撤回上线」')
    }
    return tx.requirementDocAttachment.updateMany({ where: { id: att.id, deletedAt: null }, data: { deletedAt: now, deletedBy: uid(req) } })
  })
  if (!r.count) throw new DocError('NOT_FOUND', '附件不存在或已删除')
  await logInternalAction(req, 'REQDOC_ATTACHMENT_DELETE', {
    resourceType: 'requirement_doc', resourceId: doc.id,
    details: { docNo: doc.docNo, attachmentId: String(att.id), kind: att.kind, fileName: att.fileName, sha256: att.sha256 }
  })
  res.json({ code: 0, data: { id: att.id, deleted: true, deletedAt: now } })
}))
