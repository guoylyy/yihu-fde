// 0.8.6 需求文档时间跨度(提出 / 开始 / 上线)的纯逻辑: 默认值 / 就地校验 / 跨度与逾期 / 列表排序 / 422 映射。
// 不依赖 Vue 与 DOM; 文案只给 i18n key(reqdocTime.*)。后端口径见 backend/src/services/requirementDocs.js(parseTimeline / timelineSummary / sortDocs)
// 日期一律 'YYYY-MM-DD'; 「今天」按北京时间(与 fmtTime / planLabel 同口径)

export const TIMELINE_FIELDS = ['proposedAt', 'startedAt', 'launchAt']
const DAY_MS = 86400e3
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})/

/** 北京时间的今天 'YYYY-MM-DD' */
export const todayStr = (now = new Date()) => new Date(now.getTime() + 8 * 3600e3).toISOString().slice(0, 10)

/** 'YYYY-MM-DD…' → UTC 毫秒; 空 / 非法 → null */
export function dayMs(v) {
  const m = DAY_RE.exec(String(v ?? ''))
  if (!m) return null
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return Number.isNaN(t) ? null : t
}
export const dayOnly = v => (dayMs(v) == null ? null : String(v).slice(0, 10))

/** b - a 的天数; 任一为空 → null */
export function daysBetween(a, b) {
  const x = dayMs(a); const y = dayMs(b)
  return x == null || y == null ? null : Math.round((y - x) / DAY_MS)
}

/** 新建弹窗的默认值: 提出 / 开始 = 今天, 上线留空(必须自己选) */
export const defaultTimeline = (now = new Date()) => ({ proposedAt: todayStr(now), startedAt: todayStr(now), launchAt: '' })

/**
 * 就地校验(与后端 422 同口径): 返回 { field: i18nKey }, 空对象 = 通过
 *   缺 → reqdocTime.err_required_<field>; 上线早于开始 → reqdocTime.err_launch_before_start
 */
export function validateTimeline(t = {}) {
  const errs = {}
  for (const f of TIMELINE_FIELDS) if (!dayOnly(t[f])) errs[f] = `reqdocTime.err_required_${f}`
  if (!errs.startedAt && !errs.launchAt && dayMs(t.launchAt) < dayMs(t.startedAt)) errs.launchAt = 'reqdocTime.err_launch_before_start'
  return errs
}

/** 弹窗里实时的「跨度 N 天」: 开始、上线都有且不倒挂才给数字, 否则 null */
export function liveSpan(t = {}) {
  const n = daysBetween(t.startedAt, t.launchAt)
  return n == null || n < 0 ? null : n
}

/**
 * 后端 422 TIMELINE_REQUIRED / TIMELINE_INVALID → { field: i18nKey }(弹窗把红字放到对应字段下); 别的错误返回 null
 */
export function timelineErrorsFromApi(err) {
  const body = err?.data
  if (!body || !['TIMELINE_REQUIRED', 'TIMELINE_INVALID'].includes(body.error)) return null
  const d = body.details || {}
  const errs = {}
  if (body.error === 'TIMELINE_REQUIRED') {
    for (const f of (Array.isArray(d.missing) ? d.missing : TIMELINE_FIELDS)) if (TIMELINE_FIELDS.includes(f)) errs[f] = `reqdocTime.err_required_${f}`
  } else if (d.reason === 'LAUNCH_BEFORE_START') {
    errs.launchAt = 'reqdocTime.err_launch_before_start'
  } else {
    for (const f of (Array.isArray(d.invalid) ? d.invalid : [])) if (TIMELINE_FIELDS.includes(f)) errs[f] = 'reqdocTime.err_format'
  }
  return Object.keys(errs).length ? errs : { launchAt: 'reqdocTime.err_format' }
}

