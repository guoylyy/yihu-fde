// OKR 2.0(okr27)0.8.15 OKR-22 导出。路由 GET /api/okr/v27/export?scope=personal-year|team-month|week-plan&format=xlsx|docx&...
// 沿用 OKR 8.0 /export 的形式(exceljs 写 Excel, 手写最小 docx, 文件名 filename*=UTF-8''), 三种范围:
//   personal-year ?year=&userId=   年 → 季 → 月达成(与「我的 OKR 树」同源 ownerTree)+ 目标与 KR + 每周计划 vs 实际(树的周节点)
//                                   + 每周条目明细(条目、计划、实际、偏差: 已结算的周取结算快照, 否则按 OKR-11 实时匹配, 和「我的本周」一致)
//   team-month    ?month=YYYY-MM&team=   人 × 月度 KR 达成 + 工时(人员汇总 + 人×KR; 进度与各人树同源, KR 投入 h = hoursAttribution)
//   week-plan     ?week=&userId=   周规划明细: 条目、计划、实际、偏差、计划外(与 GET /time-plan + /time-plan/actuals 同源)
// 权限(与团队页 / 个人页一致):
//   personal-year / week-plan: 本人; 看别人 = ADMIN / 主管评分范围 / 代管(同年度目标 assertCanView), 否则 403 EXPORT_FORBIDDEN「无权导出该成员」
//   team-month: ADMIN 全部 / 主管本团队(名单同 GET /team/week 的 TEAM 模式; ?team= 只能选自己的团队), 否则 403「无权导出该团队」
// 一张表超过 5000 行(SPLIT_ROWS): 按月拆成多个工作表(team-month 只有一个月, 按人分片), 响应头 X-Okr-Export-Split: month|chunk,
// 页面提示「数据较多，已按月拆成多个工作表」。文件名: OKR2027-张三-年度-20270131.xlsx / OKR2027-团队-01月-20270131.xlsx / OKR2027-张三-W05周规划-20270131.xlsx
import ExcelJS from 'exceljs'
import prisma from '../lib/prisma.js'
import { getDataScope } from '../lib/auth.js'
import { shanghaiDateKey, weekKey } from './okrRules.js'
import { Okr27Error, periodKey, dbDateKey, parsePeriodKey } from './okr27Rules.js'
import { okr27StartDate } from './okr27Periods.js'
import { assertCanView } from './okr27Goals.js'
import { ownerTree, computeOwnerYear, hoursAttribution, workdayConfigOf } from './okr27Calc.js'
import { planView, actuals, resolveWeekPeriod } from './okr27Plan.js'
import { matchTimesheets, cents, hoursOf } from './okr27CalcRules.js'
import { CATEGORY_LABEL } from './okr27PlanRules.js'
import { exemptIds } from './okrExempt.js'
import { teamAccess, teamMemberIds } from './okr27Team.js'
import { renderDocxOutline, CONTENT_TYPES } from './okrExportFormat.js'
import { safeName, contentDisposition } from './okrExport.js'

export const EXPORT27_SCOPES = ['personal-year', 'team-month', 'week-plan']
export const EXPORT27_FORMATS = ['xlsx', 'docx']
export const SPLIT_ROWS = 5000
export const SPLIT_NOTICE = '数据较多，已按月拆成多个工作表'
export const FORBIDDEN_MEMBER = '无权导出该成员'
export const FORBIDDEN_TEAM = '无权导出该团队'
const SCAN_ROLES = ['FDE_ENGINEER', 'TEAM_LEAD', 'MANAGER']
const USER_SELECT = { id: true, name: true, username: true, avatarUrl: true, role: true }
const LEVEL_LABEL = { YEAR: '年度', QUARTER: '季度', MONTH: '月度' }
const METRIC_LABEL = { BINARY: '二元', PERCENT: '百分比', NUMBER: '数值', MILESTONE: '阶段', AUTO_HOURS: '自动·工时', AUTO_FEATURES: '自动·功能数' }
const TONE_LABEL = { green: '正常', yellow: '落后', red: '严重落后' }
const STATUS_LABEL = { NONE: '未建', DRAFT: '草稿', SUBMITTED: '已提交', IN_PROGRESS: '进行中', SETTLED: '已结算' }
const ITEM_STATUS = { TODO: '待开始', DOING: '进行中', DONE: '已完成' }
const KIND_LABEL = { TASK: '功能', REQ_DOC: '需求文档', CHORE: '事务' }
const PERCENT_FMT = '0%'
const HOURS_FMT = '0.##'
const isAdmin = u => getDataScope(u?.role) === 'ALL'
const pad2 = n => String(n).padStart(2, '0')
const sid = v => (v == null ? null : String(v))
const nameOf = u => u?.name || u?.username || (u ? `#${u.id}` : '')
const dash = v => (v === null || v === undefined || v === '' ? '-' : v)
const pctText = v => (v == null ? '-' : `${Math.round(Number(v) * 100)}%`)
const hText = v => (v == null ? '-' : `${Math.round(Number(v) * 100) / 100}h`)

