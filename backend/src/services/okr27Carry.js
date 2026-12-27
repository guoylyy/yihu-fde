// OKR 2.0(okr27)0.8.13 OKR-10: 复制上周未完成项 + 下周建议。路由 routes/okr27.js。都只读, 不写规划 —— 页面把结果加进编辑表单, 保存时才落库。
//
// 复制上周(POST /time-plan/copy-last { week, items? }):
//   上一周(同一人)规划里: 条目状态不是「完成」(MANUAL 用手填, AUTO 按功能 / 文档现在的状态算) 且 挂的功能不是 DONE / VERIFIED
//   (功能已删 / 文档已作废也不带; 事务类和整份文档按条目状态判断)。
//   带入后: 计划工时 = max(1, 上周计划 − 上周实际)(0.5 取整, 上周实际 = 计划 vs 实际里这一条匹配到的工时; 已结算的周用快照);
//   原来挂的 KR 不覆盖本周(跨月 / 跨季)→ krId 清空、needsKr = true(页面标「请重新挂 KR」); 没挂 KR 的未归属条目说明照带。
//   本周已有的同一功能 / 同一份文档跳过, 返回 skipped(条数)和 skippedItems。items 不传 = 按已存的本周规划判重(传 = 页面上没保存的表单)。
//   上周没有规划 / 上周早于新体系 → hasPlan = false(按钮置灰「上周没有时间规划」)
// 下周建议(GET /time-plan/suggestions?week=):
//   ① 上周计划外工时对应的功能(UNPLANNED, 带计划外小时数)+ 0.8.11 存下来的「加入下周规划」(SAVED, 含事务类)
//   ② 两周内到期: 负责人 = 我、未删除、不是 DONE / VERIFIED / ARCHIVED, planned_end_at ≤ 本周日 + 14 天(含已逾期)(DUE_SOON)
//   ③ 我负责的需求文档(owner = 我、已批准、未上线)里, 本周还没有任何人排进规划的功能(只列我能排的: 分给我或还没分配)(DOC_OWNER)
//   同一功能多个来源合并成一行; 已在我本周规划里的不出现。addable = 能不能直接加(别人的功能不能排进我的规划)
import prisma from '../lib/prisma.js'
import { shanghaiDateKey, weekKey } from './okrRules.js'
import { Okr27Error, periodKey, keyToDate, addDays } from './okr27Rules.js'
import { carryHours, carrySkipReason, autoItemStatus, CATEGORY_LABEL } from './okr27PlanRules.js'
import {
  loadPlan, linkableKrs, prevWeekPeriod, wkOfPeriod, weekPhase, actuals, myContext, suggestedKrs, decorate, TASK_SELECT, projectAndDocMaps, taskRow
} from './okr27Plan.js'

const num = v => (v == null ? null : Number(v))
const sid = v => (v == null ? null : String(v))
const r2 = n => Math.round((Number(n) || 0) * 100) / 100
const SUGGEST_LIMIT = 50
const CLOSED_TASK = ['DONE', 'VERIFIED', 'ARCHIVED']

/** 本周已有的功能 / 文档(页面传了表单就按表单, 否则按已存的规划) */
async function currentTargets(userId, wk, items) {
  const list = Array.isArray(items) ? items : ((await loadPlan(prisma, userId, wk.period.id))?.items || [])
  const kindOf = i => String(i?.kind || (i?.taskId ? 'TASK' : i?.requirementDocId ? 'REQ_DOC' : '')).toUpperCase()
  return {
    tasks: new Set(list.filter(i => kindOf(i) === 'TASK' && i.taskId != null && i.taskId !== '').map(i => String(i.taskId))),
    docs: new Set(list.filter(i => kindOf(i) === 'REQ_DOC' && i.requirementDocId != null && i.requirementDocId !== '').map(i => String(i.requirementDocId)))
  }
}

/**
 * 复制上周未完成项(只算不写)。返回
 * { week, fromWeek, hasPlan, items: [条目(同 GET /time-plan 的 items 形状) + needsKr / lastPlannedHours / lastActualHours / carriedFromItemId],
 *   totalHours, skipped, skippedItems: [{ carriedFromItemId, label }], excluded: [{ carriedFromItemId, label, reason }] }
 */
