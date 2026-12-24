// 0.7.0 P1-c 交付三视图 + 交付清单导出 + 历史任务迁移  /api/fde/delivery
// 回答「这个项目这个月交付了哪些功能」。
//
// 口径(需求 6.4, 写死在这里, 接口也回 basis 字段):
//   完成 = delivery_log 里 COMPLETED 事件落在该区间的功能(按功能去重), 不按 tasks.completed_at 回算
//   计划 = 功能的 dueDate 落在该区间, 或粗排档(planBucket)落在该区间(档相对「现在」: 本周 / 下周 / 本月)
//   区间按东八区切; 已删除的功能 / 已删除项目不计; 非 ADMIN 只看自己数据范围内的项目
// 权限: 看 = project.view; 迁移 = ADMIN
import express from 'express'
import prisma from '../../lib/prisma.js'
import { internalAuth, requirePermission, requireRole, buildScopeWhere } from '../../lib/auth.js'
import { buildScopedWhere } from '../../lib/scopedQuery.js'
import { logInternalAction } from '../../lib/audit.js'
import { createDoc, acceptanceToText, planText, dayStr } from '../../services/requirementDocs.js'
import {
  COMPLETE_STATUSES, PeriodError, parseDay, parseWeek, parseMonth, bucketsInPeriod,
  cstDateStr, dueDateEnd
} from '../../services/deliveryLog.js'

const router = express.Router()
router.use(internalAuth)

const BASIS = {
  completed: '完成 = delivery_log 中 COMPLETED 事件落在区间内的功能(去重), 不按完成时间字段回算',
  planned: '计划 = 截止日期落在区间内, 或粗排档(本周/下周/本月, 相对当前)落在区间内的功能'
}
export const STATUS_ZH = {
  TODO: '待开始', QUEUED: '排队中', IN_PROGRESS: '进行中', DONE: '已完成', VERIFIED: '已验收',
  BLOCKED: '阻塞', REWORK: '返工', ARCHIVED: '已归档', CLOSED: '已关闭', CANCELLED: '已取消'
}

function toBigInt(v) {
  try { const b = BigInt(String(v)); return b > 0n ? b : null } catch { return null }
}
const sid = v => (v == null ? null : String(v))

function wrap(name, fn) {
  return async (req, res) => {
    try {
      await fn(req, res)
    } catch (e) {
      if (e instanceof PeriodError) return res.status(400).json({ code: 8320, error: 'VALIDATION', message: e.message })
      if (e.status) return res.status(e.status).json({ code: e.code, error: e.error, message: e.message })
      console.error(`[fde/delivery ${name}]`, e)
      res.status(500).json({ code: 9001, message: e.message })
    }
  }
}
function fail(status, code, error, message) { return Object.assign(new Error(message), { status, code, error }) }

/** 任务表上的项目过滤(数据范围 + 可选 projectId); projectId 不在范围内 → 404 */
export async function projectFilter(user, projectIdRaw) {
  const scope = await buildScopeWhere(user, 'project')
  if (projectIdRaw) {
    const id = toBigInt(projectIdRaw)
    const p = id && await prisma.project.findFirst({ where: buildScopedWhere({ id, deletedAt: null }, scope), select: { id: true, code: true, name: true } })
    if (!p) throw fail(404, 8321, 'NOT_FOUND', '项目不存在或无权访问')
    return { project: p, taskWhere: { projectId: p.id, project: { deletedAt: null } } }
  }
  return { project: null, taskWhere: { project: buildScopedWhere({ deletedAt: null }, scope) } }
}

/** 区间内某类事件 → Map(functionId → 该区间内最晚一条) */
async function eventsIn(period, event, extraIds = null) {
  const rows = await prisma.deliveryLog.findMany({
    where: { event, occurredAt: { gte: period.start, lt: period.end }, ...(extraIds ? { functionId: { in: extraIds } } : {}) },
    orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }]
  })
  const m = new Map()
  for (const r of rows) m.set(String(r.functionId), r)
  return m
}

