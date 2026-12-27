// FDE 平台 - 任务管理 API
// 项目下的子任务，分配给工程师，4 状态 + 优先级 + 截止日期
import express from 'express'
import prisma from '../../lib/prisma.js'
import { internalAuth, requireRole, requirePermission, buildScopeWhere, canAccessRecord, hasPermission, getDataScope } from '../../lib/auth.js'
import { pushNotification } from '../../lib/notify.js'
import { recordActivity } from '../../lib/activity.js'
import { suggestAssets, taskContextText } from '../../services/assets.js'
import { isModuleEnabled } from '../../config/edition.js'
import { validateNewEdge, detachTaskEdges, loadTaskNeighbors } from '../../services/roadmap.js'   // v2.8.0(#1143) 路径图
import { buildActiveWorkMap, fallbackActiveWork, redactActiveWork } from '../../services/activeWork.js'   // v2.12.0(#1254)
import { isArchivedStatus } from '../../services/projectArchive.js'
import { parseActualHours, hoursOut, taskOut, INVALID, ACTUAL_HOURS_MSG } from '../../lib/taskHours.js'
import { logStatusChange } from '../../services/deliveryLog.js'   // 0.7.0 P1-c 交付流水
import { locateFunction, INTERACTION_MAX, timelineSummary } from '../../services/requirementDocs.js'   // 0.7.4 功能 → 文档原文定位; 0.8.1 交互要求上限
import { logInternalAction } from '../../lib/audit.js'
import { assignableUsers } from '../../services/assignable.js'   // 0.7.9 快速指派候选人
import { evidenceCounts, missingEvidence } from './task-acceptance.js'   // 0.8.21 验收材料
import { EVIDENCE_REQUIRED_MESSAGE } from '../../services/taskAcceptance.js'

/**
 * 0.7.4 requirementDocId 查询参数: 逗号分隔多值; 'none' = 手工创建(没挂文档)的功能。
 * 返回 Prisma where 片段(undefined = 不筛), 非法值忽略
 */
export function docFilterWhere(raw) {
  if (raw == null || raw === '') return undefined
  const parts = (Array.isArray(raw) ? raw : String(raw).split(',')).map(s => String(s).trim()).filter(Boolean)
  const ids = [...new Set(parts.filter(s => /^\d{1,19}$/.test(s)))].map(BigInt)
  const none = parts.includes('none')
  if (!ids.length && !none) return undefined
  if (none && ids.length) return { OR: [{ requirementDocId: null }, { requirementDocId: { in: ids } }] }
  return none ? { requirementDocId: null } : { requirementDocId: { in: ids } }
}

/**
 * 0.7.4 列表 / 看板每条功能的来源文档: {id, docNo, title, itemNo, status} | null(手工创建); 一次查询批量取
 * 0.7.7 来源文档被删除 / 作废(DETACH)后功能解除绑定: detachedDoc = 原文档 {id, docNo, title, status, voided, deleted}(点开仍能看到原文档号),
 *       fromVoidedDoc = 原文档已作废(前端灰标「来源文档已作废」)
 */
async function attachRequirementDocs(list) {
  const ids = [...new Set(list.flatMap(t => [t.requirementDocId, t.detachedDocId]).filter(Boolean).map(String))]
  const docs = ids.length
    ? await prisma.requirementDoc.findMany({ where: { id: { in: ids.map(BigInt) } }, select: { id: true, docNo: true, title: true, status: true, deletedAt: true } })
    : []
  const m = new Map(docs.map(d => [String(d.id), d]))
  return list.map(t => {
    const d = t.requirementDocId ? m.get(String(t.requirementDocId)) : null
    return {
      ...t,
      requirementDoc: d ? { id: d.id, docNo: d.docNo, title: d.title, itemNo: t.docItemNo || null, status: d.status, deleted: !!d.deletedAt, voided: d.status === 'VOIDED' } : null,
      ...detachedDocOut(t, t.detachedDocId ? m.get(String(t.detachedDocId)) : null)
    }
  })
}

/** 0.7.7 解除绑定的功能: {fromVoidedDoc, detachedDoc} */
function detachedDocOut(t, d) {
  return {
    fromVoidedDoc: !!t.fromVoidedDoc,
    detachedDoc: t.detachedDocId && !t.requirementDocId
      ? (d ? { id: d.id, docNo: d.docNo, title: d.title, itemNo: t.docItemNo || null, status: d.status, voided: d.status === 'VOIDED', deleted: !!d.deletedAt } : { id: t.detachedDocId, docNo: null, title: null, itemNo: t.docItemNo || null, status: null, voided: !!t.fromVoidedDoc, deleted: false })
      : null
  }
}

// 内部员工视角可看 agent 身份; 客户/外部角色只给「正在自动开发」一层
function isInternalView(user) {
  return ['ADMIN', 'MANAGER', 'TEAM_LEAD', 'FDE_ENGINEER'].includes(user.role)
}

const router = express.Router()
router.use(internalAuth)

// v1.9.7(#353) 状态流: 收件箱(TODO)→等候生产(QUEUED)→生产中(IN_PROGRESS)→生产完成(DONE)→已验收(VERIFIED)
// 0.7.0 P1-c: BLOCKED 阻塞(进入 / 离开都写 delivery_log, 原因走 body.note); ARCHIVED 只由历史迁移写入, 不接受手动置
const TASK_STATUS = ['TODO', 'QUEUED', 'IN_PROGRESS', 'DONE', 'VERIFIED', 'BLOCKED', 'REWORK']   // REWORK 仅存量兼容(v2.8.5 验收下线后不再产生)
/** 阻塞原因 / 状态说明(写 delivery_log.note) */
const statusNote = body => (body?.note ?? body?.reason ?? null) || null

/** 通知被指派的人(assigneeId 是 engineer.id); 返回被指派人的姓名, 给活动流用 */
async function notifyAssigned({ taskId, projectId, title, assigneeId, actorId }) {
  const [proj, eng] = await Promise.all([
    prisma.project.findUnique({ where: { id: BigInt(projectId) }, select: { name: true } }),
    prisma.engineer.findUnique({ where: { id: BigInt(assigneeId) }, select: { user: { select: { id: true, name: true } } } })
  ])
  if (eng?.user) {
    await pushNotification({
      userId: eng.user.id,
      actorId,   // v2.5.5(#912) 自己建的任务派给自己不发
      type: 'TASK_ASSIGNED',
      title: '📋 新任务分配',
      body: `${proj?.name || '项目'}：${title}`,
      link: `/admin/tasks?open=${taskId}`,
      data: { taskId: String(taskId), projectId: String(projectId) }
    })
  }
  return eng?.user?.name || null
}

/** 验收(VERIFIED)是经理的动作: 只有管理员 / 经理, 且任务已生产完成(DONE); 返回错误文案或 null */
export function verifyBlocked(user, task) {
  if (!['ADMIN', 'MANAGER'].includes(user?.role)) return '验收是经理的动作：只有项目经理或管理员能把任务置为已验收'
  if (task.status !== 'DONE') return `只有生产完成(DONE)的任务才能验收，当前是 ${task.status}`
  return null
}

/**
 * 0.8.21 进入 VERIFIED 的硬校验: 必须有 ≥1 个未删的验收材料(截图 / 视频); 已经是 VERIFIED 的存量不查。
 * 422 ACCEPTANCE_EVIDENCE_REQUIRED(code 8394), data.missing = 缺材料的功能 id
 */
export const EVIDENCE_REQUIRED = { status: 422, code: 8394, error: 'ACCEPTANCE_EVIDENCE_REQUIRED' }
export function sendEvidenceRequired(res, missing, message = EVIDENCE_REQUIRED_MESSAGE) {
  return res.status(EVIDENCE_REQUIRED.status).json({ code: EVIDENCE_REQUIRED.code, error: EVIDENCE_REQUIRED.error, message, data: { missing: missing.map(String) } })
}

/** 0.5.4 抢单/状态竞争失败的 409 响应体(code 9010): 带当前状态与负责人姓名; 任务已不存在返回 null */
async function taskConflictBody(id) {
  const now = await prisma.task.findFirst({ where: { id, deletedAt: null }, select: { status: true, assigneeId: true } })
  if (!now) return null
  const eng = now.assigneeId
    ? await prisma.engineer.findUnique({ where: { id: now.assigneeId }, select: { user: { select: { name: true } } } })
    : null
  const assigneeName = eng?.user?.name || null
  return {
    code: 9010,
    message: `任务已被他人处理，当前状态 ${now.status}${assigneeName ? `，负责人 ${assigneeName}` : ''}`,
    data: { status: now.status, assigneeId: now.assigneeId ? String(now.assigneeId) : null, assigneeName }
  }
}
const TASK_PRIORITY = ['LOW', 'MEDIUM', 'HIGH', 'URGENT']
// v2.1.13(#563) 任务来源: 客户需求/评审/巡检/自主发起; 存量为空=未标注
const TASK_SOURCES = ['CUSTOMER', 'REVIEW', 'PATROL', 'SELF', 'AI']   // v2.8.0(#1145) AI=路径图 AI 生成面板落库

// v2.1.8(#510) 验收自动化: AC checklist 结构校验 —— [{acNo, text, level}], level 缺省随任务 reviewLevel
const REVIEW_LEVELS = ['L1_API', 'L2_UI', 'L3_STATIC']
/** 0.8.1 交互要求: 空 → null, 超长 → false(调用方回 400), 其余去首尾空白 */
function cleanInteraction(raw) {
  if (raw == null) return null
  const s = String(raw).trim()
  if (!s) return null
  return s.length > INTERACTION_MAX ? false : s
}

function normalizeAcceptance(raw, res) {
  if (raw === undefined) return undefined
  if (raw === null) return null
  if (!Array.isArray(raw)) { res.status(400).json({ code: 9002, message: 'acceptanceCriteria 必须是数组' }); return false }
  const clean = []
  for (let i = 0; i < raw.slice(0, 50).length; i++) {
    const it = raw[i] || {}
    const text = (it.text || '').toString().trim()
    if (!text) { res.status(400).json({ code: 9002, message: `第 ${i + 1} 条验收标准缺少描述` }); return false }
    const level = it.level && REVIEW_LEVELS.includes(it.level) ? it.level : undefined
    clean.push({ acNo: it.acNo || `AC-${i + 1}`, text: text.slice(0, 500), ...(level ? { level } : {}) })
  }
  return clean
}