export async function copyLast({ userId, wk, items = null, now = new Date() }) {
  const today = shanghaiDateKey(now)
  if (weekPhase(wk, today) === 'PAST') throw new Okr27Error('PLAN_WEEK_CLOSED', `${weekKey(wk.week)} 已经过去，规划只读`)
  const prevP = await prevWeekPeriod(wk)
  const base = { week: weekKey(wk.week), fromWeek: prevP ? periodKey(prevP) : null }
  const prev = prevP ? await loadPlan(prisma, userId, prevP.id) : null
  if (!prev || !prev.items.length) {
    return { ...base, hasPlan: false, message: '上周没有时间规划', items: [], totalHours: 0, skipped: 0, skippedItems: [], excluded: [] }
  }
  // 上周实际: 已结算的周用快照(和上周页面看到的一致), 否则实时
  const act = await actuals({ ownerId: userId, wk: { ...wkOfPeriod(prevP), startDate: wk.startDate }, now })
  const actualBy = new Map((act.items || []).map(i => [String(i.itemId), Number(i.actualHours) || 0]))
  const taskIds = [...new Set(prev.items.filter(i => i.taskId).map(i => i.taskId))]
  const docIds = [...new Set(prev.items.filter(i => i.requirementDocId).map(i => i.requirementDocId))]
  const [tasks, docs] = await Promise.all([
    taskIds.length ? prisma.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, status: true, deletedAt: true, title: true } }) : [],
    docIds.length ? prisma.requirementDoc.findMany({ where: { id: { in: docIds } }, select: { id: true, status: true, execStatus: true, acceptedAt: true, deletedAt: true, docNo: true, title: true } }) : []
  ])
  const taskMap = new Map(tasks.map(t => [String(t.id), t]))
  const docMap = new Map(docs.map(d => [String(d.id), d]))
  const have = await currentTargets(userId, wk, items)
  const krs = await linkableKrs(userId, wk.period)
  const labelOf = (it) => {
    if (it.kind === 'TASK') return taskMap.get(String(it.taskId))?.title ?? `#${it.taskId}`
    if (it.kind === 'REQ_DOC') { const d = docMap.get(String(it.requirementDocId)); return d ? `${d.docNo ? d.docNo + ' ' : ''}${d.title}` : `#${it.requirementDocId}` }
    return CATEGORY_LABEL[it.workCategory] ?? it.workCategory
  }

  const carry = []
  const skippedItems = []
  const excluded = []
  for (const it of prev.items) {
    const t = it.taskId ? taskMap.get(String(it.taskId)) : null
    const d = it.requirementDocId ? docMap.get(String(it.requirementDocId)) : null
    const status = it.statusSource === 'MANUAL' ? it.status : autoItemStatus(it, { task: t, doc: it.kind === 'REQ_DOC' ? d : null })
    const why = carrySkipReason(it, { status, task: t, doc: d })
    if (why) { excluded.push({ carriedFromItemId: String(it.id), label: labelOf(it), reason: why }); continue }
    if ((it.kind === 'TASK' && have.tasks.has(String(it.taskId))) || (it.kind === 'REQ_DOC' && have.docs.has(String(it.requirementDocId)))) {
      skippedItems.push({ carriedFromItemId: String(it.id), label: labelOf(it) })
      continue
    }
    const lastActual = actualBy.get(String(it.id)) ?? 0
    const krOk = it.krId != null && krs.byId.has(String(it.krId))
    carry.push({
      raw: { ...it, krId: krOk ? it.krId : null, unassignedReason: it.krId == null ? it.unassignedReason : null, status: 'TODO', statusSource: 'AUTO' },
      extra: {
        carriedFromItemId: String(it.id), needsKr: it.krId != null && !krOk, lastKrId: sid(it.krId),
        lastPlannedHours: num(it.plannedHours), lastActualHours: r2(lastActual), plannedHours: carryHours(it.plannedHours, lastActual)
      }
    })
  }
  const shown = await decorate(carry.map(c => c.raw), { ownerId: userId, krs })
  const out = shown.map((row, i) => {
    const { id: _id, seq: _seq, ...rest } = row
    return { ...rest, ...carry[i].extra, expectedOutput: carry[i].raw.expectedOutput ?? null, status: 'TODO', statusSource: 'AUTO' }
  })
  return {
    ...base, hasPlan: true, items: out, totalHours: r2(out.reduce((s, x) => s + x.plannedHours, 0)),
    skipped: skippedItems.length, skippedItems, excluded
  }
}

/**
 * 下周建议(只读)。返回 { week, fromWeek, rows: [{ key, kind, taskId?, workCategory?, title, status, project, doc, docItemNo,
 *   plannedEndAt, sources: ['UNPLANNED'|'SAVED'|'DUE_SOON'|'DOC_OWNER'], hours, suggestedKrId, addable }], counts }
 */
