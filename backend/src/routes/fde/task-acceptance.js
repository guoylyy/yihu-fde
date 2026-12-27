// 0.8.21 功能(task)的验收材料 —— 图片 / 视频验收证据, 软删保留
//   POST   /api/fde/tasks/:id/acceptance-files   multipart, 字段 files(file 也认), 一次 ≤10 个; 整批原子(任一不合格整批不入库)
//   GET    /api/fde/tasks/:id/acceptance-files   列表(已删不列) + 上限 / 白名单 / 当前用户能否上传 + 30 分钟短票(列表里每条 url 已带上)
//   GET    /api/fde/acceptance-files/:aid        内联查看 / 播放(Bearer 或 ?ticket=); 支持单段 Range → 206, <video> 可拖动
//   DELETE /api/fde/acceptance-files/:aid        软删(上传人 / 项目负责人 / ADMIN); 已验收功能的最后一份 → 409 ACCEPTANCE_EVIDENCE_LAST
// 可见性: 功能不存在 / 已删 → 404; 功能所在项目不在当前用户数据范围 → 403(非成员)
// 上传权限: ADMIN / 经理(MANAGER) / 项目负责人 / 功能负责人, 其余 403
// 文件存 UPLOAD_DIR/private/task-acceptance/<taskId>/<sha256 前 16 位>.<ext>; /uploads 静态托管对 private/ 一律 404(index.js)
import express from 'express'
import multer from 'multer'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import prisma from '../../lib/prisma.js'
import { internalAuth, requirePermission, buildScopeWhere, signToken, verifyToken } from '../../lib/auth.js'
import { buildScopedWhere } from '../../lib/scopedQuery.js'
import { decodeOriginalName, sanitizeFilename, putPrivateFile, privateFilePath, removePrivateFile } from '../../lib/storage.js'
import { logInternalAction } from '../../lib/audit.js'
import { DocError, sendDocError } from '../../services/requirementDocs.js'
import {
  VIDEO_MAX_BYTES, IMAGE_MAX_BYTES, PER_REQUEST_MAX, PER_TASK_MAX, EVIDENCE_EXTS,
  typeOf, extOf, checkEvidenceMeta, sniffIssue, countIssue, duplicateIssues,
  canUploadEvidence, canDeleteEvidence, evidenceKey, evidenceView, inlineDisposition, parseRange
} from '../../services/taskAcceptance.js'
import { userNames, sha256File } from './reqdoc-attachments.js'

export const TICKET_TTL_SECONDS = 30 * 60   // 列表页开着看图 / 拖视频, 30 分钟内不用重新换票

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
      console.error(`[fde/task-acceptance ${name}]`, e)
      if (!res.headersSent) res.status(500).json({ code: 9001, message: e.message })
    }
  }
}

/** 功能 + 项目负责人 + 功能负责人的 userId; 不存在 / 已删 → 404, 项目不在数据范围 → 403 */
export async function accessTask(user, taskIdRaw) {
  const id = toBigInt(taskIdRaw)
  const task = id ? await prisma.task.findFirst({ where: { id, deletedAt: null }, select: { id: true, title: true, status: true, projectId: true, assigneeId: true } }) : null
  if (!task) throw new DocError('NOT_FOUND', '功能不存在或已删除')
  const project = await prisma.project.findFirst({ where: { id: task.projectId, deletedAt: null }, select: { id: true, managerId: true } })
  if (!project) throw new DocError('NOT_FOUND', '功能所在项目不存在或已删除')
  const scope = await buildScopeWhere(user, 'project')
  const visible = await prisma.project.findFirst({ where: buildScopedWhere({ id: project.id }, scope), select: { id: true } })
  if (!visible) throw new DocError('FORBIDDEN', '你不是这个功能所在项目的成员，看不了也传不了它的验收材料')
  const eng = task.assigneeId ? await prisma.engineer.findUnique({ where: { id: task.assigneeId }, select: { userId: true } }) : null
  return { task, managerId: project.managerId, assigneeUserId: eng?.userId ?? null }
}

