// OKR 2.0(okr27) P0-b1 的纯规则: 计划 vs 实际匹配(OKR-11 / 5.3)、KR 自动达成与逐级汇总(OKR-12 / 5.4)、时间进度与颜色、结算时刻。
// 不碰数据库, 单测直接覆盖(test/lib/okr27-calc-rules.test.js)。日期一律用上海日期的 'YYYY-MM-DD' 字符串。
//
// 工时一律按「分」(整数 = 小时 × 100)累加再换回小时: timesheets.hours 是 DECIMAL(4,2), 这样「计划内实际 + 计划外 = 本周合计」误差恰好 0。
import { addDays, isWorkday, effectiveRollupWeights } from './okr27Rules.js'

export const OVERRUN_RATIO = 0.3 // 偏差 > 计划的 +30% 标橙
export const LAG_YELLOW = 0.2 // 落后时间进度 0–20 个百分点黄, > 20 红
export const SETTLE_DAY = 5 // 月 / 季 / 年: 次月 5 日 02:00 结算
export const SETTLE_HOUR = 2 // 周: 下周一 02:00 结算

export const cents = h => Math.round((Number(h) || 0) * 100)
export const hoursOf = c => c / 100
const r4 = n => (n == null ? null : Math.round(n * 10000) / 10000)

// ---------------------------------------------------------------- 计划 vs 实际(OKR-11)

/**
 * 一周的工时匹配到规划条目。
 *   items: [{ id, kind: TASK|REQ_DOC|CHORE, taskId, requirementDocId, workCategory, plannedHours }]
 *   rows:  [{ id, taskId, workCategory, hours, status, ... }](本人、周内、SUBMITTED / APPROVED、未删; 调用方先筛)
 *   taskDoc: Map<taskId, requirementDocId>(工时所属功能的来源文档)
 * 顺序: ① 按功能(条目功能 = 工时功能)→ ② 按需求文档(条目只挂文档, 工时功能的来源文档 = 条目文档, 且这个功能没被其他条目单独认领 ——
 *   被认领的在 ① 已经匹配走了)→ ③ 事务类按分类(工时没挂功能、work_category = 条目分类)。每条工时只匹配一次(同类条目取第一条)。
 * 返回 { items: Map<itemId, { cents, pendingCents, rowIds, via }>, unplanned: rows[], matchedCents, unplannedCents, totalCents }
 */
export function matchTimesheets(items = [], rows = [], { taskDoc = new Map() } = {}) {
  const byTask = new Map()
  const byDoc = new Map()
  const byCat = new Map()
  const out = new Map()
  for (const it of items) {
    const id = String(it.id)
    out.set(id, { cents: 0, pendingCents: 0, rowIds: [], via: null })
    if (it.kind === 'TASK' && it.taskId != null && !byTask.has(String(it.taskId))) byTask.set(String(it.taskId), id)
    else if (it.kind === 'REQ_DOC' && it.requirementDocId != null && !byDoc.has(String(it.requirementDocId))) byDoc.set(String(it.requirementDocId), id)
    else if (it.kind === 'CHORE' && it.workCategory && !byCat.has(it.workCategory)) byCat.set(it.workCategory, id)
  }
  const unplanned = []
  let matched = 0
  let un = 0
  for (const r of rows) {
    const c = cents(r.hours)
    let hit = null
    let via = null
    if (r.taskId != null) {
      const t = String(r.taskId)
      if (byTask.has(t)) { hit = byTask.get(t); via = 'TASK' }
      else {
        const d = taskDoc.get(t)
        if (d != null && byDoc.has(String(d))) { hit = byDoc.get(String(d)); via = 'REQ_DOC' }
      }
    } else if (r.workCategory && byCat.has(r.workCategory)) { hit = byCat.get(r.workCategory); via = 'CATEGORY' }
    if (hit) {
      const o = out.get(hit)
      o.cents += c
      if (r.status !== 'APPROVED') o.pendingCents += c
      o.rowIds.push(String(r.id))
      o.via = o.via || via
      matched += c
    } else {
      unplanned.push(r)
      un += c
    }
  }
  return { items: out, unplanned, matchedCents: matched, unplannedCents: un, totalCents: matched + un }
}

/** 周三(周一 + 2 天)已经过完: 实际 0 的条目标「未开工」 */
export function pastWednesday(weekStart, today) {
  return today > addDays(weekStart, 2)
}

