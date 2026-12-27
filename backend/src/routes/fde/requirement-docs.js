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
import { internalAuth, requirePermission, buildScopeWhere, getRoleName, hasPermission } from '../../lib/auth.js'
import { buildScopedWhere } from '../../lib/scopedQuery.js'
import { uploadFile, urlForKey, decodeOriginalName, sanitizeFilename, storedFilePath } from '../../lib/storage.js'
import { logInternalAction } from '../../lib/audit.js'
import { convertDocx, saveDocxImages, mergeDocxImages } from '../../services/docxMarkdown.js'
import {
  DocError, sendDocError, DOC_TYPES, EDITABLE_STATUSES, nextStatus, createDoc, parseFunctions,
  normalizePriority, acceptanceToJson, acceptanceToText, completionRate, buildExportMarkdown, DONE_STATUSES,
  PLAN_BUCKETS, PLAN_EDITABLE_STATUSES, parsePlanBody, checkReorderIds, parseAnnotationBody,
  selfApproveBasis, selfApproveSummary,
  listFilterWhere, assertDeletable, canDeleteDoc, parseVoidRequestBody, voidTaskPatch,
  matchFunctions, planBackfill, parseWarnings,
  interactionGaps, interactionGapMessage, INTERACTION_HINT, INTERACTION_MAX,
  parseTimeline, timelineSummary, dayStr, sortDocs, LIST_SORTS, DEFAULT_LIST_SORT, TIMELINE_FIELDS, DOC_STATUSES
} from '../../services/requirementDocs.js'
import { logStatusChange } from '../../services/deliveryLog.js'
import {
  REQDOC_MAX_BYTES, REQDOC_EXTS, RULES, SUGGESTIONS, SPEC_PATH, TEMPLATE_PATH, STRICT_SETTING, MIN_ITEMS,
  checkFileMeta, contentChecks, duplicateIssue, decide, rejectionError
} from '../../services/reqdocValidation.js'
import { getSetting } from '../../lib/settings.js'
import { docAttachmentsRouter } from './reqdoc-attachments.js'
import { acceptanceView, canAccept, canUploadAcceptance, acceptanceWritable } from '../../services/reqdocAcceptance.js'
import { execView, canManageExec, execBlocker, execWritable, parseExecBody, parseOwnerBody, launchAcceptanceIssue, EXEC_STATUSES, EXEC_LABELS } from '../../services/reqdocExec.js'

const router = express.Router()
router.use(internalAuth)
// 0.8.2 辅助附件: /:id/attachments(下载 / 删除在 /api/fde/attachments, 见 reqdoc-attachments.js)
router.use('/:id/attachments', docAttachmentsRouter)

const ANCHOR_TYPES = ['DOC', 'SECTION', 'LINE', 'FUNCTION']
const MAX_ITEMS = 200

// ---------------- 小工具 ----------------
function toBigInt(v) {
  try { const b = BigInt(String(v)); return b > 0n ? b : null } catch { return null }
}
const uid = req => BigInt(req.user.userId ?? req.user.id)
const isAdmin = req => req.user.role === 'ADMIN'
const hasPerm = (req, p) => hasPermission(req.user, p)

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

/** 按 id 取文档并校验其项目在当前用户数据范围内; 不存在或无权 → 404(0.7.7 withDeleted: 恢复时要能取到已软删的) */
async function loadDoc(req, idRaw = req.params.id, { withDeleted = false } = {}) {
  const id = toBigInt(idRaw)
  const doc = id ? await prisma.requirementDoc.findFirst({ where: { id, ...(withDeleted ? {} : { deletedAt: null }) } }) : null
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

/** approval = 这份文档最近一次 action=APPROVE 的 doc_approval(0.8.8 批准人); 不传则批准人为空 */
function docView(doc, names = new Map(), approval = null) {
  const nm = v => (v != null ? names.get(String(v)) || null : null)
  const timeline = timelineSummary(doc)
  return {
    id: doc.id, projectId: doc.projectId, docNo: doc.docNo, version: doc.version, title: doc.title,
    docType: doc.docType, status: doc.status,
    originalName: doc.originalName, originalUrl: urlForKey(doc.originalFile),
    submittedBy: doc.submittedBy, submittedByName: nm(doc.submittedBy),
    submittedAt: doc.submittedAt,
    createdBy: doc.createdBy, createdByName: nm(doc.createdBy),
    createdAt: doc.createdAt, updatedAt: doc.updatedAt,
    // 0.7.7 软删 / 作废信息
    deleted: !!doc.deletedAt, deletedAt: doc.deletedAt || null, deletedBy: doc.deletedBy ?? null, deletedByName: nm(doc.deletedBy),
    voided: doc.status === 'VOIDED',
    voidedAt: doc.voidedAt || null, voidedBy: doc.voidedBy ?? null, voidedByName: nm(doc.voidedBy),
    voidReason: doc.voidReason ?? null, voidHandleFunctions: doc.voidHandleFunctions ?? null,
    // 0.8.6 时间跨度: 三个日历日('YYYY-MM-DD' / null) + 摘要 {filled, spanDays(开始→上线), phase, overdueDays}
    proposedAt: dayStr(doc.proposedAt), startedAt: dayStr(doc.startedAt), launchAt: dayStr(doc.launchAt),
    timeline,
    // 0.8.7 验收: {accepted, acceptedAt, acceptedBy, acceptedByName}
    ...acceptanceView(doc, names),
    // 0.8.8 执行状态 / 负责人 / 批准人 / isOverdue(只有已批准且未上线且过了上线时间才算)
    ...execView(doc, { names, approval, timeline })
  }
}

/** 0.8.8 每份文档最近一次「批准」: Map<docIdString, doc_approval> */
async function latestApprovals(ids) {
  if (!ids.length) return new Map()
  const rows = await prisma.docApproval.findMany({ where: { docId: { in: ids }, action: 'APPROVE' }, orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }] })
  const out = new Map()
  for (const a of rows) if (!out.has(String(a.docId))) out.set(String(a.docId), a)
  return out
}

/** 0.8.8 单份文档的完整视图(名字 + 批准人一起查), 写操作返回「最新文档」用 */
async function freshDocView(id) {
  const fresh = await prisma.requirementDoc.findUnique({ where: { id } })
  const approval = (await latestApprovals([fresh.id])).get(String(fresh.id)) || null
  const names = await userNames([...docPeople(fresh), approval?.operatorId])
  return { ...docView(fresh, names, approval), acceptanceFileCount: await acceptanceFileCount(fresh.id) }
}

/** 0.8.22 未删验收材料(签字件, kind=ACCEPTANCE)条数: 详情 / 写操作返回里带上, 前端「标记已上线」据此先拦 */
const acceptanceFileCount = docId => prisma.requirementDocAttachment.count({ where: { docId, kind: 'ACCEPTANCE', deletedAt: null } })

/** 0.7.7 名字要查的人: 创建 / 提交 / 删除 / 作废 / 验收 / 0.8.8 执行负责人 */
const docPeople = d => [d.createdBy, d.submittedBy, d.deletedBy, d.voidedBy, d.acceptedBy, d.ownerId]

function voidRequestView(v, names = new Map()) {
  if (!v) return null
  const nm = x => (x != null ? names.get(String(x)) || null : null)
  return {
    id: v.id, docId: v.docId, docVersion: v.docVersion, reason: v.reason, handleFunctions: v.handleFunctions, status: v.status,
    requestedBy: v.requestedBy, requestedByName: nm(v.requestedBy), requestedAt: v.requestedAt,
    decidedBy: v.decidedBy, decidedByName: nm(v.decidedBy), decidedAt: v.decidedAt, decideComment: v.decideComment,
    selfApproved: v.selfApproved, affectedCount: Array.isArray(v.affected) ? v.affected.length : null
  }
}

/**
 * 0.7.7 当前用户对这份文档能做的移除 / 作废操作(前端据此给按钮; 后端各接口仍会再拦):
 *   canDelete       草稿 / 已驳回, 且(创建人 / 提交人 / ADMIN / 项目负责人)
 *   canRequestVoid  已批准、没有在途申请, 且有 milestone.manage
 *   canDecideVoid   有在途申请, 且是 ADMIN / 总经理 / 本项目负责人(selfDecide = 申请人自己)
 *   canRestore      已软删且 ADMIN
 */