// ---------------- 0.7.9 快速管理: 行内 / 批量改负责人、完成时间、状态、优先级 ----------------
// 「完成时间」= dueDate(截止日期, 看板 / 列表 / 规划页显示的那个日期)
export const QUICK_FIELDS = ['assigneeId', 'dueDate', 'status', 'priority']
const dayStr = d => (d ? new Date(d).toISOString().slice(0, 10) : null)
const idStr = v => (v == null ? null : String(v))
/** 审计里的字段值: 日期给日历日, id 给字符串 */
export function quickSnapshot(t) {
  return { assigneeId: idStr(t.assigneeId), dueDate: dayStr(t.dueDate), status: t.status, priority: t.priority }
}
/** 两个快照之间变了的字段 → {before, after, fields}; 没变 fields=[] */
export function quickDiff(before, after) {
  const fields = QUICK_FIELDS.filter(k => before[k] !== after[k])
  const pick = o => Object.fromEntries(fields.map(k => [k, o[k]]))
  return { fields, before: pick(before), after: pick(after) }
}
const BULK_MAX = 200
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
/**
 * PATCH /tasks/bulk 的请求体: {ids:[...], set:{assigneeUserId? | assigneeId?(null=取消负责人), dueDate?('YYYY-MM-DD'|null), status?, priority?}}
 * 返回 {ids:[BigInt], set} 或 {error}
 */
export function parseBulkBody(body) {
  const raw = body?.ids
  if (!Array.isArray(raw) || !raw.length) return { error: 'ids 必须是非空数组' }
  if (raw.length > BULK_MAX) return { error: `一次最多改 ${BULK_MAX} 条` }
  const ids = []
  for (const v of raw) {
    if (!/^\d{1,19}$/.test(String(v))) return { error: `非法 id: ${v}` }
    if (!ids.some(x => x === BigInt(v))) ids.push(BigInt(v))
  }
  const src = body?.set && typeof body.set === 'object' ? body.set : {}
  const set = {}
  if (src.assigneeUserId != null && src.assigneeUserId !== '') {
    if (!/^\d{1,19}$/.test(String(src.assigneeUserId))) return { error: 'assigneeUserId 非法' }
    set.assigneeUserId = BigInt(src.assigneeUserId)
  } else if (Object.prototype.hasOwnProperty.call(src, 'assigneeId')) {
    if (src.assigneeId == null || src.assigneeId === '') set.assigneeId = null
    else if (/^\d{1,19}$/.test(String(src.assigneeId))) set.assigneeId = BigInt(src.assigneeId)
    else return { error: 'assigneeId 非法' }
  }
  if (Object.prototype.hasOwnProperty.call(src, 'dueDate')) {
    if (src.dueDate == null || src.dueDate === '') set.dueDate = null
    else if (DATE_RE.test(String(src.dueDate)) && !Number.isNaN(Date.parse(src.dueDate))) set.dueDate = String(src.dueDate)
    else return { error: 'dueDate 必须是 YYYY-MM-DD' }
  }
  if (src.status != null) {
    if (!TASK_STATUS.includes(src.status)) return { error: `status 只能是 ${TASK_STATUS.join('/')}` }
    set.status = src.status
  }
  if (src.priority != null) {
    if (!TASK_PRIORITY.includes(src.priority)) return { error: `priority 只能是 ${TASK_PRIORITY.join('/')}` }
    set.priority = src.priority
  }
  if (!Object.keys(set).length) return { error: '没有要改的字段(assigneeUserId / assigneeId / dueDate / status / priority)' }
  return { ids, set }
}
/** 状态切换的连带字段(与 PUT 一致): 完成时间 / 开工时间 / 排队时间 */
function statusSideEffects(existing, status, now = new Date()) {
  const data = { status }
  if (status === 'DONE' && !existing.completedAt) data.completedAt = now
  if (status !== 'DONE' && status !== 'VERIFIED') data.completedAt = null
  // 0.8.11 OKR-12: 验收时间(AUTO_FEATURES 按它落到周期里); 离开 VERIFIED 清空
  if (status === 'VERIFIED' && existing.status !== 'VERIFIED') data.verifiedAt = now
  if (status !== 'VERIFIED') data.verifiedAt = null
  if (status === 'QUEUED' && existing.status !== 'QUEUED') data.queuedAt = now
  if (status === 'IN_PROGRESS' && existing.status !== 'IN_PROGRESS') data.startedAt = now
  return data
}
/** 候选人能不能被指派: 在职、未删、角色有功能查看权限 */
async function assignableUser(userId) {
  const u = await prisma.user.findFirst({ where: { id: userId, deletedAt: null, status: 1, platformDisabled: false }, select: { id: true, name: true, role: true } })
  return u && hasPermission({ role: u.role }, 'task.view') ? u : null
}
async function engineerName(engineerId) {
  if (!engineerId) return null
  const e = await prisma.engineer.findUnique({ where: { id: BigInt(engineerId) }, select: { user: { select: { name: true } } } })
  return e?.user?.name || null
}

// v2.8.5(#1161) 验收体系下线: 自动验收(AC 回填/验收统计/回归库/问题类型统计/验收记录)接口统一 410 桩,
// 数据表 acceptance_records / acceptance_samples / regression_cases / regression_runs 保留不删。清单: docs/06-专项档案/验收体系下线清单-任务1161.md
const RETIRED_ACCEPTANCE = ['/_meta/acceptance-stats', '/_meta/acceptance-samples', '/_meta/regression-cases', '/_meta/regression-run', '/_meta/regression-runs', '/_meta/feedback-stats', '/:id/accept', '/:id/acceptance-records']
for (const path of RETIRED_ACCEPTANCE) {
  router.all(path, (req, res) => {
    res.set('Deprecation', 'true')
    res.status(410).json({ code: 410, message: '自动验收功能已于 v2.8.5 下线（任务 #1161）；任务验收请由经理直接置为已验收', retiredIn: 'v2.8.5', task: 1161 })
  })
}

