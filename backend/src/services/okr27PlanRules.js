// OKR 2.0(okr27)周时间规划的纯规则(OKR-06 / 08 / 09)与新旧切换判定(OKR-16)。不碰数据库, 单测直接覆盖。
// 口径见 docs/需求-OKR-2027-v2.md 5.3 / 5.5 / 5.6 / OKR-06~09 / OKR-16。
//
// 老板 2026-12-26 已拍板: Q2 周规划提交即生效, 不要主管确认; Q3 未归属工时只提示不拦(提交接口不拦, 页面弹确认)。
// 日期一律用上海日期的 'YYYY-MM-DD' 字符串。
import { Okr27Error, addDays, isWorkday, fmtNum } from './okr27Rules.js'

export const ITEM_KINDS = ['TASK', 'REQ_DOC', 'CHORE']
export const ITEM_STATUSES = ['TODO', 'DOING', 'DONE']
export const PLAN_STATUSES = ['DRAFT', 'SUBMITTED', 'IN_PROGRESS', 'SETTLED']
// 事务类与工时的 work_category 一致(routes/fde/timesheets.js WORK_CATEGORIES)
export const WORK_CATEGORIES = ['MEETING', 'ROUTINE', 'OPS_SUPPORT', 'TRAINING']
export const CATEGORY_LABEL = { MEETING: '会议沟通', ROUTINE: '日常事务', OPS_SUPPORT: '运维支持', TRAINING: '学习培训' }
// 改可用工时的原因: 请假 / 出差 / 培训 / 其他(其他要写文字)
export const AVAILABLE_REASON_TYPES = ['LEAVE', 'TRIP', 'TRAINING', 'OTHER']
export const REASON_TYPE_LABEL = { LEAVE: '请假', TRIP: '出差', TRAINING: '培训', OTHER: '其他' }

export const HOURS_PER_DAY = 8
export const ITEM_HOURS_RANGE = [0.5, 40]
export const AVAILABLE_RANGE = [0, 168]
export const UNASSIGNED_REASON_RANGE = [4, 100]
export const EXPECTED_OUTPUT_MAX = 200
export const AVAILABLE_REASON_MAX = 200
export const MAX_ITEMS = 60

const round2 = n => Math.round(n * 100) / 100
const isHalfStep = n => Math.abs(n * 2 - Math.round(n * 2)) < 1e-9
const idOf = v => (v != null && v !== '' ? String(v) : null)