/** 并发跑, 每批 n 个 */
async function mapLimit(list, n, fn) {
  const out = new Array(list.length)
  let i = 0
  const worker = async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k], k) } }
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, worker))
  return out
}

// ---------------------------------------------------------------- 权限

/** 导出某个人: 本人, 或同年度目标的「看别人」范围; 否则 403「无权导出该成员」 */
async function assertMember(viewer, ownerId, { viaAssistant = false } = {}) {
  if (!/^\d+$/.test(String(ownerId ?? ''))) throw new Okr27Error('EXPORT_INVALID', 'userId 不合法')
  const owner = await prisma.user.findFirst({ where: { id: BigInt(ownerId), deletedAt: null }, select: USER_SELECT })
  if (!owner) throw new Okr27Error('EXPORT_INVALID', '用户不存在')
  if (String(owner.id) === String(viewer.id)) return owner
  try {
    await assertCanView(viewer, owner, { viaAssistant })
  } catch (e) {
    if (e instanceof Okr27Error && e.errName === 'GOAL_FORBIDDEN') throw new Okr27Error('EXPORT_FORBIDDEN', FORBIDDEN_MEMBER)
    throw e
  }
  return owner
}

// ---------------------------------------------------------------- 拆表

/**
 * 一张表的行太多时拆开: rows ≤ limit → 原样一张; 否则按 keyOf(行)分组(按月), 组内仍超过 limit 再按 limit 切块。
 * 返回 [{ name, rows }], split: null | 'month' | 'chunk'
 */
