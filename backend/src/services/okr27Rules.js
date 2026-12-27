// OKR 2.0(2027, 代号 okr27)的纯规则: 四层周期计算、年 / 季 / 月目标校验、自动 KR 类型。不碰数据库, 单测直接覆盖。
// 口径见 docs/需求-OKR-2027-v2.md 5.1 / 5.5 / OKR-01~05。
//
// 老板 2026-12-26 已拍板(写在这里, 改口径先改需求文档):
//   Q2 周规划提交即生效、无需主管确认(0.8.10 周规划用); 年度目标仍需主管确认(本单)
//   Q6 年度目标截止未提交 → 主管可代填, 记操作人(沿用 OKR 2.0 代管 targetUserId)
//   Q1 价值折算 Q1 不折算(本单不涉及)
//   Q3 未归属工时只提示不拦; Q4 验收功能数只算负责人(0.8.10 / P0-b 用)
//
// 日期一律用上海日期的 'YYYY-MM-DD' 字符串; 库里 @db.Date 存 UTC 0 点。
import {
  OkrRuleError, weeksInYear, shanghaiDateKey, weightsSumOk, equalWeights, checkKrStatus,
  normalizeMilestones, milestonesWithDone, METRIC_TYPES
} from './okrRules.js'

const DAY_MS = 24 * 60 * 60 * 1000

export const PERIOD_TYPES = ['YEAR', 'QUARTER', 'MONTH', 'WEEK']
export const GOAL_LEVELS = ['YEAR', 'QUARTER', 'MONTH']
export const GOAL_STATES = ['DRAFT', 'SUBMITTED', 'CONFIRMED', 'LOCKED']
/** 年度目标「已提交」(季度目标的前置): 提交过且没退回草稿 */
export const YEAR_READY_STATES = ['SUBMITTED', 'CONFIRMED', 'LOCKED']

// OKR-05: 两种自动类型, 当前值只能由系统写(P0-b 自动计算); 旧四种照旧人填
export const AUTO_METRIC_TYPES = ['AUTO_HOURS', 'AUTO_FEATURES']
export const GOAL_METRIC_TYPES = [...METRIC_TYPES, ...AUTO_METRIC_TYPES]
export const isAutoMetric = t => AUTO_METRIC_TYPES.includes(t)

// 数量约束: 年度 1–3 个 O、每个 O 2–5 个 KR(5.1); 季 / 月文档没给, 取宽松上限
export const YEAR_O_RANGE = [1, 3]
export const YEAR_KR_RANGE = [2, 5]
export const SUB_MAX_OBJECTIVES = 5
export const SUB_MAX_KRS = 10
/** 季度 KR 目标值默认 = 年度 ÷ 4, 月度 = 季度 ÷ 3 */
export const SPLIT_DIVISOR = { QUARTER: 4, MONTH: 3 }
/** 季度提前 7 天开放编辑; 下月从当月倒数第 5 个工作日开放 */
export const QUARTER_OPEN_DAYS_BEFORE = 7
export const MONTH_OPEN_LAST_WORKDAYS = 5
export const REASON_RANGE = [4, 200]