function viewerDocActions(req, doc, { managerId, basis, pending }) {
  const me = uid(req)
  const okDeleter = canDeleteDoc(doc, { userId: me, role: req.user.role, managerId })
  return {
    canDelete: !doc.deletedAt && ['DRAFT', 'REJECTED'].includes(doc.status) && okDeleter,
    canRequestVoid: !doc.deletedAt && doc.status === 'APPROVED' && !pending && hasPerm(req, 'milestone.manage'),
    canDecideVoid: !!pending && doc.status === 'APPROVED' && basis.length > 0 && hasPerm(req, 'milestone.manage'),
    selfDecideVoid: !!pending && basis.length > 0 && String(pending.requestedBy) === String(me),
    canRestore: !!doc.deletedAt && isAdmin(req),
    // 0.8.6 改时间(只改三个日期): ADMIN / 本项目负责人(任何未作废、未删除的状态); 创建人只能改自己的草稿 / 已驳回
    canEditTimeline: canEditTimeline(req, doc, managerId),
    // 0.8.7 验收: 标记 / 取消 = ADMIN / 本项目负责人; 上传签字件另加有文档审批权(milestone.manage)的项目经理; 已作废 / 已删只读
    canAccept: acceptanceWritable(doc) && canAccept({ userId: me, role: req.user.role, managerId }),
    canUploadAcceptance: acceptanceWritable(doc) && canUploadAcceptance({ userId: me, role: req.user.role, managerId, canManageDocs: hasPerm(req, 'milestone.manage') }),
    // 0.8.8 执行状态(标记已上线 / 撤回上线) = ADMIN / 本项目负责人, 仅已批准 / 历史; 改派负责人同权限, 不限评审状态; 已作废 / 已删只读
    canManageExec: execWritable(doc) && canManageExec({ userId: me, role: req.user.role, managerId }),
    canEditOwner: execWritable(doc, { forOwner: true }) && canManageExec({ userId: me, role: req.user.role, managerId })
  }
}

/** 0.8.6 谁能改时间跨度(PATCH /:id/timeline 同口径) */
function canEditTimeline(req, doc, managerId) {
  if (doc.deletedAt || doc.status === 'VOIDED') return false
  const me = String(uid(req))
  if (isAdmin(req) || (managerId != null && String(managerId) === me)) return true
  return EDITABLE_STATUSES.includes(doc.status) && String(doc.createdBy) === me
}

function functionView(t) {
  return {
    id: t.id, itemNo: t.docItemNo, name: t.title, description: t.description,
    // 0.8.1 交互要求原文; 空且入库时豁免过 → interactionPending(前端显示「交互待补」灰标)
    interaction: t.interactionRequirement ?? null, interactionWaived: !!t.interactionWaived,
    interactionPending: !(t.interactionRequirement && String(t.interactionRequirement).trim()),
    acceptanceCriteria: acceptanceToText(t.acceptanceCriteria), priority: t.priority, status: t.status,
    planBucket: t.planBucket, assigneeId: t.assigneeId,
    dueDate: t.dueDate ? new Date(t.dueDate).toISOString().slice(0, 10) : null,   // @db.Date: 只给日历日
    completedAt: t.completedAt, sortOrder: t.sortOrder,
    done: DONE_STATUSES.includes(t.status)
  }
}

async function listFunctions(docId, { detached = false } = {}) {
  const rows = await prisma.task.findMany({
    where: detached ? { detachedDocId: docId, requirementDocId: null, deletedAt: null } : { requirementDocId: docId, deletedAt: null },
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
// 0.8.0 类型 / 大小按需求文档校验规则拒绝(422 REQDOC_FILE_TYPE / REQDOC_FILE_TOO_LARGE), 上限 10 MB
const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(os.tmpdir(), 'fde-uploads'),
    filename: (req, file, cb) => {
      file.originalname = decodeOriginalName(file.originalname)
      cb(null, `${Date.now()}_${sanitizeFilename(file.originalname)}`)
    }
  }),
  limits: { fileSize: REQDOC_MAX_BYTES },
  fileFilter: (req, file, cb) => {
    const name = decodeOriginalName(file.originalname)
    const bad = checkFileMeta({ name, size: 0 })
    if (bad) {
      const err = new Error(bad.message)
      err.reqdocIssue = bad
      return cb(err)
    }
    cb(null, true)
  }
})

/** multer 的错误 → 校验 issue(类型 / 超大); 别的上传错误返回 null */
function uploadIssue(err, req) {
  if (err.reqdocIssue) return err.reqdocIssue
  if (err.code === 'LIMIT_FILE_SIZE') {
    // multer 超限即中断, 拿不到确切大小: 用请求体长度近似(含少量 multipart 开销)
    const size = Number(req.headers['content-length']) || REQDOC_MAX_BYTES + 1
    return checkFileMeta({ name: 'x.md', size: Math.max(size, REQDOC_MAX_BYTES + 1) })
  }
  return null
}

// multer 的 fileFilter/limits 错误转成 JSON(不走 Express 默认 500 HTML): 类型 / 大小 → 422 带完整校验结果
function uploadSingle(req, res, next) {
  upload.single('file')(req, res, async (err) => {
    if (err) {
      const bad = uploadIssue(err, req)
      if (bad) return sendDocError(res, rejectionError(decide({ blocking: [bad], strict: await strictMode() })))
      return sendDocError(res, new DocError('VALIDATION', err.message))
    }
    next()
  })
}

const strictMode = () => getSetting(STRICT_SETTING).catch(() => false)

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

/**
 * 上传件 → { docType, contentMd, images }(只解析, 不落存储; 0.8.0 先校验通过再存原件)。
 * 0.8.3 images = docx 里的图片(正文已写好 /uploads/... 地址), 校验通过后由调用方 saveDocxImages 落盘; 预检不落
 */
async function readUpload(file) {
  const name = file.originalname
  const buffer = await fs.promises.readFile(file.path)
  let docType
  let contentMd = null
  let images = []
  if (/\.(md|markdown)$/i.test(name)) {
    docType = 'MD'
    contentMd = buffer.toString('utf8').replace(/^\uFEFF/, '')
  } else if (/\.docx$/i.test(name)) {
    docType = 'DOCX'
    try { ({ markdown: contentMd, images } = await convertDocx(buffer)) } catch (e) {
      throw new DocError('VALIDATION', `docx 解析失败: ${e.message}`)
    }
  } else {
    docType = 'PDF'
    // PDF 只抽文本做预览, 不可编辑结构; 扫描件抽不出字 → 0.8.0 起按 REQDOC_EMPTY 拒绝
    try { contentMd = (await pdfText(buffer)).trim() || null } catch (e) {
      console.warn('[requirement-docs] pdf 抽文本失败:', e.message)
    }
  }
  return { docType, contentMd, images }
}

/** 本项目同名同版本(新建一律 v1)、未删除未作废的文档 */
async function findDuplicate(projectId, title, { version = 1, excludeId = null } = {}) {
  if (!projectId || !title) return null
  return prisma.requirementDoc.findFirst({
    where: { projectId, title, version, deletedAt: null, status: { not: 'VOIDED' }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true, docNo: true, version: true, status: true, title: true },
    orderBy: { id: 'asc' }
  })
}

/**
 * 0.8.0 一份文档的完整校验: 正文(空 / 0 功能 / 建议) + 可选同名检查 + 严格模式。
 * 上传预检、新建、提交评审都走这里, 保证前后两次是同一套规则
 */
async function validateDoc({ md, docType, projectId = null, title = null, checkDuplicate = false, excludeId = null }) {
  const c = contentChecks(md, { docType })
  const blocking = [...c.blocking]
  if (checkDuplicate) {
    const dup = duplicateIssue(await findDuplicate(projectId, title, { excludeId }))
    if (dup) blocking.push(dup)
  }
  return decide({ blocking, warnings: c.warnings, parse: c.parse, strict: await strictMode() })
}

const fileTitle = (file, contentMd, given) =>
  (String(given || '').trim() || firstHeading(contentMd) || file.originalname.replace(/\.[^.]+$/, '')).slice(0, 200)

// ---------------- 列表 / 新建 ----------------

/**
 * GET /?projectId=&status=&includeVoided=&includeDeleted=&sort= 列表: 标题/版本/状态/功能数(含完成数 doneCount)/最近审批结论/更新时间
 * 0.8.6 每行带 proposedAt / startedAt / launchAt + timeline 摘要; sort = launchAt_asc(默认, 上线时间最近优先) | launchAt_desc |
 *   startedAt_desc | updatedAt_desc, 没填日期的排最后
 * 0.7.7 每行另带 删除 / 作废信息、在途作废申请 voidRequest、当前用户可做的操作 viewer{canDelete, canRequestVoid, canDecideVoid, canRestore}
 * 0.8.8 execStatus=IN_PROGRESS,LAUNCHED 按执行状态筛(与 status 叠加); 每行带 execStatus / launchedAt / ownerId / ownerName /
 *   submittedByName / createdByName / approvedBy / approvedByName / approvedAt / isOverdue
 */
