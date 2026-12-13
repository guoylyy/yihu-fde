// 0.7.0 P1-a FDE 定位重构: 需求文档接口 /api/fde/requirement-docs
// 需求文档 = 一个交付节点(取代里程碑); 第四节功能清单表格 → 功能草稿 → 人工确认落 tasks(语义「功能」)
// 权限沿用既有权限点(本轮不动前端权限矩阵): 看 = project.view, 建/改/提交/拆解 = task.create,
// 批准/驳回 = milestone.manage(需求文档接替里程碑); 全部再套项目数据范围
import express from 'express'
import multer from 'multer'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { PDFParse } from 'pdf-parse'
import { Prisma } from '@prisma/client'
import prisma from '../../lib/prisma.js'
import { internalAuth, requirePermission, buildScopeWhere, getRoleName } from '../../lib/auth.js'
import { buildScopedWhere } from '../../lib/scopedQuery.js'
import { uploadFile, urlForKey, decodeOriginalName, sanitizeFilename } from '../../lib/storage.js'
import { logInternalAction } from '../../lib/audit.js'
import { docxToMarkdown } from '../../services/docxMarkdown.js'
import {
  DocError, sendDocError, DOC_TYPES, EDITABLE_STATUSES, nextStatus, createDoc, parseFunctions,
  normalizePriority, acceptanceToJson, acceptanceToText, completionRate, buildExportMarkdown, DONE_STATUSES,
  PLAN_BUCKETS, PLAN_EDITABLE_STATUSES, parsePlanBody, checkReorderIds, parseAnnotationBody,
  selfApproveBasis, selfApproveSummary
} from '../../services/requirementDocs.js'

const router = express.Router()
router.use(internalAuth)

const ANCHOR_TYPES = ['DOC', 'SECTION', 'LINE', 'FUNCTION']
const MAX_ITEMS = 200

// ---------------- 小工具 ----------------
function toBigInt(v) {
  try { const b = BigInt(String(v)); return b > 0n ? b : null } catch { return null }
}
const uid = req => BigInt(req.user.userId ?? req.user.id)
const isAdmin = req => req.user.role === 'ADMIN'

function wrap(name, fn) {
  return async (req, res) => {
    try {
      await fn(req, res)
    } catch (e) {
      if (e instanceof DocError) return sendDocError(res, e)
      console.error(`[fde/requirement-docs ${name}]`, e)
      res.status(500).json({ code: 9001, message: e.message })
    }
  }
}

async function scopedProject(user, projectIdRaw) {
  const projectId = toBigInt(projectIdRaw)
  if (!projectId) return null
  const scope = await buildScopeWhere(user, 'project')
  return prisma.project.findFirst({
    where: buildScopedWhere({ id: projectId, deletedAt: null }, scope),
    select: { id: true, code: true, name: true }
  })
}

/** 按 id 取文档并校验其项目在当前用户数据范围内; 不存在或无权 → 404 */
async function loadDoc(req, idRaw = req.params.id) {
  const id = toBigInt(idRaw)
  const doc = id ? await prisma.requirementDoc.findFirst({ where: { id, deletedAt: null } }) : null
  if (!doc || !(await scopedProject(req.user, doc.projectId))) throw new DocError('NOT_FOUND', '需求文档不存在或无权访问')
  return doc
}

/** 0.7.3 当前用户对这份文档的自批依据(ADMIN / 本项目负责人 / 总经理); 空数组 = 不能自批 */
async function viewerSelfApproveBasis(req, doc) {
  const project = await prisma.project.findUnique({ where: { id: doc.projectId }, select: { managerId: true } })
  return selfApproveBasis({ role: req.user.role, roleName: getRoleName(req.user.role), userId: uid(req), managerId: project?.managerId })
}

async function userNames(ids) {
  const list = [...new Set(ids.filter(v => v != null).map(String))]
  if (!list.length) return new Map()
  const users = await prisma.user.findMany({ where: { id: { in: list.map(BigInt) } }, select: { id: true, name: true } })
  return new Map(users.map(u => [String(u.id), u.name]))
}

function docView(doc, names = new Map()) {
  return {
    id: doc.id, projectId: doc.projectId, docNo: doc.docNo, version: doc.version, title: doc.title,
    docType: doc.docType, status: doc.status,
    originalName: doc.originalName, originalUrl: urlForKey(doc.originalFile),
    submittedBy: doc.submittedBy, submittedByName: doc.submittedBy ? names.get(String(doc.submittedBy)) || null : null,
    submittedAt: doc.submittedAt,
    createdBy: doc.createdBy, createdByName: names.get(String(doc.createdBy)) || null,
    createdAt: doc.createdAt, updatedAt: doc.updatedAt
  }
}

function functionView(t) {
  return {
    id: t.id, itemNo: t.docItemNo, name: t.title, description: t.description,
    acceptanceCriteria: acceptanceToText(t.acceptanceCriteria), priority: t.priority, status: t.status,
    planBucket: t.planBucket, assigneeId: t.assigneeId,
    dueDate: t.dueDate ? new Date(t.dueDate).toISOString().slice(0, 10) : null,   // @db.Date: 只给日历日
    completedAt: t.completedAt, sortOrder: t.sortOrder,
    done: DONE_STATUSES.includes(t.status)
  }
}

async function listFunctions(docId) {
  const rows = await prisma.task.findMany({
    where: { requirementDocId: docId, deletedAt: null },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }]   // P2-a 拖拽顺序; 存量都是 0, 按 id 兜底
  })
  // 0.7.4 功能清单 → 功能详情双向导航: 每行带功能状态 taskStatus 与负责人姓名 assigneeName(一次查询, 负责人已离开项目也能显示)
  const engIds = [...new Set(rows.map(t => t.assigneeId).filter(Boolean).map(String))]
  const engs = engIds.length
    ? await prisma.engineer.findMany({ where: { id: { in: engIds.map(BigInt) } }, select: { id: true, user: { select: { name: true, username: true } } } })
    : []
  const names = new Map(engs.map(e => [String(e.id), e.user?.name || e.user?.username || null]))
  return rows.map(t => ({
    ...functionView(t),
    taskStatus: t.status,
    assigneeName: t.assigneeId ? names.get(String(t.assigneeId)) || null : null
  }))
}

