// OKR 2.0(okr27) P1-a(0.8.14)OKR-18: 时间规划提交后的修改留痕。
//
// 已提交(SUBMITTED / IN_PROGRESS)的规划仍可改(加减条目、改小时、换 KR、改可用工时), 每次保存:
//   ① 拿「库里改之前」和「这次要存的」逐字段对齐(planChangeDiff, 纯函数, 有单测), 一条改动一行写进 okr_plan_audit:
//        period_id = 这一周的 WEEK 周期, owner_id = 本人, target_type = TIME_PLAN(可用工时 / 原因)或 TIME_ITEM(条目),
//        field = plannedHours / krId / expectedOutput / unassignedReason / target / item(增删) / availableHours / availableReason,
//        before_text / after_text 存人看得懂的字符串(「8h」「O1 交付 › 本月投入 20h」), reason = 这次的修改原因
//   ② 有改动时必须写原因(4–200 字), 否则 422 CHANGE_REASON_REQUIRED; 没有计划层改动(只改了条目状态 / 顺序)不要原因、不写留痕
//   ③ 已结算(SETTLED)的周 409 PLAN_SETTLED(在「过去的周只读」之前判断)
// 对齐: 先按条目 id; 没 id 的新条目再按「同一个目标」(同一功能 / 同一文档 / 同一事务分类)认领被删掉的旧条目, 认领上的算修改不算增删。
// 修改记录 GET /time-plan/audit?week=&userId=: 本人与主管(评分范围 / ADMIN)能看, 其他人 403。
import prisma from '../lib/prisma.js'
import { managerScoreScope, scopeCovers } from './okrAccess.js'
import { Okr27Error, periodKey, REASON_RANGE } from './okr27Rules.js'
import { CATEGORY_LABEL, REASON_TYPE_LABEL } from './okr27PlanRules.js'

export const TARGET_TYPES = { PLAN: 'TIME_PLAN', ITEM: 'TIME_ITEM' }
export const ACTIONS = { ADD: 'TIME_ITEM_ADD', REMOVE: 'TIME_ITEM_REMOVE', UPDATE: 'TIME_ITEM_UPDATE', PLAN: 'TIME_PLAN_UPDATE' }
export const ACTION_LABEL = { TIME_ITEM_ADD: '新增条目', TIME_ITEM_REMOVE: '删除条目', TIME_ITEM_UPDATE: '修改条目', TIME_PLAN_UPDATE: '修改规划' }
export const FIELD_LABEL = {
  item: '条目', target: '目标', plannedHours: '计划', krId: 'KR', expectedOutput: '预期产出', unassignedReason: '未归属说明',
  availableHours: '可用工时', availableReason: '可用工时原因'
}

const sid = v => (v == null || v === '' ? null : String(v))
const num = v => (v == null || v === '' ? null : Math.round(Number(v) * 100) / 100)
const hText = v => (v == null ? '未填' : `${num(v)}h`)
const txt = v => (v == null || String(v).trim() === '' ? '（空）' : String(v))
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** 条目的目标 key: T<taskId> / D<docId> / C<category> */
export const targetKey = it => (it.kind === 'TASK' ? `T${sid(it.taskId)}` : it.kind === 'REQ_DOC' ? `D${sid(it.requirementDocId)}` : `C${it.workCategory}`)

/** 库里的条目行 / 入参条目 → 统一的比较形状 */
export function itemShape(it) {
  return {
    id: sid(it.id), kind: it.kind, taskId: sid(it.taskId), requirementDocId: sid(it.requirementDocId), workCategory: it.workCategory ?? null,
    krId: sid(it.krId), plannedHours: num(it.plannedHours), expectedOutput: it.expectedOutput ? String(it.expectedOutput) : null,
    unassignedReason: it.krId ? null : (it.unassignedReason ? String(it.unassignedReason) : null)
  }
}

/**
 * 纯函数: 改之前 vs 这次要存的 → 改动列表。
 * before = { availableHours, availableReasonType, availableReason, items: [库里的条目] }
 * after  = { availableHours, availableReasonType, availableReason, items: [normalizeTimePlan 后的条目] }
 * names  = { item(shape) → '功能 A', kr(krId) → 'O1 › KR' }(取不到时回落成 id)
 * 返回 [{ action, targetType, targetRef, field, before, after, line }], line = 人看的一句话(「功能 A 计划 8h → 12h」)
 */