export async function nextWeekSuggestions({ userId, wk }) {
  const ctx = await myContext(userId)
  const uid = BigInt(userId)
  const have = await currentTargets(userId, wk, null)
  const prevP = await prevWeekPeriod(wk)
  const byTask = new Map() // taskId → { sources:Set, hours }
  const add = (taskId, source, hours = 0) => {
    const k = String(taskId)
    if (have.tasks.has(k)) return
    if (!byTask.has(k)) byTask.set(k, { sources: new Set(), hours: 0 })
    const r = byTask.get(k)
    r.sources.add(source)
    r.hours = r2(r.hours + (Number(hours) || 0))
  }

  // ① 上周计划外工时的功能(和上周页面的计划外明细同一口径)
  if (prevP) {
    const prevAct = await actuals({ ownerId: userId, wk: { ...wkOfPeriod(prevP), startDate: wk.startDate } })
    for (const r of prevAct.unplanned?.rows || []) if (r.task?.id) add(r.task.id, 'UNPLANNED', r.hours)
  }
  // ①' 0.8.11 计划外「加入下周规划」存下来的建议(功能 / 事务类)
  const saved = await prisma.okr27PlanSuggestion.findMany({ where: { userId: uid, periodId: wk.period.id }, orderBy: { id: 'asc' } })
  const chores = []
  for (const s of saved) {
    if (s.taskId) add(s.taskId, 'SAVED', 0)
    else if (s.workCategory) chores.push({ key: `C${s.workCategory}`, kind: 'CHORE', workCategory: s.workCategory, title: CATEGORY_LABEL[s.workCategory] ?? s.workCategory, sources: ['SAVED'], hours: num(s.hours), savedId: String(s.id), addable: true })
  }
  // ② 两周内到期(含已逾期)
  if (ctx.engineerId != null) {
    const due = await prisma.task.findMany({
      where: { assigneeId: ctx.engineerId, deletedAt: null, status: { notIn: CLOSED_TASK }, plannedEndAt: { not: null, lte: keyToDate(addDays(wk.end, 14)) } },
      select: { id: true }, orderBy: [{ plannedEndAt: 'asc' }, { id: 'asc' }], take: SUGGEST_LIMIT
    })
    for (const t of due) add(t.id, 'DUE_SOON')
  }
  // ③ 我负责的需求文档里, 本周还没有任何人排进规划的功能
  const myDocs = await prisma.requirementDoc.findMany({ where: { ownerId: uid, status: 'APPROVED', execStatus: { not: 'LAUNCHED' }, deletedAt: null }, select: { id: true } })
  if (myDocs.length) {
    const visible = ctx.engineerId != null
      ? { OR: [{ assigneeId: ctx.engineerId }, { assigneeId: null }] }
      : { assigneeId: null }
    const docTasks = await prisma.task.findMany({
      where: { requirementDocId: { in: myDocs.map(d => d.id) }, deletedAt: null, status: { notIn: CLOSED_TASK }, ...visible },
      select: { id: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], take: 500
    })
    if (docTasks.length) {
      const planned = await prisma.okr27TimePlanItem.findMany({
        where: { deletedAt: null, taskId: { in: docTasks.map(t => t.id) }, plan: { periodId: wk.period.id } }, select: { taskId: true }
      })
      const taken = new Set(planned.map(p => String(p.taskId)))
      for (const t of docTasks.filter(x => !taken.has(String(x.id))).slice(0, SUGGEST_LIMIT)) add(t.id, 'DOC_OWNER')
    }
  }

  const ids = [...byTask.keys()]
  const tasks = ids.length ? await prisma.task.findMany({ where: { id: { in: ids.map(BigInt) }, deletedAt: null }, select: TASK_SELECT }) : []
  const maps = await projectAndDocMaps(tasks)
  const krs = await linkableKrs(userId, wk.period)
  const suggest = await suggestedKrs(userId, tasks, krs)
  const inPlan = { tasks: have.tasks, docs: have.docs }
  const ORDER = { UNPLANNED: 0, SAVED: 1, DUE_SOON: 2, DOC_OWNER: 3 }
  const rank = r => Math.min(...r.sources.map(s => ORDER[s]))
  const rows = tasks.map((t) => {
    const b = byTask.get(String(t.id))
    const row = taskRow(t, { ...maps, inPlan, suggest })
    const mine = ctx.engineerId != null && t.assigneeId != null && String(t.assigneeId) === String(ctx.engineerId)
    const open = t.assigneeId == null && ctx.projectIds.has(String(t.projectId))
    return { key: `T${t.id}`, ...row, sources: [...b.sources].sort((x, y) => ORDER[x] - ORDER[y]), hours: b.hours, addable: mine || open }
  }).sort((a, b) => rank(a) - rank(b) || String(a.plannedEndAt || '9999').localeCompare(String(b.plannedEndAt || '9999')) || Number(BigInt(a.taskId) - BigInt(b.taskId)))
  const all = [...rows, ...chores]
  const counts = { UNPLANNED: 0, SAVED: 0, DUE_SOON: 0, DOC_OWNER: 0 }
  for (const r of all) for (const s of r.sources) counts[s]++
  return { week: weekKey(wk.week), fromWeek: prevP ? periodKey(prevP) : null, dueBy: addDays(wk.end, 14), rows: all, counts }
}