function num(v) {
  if (v === undefined || v === null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : NaN
}

// ---------------------------------------------------------------- 可用工时(OKR-06)

/**
 * 节假日 / 调休配置(app_settings okr27.workdays): { holidays: ['2027-02-11', ...], workdays: ['2027-02-07', ...] }。
 * 坏值按没配置处理
 */
export function parseWorkdayConfig(raw) {
  let v = raw
  if (typeof v === 'string') { try { v = JSON.parse(v) } catch { v = null } }
  const list = a => (Array.isArray(a) ? a.map(String).filter(s => /^\d{4}-\d{2}-\d{2}$/.test(s)) : [])
  return { holidays: new Set(list(v?.holidays)), workdays: new Set(list(v?.workdays)) }
}

/** 一周(周一 start 起 7 天)里的工作日: 周一到周五, 扣节假日, 加调休上班日 */
export function weekWorkdays(start, config = parseWorkdayConfig(null)) {
  const out = []
  for (let i = 0; i < 7; i++) {
    const k = addDays(start, i)
    if (config.workdays.has(k) || (isWorkday(k) && !config.holidays.has(k))) out.push(k)
  }
  return out
}

/** 默认可用工时 = 工作日数 × 8h(没配置节假日时 40h) */
export function defaultAvailableHours(start, config) {
  return weekWorkdays(start, config).length * HOURS_PER_DAY
}

// ---------------------------------------------------------------- 迟交(OKR-09 / 5.5)

/** 周一 24:00 之后提交算迟交(沿用 okrRules.submitDeadline); 新体系首周(firstWeek)不计迟交 */
export function isLateSubmit(weekStartAt, at = new Date(), { firstWeek = false } = {}) {
  if (firstWeek) return false
  return at.getTime() >= new Date(weekStartAt).getTime() + 24 * 3600 * 1000
}

/** 截止时刻: 周一 24:00; 首周放宽到周三 24:00(2027-W01 = 01-06 24:00, 文档 5.5) */
export function deadlineOf(weekStartAt, { firstWeek = false } = {}) {
  return new Date(new Date(weekStartAt).getTime() + (firstWeek ? 3 : 1) * 24 * 3600 * 1000)
}

// ---------------------------------------------------------------- 规整与校验

/**
 * 规整 PUT /time-plan 的请求体(整张替换)。只查格式(数字 / 步长 / 长度 / 类型), 不查库、不做提交校验。
 * 输入: { availableHours?, availableReasonType?, availableReason?, note?, items: [{ id?, kind, taskId?, requirementDocId?,
 *         workCategory?, krId?, plannedHours?, expectedOutput?, status?, statusSource?, unassignedReason? }] }
 * defaultHours: 本周默认可用工时(没传 availableHours 时用它; 和它不一样就要写原因)
 * 返回 { plan, errors }: errors = [{ name, path, message }]
 */
export function normalizeTimePlan(body, { defaultHours = 40 } = {}) {
  if (!body || typeof body !== 'object') throw new Okr27Error('BAD_REQUEST', '请求体要是对象')
  const errors = []
  const err = (name, path, message) => errors.push({ name, path, message })

  let availableHours = num(body.availableHours)
  if (availableHours === null) availableHours = defaultHours
  if (Number.isNaN(availableHours)) { err('PLAN_INVALID', 'availableHours', '可用工时不是数字'); availableHours = defaultHours }
  else if (availableHours < AVAILABLE_RANGE[0] || availableHours > AVAILABLE_RANGE[1] || !isHalfStep(availableHours)) {
    err('PLAN_INVALID', 'availableHours', `可用工时要在 ${AVAILABLE_RANGE[0]}–${AVAILABLE_RANGE[1]} 之间，且是 0.5 的倍数`)
  }
  const changed = Math.abs(availableHours - defaultHours) > 1e-9
  let reasonType = body.availableReasonType ? String(body.availableReasonType).toUpperCase() : null
  let reason = String(body.availableReason ?? '').trim() || null
  if (changed) {
    if (!reasonType || !AVAILABLE_REASON_TYPES.includes(reasonType)) {
      err('AVAILABLE_REASON_REQUIRED', 'availableReasonType', `可用工时改成了 ${fmtNum(availableHours)}h（默认 ${fmtNum(defaultHours)}h），要选原因：请假 / 出差 / 培训 / 其他`)
    } else if (reasonType === 'OTHER' && (!reason || reason.length < 2)) {
      err('AVAILABLE_REASON_REQUIRED', 'availableReason', '原因选了「其他」，要写清楚是什么原因')
    }
    if (reason && reason.length > AVAILABLE_REASON_MAX) err('PLAN_INVALID', 'availableReason', `可用工时原因最多 ${AVAILABLE_REASON_MAX} 字`)
  } else {
    // 用的是默认值: 原因清空
    reasonType = null
    reason = null
  }
  const note = body.note == null ? null : String(body.note).trim().slice(0, 500) || null

  const input = body.items
  if (!Array.isArray(input)) throw new Okr27Error('BAD_REQUEST', 'items 必须是数组')
  if (input.length > MAX_ITEMS) err('PLAN_INVALID', 'items', `一周最多 ${MAX_ITEMS} 条`)

  const items = input.map((r, i) => {
    const p = `items.${i}`
    if (!r || typeof r !== 'object') { err('PLAN_INVALID', p, `第 ${i + 1} 条格式不对`); return null }
    const kind = String(r.kind ?? '').toUpperCase()
    if (!ITEM_KINDS.includes(kind)) { err('PLAN_INVALID', `${p}.kind`, `第 ${i + 1} 条类型不对（功能 / 需求文档 / 事务类）`); return null }
    const taskId = kind === 'TASK' ? idOf(r.taskId) : null
    const requirementDocId = kind === 'REQ_DOC' ? idOf(r.requirementDocId) : null
    let workCategory = kind === 'CHORE' ? (r.workCategory ? String(r.workCategory).toUpperCase() : null) : null
    if (taskId && !/^\d+$/.test(taskId)) err('PLAN_INVALID', `${p}.taskId`, `第 ${i + 1} 条功能 id 不合法`)
    if (requirementDocId && !/^\d+$/.test(requirementDocId)) err('PLAN_INVALID', `${p}.requirementDocId`, `第 ${i + 1} 条需求文档 id 不合法`)
    if (kind === 'CHORE' && !WORK_CATEGORIES.includes(workCategory)) {
      err('PLAN_INVALID', `${p}.workCategory`, `第 ${i + 1} 条事务类要选分类：会议沟通 / 日常事务 / 运维支持 / 学习培训`)
      workCategory = null
    }
    let plannedHours = num(r.plannedHours)
    if (Number.isNaN(plannedHours)) { err('PLAN_INVALID', `${p}.plannedHours`, `第 ${i + 1} 条计划工时不是数字`); plannedHours = null }
    else if (plannedHours !== null && (plannedHours < ITEM_HOURS_RANGE[0] || plannedHours > ITEM_HOURS_RANGE[1] || !isHalfStep(plannedHours))) {
      err('PLAN_INVALID', `${p}.plannedHours`, `第 ${i + 1} 条计划工时要在 ${ITEM_HOURS_RANGE[0]}–${ITEM_HOURS_RANGE[1]} 之间，且是 0.5 的倍数`)
    }
    const expectedOutput = String(r.expectedOutput ?? '').trim() || null
    if (expectedOutput && expectedOutput.length > EXPECTED_OUTPUT_MAX) err('PLAN_INVALID', `${p}.expectedOutput`, `第 ${i + 1} 条预期产出最多 ${EXPECTED_OUTPUT_MAX} 字`)
    const krId = idOf(r.krId)
    if (krId && !/^\d+$/.test(krId)) err('PLAN_INVALID', `${p}.krId`, `第 ${i + 1} 条 KR id 不合法`)
    let unassignedReason = krId ? null : (String(r.unassignedReason ?? '').trim() || null)
    // 事务类默认是未归属, 说明默认填分类名
    if (!krId && !unassignedReason && kind === 'CHORE' && workCategory) unassignedReason = CATEGORY_LABEL[workCategory]
    if (unassignedReason && unassignedReason.length > UNASSIGNED_REASON_RANGE[1]) {
      err('UNASSIGNED_REASON_REQUIRED', `${p}.unassignedReason`, `第 ${i + 1} 条未归属说明最多 ${UNASSIGNED_REASON_RANGE[1]} 字`)
    }
    const manual = String(r.statusSource ?? '').toUpperCase() === 'MANUAL'
    const status = r.status ? String(r.status).toUpperCase() : null
    if (manual && !ITEM_STATUSES.includes(status)) err('PLAN_INVALID', `${p}.status`, `第 ${i + 1} 条状态只能是 待开始 / 进行中 / 完成`)
    // 0.8.13 OKR-10: 从上周带入的条目记来源(只记 id, 不查库)
    const carried = idOf(r.carriedFromItemId)
    return {
      id: idOf(r.id), seq: i + 1, kind, taskId, requirementDocId, workCategory, krId,
      carriedFromItemId: carried && /^\d+$/.test(carried) ? carried : null,
      plannedHours: plannedHours == null ? null : round2(plannedHours),
      expectedOutput: expectedOutput ? expectedOutput.slice(0, EXPECTED_OUTPUT_MAX) : null,
      unassignedReason: unassignedReason ? unassignedReason.slice(0, UNASSIGNED_REASON_RANGE[1]) : null,
      status: manual && ITEM_STATUSES.includes(status) ? status : null,
      statusSource: manual && ITEM_STATUSES.includes(status) ? 'MANUAL' : 'AUTO'
    }
  }).filter(Boolean)

  return {
    plan: { availableHours: round2(availableHours), availableReasonType: reasonType, availableReason: reason ? reason.slice(0, AVAILABLE_REASON_MAX) : null, note, items, availableChanged: changed },
    errors
  }
}

/** 同一张规划里重复的功能 / 整份文档: 返回 [{ path, kind, id }](只报第二次及以后出现的) */
export function duplicateItems(items = []) {
  const seen = new Set()
  const out = []
  items.forEach((it, i) => {
    const key = it.kind === 'TASK' && it.taskId ? `T${it.taskId}` : it.kind === 'REQ_DOC' && it.requirementDocId ? `D${it.requirementDocId}` : null
    if (!key) return
    if (seen.has(key)) out.push({ path: `items.${i}`, kind: it.kind, id: it.kind === 'TASK' ? it.taskId : it.requirementDocId })
    seen.add(key)
  })
  return out
}

/** 合计 / 剩余 / 未归属(条数、小时、占比) */
export function planSummary(items = [], availableHours = 0) {
  const planned = round2(items.reduce((s, it) => s + (Number(it.plannedHours) || 0), 0))
  const un = items.filter(it => !it.krId)
  const unassignedHours = round2(un.reduce((s, it) => s + (Number(it.plannedHours) || 0), 0))
  const avail = Number(availableHours) || 0
  return {
    plannedHours: planned, availableHours: round2(avail), remainingHours: round2(avail - planned),
    over: planned > avail + 1e-9, overHours: planned > avail ? round2(planned - avail) : 0,
    itemCount: items.length, unassignedCount: un.length, unassignedHours,
    unassignedRatio: planned > 0 ? round2(unassignedHours / planned) : 0
  }
}

/**
 * 提交校验(OKR-09), 按顺序: ① 每条都填了计划工时 → ② 合计 ≤ 可用工时(PLAN_OVER_CAPACITY, 带小时数)
 * → ③ 每条挂了功能或需求文档(事务类除外) → ④ 每条挂了 KR, 或写了 4–100 字说明的未归属。
 * 未归属本身不拦(Q3)。返回 errors(空 = 通过), 第一条的 name / message 就是接口返回的
 */
export function submitErrors(items = [], availableHours = 0) {
  const errors = []
  const err = (name, path, message, data) => errors.push({ name, path, message, ...(data ? { data } : {}) })
  if (!items.length) err('PLAN_INVALID', 'items', '规划里还没有条目，至少加 1 条再提交')
  items.forEach((it, i) => {
    if (it.plannedHours == null) err('PLAN_INVALID', `items.${i}.plannedHours`, `第 ${i + 1} 条还没填计划工时`)
  })
  if (errors.length) return errors
  const s = planSummary(items, availableHours)
  if (s.over) {
    err('PLAN_OVER_CAPACITY', 'availableHours', `计划 ${fmtNum(s.plannedHours)}h 超过本周可用 ${fmtNum(s.availableHours)}h，请减 ${fmtNum(s.overHours)}h 或调整可用工时`,
      { plannedHours: s.plannedHours, availableHours: s.availableHours, overHours: s.overHours })
    return errors
  }
  items.forEach((it, i) => {
    if ((it.kind === 'TASK' && !it.taskId) || (it.kind === 'REQ_DOC' && !it.requirementDocId)) {
      err('ITEM_TARGET_REQUIRED', `items.${i}`, `第 ${i + 1} 条没挂功能或需求文档（事务类除外）`)
    }
  })
  if (errors.length) return errors
  const [lo, hi] = UNASSIGNED_REASON_RANGE
  items.forEach((it, i) => {
    if (it.krId) return
    const n = (it.unassignedReason || '').length
    if (n < lo || n > hi) err('UNASSIGNED_REASON_REQUIRED', `items.${i}.unassignedReason`, `第 ${i + 1} 条没挂 KR，要标「未归属」并写 ${lo}–${hi} 字说明`)
  })
  return errors
}

/** 抛规整 / 提交校验的第一类错误(data.errors 带全部字段级错误给前端标红; 超工时另带小时数) */
export function throwPlanErrors(errors) {
  if (!errors.length) return
  const first = errors[0]
  throw new Okr27Error(first.name, first.message, {
    ...(first.data || {}),
    errors: errors.map(({ path, message, name }) => ({ path, message, error: name }))
  })
}

// ---------------------------------------------------------------- 条目状态(5.3)

/** AUTO 条目的状态: 功能 IN_PROGRESS → 进行中, DONE / VERIFIED → 完成; 需求文档已上线 / 已验收 → 完成; 事务类保持 */
export function autoItemStatus(item, { task = null, doc = null } = {}) {
  if (item.kind === 'TASK' && task) {
    if (['DONE', 'VERIFIED'].includes(task.status)) return 'DONE'
    if (task.status === 'IN_PROGRESS') return 'DOING'
    return 'TODO'
  }
  if (item.kind === 'REQ_DOC' && doc) {
    if (doc.execStatus === 'LAUNCHED' || doc.acceptedAt) return 'DONE'
    return 'TODO'
  }
  return item.status && ITEM_STATUSES.includes(item.status) ? item.status : 'TODO'
}

// ---------------------------------------------------------------- 复制上周未完成项(OKR-10, 0.8.13)

/**
 * 带入本周的计划工时 = 上周计划 − 上周实际, 按 0.5 取整(四舍五入), 最少 1h、最多 40h。
 * 上周没填计划工时 → 1h
 */
export function carryHours(planned, actual) {
  const p = Number(planned) || 0
  const a = Number(actual) || 0
  const left = Math.round((p - a) * 2) / 2
  return Math.min(ITEM_HOURS_RANGE[1], Math.max(1, left))
}

/**
 * 上周这一条要不要带入: 条目状态不是「完成」, 且挂的功能不是 DONE / VERIFIED(功能已删 / 文档已作废也不带)。
 * status = 条目现在的状态(MANUAL 用手填, AUTO 按功能 / 文档现在的状态算)
 * 返回 null = 带入; 否则是不带的原因 'ITEM_DONE' | 'TASK_DONE' | 'TASK_GONE' | 'DOC_GONE'
 */
export function carrySkipReason(item, { status, task = null, doc = null } = {}) {
  if (item.kind === 'TASK') {
    if (!task || task.deletedAt) return 'TASK_GONE'
    if (['DONE', 'VERIFIED'].includes(task.status)) return 'TASK_DONE'
  }
  if (item.kind === 'REQ_DOC' && (!doc || doc.deletedAt || doc.status === 'VOIDED')) return 'DOC_GONE'
  if (status === 'DONE') return 'ITEM_DONE'
  return null
}

// ---------------------------------------------------------------- 新旧切换(OKR-16)

/**
 * 周 OKR 的这一周在新体系下的状态(三态, 0.8.10a 起按需求 §5.5):
 *   整周都在 okr27.startDate 之前(周日 < startDate)→ 'ARCHIVED'(如 2026-W52 及以前, 写接口 409)
 *   周一不早于 startDate                         → 'RETIRED'(2027-W01 起周 OKR 停用, 写接口 410)
 *   跨过起始日的那一周(2026-W53: 12-28 ~ 01-03)  → null(属于 2026 年, 照旧按旧的周 OKR 可写, 新体系时间规划不开)
 *   startDate 为 'off'(回滚开关)或这一年在 bypassYears 里 → null(照旧可写)
 * bypassYears 只给测试后端用(环境变量 OKR27_SWITCH_BYPASS_YEARS), 生产不设
 */
export function weeklySwitchState(weekStartKey, { startDate, enabled = true, year = null, bypassYears = null } = {}) {
  if (!enabled || !startDate) return null
  if (year != null && bypassYears && bypassYears.has(Number(year))) return null
  if (weekStartKey >= startDate) return 'RETIRED'
  if (addDays(weekStartKey, 6) < startDate) return 'ARCHIVED'
  return null // 桥接周
}

/** 跨过新体系起始日的那一周(周一早于起始日、周日不早于): 旧周 OKR 照旧可写, 时间规划不开 */
export function isBridgeWeek(weekStartKey, startDate) {
  return !!startDate && weekStartKey < startDate && addDays(weekStartKey, 6) >= startDate
}

/** '2000-2025,2028-2999' → Set<year>; 坏段忽略 */
export function parseYearRanges(raw) {
  const out = new Set()
  for (const seg of String(raw || '').split(',')) {
    const m = /^\s*(\d{4})(?:\s*-\s*(\d{4}))?\s*$/.exec(seg)
    if (!m) continue
    const a = Number(m[1])
    const b = m[2] ? Number(m[2]) : a
    for (let y = Math.min(a, b); y <= Math.max(a, b); y++) out.add(y)
  }
  return out
}

export function switchMessage(state, startDate) {
  const y = Number(String(startDate || '2027').slice(0, 4))
  if (state === 'ARCHIVED') return `${y - 1} 年及以前的周 OKR 已归档，只读`
  if (state === 'RETIRED') return `${y} 年起周 OKR 停用，请提交时间规划`
  return null
}