export function splitSheet(name, rows, { limit = SPLIT_ROWS, keyOf = null, labelOf = k => k } = {}) {
  if (rows.length <= limit) return { sheets: [{ name, rows }], split: null }
  const chunk = (n, list) => {
    if (list.length <= limit) return [{ name: n, rows: list }]
    const out = []
    for (let i = 0; i < list.length; i += limit) out.push({ name: `${n} (${out.length + 1})`, rows: list.slice(i, i + limit) })
    return out
  }
  if (!keyOf) return { sheets: chunk(name, rows), split: 'chunk' }
  const groups = new Map()
  for (const r of rows) {
    const k = keyOf(r)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(r)
  }
  const keys = [...groups.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return { sheets: keys.flatMap(k => chunk(`${name}-${labelOf(k)}`, groups.get(k))), split: 'month' }
}

// ---------------------------------------------------------------- personal-year

/** 每周条目明细(条目、计划、实际、偏差): 已结算取快照, 否则用 computeOwnerYear 的工时按 OKR-11 匹配 */
async function weekItemRows(ownerId, year, c) {
  const weekPs = c.data.periods.filter(p => p.type === 'WEEK').sort((a, b) => a.seq - b.seq)
  if (!weekPs.length) return []
  const plans = await prisma.okr27TimePlan.findMany({
    where: { userId: BigInt(ownerId), periodId: { in: weekPs.map(p => p.id) } },
    include: { items: { where: { deletedAt: null }, orderBy: { seq: 'asc' } } }
  })
  const items = plans.flatMap(p => p.items)
  const taskIds = [...new Set(items.filter(i => i.taskId).map(i => i.taskId))]
  const docIds = [...new Set(items.filter(i => i.requirementDocId).map(i => i.requirementDocId))]
  const krIds = [...new Set(items.filter(i => i.krId).map(i => i.krId))]
  const [tasks, docs, krs] = await Promise.all([
    taskIds.length ? prisma.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, title: true } }) : [],
    docIds.length ? prisma.requirementDoc.findMany({ where: { id: { in: docIds } }, select: { id: true, docNo: true, title: true } }) : [],
    krIds.length ? prisma.okrKeyResult.findMany({ where: { id: { in: krIds } }, select: { id: true, title: true, objective: { select: { title: true } } } }) : []
  ])
  const tm = new Map(tasks.map(t => [String(t.id), t.title]))
  const dm = new Map(docs.map(d => [String(d.id), `${d.docNo ? d.docNo + ' ' : ''}${d.title}`]))
  const km = new Map(krs.map(k => [String(k.id), `${k.objective?.title ? k.objective.title + ' › ' : ''}${k.title}`]))
  const pById = new Map(weekPs.map(p => [String(p.id), p]))
  const out = []
  for (const plan of plans.sort((a, b) => pById.get(String(a.periodId)).seq - pById.get(String(b.periodId)).seq)) {
    const p = pById.get(String(plan.periodId))
    const S = dbDateKey(p.startDate)
    const E = dbDateKey(p.endDate)
    let actualOf
    if (plan.status === 'SETTLED' && plan.settleSnapshot?.items) {
      const snap = new Map(plan.settleSnapshot.items.map(x => [String(x.itemId), x]))
      actualOf = id => cents(snap.get(String(id))?.actualHours ?? 0)
    } else {
      const m = matchTimesheets(plan.items.map(i => ({ id: String(i.id), kind: i.kind, taskId: sid(i.taskId), requirementDocId: sid(i.requirementDocId), workCategory: i.workCategory })), c.data.timesheets.filter(t => t.workDate >= S && t.workDate <= E), { taskDoc: c.data.taskDoc })
      actualOf = id => m.items.get(String(id))?.cents ?? 0
    }
    for (const it of plan.items) {
      const planned = it.plannedHours == null ? null : Number(it.plannedHours)
      const ac = actualOf(it.id)
      out.push({
        week: periodKey(p), month: p.monthOfWeek, monthKey: `${year}-${pad2(p.monthOfWeek)}`,
        label: it.kind === 'TASK' ? (tm.get(String(it.taskId)) ?? `#${it.taskId}`) : it.kind === 'REQ_DOC' ? (dm.get(String(it.requirementDocId)) ?? `#${it.requirementDocId}`) : (CATEGORY_LABEL[it.workCategory] ?? it.workCategory),
        kind: KIND_LABEL[it.kind] ?? it.kind,
        kr: it.krId ? (km.get(String(it.krId)) ?? `#${it.krId}`) : (it.unassignedReason ? `未归属：${it.unassignedReason}` : '未归属'),
        planned, actual: hoursOf(ac), diff: planned == null ? null : hoursOf(ac - cents(planned)),
        planStatus: STATUS_LABEL[plan.status] ?? plan.status
      })
    }
  }
  return out
}

/** personal-year 的数据(xlsx / docx 共用) */
export async function personalYearData(viewer, { userId, year, now = new Date(), viaAssistant = false, splitLimit = SPLIT_ROWS }) {
  const owner = await assertMember(viewer, userId ?? viewer.id, { viaAssistant })
  const ownerId = String(owner.id)
  const tree = await ownerTree({ ownerId, year, now })
  const c = await computeOwnerYear(ownerId, year, { now })
  const periods = []
  const goals = []
  const weeks = []
  const add = (n) => {
    periods.push({ level: LEVEL_LABEL[n.type], key: n.key, start: n.start, end: n.end, progress: n.progress, timeProgress: n.timeProgress, tone: TONE_LABEL[n.tone] ?? '-' })
    for (const o of n.objectives) {
      const krs = o.keyResults.length ? o.keyResults : [null]
      for (const k of krs) {
        goals.push({
          level: LEVEL_LABEL[n.type], key: n.key, objective: o.title, oWeight: o.weight, oProgress: o.progress,
          kr: k ? k.title : '-', metric: k ? (METRIC_LABEL[k.metricType] ?? k.metricType) : '-', target: k?.targetValue ?? null,
          value: k?.calc?.value ?? null, progress: k?.calc?.progress ?? null, systemProgress: k?.calc?.review ? k.calc.systemProgress : null,
          weight: k?.weight ?? null
        })
      }
    }
  }
  add(tree.tree)
  for (const q of tree.tree.children) {
    add(q)
    for (const m of q.children) {
      add(m)
      for (const w of m.weeks) {
        weeks.push({ week: w.key, start: w.start, end: w.end, month: w.monthOfWeek, status: STATUS_LABEL[w.status] ?? w.status, late: w.lateSubmit ? '是' : '否', itemCount: w.itemCount, planned: w.plannedHours, actual: w.actualHours, diff: hoursOf(cents(w.actualHours) - cents(w.plannedHours)) })
      }
    }
  }
  const items = await weekItemRows(ownerId, year, c)
  const split = splitSheet('每周条目明细', items, { limit: splitLimit, keyOf: r => r.monthKey, labelOf: k => `${k.slice(5)}月` })
  return { scope: 'personal-year', year, owner: { id: ownerId, name: nameOf(owner) }, exportedAt: now, periods, goals, weeks, itemSheets: split.sheets, split: split.split, itemCount: items.length }
}