/** 功能 id → 最新一条某类事件(不限区间, 可加上限) */
export async function latestEvent(ids, event, before = null) {
  if (!ids.length) return new Map()
  const rows = await prisma.deliveryLog.findMany({
    where: { functionId: { in: ids }, event, ...(before ? { occurredAt: { lt: before } } : {}) },
    orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }]
  })
  const m = new Map()
  for (const r of rows) m.set(String(r.functionId), r)
  return m
}

export const TASK_SELECT = {
  id: true, title: true, status: true, projectId: true, requirementDocId: true, docItemNo: true,
  assigneeId: true, dueDate: true, planBucket: true, startedAt: true, acceptanceCriteria: true, sortOrder: true,
  interactionRequirement: true, interactionWaived: true,
  project: { select: { id: true, code: true, name: true } }
}

/** 补上需求文档(编号 / 标题)与负责人(userId / 姓名) */
export async function decorate(tasks) {
  const docIds = [...new Set(tasks.map(t => t.requirementDocId).filter(Boolean).map(String))]
  const engIds = [...new Set(tasks.map(t => t.assigneeId).filter(Boolean).map(String))]
  const [docs, engs] = await Promise.all([
    docIds.length ? prisma.requirementDoc.findMany({ where: { id: { in: docIds.map(BigInt) } }, select: { id: true, docNo: true, title: true, status: true, proposedAt: true, startedAt: true, launchAt: true } }) : [],
    engIds.length ? prisma.engineer.findMany({ where: { id: { in: engIds.map(BigInt) } }, select: { id: true, user: { select: { id: true, name: true } } } }) : []
  ])
  const docMap = new Map(docs.map(d => [String(d.id), d]))
  const engMap = new Map(engs.map(e => [String(e.id), e.user]))
  return tasks.map(t => {
    const d = t.requirementDocId ? docMap.get(String(t.requirementDocId)) : null
    const u = t.assigneeId ? engMap.get(String(t.assigneeId)) : null
    return {
      ...t,
      _doc: d || null,
      _assignee: u ? { userId: sid(u.id), name: u.name } : null
    }
  })
}

export function itemOut(t, extra = {}) {
  return {
    id: sid(t.id), name: t.title, itemNo: t.docItemNo || null, status: t.status,
    projectId: sid(t.projectId), projectName: t.project?.name || null,
    docId: t._doc ? sid(t._doc.id) : null, docNo: t._doc?.docNo || null, docTitle: t._doc?.title || null,
    assigneeUserId: t._assignee?.userId || null, assigneeName: t._assignee?.name || null,
    dueDate: t.dueDate ? new Date(t.dueDate).toISOString().slice(0, 10) : null,
    ...extra
  }
}

/** 区间内 COMPLETED 的功能(范围内、未删), 带该区间最晚一次完成时间 */
export async function completedIn(period, taskWhere) {
  const ev = await eventsIn(period, 'COMPLETED')
  if (!ev.size) return []
  const tasks = await prisma.task.findMany({
    where: { id: { in: [...ev.keys()].map(BigInt) }, deletedAt: null, ...taskWhere },
    select: TASK_SELECT
  })
  return (await decorate(tasks)).map(t => ({ t, at: ev.get(String(t.id)).occurredAt, log: ev.get(String(t.id)) }))
}

/** 区间内「计划」的功能: dueDate 落在区间 或 粗排档落在区间 */
export async function plannedIn(kind, period, taskWhere) {
  const first = new Date(`${cstDateStr(period.start)}T00:00:00Z`)
  const last = new Date(`${cstDateStr(new Date(period.end.getTime() - 1))}T00:00:00Z`)
  const buckets = bucketsInPeriod(kind, period)
  const tasks = await prisma.task.findMany({
    where: {
      deletedAt: null, ...taskWhere,
      OR: [{ dueDate: { gte: first, lte: last } }, ...(buckets.length ? [{ planBucket: { in: buckets } }] : [])]
    },
    select: TASK_SELECT
  })
  return decorate(tasks)
}