const viewerOf = (req, { managerId, assigneeUserId }) => ({ userId: uid(req), role: req.user.role, managerId, assigneeUserId })

function issueTicket(req, taskId) {
  const { iat, exp, ...user } = req.user
  return signToken({ type: 'task_evidence_ticket', taskId: String(taskId), user }, `${TICKET_TTL_SECONDS}s`)
}

// ---------------- 上传 ----------------
const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(os.tmpdir(), 'fde-uploads'),
    filename: (req, file, cb) => cb(null, `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${sanitizeFilename(file.originalname)}`)
  }),
  // 单个上限取视频的 200 MB; 图片的 10 MB 收完再按类型判。files 多给 1: 超了让业务给 422 TOO_MANY_FILES(带明确文案)
  limits: { fileSize: VIDEO_MAX_BYTES, files: PER_REQUEST_MAX + 1 },
  fileFilter: (req, file, cb) => {
    file.originalname = decodeOriginalName(file.originalname)
    req.evidenceCurrent = file.originalname // 超大时 multer 只说 LIMIT_FILE_SIZE, 靠它知道是哪个文件
    if (!['files', 'file'].includes(file.fieldname)) return cb(null, false)
    const t = typeOf(file.originalname)
    if (!t) {
      ;(req.evidenceRejected ||= []).push(checkEvidenceMeta({ name: file.originalname }))
      return cb(null, false)
    }
    cb(null, true)
  }
})

function receiveFiles(req, res, next) {
  upload.any()(req, res, (err) => {
    if (!err) return next()
    for (const f of req.files || []) fs.promises.unlink(f.path).catch(() => {})
    if (err.code === 'LIMIT_FILE_SIZE') {
      const name = req.evidenceCurrent || '文件'
      const bad = checkEvidenceMeta({ name, size: VIDEO_MAX_BYTES + 1 })
      return sendDocError(res, new DocError('ACCEPTANCE_FILE_TOO_LARGE', bad?.message || `「${name}」太大了`, { rejected: [bad] }))
    }
    if (err.code === 'LIMIT_FILE_COUNT') {
      return sendDocError(res, new DocError('TOO_MANY_FILES', `一次最多传 ${PER_REQUEST_MAX} 个验收材料`, { max: PER_REQUEST_MAX, scope: 'REQUEST' }))
    }
    sendDocError(res, new DocError('VALIDATION', `上传失败: ${err.message}`))
  })
}

async function readHead(file, n = 32) {
  const fh = await fs.promises.open(file, 'r')
  try {
    const buf = Buffer.alloc(n)
    const { bytesRead } = await fh.read(buf, 0, n, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}

const exists = p => fs.promises.access(p).then(() => true, () => false)

export const taskAcceptanceRouter = express.Router({ mergeParams: true })

taskAcceptanceRouter.get('/', internalAuth, requirePermission('task.view'), wrap('list', async (req, res) => {
  const ctx = await accessTask(req.user, req.params.id)
  const rows = await prisma.taskAcceptanceFile.findMany({
    where: { taskId: ctx.task.id, deletedAt: null },
    orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }]
  })
  const names = await userNames(rows.map(r => r.uploadedBy))
  const viewer = viewerOf(req, ctx)
  const ticket = issueTicket(req, ctx.task.id)
  res.json({
    code: 0,
    data: {
      list: rows.map(f => evidenceView(f, { names, viewer, ticket })),
      total: rows.length,
      imageCount: rows.filter(r => r.kind === 'IMAGE').length,
      videoCount: rows.filter(r => r.kind === 'VIDEO').length,
      max: PER_TASK_MAX, perRequest: PER_REQUEST_MAX, imageMaxBytes: IMAGE_MAX_BYTES, videoMaxBytes: VIDEO_MAX_BYTES, exts: EVIDENCE_EXTS,
      canUpload: canUploadEvidence(viewer),
      taskStatus: ctx.task.status,
      ticketExpiresIn: TICKET_TTL_SECONDS
    }
  })
}))