// 错误码区间 8400–8449(文档 6.4)。name 随响应一起返回(error 字段), 前端 / 测试按它认
export const ERR = Object.freeze({
  BAD_REQUEST: { code: 8400, status: 400 },
  YEAR_REQUIRED: { code: 8401, status: 422 },
  QUARTER_REQUIRED: { code: 8402, status: 422 },
  PARENT_KR_REQUIRED: { code: 8403, status: 422 },
  GOAL_INVALID: { code: 8404, status: 422 },
  GOAL_LOCKED: { code: 8405, status: 409 },
  GOAL_FORBIDDEN: { code: 8406, status: 403 },
  GOAL_STATE: { code: 8407, status: 409 },
  PERIOD_NOT_FOUND: { code: 8408, status: 404 },
  PARENT_KR_INVALID: { code: 8409, status: 422 },
  PERIOD_NOT_OPEN: { code: 8414, status: 422 },
  REASON_REQUIRED: { code: 8415, status: 422 },
  GOAL_IN_USE: { code: 8416, status: 409 },
  AUTO_KR_READONLY: { code: 8420, status: 400 },
  GOAL_KR_NOT_WEEKLY: { code: 8421, status: 409 },
  PERIOD_YEAR_INVALID: { code: 8422, status: 422 },
  // 0.8.10 周时间规划(OKR-06 / 07 / 08 / 09)与新旧切换(OKR-16); 8410–8413 / 8430 / 8431 是文档 6.4 定好的
  PLAN_OVER_CAPACITY: { code: 8410, status: 422 },
  UNASSIGNED_REASON_REQUIRED: { code: 8411, status: 422 },
  ITEM_DUPLICATED: { code: 8412, status: 409 },
  PLAN_SETTLED: { code: 8413, status: 409 },
  PLAN_INVALID: { code: 8417, status: 422 },
  AVAILABLE_REASON_REQUIRED: { code: 8418, status: 422 },
  ITEM_TARGET_REQUIRED: { code: 8419, status: 422 },
  KR_NOT_LINKABLE: { code: 8423, status: 422 },
  PLAN_WEEK_CLOSED: { code: 8424, status: 409 },
  PLAN_FORBIDDEN: { code: 8425, status: 403 },
  PLAN_NOT_AVAILABLE: { code: 8426, status: 422 },
  ITEM_INVALID: { code: 8427, status: 422 },
  ARCHIVED: { code: 8430, status: 409 },
  WEEKLY_OKR_RETIRED: { code: 8431, status: 410 },
  // 0.8.13 团队向下看(OKR-15)与催交
  TEAM_FORBIDDEN: { code: 8432, status: 403 },
  REMIND_TOO_SOON: { code: 8433, status: 429 },
  REMIND_NOT_NEEDED: { code: 8434, status: 409 },
  // 0.8.14 P1-a: 复核 / 备注(OKR-17)、计划变更留痕(OKR-18)、周结算卡(OKR-19)
  REVIEW_INVALID: { code: 8435, status: 422 },
  KR_FORBIDDEN: { code: 8436, status: 403 },
  NOTE_INVALID: { code: 8437, status: 422 },
  CHANGE_REASON_REQUIRED: { code: 8438, status: 422 },
  PLAN_AUDIT_FORBIDDEN: { code: 8439, status: 403 },
  WEEK_NOT_STARTED: { code: 8440, status: 409 },
  // 0.8.15 P1-b: 对齐(OKR-21)、导出(OKR-22)
  ALIGN_INVALID: { code: 8441, status: 422 },
  ALIGN_FORBIDDEN: { code: 8442, status: 403 },
  ALIGN_GOAL_INVALID: { code: 8443, status: 422 },
  ALIGN_IN_USE: { code: 8444, status: 409 },
  EXPORT_FORBIDDEN: { code: 8445, status: 403 },
  EXPORT_INVALID: { code: 8446, status: 400 },
  // 0.8.16 P2: 价值折算(OKR-23)、模板(OKR-24)。区间只剩 8447–8449: 模板不存在共用 8449(状态 404)
  VALUE_FORBIDDEN: { code: 8447, status: 403 },
  TEMPLATE_FORBIDDEN: { code: 8448, status: 403 },
  TEMPLATE_INVALID: { code: 8449, status: 422 },
  TEMPLATE_NOT_FOUND: { code: 8449, status: 404 },
  // 0.8.17: 价值月结快照。8400–8449 已用完, 顺延 8450
  VALUE_NOT_SETTLED: { code: 8450, status: 409 }
})

export class Okr27Error extends OkrRuleError {
  constructor(name, message, data) {
    const e = ERR[name] || ERR.BAD_REQUEST
    super(message, { status: e.status, code: e.code, data })
    this.errName = name
  }
}

export const AUTO_KR_READONLY_MSG = '自动类型 KR 的当前值由系统计算，不能手填'

// ---------------------------------------------------------------- 日期

const pad2 = n => String(n).padStart(2, '0')
export const dateKey = d => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
/** 'YYYY-MM-DD' → UTC 0 点(@db.Date 存这个) */
export const keyToDate = k => new Date(`${k}T00:00:00.000Z`)
export const addDays = (k, n) => dateKey(new Date(keyToDate(k).getTime() + n * DAY_MS))
export const dbDateKey = v => (v ? dateKey(new Date(v)) : null)

/** 周一到周五算工作日(节假日 / 调休配置 okr27.workdays 留给 0.8.10 周规划) */
export function isWorkday(k) {
  const dow = keyToDate(k).getUTCDay()
  return dow >= 1 && dow <= 5
}