export function planChangeDiff(before, after, names = {}) {
  const itemName = it => (names.item ? names.item(it) : null) || targetKey(it)
  const krName = id => (id == null ? '未归属' : (names.kr ? names.kr(id) : null) || `KR #${id}`)
  const out = []
  const push = (d) => out.push({ ...d, targetRef: d.targetRef ? clip(d.targetRef, 120) : null })

  // 规划层: 可用工时 / 原因
  if (num(before.availableHours) !== num(after.availableHours)) {
    push({ action: ACTIONS.PLAN, targetType: TARGET_TYPES.PLAN, targetRef: '可用工时', field: 'availableHours', before: hText(before.availableHours), after: hText(after.availableHours), line: `可用工时 ${hText(before.availableHours)} → ${hText(after.availableHours)}` })
  }
  const reasonText = p => (p.availableReasonType ? `${REASON_TYPE_LABEL[p.availableReasonType] || p.availableReasonType}${p.availableReason ? `（${p.availableReason}）` : ''}` : (p.availableReason || null))
  const rb = reasonText(before)
  const ra = reasonText(after)
  if ((rb || null) !== (ra || null)) {
    push({ action: ACTIONS.PLAN, targetType: TARGET_TYPES.PLAN, targetRef: '可用工时原因', field: 'availableReason', before: txt(rb), after: txt(ra), line: `可用工时原因 ${txt(rb)} → ${txt(ra)}` })
  }

  // 条目: 先按 id, 再按目标认领
  const olds = (before.items || []).map(itemShape)
  const news = (after.items || []).map(itemShape)
  const oldById = new Map(olds.map(o => [o.id, o]))
  const used = new Set()
  const pairs = []
  const added = []
  for (const n of news) {
    if (n.id && oldById.has(n.id) && !used.has(n.id)) { used.add(n.id); pairs.push([oldById.get(n.id), n]); continue }
    added.push(n)
  }
  const stillAdded = []
  for (const n of added) {
    const o = olds.find(x => !used.has(x.id) && targetKey(x) === targetKey(n))
    if (o) { used.add(o.id); pairs.push([o, n]) } else stillAdded.push(n)
  }
  const removed = olds.filter(o => !used.has(o.id))

  for (const [o, n] of pairs) {
    const ref = itemName(n)
    if (targetKey(o) !== targetKey(n)) {
      push({ action: ACTIONS.UPDATE, targetType: TARGET_TYPES.ITEM, targetRef: ref, field: 'target', before: itemName(o), after: ref, line: `条目 ${itemName(o)} → ${ref}` })
    }
    if (o.plannedHours !== n.plannedHours) {
      push({ action: ACTIONS.UPDATE, targetType: TARGET_TYPES.ITEM, targetRef: ref, field: 'plannedHours', before: hText(o.plannedHours), after: hText(n.plannedHours), line: `${ref} 计划 ${hText(o.plannedHours)} → ${hText(n.plannedHours)}` })
    }
    if (o.krId !== n.krId) {
      push({ action: ACTIONS.UPDATE, targetType: TARGET_TYPES.ITEM, targetRef: ref, field: 'krId', before: krName(o.krId), after: krName(n.krId), line: `${ref} KR ${krName(o.krId)} → ${krName(n.krId)}` })
    }
    if ((o.expectedOutput || null) !== (n.expectedOutput || null)) {
      push({ action: ACTIONS.UPDATE, targetType: TARGET_TYPES.ITEM, targetRef: ref, field: 'expectedOutput', before: txt(o.expectedOutput), after: txt(n.expectedOutput), line: `${ref} 预期产出 ${txt(o.expectedOutput)} → ${txt(n.expectedOutput)}` })
    }
    if (!n.krId && !o.krId && (o.unassignedReason || null) !== (n.unassignedReason || null)) {
      push({ action: ACTIONS.UPDATE, targetType: TARGET_TYPES.ITEM, targetRef: ref, field: 'unassignedReason', before: txt(o.unassignedReason), after: txt(n.unassignedReason), line: `${ref} 未归属说明 ${txt(o.unassignedReason)} → ${txt(n.unassignedReason)}` })
    }
  }
  const desc = it => `${itemName(it)} ${hText(it.plannedHours)} · ${krName(it.krId)}`
  for (const n of stillAdded) push({ action: ACTIONS.ADD, targetType: TARGET_TYPES.ITEM, targetRef: itemName(n), field: 'item', before: null, after: desc(n), line: `新增 ${itemName(n)} ${hText(n.plannedHours)}` })
  for (const o of removed) push({ action: ACTIONS.REMOVE, targetType: TARGET_TYPES.ITEM, targetRef: itemName(o), field: 'item', before: desc(o), after: null, line: `删除 ${itemName(o)} ${hText(o.plannedHours)}` })
  return out
}

/** 修改原因: 4–200 字, 否则 422 */
export function checkChangeReason(raw) {
  const s = String(raw ?? '').trim()
  const [lo, hi] = REASON_RANGE
  if ([...s].length < lo || [...s].length > hi) {
    throw new Okr27Error('CHANGE_REASON_REQUIRED', `已提交的规划修改要写原因（${lo}–${hi} 字）`, { errors: [{ path: 'changeReason', error: 'CHANGE_REASON_REQUIRED' }] })
  }
  return s
}