// 列表
router.get('/', requirePermission('task.view'), async (req, res) => {
  try {
    const { projectId, assigneeId, status, priority, mine, page = 1, page_size = 20, keyword = '', archived = '' } = req.query
    // v1.9.3 筛选增强: 里程碑 / 逾期 / 今日到期
    const { milestone_id, overdue, due_today } = req.query
    // v1.2.9: 默认不含归档; archived=true 只看归档记录
    const where = { deletedAt: null, archivedAt: archived === 'true' ? { not: null } : null }
    // 1.2.5: 任务范围与项目一致 —— MANAGER/FDE_ENGINEER 只看自己参与项目的任务, ADMIN 全量
    const projectScope = await buildScopeWhere(req.user, 'project')
    if (Object.keys(projectScope).length) where.project = { deletedAt: null, ...projectScope }
    if (projectId) where.projectId = BigInt(projectId)
    if (assigneeId) where.assigneeId = BigInt(assigneeId)
    if (status && TASK_STATUS.includes(status)) where.status = status
    if (priority && TASK_PRIORITY.includes(priority)) where.priority = priority
    if (mine === 'true') {
      // 双轨兜底: token 里可能没有 engineerId(项目经理/未建档成员), 按 userId 现查档案;
      // 仍无档案说明不可能被指派任务, 置 -1 返回空集, 不能静默退化成"看全部"
      let myEngineerId = req.user.engineerId
      if (!myEngineerId && req.user.id) {
        const myEng = await prisma.engineer.findUnique({ where: { userId: BigInt(req.user.id) }, select: { id: true } })
        myEngineerId = myEng?.id
      }
      where.assigneeId = myEngineerId ? BigInt(myEngineerId) : BigInt(-1)
    }
    if (keyword) where.title = { contains: keyword }
    // v1.9.3: 按里程碑筛选(milestone_id=none 表示未挂里程碑的任务)
    if (milestone_id) where.milestoneId = milestone_id === 'none' ? null : BigInt(milestone_id)
    // v2.1.13(#563): 按来源过滤(source=none 表示未标注来源的存量任务)
    if (req.query.source && (TASK_SOURCES.includes(req.query.source) || req.query.source === 'none')) {
      where.source = req.query.source === 'none' ? null : req.query.source
    }
    // 0.7.4: 按来源需求文档筛(多值逗号分隔, none=手工创建)
    const docWhere = docFilterWhere(req.query.requirementDocId)
    if (docWhere) Object.assign(where, docWhere)
    // v1.9.3: 逾期 = 截止日已过且还没做完; 今日 = 截止日是今天(与逾期互斥, 同传时逾期优先)
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0)
    const dayEnd = new Date(dayStart); dayEnd.setDate(dayEnd.getDate() + 1)
    if (overdue === '1' || overdue === 'true') {
      where.dueDate = { lt: dayStart }
      where.status = { notIn: ['DONE', 'VERIFIED'] }
    } else if (due_today === '1' || due_today === 'true') {
      where.dueDate = { gte: dayStart, lt: dayEnd }
    }

    const skip = (Number(page) - 1) * Number(page_size)
    // priority 是 VARCHAR, DB 字典序 desc 会排出 URGENT>MEDIUM>LOW>HIGH(HIGH 垫底)。
    // 改为先取全量 id 内存排序(紧急→高→中→低, 同级截止日期近的在前, 无截止垫底), 再取当前页详情
    const PRIORITY_ORDER = { URGENT: 0, HIGH: 1, MEDIUM: 2, LOW: 3 }
    const slim = await prisma.task.findMany({ where, select: { id: true, priority: true, dueDate: true, archivedAt: true } })
    if (archived === 'true') {
      slim.sort((a, b) => (b.archivedAt?.getTime() || 0) - (a.archivedAt?.getTime() || 0))
    } else {
      slim.sort((a, b) => {
        const pa = PRIORITY_ORDER[a.priority] ?? 9
        const pb = PRIORITY_ORDER[b.priority] ?? 9
        if (pa !== pb) return pa - pb
        if (!a.dueDate && !b.dueDate) return Number(b.id - a.id)
        if (!a.dueDate) return 1
        if (!b.dueDate) return -1
        return (a.dueDate - b.dueDate) || Number(b.id - a.id)
      })
    }
    const total = slim.length
    const pageIds = slim.slice(skip, skip + Number(page_size)).map(t => t.id)
    const rows = pageIds.length
      ? await prisma.task.findMany({
          where: { id: { in: pageIds } },
          include: {
            project: { select: { id: true, code: true, name: true, status: true } },
            milestone: { select: { id: true, name: true } }
            // assignee: 通过单独的查询拿，避免大量 JOIN
          }
        })
      : []
    const rowMap = new Map(rows.map(t => [String(t.id), t]))
    const list = pageIds.map(id => rowMap.get(String(id))).filter(Boolean)

    // 批量取 assignee 用户信息
    const assigneeIds = [...new Set(list.map(t => t.assigneeId).filter(Boolean))]
    const engineers = assigneeIds.length
      ? await prisma.engineer.findMany({
          where: { id: { in: assigneeIds } },
          include: { user: { select: { id: true, name: true, username: true } } }
        })
      : []
    const engMap = new Map(engineers.map(e => [String(e.id), e]))

    // 批量取每个任务的子项进度
    const taskIds = list.map(t => t.id)
    const subtaskStats = taskIds.length ? await prisma.subtask.groupBy({
      by: ['taskId', 'done'],
      where: { taskId: { in: taskIds }, deletedAt: null },
      _count: { _all: true }
    }) : []
    // v2.1.7(#494): 批量聚合任务实耗(已审批工时和), 一条 groupBy 不搞 N+1
    const hourAgg = taskIds.length ? await prisma.timesheet.groupBy({
      by: ['taskId'],
      where: { taskId: { in: taskIds }, status: 'APPROVED', deletedAt: null },
      _sum: { hours: true }
    }) : []
    const hourMap = Object.fromEntries(hourAgg.map(h => [String(h.taskId), Number(h._sum.hours || 0)]))
    // v2.8.0(#1144) 路径图: 看板卡片阻塞角标 —— 未完成的 BLOCKS 前置(一条查询, 不搞 N+1)
    const blockingEdges = taskIds.length ? await prisma.taskDependency.findMany({
      where: { successorId: { in: taskIds }, type: 'BLOCKS', deletedAt: null, predecessor: { deletedAt: null, status: { notIn: ['DONE', 'VERIFIED'] } } },
      select: { successorId: true, predecessorId: true, predecessor: { select: { title: true } } }
    }) : []
    const blockedMap = {}
    for (const e of blockingEdges) (blockedMap[String(e.successorId)] ||= []).push({ id: String(e.predecessorId), title: e.predecessor.title })

    // v2.12.0(#1254) activeWork: 批量聚合 run+presence(一次查询, 防 N+1);
    // startedAt 用于排除开工前的残留心跳
    const activeWorkMap = await buildActiveWorkMap(taskIds, {
      taskStartedAt: new Map(list.map(t => [t.id, { startedAt: t.startedAt }]))
    })

    const evidenceMap = await evidenceCounts(taskIds)   // 0.8.21 验收材料条数(未删)

    const statMap = {}
    for (const s of subtaskStats) {
      const k = String(s.taskId)
      if (!statMap[k]) statMap[k] = { total: 0, done: 0 }
      statMap[k].total += s._count._all
      if (s.done === 1) statMap[k].done = s._count._all
    }

    const data = (await attachRequirementDocs(list)).map(t => ({
      ...t,
      assignee: t.assigneeId && engMap.get(String(t.assigneeId))
        ? { id: engMap.get(String(t.assigneeId)).id, name: engMap.get(String(t.assigneeId)).user.name, userId: engMap.get(String(t.assigneeId)).user.id }
        : null,
      subtaskStats: statMap[String(t.id)] || { total: 0, done: 0 },
      acceptanceFileCount: evidenceMap.get(String(t.id)) || 0,   // 0.8.21
      // 0.5.0: actualHours 是任务上人填的实际工时; 旧工时表的已审批之和改名 timesheetHours(只读历史)
      actualHours: hoursOut(t.actualHours),
      timesheetHours: hourMap[String(t.id)] || 0,   // v2.1.7(#494) 任务实耗(已审批工时)
      blockedBy: ['DONE', 'VERIFIED'].includes(t.status) ? [] : (blockedMap[String(t.id)] || []),   // v2.8.0(#1144)
      activeWork: (() => {
        const w = fallbackActiveWork(t, activeWorkMap.get(String(t.id)))
        return isInternalView(req.user) ? w : redactActiveWork(w)
      })()
    }))

    res.json({ code: 0, data: { list: data, total, page: Number(page), page_size: Number(page_size) } })
  } catch (e) {
    res.status(500).json({ code: 9001, message: e.message })
  }
})

/** 0.7.5 筛选下拉列哪些状态的文档: 这几种不管有没有功能都列(批准后还没拆解的正是要按它分类的时点) */
export const FILTER_DOC_STATUSES = ['APPROVED', 'PENDING_REVIEW', 'DRAFT', 'LEGACY']

/**
 * 0.7.5 筛选下拉排序: 已批准优先 → 功能数降序 → 批准时间降序(新批的在前) → id 降序
 * items: [{id, status, count, approvedAt}]
 */
export function sortFilterDocs(items) {
  const ts = d => (d.approvedAt ? new Date(d.approvedAt).getTime() : 0)
  return [...items].sort((a, b) =>
    ((b.status === 'APPROVED') - (a.status === 'APPROVED')) ||
    (b.count - a.count) ||
    (ts(b) - ts(a)) ||
    Number(BigInt(b.id) - BigInt(a.id))
  )
}

/** 0.7.5 三类汇总: 已批准 / 待审批 / 空文档(0 条功能), 另带草稿 / 历史 */
export function summarizeFilterDocs(items) {
  const n = fn => items.filter(fn).length
  return {
    approvedCount: n(d => d.status === 'APPROVED'),
    pendingCount: n(d => d.status === 'PENDING_REVIEW'),
    emptyCount: n(d => !d.count),
    draftCount: n(d => d.status === 'DRAFT'),
    legacyCount: n(d => d.status === 'LEGACY')
  }
}

/**
 * GET /filters — 功能列表 / 看板 / 规划的筛选项。
 * requirementDocs: 当前可见范围内(未删除项目)的需求文档 [{id, docNo, title, status, projectId, projectCode, projectName, count, doneCount, legacy, approvedAt,
 *   proposedAt, startedAt, launchAt, timeline}](0.8.6 带时间跨度)
 *   0.7.6: 全局看板 / 项目看板 / 规划页左侧 / 项目进展的文档泳道 都只用这一个接口(doneCount = 其中 DONE / VERIFIED 的条数)
 *   0.7.5: 状态 ∈ APPROVED / PENDING_REVIEW / DRAFT / LEGACY 的全部列出, **含 0 条功能的**(0.7.4 只列 count>0, 批准后未拆解的文档看不到);
 *   REJECTED 只在还挂着功能时列(否则那批功能没法筛); deleted 一律排除。
 *   排序: 已批准优先 → count 降序 → approvedAt 降序。approvedAt = 最近一次 APPROVE 的时间(非已批准为 null)
 *   count 口径与列表一致: 未删除、默认不含归档(archived=true 只数归档); 可带 projectId 收窄
 * approvedCount / pendingCount / emptyCount (+ draftCount / legacyCount): 上面列表的汇总
 * manualCount: 同口径下没挂文档(手工创建)的功能数
 * 0.7.8: 自己创建 / 提交的文档(createdBy / submittedBy = 当前用户)即使项目在 scope 外也并进来(byOwnership=true, 带 projectName);
 *   otherProjectDocs: 带 projectId 时, 同一可见口径下其他项目的文档份数(空态「你名下可见的文档 N 份」); 不带时为 null
 *   debug: { userRole, scope: ALL|OWN_PROJECTS|OWN_RECORDS, visibleProjects, docsInScope, docsByOwnership } —— 排查「为什么看不到」
 */