router.get('/', requirePermission('project.view'), wrap('list', async (req, res) => {
  if (!req.query.projectId) throw new DocError('VALIDATION', 'projectId 必填')
  const project = await scopedProject(req.user, req.query.projectId)
  if (!project) throw new DocError('NOT_FOUND', '项目不存在或无权访问')
  const sort = req.query.sort ? String(req.query.sort) : DEFAULT_LIST_SORT
  if (!LIST_SORTS.includes(sort)) throw new DocError('VALIDATION', `sort 只能是 ${LIST_SORTS.join(' / ')}`)
  const docs = sortDocs(await prisma.requirementDoc.findMany({
    where: { projectId: project.id, ...listFilterWhere(req.query) },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }]
  }), sort)
  const ids = docs.map(d => d.id)
  const [counts, doneCounts, decisions] = await Promise.all([
    ids.length ? prisma.task.groupBy({ by: ['requirementDocId'], where: { requirementDocId: { in: ids }, deletedAt: null }, _count: { _all: true } }) : [],
    // P1-b1 列表要显示「完成数/功能数」
    ids.length ? prisma.task.groupBy({ by: ['requirementDocId'], where: { requirementDocId: { in: ids }, deletedAt: null, status: { in: DONE_STATUSES } }, _count: { _all: true } }) : [],
    ids.length ? prisma.docApproval.findMany({ where: { docId: { in: ids }, action: { in: ['APPROVE', 'REJECT', 'VOID_APPROVE'] } }, orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }] }) : []
  ])
  const [pendings, mgr] = await Promise.all([
    ids.length ? prisma.docVoidRequest.findMany({ where: { docId: { in: ids }, status: 'PENDING' } }) : [],
    prisma.project.findUnique({ where: { id: project.id }, select: { managerId: true } })
  ])
  const pendingMap = new Map(pendings.map(v => [String(v.docId), v]))
  const basis = selfApproveBasis({ role: req.user.role, roleName: getRoleName(req.user.role), userId: uid(req), managerId: mgr?.managerId })
  const countMap = new Map(counts.map(c => [String(c.requirementDocId), c._count._all]))
  const doneMap = new Map(doneCounts.map(c => [String(c.requirementDocId), c._count._all]))
  const lastDecision = new Map()
  const lastApprove = new Map()   // 0.8.8 批准人 = 最近一条 APPROVE
  for (const a of decisions) {
    if (!lastDecision.has(String(a.docId))) lastDecision.set(String(a.docId), a)
    if (a.action === 'APPROVE' && !lastApprove.has(String(a.docId))) lastApprove.set(String(a.docId), a)
  }
  const names = await userNames([...docs.flatMap(docPeople), ...pendings.map(v => v.requestedBy), ...[...lastApprove.values()].map(a => a.operatorId)])
  res.json({
    code: 0,
    data: {
      list: docs.map(d => {
        const a = lastDecision.get(String(d.id))
        const pending = pendingMap.get(String(d.id)) || null
        return {
          ...docView(d, names, lastApprove.get(String(d.id)) || null),
          functionCount: countMap.get(String(d.id)) || 0,
          doneCount: doneMap.get(String(d.id)) || 0,
          lastDecision: a ? { action: a.action, operatorName: a.operatorName, decidedAt: a.decidedAt, comment: a.comment, docVersion: a.docVersion, selfApproved: a.selfApproved } : null,
          voidRequest: voidRequestView(pending, names),
          viewer: viewerDocActions(req, d, { managerId: mgr?.managerId, basis, pending })
        }
      }),
      total: docs.length,
      sort
    }
  })
}))

/**
 * POST / 新建: multipart(file + projectId [+ title]) 或 JSON {projectId, title, contentMd, docType:"MD"}
 * 0.8.6 两种方式都必须带 proposedAt / startedAt / launchAt('YYYY-MM-DD'): 缺 → 422 TIMELINE_REQUIRED(details.missing),
 *   格式不对 / 上线早于开始 → 422 TIMELINE_INVALID; 先于文件解析校验(不白解析一遍)
 * 返回 {id, docNo, version, status, proposedAt, startedAt, launchAt}
 */
router.post('/', requirePermission('task.create'), uploadSingle, wrap('create', async (req, res) => {
  try {
    const body = req.body || {}
    if (!body.projectId) throw new DocError('VALIDATION', 'projectId 必填')
    const project = await scopedProject(req.user, body.projectId)
    if (!project) throw new DocError('NOT_FOUND', '项目不存在或无权访问')
    const timeline = parseTimeline(body)

    let data
    let validation
    if (req.file) {
      // 0.8.0 二次校验: 不信弹窗里的预检结果, 按这次真正收到的文件重新解析 + 校验; 不通过 422, 原件不落存储
      const { images, ...parsed } = await readUpload(req.file)
      const title = fileTitle(req.file, parsed.contentMd, body.title)
      validation = await validateDoc({ md: parsed.contentMd, docType: parsed.docType, projectId: project.id, title, checkDuplicate: true })
      if (validation.blocked) throw rejectionError(validation)
      const up = await uploadFile(req.file)
      await saveDocxImages(images)   // 0.8.3 正文里的 ![](/uploads/fde/docx/...) 对应的文件
      data = { ...parsed, title, originalFile: up.key, originalName: req.file.originalname }
    } else {
      const docType = String(body.docType || 'MD').toUpperCase()
      if (docType !== 'MD') throw new DocError('VALIDATION', '在线新建只支持 docType=MD; DOCX / PDF 请上传文件(字段名 file)')
      const contentMd = typeof body.contentMd === 'string' ? body.contentMd : ''
      const title = String(body.title || '').trim() || firstHeading(contentMd)
      if (!title) throw new DocError('VALIDATION', 'title 必填')
      data = { docType, contentMd, originalFile: null, originalName: null, title: title.slice(0, 200) }
      // 在线写的是草稿, 正文规则到「提交评审」时再拦; 新建时只拦同名
      const dup = duplicateIssue(await findDuplicate(project.id, data.title))
      if (dup) throw rejectionError(decide({ blocking: [dup], strict: await strictMode() }))
    }
    if (!DOC_TYPES.includes(data.docType)) throw new DocError('VALIDATION', `docType 只能是 ${DOC_TYPES.join('/')}`)

    const doc = await createDoc(prisma, { projectId: project.id, status: 'DRAFT', createdBy: uid(req), ...data, ...timeline })
    await logInternalAction(req, 'REQDOC_CREATE', {
      resourceType: 'requirement_doc', resourceId: doc.id,
      details: {
        projectId: String(project.id), docNo: doc.docNo, title: doc.title, docType: doc.docType, status: doc.status,
        proposedAt: dayStr(doc.proposedAt), startedAt: dayStr(doc.startedAt), launchAt: dayStr(doc.launchAt)
      }
    })
    res.json({
      code: 0,
      data: {
        id: doc.id, docNo: doc.docNo, version: doc.version, status: doc.status, docType: doc.docType, title: doc.title,
        proposedAt: dayStr(doc.proposedAt), startedAt: dayStr(doc.startedAt), launchAt: dayStr(doc.launchAt), timeline: timelineSummary(doc),
        ...(validation ? { validation } : {})
      }
    })
  } finally {
    if (req.file?.path) fs.promises.unlink(req.file.path).catch(() => {})
  }
}))

/**
 * 0.8.0 POST /validate 上传弹窗预检(不建文档、不存原件): multipart(file [+ projectId, title]) 或 JSON {contentMd [, projectId, title]}。
 * 一律 200, data = 校验结果 {verdict, blocked, blocking[], warnings[], summary, parse, strict, specUrl, templateUrl} + {title, docType, fileName};
 * 带 projectId 时另查同名同版本。真正新建(POST /)时服务端会按收到的文件再校验一遍
 */
router.post('/validate', requirePermission('task.create'), (req, res, next) => {
  upload.single('file')(req, res, async (err) => {
    if (!err) return next()
    const bad = uploadIssue(err, req)
    if (!bad) return sendDocError(res, new DocError('VALIDATION', err.message))
    res.json({ code: 0, data: { ...decide({ blocking: [bad], strict: await strictMode() }), title: null, docType: null, fileName: null } })
  })
}, wrap('validate', async (req, res) => {
  try {
    const body = req.body || {}
    let project = null
    if (body.projectId) {
      project = await scopedProject(req.user, body.projectId)
      if (!project) throw new DocError('NOT_FOUND', '项目不存在或无权访问')
    }
    let md, docType, title, fileName = null
    if (req.file) {
      ;({ contentMd: md, docType } = await readUpload(req.file))
      title = fileTitle(req.file, md, body.title)
      fileName = req.file.originalname
    } else {
      md = typeof body.contentMd === 'string' ? body.contentMd : ''
      docType = 'MD'
      title = (String(body.title || '').trim() || firstHeading(md) || '').slice(0, 200) || null
    }
    const result = await validateDoc({ md, docType, projectId: project?.id, title, checkDuplicate: !!project && !!title })
    res.json({ code: 0, data: { ...result, title, docType, fileName } })
  } finally {
    if (req.file?.path) fs.promises.unlink(req.file.path).catch(() => {})
  }
}))