// ---------------- 上传 ----------------
const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(os.tmpdir(), 'fde-uploads'),
    filename: (req, file, cb) => {
      file.originalname = decodeOriginalName(file.originalname)
      cb(null, `${Date.now()}_${sanitizeFilename(file.originalname)}`)
    }
  }),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!/\.(md|markdown|docx|pdf)$/i.test(decodeOriginalName(file.originalname))) {
      return cb(new Error('需求文档仅支持 .md / .docx / .pdf（老版 .doc 请先另存为 .docx）'))
    }
    cb(null, true)
  }
})

// multer 的 fileFilter/limits 错误转成 JSON 400(不走 Express 默认 500 HTML)
function uploadSingle(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (err) return sendDocError(res, new DocError('VALIDATION', err.message))
    next()
  })
}

async function pdfText(buffer) {
  const parser = new PDFParse({ data: new Uint8Array(buffer) })
  try {
    const r = await parser.getText()
    return r.text || ''
  } finally { await parser.destroy?.().catch(() => {}) }
}

/** 正文第一个一级标题「# 标题」(跳过代码块, 去掉收尾 #); 与前端 reqDocUtils.titleFromMarkdown 同口径 */
function firstHeading(md) {
  let fence = null
  for (const raw of String(md || '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(raw)
    if (f) {
      if (!fence) fence = f[1][0]
      else if (f[1][0] === fence) fence = null
      continue
    }
    if (fence) continue
    const m = /^\s{0,3}#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(raw)
    if (m && m[1].trim()) return m[1].trim()
  }
  return null
}

/** 上传件 → { docType, contentMd, originalFile, originalName }; 原件一律留存 */
async function ingestFile(file) {
  const name = file.originalname
  const buffer = await fs.promises.readFile(file.path)
  let docType
  let contentMd = null
  if (/\.(md|markdown)$/i.test(name)) {
    docType = 'MD'
    contentMd = buffer.toString('utf8').replace(/^﻿/, '')
  } else if (/\.docx$/i.test(name)) {
    docType = 'DOCX'
    try { contentMd = await docxToMarkdown(buffer) } catch (e) {
      throw new DocError('VALIDATION', `docx 解析失败: ${e.message}`)
    }
  } else {
    docType = 'PDF'
    // PDF 只抽文本做预览, 不可编辑结构; 扫描件抽不出字也照收(原件是审批依据)
    try { contentMd = (await pdfText(buffer)).trim() || null } catch (e) {
      console.warn('[requirement-docs] pdf 抽文本失败(忽略, 原件照存):', e.message)
    }
  }
  const up = await uploadFile(file)
  return { docType, contentMd, originalFile: up.key, originalName: name }
}

// ---------------- 列表 / 新建 ----------------

/** GET /?projectId= 列表: 标题/版本/状态/功能数(含完成数 doneCount)/最近审批结论/更新时间 */
router.get('/', requirePermission('project.view'), wrap('list', async (req, res) => {
  if (!req.query.projectId) throw new DocError('VALIDATION', 'projectId 必填')
  const project = await scopedProject(req.user, req.query.projectId)
  if (!project) throw new DocError('NOT_FOUND', '项目不存在或无权访问')
  const docs = await prisma.requirementDoc.findMany({
    where: { projectId: project.id, deletedAt: null },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }]
  })
  const ids = docs.map(d => d.id)
  const [counts, doneCounts, decisions] = await Promise.all([
    ids.length ? prisma.task.groupBy({ by: ['requirementDocId'], where: { requirementDocId: { in: ids }, deletedAt: null }, _count: { _all: true } }) : [],
    // P1-b1 列表要显示「完成数/功能数」
    ids.length ? prisma.task.groupBy({ by: ['requirementDocId'], where: { requirementDocId: { in: ids }, deletedAt: null, status: { in: DONE_STATUSES } }, _count: { _all: true } }) : [],
    ids.length ? prisma.docApproval.findMany({ where: { docId: { in: ids }, action: { in: ['APPROVE', 'REJECT'] } }, orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }] }) : []
  ])
  const countMap = new Map(counts.map(c => [String(c.requirementDocId), c._count._all]))
  const doneMap = new Map(doneCounts.map(c => [String(c.requirementDocId), c._count._all]))
  const lastDecision = new Map()
  for (const a of decisions) if (!lastDecision.has(String(a.docId))) lastDecision.set(String(a.docId), a)
  const names = await userNames(docs.flatMap(d => [d.createdBy, d.submittedBy]))
  res.json({
    code: 0,
    data: {
      list: docs.map(d => {
        const a = lastDecision.get(String(d.id))
        return {
          ...docView(d, names),
          functionCount: countMap.get(String(d.id)) || 0,
          doneCount: doneMap.get(String(d.id)) || 0,
          lastDecision: a ? { action: a.action, operatorName: a.operatorName, decidedAt: a.decidedAt, comment: a.comment, docVersion: a.docVersion, selfApproved: a.selfApproved } : null
        }
      }),
      total: docs.length
    }
  })
}))

/**
 * POST / 新建: multipart(file + projectId [+ title]) 或 JSON {projectId, title, contentMd, docType:"MD"}
 * 返回 {id, docNo, version, status}
 */
