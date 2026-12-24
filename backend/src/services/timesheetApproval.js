// 0.8.5 工时审批台: 按「人 + 日」聚合的审批队列 / 统计 / 回复
// 路由见 routes/fde/timesheets.js(/approval-queue, /approval-queue/summary, /:id/reject, /:id/comments)
//
// 口径(队列和统计共用 baseWhere, 保证数字一致):
//   - 范围: 审批人项目范围内(buildScopeWhere 'project'); 非 ADMIN 不含自己的工时(自己的审不了, 放进来只会添乱)
//   - 草稿不进审批台(还没提交给审批人); 软删不进
//   - status: PENDING=SUBMITTED / APPROVED / REJECTED / ALL(三者全部)
//   - date: 'YYYY-MM-DD' 某一天; 'all' 不限日期; 不传 = 最近一个有待审条目的日子(没有待审就是今天)
//   - q: 人名 / 项目名 / 项目编号 / 功能标题 / 工作内容 任一包含(MySQL 默认排序规则不分大小写)
// 卡片 = 一个人一天; 只要这天有一条符合 status + q, 整张卡显示这个人当天全部(非草稿)条目
import prisma from '../lib/prisma.js'
import { buildScopeWhere } from '../lib/auth.js'
import { parseWorkDate } from './timesheetRules.js'
import { locateFunction } from './requirementDocs.js'
import { isProjectInScope } from '../routes/fde/projects.js'

export const QUEUE_STATUSES = { PENDING: ['SUBMITTED'], APPROVED: ['APPROVED'], REJECTED: ['REJECTED'], ALL: ['SUBMITTED', 'APPROVED', 'REJECTED'] }
export const VISIBLE_STATUSES = QUEUE_STATUSES.ALL
export const REJECT_REASON_MAX = 500
export const COMMENT_MAX = 1000
const MAX_CANDIDATES = 5000

const uidOf = (user) => BigInt(user.userId ?? user.id)
export const ymd = (d) => (d instanceof Date ? d : new Date(d)).toISOString().slice(0, 10)