const byTime = (a, b) => new Date(b.time || 0) - new Date(a.time || 0)

// ---------------- 今日 ----------------
/**
 * GET /today?date=YYYY-MM-DD&projectId=
 * completed: 当天 COMPLETED 事件; inProgress: 现在进行中、且当天结束前已开始的;
 * blocked: 现在阻塞、且当天结束前已阻塞的(带阻塞原因)
 */
router.get('/today', requirePermission('project.view'), wrap('today', async (req, res) => {
  const period = parseDay(req.query.date)
  const { project, taskWhere } = await projectFilter(req.user, req.query.projectId)
  const done = await completedIn(period, taskWhere)

  const open = await decorate(await prisma.task.findMany({
    where: { deletedAt: null, archivedAt: null, status: { in: ['IN_PROGRESS', 'BLOCKED'] }, ...taskWhere },
    select: TASK_SELECT
  }))
  const ids = open.map(t => t.id)
  const [started, blockedEv] = await Promise.all([latestEvent(ids, 'STARTED', period.end), latestEvent(ids, 'BLOCKED', period.end)])
  const inProgress = []
  const blocked = []
  for (const t of open) {
    if (t.status === 'IN_PROGRESS') {
      const at = started.get(String(t.id))?.occurredAt || t.startedAt   // 流水上线前就在做的: 用开工时间兜底
      if (at && new Date(at) >= period.end) continue
      inProgress.push(itemOut(t, { time: at || null }))
    } else {
      const ev = blockedEv.get(String(t.id))
      if (!ev) continue   // 阻塞发生在这一天之后
      blocked.push(itemOut(t, { time: ev.occurredAt, reason: ev.note || null }))
    }
  }
  res.json({
    code: 0,
    data: {
      date: period.key, projectId: sid(project?.id), basis: BASIS,
      completed: done.map(x => itemOut(x.t, { time: x.at })).sort(byTime),
      inProgress: inProgress.sort(byTime),
      blocked: blocked.sort(byTime)
    }
  })
}))

/** 计划未完成的原因 */
export function unfinishedReason(t, blockNote, now = new Date()) {
  const overdue = t.dueDate && dueDateEnd(t.dueDate) <= now
  let reason
  if (t.status === 'BLOCKED') reason = blockNote ? `阻塞：${blockNote}` : '阻塞'
  else if (t.status === 'IN_PROGRESS') reason = '进行中，未完成'
  else if (t.status === 'REWORK') reason = '返工中'
  else reason = '未开始'
  return {
    reasonCode: t.status === 'BLOCKED' ? 'BLOCKED' : t.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : t.status === 'REWORK' ? 'REWORK' : 'NOT_STARTED',
    reason: overdue ? `${reason}（已过截止日）` : reason,
    note: t.status === 'BLOCKED' ? blockNote || null : null,   // 前端按 reasonCode 翻译, 阻塞原因原样显示
    overdue: !!overdue
  }
}

// ---------------- 本周 ----------------
/** GET /week?week=YYYY-Www&projectId= → {completedCount, plannedCount, byAssignee, unfinished} */
router.get('/week', requirePermission('project.view'), wrap('week', async (req, res) => {
  const period = parseWeek(req.query.week)
  const { project, taskWhere } = await projectFilter(req.user, req.query.projectId)
  const [done, planned] = await Promise.all([completedIn(period, taskWhere), plannedIn('week', period, taskWhere)])
  const doneIds = new Set(done.map(x => String(x.t.id)))

  const agg = new Map()
  for (const { t } of done) {
    const k = t._assignee?.userId || ''
    const cur = agg.get(k) || { userId: t._assignee?.userId || null, name: t._assignee?.name || null, count: 0 }
    cur.count++
    agg.set(k, cur)
  }
  const open = planned.filter(t => !doneIds.has(String(t.id)) && ![...COMPLETE_STATUSES, 'ARCHIVED', 'CLOSED', 'CANCELLED'].includes(t.status))
  const blockNotes = await latestEvent(open.filter(t => t.status === 'BLOCKED').map(t => t.id), 'BLOCKED')
  res.json({
    code: 0,
    data: {
      week: period.key, from: cstDateStr(period.start), to: cstDateStr(new Date(period.end.getTime() - 1)),
      projectId: sid(project?.id), basis: BASIS,
      completedCount: done.length,
      plannedCount: planned.length,
      plannedDoneCount: planned.filter(t => doneIds.has(String(t.id))).length,
      byAssignee: [...agg.values()].sort((a, b) => b.count - a.count),
      completed: done.map(x => itemOut(x.t, { time: x.at })).sort(byTime),
      unfinished: open.map(t => itemOut(t, unfinishedReason(t, blockNotes.get(String(t.id))?.note)))
        .sort((a, b) => (a.dueDate || '9999') .localeCompare(b.dueDate || '9999'))
    }
  })
}))