router.post('/', requirePermission('task.create'), uploadSingle, wrap('create', async (req, res) => {
  try {
    const body = req.body || {}
    if (!body.projectId) throw new DocError('VALIDATION', 'projectId 必填')
    const project = await scopedProject(req.user, body.projectId)
    if (!project) throw new DocError('NOT_FOUND', '项目不存在或无权访问')

    let data
    if (req.file) {
      data = await ingestFile(req.file)
      data.title = String(body.title || '').trim() || firstHeading(data.contentMd) || req.file.originalname.replace(/\.[^.]+$/, '')
    } else {
      const docType = String(body.docType || 'MD').toUpperCase()
      if (docType !== 'MD') throw new DocError('VALIDATION', '在线新建只支持 docType=MD; DOCX / PDF 请上传文件(字段名 file)')
      const contentMd = typeof body.contentMd === 'string' ? body.contentMd : ''
      const title = String(body.title || '').trim() || firstHeading(contentMd)
      if (!title) throw new DocError('VALIDATION', 'title 必填')
      data = { docType, contentMd, originalFile: null, originalName: null, title }
    }
    if (!DOC_TYPES.includes(data.docType)) throw new DocError('VALIDATION', `docType 只能是 ${DOC_TYPES.join('/')}`)
    data.title = data.title.slice(0, 200)

    const doc = await createDoc(prisma, { projectId: project.id, status: 'DRAFT', createdBy: uid(req), ...data })
    await logInternalAction(req, 'REQDOC_CREATE', {
      resourceType: 'requirement_doc', resourceId: doc.id,
      details: { projectId: String(project.id), docNo: doc.docNo, title: doc.title, docType: doc.docType, status: doc.status }
    })
    res.json({ code: 0, data: { id: doc.id, docNo: doc.docNo, version: doc.version, status: doc.status, docType: doc.docType, title: doc.title } })
  } finally {
    if (req.file?.path) fs.promises.unlink(req.file.path).catch(() => {})
  }
}))

// ---------------- 评论解决(放在 /:id 系列之前) ----------------

/** POST /comments/:id/resolve {resolved:true|false} —— 只能置真/假, 不提供删除; 每次变化写 audit 留历史 */
router.post('/comments/:id/resolve', requirePermission('project.view'), wrap('resolve', async (req, res) => {
  const id = toBigInt(req.params.id)
  const c = id ? await prisma.docComment.findUnique({ where: { id } }) : null
  if (!c) throw new DocError('NOT_FOUND', '评论不存在')
  await loadDoc(req, c.docId)
  if (typeof req.body?.resolved !== 'boolean') throw new DocError('VALIDATION', 'resolved 必须是 true 或 false')
  const resolved = req.body.resolved
  const updated = await prisma.docComment.update({
    where: { id },
    data: resolved ? { resolvedAt: new Date(), resolvedBy: uid(req) } : { resolvedAt: null, resolvedBy: null }
  })
  await logInternalAction(req, resolved ? 'REQDOC_COMMENT_RESOLVE' : 'REQDOC_COMMENT_REOPEN', {
    resourceType: 'doc_comment', resourceId: id,
    details: { docId: String(c.docId), before: { resolvedAt: c.resolvedAt, resolvedBy: c.resolvedBy ? String(c.resolvedBy) : null }, resolved }
  })
  const names = await userNames([updated.authorId, updated.resolvedBy, ...mentionIds(updated)])
  res.json({ code: 0, data: commentView(updated, names) })
}))

// ---------------- 0.7.0 P2-b 标注解决(放在 /:id 系列之前) ----------------

/** POST /annotations/:id/resolve {resolved?: true|false(缺省 true)} —— 已解决不删, 只置 resolved_at; 每次变化写 audit */
router.post('/annotations/:id/resolve', requirePermission('project.view'), wrap('annotation-resolve', async (req, res) => {
  const id = toBigInt(req.params.id)
  const a = id ? await prisma.docAnnotation.findUnique({ where: { id } }) : null
  if (!a) throw new DocError('NOT_FOUND', '标注不存在')
  const doc = await loadDoc(req, a.docId)
  const raw = req.body?.resolved
  if (raw !== undefined && typeof raw !== 'boolean') throw new DocError('VALIDATION', 'resolved 必须是 true 或 false')
  const resolved = raw !== false
  const updated = await prisma.docAnnotation.update({
    where: { id },
    data: resolved ? { resolvedAt: a.resolvedAt || new Date(), resolvedBy: a.resolvedBy || uid(req) } : { resolvedAt: null, resolvedBy: null }
  })
  if (!!a.resolvedAt !== resolved) {
    await logInternalAction(req, resolved ? 'REQDOC_ANNOTATION_RESOLVE' : 'REQDOC_ANNOTATION_REOPEN', {
      resourceType: 'doc_annotation', resourceId: id, details: { docId: String(a.docId), resolved }
    })
  }
  res.json({ code: 0, data: annotationView(updated, doc, await userNames([updated.authorId, updated.resolvedBy])) })
}))

function annotationView(a, doc, names) {
  return {
    id: a.id, docId: a.docId, docVersion: a.docVersion, stale: a.docVersion !== doc.version,
    anchorRef: a.anchorRef, quote: a.quote, startOffset: a.startOffset, endOffset: a.endOffset,
    authorId: a.authorId, authorName: names.get(String(a.authorId)) || null, createdAt: a.createdAt,
    resolved: !!a.resolvedAt, resolvedAt: a.resolvedAt, resolvedBy: a.resolvedBy,
    resolvedByName: a.resolvedBy ? names.get(String(a.resolvedBy)) || null : null
  }
}

const mentionIds = c => (Array.isArray(c.mentionedUserIds) ? c.mentionedUserIds.map(String) : [])

function commentView(c, names) {
  const mentioned = mentionIds(c)
  return {
    id: c.id, docId: c.docId, docVersion: c.docVersion, anchorType: c.anchorType, anchorRef: c.anchorRef,
    anchorQuote: c.anchorQuote ?? null,
    parentId: c.parentId, authorId: c.authorId, authorName: names.get(String(c.authorId)) || null,
    body: c.body, resolved: !!c.resolvedAt, resolvedAt: c.resolvedAt, resolvedBy: c.resolvedBy,
    resolvedByName: c.resolvedBy ? names.get(String(c.resolvedBy)) || null : null, createdAt: c.createdAt,
    mentionedUserIds: mentioned,
    mentions: mentioned.map(id => ({ userId: id, name: names.get(id) || null }))
  }
}

