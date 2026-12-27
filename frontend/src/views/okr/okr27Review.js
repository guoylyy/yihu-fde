// 0.8.14 OKR 2.0 P1-a 前端纯函数(有单测): KR 复核 / 自评备注(OKR-17)、规划修改 diff 与修改记录(OKR-18)、周结算卡(OKR-19)。
// 数字全部以后端为准, 这里只决定怎么画: 百分比、提示文案、弹窗里列的 diff、结算卡三块的数字与颜色。
import { toPlanPayload } from './okr27Week.js'

export const REVIEW_REASON_RANGE = [10, 500]
export const CHANGE_REASON_RANGE = [4, 200]
export const NOTE_MAX = 500
export const ACCEPTANCE_TONE = { ACCEPTED: 'success', PENDING: 'warning', REJECTED: 'danger' }

const len = s => [...String(s ?? '')].length
const r2 = n => Math.round((Number(n) || 0) * 100) / 100
const id = v => (v == null || v === '' ? null : String(v))

/** 0.62 → '62%'; null → '—' */
export function pctOf(p) {
  if (p == null || Number.isNaN(Number(p))) return '—'
  return `${Math.round(Number(p) * 100)}%`
}

// ---------------------------------------------------------------- OKR-17 复核 / 备注

/** KR 行上的复核标: 「已复核 · 张主管」; 没复核 → null */
export function reviewedLabel(calc, t = k => k) {
  const r = calc?.review
  if (!r) return null
  return t('okr27.review.reviewed_by', { p0: r.reviewer?.name || '—' })
}

/** 悬停看: 「原值 60% → 复核 90% · 原因：xxx」 */
export function reviewTip(calc, t = k => k) {
  const r = calc?.review
  if (!r) return ''
  return t('okr27.review.tip', { p0: pctOf(r.systemProgress ?? calc.systemProgress), p1: pctOf(r.progress), p2: r.reason })
}

/** 复核弹窗的输入(修正为 x%, 原因)→ 错误 { percent?, reason? }; 空对象 = 可以提交 */
export function reviewFormErrors(form, t = k => k) {
  const out = {}
  const raw = form?.percent
  const p = raw === '' || raw == null ? NaN : Number(raw)
  if (!Number.isFinite(p) || p < 0 || p > 100) out.percent = t('okr27.review.percent_invalid')
  const n = len(String(form?.reason ?? '').trim())
  if (n < REVIEW_REASON_RANGE[0] || n > REVIEW_REASON_RANGE[1]) out.reason = t('okr27.review.reason_invalid', { p0: REVIEW_REASON_RANGE[0], p1: REVIEW_REASON_RANGE[1] })
  return out
}

/** 修正为 x%(0–100)→ 接口的 0–1 */
export const toProgress = percent => Math.round(Number(percent) * 100) / 10000

/** 复核弹窗打开时的默认值: 修正为 = 当前显示值 */
export function reviewDefaults(calc) {
  const p = calc?.progress
  return { percent: p == null ? null : Math.round(Number(p) * 1000) / 10, reason: '' }
}

/** 复核成功的提示: 「已修正，原值 62% 已留痕」 */
export function reviewOkText(r, t = k => k) {
  return t('okr27.review.ok', { p0: pctOf(r?.review?.autoProgress) })
}

/** 备注字数(给计数器) / 是否超长 */
export function noteState(text) {
  const n = len(String(text ?? '').trim())
  return { count: n, over: n > NOTE_MAX }
}

// ---------------------------------------------------------------- OKR-18 规划修改 diff(弹窗里列, 后端另算一份写留痕)

const targetKey = it => (it.kind === 'TASK' ? `T${id(it.taskId)}` : it.kind === 'REQ_DOC' ? `D${id(it.requirementDocId)}` : `C${it.workCategory}`)
const hText = v => (v == null || v === '' ? '—' : `${r2(v)}h`)

/** 规划页的数据 → KR id → 名字(「O › KR」) */
export function krNameMap(view) {
  const m = new Map()
  for (const lv of ['month', 'quarter']) for (const k of view?.krOptions?.[lv]?.krs || []) m.set(String(k.id), `${k.objectiveTitle} › ${k.title}`)
  for (const it of view?.items || []) if (it.kr?.id && !m.has(String(it.kr.id))) m.set(String(it.kr.id), `${it.kr.objectiveTitle ? it.kr.objectiveTitle + ' › ' : ''}${it.kr.title || ''}`)
  return m
}

/**
 * 已提交的规划 vs 编辑表单 → 本次改动(弹窗列出来): [{ type: 'hours'|'kr'|'add'|'remove'|'available'|'output', text }]
 * 对齐与后端一致: 先按条目 id, 再按同一目标; 只改状态 / 顺序不算改动
 */