/**
 * 一份文档的时间跨度摘要(列表 / 详情显示用; 与后端 timelineSummary 同口径, 按本机「今天」重算, 跨午夜也准):
 *   { proposedAt, startedAt, launchAt, filled, spanDays(开始→上线), phase: NOT_STARTED|IN_PROGRESS|OVERDUE|LAUNCHED|UNSET|null(已作废), overdueDays }
 * 0.8.8 逾期只看 已批准 且 未上线(execStatus≠LAUNCHED) 且 上线时间 < 今天; 已上线 → LAUNCHED(永不逾期)
 */
export function timelineOf(doc, now = new Date()) {
  const proposedAt = dayOnly(doc?.proposedAt)
  const startedAt = dayOnly(doc?.startedAt)
  const launchAt = dayOnly(doc?.launchAt)
  const today = todayStr(now)
  let phase = 'UNSET'
  let overdueDays = 0
  if (doc?.status === 'VOIDED' || doc?.voided) phase = null
  else if (doc?.execStatus === 'LAUNCHED') phase = 'LAUNCHED'
  else if (launchAt && today > launchAt && doc?.status === 'APPROVED') { phase = 'OVERDUE'; overdueDays = daysBetween(launchAt, today) }
  else if (startedAt && launchAt) phase = today < startedAt ? 'NOT_STARTED' : 'IN_PROGRESS'
  return { proposedAt, startedAt, launchAt, filled: !!(proposedAt && startedAt && launchAt), spanDays: daysBetween(startedAt, launchAt), phase, overdueDays }
}

/** 列表里的短日期: 离今天 300 天内写 MM-DD, 再远写全(避免跨年看错) */
export function shortDay(d, now = new Date()) {
  const s = dayOnly(d)
  if (!s) return ''
  return Math.abs(daysBetween(todayStr(now), s)) < 300 ? s.slice(5) : s
}

/**
 * 列表「时间跨度」一格: 开始→上线 · N 天; 缺开始或上线 → 「未填」(灰)
 *   → { filled, key, params }, 交给 $t
 */
export function spanCell(doc, now = new Date()) {
  const t = timelineOf(doc, now)
  if (!t.startedAt || !t.launchAt) return { filled: false, key: 'reqdocTime.unset', params: {} }
  return { filled: true, key: 'reqdocTime.span_cell', params: { from: shortDay(t.startedAt, now), to: shortDay(t.launchAt, now), n: t.spanDays } }
}

/** 阶段小标: 已逾期 N 天(红) / 进行中 / 未开始; 未填 / 已作废 / 已上线(执行状态那一格单独显示) → null */
export function phaseBadge(doc, now = new Date()) {
  const t = timelineOf(doc, now)
  if (t.phase === 'OVERDUE') return { key: 'reqdocTime.overdue', params: { n: t.overdueDays }, tone: 'danger' }
  if (t.phase === 'IN_PROGRESS') return { key: 'reqdocTime.in_progress', params: {}, tone: 'primary' }
  if (t.phase === 'NOT_STARTED') return { key: 'reqdocTime.not_started', params: {}, tone: 'info' }
  return null
}

// ---------------- 列表排序(进 URL query: sort=) ----------------
/** 默认「上线时间最近优先」; 没填日期的一律排最后, 同值按最近更新(与后端 sortDocs 同口径) */
export const LIST_SORTS = ['launchAt_asc', 'launchAt_desc', 'startedAt_desc', 'updatedAt_desc']
export const DEFAULT_SORT = 'launchAt_asc'
export const normalizeSort = s => (LIST_SORTS.includes(s) ? s : DEFAULT_SORT)

export function sortDocs(list, sort = DEFAULT_SORT) {
  const [field, dir] = normalizeSort(sort).split('_')
  const sign = dir === 'asc' ? 1 : -1
  const t = v => (v ? new Date(v).getTime() : null)
  const recent = (a, b) => (t(b.updatedAt) || 0) - (t(a.updatedAt) || 0) || (Number(b.id) - Number(a.id))
  return [...(list || [])].sort((a, b) => {
    if (field === 'updatedAt') return recent(a, b)
    const x = dayMs(a[field]); const y = dayMs(b[field])
    if (x == null && y == null) return recent(a, b)
    if (x == null) return 1
    if (y == null) return -1
    return (x - y) * sign || recent(a, b)
  })
}