/**
 * P1-b2 能被 @ 的人 = 文档所在项目的团队: 项目负责人 + 在册成员(leaveDate 为空), 账号未删除且启用。
 * 返回 Map<userIdString, name>
 */
async function projectTeam(projectId) {
  const [project, members] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId }, select: { managerId: true } }),
    prisma.projectMember.findMany({ where: { projectId, leaveDate: null }, select: { userId: true, engineer: { select: { userId: true } } } })
  ])
  const ids = [...new Set([project?.managerId, ...members.map(m => m.userId ?? m.engineer?.userId)].filter(v => v != null).map(String))]
  if (!ids.length) return new Map()
  const users = await prisma.user.findMany({
    where: { id: { in: ids.map(BigInt) }, deletedAt: null, status: 1 },
    select: { id: true, name: true, username: true },
    orderBy: { id: 'asc' }
  })
  return new Map(users.map(u => [String(u.id), u.name || u.username]))
}

// ---------------- 详情 / 修改 ----------------

/** GET /:id 详情: contentMd、原件下载地址、功能清单、评论数、审批轨迹 */
router.get('/:id', requirePermission('project.view'), wrap('detail', async (req, res) => {
  const doc = await loadDoc(req)
  const [functions, commentCount, openCommentCount, approvals, selfBasis] = await Promise.all([
    listFunctions(doc.id),
    prisma.docComment.count({ where: { docId: doc.id } }),
    prisma.docComment.count({ where: { docId: doc.id, resolvedAt: null } }),
    prisma.docApproval.findMany({ where: { docId: doc.id }, orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }] }),
    viewerSelfApproveBasis(req, doc)
  ])
  const names = await userNames([doc.createdBy, doc.submittedBy])
  res.json({
    code: 0,
    data: {
      ...docView(doc, names),
      contentMd: doc.contentMd,
      functions, functionCount: functions.length, doneCount: functions.filter(f => f.done).length, completionRate: completionRate(functions),
      commentCount, openCommentCount,
      approvals: approvals.map(a => ({ id: a.id, docVersion: a.docVersion, action: a.action, operatorId: a.operatorId, operatorName: a.operatorName, decidedAt: a.decidedAt, comment: a.comment, selfApproved: a.selfApproved })),
      // 0.7.3 当前用户能否批准自己提交的文档(前端据此显示「批准（自批）」); basis 见 selfApproveBasis
      viewerSelfApprove: { allowed: selfBasis.length > 0, basis: selfBasis }
    }
  })
}))

/** PUT /:id 改内容(仅 DRAFT / REJECTED, 且仅创建人或 ADMIN); 版本不变, 不记 doc_approval, 记 audit */
router.put('/:id', requirePermission('task.edit'), wrap('update', async (req, res) => {
  const doc = await loadDoc(req)
  if (String(doc.createdBy) !== String(uid(req)) && !isAdmin(req)) throw new DocError('FORBIDDEN', '只有文档创建人或管理员能修改内容')
  if (!EDITABLE_STATUSES.includes(doc.status)) {
    // TODO(P1-b 新版本流程): APPROVED 改内容 → 版本 +1 回到 PENDING_REVIEW, 本轮不做, 先 409 提示
    const hint = doc.status === 'APPROVED' ? '已批准的文档不能直接改, 需走新版本(版本 +1 后重新评审, 即将上线)' : `当前状态 ${doc.status} 不能改内容(仅草稿 / 已驳回可改)`
    throw new DocError('DOC_NOT_EDITABLE', hint, { status: doc.status })
  }
  const body = req.body || {}
  const data = {}
  if (body.title !== undefined) {
    const t = String(body.title || '').trim()
    if (!t) throw new DocError('VALIDATION', 'title 不能为空')
    data.title = t.slice(0, 200)
  }
  if (body.contentMd !== undefined) {
    if (typeof body.contentMd !== 'string') throw new DocError('VALIDATION', 'contentMd 必须是字符串')
    data.contentMd = body.contentMd
  }
  if (!Object.keys(data).length) throw new DocError('VALIDATION', '没有要修改的字段(title / contentMd)')
  // CAS: 读后状态被别人改(如刚被提交)就不覆盖
  const r = await prisma.requirementDoc.updateMany({ where: { id: doc.id, status: { in: EDITABLE_STATUSES }, deletedAt: null }, data })
  if (!r.count) throw new DocError('DOC_NOT_EDITABLE', '文档状态已变化, 请刷新后再改')
  await logInternalAction(req, 'REQDOC_UPDATE', {
    resourceType: 'requirement_doc', resourceId: doc.id,
    details: { fields: Object.keys(data), version: doc.version, status: doc.status, ...(data.title ? { titleBefore: doc.title } : {}), ...(data.contentMd !== undefined ? { lengthBefore: (doc.contentMd || '').length, lengthAfter: data.contentMd.length } : {}) }
  })
  const fresh = await prisma.requirementDoc.findUnique({ where: { id: doc.id } })
  const names = await userNames([fresh.createdBy, fresh.submittedBy])
  res.json({ code: 0, data: { ...docView(fresh, names), contentMd: fresh.contentMd } })
}))

// ---------------- 状态机 ----------------

/**
 * 走一次状态迁移: CAS 更新状态 + 写 doc_approval + 写 audit。
 * check(doc) 在状态校验通过后做额外校验(自审批 / 仅提交人撤回), 可 async;
 * 返回 { selfApproved, selfApproveBasis } 时记入 doc_approval.selfApproved 与审计 summary
 */