/** 0.8.0 GET /validation-rules 校验规则清单 + 当前是否严格模式(规范页 / 上传弹窗展示用, 登录即可看) */
router.get('/validation-rules', wrap('rules', async (req, res) => {
  res.json({
    code: 0,
    data: {
      rules: RULES, suggestions: SUGGESTIONS, strict: await strictMode(),
      maxBytes: REQDOC_MAX_BYTES, exts: REQDOC_EXTS, minItems: MIN_ITEMS, specUrl: SPEC_PATH, templateUrl: TEMPLATE_PATH
    }
  })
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

// ---------------- 0.8.8 筛选项 ----------------

/**
 * GET /filters?projectId= 列表筛选项 + 负责人下拉:
 *   { statuses, execStatuses[{value,label}], sorts, owners[{id,name}](项目负责人 + 在册成员, 账号启用) }
 */
router.get('/filters', requirePermission('project.view'), wrap('filters', async (req, res) => {
  if (!req.query.projectId) throw new DocError('VALIDATION', 'projectId 必填')
  const project = await scopedProject(req.user, req.query.projectId)
  if (!project) throw new DocError('NOT_FOUND', '项目不存在或无权访问')
  const team = await projectTeam(project.id)
  res.json({
    code: 0,
    data: {
      statuses: [...DOC_STATUSES],
      execStatuses: EXEC_STATUSES.map(v => ({ value: v, label: EXEC_LABELS[v] })),
      sorts: LIST_SORTS,
      owners: [...team].map(([id, name]) => ({ id, name }))
    }
  })
}))

// ---------------- 详情 / 修改 ----------------

/** GET /:id 详情: contentMd、原件下载地址、功能清单、评论数、审批轨迹 */
router.get('/:id', requirePermission('project.view'), wrap('detail', async (req, res) => {
  const doc = await loadDoc(req)
  const [functions, commentCount, openCommentCount, approvals, selfBasis, voidRequests, project, acceptanceFiles] = await Promise.all([
    listFunctions(doc.id),
    prisma.docComment.count({ where: { docId: doc.id } }),
    prisma.docComment.count({ where: { docId: doc.id, resolvedAt: null } }),
    prisma.docApproval.findMany({ where: { docId: doc.id }, orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }] }),
    viewerSelfApproveBasis(req, doc),
    prisma.docVoidRequest.findMany({ where: { docId: doc.id }, orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }] }),
    prisma.project.findUnique({ where: { id: doc.projectId }, select: { managerId: true } }),
    acceptanceFileCount(doc.id)
  ])
  // 0.7.7 DETACH 作废后功能已解除绑定, 详情仍要能列出「当时挂在这份文档下」的功能(只读)
  const detachedFunctions = doc.status === 'VOIDED' && doc.voidHandleFunctions === 'DETACH' ? await listFunctions(doc.id, { detached: true }) : []
  const pending = voidRequests.find(v => v.status === 'PENDING') || null
  const approval = [...approvals].reverse().find(a => a.action === 'APPROVE') || null
  const names = await userNames([...docPeople(doc), ...voidRequests.flatMap(v => [v.requestedBy, v.decidedBy]), approval?.operatorId])
  res.json({
    code: 0,
    data: {
      ...docView(doc, names, approval),
      acceptanceFileCount: acceptanceFiles,   // 0.8.22 未删签字件条数(标上线前要 ≥1)
      contentMd: doc.contentMd,
      functions, functionCount: functions.length, doneCount: functions.filter(f => f.done).length, completionRate: completionRate(functions),
      commentCount, openCommentCount,
      approvals: approvals.map(a => ({ id: a.id, docVersion: a.docVersion, action: a.action, operatorId: a.operatorId, operatorName: a.operatorName, decidedAt: a.decidedAt, comment: a.comment, selfApproved: a.selfApproved })),
      // 0.7.3 当前用户能否批准自己提交的文档(前端据此显示「批准（自批）」); basis 见 selfApproveBasis
      viewerSelfApprove: { allowed: selfBasis.length > 0, basis: selfBasis },
      // 0.7.7 在途作废申请(没有为 null) + 全部作废申请历史 + 当前用户可做的移除 / 作废操作
      voidRequest: voidRequestView(pending, names),
      voidRequests: voidRequests.map(v => voidRequestView(v, names)),
      detachedFunctions,
      viewer: viewerDocActions(req, doc, { managerId: project?.managerId, basis: selfBasis, pending })
    }
  })
}))

/** PUT /:id 改内容(仅 DRAFT / REJECTED, 且仅创建人或 ADMIN); 版本不变, 不记 doc_approval, 记 audit */
router.put('/:id', requirePermission('task.edit'), wrap('update', async (req, res) => {
  const doc = await loadDoc(req)
  if (String(doc.createdBy) !== String(uid(req)) && !isAdmin(req)) throw new DocError('FORBIDDEN', '只有文档创建人或管理员能修改内容')
  assertNotVoided(doc, '修改内容')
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
  const names = await userNames(docPeople(fresh))
  res.json({ code: 0, data: { ...docView(fresh, names), contentMd: fresh.contentMd } })
}))

/**
 * 0.8.6 PATCH /:id/timeline {proposedAt, startedAt, launchAt} 改时间 / 老文档补录 —— 只改三个日期, 不动正文 / 状态 / 版本 / 审批:
 *   ADMIN / 本项目负责人: 任何状态(含已批准、LEGACY); 创建人: 仅自己的草稿 / 已驳回; 其余 403 FORBIDDEN。
 *   三者必填, 校验同新建(422 TIMELINE_REQUIRED / TIMELINE_INVALID); 已作废 409 DOC_VOIDED; 不在范围 / 已删 404。
 *   有变化写审计 REQDOC_TIME_EDIT(before / after); 没变化 changed=false 不写
 */
router.patch('/:id/timeline', requirePermission('project.view'), wrap('timeline', async (req, res) => {
  const doc = await loadDoc(req)
  const project = await prisma.project.findUnique({ where: { id: doc.projectId }, select: { managerId: true } })
  assertNotVoided(doc, '修改时间')
  if (!canEditTimeline(req, doc, project?.managerId)) {
    throw new DocError('FORBIDDEN', '只有管理员(ADMIN)或本项目负责人可以修改需求文档的时间(创建人只能改自己的草稿 / 已驳回文档)')
  }
  const next = parseTimeline(req.body || {})
  const before = Object.fromEntries(TIMELINE_FIELDS.map(f => [f, dayStr(doc[f])]))
  const after = Object.fromEntries(TIMELINE_FIELDS.map(f => [f, dayStr(next[f])]))
  const changedFields = TIMELINE_FIELDS.filter(f => before[f] !== after[f])
  let fresh = doc
  if (changedFields.length) {
    // 只写三个日期列; updatedAt 跟着变(列表「最近更新」)
    fresh = await prisma.requirementDoc.update({ where: { id: doc.id }, data: next })
    await logInternalAction(req, 'REQDOC_TIME_EDIT', {
      resourceType: 'requirement_doc', resourceId: doc.id,
      details: { docNo: doc.docNo, status: doc.status, version: doc.version, fields: changedFields, before, after, backfill: !before.launchAt }
    })
  }
  res.json({ code: 0, data: { ...(await freshDocView(fresh.id)), changed: changedFields.length > 0, fields: changedFields } })
}))

// ---------------- 0.8.8 执行状态 / 负责人 ----------------

/** 取文档(含已删, 以便返回 409 而不是 404) + 项目负责人, 校验 ADMIN / 项目负责人, 再看能不能改 */
async function loadExecDoc(req, { forOwner = false } = {}) {
  const doc = await loadDoc(req, req.params.id, { withDeleted: true })
  const project = await prisma.project.findUnique({ where: { id: doc.projectId }, select: { managerId: true } })
  if (!canManageExec({ userId: uid(req), role: req.user.role, managerId: project?.managerId })) {
    throw new DocError('FORBIDDEN', forOwner ? '只有管理员(ADMIN)或本项目负责人可以改派负责人' : '只有管理员(ADMIN)或本项目负责人可以修改执行状态')
  }
  const blocked = execBlocker(doc, { forOwner })
  if (blocked) throw blocked
  return { doc, managerId: project?.managerId ?? null }
}

