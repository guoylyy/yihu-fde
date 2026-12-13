// 0.7.0 P2-b 项目总结  /api/fde/projects/:id/summary
//   GET  ?period=YYYY-MM(缺省本月, 东八区)  自动汇总(交付了什么 / 没交付什么 / 卡在哪 + 四个数) + 人写的一句话结论
//   PUT  {period, headline, note}            存 project_summary, 同一项目同一期间一条, 覆盖保存, 每次改动写 audit(带改前值)
// 口径见 services/projectSummary.js(与交付视图「本月」同口径)。
// 权限: 看 = project.view + 项目数据范围(范围外 404); 写 = project.edit(项目经理 / 老板), 其他人只读
import express from 'express'
import prisma from '../../lib/prisma.js'
import { internalAuth, requirePermission, hasPermission } from '../../lib/auth.js'
import { logInternalAction } from '../../lib/audit.js'
import { PeriodError, parseMonth, dueDateEnd, COMPLETE_STATUSES } from '../../services/deliveryLog.js'
import { planText } from '../../services/requirementDocs.js'
import { SummaryError, parseSummaryBody, groupDelivered, buildSummaryMarkdown } from '../../services/projectSummary.js'
import {
  projectFilter, completedIn, plannedIn, latestEvent, decorate, itemOut, unfinishedReason, TASK_SELECT
} from './delivery.js'

// 与项目路由共用 /api/fde/projects 前缀: 鉴权挂在每条路由上, 不用 router.use, 其余 /projects 请求原样落到项目路由
const router = express.Router()

const sid = v => (v == null ? null : String(v))
const DAY = 86400e3
const CLOSED = ['CLOSED', 'CANCELLED']

function wrap(name, fn) {
  return async (req, res) => {
    try {
      await fn(req, res)
    } catch (e) {
      if (e instanceof PeriodError) return res.status(400).json({ code: 8330, error: 'VALIDATION', message: e.message })
      if (e instanceof SummaryError || e.status) return res.status(e.status).json({ code: e.code, error: e.error, message: e.message })
      console.error(`[fde/project-summary ${name}]`, e)
      res.status(500).json({ code: 9001, message: e.message })
    }
  }
}

const cstMmdd = t => new Date(new Date(t).getTime() + 8 * 3600e3).toISOString().slice(5, 10)

/** 一个项目一个月的自动汇总 */
export async function computeSummary(project, period, now = new Date()) {
  const taskWhere = { projectId: project.id, project: { deletedAt: null } }
  const [done, planned] = await Promise.all([completedIn(period, taskWhere), plannedIn('month', period, taskWhere)])
  const doneIds = new Set(done.map(x => String(x.t.id)))

  // 交付了什么: 按需求文档分组
  const delivered = groupDelivered(done.map(x => itemOut(x.t, { completedAt: x.at })))

  // 没交付什么: 计划里、本期没完成的
  const candidates = planned.filter(t => !doneIds.has(String(t.id)) && !CLOSED.includes(t.status))
  const finishedLater = candidates.filter(t => [...COMPLETE_STATUSES, 'ARCHIVED'].includes(t.status))
  const [lastDone, blockNotes] = await Promise.all([
    latestEvent(finishedLater.map(t => t.id), 'COMPLETED'),
    latestEvent(candidates.filter(t => t.status === 'BLOCKED').map(t => t.id), 'BLOCKED')
  ])
  const notDelivered = []
  for (const t of candidates) {
    const due = t.dueDate ? dueDateEnd(t.dueDate) : null
    if ([...COMPLETE_STATUSES, 'ARCHIVED'].includes(t.status)) {
      // 已完成: 只有「本期之后才完成」的算本期没交付; 本期之前就完成的(提前做完) / 没有完成流水的存量不算
      const at = lastDone.get(String(t.id))?.occurredAt
      if (!at || at < period.end) continue
      notDelivered.push(itemOut(t, {
        plan: planText(t), planBucket: t.planBucket || null, reasonCode: 'LATE', reason: `${cstMmdd(at)} 才完成，晚于本期`, note: null, overdue: !!due, completedAt: at,
        delayDays: due && at > due ? Math.ceil((at - due) / DAY) : 0
      }))
      continue
    }
    const r = unfinishedReason(t, blockNotes.get(String(t.id))?.note, now)
    notDelivered.push(itemOut(t, { plan: planText(t), planBucket: t.planBucket || null, ...r, delayDays: due && due <= now ? Math.ceil((now - due) / DAY) : 0 }))
  }
  notDelivered.sort((a, b) => (b.delayDays - a.delayDays) || (a.dueDate || '9999').localeCompare(b.dueDate || '9999'))

  // 卡在哪: 现在阻塞的(不限期间)
  const blockedTasks = await decorate(await prisma.task.findMany({
    where: { ...taskWhere, deletedAt: null, archivedAt: null, status: 'BLOCKED' },
    select: { ...TASK_SELECT, updatedAt: true }
  }))
  const blockEv = await latestEvent(blockedTasks.map(t => t.id), 'BLOCKED')
  const blocked = blockedTasks.map(t => {
    const ev = blockEv.get(String(t.id))
    return itemOut(t, { note: ev?.note || null, since: ev?.occurredAt || t.updatedAt })
  }).sort((a, b) => new Date(a.since) - new Date(b.since))

  const plannedDone = planned.filter(t => doneIds.has(String(t.id))).length
  const stats = {
    completed: done.length,
    planned: planned.length,
    plannedDone,
    notDelivered: notDelivered.length,
    rate: planned.length ? Math.round(plannedDone / planned.length * 100) : null,
    blockedCount: blocked.length
  }
  return { delivered, notDelivered, blocked, stats }
}