router.get('/filters', requirePermission('task.view'), async (req, res) => {
  try {
    // 0.7.7 已作废的文档默认不列(规划页「显示已作废」开关 → includeVoided=1)
    const includeVoided = ['1', 'true'].includes(String(req.query.includeVoided ?? ''))
    const archived = req.query.archived === 'true'
    const where = { deletedAt: null, archivedAt: archived ? { not: null } : null }
    const projectScope = await buildScopeWhere(req.user, 'project')
    const scoped = Object.keys(projectScope).length > 0
    if (scoped) where.project = { deletedAt: null, ...projectScope }
    const onlyProject = req.query.projectId && /^\d+$/.test(String(req.query.projectId)) ? BigInt(req.query.projectId) : null
    if (onlyProject) where.projectId = onlyProject
    const statuses = includeVoided ? [...FILTER_DOC_STATUSES, 'VOIDED'] : FILTER_DOC_STATUSES
    const [grouped, doneGrouped, manualCount, scopeProjects] = await Promise.all([
      prisma.task.groupBy({ by: ['requirementDocId'], where: { ...where, requirementDocId: { not: null } }, _count: { _all: true } }),
      // 0.7.6 每份文档已完成(DONE / VERIFIED)的功能数 —— 项目进展页的文档泳道用, 与 count 同口径
      prisma.task.groupBy({ by: ['requirementDocId'], where: { ...where, requirementDocId: { not: null }, status: { in: ['DONE', 'VERIFIED'] } }, _count: { _all: true } }),
      prisma.task.count({ where: { ...where, requirementDocId: null } }),
      // 文档的可见范围 = 用户能看的项目(与项目列表同一 scope), 已删项目不列; 0.7.8 先取全部可见项目(诊断 + 「其他项目」计数要用)
      prisma.project.findMany({ where: { deletedAt: null, ...projectScope }, select: { id: true, code: true, name: true } })
    ])
    const inScope = new Set(scopeProjects.map(p => String(p.id)))
    const projects = onlyProject ? scopeProjects.filter(p => p.id === onlyProject) : scopeProjects
    const cnt = new Map(grouped.map(g => [String(g.requirementDocId), g._count._all]))
    const doneCnt = new Map(doneGrouped.map(g => [String(g.requirementDocId), g._count._all]))
    const withTasks = grouped.map(g => g.requirementDocId)
    const docSelect = { id: true, docNo: true, title: true, status: true, projectId: true, proposedAt: true, startedAt: true, launchAt: true, execStatus: true, launchedAt: true }
    const docs = projects.length
      ? await prisma.requirementDoc.findMany({
          where: {
            projectId: { in: projects.map(p => p.id) },
            deletedAt: null,
            ...(includeVoided ? {} : { status: { not: 'VOIDED' } }),
            OR: [{ status: { in: statuses } }, ...(withTasks.length ? [{ id: { in: withTasks } }] : [])]
          },
          select: docSelect
        })
      : []

    // 0.7.8 自己提交 / 创建的文档永远可见: 项目 scope 之外(比如后来被移出项目成员)的也并进来, 带项目名。
    // 只在非全量角色 + 查询范围里可能有 scope 外项目时才查; 功能数按文档本身数(不再受项目 scope 限制), 口径同上
    const me = BigInt(req.user.id)
    const pm = new Map(scopeProjects.map(p => [String(p.id), p]))
    let ownDocs = []
    if (scoped && !(onlyProject && inScope.has(String(onlyProject)))) {
      const found = await prisma.requirementDoc.findMany({
        where: {
          deletedAt: null,
          OR: [{ createdBy: me }, { submittedBy: me }],
          status: { in: [...statuses, 'REJECTED'] },
          projectId: onlyProject || { notIn: [...inScope].map(BigInt) }
        },
        select: docSelect
      })
      const extraProjects = found.length
        ? await prisma.project.findMany({ where: { id: { in: [...new Set(found.map(d => String(d.projectId)))].map(BigInt) }, deletedAt: null }, select: { id: true, code: true, name: true } })
        : []
      for (const p of extraProjects) pm.set(String(p.id), p)
      const alive = found.filter(d => pm.has(String(d.projectId)))
      if (alive.length) {
        const ids = alive.map(d => d.id)
        const tw = { deletedAt: null, archivedAt: where.archivedAt, requirementDocId: { in: ids } }
        const [g1, g2] = await Promise.all([
          prisma.task.groupBy({ by: ['requirementDocId'], where: tw, _count: { _all: true } }),
          prisma.task.groupBy({ by: ['requirementDocId'], where: { ...tw, status: { in: ['DONE', 'VERIFIED'] } }, _count: { _all: true } })
        ])
        for (const g of g1) cnt.set(String(g.requirementDocId), g._count._all)
        for (const g of g2) doneCnt.set(String(g.requirementDocId), g._count._all)
      }
      // 已驳回的只在还挂着功能时列(与 scope 内同一规则)
      ownDocs = alive.filter(d => d.status !== 'REJECTED' || cnt.get(String(d.id)))
    }

    const allDocs = [...docs.map(d => ({ d, byOwnership: false })), ...ownDocs.map(d => ({ d, byOwnership: true }))]
    const approvedIds = allDocs.filter(x => x.d.status === 'APPROVED').map(x => x.d.id)
    const approvals = approvedIds.length
      ? await prisma.docApproval.groupBy({ by: ['docId'], where: { docId: { in: approvedIds }, action: 'APPROVE' }, _max: { decidedAt: true } })
      : []
    const approvedAtMap = new Map(approvals.map(a => [String(a.docId), a._max.decidedAt]))
    const requirementDocs = sortFilterDocs(allDocs.map(({ d, byOwnership }) => ({
      id: d.id, docNo: d.docNo, title: d.title, status: d.status, projectId: d.projectId,
      projectCode: pm.get(String(d.projectId))?.code || null, projectName: pm.get(String(d.projectId))?.name || null,
      count: cnt.get(String(d.id)) || 0,
      doneCount: doneCnt.get(String(d.id)) || 0,
      legacy: d.status === 'LEGACY',
      voided: d.status === 'VOIDED',
      byOwnership,
      approvedAt: d.status === 'APPROVED' ? (approvedAtMap.get(String(d.id)) || null) : null,
      // 0.8.6 时间跨度(筛选项 / 文档泳道显示上线时间与逾期)
      proposedAt: dayStr(d.proposedAt), startedAt: dayStr(d.startedAt), launchAt: dayStr(d.launchAt),
      timeline: timelineSummary(d),
      // 0.8.8 执行状态(已上线的不算逾期)
      execStatus: d.execStatus || 'NOT_STARTED', launchedAt: dayStr(d.launchedAt)
    })))

    // 0.7.8 带 projectId 时: 「你名下可见的文档 N 份(其他项目)」—— 同一可见口径(scope + 自己提交的), 默认状态集, 不含已作废 / 已删
    let otherProjectDocs = null
    if (onlyProject) {
      const otherScopeIds = scopeProjects.filter(p => p.id !== onlyProject).map(p => p.id)
      const [a, own] = await Promise.all([
        otherScopeIds.length ? prisma.requirementDoc.count({ where: { projectId: { in: otherScopeIds }, deletedAt: null, status: { in: FILTER_DOC_STATUSES } } }) : 0,
        scoped
          ? prisma.requirementDoc.findMany({
              where: { deletedAt: null, OR: [{ createdBy: me }, { submittedBy: me }], status: { in: FILTER_DOC_STATUSES }, projectId: { notIn: [...inScope].map(BigInt).concat(onlyProject) } },
              select: { projectId: true }
            })
          : []
      ])
      let ownN = 0
      if (own.length) {
        const live = await prisma.project.findMany({ where: { id: { in: [...new Set(own.map(d => String(d.projectId)))].map(BigInt) }, deletedAt: null }, select: { id: true } })
        const liveSet = new Set(live.map(p => String(p.id)))
        ownN = own.filter(d => liveSet.has(String(d.projectId))).length
      }
      otherProjectDocs = a + ownN
    }

    const debug = {
      userRole: req.user.role,
      scope: filterScopeLabel(getDataScope(req.user.role)),
      visibleProjects: scopeProjects.length,
      docsInScope: docs.length,
      docsByOwnership: ownDocs.length
    }
    res.json({ code: 0, data: { requirementDocs, ...summarizeFilterDocs(requirementDocs), voidedCount: requirementDocs.filter(d => d.voided).length, manualCount, otherProjectDocs, debug } })
  } catch (e) {
    console.error('[tasks filters]', e)
    res.status(500).json({ code: 9001, message: e.message })
  }
})

/** 0.7.8 诊断用: 角色 dataScope → ALL / OWN_PROJECTS / OWN_RECORDS(组长 TEAM 的业务数据同 OWN_RECORDS) */
export function filterScopeLabel(dataScope) {
  if (dataScope === 'ALL' || dataScope === 'OWN_PROJECTS') return dataScope
  return 'OWN_RECORDS'
}

// v2.1.13(#563) GET /_meta/source-stats — 任务来源统计(能力评价数据底座: 商机意识/主动性)
// bySource: 各来源计数(含未标注); incrementalDemand: 「识别增量需求」= source=CUSTOMER 且创建人=负责人本人
// (工程师给自己录入客户需求 → 视为主动识别的增量商机), 附按工程师的明细
router.get('/_meta/source-stats', requirePermission('task.view'), async (req, res) => {
  try {
    const where = { deletedAt: null }
    const projectScope = await buildScopeWhere(req.user, 'project')
    if (Object.keys(projectScope).length) where.project = { deletedAt: null, ...projectScope }
    if (req.query.projectId) where.projectId = BigInt(req.query.projectId)
    if (req.query.assigneeId) where.assigneeId = BigInt(req.query.assigneeId)

    const grouped = await prisma.task.groupBy({ by: ['source'], where, _count: { _all: true } })
    const bySource = { CUSTOMER: 0, REVIEW: 0, PATROL: 0, SELF: 0, UNTAGGED: 0 }
    for (const g of grouped) bySource[g.source || 'UNTAGGED'] = g._count._all

    // 识别增量需求: CUSTOMER 来源里创建人=负责人本人的(需 engineerId→userId 映射后对比)
    const demandTasks = await prisma.task.findMany({
      where: { ...where, source: 'CUSTOMER', createdBy: { not: null }, assigneeId: { not: null } },
      select: { id: true, createdBy: true, assigneeId: true }
    })
    const engIds = [...new Set(demandTasks.map(t => t.assigneeId))]
    const engs = engIds.length ? await prisma.engineer.findMany({
      where: { id: { in: engIds } },
      select: { id: true, userId: true, user: { select: { name: true } } }
    }) : []
    const emap = new Map(engs.map(e => [String(e.id), e]))
    const byEngineer = {}
    let incrementalDemand = 0
    for (const t of demandTasks) {
      const eng = emap.get(String(t.assigneeId))
      if (!eng || String(eng.userId) !== String(t.createdBy)) continue
      incrementalDemand++
      const name = eng.user?.name || `#${t.assigneeId}`
      byEngineer[name] = (byEngineer[name] || 0) + 1
    }

    res.json({
      code: 0, message: 'ok',
      data: {
        bySource,
        total: Object.values(bySource).reduce((s, n) => s + n, 0),
        incrementalDemand,
        incrementalByEngineer: Object.entries(byEngineer)
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count)
      }
    })
  } catch (e) {
    console.error('[tasks source-stats]', e)
    res.status(500).json({ code: 9001, message: e.message })
  }
})


/**
 * 0.7.9 GET /tasks/assignable?projectId=1[,2]&q= 快速指派候选人: 项目成员(source=member) + 本部门工程师(source=dept),
 * 按姓名 / 工号搜; 停用 / 无功能查看权限的不列; 项目须在当前用户数据范围内(范围外的 projectId 忽略)
 */