// ---------------- 本月 ----------------
/** GET /month?month=YYYY-MM&projectId= → {completionRate, byDoc, delayed} */
router.get('/month', requirePermission('project.view'), wrap('month', async (req, res) => {
  const period = parseMonth(req.query.month)
  const { project, taskWhere } = await projectFilter(req.user, req.query.projectId)
  const [done, planned] = await Promise.all([completedIn(period, taskWhere), plannedIn('month', period, taskWhere)])
  const doneIds = new Set(done.map(x => String(x.t.id)))
  const plannedDone = planned.filter(t => doneIds.has(String(t.id))).length

  // 按需求文档: 本月相关功能(计划 ∪ 完成)
  const related = new Map()
  for (const t of planned) related.set(String(t.id), t)
  for (const { t } of done) related.set(String(t.id), t)
  const docAgg = new Map()
  for (const t of related.values()) {
    const k = t._doc ? String(t._doc.id) : ''
    const cur = docAgg.get(k) || {
      docId: t._doc ? sid(t._doc.id) : null, docNo: t._doc?.docNo || null, title: t._doc?.title || null, docStatus: t._doc?.status || null, projectName: t.project?.name || null,
      // 0.8.6 按文档聚合带时间跨度
      proposedAt: dayStr(t._doc?.proposedAt), startedAt: dayStr(t._doc?.startedAt), launchAt: dayStr(t._doc?.launchAt),
      total: 0, done: 0
    }
    cur.total++
    if (doneIds.has(String(t.id))) cur.done++
    docAgg.set(k, cur)
  }

  // 延期: 截止日在本月的功能, 晚于截止日才完成(按流水), 或截止日已过仍未完成
  const now = new Date()
  const first = cstDateStr(period.start)
  const last = cstDateStr(new Date(period.end.getTime() - 1))
  const dueHere = planned.filter(t => t.dueDate && (() => { const d = new Date(t.dueDate).toISOString().slice(0, 10); return d >= first && d <= last })())
  const lastDoneAt = new Map()
  if (dueHere.length) {
    const rows = await prisma.deliveryLog.findMany({ where: { functionId: { in: dueHere.map(t => t.id) }, event: 'COMPLETED' }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] })
    for (const r of rows) lastDoneAt.set(String(r.functionId), r.occurredAt)   // 最后一次完成(重开再完成以最后一次为准)
  }
  const delayed = []
  for (const t of dueHere) {
    const end = dueDateEnd(t.dueDate)
    const fin = COMPLETE_STATUSES.includes(t.status) || t.status === 'ARCHIVED'
    const at = lastDoneAt.get(String(t.id))
    if (fin && at && at > end) {
      delayed.push(itemOut(t, { delayType: 'LATE', completedAt: at, delayDays: Math.ceil((at - end) / 86400e3) }))
    } else if (!fin && end <= now) {
      delayed.push(itemOut(t, { delayType: 'OVERDUE', completedAt: null, delayDays: Math.ceil((now - end) / 86400e3) }))
    }
  }

  res.json({
    code: 0,
    data: {
      month: period.key, projectId: sid(project?.id), basis: BASIS,
      completedCount: done.length,
      plannedCount: planned.length,
      plannedDoneCount: plannedDone,
      // 完成率 = 计划内且本月有完成事件的 / 计划数; 没有计划时为 null(不是 0%)
      completionRate: planned.length ? Math.round(plannedDone / planned.length * 100) : null,
      byDoc: [...docAgg.values()].sort((a, b) => (a.docNo || '~').localeCompare(b.docNo || '~') || (a.projectName || '').localeCompare(b.projectName || '')),
      delayed: delayed.sort((a, b) => b.delayDays - a.delayDays),
      completed: done.map(x => itemOut(x.t, { time: x.at })).sort(byTime)
    }
  })
}))