async function loadProject(req) {
  const { project } = await projectFilter(req.user, req.params.id)
  return project
}

async function summaryRow(projectId, period) {
  const row = await prisma.projectSummary.findUnique({ where: { projectId_period: { projectId, period } } })
  if (!row) return null
  const ids = [...new Set([row.createdBy, row.updatedBy].filter(v => v != null).map(String))]
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids.map(BigInt) } }, select: { id: true, name: true } }) : []
  const names = new Map(users.map(u => [String(u.id), u.name]))
  const by = row.updatedBy ?? row.createdBy
  return {
    id: sid(row.id), headline: row.headline, note: row.note,
    createdBy: sid(row.createdBy), createdByName: names.get(String(row.createdBy)) || null, createdAt: row.createdAt,
    updatedBy: sid(by), updatedByName: names.get(String(by)) || null, updatedAt: row.updatedAt
  }
}

async function payload(req, project, period) {
  const [auto, summary] = await Promise.all([computeSummary(project, period), summaryRow(project.id, period.key)])
  const proj = { id: sid(project.id), code: project.code, name: project.name }
  return {
    period: period.key, project: proj,
    ...auto,
    summary,
    canEdit: hasPermission(req.user, 'project.edit'),
    markdown: buildSummaryMarkdown({ project: proj, period: period.key, ...auto, summary })
  }
}

router.get('/:id/summary', internalAuth, requirePermission('project.view'), wrap('get', async (req, res) => {
  const project = await loadProject(req)
  const period = parseMonth(req.query.period)
  res.json({ code: 0, data: await payload(req, project, period) })
}))

router.put('/:id/summary', internalAuth, requirePermission('project.edit'), wrap('put', async (req, res) => {
  const project = await loadProject(req)
  const body = parseSummaryBody(req.body)
  const period = parseMonth(body.period)
  const me = BigInt(req.user.userId ?? req.user.id)
  const before = await prisma.projectSummary.findUnique({ where: { projectId_period: { projectId: project.id, period: period.key } } })
  const row = await prisma.projectSummary.upsert({
    where: { projectId_period: { projectId: project.id, period: period.key } },
    create: { projectId: project.id, period: period.key, headline: body.headline, note: body.note, createdBy: me, updatedBy: me },
    update: { headline: body.headline, note: body.note, updatedBy: me }
  })
  await logInternalAction(req, before ? 'PROJECT_SUMMARY_UPDATE' : 'PROJECT_SUMMARY_CREATE', {
    resourceType: 'project_summary', resourceId: row.id,
    details: {
      projectId: String(project.id), period: period.key,
      before: before ? { headline: before.headline, note: before.note, updatedBy: sid(before.updatedBy ?? before.createdBy), updatedAt: before.updatedAt } : null,
      after: { headline: row.headline, note: row.note }
    }
  })
  res.json({ code: 0, data: await payload(req, project, period) })
}))

export default router