async function transition(req, action, { comment = null, check } = {}) {
  const doc = await loadDoc(req)
  const to = nextStatus(action, doc.status)
  if (!to) throw new DocError('STATE_INVALID', `当前状态 ${doc.status} 不能执行「${action}」`, { status: doc.status })
  const extra = (check && await check(doc)) || {}
  const selfApproved = !!extra.selfApproved
  const me = await prisma.user.findUnique({ where: { id: uid(req) }, select: { name: true, username: true } })
  const now = new Date()
  const data = { status: to }
  if (action === 'SUBMIT') Object.assign(data, { submittedBy: uid(req), submittedAt: now })
  if (action === 'REVOKE') Object.assign(data, { submittedBy: null, submittedAt: null })
  const approval = await prisma.$transaction(async tx => {
    const r = await tx.requirementDoc.updateMany({ where: { id: doc.id, status: doc.status, deletedAt: null }, data })
    if (!r.count) throw new DocError('STATE_INVALID', '文档状态已被他人改变, 请刷新', { status: doc.status })
    return tx.docApproval.create({
      data: { docId: doc.id, docVersion: doc.version, action, operatorId: uid(req), operatorName: (me?.name || me?.username || '').slice(0, 100), decidedAt: now, comment, selfApproved }
    })
  })
  await logInternalAction(req, `REQDOC_${action}`, {
    resourceType: 'requirement_doc', resourceId: doc.id,
    details: {
      from: doc.status, to, version: doc.version, approvalId: String(approval.id), ...(comment ? { comment } : {}),
      ...(selfApproved ? { selfApproved: true, selfApproveBasis: extra.selfApproveBasis, summary: selfApproveSummary(extra.selfApproveBasis) } : {})
    }
  })
  return { id: doc.id, docNo: doc.docNo, version: doc.version, status: to, approval: { id: approval.id, action, operatorName: approval.operatorName, decidedAt: approval.decidedAt, comment, selfApproved } }
}

const optComment = body => {
  const c = typeof body?.comment === 'string' ? body.comment.trim() : ''
  return c ? c.slice(0, 5000) : null
}

/** POST /:id/submit DRAFT|REJECTED → PENDING_REVIEW */
router.post('/:id/submit', requirePermission('task.create'), wrap('submit', async (req, res) => {
  res.json({ code: 0, data: await transition(req, 'SUBMIT', { comment: optComment(req.body) }) })
}))

/**
 * POST /:id/approve PENDING_REVIEW → APPROVED
 * 0.7.3 提交人批自己的: ADMIN / 本项目负责人 / 总经理 放行并记 selfApproved=true(审计 summary「自批（…）」);
 * 其余角色仍 403 SELF_APPROVAL_FORBIDDEN(覆盖需求文档 v1.3 §4.6, 老板 2026-12-13 口径)
 */
router.post('/:id/approve', requirePermission('milestone.manage'), wrap('approve', async (req, res) => {
  res.json({
    code: 0,
    data: await transition(req, 'APPROVE', {
      comment: optComment(req.body),
      check: async doc => {
        if (doc.submittedBy == null || String(doc.submittedBy) !== String(uid(req))) return null
        const basis = await viewerSelfApproveBasis(req, doc)
        if (!basis.length) {
          throw new DocError('SELF_APPROVAL_FORBIDDEN', '同一个人不能既提交又批准, 请由项目负责人或老板审批')
        }
        return { selfApproved: true, selfApproveBasis: basis }
      }
    })
  })
}))

/** POST /:id/reject PENDING_REVIEW → REJECTED; comment 必填(422) */
router.post('/:id/reject', requirePermission('milestone.manage'), wrap('reject', async (req, res) => {
  const comment = optComment(req.body)
  res.json({
    code: 0,
    data: await transition(req, 'REJECT', {
      comment,
      check: () => { if (!comment) throw new DocError('COMMENT_REQUIRED', '驳回必须填写意见(comment)') }
    })
  })
}))

/** POST /:id/revoke PENDING_REVIEW → DRAFT(仅提交人) */
router.post('/:id/revoke', requirePermission('task.create'), wrap('revoke', async (req, res) => {
  res.json({
    code: 0,
    data: await transition(req, 'REVOKE', {
      comment: optComment(req.body),
      check: doc => { if (String(doc.submittedBy) !== String(uid(req))) throw new DocError('FORBIDDEN', '只有提交人能撤回') }
    })
  })
}))

// ---------------- 功能拆解 ----------------

/**
 * 0.7.0 P1-b2 批准后只读: 解析 / 确认入库只在 DRAFT / REJECTED; 评审中、已批准 → 409(已批准提示走新版本), LEGACY → 400(走迁移)
 * 0.7.5 例外: 已批准但还没有任何功能(批准后未拆解)的文档, 允许首次拆解 —— 只是把批准的范围落成功能, 不改文档;
 *   一旦有了功能就恢复只读(重新解析 / 改功能仍走新版本)
 */
async function assertFunctionsEditable(doc) {
  if (doc.status === 'LEGACY') throw new DocError('STATE_INVALID', '历史需求文档(LEGACY)的功能走迁移, 不从表格确认', { status: doc.status })
  if (doc.status === 'APPROVED' && await prisma.task.count({ where: { requirementDocId: doc.id, deletedAt: null } }) === 0) return
  if (!EDITABLE_STATUSES.includes(doc.status)) {
    const hint = doc.status === 'APPROVED'
      ? '已批准的文档只读, 不能重新解析 / 确认入库; 要改需走新版本(版本 +1 后重新评审, 即将上线)'
      : `当前状态 ${doc.status} 不能重新解析 / 确认入库(仅草稿 / 已驳回可以)`
    throw new DocError('DOC_NOT_EDITABLE', hint, { status: doc.status })
  }
}