// ---------------- 交付清单导出 ----------------
function fmtCst(t) {
  if (!t) return ''
  const s = new Date(new Date(t).getTime() + 8 * 3600e3).toISOString()
  return `${s.slice(0, 10)} ${s.slice(11, 16)}`
}
/** CSV 单元格: 引号转义; = + - @ 开头的加 ' 防 Excel 公式注入 */
function csvCell(v) {
  let s = String(v ?? '')
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const mdCell = s => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')
// 0.7.0 P2-a: 补「项目名称」「计划」两列; CSV 首行就是表头(口径不再写进表里)
// 0.8.1: 补「交互要求」(在验收标准前; 空且入库时豁免的写「（交互待补）」)
// 0.8.6: 补「文档开始时间」「文档上线时间」(需求文档标题之后; 老文档没填留空)
export const EXPORT_COLUMNS = ['项目名称', '需求文档编号', '需求文档标题', '文档开始时间', '文档上线时间', '功能编号', '功能名称', '交互要求', '验收标准', '计划', '状态', '负责人', '完成时间']

/** RFC 5987 filename*: encodeURIComponent 之外再编码 ' ( ) * (它们不是 attr-char) */
export function rfc5987(s) {
  return encodeURIComponent(s).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
}
/** Content-Disposition: filename 给 ASCII 兜底(老客户端), filename* 给 UTF-8 中文原名 */
export function attachmentDisposition(filename, asciiFallback) {
  const fb = String(asciiFallback || 'download').replace(/[^\x20-\x7E]/g, '_').replace(/["\\;]/g, '_')
  return `attachment; filename="${fb}"; filename*=UTF-8''${rfc5987(filename)}`
}
/** 文件名里的项目编号: 去掉路径 / 保留字符 */
const fileSafe = s => String(s || '').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 60) || 'project'

/**
 * GET /export?month=YYYY-MM&projectId=&format=csv|md
 * 行 = 该月有任何交付流水(完成 / 开始 / 阻塞 / 解除 / 重开)的功能; 完成时间 = 该月最后一次 COMPLETED
 * 0.7.0 P2-a: 该月没有行 → 204(不下空表); 口径放响应头 X-Export-Basis(URL 编码) 与 Markdown 开头, CSV 首行是表头;
 * 文件名 交付清单_<项目编号>_<YYYY-MM>.<csv|md>(不限项目时项目编号位写「全部」)
 */
router.get('/export', requirePermission('project.view'), wrap('export', async (req, res) => {
  const format = String(req.query.format || 'csv').toLowerCase()
  if (!['csv', 'md'].includes(format)) throw fail(400, 8320, 'VALIDATION', 'format 只能是 csv 或 md')
  const period = parseMonth(req.query.month)
  const { project, taskWhere } = await projectFilter(req.user, req.query.projectId)

  const logs = await prisma.deliveryLog.findMany({
    where: { occurredAt: { gte: period.start, lt: period.end } },
    orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }]
  })
  const lastDone = new Map()
  const touched = new Set()
  for (const l of logs) {
    touched.add(String(l.functionId))
    if (l.event === 'COMPLETED') lastDone.set(String(l.functionId), l.occurredAt)
  }
  const tasks = touched.size
    ? await decorate(await prisma.task.findMany({ where: { id: { in: [...touched].map(BigInt) }, deletedAt: null, ...taskWhere }, select: TASK_SELECT }))
    : []
  // 同一需求文档内按功能清单的拖拽顺序(sort_order), 再按编号 / id 兜底
  tasks.sort((a, b) =>
    (a.project?.name || '').localeCompare(b.project?.name || '') ||
    (a._doc?.docNo || '~').localeCompare(b._doc?.docNo || '~') ||
    ((a.sortOrder ?? 0) - (b.sortOrder ?? 0)) ||
    (a.docItemNo || '~').localeCompare(b.docItemNo || '~', undefined, { numeric: true }) ||
    Number(a.id - b.id))
  const rows = tasks.map(t => [
    t.project?.name || '', t._doc?.docNo || '', t._doc?.title || '（未关联需求文档）', dayStr(t._doc?.startedAt) || '', dayStr(t._doc?.launchAt) || '', t.docItemNo || `#${t.id}`, t.title,
    t.interactionRequirement || (t.interactionWaived ? '（交互待补）' : ''),
    acceptanceToText(t.acceptanceCriteria) || '', planText(t), STATUS_ZH[t.status] || t.status, t._assignee?.name || '',
    fmtCst(lastDone.get(String(t.id)))
  ])
  const scopeName = project ? `${project.name}（${project.code}）` : '全部可见项目'
  const doneN = tasks.filter(t => lastDone.has(String(t.id))).length
  const basis = `口径：该月有交付流水（完成/开始/阻塞/解除阻塞/重新打开）的功能，共 ${tasks.length} 条，其中该月完成 ${doneN} 条；` +
    '完成时间取该月最后一次完成事件（北京时间），不按完成时间字段回算；计划为粗排档（本周/下周/本月，相对导出时）或计划日期'
  res.setHeader('X-Export-Basis', encodeURIComponent(basis))
  res.setHeader('X-Export-Rows', String(rows.length))
  if (!rows.length) return res.status(204).end()   // 不下空表; 前端提示「本月没有交付记录」

  const filename = `交付清单_${project ? fileSafe(project.code) : '全部'}_${period.key}.${format}`
  const fallback = `delivery_${project ? fileSafe(project.code) : 'all'}_${period.key}.${format}`
  let body
  if (format === 'csv') {
    const lines = [EXPORT_COLUMNS.map(csvCell).join(','), ...rows.map(r => r.map(csvCell).join(','))]
    body = '﻿' + lines.join('\r\n') + '\r\n'   // BOM: Excel 直接双击打开不乱码; BOM 之后第一行就是表头
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  } else {
    const lines = [`# 交付清单 ${period.key} · ${scopeName}`, '', `> ${basis}`, `> 导出于 ${fmtCst(new Date())}（北京时间）`, '',
      `| ${EXPORT_COLUMNS.join(' | ')} |`, `|${EXPORT_COLUMNS.map(() => '---').join('|')}|`,
      ...rows.map(r => `| ${r.map(mdCell).join(' | ')} |`)]
    body = '﻿' + lines.join('\n') + '\n'
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8')
  }
  res.setHeader('Content-Disposition', attachmentDisposition(filename, fallback))
  res.send(body)
}))