taskAcceptanceRouter.post('/', internalAuth, requirePermission('task.view'), receiveFiles, wrap('upload', async (req, res) => {
  const files = (req.files || []).filter(f => ['files', 'file'].includes(f.fieldname))
  const stored = []
  try {
    const ctx = await accessTask(req.user, req.params.id)
    const viewer = viewerOf(req, ctx)
    if (!canUploadEvidence(viewer)) throw new DocError('FORBIDDEN', '只有功能负责人、项目负责人、经理或管理员能上传验收材料')

    const rejected = [...(req.evidenceRejected || [])]
    if (files.length + rejected.length > PER_REQUEST_MAX) {
      throw new DocError('TOO_MANY_FILES', `一次最多传 ${PER_REQUEST_MAX} 个验收材料（本次 ${files.length + rejected.length} 个）`, { max: PER_REQUEST_MAX, scope: 'REQUEST' })
    }
    if (!files.length && !rejected.length) throw new DocError('VALIDATION', '没收到文件（multipart 字段名 files，可一次传多个）')
    // 大小 / 内容嗅探(类型不对的在 fileFilter 里已经记下)
    for (const f of files) {
      const bad = checkEvidenceMeta({ name: f.originalname, size: f.size }) || sniffIssue(f.originalname, await readHead(f.path))
      if (bad) rejected.push(bad)
    }
    if (rejected.length) {
      const kind = rejected.every(r => r.error === 'ACCEPTANCE_FILE_TOO_LARGE') ? 'ACCEPTANCE_FILE_TOO_LARGE' : (rejected.find(r => r.error === 'ACCEPTANCE_FILE_TYPE') ? 'ACCEPTANCE_FILE_TYPE' : rejected[0].error)
      const msg = rejected.length === 1 ? rejected[0].message : `${rejected.length} 个文件不能作为验收材料（整批都没有上传）：${rejected.map(r => r.message).join('；')}`
      throw new DocError(kind, msg, { rejected, uploaded: 0 })
    }

    const incoming = await Promise.all(files.map(async f => {
      const t = typeOf(f.originalname)
      return { file: f, fileName: f.originalname.slice(0, 255), sha256: await sha256File(f.path), kind: t.kind, mime: t.mime, ext: extOf(f.originalname) }
    }))
    // 本次内部重复(同一个文件选了两次)先挡掉
    const selfDup = duplicateIssues(incoming, [])
    if (selfDup.length) throw new DocError('ACCEPTANCE_FILE_DUPLICATE', selfDup.map(d => `「${d.fileName}」这次选了两遍`).join('；'), { rejected: selfDup, uploaded: 0 })

    // 先落存储(私有目录, 按 sha256 命名); 入库失败只删这次新落的文件(同内容的旧文件可能属于已软删的记录, 不能动)
    for (const x of incoming) {
      x.key = evidenceKey(ctx.task.id, x.sha256, x.ext)
      if (await exists(privateFilePath(x.key))) continue
      await putPrivateFile(x.key, x.file.path)
      stored.push(x.key)
    }

    const created = await prisma.$transaction(async tx => {
      // 锁住功能行: 并发上传时数量 / 去重判断不被穿透(与进入 VERIFIED 的检查互斥)
      await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${ctx.task.id} FOR UPDATE`
      const existing = await tx.taskAcceptanceFile.findMany({ where: { taskId: ctx.task.id, deletedAt: null }, orderBy: { id: 'asc' } })
      const dups = duplicateIssues(incoming, existing)
      if (dups.length) {
        const first = existing.find(e => String(e.id) === String(dups[0].existingId))
        const names = await userNames(first ? [first.uploadedBy] : [])
        const msg = dups.length === 1 ? dups[0].message : `${dups.length} 个文件已经传过：${dups.map(d => `「${d.fileName}」`).join('、')}（内容和已有验收材料完全相同）`
        throw new DocError('ACCEPTANCE_FILE_DUPLICATE', msg, {
          rejected: dups.map(({ existingId, ...d }) => ({ ...d, existingId: existingId != null ? String(existingId) : null })),
          existing: first ? evidenceView(first, { names, viewer }) : null,
          uploaded: 0
        })
      }
      const tooMany = countIssue(existing.length, incoming.length)
      if (tooMany) throw new DocError('TOO_MANY_FILES', tooMany, { max: PER_TASK_MAX, existing: existing.length, adding: incoming.length, scope: 'TASK', uploaded: 0 })
      const out = []
      for (const x of incoming) {
        out.push(await tx.taskAcceptanceFile.create({
          data: { taskId: ctx.task.id, kind: x.kind, fileName: x.fileName, mime: x.mime, sizeBytes: BigInt(x.file.size), sha256: x.sha256, storageKey: x.key, uploadedBy: uid(req) }
        }))
      }
      return out
    })
    stored.length = 0 // 已入库, 不再回滚文件

    await logInternalAction(req, 'TASK_ACCEPTANCE_UPLOAD', {
      resourceType: 'task', resourceId: ctx.task.id,
      details: { title: ctx.task.title, files: created.map(f => ({ id: String(f.id), kind: f.kind, fileName: f.fileName, sizeBytes: Number(f.sizeBytes), sha256: f.sha256 })) }
    })
    const names = await userNames([uid(req)])
    const ticket = issueTicket(req, ctx.task.id)
    const total = await prisma.taskAcceptanceFile.count({ where: { taskId: ctx.task.id, deletedAt: null } })
    res.json({ code: 0, data: { list: created.map(f => evidenceView(f, { names, viewer, ticket })), uploaded: created.length, total } })
  } finally {
    for (const f of req.files || []) fs.promises.unlink(f.path).catch(() => {})
    for (const key of stored) await removePrivateFile(key)
  }
}))

// ---------------- 查看 / 播放 / 删除 ----------------
export const acceptanceFilesRouter = express.Router()

/** 认 Bearer, 也认 ?ticket=(列表接口给的 30 分钟短票, 只对同一个功能的材料有效) */
function fileAuth(req, res, next) {
  const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : null
  if (!ticket) return internalAuth(req, res, next)
  const p = verifyToken(ticket)
  if (!p || p.type !== 'task_evidence_ticket' || !p.taskId || !p.user) {
    return res.status(401).json({ code: 1002, message: '查看链接无效或已过期，请重新打开功能详情' })
  }
  req.user = { ...p.user }
  req.ticketTaskId = String(p.taskId)
  if (req.user.id == null && req.user.userId != null) req.user.id = req.user.userId
  next()
}

async function accessFile(req, aidRaw) {
  const id = toBigInt(aidRaw)
  const file = id ? await prisma.taskAcceptanceFile.findFirst({ where: { id, deletedAt: null } }) : null
  if (!file) throw new DocError('NOT_FOUND', '验收材料不存在或已删除')
  if (req.ticketTaskId && req.ticketTaskId !== String(file.taskId)) throw new DocError('NOT_FOUND', '验收材料不存在或已删除')
  const ctx = await accessTask(req.user, file.taskId)
  return { file, ...ctx }
}

acceptanceFilesRouter.get('/:aid', fileAuth, requirePermission('task.view'), wrap('view', async (req, res) => {
  const { file } = await accessFile(req, req.params.aid)
  let abs
  try { abs = privateFilePath(file.storageKey) } catch { throw new DocError('NOT_FOUND', '验收材料文件不存在') }
  const stat = await fs.promises.stat(abs).catch(() => null)
  if (!stat) throw new DocError('NOT_FOUND', '验收材料文件已丢失，请联系上传人重新上传')
  const size = stat.size
  res.setHeader('Content-Type', file.mime)
  res.setHeader('Accept-Ranges', 'bytes')
  res.setHeader('Content-Disposition', inlineDisposition(file.fileName))
  res.setHeader('Content-Security-Policy', 'sandbox')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'private, max-age=600')
  res.setHeader('X-Acceptance-Sha256', file.sha256)
  const range = parseRange(req.headers.range, size)
  if (range === 'UNSATISFIABLE') {
    res.setHeader('Content-Range', `bytes */${size}`)
    return res.status(416).end()
  }
  if (range) {
    res.status(206)
    res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
    res.setHeader('Content-Length', String(range.end - range.start + 1))
    if (req.method === 'HEAD') return res.end()
    return fs.createReadStream(abs, { start: range.start, end: range.end }).on('error', () => res.destroy()).pipe(res)
  }
  res.setHeader('Content-Length', String(size))
  if (req.method === 'HEAD') return res.end()
  fs.createReadStream(abs).on('error', () => res.destroy()).pipe(res)
}))

acceptanceFilesRouter.delete('/:aid', internalAuth, requirePermission('task.view'), wrap('delete', async (req, res) => {
  const { file, task, managerId, assigneeUserId } = await accessFile(req, req.params.aid)
  if (!canDeleteEvidence(file, viewerOf(req, { managerId, assigneeUserId }))) throw new DocError('FORBIDDEN', '只有上传人本人、项目负责人或管理员能删除这份验收材料')
  const now = new Date()
  const r = await prisma.$transaction(async tx => {
    // 已验收的功能至少留一份证据: 删最后一份 → 409(先把状态退回再删); 锁功能行, 与「标记验收」互斥
    await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${task.id} FOR UPDATE`
    const fresh = await tx.task.findUnique({ where: { id: task.id }, select: { status: true } })
    if (fresh?.status === 'VERIFIED') {
      const left = await tx.taskAcceptanceFile.count({ where: { taskId: task.id, deletedAt: null, id: { not: file.id } } })
      if (left === 0) throw new DocError('ACCEPTANCE_EVIDENCE_LAST', '这条功能已验收，至少要保留一份验收材料；确实要删，先把状态退回「生产完成」')
    }
    return tx.taskAcceptanceFile.updateMany({ where: { id: file.id, deletedAt: null }, data: { deletedAt: now, deletedBy: uid(req) } })
  })
  if (!r.count) throw new DocError('NOT_FOUND', '验收材料不存在或已删除')
  await logInternalAction(req, 'TASK_ACCEPTANCE_DELETE', {
    resourceType: 'task', resourceId: task.id,
    details: { title: task.title, fileId: String(file.id), kind: file.kind, fileName: file.fileName, sha256: file.sha256 }
  })
  const total = await prisma.taskAcceptanceFile.count({ where: { taskId: task.id, deletedAt: null } })
  res.json({ code: 0, data: { id: file.id, deleted: true, deletedAt: now, total } })
}))

// ---------------- 给 tasks.js 用: 计数 / 进入 VERIFIED 的证据校验 ----------------

/** 未删验收材料条数: taskIds → Map<String(taskId), n> */
export async function evidenceCounts(taskIds, db = prisma) {
  const ids = [...new Set((taskIds || []).filter(v => v != null).map(String))]
  if (!ids.length) return new Map()
  const g = await db.taskAcceptanceFile.groupBy({ by: ['taskId'], where: { taskId: { in: ids.map(BigInt) }, deletedAt: null }, _count: { _all: true } })
  return new Map(g.map(r => [String(r.taskId), r._count._all]))
}

/** 这些功能里哪些还没有任何未删验收材料 → [String(id)] */
export async function missingEvidence(taskIds, db = prisma) {
  const counts = await evidenceCounts(taskIds, db)
  return [...new Set(taskIds.map(String))].filter(id => !counts.get(id))
}