/**
 * POST /:id/extract 解析正文里的功能(表格 / 列表) → 功能草稿(不落库); 仅 DRAFT / REJECTED(0.7.5 + 还没有功能的 APPROVED)。
 * 0.7.2: 按 S1 功能清单 → S2 同义标题 → S3 全文找表 → S4 列表 依次尝试, 返回用了哪条、从哪个章节、哪张表头;
 * 都没有 → 422 NO_FUNCTION_TABLE, details = {headings, skippedHeadings, suggestion}
 */
router.post('/:id/extract', requirePermission('task.create'), wrap('extract', async (req, res) => {
  const doc = await loadDoc(req)
  await assertFunctionsEditable(doc)
  const r = parseFunctions(doc.contentMd)
  res.json({ code: 0, data: { docId: doc.id, version: doc.version, total: r.items.length, ...r } })
}))

function cleanItem(raw, i) {
  const it = raw && typeof raw === 'object' ? raw : {}
  const name = String(it.name ?? '').trim()
  if (!name) throw new DocError('VALIDATION', `第 ${i + 1} 条功能缺少功能名称(name)`)
  const itemNo = it.itemNo == null ? null : String(it.itemNo).trim().slice(0, 50) || null
  const planBucket = it.planBucket == null || it.planBucket === '' ? null : String(it.planBucket)
  if (planBucket && !PLAN_BUCKETS.includes(planBucket)) throw new DocError('VALIDATION', `第 ${i + 1} 条 planBucket 只能是 ${PLAN_BUCKETS.join('/')}`)
  return {
    itemNo,
    title: name.slice(0, 200),
    description: it.description == null ? null : String(it.description).trim() || null,
    acceptanceCriteria: acceptanceToJson(it.acceptanceCriteria),
    priority: normalizePriority(it.priority),
    planBucket,
    // P2-a: 没带 planBucket 的条目更新时不动已有计划(计划可能已在功能清单里单独设过)
    hasPlan: Object.prototype.hasOwnProperty.call(it, 'planBucket')
  }
}

/**
 * POST /:id/functions/confirm {items:[...]} 人工确认(可删可改后)落 tasks。
 * 同一文档里 itemNo 已有对应功能的按 itemNo 更新(重复确认不重复建), 其余新建; 不在清单里的旧功能不动
 */
router.post('/:id/functions/confirm', requirePermission('task.create'), wrap('confirm', async (req, res) => {
  const doc = await loadDoc(req)
  await assertFunctionsEditable(doc)
  const raw = req.body?.items
  if (!Array.isArray(raw) || !raw.length) throw new DocError('VALIDATION', 'items 必须是非空数组')
  if (raw.length > MAX_ITEMS) throw new DocError('VALIDATION', `一次最多确认 ${MAX_ITEMS} 条`)
  const items = raw.map(cleanItem)
  const nos = items.map(x => x.itemNo).filter(Boolean)
  const dup = nos.find((n, i) => nos.indexOf(n) !== i)
  if (dup) throw new DocError('VALIDATION', `编号 ${dup} 重复`)

  const me = uid(req)
  const result = await prisma.$transaction(async tx => {
    const existing = nos.length
      ? await tx.task.findMany({ where: { requirementDocId: doc.id, docItemNo: { in: nos }, deletedAt: null }, select: { id: true, docItemNo: true } })
      : []
    const byNo = new Map(existing.map(t => [t.docItemNo, t.id]))
    // P2-a 新建的功能排到现有功能后面(保持已拖好的顺序不被打乱)
    const top = await tx.task.aggregate({ where: { requirementDocId: doc.id, deletedAt: null }, _max: { sortOrder: true }, _count: { _all: true } })
    let nextOrder = top._count._all ? (top._max.sortOrder ?? 0) + 1 : 0
    const created = []
    const updated = []
    for (const it of items) {
      const data = {
        title: it.title, description: it.description, priority: it.priority, docItemNo: it.itemNo,
        acceptanceCriteria: it.acceptanceCriteria ?? Prisma.DbNull, planBucket: it.planBucket
      }
      const hit = it.itemNo ? byNo.get(it.itemNo) : null
      if (hit) {
        if (!it.hasPlan) delete data.planBucket
        await tx.task.update({ where: { id: hit }, data })
        updated.push(hit)
      } else {
        const t = await tx.task.create({ data: { ...data, projectId: doc.projectId, requirementDocId: doc.id, status: 'TODO', createdBy: me, sortOrder: nextOrder++ } })
        created.push(t.id)
      }
    }
    return { created, updated }
  })
  await logInternalAction(req, 'REQDOC_FUNCTIONS_CONFIRM', {
    resourceType: 'requirement_doc', resourceId: doc.id,
    details: { version: doc.version, created: result.created.map(String), updated: result.updated.map(String) }
  })
  const functions = await listFunctions(doc.id)
  res.json({ code: 0, data: { created: result.created.length, updated: result.updated.length, createdIds: result.created, updatedIds: result.updated, functions } })
}))

/** GET /:id/functions 本文档功能清单(含状态、完成率) */
router.get('/:id/functions', requirePermission('project.view'), wrap('functions', async (req, res) => {
  const doc = await loadDoc(req)
  const functions = await listFunctions(doc.id)
  res.json({
    code: 0,
    data: { docId: doc.id, list: functions, total: functions.length, doneCount: functions.filter(f => f.done).length, completionRate: completionRate(functions) }
  })
}))

// ---------------- 排序 / 粗排计划(0.7.0 P2-a) ----------------

/** 排序 / 计划只在 DRAFT / REJECTED / APPROVED 下可改: LEGACY 只读, 评审中冻结 → 409 */
function assertPlanEditable(doc, what) {
  if (PLAN_EDITABLE_STATUSES.includes(doc.status)) return
  const hint = doc.status === 'LEGACY'
    ? `历史需求文档(LEGACY)只读, 不能${what}`
    : `当前状态 ${doc.status} 不能${what}(评审中冻结; 草稿 / 已驳回 / 已批准可以)`
  throw new DocError('DOC_NOT_EDITABLE', hint, { status: doc.status })
}