/** 某月倒数第 n 个工作日 */
export function lastNthWorkday(year, month, n) {
  let k = dateKey(new Date(Date.UTC(year, month, 0))) // month 是 1-12, Date.UTC(year, month, 0) = 当月最后一天
  let left = n
  for (;;) {
    if (isWorkday(k)) {
      left -= 1
      if (left === 0) return k
    }
    k = addDays(k, -1)
  }
}

export const quarterOfMonth = m => Math.floor((m - 1) / 3) + 1

// ---------------------------------------------------------------- 周期

/** 周期的人读 key: 2027 / 2027-Q1 / 2027-01 / 2027-W01 */
export function periodKey({ type, year, seq }) {
  if (type === 'YEAR') return String(year)
  if (type === 'QUARTER') return `${year}-Q${seq}`
  if (type === 'MONTH') return `${year}-${pad2(seq)}`
  return `${year}-W${pad2(seq)}`
}

/** 解析 key → { type, year, seq }; 不合法 null。type 给定时只认该层 */
export function parsePeriodKey(raw, type) {
  const s = String(raw ?? '').trim().toUpperCase()
  let m
  let out = null
  if ((m = /^(\d{4})$/.exec(s))) out = { type: 'YEAR', year: +m[1], seq: 1 }
  else if ((m = /^(\d{4})-?Q([1-4])$/.exec(s))) out = { type: 'QUARTER', year: +m[1], seq: +m[2] }
  else if ((m = /^(\d{4})-?M?(\d{1,2})$/.exec(s)) && +m[2] >= 1 && +m[2] <= 12) out = { type: 'MONTH', year: +m[1], seq: +m[2] }
  else if ((m = /^(\d{4})-?W(\d{1,2})$/.exec(s))) out = { type: 'WEEK', year: +m[1], seq: +m[2] }
  if (!out || out.year < 2000 || out.year > 2999) return null
  if (out.type === 'WEEK' && (out.seq < 1 || out.seq > weeksInYear(out.year))) return null
  if (type && out.type !== type) return null
  return out
}

/** ISO 周 → 周一 / 周日的日期 key */
export function isoWeekDates(year, weekNo) {
  const jan4 = Date.UTC(year, 0, 4)
  const dow = new Date(jan4).getUTCDay() || 7
  const monday = jan4 - (dow - 1) * DAY_MS + (weekNo - 1) * 7 * DAY_MS
  return { start: dateKey(new Date(monday)), end: dateKey(new Date(monday + 6 * DAY_MS)), thursday: dateKey(new Date(monday + 3 * DAY_MS)) }
}

/**
 * 一年的全部周期(OKR-01): 年 1、季 4、月 12、周 52 或 53。
 * 周按 ISO 年取(2027-W01 = 01-04 ~ 01-10, W52 = 12-27 ~ 2028-01-02); 归属月 = 周四所在月(5.5)。
 * parentKey 指向上级周期的 key(季 → 年, 月 → 季, 周 → 归属月)
 */
export function buildYearPeriods(year) {
  const out = [{ type: 'YEAR', year, seq: 1, start: `${year}-01-01`, end: `${year}-12-31`, parentKey: null, monthOfWeek: null }]
  for (let q = 1; q <= 4; q++) {
    const m0 = (q - 1) * 3 + 1
    out.push({
      type: 'QUARTER', year, seq: q, start: `${year}-${pad2(m0)}-01`,
      end: dateKey(new Date(Date.UTC(year, m0 + 2, 0))), parentKey: String(year), monthOfWeek: null
    })
  }
  for (let m = 1; m <= 12; m++) {
    out.push({
      type: 'MONTH', year, seq: m, start: `${year}-${pad2(m)}-01`,
      end: dateKey(new Date(Date.UTC(year, m, 0))), parentKey: `${year}-Q${quarterOfMonth(m)}`, monthOfWeek: null
    })
  }
  const n = weeksInYear(year)
  for (let w = 1; w <= n; w++) {
    const { start, end, thursday } = isoWeekDates(year, w)
    const month = Number(thursday.slice(5, 7))
    out.push({ type: 'WEEK', year, seq: w, start, end, parentKey: `${year}-${pad2(month)}`, monthOfWeek: month })
  }
  return out
}