// ---------------- 历史任务迁移 ----------------
const ARCHIVE_FROM = ['DONE', 'VERIFIED', 'CLOSED']

/** LEGACY 文档正文: 按原里程碑(模块)分组的只读清单 */
export function legacyContentMd(project, tasks, { milestones = new Map(), names = new Map(), generatedAt = new Date() } = {}) {
  const groups = new Map()
  for (const t of tasks) {
    const k = t.milestoneId ? String(t.milestoneId) : ''
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(t)
  }
  const keys = [...groups.keys()].sort((a, b) => {
    if (!a) return 1
    if (!b) return -1
    const ma = milestones.get(a), mb = milestones.get(b)
    return ((ma?.sortOrder ?? 0) - (mb?.sortOrder ?? 0)) || Number(BigInt(a) - BigInt(b))
  })
  const label = s => (s === 'ARCHIVED' ? '已完成（已归档）' : STATUS_ZH[s] || s)
  const out = [
    `# ${project.name} 历史需求文档`, '',
    `> 本文档由历史任务迁移自动生成（${fmtCst(generatedAt)}），只读。原「里程碑」按模块分组列在下面；新需求请新建需求文档。`, '',
    `共 ${tasks.length} 个功能，已完成 ${tasks.filter(t => ['ARCHIVED', ...COMPLETE_STATUSES].includes(t.status)).length} 个。`, ''
  ]
  for (const k of keys) {
    const list = groups.get(k).sort((a, b) => Number(a.id - b.id))
    const ms = k ? milestones.get(k) : null
    out.push(`## ${ms ? ms.name : '未归属里程碑'}（${list.length}）`, '')
    out.push('| 编号 | 功能 | 状态 | 负责人 | 完成时间 |', '|---|---|---|---|---|')
    for (const t of list) {
      out.push(`| #${t.id} | ${mdCell(t.title)} | ${label(t.status)} | ${mdCell(names.get(String(t.assigneeId)) || '—')} | ${t.completedAt ? fmtCst(t.completedAt) : '—'} |`)
    }
    out.push('')
  }
  return out.join('\n')
}