router.get('/assignable', requirePermission('task.view'), async (req, res) => {
  try {
    const raw = String(req.query.projectId || req.query.projectIds || '').split(',').map(s => s.trim()).filter(s => /^\d{1,19}$/.test(s))
    const scope = await buildScopeWhere(req.user, 'project')
    const visible = raw.length
      ? await prisma.project.findMany({ where: { id: { in: raw.map(BigInt) }, deletedAt: null, ...scope }, select: { id: true } })
      : []
    const list = await assignableUsers({ projectIds: visible.map(p => p.id), viewer: req.user, q: req.query.q || '' })
    res.json({ code: 0, data: { list, total: list.length } })
  } catch (e) {
    res.status(500).json({ code: 9001, message: e.message })
  }
})

/**
 * 0.7.9 PATCH /tasks/bulk {ids, set} 批量指派 / 改完成时间 / 改状态 / 改优先级 —— 一次事务, 全部成功或全部不改。
 * 校验: 全部存在且在数据范围内(否则 404 带 missing); 改状态还要 task.changeStatus; 置已验收逐条走 verifyBlocked(任一不行 → 403 带明细);
 * 指派的人须在职且有功能查看权限(否则 400)。每条实际变了的功能写一条审计 TASK_BULK_UPDATE(before/after), 换负责人通知新负责人。
 * 返回 {updated, unchanged, total, assigneeName, list}
 */
router.patch('/bulk', requirePermission('task.edit'), async (req, res) => {
  try {
    const parsed = parseBulkBody(req.body)
    if (parsed.error) return res.status(400).json({ code: 9002, message: parsed.error })
    const { ids, set } = parsed
    if (set.status && !hasPermission(req.user, 'task.changeStatus')) return res.status(403).json({ code: 9003, message: '没有修改状态的权限' })
    const projectScope = await buildScopeWhere(req.user, 'project')
    const tasks = await prisma.task.findMany({
      where: { id: { in: ids }, deletedAt: null, ...(Object.keys(projectScope).length ? { project: { deletedAt: null, ...projectScope } } : {}) }
    })
    if (tasks.length !== ids.length) {
      const have = new Set(tasks.map(t => String(t.id)))
      const missing = ids.map(String).filter(x => !have.has(x))
      return res.status(404).json({ code: 9004, message: `${missing.length} 条功能不存在或无权访问`, data: { missing } })
    }
    if (set.status === 'VERIFIED') {
      const blocked = tasks.filter(t => t.status !== 'VERIFIED').map(t => ({ id: String(t.id), reason: verifyBlocked(req.user, t) })).filter(x => x.reason)
      if (blocked.length) return res.status(403).json({ code: 9003, message: `${blocked.length} 条不能置为已验收`, data: { blocked } })
      // 0.8.21 每条都要有验收材料, 缺一条整批不改
      const missing = await missingEvidence(tasks.filter(t => t.status !== 'VERIFIED').map(t => t.id))
      if (missing.length) return sendEvidenceRequired(res, missing, `${missing.length} 条功能还没有验收材料：${EVIDENCE_REQUIRED_MESSAGE}`)
    }
    let assigneeName = null
    if (set.assigneeUserId) {
      const u = await assignableUser(set.assigneeUserId)
      if (!u) return res.status(400).json({ code: 9002, message: '这个人不能被指派(已停用或没有查看功能的权限)' })
      assigneeName = u.name
    } else if (set.assigneeId) {
      const e = await prisma.engineer.findFirst({ where: { id: set.assigneeId, deletedAt: null }, select: { userId: true } })
      const u = e ? await assignableUser(e.userId) : null
      if (!u) return res.status(400).json({ code: 9002, message: '这个人不能被指派(已停用或没有查看功能的权限)' })
      assigneeName = u.name
    }
    const operatorId = req.user.userId ?? req.user.id
    const now = new Date()
    const changed = await prisma.$transaction(async tx => {
      let engineerId = set.assigneeId
      if (set.assigneeUserId) {
        let eng = await tx.engineer.findUnique({ where: { userId: set.assigneeUserId } })
        if (!eng) eng = await tx.engineer.create({ data: { userId: set.assigneeUserId } })
        engineerId = eng.id
      }
      const out = []
      for (const t of tasks) {
        const data = {}
        if (engineerId !== undefined) data.assigneeId = engineerId
        if (set.dueDate !== undefined) data.dueDate = set.dueDate ? new Date(set.dueDate) : null
        if (set.priority) data.priority = set.priority
        if (set.status && set.status !== t.status) Object.assign(data, statusSideEffects(t, set.status, now))
        const before = quickSnapshot(t)
        const after = quickSnapshot({ ...t, ...data })
        const diff = quickDiff(before, after)
        if (!diff.fields.length) continue
        const fresh = await tx.task.update({ where: { id: t.id }, data })
        if (diff.fields.includes('status')) await logStatusChange(tx, { taskId: t.id, from: t.status, to: fresh.status, operatorId, at: now })
        out.push({ task: fresh, prev: t, diff })
      }
      return out
    })
    // 审计 / 活动 / 通知: 事务成功后逐条写(审计要 await, 测试与追溯都依赖它)
    await Promise.all(changed.map(c => logInternalAction(req, 'TASK_BULK_UPDATE', {
      resourceType: 'task', resourceId: c.task.id,
      details: { title: c.task.title, fields: c.diff.fields, before: c.diff.before, after: c.diff.after, batchSize: ids.length }
    })))
    for (const c of changed) {
      if (c.diff.fields.includes('assigneeId')) {
        if (c.task.assigneeId) await notifyAssigned({ taskId: c.task.id, projectId: c.task.projectId, title: c.task.title, assigneeId: c.task.assigneeId, actorId: req.user.id })
        await recordActivity({
          actorId: req.user.id, entity: 'task', entityId: c.task.id, action: 'assigned',
          summary: c.task.assigneeId ? `任务 "${c.task.title}" 指派给 ${assigneeName || '工程师'}（批量）` : `任务 "${c.task.title}" 取消了负责人（批量）`
        })
      }
      if (c.diff.fields.includes('status')) {
        await recordActivity({
          actorId: req.user.id, entity: 'task', entityId: c.task.id, action: 'status_changed',
          summary: `任务 "${c.task.title}" 状态：${c.prev.status} → ${c.task.status}（批量）`
        })
      }
    }
    res.json({ code: 0, data: { updated: changed.length, unchanged: tasks.length - changed.length, total: tasks.length, assigneeName, list: changed.map(c => taskOut(c.task)) } })
  } catch (e) {
    console.error('[tasks bulk]', e)
    res.status(500).json({ code: 9001, message: e.message })
  }
})

router.get('/:id', requirePermission('task.view'), async (req, res) => {
  try {
    const id = BigInt(req.params.id)
    // 1.2.5: 详情同样套项目范围, 防止直接拼 URL 越权看别的项目任务
    const projectScope = await buildScopeWhere(req.user, 'project')
    const task = await prisma.task.findFirst({
      where: {
        id, deletedAt: null,
        ...(Object.keys(projectScope).length ? { project: { deletedAt: null, ...projectScope } } : {})
      },
      include: {
        project: { select: { id: true, code: true, name: true, status: true } },
        milestone: { select: { id: true, name: true } },
        // v1.4.x 附件 (含评论附件, 前端按 commentId 归属展示)
        attachments: { where: { deletedAt: null }, orderBy: { createdAt: 'asc' } }
      }
    })
    if (!task) return res.status(404).json({ code: 9004, message: '任务不存在' })
    // 附件上传人姓名
    if (task.attachments?.length) {
      const uids = [...new Set(task.attachments.map(a => String(a.uploadedBy)))]
      const users = await prisma.user.findMany({ where: { id: { in: uids.map(BigInt) } }, select: { id: true, name: true } })
      const umap = new Map(users.map(u => [String(u.id), u.name]))
      task.attachments = task.attachments.map(a => ({ ...a, uploaderName: umap.get(String(a.uploadedBy)) || '' }))
    }
    let assignee = null
    if (task.assigneeId) {
      const eng = await prisma.engineer.findUnique({
        where: { id: task.assigneeId },
        include: { user: { select: { id: true, name: true, username: true } } }
      })
      if (eng) assignee = { id: eng.id, name: eng.user.name, userId: eng.user.id }
    }
    // v2.1.7(#494) 任务实耗: 已审批工时之和 + 参与人数(去重工程师), 口径与 summary TASK 一致
    // v2.7(#1140) 内联推荐可复用资产: Agent 取任务时直接看到「我们已经有什么」, 不靠它想起来去搜。
    // suggestAssets 内部吞掉所有异常返空 —— 推荐坏了不能拖垮任务详情
    const wantAssets = hasPermission(req.user, 'asset.view') && isModuleEnabled('assets')
    // v2.8.0(#1143) 路径图: 上下游依赖 + blockedBy(Agent 取任务时知道谁挡着它)
    // 0.7.0 P1-b2 所属需求文档(功能从哪份文档确认入库), 详情页顶部「所属需求文档：RD-000x · 标题」回跳用
    const [agg, participants, suggestedAssets, neighbors, requirementDoc, acceptanceFileCount] = await Promise.all([
      prisma.timesheet.aggregate({ where: { taskId: id, status: 'APPROVED', deletedAt: null }, _sum: { hours: true }, _count: { _all: true } }),
      prisma.timesheet.groupBy({ by: ['engineerId'], where: { taskId: id, status: 'APPROVED', deletedAt: null } }),
      wantAssets ? suggestAssets(taskContextText(task)) : [],
      loadTaskNeighbors(id),
      task.requirementDocId
        ? prisma.requirementDoc.findFirst({ where: { id: task.requirementDocId }, select: { id: true, docNo: true, title: true, version: true, status: true, contentMd: true, deletedAt: true } })
        : null,
      prisma.taskAcceptanceFile.count({ where: { taskId: id, deletedAt: null } })   // 0.8.21
    ])
    // 0.7.7 来源文档已删除 / 作废后解除绑定: 仍给原文档号
    const detachedRaw = !task.requirementDocId && task.detachedDocId
      ? await prisma.requirementDoc.findFirst({ where: { id: task.detachedDocId }, select: { id: true, docNo: true, title: true, status: true, deletedAt: true } })
      : null
    // 0.7.4 来源文档 + 原文摘录: 编号对应那一行原文、第几节第几条(正文改过对不上时 excerpt=null)
    let reqDocOut = null
    if (requirementDoc) {
      const { contentMd, deletedAt, ...rest } = requirementDoc
      reqDocOut = {
        ...rest, itemNo: task.docItemNo || null, deleted: !!deletedAt,   // 文档已删: 仍显示来源, 前端不给跳转
        excerpt: deletedAt ? null : locateFunction(contentMd, { itemNo: task.docItemNo, title: task.title })
      }
    }
    const actual = {
      actualHours: hoursOut(task.actualHours),
      timesheetHours: Number(agg._sum.hours || 0),
      approvedRecordCount: agg._count._all,
      participantCount: participants.length
    }
    // v2.12.0(#1254) activeWork 摘要(单个任务也走同一构建器)
    const activeWorkMap = await buildActiveWorkMap([id], {
      taskStartedAt: new Map([[id, { startedAt: task.startedAt }]])
    })
    let activeWork = fallbackActiveWork(task, activeWorkMap.get(String(id)))
    if (!isInternalView(req.user)) activeWork = redactActiveWork(activeWork)
    res.json({ code: 0, data: { ...task, assignee, ...actual, acceptanceFileCount, suggestedAssets, ...neighbors, blocked: neighbors.blockedBy.length > 0, activeWork, requirementDoc: reqDocOut, ...detachedDocOut(task, detachedRaw) } })
  } catch (e) {
    res.status(500).json({ code: 9001, message: e.message })
  }
})