export function expectedCounts(year) {
  return { YEAR: 1, QUARTER: 4, MONTH: 12, WEEK: weeksInYear(year) }
}

/** 周期此刻的状态: 结算过 SETTLED; 没开始 UPCOMING; 进行中 OPEN; 过完等结算 SETTLING */
export function periodStatus(p, today = shanghaiDateKey()) {
  if (p.settledAt) return 'SETTLED'
  const start = typeof p.start === 'string' ? p.start : dbDateKey(p.startDate)
  const end = typeof p.end === 'string' ? p.end : dbDateKey(p.endDate)
  if (today < start) return 'UPCOMING'
  if (today <= end) return 'OPEN'
  return 'SETTLING'
}

/**
 * 季 / 月目标从哪天起能编辑(OKR-03 / 04): 季度开始前 7 天; 下月从当月倒数第 5 个工作日。年度不限(返回 null)
 */
export function openDateOf(level, { year, seq, start }) {
  if (level === 'QUARTER') return addDays(start, -QUARTER_OPEN_DAYS_BEFORE)
  if (level === 'MONTH') {
    const py = seq === 1 ? year - 1 : year
    const pm = seq === 1 ? 12 : seq - 1
    return lastNthWorkday(py, pm, MONTH_OPEN_LAST_WORKDAYS)
  }
  return null
}

/**
 * 「下月还没有月度 KR」提示窗口: 今天落在当月最后 5 个工作日内 → 返回下月的 { year, seq }, 否则 null
 */
export function nextMonthHintWindow(today = shanghaiDateKey()) {
  const y = Number(today.slice(0, 4))
  const m = Number(today.slice(5, 7))
  if (today < lastNthWorkday(y, m, MONTH_OPEN_LAST_WORKDAYS)) return null
  return m === 12 ? { year: y + 1, seq: 1 } : { year: y, seq: m + 1 }
}

// ---------------------------------------------------------------- 校验

const round2 = n => Math.round(n * 100) / 100
/** 90 → "90", 99.5 → "99.5"(提示文案里的数字) */
export const fmtNum = n => String(round2(Number(n) || 0))