// ---------------------------------------------------------------- team-month

/** team-month 的人: ADMIN = 在职工程师 / 组长 / 经理(免提交除外); 主管 = 评分范围; ?team= 再按团队筛 */
async function teamMonthPeople(viewer, teamId) {
  const acc = await teamAccess(viewer)
  if (!acc.team) throw new Okr27Error('EXPORT_FORBIDDEN', FORBIDDEN_TEAM)
  let ids
  if (acc.isAdmin) {
    const exempt = await exemptIds()
    const us = await prisma.user.findMany({ where: { role: { in: SCAN_ROLES }, status: 1, deletedAt: null }, select: { id: true } })
    ids = new Set(us.map(u => String(u.id)).filter(id => !exempt.has(id)))
  } else ids = new Set(acc.scope)
  let teamName = null
  if (teamId != null && teamId !== '') {
    if (!/^\d+$/.test(String(teamId))) throw new Okr27Error('EXPORT_INVALID', 'team 不合法')
    const members = await teamMemberIds(teamId)
    if (!members) throw new Okr27Error('EXPORT_INVALID', '团队不存在')
    if (!acc.isAdmin) {
      const mine = await prisma.team.count({ where: { id: BigInt(teamId), deletedAt: null, OR: [{ members: { some: { userId: BigInt(viewer.id) } } }, { leaderId: BigInt(viewer.id) }] } })
      if (!mine) throw new Okr27Error('EXPORT_FORBIDDEN', FORBIDDEN_TEAM)
    }
    ids = new Set([...ids].filter(id => members.has(id)))
    teamName = (await prisma.team.findUnique({ where: { id: BigInt(teamId) }, select: { name: true } }))?.name ?? null
  }
  const users = ids.size ? await prisma.user.findMany({ where: { id: { in: [...ids].map(BigInt) }, deletedAt: null }, select: USER_SELECT }) : []
  users.sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'zh'))
  return { users, teamName }
}

/** team-month 的数据: 人员汇总 + 人 × 月度 KR */
export async function teamMonthData(viewer, { month, teamId = null, now = new Date(), splitLimit = SPLIT_ROWS }) {
  const mk = parsePeriodKey(month, 'MONTH')
  if (!mk) throw new Okr27Error('EXPORT_INVALID', 'month 格式: YYYY-MM(如 2027-01)')
  const mp = await prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'MONTH', year: mk.year, seq: mk.seq } } })
  if (!mp) throw new Okr27Error('PERIOD_NOT_FOUND', `${mk.year} 年的 OKR 周期还没生成，请管理员在「OKR 设置 → 周期」里生成`)
  const { users, teamName } = await teamMonthPeople(viewer, teamId)
  const S = dbDateKey(mp.startDate)
  const E = dbDateKey(mp.endDate)
  const weekPs = await prisma.okr27Period.findMany({ where: { type: 'WEEK', year: mp.year, monthOfWeek: mp.seq }, select: { id: true } })
  const plans = users.length && weekPs.length
    ? await prisma.okr27TimePlan.findMany({ where: { periodId: { in: weekPs.map(w => w.id) }, userId: { in: users.map(u => u.id) } }, include: { items: { where: { deletedAt: null }, select: { plannedHours: true } } } })
    : []
  const plannedBy = new Map()
  for (const p of plans) plannedBy.set(String(p.userId), (plannedBy.get(String(p.userId)) || 0) + p.items.reduce((s, i) => s + cents(i.plannedHours), 0))
  const config = await workdayConfigOf()
  const people = []
  const krRows = []
  const per = await mapLimit(users, 6, async (u) => {
    const uid = String(u.id)
    const c = await computeOwnerYear(uid, mp.year, { now, config })
    const att = hoursAttribution(c, { from: S, to: E })
    const pr = c.periods.get(String(mp.id))
    const objs = c.data.objs.filter(o => String(o.periodId) === String(mp.id))
    const rows = []
    for (const o of objs) {
      for (const k of o.keyResults) {
        const r = c.krs.get(String(k.id))
        rows.push({
          name: nameOf(u), userId: uid, objective: o.title, kr: k.title, metric: METRIC_LABEL[k.metricType] ?? k.metricType,
          target: k.targetValue, value: r?.error ? null : (r?.value ?? null), progress: r?.error ? null : (r?.progress ?? null),
          hours: hoursOf(att.byKr.get(String(k.id)) || 0)
        })
      }
    }
    return {
      person: {
        name: nameOf(u), userId: uid, progress: pr?.progress ?? null, timeProgress: pr?.timeProgress ?? null, tone: TONE_LABEL[pr?.tone] ?? '-',
        krCount: rows.length, planned: hoursOf(plannedBy.get(uid) || 0), actual: hoursOf(att.totalCents),
        krHours: hoursOf(att.attributedCents), otherHours: hoursOf(att.totalCents - att.attributedCents)
      },
      rows
    }
  })
  for (const x of per) { people.push(x.person); krRows.push(...x.rows) }
  const split = splitSheet('人×KR', krRows, { limit: splitLimit })
  return { scope: 'team-month', year: mp.year, month: periodKey(mp), monthSeq: mp.seq, start: S, end: E, teamName, exportedAt: now, people, krSheets: split.sheets, split: split.split, krCount: krRows.length }
}