/** diff 要用的名字(功能标题 / 文档号 + 标题 / 事务分类 / KR「O › KR」), db 可以是事务 */
export async function diffNames(db, itemsA, itemsB) {
  const all = [...itemsA, ...itemsB].map(itemShape)
  const taskIds = [...new Set(all.filter(i => i.taskId).map(i => i.taskId))]
  const docIds = [...new Set(all.filter(i => i.requirementDocId).map(i => i.requirementDocId))]
  const krIds = [...new Set(all.filter(i => i.krId).map(i => i.krId))]
  const [tasks, docs, krs] = await Promise.all([
    taskIds.length ? db.task.findMany({ where: { id: { in: taskIds.map(BigInt) } }, select: { id: true, title: true } }) : [],
    docIds.length ? db.requirementDoc.findMany({ where: { id: { in: docIds.map(BigInt) } }, select: { id: true, docNo: true, title: true } }) : [],
    krIds.length ? db.okrKeyResult.findMany({ where: { id: { in: krIds.map(BigInt) } }, select: { id: true, title: true, objective: { select: { title: true } } } }) : []
  ])
  const tm = new Map(tasks.map(t => [String(t.id), t.title]))
  const dm = new Map(docs.map(d => [String(d.id), `${d.docNo ? d.docNo + ' ' : ''}${d.title}`]))
  const km = new Map(krs.map(k => [String(k.id), `${k.objective?.title ? k.objective.title + ' › ' : ''}${k.title}`]))
  return {
    item: it => (it.kind === 'TASK' ? `功能 ${tm.get(it.taskId) ?? '#' + it.taskId}` : it.kind === 'REQ_DOC' ? `文档 ${dm.get(it.requirementDocId) ?? '#' + it.requirementDocId}` : `事务 ${CATEGORY_LABEL[it.workCategory] ?? it.workCategory}`),
    kr: id => km.get(String(id)) ?? null
  }
}

/** 改动 → okr_plan_audit 行 */
export function auditRows(diffs, { periodId, ownerId, actorId, reason, now }) {
  return diffs.map(d => ({
    periodId: BigInt(periodId), ownerId: BigInt(ownerId), actorId: BigInt(actorId), action: d.action, targetType: d.targetType,
    targetRef: d.targetRef, field: d.field, beforeText: d.before, afterText: d.after, reason, source: 'DIRECT', createdAt: now
  }))
}

/** 修改记录能不能看: 本人 / 主管评分范围(ADMIN 全部), 其余 403 */
export async function assertCanSeePlanAudit(viewer, ownerId, { viaAssistant = false } = {}) {
  if (String(viewer.id) === String(ownerId)) return
  if (!viaAssistant && scopeCovers(await managerScoreScope(viewer), ownerId)) return
  throw new Okr27Error('PLAN_AUDIT_FORBIDDEN', '只有本人和主管能看时间规划的修改记录')
}

/** GET /time-plan/audit: 这一周的修改时间线(新的在前), 每次保存一组(同一时间 + 同一原因) */
export async function planAudit({ ownerId, wk, limit }) {
  const n = Math.max(1, Math.min(500, Number(limit) || 200))
  const rows = await prisma.okrPlanAudit.findMany({
    where: { periodId: wk.period.id, ownerId: BigInt(ownerId), targetType: { in: Object.values(TARGET_TYPES) } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: n
  })
  const actors = rows.length ? await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map(r => r.actorId))] } }, select: { id: true, name: true, username: true } }) : []
  const am = new Map(actors.map(u => [String(u.id), u.name || u.username]))
  const items = rows.map(r => ({
    id: String(r.id), action: r.action, actionLabel: ACTION_LABEL[r.action] || r.action, targetType: r.targetType, targetRef: r.targetRef,
    field: r.field, fieldLabel: FIELD_LABEL[r.field] || r.field, before: r.beforeText, after: r.afterText, reason: r.reason,
    actorId: String(r.actorId), actorName: am.get(String(r.actorId)) ?? null, createdAt: r.createdAt
  }))
  // 按保存分组: 同一操作人 + 同一时间(毫秒) + 同一原因
  const groups = []
  for (const it of items) {
    const key = `${it.actorId}|${new Date(it.createdAt).getTime()}|${it.reason ?? ''}`
    const g = groups[groups.length - 1]
    if (g && g.key === key) g.changes.push(it)
    else groups.push({ key, at: it.createdAt, actorId: it.actorId, actorName: it.actorName, reason: it.reason, changes: [it] })
  }
  return { week: periodKey(wk.period), ownerId: String(ownerId), items, groups: groups.map(({ key, ...g }) => g) }
}
