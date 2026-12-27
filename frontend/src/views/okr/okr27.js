// 0.8.9 OKR 2.0(2027, okr27) 前端纯函数(有单测): 周期切换、编辑表单 ↔ 接口、字段级报错、从上级拆解的草稿。
// 校验与权限以后端为准(/api/okr/v27, 错误码 8400–8449); 这里只决定界面怎么画、怎么把表单交上去。
export const LEVELS = ['YEAR', 'QUARTER', 'MONTH']
// 类型下拉: 旧四种 + 两种自动类型(OKR-05)
export const METRIC_OPTIONS = ['NUMBER', 'PERCENT', 'BINARY', 'MILESTONE', 'AUTO_HOURS', 'AUTO_FEATURES']
export const AUTO_METRICS = ['AUTO_HOURS', 'AUTO_FEATURES']
export const isAutoMetric = t => AUTO_METRICS.includes(t)
/** 自动类型的默认单位 */
export const AUTO_UNIT = { AUTO_HOURS: 'h', AUTO_FEATURES: '个' }
export const STATE_TONE = { DRAFT: 'info', SUBMITTED: 'warning', CONFIRMED: 'success', LOCKED: 'primary' }
export const PERIOD_STATUS_TONE = { UPCOMING: 'info', OPEN: 'success', SETTLING: 'warning', SETTLED: '' }
export const PERIOD_TYPES = ['YEAR', 'QUARTER', 'MONTH', 'WEEK']

const pad2 = n => String(n).padStart(2, '0')

/** 上海日期 YYYY-MM-DD */
export function shToday(now = new Date()) {
  const w = new Date(now.getTime() + 8 * 3600 * 1000)
  return `${w.getUTCFullYear()}-${pad2(w.getUTCMonth() + 1)}-${pad2(w.getUTCDate())}`
}

/** 某层的默认周期: 当年 / 当季 / 当月; 早于新体系起始日(2027-01-01)的落到起始那一期 */
export function defaultPeriod(level, today = shToday(), startDate = '2027-01-01') {
  const d = today < startDate ? startDate : today
  const y = d.slice(0, 4)
  const m = Number(d.slice(5, 7))
  if (level === 'QUARTER') return `${y}-Q${Math.floor((m - 1) / 3) + 1}`
  if (level === 'MONTH') return `${y}-${pad2(m)}`
  return y
}

/** 周期 key 的合法性(与后端 parsePeriodKey 同口径的子集) */
export function validPeriod(level, key) {
  const s = String(key || '')
  if (level === 'YEAR') return /^\d{4}$/.test(s)
  if (level === 'QUARTER') return /^\d{4}-Q[1-4]$/.test(s)
  if (level === 'MONTH') return /^\d{4}-(0[1-9]|1[0-2])$/.test(s)
  return false
}

/** 左右切换: 2027 → 2028; 2027-Q4 → 2028-Q1; 2027-01 → 2026-12 */
export function shiftPeriod(level, key, delta) {
  const y = Number(String(key).slice(0, 4))
  if (level === 'YEAR') return String(y + delta)
  if (level === 'QUARTER') {
    const i = y * 4 + (Number(String(key).slice(6)) - 1) + delta
    return `${Math.floor(i / 4)}-Q${(i % 4) + 1}`
  }
  const i = y * 12 + (Number(String(key).slice(5, 7)) - 1) + delta
  return `${Math.floor(i / 12)}-${pad2((i % 12) + 1)}`
}

/** 季度 / 月度的上级周期 key: 2027-Q2 → 2027; 2027-05 → 2027-Q2 */
export function parentPeriodKey(level, key) {
  if (level === 'QUARTER') return String(key).slice(0, 4)
  if (level === 'MONTH') return `${String(key).slice(0, 4)}-Q${Math.floor((Number(String(key).slice(5, 7)) - 1) / 3) + 1}`
  return null
}

/** 周的归属: { month: 4, quarter: 2 } → 页面写「4 月 / Q2」 */
export function weekBelongs(p) {
  if (!p?.monthOfWeek) return null
  return { month: p.monthOfWeek, quarter: Math.floor((p.monthOfWeek - 1) / 3) + 1 }
}