// ---------------------------------------------------------------- week-plan

/** week-plan 的数据: 条目(计划 / 实际 / 偏差)+ 计划外 + 汇总, 与「我的本周」同源 */
export async function weekPlanData(viewer, { week, userId, now = new Date(), viaAssistant = false }) {
  const owner = await assertMember(viewer, userId ?? viewer.id, { viaAssistant })
  const ownerId = String(owner.id)
  const wk = await resolveWeekPeriod(week, now)
  const view = await planView({ viewer, viaAssistant, ownerId, wk, now })
  const act = await actuals({ ownerId, wk, now })
  const byItem = new Map((act.items || []).map(x => [String(x.itemId), x]))
  const items = view.items.map((it, i) => {
    const a = byItem.get(it.id)
    return {
      seq: i + 1, label: it.label, kind: KIND_LABEL[it.kind] ?? it.kind, project: it.project?.name ?? null,
      kr: it.kr ? `${it.kr.objectiveTitle ? it.kr.objectiveTitle + ' › ' : ''}${it.kr.title}` : (it.unassignedReason ? `未归属：${it.unassignedReason}` : '未归属'),
      planned: it.plannedHours, actual: a ? a.actualHours : 0, diff: a ? a.diff : null, rate: a ? a.rate : null,
      status: ITEM_STATUS[a?.status ?? it.status] ?? (a?.status ?? it.status), output: it.expectedOutput ?? null
    }
  })
  const unplanned = (act.unplanned?.rows || []).map(r => ({
    date: r.workDate, project: r.project?.name ?? null, what: r.task?.title ?? r.categoryLabel ?? '-', hours: r.hours, status: r.status === 'APPROVED' ? '已审批' : '待审批', content: r.content || ''
  }))
  return {
    scope: 'week-plan', year: wk.week.year, week: weekKey(wk.week), weekNo: wk.week.weekNo, start: wk.start, end: wk.end,
    owner: { id: ownerId, name: nameOf(owner) }, exportedAt: now,
    summary: {
      status: STATUS_LABEL[view.status] ?? view.status, available: view.summary.availableHours, planned: view.summary.plannedHours,
      actual: act.total ?? act.totalHours ?? 0, plannedActual: act.plannedActualHours ?? 0, unplanned: act.unplanned?.hours ?? 0, unplannedRatio: act.unplanned?.ratio ?? 0,
      source: act.source === 'SNAPSHOT' ? '结算快照' : '实时'
    },
    items, unplanned
  }
}

// ---------------------------------------------------------------- Excel

function addSheet(wb, name, cols) {
  const ws = wb.addWorksheet(name.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] })
  ws.columns = cols.map(c => ({ header: c.h, key: c.k, width: c.w || 12 }))
  ws.getRow(1).font = { bold: true }
  cols.forEach((c, i) => { if (c.fmt) ws.getColumn(i + 1).numFmt = c.fmt })
  return ws
}

