// 0.7.0 P1-c 功能交付流水(delivery_log): 功能(task)状态每真变化一次, 按规则写 0~N 条事件。
// 日 / 周 / 月视图只读这张表算「完成」, 不按 completedAt 回算(需求 6.4 原文禁止回算)。
//
// 规则(from → to, 只在 from !== to 时写):
//   离开 BLOCKED                         → UNBLOCKED
//   从完成态(DONE/VERIFIED/ARCHIVED)退回 → REOPENED
//   进入 IN_PROGRESS                     → STARTED
//   从非完成态进入 DONE/VERIFIED         → COMPLETED   (DONE → VERIFIED 是同一次交付, 不重复记)
//   进入 BLOCKED                         → BLOCKED
// 一次流转可能产生多条, 例如 BLOCKED → IN_PROGRESS = UNBLOCKED + STARTED; DONE → IN_PROGRESS = REOPENED + STARTED。
// 进入 ARCHIVED(历史迁移)不记事件: 归档不是一次交付。
import prisma from '../lib/prisma.js'

export const DELIVERY_EVENTS = ['STARTED', 'COMPLETED', 'BLOCKED', 'UNBLOCKED', 'REOPENED']
/** 计入「完成」的功能状态 */
export const COMPLETE_STATUSES = ['DONE', 'VERIFIED']
/** 「从完成态退回」里的完成态: 历史迁移归档的(ARCHIVED)被拉回来也算重新打开 */
const FINISHED_STATUSES = [...COMPLETE_STATUSES, 'ARCHIVED']

/** 纯函数: 一次状态流转该写哪些事件(按发生顺序); from 为空表示新建 */
export function deliveryEvents(from, to) {
  const a = from || null
  const b = to || null
  if (!b || a === b) return []
  const out = []
  if (a === 'BLOCKED') out.push('UNBLOCKED')
  if (a && FINISHED_STATUSES.includes(a) && !FINISHED_STATUSES.includes(b)) out.push('REOPENED')
  if (b === 'IN_PROGRESS') out.push('STARTED')
  if (COMPLETE_STATUSES.includes(b) && !COMPLETE_STATUSES.includes(a)) out.push('COMPLETED')
  if (b === 'BLOCKED') out.push('BLOCKED')
  return out
}

function toBig(v) {
  if (v === null || v === undefined || v === '') return null
  try { return BigInt(v) } catch { return null }
}

/**
 * 状态变化处统一调用: 写 delivery_log。db 可以是事务 tx(与状态更新同一事务)。
 * 返回写入的事件名数组; 状态没变时什么都不写。
 * note: 阻塞原因 / 来源说明(≤500)
 */
export async function logStatusChange(db, { taskId, from, to, operatorId = null, note = null, at = new Date() }) {
  const events = deliveryEvents(from, to)
  if (!events.length) return []
  const functionId = toBig(taskId)
  const op = toBig(operatorId)
  const n = note ? String(note).slice(0, 500) : null
  await (db || prisma).deliveryLog.createMany({
    data: events.map(event => ({ functionId, event, operatorId: op, note: n, occurredAt: at }))
  })
  return events
}

// ---------------- 区间(东八区) ----------------
// 系统按北京时间对外, 日 / 周 / 月边界都按 +08:00 切(无夏令时, 固定偏移即可)
const TZ_MS = 8 * 3600e3
const DAY_MS = 24 * 3600e3

export class PeriodError extends Error {}

/** 东八区某日 00:00 的 UTC 时刻 */
function cstMidnight(y, m, d) { return new Date(Date.UTC(y, m - 1, d) - TZ_MS) }
/** UTC 时刻 → 东八区 {y,m,d,dow(1=周一..7)} */
function cstParts(t) {
  const s = new Date(new Date(t).getTime() + TZ_MS)
  return { y: s.getUTCFullYear(), m: s.getUTCMonth() + 1, d: s.getUTCDate(), dow: s.getUTCDay() || 7 }
}
const pad = n => String(n).padStart(2, '0')
export function cstDateStr(t) { const p = cstParts(t); return `${p.y}-${pad(p.m)}-${pad(p.d)}` }