// 创建
router.post('/', requirePermission('task.create'), async (req, res) => {
  try {
    const { projectId, milestoneId, title, description, assigneeUserId, status = 'TODO', priority = 'MEDIUM', dueDate } = req.body
    let { assigneeId } = req.body
    if (!projectId || !title) return res.status(400).json({ code: 9002, message: '项目ID和标题必填' })
    const hours = parseActualHours(req.body.actualHours)
    if (hours === INVALID) return res.status(400).json({ code: 9002, message: ACTUAL_HOURS_MSG })
    if (status && !TASK_STATUS.includes(status)) return res.status(400).json({ code: 9002, message: '无效状态' })
    // 新建只能是待办 / 进行中这几种, 不能直接建成已验收(验收是经理对完成任务的动作)
    if (status === 'VERIFIED') return res.status(400).json({ code: 9002, message: '新建任务不能直接是已验收，请先完成再由经理验收' })
    const proj = await prisma.project.findFirst({ where: { id: BigInt(projectId), deletedAt: null }, select: { status: true } })
    if (!proj) return res.status(404).json({ code: 2004, message: '项目不存在' })
    if (isArchivedStatus(proj.status)) return res.status(400).json({ code: 9002, message: '项目已关闭，不能再建任务' })
    if (priority && !TASK_PRIORITY.includes(priority)) return res.status(400).json({ code: 9002, message: '无效优先级' })
    // v2.1.13(#563): 来源可选; 传了必须是四值之一
    if (req.body.source && !TASK_SOURCES.includes(req.body.source)) {
      return res.status(400).json({ code: 9002, message: `source 必须为 ${TASK_SOURCES.join('/')}` })
    }
    // v2.1.8(#510): AC/验收级别预校验
    const acClean = normalizeAcceptance(req.body.acceptanceCriteria, res)
    if (acClean === false) return
    if (cleanInteraction(req.body.interactionRequirement) === false) return res.status(400).json({ code: 9002, message: `交互要求过长(上限 ${INTERACTION_MAX} 字)` })
    if (req.body.reviewLevel && !REVIEW_LEVELS.includes(req.body.reviewLevel)) {
      return res.status(400).json({ code: 9002, message: `reviewLevel 必须为 ${REVIEW_LEVELS.join('/')}` })
    }

    // assigneeUserId: 按用户指派(成员可能没有工程师档案, 如项目经理/销售),
    // 自动补建档案后转成 engineer.id 存储 (assigneeId 全链路语义是 engineer.id)
    if (!assigneeId && assigneeUserId) {
      let eng = await prisma.engineer.findUnique({ where: { userId: BigInt(assigneeUserId) } })
      if (!eng) eng = await prisma.engineer.create({ data: { userId: BigInt(assigneeUserId) } })
      assigneeId = eng.id
    }

    const task = await prisma.task.create({
      data: {
        projectId: BigInt(projectId),
        milestoneId: milestoneId ? BigInt(milestoneId) : null,
        title,
        description: description || null,
        assigneeId: assigneeId ? BigInt(assigneeId) : null,
        status,
        priority,
        dueDate: dueDate ? new Date(dueDate) : null,
        actualHours: hours ?? null,
        // v2.1.0 小组制: 可选挂组
        // v2.1.8(#510) 验收自动化: AC checklist + 验收级别
        acceptanceCriteria: acClean ?? undefined,
        // 0.8.1 交互要求(可选; 从需求文档入库的功能走 confirm, 那里必填)
        interactionRequirement: cleanInteraction(req.body.interactionRequirement) ?? null,
        reviewLevel: REVIEW_LEVELS.includes(req.body.reviewLevel) ? req.body.reviewLevel : 'L1_API',
        // v2.1.13(#563): 来源标注 + 创建人留痕(识别增量需求口径依赖创建人=负责人判断)
        source: req.body.source || null,
        createdBy: BigInt(req.user.id)
      }
    })

    // 0.7.0 P1-c: 直接建成进行中 / 完成也是一次状态变化
    await logStatusChange(prisma, { taskId: task.id, from: null, to: task.status, operatorId: req.user.userId ?? req.user.id, note: statusNote(req.body) })

    // v2.8.0(#1143) 路径图: 建任务顺手挂前置 dependsOn: [taskId]; 新节点不可能成环, 只校验同项目/存在
    const dependsOn = Array.isArray(req.body.dependsOn) ? [...new Set(req.body.dependsOn.map(String))].slice(0, 20) : []
    const dependencyErrors = []
    for (const predId of dependsOn) {
      try {
        await validateNewEdge({ predecessorId: predId, successorId: task.id, type: 'BLOCKS' })
        await prisma.taskDependency.create({ data: { predecessorId: BigInt(predId), successorId: task.id, type: 'BLOCKS', createdBy: BigInt(req.user.id) } })
      } catch (e) { dependencyErrors.push(`#${predId}: ${e.message}`) }
    }

    // v1.4.x: 创建时携带附件 [{ filename, fileUrl, fileSize }] (先上传拿 url)
    const attachments = Array.isArray(req.body.attachments) ? req.body.attachments : []
    for (const a of attachments.slice(0, 20)) {
      if (!a?.fileUrl || !a?.filename) continue
      await prisma.taskAttachment.create({
        data: {
          taskId: task.id,
          filename: String(a.filename).slice(0, 200),
          fileUrl: String(a.fileUrl),
          fileSize: a.fileSize ? BigInt(a.fileSize) : null,
          uploadedBy: BigInt(req.user.id)
        }
      }).catch(() => {})
    }

    // 活动
    await recordActivity({
      actorId: req.user.id,
      entity: 'task',
      entityId: task.id,
      action: 'created',
      summary: `创建任务 "${title}"`,
      data: { projectId: String(projectId), priority }
    })

    // 通知被指派的人
    if (assigneeId) await notifyAssigned({ taskId: task.id, projectId, title, assigneeId, actorId: req.user.id })

    res.json({ code: 0, data: { ...taskOut(task), ...(dependsOn.length ? { dependsOn, dependencyErrors } : {}) } })
  } catch (e) {
    res.status(500).json({ code: 9001, message: e.message })
  }
})

