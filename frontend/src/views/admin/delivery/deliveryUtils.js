// 0.7.0 P1-c 交付三视图的纯逻辑: 区间 key(日 / ISO 周 / 月, 一律东八区) / 前后翻 / 标签 / 导出地址。
// 不依赖 Vue 与 DOM, node --test 直接测; 文案只给 i18n key, 由页面翻译。
// 口径与后端 backend/src/services/deliveryLog.js 一致(完成只认 delivery_log 的 COMPLETED, 不回算)

export const DELIVERY_TABS = ['today', 'week', 'month']

const TZ_MS = 8 * 3600e3
const DAY_MS = 24 * 3600e3
const pad = n => String(n).padStart(2, '0')

/** UTC 时刻 → 东八区 {y, m, d, dow(1=周一..7)} */
function cst(t) {
  const s = new Date(new Date(t).getTime() + TZ_MS)
  return { y: s.getUTCFullYear(), m: s.getUTCMonth() + 1, d: s.getUTCDate(), dow: s.getUTCDay() || 7 }
}

export function dayKey(now = new Date()) {
  const p = cst(now)
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`
}

function isoWeek(y, m, d) {
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7
  const thu = new Date(Date.UTC(y, m - 1, d) + (4 - dow) * DAY_MS)
  const year = thu.getUTCFullYear()
  return { year, week: Math.ceil(((thu - Date.UTC(year, 0, 1)) / DAY_MS + 1) / 7) }
}

export function weekKey(now = new Date()) {
  const p = cst(now)
  const { year, week } = isoWeek(p.y, p.m, p.d)
  return `${year}-W${pad(week)}`
}

export function monthKey(now = new Date()) {
  const p = cst(now)
  return `${p.y}-${pad(p.m)}`
}

/** ISO 周的周一(日历日, UTC 零点表示) */
function weekMonday(key) {
  const m = /^(\d{4})-W(\d{2})$/.exec(key || '')
  if (!m) return null
  const year = Number(m[1])
  const jan4 = Date.UTC(year, 0, 4)
  const dow = new Date(jan4).getUTCDay() || 7
  return new Date(jan4 - (dow - 1) * DAY_MS + (Number(m[2]) - 1) * 7 * DAY_MS)
}

/** 周 key → {from, to}(YYYY-MM-DD, 周一 ~ 周日) */
export function weekRange(key) {
  const mon = weekMonday(key)
  if (!mon) return null
  const sun = new Date(mon.getTime() + 6 * DAY_MS)
  return { from: mon.toISOString().slice(0, 10), to: sun.toISOString().slice(0, 10) }
}

/** 当前 tab 的 key 往前 / 往后翻 n 个单位 */
export function shiftKey(tab, key, n) {
  if (tab === 'today') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || '')
    if (!m) return key
    const t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]) + n * DAY_MS)
    return t.toISOString().slice(0, 10)
  }
  if (tab === 'week') {
    const mon = weekMonday(key)
    if (!mon) return key
    const t = new Date(mon.getTime() + n * 7 * DAY_MS)
    const { year, week } = isoWeek(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())
    return `${year}-W${pad(week)}`
  }
  const m = /^(\d{4})-(\d{2})$/.exec(key || '')
  if (!m) return key
  const idx = Number(m[1]) * 12 + Number(m[2]) - 1 + n
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`
}

export function currentKey(tab, now = new Date()) {
  return tab === 'today' ? dayKey(now) : tab === 'week' ? weekKey(now) : monthKey(now)
}

/** 合法 key 才用, 否则回当前 */
export function normalizeKey(tab, key, now = new Date()) {
  const re = tab === 'today' ? /^\d{4}-\d{2}-\d{2}$/ : tab === 'week' ? /^\d{4}-W\d{2}$/ : /^\d{4}-\d{2}$/
  return re.test(String(key || '')) ? String(key) : currentKey(tab, now)
}

/** 不能翻到未来 */
export function isFuture(tab, key, now = new Date()) {
  return String(key) > currentKey(tab, now)
}

/** 接口参数名: today → date, week → week, month → month */
export function periodParam(tab) {
  return tab === 'today' ? 'date' : tab
}

/** 区间显示: 今日 2026-12-12 / 2026-W50 (12-07 ~ 12-13) / 2026-12 */
export function periodLabel(tab, key) {
  if (tab === 'week') {
    const r = weekRange(key)
    return r ? `${key} · ${r.from.slice(5)} ~ ${r.to.slice(5)}` : key
  }
  return key
}

/** 东八区 HH:mm / MM-DD HH:mm(跨天时带日期) */
export function fmtTime(t, { withDate = false } = {}) {
  if (!t) return '—'
  const s = new Date(new Date(t).getTime() + TZ_MS).toISOString()
  return withDate ? `${s.slice(5, 10)} ${s.slice(11, 16)}` : s.slice(11, 16)
}

/** 完成率: null(无计划) 显示 —, 数字带 % */
export function rateText(rate) {
  return rate == null ? '—' : `${rate}%`
}

/** 未完成原因 → el-tag type */
export const REASON_TAG = { BLOCKED: 'danger', IN_PROGRESS: 'warning', REWORK: 'warning', NOT_STARTED: 'info' }
export const reasonTag = code => REASON_TAG[code] || 'info'
export const reasonKey = code => `delivery.reason.${REASON_TAG[code] ? code : 'NOT_STARTED'}`

/** 按需求文档的完成度百分比 */
export function docPercent(row) {
  return row && row.total ? Math.round((row.done / row.total) * 100) : 0
}

/** 导出地址(相对路径, 由调用方带登录头 fetch) */
export function exportUrl({ month, projectId, format = 'csv' }) {
  const q = new URLSearchParams({ month, format })
  if (projectId) q.set('projectId', String(projectId))
  return `/api/fde/delivery/export?${q}`
}

/** Content-Disposition → 文件名(优先 filename*) */
export function filenameFromDisposition(h) {
  if (!h) return ''
  const star = /filename\*=UTF-8''([^;]+)/i.exec(h)
  if (star) { try { return decodeURIComponent(star[1]) } catch { /* fallthrough */ } }
  const plain = /filename="?([^";]+)"?/i.exec(h)
  if (plain) { try { return decodeURIComponent(plain[1]) } catch { return plain[1] } }
  return ''
}