/** ISO 周: 含该年 1 月 4 日的那周是第 1 周 */
function isoWeekOf(t) {
  const p = cstParts(t)
  const thursday = new Date(Date.UTC(p.y, p.m - 1, p.d) + (4 - p.dow) * DAY_MS)
  const year = thursday.getUTCFullYear()
  const week = Math.ceil(((thursday - Date.UTC(year, 0, 1)) / DAY_MS + 1) / 7)
  return { year, week }
}
function isoWeekMonday(year, week) {
  const jan4 = new Date(Date.UTC(year, 0, 4))
  const dow = jan4.getUTCDay() || 7
  const mondayW1 = Date.UTC(year, 0, 4) - (dow - 1) * DAY_MS
  const monday = new Date(mondayW1 + (week - 1) * 7 * DAY_MS)
  return cstMidnight(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate())
}
function weeksInYear(year) { return isoWeekOf(cstMidnight(year, 12, 28)).week }

/** ?date=YYYY-MM-DD(缺省今天) → {key, start, end} 左闭右开 */
export function parseDay(raw, now = new Date()) {
  const s = raw ? String(raw) : cstDateStr(now)
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) throw new PeriodError('date 格式应为 YYYY-MM-DD')
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const start = cstMidnight(y, mo, d)
  if (cstDateStr(start) !== s) throw new PeriodError('date 不是有效日期')
  return { key: s, start, end: new Date(start.getTime() + DAY_MS) }
}

/** ?week=YYYY-Www(缺省本周) → {key, start(周一 00:00), end(下周一 00:00)} */
export function parseWeek(raw, now = new Date()) {
  let year, week
  if (raw) {
    const m = /^(\d{4})-W(\d{1,2})$/i.exec(String(raw))
    if (!m) throw new PeriodError('week 格式应为 YYYY-Www, 如 2026-W50')
    year = Number(m[1]); week = Number(m[2])
    if (week < 1 || week > weeksInYear(year)) throw new PeriodError(`${year} 年没有第 ${week} 周`)
  } else ({ year, week } = isoWeekOf(now))
  const start = isoWeekMonday(year, week)
  return { key: `${year}-W${pad(week)}`, start, end: new Date(start.getTime() + 7 * DAY_MS) }
}

/** ?month=YYYY-MM(缺省本月) → {key, start, end} */
export function parseMonth(raw, now = new Date()) {
  let y, mo
  if (raw) {
    const m = /^(\d{4})-(\d{2})$/.exec(String(raw))
    if (!m) throw new PeriodError('month 格式应为 YYYY-MM')
    y = Number(m[1]); mo = Number(m[2])
    if (mo < 1 || mo > 12) throw new PeriodError('month 月份应为 01-12')
  } else ({ y, m: mo } = cstParts(now))
  const start = cstMidnight(y, mo, 1)
  const end = mo === 12 ? cstMidnight(y + 1, 1, 1) : cstMidnight(y, mo + 1, 1)
  return { key: `${y}-${pad(mo)}`, start, end }
}

/**
 * 粗排三档(planBucket)是相对「现在」的: THIS_WEEK=本周, NEXT_WEEK=下周, THIS_MONTH=本月。
 * 一个档落在某区间 = 档的起点落在区间内, 且档不比区间粗(月档不摊进任何一周)。
 * 返回该区间算进计划的档名列表。
 */
export function bucketsInPeriod(kind, period, now = new Date()) {
  const thisWeek = parseWeek(null, now)
  const nextWeekStart = thisWeek.end
  const thisMonth = parseMonth(null, now)
  const inP = t => t >= period.start && t < period.end
  const out = []
  if (inP(thisWeek.start)) out.push('THIS_WEEK')
  if (inP(nextWeekStart)) out.push('NEXT_WEEK')
  if (kind === 'month' && inP(thisMonth.start)) out.push('THIS_MONTH')
  return out
}

/** dueDate 是 @db.Date(UTC 零点存的日历日): 按日历日比较区间(东八区日 = 同一日历日) */
export function dueDateInPeriod(dueDate, period) {
  if (!dueDate) return false
  const day = new Date(dueDate).toISOString().slice(0, 10)
  const s = cstDateStr(period.start)
  const e = cstDateStr(new Date(period.end.getTime() - 1))
  return day >= s && day <= e
}
/** dueDate 当日结束(东八区 24:00)的时刻: 晚于它完成 / 至今未完成 = 延期 */
export function dueDateEnd(dueDate) {
  const day = new Date(dueDate).toISOString().slice(0, 10)
  return parseDay(day).end
}