/**
 * POST /:id/exec-status {execStatus: 'IN_PROGRESS'|'LAUNCHED', launchedAt?: 'YYYY-MM-DD'}
 *   LAUNCHED = 标记已上线(launchedAt 默认今天, 不能晚于今天); IN_PROGRESS = 撤回上线(清空 launchedAt)
 *   权限 ADMIN / 项目负责人(403); 已作废 / 已删 409; 未批准 409 EXEC_NOT_ALLOWED; 有变化写审计 REQDOC_EXEC_STATUS; 返回最新文档(changed)
 *   0.8.22 从非已上线 → 已上线时没有验收材料(kind=ACCEPTANCE 未删附件) → 422 DOC_ACCEPTANCE_FILE_REQUIRED(8396),
 *          details { accepted, hasAcceptanceFile: false, hint }; 撤回上线 / 存量已上线改日期不查
 */
router.post('/:id/exec-status', requirePermission('project.view'), wrap('exec-status', async (req, res) => {
  const { doc: loaded } = await loadExecDoc(req)
  const next = parseExecBody(req.body || {})
  // 锁文档行: 「查有没有验收材料 → 改执行状态」与签字件删除互斥(删最后一份签字件也锁同一行)
  const out = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM requirement_doc WHERE id = ${loaded.id} FOR UPDATE`
    const doc = await tx.requirementDoc.findUnique({ where: { id: loaded.id } })
    const blocked = execBlocker(doc)
    if (blocked) throw blocked.kind === 'DOC_VOIDED' || blocked.kind === 'DOC_DELETED' ? new DocError('DOC_VOIDED', '文档状态已变化(已作废或已删除), 请刷新') : blocked
    // 0.8.22 从非已上线标已上线: 必须已上传验收材料(签字件); 撤回上线 / 存量已上线改日期不查
    if (next.execStatus === 'LAUNCHED' && doc.execStatus !== 'LAUNCHED') {
      const n = await tx.requirementDocAttachment.count({ where: { docId: doc.id, kind: 'ACCEPTANCE', deletedAt: null } })
      const issue = launchAcceptanceIssue(doc, next.execStatus, n)
      if (issue) throw issue
    }
    const before = { execStatus: doc.execStatus, launchedAt: dayStr(doc.launchedAt) }
    const after = { execStatus: next.execStatus, launchedAt: dayStr(next.launchedAt) }
    const changed = before.execStatus !== after.execStatus || before.launchedAt !== after.launchedAt
    if (changed) await tx.requirementDoc.update({ where: { id: doc.id }, data: { execStatus: next.execStatus, launchedAt: next.launchedAt } })
    return { doc, before, after, changed }
  })
  const { doc, before, after, changed } = out
  if (changed) {
    await logInternalAction(req, 'REQDOC_EXEC_STATUS', {
      resourceType: 'requirement_doc', resourceId: doc.id,
      details: {
        docNo: doc.docNo, status: doc.status, before, after,
        summary: next.execStatus === 'LAUNCHED' ? `标记已上线（${after.launchedAt}）` : (before.execStatus === 'LAUNCHED' ? '撤回上线' : '设为进行中'),
        ...(doc.acceptedAt ? { accepted: true } : {})
      }
    })
  }
  res.json({ code: 0, data: { ...(await freshDocView(doc.id)), changed } })
}))

/**
 * POST /:id/owner {ownerId} 改派执行负责人(ownerId=null 清空); 必须是项目负责人或在册成员(422 OWNER_INVALID)
 *   权限 ADMIN / 项目负责人(403); 已作废 / 已删 409; 有变化写审计 REQDOC_OWNER; 返回最新文档(changed)
 */
router.post('/:id/owner', requirePermission('project.view'), wrap('owner', async (req, res) => {
  const { doc } = await loadExecDoc(req, { forOwner: true })
  const ownerId = parseOwnerBody(req.body || {})
  if (ownerId != null) {
    const team = await projectTeam(doc.projectId)
    if (!team.has(String(ownerId))) throw new DocError('OWNER_INVALID', '负责人必须是本项目的负责人或在册成员', { ownerId: String(ownerId) })
  }
  const changed = String(doc.ownerId ?? '') !== String(ownerId ?? '')
  if (changed) {
    await prisma.requirementDoc.update({ where: { id: doc.id }, data: { ownerId } })
    const names = await userNames([doc.ownerId, ownerId])
    await logInternalAction(req, 'REQDOC_OWNER', {
      resourceType: 'requirement_doc', resourceId: doc.id,
      details: {
        docNo: doc.docNo,
        before: doc.ownerId != null ? { id: String(doc.ownerId), name: names.get(String(doc.ownerId)) || null } : null,
        after: ownerId != null ? { id: String(ownerId), name: names.get(String(ownerId)) || null } : null
      }
    })
  }
  res.json({ code: 0, data: { ...(await freshDocView(doc.id)), changed } })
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
  // 0.8.8 批准 → 执行状态 待开始 自动变 进行中; 负责人为空则取项目负责人(项目没有就留空)
  const managerId = action === 'APPROVE'
    ? (await prisma.project.findUnique({ where: { id: doc.projectId }, select: { managerId: true } }))?.managerId ?? null
    : null
  const approval = await prisma.$transaction(async tx => {
    const r = await tx.requirementDoc.updateMany({ where: { id: doc.id, status: doc.status, deletedAt: null }, data })
    if (!r.count) throw new DocError('STATE_INVALID', '文档状态已被他人改变, 请刷新', { status: doc.status })
    if (action === 'APPROVE') {
      await tx.requirementDoc.updateMany({ where: { id: doc.id, execStatus: 'NOT_STARTED' }, data: { execStatus: 'IN_PROGRESS' } })
      if (managerId != null) await tx.requirementDoc.updateMany({ where: { id: doc.id, ownerId: null }, data: { ownerId: managerId } })
    }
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
  const exec = action === 'APPROVE'
    ? await prisma.requirementDoc.findUnique({ where: { id: doc.id }, select: { execStatus: true, ownerId: true } })
    : null
  return {
    id: doc.id, docNo: doc.docNo, version: doc.version, status: to,
    ...(exec ? { execStatus: exec.execStatus, ownerId: exec.ownerId } : {}),
    approval: { id: approval.id, action, operatorName: approval.operatorName, decidedAt: approval.decidedAt, comment, selfApproved }
  }
}

const optComment = body => {
  const c = typeof body?.comment === 'string' ? body.comment.trim() : ''
  return c ? c.slice(0, 5000) : null
}

/** POST /:id/submit DRAFT|REJECTED → PENDING_REVIEW */
router.post('/:id/submit', requirePermission('task.create'), wrap('submit', async (req, res) => {
  // 0.8.0 提交评审前按当前正文再校验一遍(上传后改过内容 / 换成散文 → 422, 与上传时同一套规则)
  const check = async doc => {
    const v = await validateDoc({ md: doc.contentMd, docType: doc.docType })
    if (v.blocked) throw rejectionError(v)
  }
  res.json({ code: 0, data: await transition(req, 'SUBMIT', { comment: optComment(req.body), check }) })
}))

/** 0.8.0 GET /:id/validation 当前正文的校验结果(详情页提交按钮据此禁用 + 显示红 / 黄条) */
router.get('/:id/validation', requirePermission('project.view'), wrap('validation', async (req, res) => {
  const doc = await loadDoc(req)
  res.json({ code: 0, data: await validateDoc({ md: doc.contentMd, docType: doc.docType }) })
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

// ---------------- 0.7.7 移除(草稿 / 已驳回, 不审批) ----------------

async function operatorName(req) {
  const me = await prisma.user.findUnique({ where: { id: uid(req) }, select: { name: true, username: true } })
  return (me?.name || me?.username || '').slice(0, 100)
}

/**
 * DELETE /:id 草稿 / 已驳回直接软删(deleted_at + deleted_by), 不审批。
 *   权限: 创建人 / 提交人本人 / ADMIN / 本项目负责人, 其他人 403
 *   审批中 → 409 DELETE_NOT_ALLOWED(next=REVOKE, 先撤回); 已批准 → 409(next=VOID, 走作废申请)
 *   文档下已拆解的功能不删: 解除绑定转为手工创建(requirementDocId=null, detachedDocId=本文档, 恢复时挂回)
 */
router.delete('/:id', requirePermission('task.create'), wrap('delete', async (req, res) => {
  const doc = await loadDoc(req)
  const project = await prisma.project.findUnique({ where: { id: doc.projectId }, select: { managerId: true } })
  if (!canDeleteDoc(doc, { userId: uid(req), role: req.user.role, managerId: project?.managerId })) {
    throw new DocError('FORBIDDEN', '只有提交人本人、管理员或项目负责人能删除这份文档')
  }
  assertDeletable(doc.status)
  const now = new Date()
  const detached = await prisma.$transaction(async tx => {
    // CAS: 读后被提交 / 批准了就不删
    const r = await tx.requirementDoc.updateMany({ where: { id: doc.id, status: doc.status, deletedAt: null }, data: { deletedAt: now, deletedBy: uid(req) } })
    if (!r.count) throw new DocError('STATE_INVALID', '文档状态已被他人改变, 请刷新', { status: doc.status })
    const tasks = await tx.task.findMany({ where: { requirementDocId: doc.id, deletedAt: null }, select: { id: true } })
    if (tasks.length) {
      await tx.task.updateMany({ where: { id: { in: tasks.map(t => t.id) } }, data: { requirementDocId: null, detachedDocId: doc.id, fromVoidedDoc: false } })
    }
    return tasks.map(t => String(t.id))
  })
  await logInternalAction(req, 'REQDOC_DELETE', {
    resourceType: 'requirement_doc', resourceId: doc.id,
    details: { docNo: doc.docNo, title: doc.title, status: doc.status, version: doc.version, detachedTaskIds: detached }
  })
  res.json({ code: 0, data: { id: doc.id, docNo: doc.docNo, deleted: true, deletedAt: now, detachedCount: detached.length } })
}))

/** POST /:id/restore 恢复软删(仅 ADMIN): 状态不变, 删除时解除绑定、之后没被挂到别处的功能重新挂回 */
router.post('/:id/restore', requirePermission('project.view'), wrap('restore', async (req, res) => {
  if (!isAdmin(req)) throw new DocError('FORBIDDEN', '只有管理员能恢复已删除的需求文档')
  const doc = await loadDoc(req, req.params.id, { withDeleted: true })
  if (!doc.deletedAt) throw new DocError('STATE_INVALID', '文档没有被删除, 不需要恢复', { status: doc.status })
  const rebound = await prisma.$transaction(async tx => {
    const r = await tx.requirementDoc.updateMany({ where: { id: doc.id, deletedAt: { not: null } }, data: { deletedAt: null, deletedBy: null } })
    if (!r.count) throw new DocError('STATE_INVALID', '文档状态已被他人改变, 请刷新')
    const back = await tx.task.updateMany({
      where: { detachedDocId: doc.id, requirementDocId: null, fromVoidedDoc: false, deletedAt: null },
      data: { requirementDocId: doc.id, detachedDocId: null }
    })
    return back.count
  })
  await logInternalAction(req, 'REQDOC_RESTORE', {
    resourceType: 'requirement_doc', resourceId: doc.id,
    details: { docNo: doc.docNo, status: doc.status, deletedAt: doc.deletedAt, deletedBy: doc.deletedBy ? String(doc.deletedBy) : null, reboundCount: rebound }
  })
  res.json({ code: 0, data: { id: doc.id, docNo: doc.docNo, status: doc.status, deleted: false, reboundCount: rebound } })
}))

// ---------------- 0.7.7 作废(已批准, 必须审批) ----------------

const voidApproval = (tx, { doc, action, req, name, now, comment, selfApproved = false }) => tx.docApproval.create({
  data: { docId: doc.id, docVersion: doc.version, action, operatorId: uid(req), operatorName: name, decidedAt: now, comment, selfApproved }
})

/**
 * POST /:id/void-requests {reason(≥5 字), handleFunctions: DETACH|ARCHIVE} 申请作废已批准的文档
 *   权限: milestone.manage(工程师 403); 文档须 APPROVED; 已有在途申请 → 409 VOID_PENDING
 *   写 doc_void_request(PENDING) + doc_approval(VOID_SUBMIT, comment=原因); 文档状态不变, 等审批
 */
router.post('/:id/void-requests', requirePermission('milestone.manage'), wrap('void-submit', async (req, res) => {
  const doc = await loadDoc(req)
  if (doc.status !== 'APPROVED') {
    const hint = ['DRAFT', 'REJECTED'].includes(doc.status) ? '草稿 / 已驳回的文档直接删除即可, 不需要作废' : `当前状态 ${doc.status} 不能申请作废(仅已批准的文档)`
    throw new DocError('STATE_INVALID', hint, { status: doc.status })
  }
  const { reason, handleFunctions } = parseVoidRequestBody(req.body)
  const existing = await prisma.docVoidRequest.findFirst({ where: { docId: doc.id, status: 'PENDING' } })
  if (existing) throw new DocError('VOID_PENDING', '这份文档已有作废申请在审批中, 请等审批结果', { voidRequestId: existing.id })
  const name = await operatorName(req)
  const now = new Date()
  const affectedCount = await prisma.task.count({ where: { requirementDocId: doc.id, deletedAt: null } })
  let vr
  try {
    vr = await prisma.$transaction(async tx => {
      const v = await tx.docVoidRequest.create({
        data: { docId: doc.id, docVersion: doc.version, reason, handleFunctions, status: 'PENDING', pendingSlot: 'PENDING', requestedBy: uid(req), requestedAt: now }
      })
      // 申请期间文档仍须是已批准(并发下被别的流程改了就不提)
      const still = await tx.requirementDoc.count({ where: { id: doc.id, status: 'APPROVED', deletedAt: null } })
      if (!still) throw new DocError('STATE_INVALID', '文档状态已被他人改变, 请刷新')
      await voidApproval(tx, { doc, action: 'VOID_SUBMIT', req, name, now, comment: reason })
      return v
    })
  } catch (e) {
    if (e.code === 'P2002') throw new DocError('VOID_PENDING', '这份文档已有作废申请在审批中, 请等审批结果')
    throw e
  }
  await logInternalAction(req, 'REQDOC_VOID_SUBMIT', {
    resourceType: 'requirement_doc', resourceId: doc.id,
    details: { voidRequestId: String(vr.id), version: doc.version, reason, handleFunctions, affectedCount }
  })
  const names = await userNames([vr.requestedBy])
  res.json({ code: 0, data: { ...voidRequestView(vr, names), affectedCount } })
}))

/** 取在途作废申请 + 审批人校验(ADMIN / 总经理 / 本项目负责人); 返回 {doc, vr, basis, selfApproved} */
async function loadPendingVoid(req) {
  const doc = await loadDoc(req)
  const rid = toBigInt(req.params.rid)
  const vr = rid ? await prisma.docVoidRequest.findFirst({ where: { id: rid, docId: doc.id } }) : null
  if (!vr) throw new DocError('NOT_FOUND', '作废申请不存在')
  if (vr.status !== 'PENDING') throw new DocError('STATE_INVALID', `这条作废申请已${vr.status === 'APPROVED' ? '批准' : '驳回'}, 不能重复审批`, { status: vr.status })
  const basis = await viewerSelfApproveBasis(req, doc)
  if (!basis.length) throw new DocError('FORBIDDEN', '作废审批只能由管理员、总经理或本项目负责人处理')
  return { doc, vr, basis, selfApproved: String(vr.requestedBy) === String(uid(req)) }
}

/**
 * POST /:id/void-requests/:rid/approve {comment?}
 *   通过: 文档 → VOIDED(voided_at / voided_by / void_reason / void_handle_functions 入库), 按申请处理功能:
 *     DETACH  功能保留, 解除绑定(requirementDocId=null, detachedDocId=本文档, fromVoidedDoc=true)
 *     ARCHIVE 功能一并归档(status=ARCHIVED, archivedAt=now; 看板默认不显示)
 *   申请人自己批(在审批人之列)→ selfApproved=true(沿用 0.7.3 自批口径)
 */
router.post('/:id/void-requests/:rid/approve', requirePermission('milestone.manage'), wrap('void-approve', async (req, res) => {
  const { doc, vr, basis, selfApproved } = await loadPendingVoid(req)
  if (doc.status !== 'APPROVED') throw new DocError('STATE_INVALID', `文档当前状态 ${doc.status}, 不能作废`, { status: doc.status })
  const comment = optComment(req.body)
  const name = await operatorName(req)
  const now = new Date()
  const affected = await prisma.$transaction(async tx => {
    const okVr = await tx.docVoidRequest.updateMany({ where: { id: vr.id, status: 'PENDING' }, data: { status: 'APPROVED', pendingSlot: null, decidedBy: uid(req), decidedAt: now, decideComment: comment, selfApproved } })
    if (!okVr.count) throw new DocError('STATE_INVALID', '这条作废申请已被他人处理, 请刷新')
    const okDoc = await tx.requirementDoc.updateMany({
      where: { id: doc.id, status: 'APPROVED', deletedAt: null },
      data: { status: 'VOIDED', voidedAt: now, voidedBy: uid(req), voidReason: vr.reason, voidHandleFunctions: vr.handleFunctions }
    })
    if (!okDoc.count) throw new DocError('STATE_INVALID', '文档状态已被他人改变, 请刷新')
    const tasks = await tx.task.findMany({ where: { requirementDocId: doc.id, deletedAt: null }, select: { id: true, status: true, archivedAt: true } })
    const done = []
    for (const t of tasks) {
      const patch = voidTaskPatch(vr.handleFunctions, t, doc.id, now)
      if (!patch) continue
      await tx.task.update({ where: { id: t.id }, data: patch })
      if (patch.status && patch.status !== t.status) {
        await logStatusChange(tx, { taskId: t.id, from: t.status, to: patch.status, operatorId: uid(req), note: `需求文档 ${doc.docNo || ''} 作废, 功能一并归档`, at: now })
      }
      done.push({ id: String(t.id), from: t.status })
    }
    await tx.docVoidRequest.update({ where: { id: vr.id }, data: { affected: done } })
    await voidApproval(tx, { doc, action: 'VOID_APPROVE', req, name, now, comment, selfApproved })
    return done
  })
  await logInternalAction(req, 'REQDOC_VOID_APPROVE', {
    resourceType: 'requirement_doc', resourceId: doc.id,
    details: {
      voidRequestId: String(vr.id), from: 'APPROVED', to: 'VOIDED', version: doc.version, handleFunctions: vr.handleFunctions,
      affected, ...(comment ? { comment } : {}),
      ...(selfApproved ? { selfApproved: true, selfApproveBasis: basis, summary: selfApproveSummary(basis) } : {})
    }
  })
  res.json({
    code: 0,
    data: { id: doc.id, docNo: doc.docNo, status: 'VOIDED', voidedAt: now, handleFunctions: vr.handleFunctions, affectedCount: affected.length, selfApproved, voidRequestId: vr.id }
  })
}))

/** POST /:id/void-requests/:rid/reject {comment(必填)} 驳回: 文档保持已批准, 写 VOID_REJECT 轨迹; 申请人可再提 */
router.post('/:id/void-requests/:rid/reject', requirePermission('milestone.manage'), wrap('void-reject', async (req, res) => {
  const { doc, vr, selfApproved } = await loadPendingVoid(req)
  const comment = optComment(req.body)
  if (!comment) throw new DocError('COMMENT_REQUIRED', '驳回作废必须填写意见(comment)')
  const name = await operatorName(req)
  const now = new Date()
  await prisma.$transaction(async tx => {
    const ok = await tx.docVoidRequest.updateMany({ where: { id: vr.id, status: 'PENDING' }, data: { status: 'REJECTED', pendingSlot: null, decidedBy: uid(req), decidedAt: now, decideComment: comment, selfApproved } })
    if (!ok.count) throw new DocError('STATE_INVALID', '这条作废申请已被他人处理, 请刷新')
    await voidApproval(tx, { doc, action: 'VOID_REJECT', req, name, now, comment, selfApproved })
  })
  await logInternalAction(req, 'REQDOC_VOID_REJECT', {
    resourceType: 'requirement_doc', resourceId: doc.id,
    details: { voidRequestId: String(vr.id), version: doc.version, comment }
  })
  res.json({ code: 0, data: { id: doc.id, docNo: doc.docNo, status: doc.status, voidRequestId: vr.id, voidRequestStatus: 'REJECTED' } })
}))

// ---------------- 功能拆解 ----------------

/**
 * 0.7.0 P1-b2 批准后只读: 解析 / 确认入库只在 DRAFT / REJECTED; 评审中、已批准 → 409(已批准提示走新版本), LEGACY → 400(走迁移)
 * 0.7.5 例外: 已批准但还没有任何功能(批准后未拆解)的文档, 允许首次拆解 —— 只是把批准的范围落成功能, 不改文档;
 *   一旦有了功能就恢复只读(重新解析 / 改功能仍走新版本)
 */
/** 0.7.7 已作废的文档只读: 不能再评论 / 标注 / 拆解 / 排计划 */
function assertNotVoided(doc, what = '修改') {
  if (doc.status === 'VOIDED') throw new DocError('DOC_VOIDED', `文档已作废, 只读, 不能${what}`, { status: doc.status })
}

async function assertFunctionsEditable(doc) {
  assertNotVoided(doc, '重新解析 / 确认入库')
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
  const r = parseFunctions(doc.contentMd, { plainText: doc.docType === 'PDF' })
  // 0.8.0 同一套校验的 warnings[] / blocking[](blocking 在这里只可能是严格模式拦下的建议)
  const validation = decide({ ...contentChecks(doc.contentMd, { docType: doc.docType }), strict: await strictMode() })
  res.json({ code: 0, data: { docId: doc.id, version: doc.version, total: r.items.length, ...r, validation } })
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
    name,
    title: name.slice(0, 200),
    description: it.description == null ? null : String(it.description).trim() || null,
    // 0.8.1 交互要求(必填, 见 confirm)
    interaction: it.interaction == null ? null : String(it.interaction).trim().slice(0, INTERACTION_MAX) || null,
    acceptanceCriteria: acceptanceToJson(it.acceptanceCriteria),
    priority: normalizePriority(it.priority),
    planBucket,
    // P2-a: 没带 planBucket 的条目更新时不动已有计划(计划可能已在功能清单里单独设过)
    hasPlan: Object.prototype.hasOwnProperty.call(it, 'planBucket')
  }
}

/**
 * POST /:id/functions/confirm {items:[...], waiveInteraction?} 人工确认(可删可改后)落 tasks。
 * 同一文档里 itemNo 已有对应功能的按 itemNo 更新(重复确认不重复建), 其余新建; 不在清单里的旧功能不动
 * 0.8.1 每条功能必须带交互要求(items[].interaction): 有空的 → 422 INTERACTION_REQUIRED, message 指到第几条, data.missing 全部列出;
 *   按编号更新、且已有功能里已写过交互要求的不算缺(不覆盖, 保留原值)。
 *   waiveInteraction:true 显式豁免: 放行, 缺的那几条标 interaction_waived(「交互待补」), 记审计 REQDOC_INTERACTION_WAIVE 一条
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

  const waive = req.body?.waiveInteraction === true
  const known = nos.length
    ? await prisma.task.findMany({ where: { requirementDocId: doc.id, docItemNo: { in: nos }, deletedAt: null }, select: { docItemNo: true, interactionRequirement: true } })
    : []
  const keepIx = new Set(known.filter(t => t.interactionRequirement && t.interactionRequirement.trim()).map(t => t.docItemNo))
  const gaps = interactionGaps(items.map(it => ({ ...it, interaction: it.interaction || (it.itemNo && keepIx.has(it.itemNo) ? 'kept' : null) })))
  if (gaps.length && !waive) {
    throw new DocError('INTERACTION_REQUIRED', interactionGapMessage(gaps), { missing: gaps, total: items.length, hint: INTERACTION_HINT, canWaive: true })
  }
  const gapIdx = new Set(gaps.map(g => g.index - 1))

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
    const waived = []
    for (const [i, it] of items.entries()) {
      const data = {
        title: it.title, description: it.description, priority: it.priority, docItemNo: it.itemNo,
        acceptanceCriteria: it.acceptanceCriteria ?? Prisma.DbNull, planBucket: it.planBucket
      }
      // 0.8.1 交互要求: 有值写值并清掉「交互待补」; 豁免的标待补; 已有功能里写过的不带值时保留原值(两个字段都不动)
      if (it.interaction) Object.assign(data, { interactionRequirement: it.interaction, interactionWaived: false })
      else if (gapIdx.has(i)) Object.assign(data, { interactionRequirement: null, interactionWaived: true })
      const hit = it.itemNo ? byNo.get(it.itemNo) : null
      if (gapIdx.has(i)) waived.push({ index: i + 1, itemNo: it.itemNo, name: it.title, ref: hit || null })
      if (hit) {
        if (!it.hasPlan) delete data.planBucket
        await tx.task.update({ where: { id: hit }, data })
        updated.push(hit)
      } else {
        const t = await tx.task.create({ data: { ...data, projectId: doc.projectId, requirementDocId: doc.id, status: 'TODO', createdBy: me, sortOrder: nextOrder++ } })
        created.push(t.id)
        if (gapIdx.has(i)) waived[waived.length - 1].ref = t.id
      }
    }
    return { created, updated, waived }
  })
  await logInternalAction(req, 'REQDOC_FUNCTIONS_CONFIRM', {
    resourceType: 'requirement_doc', resourceId: doc.id,
    details: { version: doc.version, created: result.created.map(String), updated: result.updated.map(String), interactionWaived: result.waived.length }
  })
  if (result.waived.length) {
    await logInternalAction(req, 'REQDOC_INTERACTION_WAIVE', {
      resourceType: 'requirement_doc', resourceId: doc.id,
      details: {
        version: doc.version, count: result.waived.length, total: items.length,
        functions: result.waived.map(w => ({ index: w.index, itemNo: w.itemNo, name: w.name, taskId: w.ref ? String(w.ref) : null }))
      }
    })
  }
  const functions = await listFunctions(doc.id)
  // 0.7.9 不阻断的提示: 一条验收都没有 → 建议补验收列
  const warnings = parseWarnings(items.map(it => ({ acceptanceCriteria: it.acceptanceCriteria, interaction: 'checked' })))
  res.json({
    code: 0,
    data: {
      created: result.created.length, updated: result.updated.length, createdIds: result.created, updatedIds: result.updated, functions, warnings,
      interactionWaived: result.waived.length, waivedItems: result.waived.map(w => ({ index: w.index, itemNo: w.itemNo, name: w.name }))
    }
  })
}))

const IMG_REF_RE = /!\[[^\]]*\]\(([^)\s]+)\)/g
const imageRefCount = md => [...String(md || '').matchAll(IMG_REF_RE)].length

/**
 * 0.8.3 / 0.8.4 共用: 用 Word 原件重新转换(新逻辑, 图片落盘), 只把图片补进现有正文 —— 不动文字 / 状态 / 版本 / 审批 / 功能 / 评论 / 标注。
 *   图片按内容寻址落 UPLOAD_DIR/fde/docx/<sha1 前 12 位>/, 重复执行不产生新文件、不重复插图(幂等); 正文 CAS 写回(读后被改 → 400 让用户刷新)。
 *   有变化才写 audit(action 由调用方给)。返回 {docId, changed, added, images, written, reused, imageRefsBefore, imageRefs, contentMd}
 */
async function reparseDocxImages(req, doc, action) {
  if (doc.docType !== 'DOCX' || !doc.originalFile) throw new DocError('DOCX_SOURCE_MISSING', '这份文档不是从 Word(.docx) 上传的, 没有可重新解析的原件')
  let buffer
  try { buffer = await fs.promises.readFile(storedFilePath(doc.originalFile)) } catch {
    throw new DocError('DOCX_SOURCE_MISSING', 'Word 原件已不在存储里, 无法重新解析; 请重新上传')
  }
  let converted
  try { converted = await convertDocx(buffer) } catch (e) {
    throw new DocError('VALIDATION', `docx 解析失败: ${e.message}`)
  }
  const saved = await saveDocxImages(converted.images)
  const before = doc.contentMd || ''
  const { markdown, added } = mergeDocxImages(before, converted.markdown)
  const changed = markdown !== before
  if (changed) {
    // CAS: 读后正文被别人改了就不覆盖(让用户刷新再点); 只写 contentMd, 状态 / 版本 / 审批 / 功能都不碰
    const r = await prisma.requirementDoc.updateMany({ where: { id: doc.id, deletedAt: null, contentMd: doc.contentMd }, data: { contentMd: markdown } })
    if (!r.count) throw new DocError('STATE_INVALID', '文档正文刚被修改, 请刷新后再重新解析')
    await logInternalAction(req, action, {
      resourceType: 'requirement_doc', resourceId: doc.id,
      details: {
        version: doc.version, status: doc.status, added, images: converted.images.length, written: saved.written,
        imageRefsBefore: imageRefCount(before), imageRefsAfter: imageRefCount(markdown), lengthBefore: before.length, lengthAfter: markdown.length
      }
    })
  }
  const contentMd = changed ? markdown : doc.contentMd
  return {
    docId: doc.id, changed, added, images: converted.images.length, written: saved.written, reused: saved.reused,
    imageRefsBefore: imageRefCount(before), imageRefs: imageRefCount(contentMd), contentMd
  }
}

/**
 * 0.8.3 POST /:id/reparse-docx 用新逻辑重新转换 docx 原件, 把图片补进正文(老文档上传时图片被丢了):
 *   要 task.edit + 项目数据范围; 不是 docx 或原件不在 → 409 DOCX_SOURCE_MISSING(8350); 已作废 409 DOC_VOIDED。
 *   0.8.4: 已批准的文档不走这里(409 DOC_NOT_EDITABLE) —— 改已批准文档的正文只给 ADMIN / 项目负责人, 走 POST /:id/reparse-images
 */
router.post('/:id/reparse-docx', requirePermission('task.edit'), wrap('reparseDocx', async (req, res) => {
  const doc = await loadDoc(req)
  assertNotVoided(doc, '重新解析')
  if (doc.status === 'APPROVED') {
    throw new DocError('DOC_NOT_EDITABLE', '已批准的文档只读; 补图请由管理员或项目负责人使用「重新解析（补图）」', { status: doc.status, use: 'reparse-images' })
  }
  res.json({ code: 0, data: await reparseDocxImages(req, doc, 'REQDOC_REPARSE_DOCX') })
}))

/**
 * 0.8.4 POST /:id/reparse-images 已上传的 Word 文档「重新解析（补图）」—— 给已批准 / 已拆解的老文档补回图片:
 *   仅 ADMIN 或本项目负责人(project.managerId), 其余 403 FORBIDDEN; 不在数据范围 404;
 *   已软删 → 409 DOC_DELETED(8351); 已作废 → 409 DOC_VOIDED; 不是 docx / 原件不在 → 409 DOCX_SOURCE_MISSING。
 *   任何状态都可以(含 APPROVED): 只更新 contentMd 里的图片引用, 不动 status / version / approvals / 已生成功能 / comments / annotations。
 *   幂等: 再调一次 changed=false、不写新文件。有变化写 audit REQDOC_REPARSE_IMAGES。
 */
router.post('/:id/reparse-images', requirePermission('project.view'), wrap('reparseImages', async (req, res) => {
  const doc = await loadDoc(req, req.params.id, { withDeleted: true })
  const project = await prisma.project.findUnique({ where: { id: doc.projectId }, select: { managerId: true } })
  const isManager = project?.managerId != null && String(project.managerId) === String(uid(req))
  if (!isAdmin(req) && !isManager) throw new DocError('FORBIDDEN', '只有管理员(ADMIN)或本项目负责人可以重新解析(补图)')
  if (doc.deletedAt) throw new DocError('DOC_DELETED', '文档已删除, 不能重新解析(补图)', { deleted: true })
  assertNotVoided(doc, '重新解析(补图)')
  res.json({ code: 0, data: await reparseDocxImages(req, doc, 'REQDOC_REPARSE_IMAGES') })
}))

/**
 * 0.7.9 POST /:id/backfill-functions 历史功能回填(仅 ADMIN, 幂等):
 * 用当前正文重新解析 → 按编号优先、其次标题完全相同配对已有功能 → 只填空字段(说明 / 验收 / 交互要求(0.8.1) / 编号 / 排序 / 优先级, 规则见 planBackfill),
 * 手工改过的(非空)一律不动; 已作废 409 DOC_VOIDED; 正文解析不出功能 422 NO_FUNCTION_TABLE。
 * 返回 {matched, filled, skipped, unmatchedItems, unmatchedTasks, changes:[{taskId, itemNo, title, fields}], warnings}
 *   matched = 配上的功能数; filled = 其中至少补了一个字段的; skipped = 配上但没东西可补的(再跑一次全是 skipped)
 */
router.post('/:id/backfill-functions', requirePermission('project.view'), wrap('backfill', async (req, res) => {
  if (!isAdmin(req)) throw new DocError('FORBIDDEN', '只有管理员(ADMIN)可以回填历史功能')
  const doc = await loadDoc(req)
  assertNotVoided(doc, '回填功能')
  const parsed = parseFunctions(doc.contentMd, { plainText: doc.docType === 'PDF' })
  const result = await prisma.$transaction(async tx => {
    const tasks = await tx.task.findMany({
      where: { requirementDocId: doc.id, deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: { id: true, title: true, description: true, acceptanceCriteria: true, interactionRequirement: true, interactionWaived: true, docItemNo: true, sortOrder: true, priority: true }
    })
    const { pairs, unmatchedItems, unmatchedTasks } = matchFunctions(parsed.items, tasks)
    const plan = planBackfill(pairs, tasks)
    const changes = []
    for (const p of plan) {
      if (!p.fields.length) continue
      await tx.task.update({ where: { id: p.taskId }, data: p.patch })
      const t = tasks.find(x => x.id === p.taskId)
      changes.push({ taskId: String(p.taskId), itemNo: p.patch.docItemNo ?? t.docItemNo ?? null, title: t.title, fields: p.fields })
    }
    return {
      matched: pairs.length, filled: changes.length, skipped: pairs.length - changes.length,
      unmatchedItems: unmatchedItems.map(i => ({ itemNo: i.itemNo, name: i.name })),
      unmatchedTasks: unmatchedTasks.map(t => ({ id: String(t.id), title: t.title })),
      changes
    }
  })
  await logInternalAction(req, 'REQDOC_FUNCTIONS_BACKFILL', {
    resourceType: 'requirement_doc', resourceId: doc.id,
    details: { version: doc.version, matched: result.matched, filled: result.filled, skipped: result.skipped, changes: result.changes }
  })
  res.json({ code: 0, data: { docId: doc.id, ...result, warnings: parsed.warnings } })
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
  assertNotVoided(doc, what)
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
  assertNotVoided(doc, '评论')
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
  assertNotVoided(doc, '标注')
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