/** 生成按钮: 默认生成明年; 已生成齐 → 置灰。expected = { YEAR, QUARTER, MONTH, WEEK } */
export function generateUi(nextYearList) {
  const counts = nextYearList?.counts || {}
  const expected = nextYearList?.expected || { YEAR: 1, QUARTER: 4, MONTH: 12, WEEK: 52 }
  const complete = PERIOD_TYPES.every(t => (counts[t] || 0) >= expected[t])
  return { year: nextYearList?.year ?? null, complete, counts: PERIOD_TYPES.map(t => expected[t]).join('/') }
}

// ---------------------------------------------------------------- 编辑表单

const numStr = v => (v === null || v === undefined ? '' : String(v))

export function emptyKr(extra = {}) {
  return { id: null, title: '', metricType: 'NUMBER', unit: '', targetValue: '', currentValue: '', weight: '', parentKrId: null, ...extra }
}

export function emptyObjective(extra = {}) {
  return { id: null, title: '', weight: '', parentObjectiveId: null, keyResults: [emptyKr(), emptyKr()], ...extra }
}

/** 接口里的 objectives → 编辑表单(数字转字符串, 方便 el-input 双向绑定) */
export function toForm(objectives = []) {
  return objectives.map(o => ({
    id: o.id ?? null, title: o.title || '', weight: numStr(o.weight), parentObjectiveId: o.parentObjectiveId ?? null,
    keyResults: (o.keyResults || []).map(k => ({
      id: k.id ?? null, title: k.title || '', metricType: k.metricType || 'NUMBER', unit: k.unit || '',
      targetValue: numStr(k.targetValue), currentValue: numStr(k.currentValue), weight: numStr(k.weight),
      parentKrId: k.parentKrId ?? null
    }))
  }))
}

const toNum = v => (v === '' || v === null || v === undefined ? null : Number(v))

/**
 * 编辑表单 → POST /goals 的 objectives。
 * 自动类型不带 currentValue(只读, 后端碰到不一样的值会 400 AUTO_KR_READONLY); 季 / 月带 parentKrId / parentObjectiveId
 */
export function toPayload(form = [], level = 'YEAR') {
  const sub = level !== 'YEAR'
  return form.map(o => ({
    ...(o.id ? { id: o.id } : {}),
    title: String(o.title || '').trim(),
    weight: toNum(o.weight),
    ...(sub && o.parentObjectiveId ? { parentObjectiveId: o.parentObjectiveId } : {}),
    keyResults: (o.keyResults || []).map(k => ({
      ...(k.id ? { id: k.id } : {}),
      title: String(k.title || '').trim(),
      metricType: k.metricType,
      unit: String(k.unit || '').trim() || null,
      targetValue: k.metricType === 'BINARY' ? 1 : toNum(k.targetValue),
      ...(isAutoMetric(k.metricType) || k.currentValue === '' ? {} : { currentValue: toNum(k.currentValue) }),
      weight: toNum(k.weight),
      ...(sub ? { parentKrId: k.parentKrId || null } : {})
    }))
  }))
}

/** 类型切到自动: 单位给默认(h / 个), 当前值清空(只读) */
export function onMetricChange(kr) {
  if (isAutoMetric(kr.metricType)) {
    kr.unit = AUTO_UNIT[kr.metricType]
    kr.currentValue = ''
  }
  if (kr.metricType === 'BINARY') kr.targetValue = '1'
  return kr
}

/** 权重合计(空按 0) */
export function weightSum(items = []) {
  return Math.round(items.reduce((s, i) => s + (Number(i.weight) || 0), 0) * 100) / 100
}

/** 后端 422 的 data.errors → { path: message }; 同一路径只留第一条 */
export function errorsByPath(errors = []) {
  const out = {}
  for (const e of errors || []) if (e?.path && !(e.path in out)) out[e.path] = e.message
  return out
}

/** 从请求异常里拿字段级错误(api/request 抛的 err.data 是整个响应体) */
export function errorsOf(err) {
  return errorsByPath(err?.data?.data?.errors)
}