function num(v) {
  if (v === undefined || v === null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : NaN
}

const idOf = v => (v != null && v !== '' ? String(v) : null)
const LEVEL_LABEL = { YEAR: '年度', QUARTER: '季度', MONTH: '月度' }
const PARENT_LABEL = { QUARTER: '年度', MONTH: '季度' }

/** 季 / 月 KR 的默认目标值: 上级 ÷ 4 / ÷ 3; 百分比沿用上级; 是否型 1; 阶段型取整且至少 1 */
export function defaultChildTarget(parent, level) {
  const div = SPLIT_DIVISOR[level]
  if (!parent || !div) return null
  const t = Number(parent.targetValue)
  if (parent.metricType === 'BINARY') return 1
  if (!Number.isFinite(t)) return null
  if (parent.metricType === 'PERCENT') return t
  if (parent.metricType === 'MILESTONE') return Math.max(1, Math.round(t / div))
  return round2(t / div)
}

/**
 * 同一上级下各子 KR 的生效拆解权重: 填了的照填, 没填的均分剩下的(剩下 < 0 按 0)。返回与入参同序的数组
 */
export function effectiveRollupWeights(list) {
  const explicit = list.map(k => num(k.rollupWeight))
  const fixed = explicit.filter(w => w != null && !Number.isNaN(w)).reduce((s, w) => s + w, 0)
  const blanks = explicit.filter(w => w == null || Number.isNaN(w)).length
  const share = blanks ? Math.max(0, 100 - fixed) / blanks : 0
  return explicit.map(w => (w == null || Number.isNaN(w) ? round2(share) : w))
}

/**
 * 规整一份年 / 季 / 月目标(整份覆盖)。
 * 输入: [{ id?, title, description?, weight?, parentObjectiveId?, keyResults: [{ id?, title, metricType?, unit?, targetValue?, currentValue?, weight?, parentKrId?, rollupWeight?, milestones? }] }]
 * opts.strict: 年度提交(及已提交后的保存)按硬约束校验; 季 / 月每次保存都按硬约束。
 * opts.parentKrs: Map<krId, 上级 KR>(季 / 月): 缺的标题 / 类型 / 单位 / 目标值从上级带(目标值 = 上级 ÷ 4 / ÷ 3)。
 * 返回 { objectives, errors }: errors = [{ name, path, message }], 按出现顺序; 调用方抛第一条(message 用文档原文)。
 * 季 / 月的「KR 没挂上级」单独成一类(PARENT_KR_REQUIRED), 有就只报它
 */
export function normalizeGoals(level, input, { strict = false, parentKrs = new Map() } = {}) {
  if (!GOAL_LEVELS.includes(level)) throw new Okr27Error('BAD_REQUEST', 'level 只能是 YEAR / QUARTER / MONTH')
  if (!Array.isArray(input)) throw new Okr27Error('BAD_REQUEST', 'objectives 必须是数组')
  const errors = []
  const err = (name, path, message) => errors.push({ name, path, message })
  const year = level === 'YEAR'
  const strictNow = year ? strict : true

  if (!year) {
    // 先只看「挂没挂上级」: 有没挂的就只报这一类(PARENT_KR_REQUIRED)
    input.forEach((o, i) => (Array.isArray(o?.keyResults) ? o.keyResults : []).forEach((k, j) => {
      if (!idOf(k?.parentKrId)) {
        const t = String(k?.title ?? '').trim() || `第 ${j + 1} 条`
        err('PARENT_KR_REQUIRED', `o.${i}.kr.${j}.parentKrId`, `${LEVEL_LABEL[level]} KR「${t}」要挂一条上级${PARENT_LABEL[level]} KR`)
      }
    }))
    if (errors.length) return { objectives: [], errors }
  }

  const n = input.length
  if (year) {
    if (strictNow && n < YEAR_O_RANGE[0]) err('GOAL_INVALID', 'objectives', `年度 O 至少 ${YEAR_O_RANGE[0]} 个`)
    if (n > YEAR_O_RANGE[1]) err('GOAL_INVALID', 'objectives', `年度 O 最多 ${YEAR_O_RANGE[1]} 个`)
  } else if (n > SUB_MAX_OBJECTIVES) {
    err('GOAL_INVALID', 'objectives', `${LEVEL_LABEL[level]} O 最多 ${SUB_MAX_OBJECTIVES} 个`)
  }

  const out = input.map((o, i) => {
    const op = `o.${i}`
    if (!o || typeof o !== 'object') { err('GOAL_INVALID', op, `第 ${i + 1} 个 O 格式不对`); return null }
    const title = String(o.title ?? '').trim()
    const label = title || `第 ${i + 1} 个 O`
    if (!title) err('GOAL_INVALID', `${op}.title`, `第 ${i + 1} 个 O 没有标题`)
    else if (title.length > 200) err('GOAL_INVALID', `${op}.title`, `第 ${i + 1} 个 O 标题超过 200 字`)
    const krsIn = Array.isArray(o.keyResults) ? o.keyResults : []
    if (year) {
      const [lo, hi] = YEAR_KR_RANGE
      if ((strictNow && krsIn.length < lo) || krsIn.length > hi) {
        err('GOAL_INVALID', `${op}.krs`, `“${label}”的 KR 需要 ${lo}–${hi} 个，当前 ${krsIn.length} 个`)
      }
    } else {
      if (!krsIn.length) err('GOAL_INVALID', `${op}.krs`, `“${label}”至少要有 1 个 KR`)
      if (krsIn.length > SUB_MAX_KRS) err('GOAL_INVALID', `${op}.krs`, `“${label}”的 KR 最多 ${SUB_MAX_KRS} 个`)
    }

    const krs = krsIn.map((k0, j) => {
      const kp = `${op}.kr.${j}`
      if (!k0 || typeof k0 !== 'object') { err('GOAL_INVALID', kp, `“${label}”第 ${j + 1} 条 KR 格式不对`); return null }
      const parentKrId = year ? null : idOf(k0.parentKrId)
      const parent = parentKrId ? parentKrs.get(parentKrId) : null
      // 季 / 月: 没填的从上级带(标题 / 类型 / 单位 / 目标值)
      const k = { ...k0 }
      if (parent) {
        if (!String(k.title ?? '').trim()) k.title = parent.title
        if (k.metricType == null || k.metricType === '') k.metricType = parent.metricType
        if (k.unit === undefined) k.unit = parent.unit
        if (k.targetValue == null || k.targetValue === '') k.targetValue = defaultChildTarget(parent, level)
      }
      const krTitle = String(k.title ?? '').trim()
      const kl = krTitle || `第 ${j + 1} 条 KR`
      if (!krTitle) err('GOAL_INVALID', `${kp}.title`, `“${label}”第 ${j + 1} 条 KR 没有内容`)
      else if (krTitle.length > 200) err('GOAL_INVALID', `${kp}.title`, `“${label}”第 ${j + 1} 条 KR 超过 200 字`)
      const metricType = k.metricType ?? 'NUMBER'
      if (!GOAL_METRIC_TYPES.includes(metricType)) {
        err('GOAL_INVALID', `${kp}.metricType`, `KR 类型不合法: ${metricType}`)
        return null
      }
      let targetValue = num(k.targetValue)
      let currentValue = num(k.currentValue)
      if (Number.isNaN(targetValue)) { err('GOAL_INVALID', `${kp}.targetValue`, `“${kl}”的目标值不是数字`); targetValue = null }
      if (Number.isNaN(currentValue)) { err('GOAL_INVALID', `${kp}.currentValue`, `“${kl}”的当前值不是数字`); currentValue = null }
      if (metricType === 'BINARY') targetValue = 1
      else if (metricType === 'PERCENT' && targetValue === null) targetValue = 100
      // KR 必须量化: 有类型和目标值(> 0); 自动类型同样必填 > 0(OKR-05)。年度草稿可以先空着
      const needTarget = strictNow || isAutoMetric(metricType)
      if (metricType !== 'BINARY' && targetValue !== null && !(targetValue > 0)) {
        err('GOAL_INVALID', `${kp}.targetValue`, `“${kl}”的目标值要大于 0`)
      } else if (metricType !== 'BINARY' && targetValue === null && needTarget) {
        err('GOAL_INVALID', `${kp}.targetValue`, `“${kl}”的目标值要大于 0`)
      }
      let milestones = null
      if (metricType === 'MILESTONE') {
        try {
          const ms = normalizeMilestones(k.milestones, krTitle)
          if (ms && ms.length) targetValue = ms.length
          if (targetValue !== null && (!Number.isInteger(targetValue) || targetValue < 1)) {
            err('GOAL_INVALID', `${kp}.targetValue`, `“${kl}”是阶段型 KR，阶段数要是 ≥1 的整数`)
          }
          if (ms) milestones = milestonesWithDone(ms, Math.max(0, Math.min(ms.length, currentValue ?? 0)))
        } catch (e) {
          err('GOAL_INVALID', `${kp}.milestones`, e.message)
        }
      }
      const weight = num(k.weight)
      const rollupWeight = num(k.rollupWeight)
      if (Number.isNaN(weight) || (weight != null && weight < 0)) err('GOAL_INVALID', `${kp}.weight`, `“${kl}”的权重要是非负数`)
      if (Number.isNaN(rollupWeight) || (rollupWeight != null && (rollupWeight < 0 || rollupWeight > 100))) {
        err('GOAL_INVALID', `${kp}.rollupWeight`, `“${kl}”的拆解权重要在 0–100 之间`)
      }
      let status = null
      try { status = checkKrStatus(metricType === 'BINARY' ? 'BINARY' : 'NUMBER', k.status) } catch (e) { err('GOAL_INVALID', `${kp}.status`, e.message) }
      return {
        id: idOf(k.id), title: krTitle, metricType,
        unit: k.unit ? String(k.unit).slice(0, 20) : null,
        targetValue, currentValue, weight: Number.isNaN(weight) ? null : weight,
        status: status ?? (metricType === 'BINARY' ? null : 'ON_TRACK'),
        parentKrId, rollupWeight: Number.isNaN(rollupWeight) ? null : rollupWeight,
        milestones
      }
    }).filter(Boolean)

    // KR 权重: 全空均分; 合计要 100
    if (krs.length && krs.every(k => k.weight == null)) equalWeights(krs.length).forEach((w, j) => { krs[j].weight = w })
    else krs.forEach((k) => { if (k.weight == null) k.weight = 0 })
    if (strictNow && krs.length && !weightsSumOk(krs.map(k => k.weight))) {
      err('GOAL_INVALID', `${op}.krWeights`, `“${label}”的 KR 权重合计 ${fmtNum(krs.reduce((s, k) => s + k.weight, 0))}，要等于 100`)
    }
    const w = num(o.weight)
    if (Number.isNaN(w) || (w != null && w < 0)) err('GOAL_INVALID', `${op}.weight`, `“${label}”的权重要是非负数`)
    return {
      id: idOf(o.id), title, description: o.description ? String(o.description).slice(0, 5000) : null,
      weight: Number.isNaN(w) ? null : w,
      parentObjectiveId: year ? null : idOf(o.parentObjectiveId),
      keyResults: krs.map((k, j) => ({ ...k, seq: j + 1 }))
    }
  }).filter(Boolean)

  if (out.length && out.every(o => o.weight == null)) equalWeights(out.length).forEach((w, i) => { out[i].weight = w })
  else out.forEach((o) => { if (o.weight == null) o.weight = 0 })
  if (strictNow && out.length && !weightsSumOk(out.map(o => o.weight))) {
    err('GOAL_INVALID', 'oWeights', `O 权重合计 ${fmtNum(out.reduce((s, o) => s + o.weight, 0))}，要等于 100`)
  }
  return { objectives: out.map((o, i) => ({ ...o, seq: i + 1 })), errors }
}

/** 抛出规整结果里的第一类错误(message 用第一条, data.errors 带全部字段级错误给前端标红) */
export function throwGoalErrors(errors) {
  if (!errors.length) return
  const name = errors[0].name
  const same = errors.filter(e => e.name === name)
  throw new Okr27Error(name, errors[0].message, { errors: errors.map(({ path, message, name: n }) => ({ path, message, error: n })), count: same.length })
}

export function checkReason(raw) {
  const s = String(raw ?? '').trim()
  const [lo, hi] = REASON_RANGE
  if (s.length < lo || s.length > hi) return null
  return s
}

// ---------------------------------------------------------------- 年度自动锁定(5.1, 0.8.13)

export const YEAR_LOCK_KEY = 'okr27.yearLockDate'
export const YEAR_LOCK_DEFAULT_MD = '01-15'
export const CONFIRM_LOCK_DAYS = 7
export const LOCK_REMIND_DAYS = 3
const DAY = 24 * 3600 * 1000

/**
 * 某年年度目标的锁定日(这一天 24:00 之后锁)。app_settings okr27.yearLockDate = 'YYYY-MM-DD':
 * 落在 1–6 月的算当年的, 落在 7–12 月的算下一年的(提前锁: 设成 2026-12-25 = 2027 年度目标 12-25 24:00 锁);
 * 没配 / 坏值 / 不是这一年的 → 默认 Y-01-15
 */
export function yearLockDateOf(year, raw) {
  const v = typeof raw === 'string' ? raw.trim().replace(/^"|"$/g, '') : ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(keyToDate(v).getTime()) && dateKey(keyToDate(v)) === v) {
    const y = Number(v.slice(0, 4))
    const owner = Number(v.slice(5, 7)) >= 7 ? y + 1 : y
    if (owner === Number(year)) return v
  }
  return `${year}-${YEAR_LOCK_DEFAULT_MD}`
}