/** 本地(服务器时区)今天 YYYY-MM-DD —— 与报工页「今天」一致 */
export function todayYmd(now = new Date()) {
  const p2 = n => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`
}

/** 归一 status 参数; 非法返回 null */
export function normalizeStatus(s) {
  const k = String(s || 'PENDING').toUpperCase()
  if (k === 'SUBMITTED') return 'PENDING'
  return QUEUE_STATUSES[k] ? k : null
}

/**
 * 卡片状态: 有待审 → PENDING; 否则有驳回 → REJECTED; 否则 APPROVED
 * 纯函数, 前端同款逻辑见 approvalUtils.js
 */
export function cardStatus(entries) {
  if (entries.some(e => e.status === 'SUBMITTED')) return 'PENDING'
  if (entries.some(e => e.status === 'REJECTED')) return 'REJECTED'
  return 'APPROVED'
}

/** 驳回原因校验: 必填, ≤500 字; 返回错误文案或 null */
export function checkRejectReason(reason) {
  const r = String(reason ?? '').trim()
  if (!r) return '驳回必须填写原因'
  if ([...r].length > REJECT_REASON_MAX) return `驳回原因不能超过 ${REJECT_REASON_MAX} 字`
  return null
}

/** 回复内容校验 */
export function checkCommentContent(content) {
  const c = String(content ?? '').trim()
  if (!c) return '回复内容不能为空'
  if ([...c].length > COMMENT_MAX) return `回复不能超过 ${COMMENT_MAX} 字`
  return null
}

async function myEngineerId(user) {
  const me = await prisma.engineer.findUnique({ where: { userId: uidOf(user) }, select: { id: true } })
  return me?.id ?? null
}

/** 审批人范围(项目范围 + 非 ADMIN 排除自己), 不含 status / date / q */
async function scopeWhere(user) {
  const AND = [{ deletedAt: null }]
  const pScope = await buildScopeWhere(user, 'project')
  if (Object.keys(pScope).length) AND.push({ project: pScope })
  if (user.role !== 'ADMIN') {
    const mine = await myEngineerId(user)
    if (mine != null) AND.push({ engineerId: { not: mine } })
  }
  return AND
}

function qWhere(q) {
  const s = String(q || '').trim().slice(0, 100)
  if (!s) return null
  return {
    OR: [
      { engineer: { user: { name: { contains: s } } } },
      { project: { name: { contains: s } } },
      { project: { code: { contains: s } } },
      { task: { is: { title: { contains: s } } } },
      { workContent: { contains: s } }
    ]
  }
}

/** 最近一个有待审条目的日期(范围内); 没有则 null */
async function latestPendingDate(scope) {
  const row = await prisma.timesheet.findFirst({
    where: { AND: [...scope, { status: 'SUBMITTED' }] },
    orderBy: { workDate: 'desc' },
    select: { workDate: true }
  })
  return row ? ymd(row.workDate) : null
}

/**
 * 解析 date 参数 → { date: 'YYYY-MM-DD'|'all', dateWhere, latestPendingDate }
 * 非法日期抛 { status: 400 }
 */
async function resolveDate(rawDate, scope) {
  const latest = await latestPendingDate(scope)
  const raw = String(rawDate ?? '').trim()
  if (raw.toLowerCase() === 'all') return { date: 'all', dateWhere: null, latestPendingDate: latest }
  let date = raw
  if (!date) date = latest || todayYmd()
  const d = parseWorkDate(date)
  if (!d) { const e = new Error('date 应为 YYYY-MM-DD 或 all'); e.status = 400; throw e }
  return { date: ymd(d), dateWhere: { workDate: d }, latestPendingDate: latest }
}

async function baseWhere(user, { date, status, q }) {
  const st = normalizeStatus(status)
  if (!st) { const e = new Error('status 应为 PENDING / APPROVED / REJECTED / ALL'); e.status = 400; throw e }
  const scope = await scopeWhere(user)
  const resolved = await resolveDate(date, scope)
  const AND = [...scope]
  if (resolved.dateWhere) AND.push(resolved.dateWhere)
  const qw = qWhere(q)
  if (qw) AND.push(qw)
  return { st, scope, AND, ...resolved }
}

/**
 * GET /approval-queue/summary
 * 待审条目数 / 待审人数 / 待审工时 / 已通过 / 已驳回 / 已审(通过 + 驳回) —— 与队列同一口径
 */
export async function approvalSummary(user, { date, q } = {}) {
  const { AND, date: d, latestPendingDate: latest } = await baseWhere(user, { date, status: 'ALL', q })
  const [byStatus, pendingPeople] = await Promise.all([
    prisma.timesheet.groupBy({ by: ['status'], where: { AND: [...AND, { status: { in: VISIBLE_STATUSES } }] }, _count: { _all: true }, _sum: { hours: true } }),
    prisma.timesheet.groupBy({ by: ['engineerId'], where: { AND: [...AND, { status: 'SUBMITTED' }] } })
  ])
  const get = s => byStatus.find(x => x.status === s)
  const n = s => get(s)?._count._all || 0
  const pending = n('SUBMITTED'), approved = n('APPROVED'), rejected = n('REJECTED')
  return {
    date: d,
    latestPendingDate: latest,
    pending,
    pendingPeople: pendingPeople.length,
    pendingHours: Number(Number(get('SUBMITTED')?._sum.hours || 0).toFixed(2)),
    approved,
    rejected,
    reviewed: approved + rejected
  }
}

async function userNames(ids) {
  const list = [...new Set(ids.filter(x => x != null).map(String))]
  if (!list.length) return {}
  const rows = await prisma.user.findMany({ where: { id: { in: list.map(BigInt) } }, select: { id: true, name: true } })
  return Object.fromEntries(rows.map(u => [String(u.id), u.name]))
}

/** 功能的来源文档位置: { docId, docNo, title, index, itemNo, deleted } —— 同一文档只解析一次 */
async function docRefs(tasks) {
  const docIds = [...new Set(tasks.map(t => t?.requirementDocId).filter(Boolean).map(String))]
  if (!docIds.length) return () => null
  const docs = await prisma.requirementDoc.findMany({
    where: { id: { in: docIds.map(BigInt) } },
    select: { id: true, docNo: true, title: true, contentMd: true, deletedAt: true }
  })
  const map = Object.fromEntries(docs.map(d => [String(d.id), d]))
  const cache = new Map()
  return (task) => {
    if (!task?.requirementDocId) return null
    const doc = map[String(task.requirementDocId)]
    if (!doc) return null
    const k = String(task.id)
    if (!cache.has(k)) {
      let index = null
      if (!doc.deletedAt) {
        try { index = locateFunction(doc.contentMd, { itemNo: task.docItemNo, title: task.title })?.index ?? null } catch { index = null }
      }
      cache.set(k, { docId: String(doc.id), docNo: doc.docNo, title: doc.title, index, itemNo: task.docItemNo || null, deleted: !!doc.deletedAt })
    }
    return cache.get(k)
  }
}

/** 单条工时 → 审批台条目(含名字 / 来源文档 / 回复) */
function shapeEntry(t, { names, docOf, commentsBy, canDecide }) {
  return {
    id: String(t.id),
    status: t.status,
    workDate: ymd(t.workDate),
    hours: Number(t.hours),
    workContent: t.workContent,
    workCategory: t.workCategory,
    location: t.location,
    project: t.project ? { id: String(t.project.id), code: t.project.code, name: t.project.name } : null,
    task: t.task ? { id: String(t.task.id), title: t.task.title, status: t.task.status } : null,
    doc: t.task ? docOf(t.task) : null,
    milestone: t.milestone ? { id: String(t.milestone.id), name: t.milestone.name } : null,
    submittedAt: t.submittedAt || t.createdAt,
    createdAt: t.createdAt,
    approvedBy: t.approvedBy != null ? String(t.approvedBy) : null,
    approvedByName: t.approvedBy != null ? names[String(t.approvedBy)] || null : null,
    approvedAt: t.approvedAt,
    rejectReason: t.rejectReason,
    lastReject: t.lastRejectReason || t.lastRejectedAt
      ? { reason: t.lastRejectReason, by: t.lastRejectedBy != null ? String(t.lastRejectedBy) : null, byName: t.lastRejectedBy != null ? names[String(t.lastRejectedBy)] || null : null, at: t.lastRejectedAt }
      : null,
    comments: commentsBy[String(t.id)] || [],
    canDecide: canDecide(t)
  }
}

const ENTRY_INCLUDE = {
  project: { select: { id: true, code: true, name: true } },
  task: { select: { id: true, title: true, status: true, requirementDocId: true, docItemNo: true } },
  milestone: { select: { id: true, name: true } },
  engineer: { select: { id: true, user: { select: { id: true, name: true } } } }
}

/** 一批工时的回复, 按工时 id 分组(作者名已带上) */
export async function commentsFor(timesheetIds) {
  if (!timesheetIds.length) return {}
  const rows = await prisma.timesheetComment.findMany({
    where: { timesheetId: { in: timesheetIds.map(BigInt) }, deletedAt: null },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
  })
  const names = await userNames(rows.map(r => r.authorId))
  const out = {}
  for (const r of rows) {
    const k = String(r.timesheetId)
    ;(out[k] ||= []).push({ id: String(r.id), timesheetId: k, authorId: String(r.authorId), authorName: names[String(r.authorId)] || null, content: r.content, createdAt: r.createdAt })
  }
  return out
}

/**
 * GET /approval-queue
 * 返回 { date, latestPendingDate, status, list: [card], total, nextCursor }
 * card = { key, engineerId, userId, name, date, totalHours, pendingHours, status, counts, submittedAt, entries }
 */
export async function approvalQueue(user, { date, status, q, cursor, limit } = {}) {
  const { st, scope, AND, date: d, latestPendingDate: latest } = await baseWhere(user, { date, status, q })
  const take = Math.min(Math.max(Number(limit) || 20, 1), 50)
  const offset = Math.max(0, Number.parseInt(cursor, 10) || 0)

  // 1) 候选条目(符合 status + q) → 去重出「人 + 日」
  const candidates = await prisma.timesheet.findMany({
    where: { AND: [...AND, { status: { in: QUEUE_STATUSES[st] } }] },
    select: { engineerId: true, workDate: true, submittedAt: true, createdAt: true },
    orderBy: [{ workDate: 'desc' }, { id: 'asc' }],
    take: MAX_CANDIDATES
  })
  const groups = new Map()
  for (const c of candidates) {
    const k = `${c.engineerId}:${ymd(c.workDate)}`
    const at = c.submittedAt || c.createdAt
    const g = groups.get(k)
    if (!g) groups.set(k, { engineerId: c.engineerId, workDate: c.workDate, first: at })
    else if (at < g.first) g.first = at
  }
  // 日期新的在前; 同一天先提交的在前(先来先审)
  const ordered = [...groups.values()].sort((a, b) => (b.workDate - a.workDate) || (a.first - b.first) || (String(a.engineerId) < String(b.engineerId) ? -1 : 1))
  const page = ordered.slice(offset, offset + take)
  const nextCursor = offset + take < ordered.length ? String(offset + take) : null
  if (!page.length) return { date: d, latestPendingDate: latest, status: st, list: [], total: ordered.length, nextCursor: null }

  // 2) 这些「人 + 日」的全部非草稿条目(同一审批范围, 不受 status / q 限制)
  const rows = await prisma.timesheet.findMany({
    where: {
      AND: [...scope, { status: { in: VISIBLE_STATUSES } }, { OR: page.map(g => ({ engineerId: g.engineerId, workDate: g.workDate })) }]
    },
    include: ENTRY_INCLUDE,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
  })
  const [names, docOf, commentsBy] = await Promise.all([
    userNames(rows.flatMap(r => [r.approvedBy, r.lastRejectedBy])),
    docRefs(rows.map(r => r.task)),
    commentsFor(rows.map(r => r.id))
  ])
  // 非 ADMIN 自己的工时已被 scopeWhere 排除; ADMIN 可审自己的(审批接口留审计), 所以这里只看状态
  const canDecide = t => t.status === 'SUBMITTED'
  const byKey = new Map()
  for (const r of rows) {
    const k = `${r.engineerId}:${ymd(r.workDate)}`
    ;(byKey.get(k) || byKey.set(k, []).get(k)).push(r)
  }

  const list = page.map(g => {
    const k = `${g.engineerId}:${ymd(g.workDate)}`
    const raw = byKey.get(k) || []
    const entries = raw.map(t => shapeEntry(t, { names, docOf, commentsBy, canDecide }))
    const sum = arr => Number(arr.reduce((s, e) => s + e.hours, 0).toFixed(2))
    const counts = { pending: 0, approved: 0, rejected: 0 }
    for (const e of entries) counts[{ SUBMITTED: 'pending', APPROVED: 'approved', REJECTED: 'rejected' }[e.status]]++
    const submitted = entries.map(e => new Date(e.submittedAt)).sort((a, b) => b - a)[0] || null
    const eng = raw[0]?.engineer
    return {
      key: k,
      engineerId: String(g.engineerId),
      userId: eng?.user?.id != null ? String(eng.user.id) : null,
      name: eng?.user?.name || null,
      date: ymd(g.workDate),
      totalHours: sum(entries.filter(e => e.status !== 'REJECTED')),
      pendingHours: sum(entries.filter(e => e.status === 'SUBMITTED')),
      status: cardStatus(entries),
      counts,
      submittedAt: submitted,
      entries
    }
  })
  return { date: d, latestPendingDate: latest, status: st, list, total: ordered.length, nextCursor }
}

/**
 * 能不能看 / 回复这条工时的回复: 本人, 或有审批权且项目在范围内
 * hasApprove 由路由按 hasPermission(user, 'timesheet.approve') 传进来
 */
export async function canTalkOnTimesheet(user, ts, hasApprove) {
  const mine = await myEngineerId(user)
  if (mine != null && String(mine) === String(ts.engineerId)) return 'OWNER'
  if (hasApprove && await isProjectInScope(user, ts.projectId)) return 'APPROVER'
  return null
}

/** 回复的通知对象: 审批人回 → 报工人; 报工人回 → 之前参与过的审批人(回复过 / 审过 / 驳回过), 去掉自己 */
export async function commentRecipients(ts, authorUserId, role) {
  if (role === 'APPROVER') {
    const eng = await prisma.engineer.findUnique({ where: { id: ts.engineerId }, select: { userId: true } })
    return eng?.userId != null ? [String(eng.userId)] : []
  }
  const prev = await prisma.timesheetComment.findMany({ where: { timesheetId: ts.id, deletedAt: null }, select: { authorId: true } })
  const ids = [...prev.map(p => p.authorId), ts.approvedBy, ts.lastRejectedBy].filter(x => x != null).map(String)
  return [...new Set(ids)].filter(id => id !== String(authorUserId))
}