async function rebuildLegacyContent(doc, project) {
  const tasks = await prisma.task.findMany({
    where: { requirementDocId: doc.id, deletedAt: null },
    select: { id: true, title: true, status: true, assigneeId: true, completedAt: true, milestoneId: true }
  })
  const msIds = [...new Set(tasks.map(t => t.milestoneId).filter(Boolean).map(String))]
  const engIds = [...new Set(tasks.map(t => t.assigneeId).filter(Boolean).map(String))]
  const [mss, engs] = await Promise.all([
    msIds.length ? prisma.milestone.findMany({ where: { id: { in: msIds.map(BigInt) } }, select: { id: true, name: true, sortOrder: true } }) : [],
    engIds.length ? prisma.engineer.findMany({ where: { id: { in: engIds.map(BigInt) } }, select: { id: true, user: { select: { name: true } } } }) : []
  ])
  const contentMd = legacyContentMd(project, tasks, {
    milestones: new Map(mss.map(m => [String(m.id), m])),
    names: new Map(engs.map(e => [String(e.id), e.user?.name]))
  })
  await prisma.requirementDoc.update({ where: { id: doc.id }, data: { contentMd } })
}

/**
 * POST /migrate-legacy { dryRun = true, projectIds? }  仅 ADMIN, 幂等
 * 历史任务 = 未删除、所在项目未删除、还没挂需求文档(requirement_doc_id 为空)的 task。
 * ① 其中 DONE/VERIFIED/CLOSED → ARCHIVED, archivedAt 为空的写 now ② 每个有历史任务的项目一份 LEGACY 文档(已有则复用)
 * ③ 该项目全部历史任务挂到 LEGACY 文档 ④ 返回 {projects, archived, attached, orphan}; orphan = 跑完仍没挂上的历史任务
 * dryRun 只算不写, 数字是「将要」; 再跑一次 archived / attached 都是 0
 * projectIds: 只迁这些项目(测试用, 不传 = 全库)
 */