export function planDiff(view, form, t = k => k) {
  const out = []
  const krs = krNameMap(view)
  const krName = v => (v ? (krs.get(String(v)) || `KR #${v}`) : t('okr27.week.unassigned'))
  const before = view?.items || []
  const after = toPlanPayload(form).items.map((it, i) => ({ ...it, label: form.items[i]?.label }))
  const bAvail = view?.plan?.availableHours
  const aAvail = form?.availableHours
  if (r2(bAvail) !== r2(aAvail)) out.push({ type: 'available', text: t('okr27.change.d_available', { p0: hText(bAvail), p1: hText(aAvail) }) })
  const rb = `${view?.plan?.availableReasonType || ''}|${view?.plan?.availableReason || ''}`
  const ra = `${form?.availableReasonType || ''}|${String(form?.availableReason || '').trim()}`
  if (rb !== ra) out.push({ type: 'reason', text: t('okr27.change.d_reason') })
  const byId = new Map(before.map(b => [String(b.id), b]))
  const used = new Set()
  const pairs = []
  const added = []
  for (const a of after) {
    if (a.id && byId.has(String(a.id)) && !used.has(String(a.id))) { used.add(String(a.id)); pairs.push([byId.get(String(a.id)), a]) } else added.push(a)
  }
  const stillAdded = []
  for (const a of added) {
    const b = before.find(x => !used.has(String(x.id)) && targetKey(x) === targetKey(a))
    if (b) { used.add(String(b.id)); pairs.push([b, a]) } else stillAdded.push(a)
  }
  for (const [b, a] of pairs) {
    const name = a.label || b.label
    if (r2(b.plannedHours) !== r2(a.plannedHours) || (b.plannedHours == null) !== (a.plannedHours == null)) out.push({ type: 'hours', text: t('okr27.change.d_hours', { p0: name, p1: hText(b.plannedHours), p2: hText(a.plannedHours) }) })
    if (id(b.krId) !== id(a.krId)) out.push({ type: 'kr', text: t('okr27.change.d_kr', { p0: name, p1: krName(b.krId), p2: krName(a.krId) }) })
    if ((b.expectedOutput || null) !== (a.expectedOutput || null)) out.push({ type: 'output', text: t('okr27.change.d_output', { p0: name }) })
    if (!a.krId && !b.krId && (b.unassignedReason || null) !== (a.unassignedReason || null)) out.push({ type: 'unassigned', text: t('okr27.change.d_unassigned', { p0: name }) })
  }
  for (const a of stillAdded) out.push({ type: 'add', text: t('okr27.change.d_add', { p0: a.label || targetKey(a), p1: hText(a.plannedHours) }) })
  for (const b of before.filter(x => !used.has(String(x.id)))) out.push({ type: 'remove', text: t('okr27.change.d_remove', { p0: b.label, p1: hText(b.plannedHours) }) })
  return out
}

/** 修改原因 4–200 字 → 错误文案或 '' */
export function changeReasonError(reason, t = k => k) {
  const n = len(String(reason ?? '').trim())
  return n < CHANGE_REASON_RANGE[0] || n > CHANGE_REASON_RANGE[1] ? t('okr27.change.reason_invalid', { p0: CHANGE_REASON_RANGE[0], p1: CHANGE_REASON_RANGE[1] }) : ''
}

/** 修改记录一行: 「功能 A · 计划 8h → 12h」/「新增 功能 B 4h · 未归属」 */
export function auditLine(row) {
  if (row.action === 'TIME_ITEM_ADD') return `${row.actionLabel} ${row.after ?? ''}`.trim()
  if (row.action === 'TIME_ITEM_REMOVE') return `${row.actionLabel} ${row.before ?? ''}`.trim()
  const what = row.targetType === 'TIME_PLAN' ? row.fieldLabel : `${row.targetRef} · ${row.fieldLabel}`
  return `${what} ${row.before ?? '—'} → ${row.after ?? '—'}`
}

/** 「修改」按钮: 本人已结算的周 → 置灰「本周已结算，不能修改」; 能改 → 正常; 其它(过去的周 / 别人的)→ 不显示 */
export function editButtonState(view, mine = true) {
  if (!view) return { show: false }
  if (mine && view.status === 'SETTLED') return { show: true, disabled: true, settled: true }
  if (view.can?.edit) return { show: true, disabled: false, settled: false }
  return { show: false }
}

// ---------------------------------------------------------------- OKR-19 周结算卡

/** 三块卡片的数字: 功能(已验收 / 待验收 / 打回)、文档、工时(计划内实际 / 计划外) */
export function cardBlocks(card) {
  if (!card) return []
  return [
    { key: 'features', value: card.features.count, parts: [['accepted', card.features.accepted], ['pending', card.features.pending], ['rejected', card.features.rejected]] },
    { key: 'docs', value: card.docs.count, parts: [['accepted', card.docs.items.filter(d => d.events.includes('ACCEPTED')).length], ['launched', card.docs.items.filter(d => d.events.includes('LAUNCHED')).length]] },
    { key: 'hours', value: `${r2(card.hours.total)}h`, parts: [['planned', `${r2(card.hours.plannedActualHours)}h`], ['unplanned', `${r2(card.hours.unplannedHours)}h`]] }
  ]
}

/** 工时按 KR: 每行名字(未归属 / 计划外 也列出来), 合计 = 总工时 */
export function hoursKrRows(card, t = k => k) {
  if (!card) return []
  const rows = card.hours.byKr.map(r => ({ key: r.krId || 'none', label: r.krId ? `${r.objectiveTitle ? r.objectiveTitle + ' › ' : ''}${r.title}` : t('okr27.week.unassigned'), hours: r2(r.hours) }))
  if (card.hours.unplannedHours) rows.push({ key: 'unplanned', label: t('okr27.card.unplanned'), hours: r2(card.hours.unplannedHours) })
  return rows
}

/** 工时按项目(没有项目的记「—」) */
export function hoursProjectRows(card) {
  return (card?.hours?.byProject || []).map(r => ({ key: r.projectId || 'none', label: r.name || '—', hours: r2(r.hours) }))
}

/** 文档那一行的标签: 签回验收 / 标记上线 */
export const docEventKeys = d => (d.events || []).map(e => `okr27.card.doc_${e.toLowerCase()}`)

/** 结算卡显示条件: 过去的周(已结算或已过完)显示在「我的本周」顶部 */
export const showCard = view => !!view && view.phase === 'PAST'

/** 团队页某人「上周结算」: 看团队页所选周的上一周 */
export function lastWeekOf(weekKey, shiftKey) {
  return shiftKey(weekKey, -1)
}