const putRows = (ws, cols, rows) => { for (const r of rows) ws.addRow(cols.map(c => (r[c.k] === null || r[c.k] === undefined || r[c.k] === '' ? '-' : r[c.k]))) }

const COLS = {
  periods: [{ h: '层级', k: 'level', w: 8 }, { h: '期', k: 'key', w: 10 }, { h: '开始', k: 'start' }, { h: '结束', k: 'end' }, { h: '达成率', k: 'progress', w: 9, fmt: PERCENT_FMT }, { h: '时间进度', k: 'timeProgress', w: 9, fmt: PERCENT_FMT }, { h: '状态', k: 'tone', w: 10 }],
  goals: [{ h: '层级', k: 'level', w: 8 }, { h: '期', k: 'key', w: 10 }, { h: 'O', k: 'objective', w: 28 }, { h: 'O权重', k: 'oWeight', w: 7 }, { h: 'O达成', k: 'oProgress', w: 8, fmt: PERCENT_FMT }, { h: 'KR', k: 'kr', w: 30 }, { h: '类型', k: 'metric', w: 10 }, { h: '目标值', k: 'target', w: 8 }, { h: '当前值', k: 'value', w: 8 }, { h: 'KR达成', k: 'progress', w: 8, fmt: PERCENT_FMT }, { h: '系统值(复核前)', k: 'systemProgress', w: 12, fmt: PERCENT_FMT }, { h: 'KR权重', k: 'weight', w: 7 }],
  weeks: [{ h: '周', k: 'week', w: 10 }, { h: '开始', k: 'start' }, { h: '结束', k: 'end' }, { h: '归属月', k: 'month', w: 7 }, { h: '规划状态', k: 'status', w: 9 }, { h: '迟交', k: 'late', w: 6 }, { h: '条目数', k: 'itemCount', w: 7 }, { h: '计划h', k: 'planned', w: 8, fmt: HOURS_FMT }, { h: '实际h', k: 'actual', w: 8, fmt: HOURS_FMT }, { h: '偏差h', k: 'diff', w: 8, fmt: HOURS_FMT }],
  weekItems: [{ h: '周', k: 'week', w: 10 }, { h: '归属月', k: 'month', w: 7 }, { h: '条目', k: 'label', w: 30 }, { h: '类型', k: 'kind', w: 8 }, { h: 'KR', k: 'kr', w: 30 }, { h: '计划h', k: 'planned', w: 8, fmt: HOURS_FMT }, { h: '实际h', k: 'actual', w: 8, fmt: HOURS_FMT }, { h: '偏差h', k: 'diff', w: 8, fmt: HOURS_FMT }, { h: '规划状态', k: 'planStatus', w: 9 }],
  people: [{ h: '成员', k: 'name', w: 12 }, { h: '月度达成', k: 'progress', w: 9, fmt: PERCENT_FMT }, { h: '时间进度', k: 'timeProgress', w: 9, fmt: PERCENT_FMT }, { h: '状态', k: 'tone', w: 10 }, { h: '月度KR数', k: 'krCount', w: 9 }, { h: '计划h', k: 'planned', w: 8, fmt: HOURS_FMT }, { h: '实际h', k: 'actual', w: 8, fmt: HOURS_FMT }, { h: '挂KR工时h', k: 'krHours', w: 10, fmt: HOURS_FMT }, { h: '未挂KR工时h', k: 'otherHours', w: 11, fmt: HOURS_FMT }],
  krs: [{ h: '成员', k: 'name', w: 12 }, { h: 'O', k: 'objective', w: 26 }, { h: 'KR', k: 'kr', w: 30 }, { h: '类型', k: 'metric', w: 10 }, { h: '目标值', k: 'target', w: 8 }, { h: '当前值', k: 'value', w: 8 }, { h: '达成率', k: 'progress', w: 8, fmt: PERCENT_FMT }, { h: 'KR投入h', k: 'hours', w: 9, fmt: HOURS_FMT }],
  items: [{ h: '序号', k: 'seq', w: 5 }, { h: '条目', k: 'label', w: 30 }, { h: '类型', k: 'kind', w: 8 }, { h: '项目', k: 'project', w: 16 }, { h: 'KR', k: 'kr', w: 30 }, { h: '计划h', k: 'planned', w: 8, fmt: HOURS_FMT }, { h: '实际h', k: 'actual', w: 8, fmt: HOURS_FMT }, { h: '偏差h', k: 'diff', w: 8, fmt: HOURS_FMT }, { h: '执行率', k: 'rate', w: 8, fmt: PERCENT_FMT }, { h: '状态', k: 'status', w: 8 }, { h: '预期产出', k: 'output', w: 24 }],
  unplanned: [{ h: '日期', k: 'date' }, { h: '项目', k: 'project', w: 16 }, { h: '功能 / 分类', k: 'what', w: 26 }, { h: '工时h', k: 'hours', w: 8, fmt: HOURS_FMT }, { h: '审批', k: 'status', w: 8 }, { h: '内容', k: 'content', w: 40 }]
}