/**
 * 条目的计划 / 实际 / 偏差 / 执行率 / 状态 / 标记。
 * 状态自动推进(AUTO): 有工时且还是「待开始」→ 进行中; 功能 / 文档本身推进(DONE 等)由 autoItemStatus 先算好传进来(baseStatus)。手标(MANUAL)不动
 * flags.overrun: 偏差 > 计划 × 30%; flags.notStarted: 实际 0、未完成、已过周三(当周或过去的周)
 */
export function itemActual({ plannedHours, actualCents, pendingCents = 0, baseStatus = 'TODO', statusSource = 'AUTO', weekStart, today }) {
  const planned = plannedHours == null ? null : Number(plannedHours)
  const actual = hoursOf(actualCents)
  const diff = planned == null ? null : hoursOf(actualCents - cents(planned))
  const rate = planned ? r4(actual / planned) : null
  let status = baseStatus || 'TODO'
  if (statusSource !== 'MANUAL' && status === 'TODO' && actualCents > 0) status = 'DOING'
  const overrun = planned > 0 && actualCents - cents(planned) > cents(planned) * OVERRUN_RATIO + 1e-9
  const notStarted = actualCents === 0 && status !== 'DONE' && !!weekStart && pastWednesday(weekStart, today)
  return { plannedHours: planned, actualHours: actual, pendingHours: hoursOf(pendingCents), diff, rate, status, flags: { overrun, notStarted } }
}

// ---------------------------------------------------------------- 关联链(5.2)

/**
 * 某一期(月 / 季 / 年)里「人 + 目标 → KR」的有效区间。links 只给 KR 属于这一期的那些(调用方先筛), 字段 validFrom / validTo 是日期 key。
 * 同一目标按 validFrom 排(同一天开始的只认 id 最大的那条): 每条管到下一条开始的前一天; 第一条往前管到期初(本期先做后挂的工时也算进来); 最后一条管到期末
 * (有 validTo 且没有后继时管到 validTo)。返回 Map<'TASK:id' | 'REQ_DOC:id', [{ krId, from, to }]>
 */
export function linkSegments(links = [], start, end) {
  const groups = new Map()
  for (const l of links) {
    const k = `${l.targetType}:${l.targetId}`
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(l)
  }
  const out = new Map()
  for (const [k, list] of groups) {
    list.sort((a, b) => (a.validFrom < b.validFrom ? -1 : a.validFrom > b.validFrom ? 1 : Number(BigInt(a.id) - BigInt(b.id))))
    // 同一天开始的几条(同一周内改挂)只认最后一条, 前面的作废
    for (let i = list.length - 2; i >= 0; i--) if (list[i].validFrom === list[i + 1].validFrom) list.splice(i, 1)
    const segs = []
    list.forEach((l, i) => {
      const next = list[i + 1]
      const from = i === 0 ? start : (l.validFrom > start ? l.validFrom : start)
      let to = next ? addDays(next.validFrom, -1) : (l.validTo && l.validTo < end ? l.validTo : end)
      if (to > end) to = end
      if (from <= to) segs.push({ krId: String(l.krId), from, to })
    })
    if (segs.length) out.set(k, segs)
  }
  return out
}

const segAt = (segs, d) => (segs ? segs.find(s => s.from <= d && d <= s.to) || null : null)

/**
 * 一条工时在这一期归哪条 KR: 功能的直接关联 → 它来源需求文档的关联 → 都没有 null(KR 层面算未归属)
 * 功能在本期有过直接关联, 就不再看文档(直接关联优先)
 */
export function krOfTimesheet(ts, segs, taskDoc = new Map()) {
  if (ts.taskId == null) return null
  const t = String(ts.taskId)
  const own = segs.get(`TASK:${t}`)
  if (own) return segAt(own, ts.workDate)?.krId ?? null
  const d = taskDoc.get(t)
  if (d == null) return null
  return segAt(segs.get(`REQ_DOC:${d}`), ts.workDate)?.krId ?? null
}

/**
 * AUTO_FEATURES 的候选功能: 直接挂到这条 KR 的功能 + 挂到这条 KR 的文档下、本期没有直接关联的功能。
 * tasks: [{ id, requirementDocId }]; 返回 Set<taskId>
 */