router.post('/migrate-legacy', requireRole('ADMIN'), wrap('migrate', async (req, res) => {
  const dryRun = req.body?.dryRun !== false
  const only = Array.isArray(req.body?.projectIds) ? req.body.projectIds.map(toBigInt).filter(Boolean) : null
  if (only && !only.length) throw fail(400, 8320, 'VALIDATION', 'projectIds 为空')
  const legacyWhere = { deletedAt: null, requirementDocId: null, project: { deletedAt: null }, ...(only ? { projectId: { in: only } } : {}) }

  const tasks = await prisma.task.findMany({ where: legacyWhere, select: { id: true, projectId: true, status: true, archivedAt: true } })
  const byProject = new Map()
  for (const t of tasks) {
    const k = String(t.projectId)
    if (!byProject.has(k)) byProject.set(k, [])
    byProject.get(k).push(t)
  }
  const projects = byProject.size
    ? await prisma.project.findMany({ where: { id: { in: [...byProject.keys()].map(BigInt) } }, select: { id: true, code: true, name: true } })
    : []
  const legacyDocs = projects.length
    ? await prisma.requirementDoc.findMany({ where: { projectId: { in: projects.map(p => p.id) }, status: 'LEGACY', deletedAt: null } })
    : []
  const legacyByProject = new Map(legacyDocs.map(d => [String(d.projectId), d]))
  const me = BigInt(req.user.userId ?? req.user.id)
  const now = new Date()

  const report = { dryRun, projects: 0, legacyCreated: 0, legacyReused: 0, archived: 0, attached: 0, orphan: 0, orphanBefore: tasks.length, details: [] }
  for (const p of projects.sort((a, b) => Number(a.id - b.id))) {
    const list = byProject.get(String(p.id))
    const toArchive = list.filter(t => ARCHIVE_FROM.includes(t.status))
    let doc = legacyByProject.get(String(p.id)) || null
    const created = !doc
    let archived = toArchive.length
    let attached = list.length
    if (!dryRun) {
      if (!doc) {
        try {
          doc = await createDoc(prisma, { projectId: p.id, title: `${p.name} 历史需求文档`.slice(0, 200), docType: 'MD', status: 'LEGACY', contentMd: '', createdBy: me })
        } catch (e) {
          // 并发: 另一次迁移刚建好, 复用
          doc = await prisma.requirementDoc.findFirst({ where: { projectId: p.id, status: 'LEGACY', deletedAt: null } })
          if (!doc) throw e
        }
      }
      const ids = list.map(t => t.id)
      const r = await prisma.$transaction(async tx => {
        const archIds = toArchive.map(t => t.id)
        // 条件里再带一次 status / requirementDocId: 跑的时候被人改过的不动(幂等 + 不覆盖)
        const a1 = archIds.length ? await tx.task.updateMany({ where: { id: { in: archIds }, requirementDocId: null, status: { in: ARCHIVE_FROM }, archivedAt: null }, data: { status: 'ARCHIVED', archivedAt: now } }) : { count: 0 }
        const a2 = archIds.length ? await tx.task.updateMany({ where: { id: { in: archIds }, requirementDocId: null, status: { in: ARCHIVE_FROM } }, data: { status: 'ARCHIVED' } }) : { count: 0 }
        const at = await tx.task.updateMany({ where: { id: { in: ids }, requirementDocId: null, deletedAt: null }, data: { requirementDocId: doc.id } })
        return { archived: a1.count + a2.count, attached: at.count }
      })
      archived = r.archived
      attached = r.attached
      await rebuildLegacyContent(doc, p)
      await logInternalAction(req, 'LEGACY_MIGRATE', {
        resourceType: 'requirement_doc', resourceId: doc.id,
        details: { projectId: String(p.id), docCreated: created, archived, attached, archivedIds: toArchive.map(t => `${t.id}:${t.status}`).slice(0, 500) }
      })
    }
    report.projects++
    if (created) report.legacyCreated++
    else report.legacyReused++
    report.archived += archived
    report.attached += attached
    report.details.push({ projectId: String(p.id), projectCode: p.code, projectName: p.name, docId: sid(doc?.id), docNo: doc?.docNo || null, docCreated: created, archived, attached })
  }
  report.orphan = dryRun ? Math.max(0, tasks.length - report.attached) : await prisma.task.count({ where: legacyWhere })
  if (!dryRun) {
    await logInternalAction(req, 'LEGACY_MIGRATE_RUN', {
      resourceType: 'delivery', details: { projects: report.projects, archived: report.archived, attached: report.attached, orphan: report.orphan, onlyProjects: only ? only.map(String) : null }
    })
  }
  res.json({ code: 0, data: report })
}))

export default router