export async function renderExport27Xlsx(data) {
  const wb = new ExcelJS.Workbook()
  wb.created = data.exportedAt
  const sheet = (name, cols, rows) => putRows(addSheet(wb, name, cols), cols, rows)
  if (data.scope === 'personal-year') {
    sheet('年度达成', COLS.periods, data.periods)
    sheet('目标与KR', COLS.goals, data.goals)
    sheet('每周计划vs实际', COLS.weeks, data.weeks)
    for (const s of data.itemSheets) sheet(s.name, COLS.weekItems, s.rows)
  } else if (data.scope === 'team-month') {
    sheet('人员汇总', COLS.people, data.people)
    for (const s of data.krSheets) sheet(s.name, COLS.krs, s.rows)
  } else {
    const s = data.summary
    sheet('汇总', [{ h: '项', k: 'k', w: 14 }, { h: '值', k: 'v', w: 16 }], [
      { k: '周', v: data.week }, { k: '成员', v: data.owner.name }, { k: '规划状态', v: s.status }, { k: '可用h', v: s.available }, { k: '计划h', v: s.planned },
      { k: '实际合计h', v: s.actual }, { k: '计划内实际h', v: s.plannedActual }, { k: '计划外h', v: s.unplanned }, { k: '计划外占比', v: pctText(s.unplannedRatio) }, { k: '数据来源', v: s.source }
    ])
    sheet('条目', COLS.items, data.items)
    sheet('计划外', COLS.unplanned, data.unplanned)
  }
  return Buffer.from(await wb.xlsx.writeBuffer())
}

// ---------------------------------------------------------------- Word