// 更新
router.put('/:id', requirePermission('task.edit'), async (req, res) => {
  try {
    const id = BigInt(req.params.id)
    const existing = await prisma.task.findFirst({ where: { id, deletedAt: null } })
    if (!existing) return res.status(404).json({ code: 9004, message: '任务不存在' })

    const { milestoneId, title, description, assigneeUserId, status, priority, dueDate, projectId } = req.body
    let { assigneeId } = req.body
    // 与创建一致: 按用户指派时自动补建工程师档案
    if (assigneeId === undefined && assigneeUserId) {
      let eng = await prisma.engineer.findUnique({ where: { userId: BigInt(assigneeUserId) } })
      if (!eng) eng = await prisma.engineer.create({ data: { userId: BigInt(assigneeUserId) } })
      assigneeId = eng.id
    }
    const data = {}
    // v1.9.2 跨项目移动: 校验目标项目; 未同时指定新里程碑则清空(旧里程碑属旧项目, 防悬挂)
    if (projectId !== undefined && projectId && BigInt(projectId) !== existing.projectId) {
      const target = await prisma.project.findFirst({
        where: { id: BigInt(projectId), deletedAt: null }, select: { id: true }
      })
      if (!target) return res.status(400).json({ code: 9002, message: '目标项目不存在' })
      data.projectId = target.id
      if (milestoneId === undefined) data.milestoneId = null
      else if (milestoneId) {
        const ms = await prisma.milestone.findFirst({
          where: { id: BigInt(milestoneId), projectId: target.id, deletedAt: null }, select: { id: true }
        })
        if (!ms) return res.status(400).json({ code: 9002, message: '指定的里程碑不属于目标项目' })
      }
    }
    if (milestoneId !== undefined) data.milestoneId = milestoneId ? BigInt(milestoneId) : null
    // v2.1.0 小组制: 挂组/换组/摘组(传 null 或空串清空)
    if (title !== undefined) data.title = title
    if (description !== undefined) data.description = description
    if (assigneeId !== undefined) data.assigneeId = assigneeId ? BigInt(assigneeId) : null
    if (status !== undefined) {
      if (!TASK_STATUS.includes(status)) return res.status(400).json({ code: 9002, message: '无效状态' })
      if (status === 'VERIFIED' && existing.status !== 'VERIFIED') {
        const why = verifyBlocked(req.user, existing)
        if (why) return res.status(403).json({ code: 9003, message: why })
        if ((await missingEvidence([id])).length) return sendEvidenceRequired(res, [id])   // 0.8.21
      }
      data.status = status
      if (status === 'DONE' && !existing.completedAt) data.completedAt = new Date()
      if (status !== 'DONE') data.completedAt = null
      // 0.8.11 OKR-12: 验收时间; 离开 VERIFIED 清空
      if (status === 'VERIFIED' && existing.status !== 'VERIFIED') data.verifiedAt = new Date()
      if (status !== 'VERIFIED') data.verifiedAt = null
      // v2.0.1(#391): 转等候生产不再强制计划起止(主人反馈这步多余), 传了就存; 流转时间留痕
      if (status === 'QUEUED' && existing.status !== 'QUEUED') {
        const ps = req.body.plannedStartAt || existing.plannedStartAt
        const pe = req.body.plannedEndAt || existing.plannedEndAt
        if (ps) data.plannedStartAt = new Date(ps)
        if (pe) data.plannedEndAt = new Date(pe)
        data.queuedAt = new Date()
      }
      if (status === 'IN_PROGRESS' && existing.status !== 'IN_PROGRESS') data.startedAt = new Date()
    }
    if (priority !== undefined) {
      if (!TASK_PRIORITY.includes(priority)) return res.status(400).json({ code: 9002, message: '无效优先级' })
      data.priority = priority
    }
    if (dueDate !== undefined) data.dueDate = dueDate ? new Date(dueDate) : null
    // 0.5.0: 实际工时(小时); 传 null/空串清空
    if (req.body.actualHours !== undefined) {
      const hours = parseActualHours(req.body.actualHours)
      if (hours === INVALID) return res.status(400).json({ code: 9002, message: ACTUAL_HOURS_MSG })
      data.actualHours = hours
    }
    // v2.1.8(#510): AC checklist / 验收级别
    if (req.body.acceptanceCriteria !== undefined) {
      const acClean = normalizeAcceptance(req.body.acceptanceCriteria, res)
      if (acClean === false) return
      data.acceptanceCriteria = acClean
    }
    if (req.body.reviewLevel !== undefined) {
      if (req.body.reviewLevel && !REVIEW_LEVELS.includes(req.body.reviewLevel)) {
        return res.status(400).json({ code: 9002, message: `reviewLevel 必须为 ${REVIEW_LEVELS.join('/')}` })
      }
      data.reviewLevel = req.body.reviewLevel || 'L1_API'
    }
    // 0.8.1 交互要求: 补上了就不再是「交互待补」; 传空串 / null 清空
    if (req.body.interactionRequirement !== undefined) {
      const ix = cleanInteraction(req.body.interactionRequirement)
      if (ix === false) return res.status(400).json({ code: 9002, message: `交互要求过长(上限 ${INTERACTION_MAX} 字)` })
      data.interactionRequirement = ix
      if (ix) data.interactionWaived = false
    }
    // v2.1.13(#563): 来源标注; 传空串/null 清空回未标注
    if (req.body.source !== undefined) {
      if (req.body.source && !TASK_SOURCES.includes(req.body.source)) {
        return res.status(400).json({ code: 9002, message: `source 必须为 ${TASK_SOURCES.join('/')}` })
      }
      data.source = req.body.source || null
    }

    // 0.7.9 指派给的人须在职且有功能查看权限(行内快速指派与编辑表单同一口径)
    if (data.assigneeId && String(data.assigneeId) !== String(existing.assigneeId ?? '')) {
      const e = await prisma.engineer.findUnique({ where: { id: data.assigneeId }, select: { userId: true } })
      if (!e || !(await assignableUser(e.userId))) return res.status(400).json({ code: 9002, message: '这个人不能被指派(已停用或没有查看功能的权限)' })
    }
    const task = await prisma.task.update({ where: { id }, data })
    if (data.status !== undefined) {
      await logStatusChange(prisma, { taskId: id, from: existing.status, to: task.status, operatorId: req.user.userId ?? req.user.id, note: statusNote(req.body) })
    }
    // 0.7.9 负责人 / 完成时间 / 状态 / 优先级 改动写审计(行内编辑、弹窗、编辑表单都走这里; 改回去也留一条)
    const quick = quickDiff(quickSnapshot(existing), quickSnapshot(task))
    if (quick.fields.length) {
      await logInternalAction(req, 'TASK_UPDATE', {
        resourceType: 'task', resourceId: id,
        details: { title: task.title, fields: quick.fields, before: quick.before, after: quick.after, via: req.body?.via === 'quick' ? 'quick' : 'form' }
      })
    }

    // v2.8.0(#1143) 路径图: 跨项目移动后旧项目里的依赖边全部失效(边只能在同项目内), 评论留痕
    if (data.projectId && data.projectId !== existing.projectId) {
      const n = await detachTaskEdges(id)
      if (n > 0) {
        await prisma.comment.create({ data: { entity: 'task', entityId: id, authorId: BigInt(req.user.id), content: `🔀 任务移出项目 #${existing.projectId}，原有 ${n} 条依赖关系已解除（依赖只能建在同一项目内）` } }).catch(() => {})
      }
    }

    // 活动
    if (status && status !== existing.status) {
      await recordActivity({
        actorId: req.user.id,
        entity: 'task',
        entityId: id,
        action: status === 'DONE' ? 'completed' : status === 'VERIFIED' ? 'verified' : 'status_changed',
        summary: `任务 "${existing.title}" 状态：${existing.status} → ${status}`
      })
    }

    // 换了负责人: 通知新负责人, 活动流留痕(MCP 的 assign_task 和编辑弹窗都走这里)
    if (data.assigneeId !== undefined && String(data.assigneeId ?? '') !== String(existing.assigneeId ?? '')) {
      const who = data.assigneeId
        ? await notifyAssigned({ taskId: id, projectId: existing.projectId, title: task.title, assigneeId: data.assigneeId, actorId: req.user.id })
        : null
      await recordActivity({
        actorId: req.user.id, entity: 'task', entityId: id, action: 'assigned',
        summary: data.assigneeId ? `任务 "${task.title}" 指派给 ${who || '工程师'}` : `任务 "${task.title}" 取消了负责人`
      })
    }

    // 状态变化时通知相关人
    if (status && status !== existing.status && (status === 'DONE' || status === 'VERIFIED') && existing.assigneeId) {
      const [proj, eng] = await Promise.all([
        prisma.project.findUnique({ where: { id: existing.projectId }, select: { name: true } }),
        prisma.engineer.findUnique({ where: { id: existing.assigneeId }, select: { user: { select: { id: true } } } })
      ])
      if (eng?.user) {
        await pushNotification({
          userId: eng.user.id,
          actorId: req.user.id,   // v2.5.5(#912) 自己置 DONE 不用提醒自己
          type: 'TASK_STATUS_CHANGED',
          title: status === 'DONE' ? '✅ 任务完成' : '✓ 任务已验收',
          body: `${proj?.name || ''}：${existing.title}`,
          link: `/admin/tasks?open=${existing.id}`,
          data: { taskId: String(id), projectId: String(existing.projectId) }
        })
      }
    }

    res.json({ code: 0, data: { ...taskOut(task), assigneeName: await engineerName(task.assigneeId) } })
  } catch (e) {
    res.status(500).json({ code: 9001, message: e.message })
  }
})

// 删除
router.delete('/:id', requirePermission('task.delete'), async (req, res) => {
  try {
    const id = BigInt(req.params.id)
    await prisma.task.update({ where: { id }, data: { deletedAt: new Date() } })
    await detachTaskEdges(id)   // v2.8.0(#1143) 路径图: 节点没了边也得没
    res.json({ code: 0, data: { id: req.params.id, deleted: true } })
  } catch (e) {
    res.status(500).json({ code: 9001, message: e.message })
  }
})

/**
 * POST /api/fde/tasks/archive-verified  (v1.2.9 一键归档)
 * 把可见范围内所有「已验收」任务归档; body: { projectId? } 可限定项目
 * 权限沿用 task.delete(管理层口径), 非破坏性可恢复
 */
router.post('/archive-verified', requirePermission('task.delete'), async (req, res) => {
  try {
    const { projectId } = req.body
    const projectScope = await buildScopeWhere(req.user, 'project')
    const where = {
      status: 'VERIFIED', deletedAt: null, archivedAt: null,
      ...(projectId ? { projectId: BigInt(projectId) } : {}),
      ...(Object.keys(projectScope).length ? { project: { deletedAt: null, ...projectScope } } : {})
    }
    const r = await prisma.task.updateMany({ where, data: { archivedAt: new Date() } })
    await recordActivity({
      actorId: req.user.id, entity: 'task', entityId: BigInt(0),
      action: 'archived', summary: `一键归档 ${r.count} 个已验收任务`
    })
    res.json({ code: 0, data: { archived: r.count } })
  } catch (e) {
    console.error('[tasks archive-verified]', e)
    res.status(500).json({ code: 9001, message: e.message })
  }
})

/**
 * POST /api/fde/tasks/batch-verify { taskIds: [..] } — 批量验收(#1275)
 * 逐条校验(存在 / 当前是 DONE / 负责人或经理管理员), 逐条留痕; 返回成功数与失败明细。
 * 权限与单个验收(POST /:id/status status=VERIFIED)完全一致。
 */
router.post('/batch-verify', requirePermission('task.changeStatus'), async (req, res) => {
  try {
    const raw = req.body?.taskIds
    if (!Array.isArray(raw) || !raw.length) return res.status(400).json({ code: 9002, message: 'taskIds 不能为空' })
    const ids = [...new Set(raw.map(v => { try { return BigInt(v) } catch { return null } }).filter(Boolean))].slice(0, 100)


    let verified = 0
    const failed = []
    for (const id of ids) {
      const task = await prisma.task.findFirst({ where: { id, deletedAt: null } })
      if (!task) { failed.push({ id: String(id), reason: '任务不存在' }); continue }
      const why = verifyBlocked(req.user, task)
      if (why) { failed.push({ id: String(id), reason: why }); continue }
      // 0.8.21 没有验收材料的跳过, 其余照常验收
      if ((await missingEvidence([id])).length) { failed.push({ id: String(id), reason: EVIDENCE_REQUIRED_MESSAGE, error: EVIDENCE_REQUIRED.error }); continue }
      await prisma.task.update({ where: { id }, data: { status: 'VERIFIED', ...(task.status !== 'VERIFIED' ? { verifiedAt: new Date() } : {}) } })
      await logStatusChange(prisma, { taskId: id, from: task.status, to: 'VERIFIED', operatorId: req.user.userId ?? req.user.id })   // DONE→VERIFIED 不重复记完成
      await recordActivity({
        actorId: req.user.id, entity: 'task', entityId: id,
        action: 'verified', summary: `任务 "${task.title}" 状态：DONE → VERIFIED（批量验收）`
      })
      verified++
    }
    res.json({ code: 0, data: { verified, failed, total: ids.length } })
  } catch (e) {
    console.error('[tasks batch-verify]', e)
    res.status(500).json({ code: 9001, message: e.message })
  }
})