/** 'YYYY-MM-DD' 这一天 24:00(上海)= 次日 00:00 +08:00 */
export function endOfDayShanghai(key) {
  return new Date(`${addDays(key, 1)}T00:00:00+08:00`)
}

/**
 * 年度目标该什么时候自动锁(两者先到): ① 锁定日 24:00; ② 主管确认(CONFIRMED)满 7 天。
 * 返回 { dueAt, reason: 'LOCK_DATE' | 'CONFIRMED_7D', remindAt(提前 3 天) }; 不是 SUBMITTED / CONFIRMED → null
 */
export function yearLockDue({ status, confirmedAt = null }, lockDate) {
  if (!['SUBMITTED', 'CONFIRMED'].includes(status)) return null
  const byDate = endOfDayShanghai(lockDate)
  let dueAt = byDate
  let reason = 'LOCK_DATE'
  if (status === 'CONFIRMED' && confirmedAt) {
    const byConfirm = new Date(new Date(confirmedAt).getTime() + CONFIRM_LOCK_DAYS * DAY)
    if (byConfirm < byDate) { dueAt = byConfirm; reason = 'CONFIRMED_7D' }
  }
  return { dueAt, reason, remindAt: new Date(dueAt.getTime() - LOCK_REMIND_DAYS * DAY) }
}