/** 某个 O 下面的字段错误(标题 / 权重 / KR 数 / KR 权重合计), KR 的另取 */
export function objectiveErrors(map, i) {
  const p = `o.${i}`
  return [map[`${p}.title`], map[`${p}.weight`], map[`${p}.krs`], map[`${p}.krWeights`], map[p]].filter(Boolean)
}

export function krError(map, i, j, field) {
  return map[`o.${i}.kr.${j}.${field}`] || ''
}

// ---------------------------------------------------------------- 从上级拆解(OKR-03 / 04)

/**
 * 勾选的上级 KR → 右侧草稿行: 类型 / 单位 / 标题同上级, 目标值 = 后端给的默认值(年度 ÷ 4 / 季度 ÷ 3)
 * parentOptions = GET /goals 的 parentOptions
 */
export function splitDrafts(parentOptions, pickedKrIds = []) {
  const picked = new Set(pickedKrIds.map(String))
  const out = []
  for (const o of parentOptions?.objectives || []) {
    for (const k of o.keyResults || []) {
      if (!picked.has(String(k.id))) continue
      out.push({
        parentKrId: String(k.id), parentObjectiveId: String(o.id), parentTitle: k.title, objectiveTitle: o.title,
        title: k.title, metricType: k.metricType, unit: k.unit || '',
        targetValue: numStr(k.defaultTarget ?? ''), parentTarget: k.targetValue
      })
    }
  }
  return out
}

/**
 * 草稿并进本期现有目标: 按上级 O 分组 —— 已有对应 O(parentObjectiveId 相同)的追加 KR, 没有的新建 O(标题继承上级 O, 可改)。
 * 受影响的 O 的 KR 权重清空(后端全空时均分); 新建了 O 时 O 权重也清空均分。返回编辑表单
 */
export function mergeSplit(currentObjectives = [], drafts = [], parentOptions = null) {
  const form = toForm(currentObjectives)
  const titles = new Map((parentOptions?.objectives || []).map(o => [String(o.id), o.title]))
  let addedObjective = false
  for (const d of drafts) {
    let o = form.find(x => String(x.parentObjectiveId) === String(d.parentObjectiveId))
    if (!o) {
      o = { id: null, title: titles.get(String(d.parentObjectiveId)) || d.objectiveTitle || '', weight: '', parentObjectiveId: String(d.parentObjectiveId), keyResults: [] }
      form.push(o)
      addedObjective = true
    }
    o.keyResults.push({ id: null, title: d.title, metricType: d.metricType, unit: d.unit, targetValue: numStr(d.targetValue), currentValue: '', weight: '', parentKrId: String(d.parentKrId) })
    for (const k of o.keyResults) k.weight = ''
  }
  if (addedObjective) for (const o of form) o.weight = ''
  return form
}

/** 季 / 月 KR 的上级标题: parentOptions 里按 id 找 */
export function parentKrTitle(parentOptions, parentKrId) {
  for (const o of parentOptions?.objectives || []) {
    const k = (o.keyResults || []).find(x => String(x.id) === String(parentKrId))
    if (k) return `${o.title} › ${k.title}`
  }
  return ''
}

/** 拆解按钮: 前置不满足 / 未到编辑时间 → 置灰并给原因(i18n key + 参数) */
export function splitUi(view) {
  if (!view) return { disabled: true, reason: null }
  if (view.requirement && !view.requirement.ok) return { disabled: true, reason: { text: view.requirement.hint } }
  if (view.window && !view.window.open) return { disabled: true, reason: { key: 'okr27.not_open', params: { p0: view.period?.key, p1: view.window.openDate } } }
  if (!view.can?.edit) return { disabled: true, reason: { key: 'okr27.readonly' } }
  return { disabled: false, reason: null }
}

/** KR 行右侧的数字: 自动类型只读值 / 手填值 + 目标 + 单位 */
export function krValueText(k) {
  const unit = k.metricType === 'PERCENT' ? '%' : (k.unit || '')
  if (k.metricType === 'BINARY') return null
  const cur = k.currentValue ?? 0
  return `${cur} / ${k.targetValue ?? '—'}${unit}`
}

/** 团队列表排序后的待确认人数 */
export function pendingConfirmCount(rows = []) {
  return rows.filter(r => r.can?.confirm).length
}