export function featureCandidates(krId, segs, tasks = []) {
  const k = String(krId)
  const out = new Set()
  for (const t of tasks) {
    const id = String(t.id)
    const own = segs.get(`TASK:${id}`)
    if (own) { if (own.some(s => s.krId === k)) out.add(id); continue }
    if (t.requirementDocId == null) continue
    const viaDoc = segs.get(`REQ_DOC:${t.requirementDocId}`)
    if (viaDoc && viaDoc.some(s => s.krId === k)) out.add(id)
  }
  return out
}

/**
 * 功能在 [S, E] 内算「验收通过」: status = VERIFIED 且 verified_at(上海日期)落在期内; 或所属需求文档 accepted_at 落在期内(整份文档未删功能都算)。
 * 返回 'VERIFIED' | 'DOC_ACCEPTED' | null
 */
export function verifiedIn({ status, verifiedKey, docAcceptedKey }, start, end) {
  if (status === 'VERIFIED' && verifiedKey && verifiedKey >= start && verifiedKey <= end) return 'VERIFIED'
  if (docAcceptedKey && docAcceptedKey >= start && docAcceptedKey <= end) return 'DOC_ACCEPTED'
  return null
}

/** min(1, value ÷ target); 目标 ≤ 0 → 0 */
export function ratio(value, target) {
  const t = Number(target)
  if (!(t > 0)) return 0
  return Math.max(0, Math.min(1, Number(value || 0) / t))
}

/**
 * 逐级汇总: p = Σ(p_子 × w_子) ÷ Σ w_子, w = 拆解权重(没填的同一上级下均分剩下的, okr27Rules.effectiveRollupWeights)。
 * children: [{ progress, rollupWeight }](同一上级下的全部子 KR; 还没开始的子周期 progress 0)
 */
export function rollupProgress(children = []) {
  if (!children.length) return null
  const ws = effectiveRollupWeights(children)
  const wsum = ws.reduce((s, w) => s + w, 0)
  if (wsum <= 0) return children.reduce((s, c) => s + (Number(c.progress) || 0), 0) / children.length
  return children.reduce((s, c, i) => s + (Number(c.progress) || 0) * ws[i], 0) / wsum
}

// ---------------------------------------------------------------- 时间进度与颜色(5.4)

/** [start, end] 内的工作日(周一到周五, 扣 okr27.workdays 的节假日, 加调休上班日) */
export function workdaysBetween(start, end, config = { holidays: new Set(), workdays: new Set() }) {
  const out = []
  for (let k = start; k <= end; k = addDays(k, 1)) {
    if (config.workdays?.has(k) || (isWorkday(k) && !config.holidays?.has(k))) out.push(k)
  }
  return out
}

/** 时间进度 = 已过工作日(含今天)÷ 期内总工作日; 没开始 0, 过完 1 */
export function timeProgress(start, end, today, config) {
  if (today < start) return 0
  if (today > end) return 1
  const all = workdaysBetween(start, end, config)
  if (!all.length) return 1
  return r4(all.filter(k => k <= today).length / all.length)
}

/** p ≥ 时间进度 → green; 落后 0–20 个百分点 → yellow; > 20 → red */
export function paceTone(progress, time) {
  if (progress == null || time == null) return null
  const gap = Number(time) - Number(progress)
  if (gap <= 1e-9) return 'green'
  if (gap <= LAG_YELLOW + 1e-9) return 'yellow'
  return 'red'
}

// ---------------------------------------------------------------- 结算时刻

/** 上海某日 hh:00 的 UTC 时刻 */
export const shanghaiAt = (key, hour) => new Date(Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10), hour - 8))

/** 月 / 季 / 年: 期末所在月的次月 5 日 02:00(上海)。2027-01 → 2027-02-05 02:00; 2027 年 → 2028-01-05 02:00 */
export function periodSettleAt(endKey) {
  let y = +endKey.slice(0, 4)
  let m = +endKey.slice(5, 7) + 1
  if (m > 12) { m = 1; y += 1 }
  return shanghaiAt(`${y}-${String(m).padStart(2, '0')}-${String(SETTLE_DAY).padStart(2, '0')}`, SETTLE_HOUR)
}

/** 周: 下周一 02:00(上海) */
export function weekSettleAt(endKey) {
  return shanghaiAt(addDays(endKey, 1), SETTLE_HOUR)
}