/**
 * PATCH /:id/functions/reorder {ids:[...按新顺序]}
 * ids 必须恰好等于该文档当前全部功能(不多不少不重复), 否则 422 REORDER_MISMATCH; 顺序落 sort_order, 从 0 递增。
 * 只改 sort_order, 不动 updated_at(排序不是内容修改)
 */
router.patch('/:id/functions/reorder', requirePermission('task.edit'), wrap('reorder', async (req, res) => {
  const doc = await loadDoc(req)
  assertPlanEditable(doc, '调整功能顺序')
  const result = await prisma.$transaction(async tx => {
    // 锁住本文档的功能行, 防两个人同时排序互相穿插
    const rows = await tx.$queryRaw`SELECT id, sort_order AS sortOrder FROM tasks WHERE requirement_doc_id = ${doc.id} AND deleted_at IS NULL ORDER BY sort_order, id FOR UPDATE`
    const ids = checkReorderIds(req.body?.ids, rows.map(r => r.id))
    const before = rows.map(r => String(r.id))
    if (ids.length) {
      const cases = Prisma.join(ids.map((id, i) => Prisma.sql`WHEN ${id} THEN ${i}`), ' ')
      await tx.$executeRaw`UPDATE tasks SET sort_order = CASE id ${cases} END WHERE requirement_doc_id = ${doc.id} AND id IN (${Prisma.join(ids)})`
    }
    return { before, after: ids.map(String) }
  })
  const changed = result.before.join() !== result.after.join()
  if (changed) {
    await logInternalAction(req, 'REQDOC_FUNCTIONS_REORDER', {
      resourceType: 'requirement_doc', resourceId: doc.id,
      details: { version: doc.version, before: result.before, after: result.after }
    })
  }
  const functions = await listFunctions(doc.id)
  res.json({ code: 0, data: { docId: doc.id, changed, list: functions, total: functions.length } })
}))

/**
 * PATCH /:id/functions/:taskId/plan {planBucket?, dueDate?}
 * 粗排三档(THIS_WEEK/NEXT_WEEK/THIS_MONTH) 或 具体日期(YYYY-MM-DD) 二选一; 设其一即清掉另一个; 都传 null = 清空计划
 */
router.patch('/:id/functions/:taskId/plan', requirePermission('task.edit'), wrap('plan', async (req, res) => {
  const doc = await loadDoc(req)
  assertPlanEditable(doc, '修改功能计划')
  const taskId = toBigInt(req.params.taskId)
  const t = taskId ? await prisma.task.findFirst({ where: { id: taskId, requirementDocId: doc.id, deletedAt: null } }) : null
  if (!t) throw new DocError('NOT_FOUND', '功能不存在或不属于这份需求文档')
  const data = parsePlanBody(req.body)
  const same = (t.planBucket || null) === data.planBucket &&
    (t.dueDate ? new Date(t.dueDate).toISOString().slice(0, 10) : null) === (data.dueDate ? data.dueDate.toISOString().slice(0, 10) : null)
  const fresh = same ? t : await prisma.task.update({ where: { id: t.id }, data })
  if (!same) {
    await logInternalAction(req, 'REQDOC_FUNCTION_PLAN', {
      resourceType: 'requirement_doc', resourceId: doc.id,
      details: {
        taskId: String(t.id), itemNo: t.docItemNo,
        before: { planBucket: t.planBucket, dueDate: t.dueDate ? new Date(t.dueDate).toISOString().slice(0, 10) : null },
        after: { planBucket: data.planBucket, dueDate: data.dueDate ? data.dueDate.toISOString().slice(0, 10) : null }
      }
    })
  }
  res.json({ code: 0, data: { changed: !same, function: functionView(fresh) } })
}))

// ---------------- 评论 ----------------

/** GET /:id/mentionable 评论里能 @ 的人(本项目团队) [{userId, name}] */
router.get('/:id/mentionable', requirePermission('project.view'), wrap('mentionable', async (req, res) => {
  const doc = await loadDoc(req)
  const team = await projectTeam(doc.projectId)
  res.json({ code: 0, data: { list: [...team].map(([userId, name]) => ({ userId, name })) } })
}))

/**
 * POST /:id/comments {body, anchorType?, anchorRef?, anchorQuote?, mentionedUserIds?, parentId?}
 *   锚点(P1-b2 行级评论): SECTION → anchorRef = 段落标题; LINE → anchorRef = 源文行号(正整数); FUNCTION → anchorRef = 功能编号
 *   anchorQuote: 选中的原文片段(≤500, 跳回定位与列表展示用); DOC 不带锚点
 *   mentionedUserIds: @ 到的人, 必须是本项目团队成员(否则 400); 本期只存不通知
 */