/** POST /api/fde/tasks/:id/unarchive  恢复归档任务 */
router.post('/:id/unarchive', requirePermission('task.delete'), async (req, res) => {
  try {
    const task = await prisma.task.update({ where: { id: BigInt(req.params.id) }, data: { archivedAt: null } })
    res.json({ code: 0, data: taskOut(task) })
  } catch (e) {
    res.status(500).json({ code: 9001, message: e.message })
  }
})

// 状态流转快捷接口
router.post('/:id/status', requirePermission('task.changeStatus'), async (req, res) => {
  try {
    const id = BigInt(req.params.id)
    const { status } = req.body
    if (!TASK_STATUS.includes(status)) return res.status(400).json({ code: 9002, message: '无效状态' })
    const existing = await prisma.task.findFirst({ where: { id, deletedAt: null } })
    if (!existing) return res.status(404).json({ code: 9004, message: '任务不存在' })

    // 校验：只有 assignee、或 ADMIN/MANAGER 才能改
    // 1.2.7 修复: Task.assigneeId 存的是 Engineer.id(工程师档案), 此前误与 User.id 对比,
    // 导致被指派的 FDE 点"开始/完成"永远 403。改为按 engineerId 对比(JWT 有则用, 没有则查档案)
    const isAdminLike = ['ADMIN', 'MANAGER'].includes(req.user.role)
    let can = isAdminLike
    // 0.5.4 抢单: 未指派任务置 IN_PROGRESS 时要落负责人, 管理员也查一下自己的工程师档案
    const grabbing = !existing.assigneeId && status === 'IN_PROGRESS'
    let myEngineerId = null
    if ((!can && existing.assigneeId) || grabbing) {
      myEngineerId = req.user.engineerId
      if (!myEngineerId) {
        const me = await prisma.engineer.findUnique({ where: { userId: BigInt(req.user.userId) } })
        myEngineerId = me?.id
      }
    }
    if (!can && existing.assigneeId) {
      const mine = myEngineerId != null && String(existing.assigneeId) === String(myEngineerId)
      // 0.5.4: 别人已经开工的任务, 再置 IN_PROGRESS 视为抢单失败(409/9010), 而不是 403, 方便 agent 直接换下一个
      if (!mine && status === 'IN_PROGRESS' && existing.status === 'IN_PROGRESS') {
        return res.status(409).json(await taskConflictBody(id))
      }
      can = mine
    }
    // 0.5.4: 未指派任务, 项目内可见的工程师可以抢(置 IN_PROGRESS 并落成负责人)
    if (!can && grabbing && myEngineerId != null) {
      const projectScope = await buildScopeWhere(req.user, 'project')
      const visible = await prisma.project.findFirst({ where: { id: existing.projectId, deletedAt: null, ...projectScope }, select: { id: true } })
      can = !!visible
    }
    if (!can) return res.status(403).json({ code: 9003, message: '无权修改此任务（仅任务负责人或经理/管理员可操作）' })
    if (status === 'VERIFIED' && existing.status !== 'VERIFIED') {
      const why = verifyBlocked(req.user, existing)
      if (why) return res.status(403).json({ code: 9003, message: why })
      if ((await missingEvidence([id])).length) return sendEvidenceRequired(res, [id])   // 0.8.21
    }

    const data = {
      status,
      completedAt: status === 'DONE' ? new Date() : (status === 'TODO' || status === 'IN_PROGRESS' || status === 'QUEUED' ? null : existing.completedAt)
    }
    // 0.8.11 OKR-12: 验收时间(AUTO_FEATURES 按它落到周期里); 离开 VERIFIED 清空
    if (status === 'VERIFIED' && existing.status !== 'VERIFIED') data.verifiedAt = new Date()
    if (status !== 'VERIFIED') data.verifiedAt = null
    // v2.0.1(#391): 转等候生产不再强制计划起止(主人反馈这步多余), 传了就存; 各段流转时间留痕
    if (status === 'QUEUED' && existing.status !== 'QUEUED') {
      const ps = req.body.plannedStartAt || existing.plannedStartAt
      const pe = req.body.plannedEndAt || existing.plannedEndAt
      if (ps) data.plannedStartAt = new Date(ps)
      if (pe) data.plannedEndAt = new Date(pe)
      data.queuedAt = new Date()
    }
    if (status === 'IN_PROGRESS' && existing.status !== 'IN_PROGRESS') data.startedAt = new Date()
    if (grabbing && myEngineerId != null) data.assigneeId = BigInt(myEngineerId)
    // 0.5.4 先读后 CAS: 只有状态(抢单时还有"仍未指派")没被别人改过才落库, 两个 agent 同时抢只有一个成功
    const casWhere = { id, deletedAt: null, status: existing.status }
    if (grabbing) casWhere.assigneeId = null
    const r = await prisma.task.updateMany({ where: casWhere, data })
    if (r.count === 0) {
      const body = await taskConflictBody(id)
      if (!body) return res.status(404).json({ code: 9004, message: '任务不存在' })
      return res.status(409).json(body)
    }
    await logStatusChange(prisma, { taskId: id, from: existing.status, to: status, operatorId: req.user.userId ?? req.user.id, note: statusNote(req.body) })
    const task = await prisma.task.findUnique({ where: { id } })
    await recordActivity({
      actorId: req.user.id,
      entity: 'task',
      entityId: id,
      action: 'status_changed',
      summary: `任务 "${existing.title}" 状态：${existing.status} → ${status}`
    })
    res.json({ code: 0, data: taskOut(task) })
  } catch (e) {
    res.status(500).json({ code: 9001, message: e.message })
  }
})

// ===== v1.4.x 任务附件 =====

/**
 * POST /api/fde/tasks/:id/attachments  { filename, fileUrl, fileSize?, commentId? }
 * 文件先走 /api/fde/uploads 上传拿 url; commentId 传入时为评论附件
 */
router.post('/:id/attachments', requirePermission('task.edit'), async (req, res) => {
  try {
    const taskId = BigInt(req.params.id)
    const task = await prisma.task.findFirst({ where: { id: taskId, deletedAt: null } })
    if (!task) return res.status(404).json({ code: 9004, message: '任务不存在' })
    const { filename, fileUrl, fileSize, commentId } = req.body || {}
    if (!filename || !fileUrl) return res.status(400).json({ code: 9002, message: '文件名和文件地址必填' })
    const att = await prisma.taskAttachment.create({
      data: {
        taskId,
        commentId: commentId ? BigInt(commentId) : null,
        filename: String(filename).slice(0, 200),
        fileUrl: String(fileUrl),
        fileSize: fileSize ? BigInt(fileSize) : null,
        uploadedBy: BigInt(req.user.id)
      }
    })
    res.json({ code: 0, data: att })
  } catch (e) {
    res.status(500).json({ code: 9001, message: e.message })
  }
})

/**
 * DELETE /api/fde/tasks/attachments/:attId  (本人上传的 或 有 task.delete 权限)
 */
router.delete('/attachments/:attId', requirePermission('task.edit'), async (req, res) => {
  try {
    const id = BigInt(req.params.attId)
    const att = await prisma.taskAttachment.findFirst({ where: { id, deletedAt: null } })
    if (!att) return res.status(404).json({ code: 9004, message: '附件不存在' })
    const isOwner = String(att.uploadedBy) === String(req.user.id)
    if (!isOwner && !hasPermission(req.user, 'task.delete')) {
      return res.status(403).json({ code: 1003, message: '只能删除自己上传的附件' })
    }
    await prisma.taskAttachment.update({ where: { id }, data: { deletedAt: new Date() } })
    res.json({ code: 0, message: '已删除' })
  } catch (e) {
    res.status(500).json({ code: 9001, message: e.message })
  }
})

// v2.12.0(#1261) 任务运行时间线: 点徽标展开。合并派工 dev_run_events 与巡检 presence 心跳,
// 按时间倒序; 巡检只产生心跳点(无 progress, 不编造进度)。
router.get('/:id/run-timeline', requirePermission('task.view'), async (req, res) => {
  try {
    const task = await prisma.task.findFirst({
      where: { id: BigInt(req.params.id), deletedAt: null },
      select: { id: true, projectId: true, startedAt: true }
    })
    if (!task) return res.status(404).json({ code: 9004, message: '任务不存在' })

    // 派工: 该任务所有 dev_run 的事件
    const runs = await prisma.devRun.findMany({
      where: { taskId: task.id },
      select: { id: true, status: true, agentName: true, events: { orderBy: { id: 'desc' }, take: 200 } }
    })
    const items = []
    for (const r of runs) {
      for (const e of r.events) {
        items.push({
          source: 'DISPATCH', at: e.createdAt,
          level: e.level, phase: e.phase, progress: e.progress,
          message: e.message, agentName: r.agentName
        })
      }
    }

    // 巡检: presence 当前曾指向该任务的心跳。presence 是单行不断刷新,
    // 只能给出最新一次心跳点(其 taskId 仍指向本任务时)。
    const presences = await prisma.agentPresence.findMany({
      where: { taskId: task.id },
      select: { agentName: true, lastBeatAt: true, phase: true, activity: true }
    })
    for (const p of presences) {
      items.push({
        source: 'PATROL', at: p.lastBeatAt,
        phase: p.phase, message: p.activity, agentName: p.agentName
      })
    }

    items.sort((a, b) => new Date(b.at) - new Date(a.at))
    res.json({ code: 0, data: { list: items } })
  } catch (e) {
    res.status(500).json({ code: 9001, message: e.message })
  }
})

export default router