const stamp = d => new Date(new Date(d).getTime() + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ')

export function export27Outline(data) {
  const out = []
  const H = (lv, text) => out.push({ style: `Heading${lv}`, text })
  const B = text => out.push({ style: 'Normal', bullet: true, text })
  if (data.scope === 'personal-year') {
    H(1, `${data.owner.name} ${data.year} 年 OKR（导出时间 ${stamp(data.exportedAt)}）`)
    H(2, '年 → 季 → 月达成')
    for (const p of data.periods) B(`${p.key}（${p.level}）达成 ${pctText(p.progress)} / 时间 ${pctText(p.timeProgress)} · ${p.tone}`)
    H(2, '目标与 KR')
    let lastO = null
    for (const g of data.goals) {
      const oKey = `${g.key}|${g.objective}`
      if (oKey !== lastO) { H(3, `${g.key} ${g.objective}（达成 ${pctText(g.oProgress)}）`); lastO = oKey }
      if (g.kr !== '-') B(`${g.kr}〔${g.metric}〕${dash(g.value)}/${dash(g.target)} 达成 ${pctText(g.progress)}`)
    }
    H(2, '每周计划 vs 实际')
    for (const w of data.weeks) if (w.status !== '未建' || w.actual) B(`${w.week}（${w.start}~${w.end}）${w.status} · 计划 ${hText(w.planned)} / 实际 ${hText(w.actual)} / 偏差 ${hText(w.diff)}`)
  } else if (data.scope === 'team-month') {
    H(1, `${data.teamName || '团队'} ${data.month} 月度 OKR（导出时间 ${stamp(data.exportedAt)}）`)
    for (const p of data.people) {
      H(2, `${p.name}：月度达成 ${pctText(p.progress)} / 时间 ${pctText(p.timeProgress)} · 计划 ${hText(p.planned)} / 实际 ${hText(p.actual)}（挂 KR ${hText(p.krHours)}）`)
      for (const s of data.krSheets) for (const r of s.rows) if (r.userId === p.userId) B(`${r.objective} › ${r.kr}〔${r.metric}〕${dash(r.value)}/${dash(r.target)} 达成 ${pctText(r.progress)} · 投入 ${hText(r.hours)}`)
    }
  } else {
    const s = data.summary
    H(1, `${data.owner.name} ${data.week} 周规划（导出时间 ${stamp(data.exportedAt)}）`)
    B(`${data.start} ~ ${data.end} · ${s.status} · 可用 ${hText(s.available)} · 计划 ${hText(s.planned)} · 实际 ${hText(s.actual)}（计划内 ${hText(s.plannedActual)} / 计划外 ${hText(s.unplanned)}，${pctText(s.unplannedRatio)}）· ${s.source}`)
    H(2, '条目')
    for (const it of data.items) B(`${it.seq}. ${it.label}〔${it.kind}${it.project ? ' · ' + it.project : ''}〕KR：${it.kr} · 计划 ${hText(it.planned)} / 实际 ${hText(it.actual)} / 偏差 ${hText(it.diff)} · ${it.status}`)
    H(2, `计划外（${hText(s.unplanned)}）`)
    if (!data.unplanned.length) B('无')
    for (const u of data.unplanned) B(`${u.date} ${u.project || ''} ${u.what} ${hText(u.hours)}${u.content ? '：' + u.content : ''}`)
  }
  return out
}

export const renderExport27Docx = data => renderDocxOutline(export27Outline(data))

// ---------------------------------------------------------------- 文件名 / 入口

/** { ascii, utf8 }: OKR2027-张三-年度-20270131.xlsx */
export function export27FileNames(data, format, today) {
  const ymd = today.replace(/-/g, '')
  const head = `OKR${data.year}`
  if (data.scope === 'personal-year') return { ascii: `${head}-u${data.owner.id}-year-${ymd}.${format}`, utf8: `${head}-${safeName(data.owner.name) || data.owner.id}-年度-${ymd}.${format}` }
  if (data.scope === 'team-month') return { ascii: `${head}-team-${pad2(data.monthSeq)}-${ymd}.${format}`, utf8: `${head}-${safeName(data.teamName) || '团队'}-${pad2(data.monthSeq)}月-${ymd}.${format}` }
  return { ascii: `${head}-u${data.owner.id}-W${pad2(data.weekNo)}-${ymd}.${format}`, utf8: `${head}-${safeName(data.owner.name) || data.owner.id}-W${pad2(data.weekNo)}周规划-${ymd}.${format}` }
}

/**
 * 一次导出: 返回 { data, buffer, contentType, disposition, fileNames, split }
 * q = { scope, format, year, month, week, userId, team }
 */
export async function export27(viewer, q, { now = new Date(), viaAssistant = false, splitLimit = SPLIT_ROWS } = {}) {
  const scope = String(q.scope || '')
  if (!EXPORT27_SCOPES.includes(scope)) throw new Okr27Error('EXPORT_INVALID', 'scope 只能是 personal-year / team-month / week-plan')
  const format = String(q.format || 'xlsx')
  if (!EXPORT27_FORMATS.includes(format)) throw new Okr27Error('EXPORT_INVALID', 'format 只能是 xlsx / docx')
  const today = shanghaiDateKey(now)
  const start = await okr27StartDate()
  const ref = today < start ? start : today
  let data
  if (scope === 'personal-year') {
    const year = q.year == null || q.year === '' ? Number(ref.slice(0, 4)) : Number(q.year)
    if (!Number.isInteger(year) || year < 2000 || year > 2999) throw new Okr27Error('EXPORT_INVALID', 'year 要是 2000–2999 的整数')
    data = await personalYearData(viewer, { userId: q.userId || viewer.id, year, now, viaAssistant, splitLimit })
  } else if (scope === 'team-month') {
    data = await teamMonthData(viewer, { month: q.month || ref.slice(0, 7), teamId: q.team || null, now, splitLimit })
  } else {
    data = await weekPlanData(viewer, { week: q.week || 'current', userId: q.userId || viewer.id, now, viaAssistant })
  }
  const buffer = format === 'xlsx' ? await renderExport27Xlsx(data) : await renderExport27Docx(data)
  const fileNames = export27FileNames(data, format, today)
  return { data, buffer, format, contentType: CONTENT_TYPES[format], fileNames, disposition: contentDisposition(fileNames), split: data.split || null }
}