router.post('/:id/comments', requirePermission('project.view'), wrap('comment', async (req, res) => {
  const doc = await loadDoc(req)
  const b = req.body || {}
  const body = typeof b.body === 'string' ? b.body.trim() : ''
  if (!body) throw new DocError('VALIDATION', '评论内容(body)不能为空')
  if (body.length > 10000) throw new DocError('VALIDATION', '评论内容过长(上限 10000 字)')
  const anchorType = b.anchorType == null || b.anchorType === '' ? 'DOC' : String(b.anchorType)
  if (!ANCHOR_TYPES.includes(anchorType)) throw new DocError('VALIDATION', `anchorType 只能是 ${ANCHOR_TYPES.join('/')}`)
  const anchorRef = b.anchorRef == null || b.anchorRef === '' ? null : String(b.anchorRef).trim().slice(0, 255) || null
  if (anchorType !== 'DOC' && !anchorRef) throw new DocError('VALIDATION', `anchorType=${anchorType} 需要 anchorRef(段落标题 / 行号 / 功能编号)`)
  if (anchorType === 'LINE' && !/^[1-9]\d{0,6}$/.test(anchorRef)) throw new DocError('VALIDATION', 'anchorType=LINE 时 anchorRef 必须是正整数行号')
  const quoteRaw = typeof b.anchorQuote === 'string' ? b.anchorQuote.replace(/\s+/g, ' ').trim() : ''
  const anchorQuote = anchorType === 'DOC' || !quoteRaw ? null : quoteRaw.slice(0, 500)
  let mentionedUserIds = null
  if (b.mentionedUserIds != null) {
    if (!Array.isArray(b.mentionedUserIds)) throw new DocError('VALIDATION', 'mentionedUserIds 必须是数组')
    const ids = [...new Set(b.mentionedUserIds.map(v => String(v ?? '').trim()).filter(Boolean))]
    if (ids.length > 50) throw new DocError('VALIDATION', '一条评论最多 @ 50 人')
    if (ids.length) {
      const team = await projectTeam(doc.projectId)
      const outsider = ids.find(id => !team.has(id))
      if (outsider) throw new DocError('VALIDATION', `只能 @ 本项目团队成员(用户 ${outsider} 不在团队里)`)
      mentionedUserIds = ids
    }
  }
  let parentId = null
  if (b.parentId != null && b.parentId !== '') {
    parentId = toBigInt(b.parentId)
    const parent = parentId ? await prisma.docComment.findUnique({ where: { id: parentId }, select: { docId: true } }) : null
    if (!parent || parent.docId !== doc.id) throw new DocError('VALIDATION', 'parentId 不是本文档的评论')
  }
  const c = await prisma.docComment.create({
    data: { docId: doc.id, docVersion: doc.version, anchorType, anchorRef, anchorQuote, parentId, authorId: uid(req), body, mentionedUserIds: mentionedUserIds ?? Prisma.DbNull }
  })
  await logInternalAction(req, 'REQDOC_COMMENT_CREATE', {
    resourceType: 'doc_comment', resourceId: c.id,
    details: { docId: String(doc.id), docVersion: doc.version, anchorType, anchorRef, parentId: parentId ? String(parentId) : null, ...(mentionedUserIds ? { mentionedUserIds } : {}) }
  })
  res.json({ code: 0, data: commentView(c, await userNames([c.authorId, ...(mentionedUserIds || [])])) })
}))

/** GET /:id/comments 按时间正序, 含 resolved 状态与作者 */
router.get('/:id/comments', requirePermission('project.view'), wrap('comments', async (req, res) => {
  const doc = await loadDoc(req)
  const list = await prisma.docComment.findMany({ where: { docId: doc.id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const names = await userNames(list.flatMap(c => [c.authorId, c.resolvedBy, ...mentionIds(c)]))
  res.json({ code: 0, data: { list: list.map(c => commentView(c, names)), total: list.length, openCount: list.filter(c => !c.resolvedAt).length } })
}))

// ---------------- 0.7.0 P2-b 标注(只标不评论) ----------------

/**
 * POST /:id/annotations {quote, startOffset, endOffset, anchorRef?} 看得到文档的人都能标(同评论);
 * 只标有正文的文档(PDF 没抽出文字的 400); 记当前版本号, 版本变了前端按 quote 重新定位
 */
router.post('/:id/annotations', requirePermission('project.view'), wrap('annotate', async (req, res) => {
  const doc = await loadDoc(req)
  if (!doc.contentMd || !doc.contentMd.trim()) throw new DocError('VALIDATION', '这份文档没有可标注的正文')
  const b = parseAnnotationBody(req.body)
  const a = await prisma.docAnnotation.create({
    data: { docId: doc.id, docVersion: doc.version, anchorRef: b.anchorRef, quote: b.quote, startOffset: b.startOffset, endOffset: b.endOffset, authorId: uid(req) }
  })
  await logInternalAction(req, 'REQDOC_ANNOTATION_CREATE', {
    resourceType: 'doc_annotation', resourceId: a.id,
    details: { docId: String(doc.id), docVersion: doc.version, startOffset: b.startOffset, endOffset: b.endOffset, quote: b.quote.slice(0, 100) }
  })
  res.json({ code: 0, data: annotationView(a, doc, await userNames([a.authorId])) })
}))

/** GET /:id/annotations 按正文位置排(同位置先标的在前); 含已解决的(前端决定显示与否) */
router.get('/:id/annotations', requirePermission('project.view'), wrap('annotations', async (req, res) => {
  const doc = await loadDoc(req)
  const list = await prisma.docAnnotation.findMany({ where: { docId: doc.id }, orderBy: [{ startOffset: 'asc' }, { id: 'asc' }] })
  const names = await userNames(list.flatMap(a => [a.authorId, a.resolvedBy]))
  res.json({ code: 0, data: { list: list.map(a => annotationView(a, doc, names)), total: list.length, openCount: list.filter(a => !a.resolvedAt).length } })
}))

// ---------------- 导出 ----------------

/** GET /:id/export 导出 Markdown: 正文 + 功能清单表格 + 审批轨迹一行 + 评论摘要 */
router.get('/:id/export', requirePermission('project.view'), wrap('export', async (req, res) => {
  const doc = await loadDoc(req)
  const [functions, approvals, comments] = await Promise.all([
    listFunctions(doc.id),
    prisma.docApproval.findMany({ where: { docId: doc.id }, orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }] }),
    prisma.docComment.findMany({ where: { docId: doc.id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  ])
  const names = await userNames(comments.map(c => c.authorId))
  const md = buildExportMarkdown(doc, {
    functions,
    approvals,
    comments: comments.map(c => ({ ...c, authorName: names.get(String(c.authorId)) || '' }))
  })
  const filename = `${doc.docNo || 'RD'}-v${doc.version}-${sanitizeFilename(doc.title, 60)}.md`
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`)
  res.send(md)
}))

export default router
