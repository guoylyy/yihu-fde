// OKR 2.0(okr27) 0.8.16 P2 前端纯函数: 交付价值(OKR-23)、目标 / 规划模板(OKR-24)、手机端规划卡片(OKR-25)
// 口径与接口见 backend/src/services/okr27Value.js / okr27Templates.js
import { fmtH, itemFromCandidate, UNASSIGNED } from './okr27Week.js'

export const VALUE_METHODS = ['A', 'B', 'C']
export const DEFAULT_VALUE_METHOD = 'C'
export const TEMPLATE_KINDS = ['YEAR_GOAL', 'WEEK_PLAN']

const r2 = n => Math.round((Number(n) || 0) * 100) / 100
const numStr = v => (v === null || v === undefined ? '' : String(v))
const toNum = v => (v === '' || v === null || v === undefined ? null : Number(v))

// ---------------------------------------------------------------- 交付价值(OKR-23)

/** ¥12,345.6 */
export function fmtMoney(n) {
  if (n == null || Number.isNaN(Number(n))) return '—'
  const v = r2(n)
  const [i, d] = Math.abs(v).toFixed(2).split('.')
  const int = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const dec = d === '00' ? '' : `.${d.replace(/0$/, '')}`
  return `${v < 0 ? '-' : ''}¥${int}${dec}`
}

/**
 * 一格「交付价值」: { text, missing, partial, hint }; 没有价值字段(看不到 / 不返回)→ null
 * A / B: 金额; 日费率 / 预算为空 →「—」+ 提示「该项目缺少费率/预算」; 部分项目缺预算 → 金额 + 提示
 * C: 「2 项目 · 5 功能 · 120h」
 */
export function valueCell(v, t = k => k) {
  if (!v) return null
  if (v.method === 'C') return { text: t('okr27.value.c_cell', { p0: v.projects, p1: v.features, p2: fmtH(v.hours) }), missing: false, partial: false, hint: '' }
  if (v.amount == null) return { text: '—', missing: true, partial: false, hint: t('okr27.value.missing') }
  const names = (v.missingProjects || []).map(p => p.name || `#${p.id}`).join('、')
  return { text: fmtMoney(v.amount), missing: false, partial: !!v.partial, hint: v.partial ? t('okr27.value.partial', { p0: names }) : '' }
}

/** 上海日期 MM-DD(快照时间) */
const shMd = at => {
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return ''
  return new Date(d.getTime() + 8 * 3600e3).toISOString().slice(5, 10)
}

/**
 * 0.8.17 月结快照标记: 已结算月(v.locked)→「按 B 口径 · 02-05 快照」; 跨已结算月的合计(v.lockedParts)→「含已结算月(读快照)：2027-01(B)」。
 * 没有 → null
 */
export function valueLock(v, t = k => k) {
  if (!v) return null
  if (v.locked) {
    const key = v.locked.source === 'RECALC' ? 'okr27.value.locked_tip_recalc' : 'okr27.value.locked_tip'
    return { part: false, text: t(key, { p0: v.locked.method || v.method, p1: shMd(v.locked.settledAt) }) }
  }
  if (v.lockedParts?.length) {
    return { part: true, text: t('okr27.value.locked_parts', { p0: v.lockedParts.map(x => `${x.key}（${x.method}）`).join('、') }) }
  }
  return null
}

/** 拼段公式里的一段: 金额 / C 的计数 */
function partText(p, t) {
  if (p.method === 'C') {
    const f = p.formula || {}
    return t('okr27.value.c_cell', { p0: f.projects ?? 0, p1: f.features ?? 0, p2: fmtH(p.hours) })
  }
  return p.amount == null ? (p.hours ? '—' : fmtMoney(0)) : fmtMoney(p.amount)
}

/** 悬停公式(OKR-23「悬停显示折算公式」) */
export function valueFormula(v, t = k => k) {
  if (!v?.formula) return ''
  const f = v.formula
  if (f.composed) {
    // 0.8.17 拼段: 已结算的月按快照(各自的口径), 其余实时
    const parts = (f.parts || []).map(p => t('okr27.value.formula_part', {
      p0: p.key === 'LIVE' ? t('okr27.value.part_live') : p.key,
      p1: p.locked ? t('okr27.value.locked_tip', { p0: p.method, p1: shMd(p.settledAt) }) : t('okr27.value.method_tag', { p0: p.method }),
      p2: partText(p, t)
    }))
    const total = v.method === 'C' ? t('okr27.value.c_cell', { p0: v.projects, p1: v.features, p2: fmtH(v.hours) }) : fmtMoney(v.amount)
    return `${parts.join('；')} ＝ ${total}`
  }
  if (f.method === 'C') return t('okr27.value.formula_c', { p0: f.projects, p1: f.features, p2: fmtH(f.hours) })
  if (f.method === 'A') {
    if (f.rate == null) return t('okr27.value.formula_a_missing', { p0: fmtH(f.hours) })
    return t('okr27.value.formula_a', { p0: fmtH(f.hours), p1: fmtMoney(f.rate), p2: fmtMoney(f.amount) })
  }
  const parts = (f.parts || []).map(p => (p.amount == null
    ? t('okr27.value.formula_b_missing', { p0: p.name || `#${p.projectId}`, p1: fmtH(p.hours) })
    : t('okr27.value.formula_b_part', { p0: p.name || `#${p.projectId}`, p1: fmtMoney(p.budget), p2: fmtH(p.hours), p3: fmtH(p.totalHours), p4: fmtMoney(p.amount) })))
  if (!parts.length) return t('okr27.value.formula_b_empty')
  return `${parts.join('；')}${v.amount != null && parts.length > 1 ? ` ＝ ${fmtMoney(v.amount)}` : ''}`
}

/** 重算耗时(毫秒 → 秒; 10 秒内两位小数) */
export const fmtSecs = ms => (Number(ms || 0) / 1000).toFixed(Number(ms || 0) < 10000 ? 2 : 1)

/** 口径说明(设置页每个选项下的一行) */
export const methodDesc = (m, t = k => k) => t(`okr27.value.desc_${m}`)

/** 我的 OKR 顶部一行: 全年 + 本月(byMonth 里 current 那个月) */
export function valueSummary(data, monthKey) {
  if (!data?.total) return null
  const month = (data.byMonth || []).find(m => m.key === monthKey) || null
  return { method: data.method, year: data.total, month, monthKey }
}

// ---------------------------------------------------------------- 模板(OKR-24)

/** 一个 O 什么都没填(新建年度 O 时默认那一个): 套用时可以拿掉, 不算覆盖 */
export function isBlankObjective(o) {
  if (!o || o.id) return false
  if (String(o.title || '').trim()) return false
  return (o.keyResults || []).every(k => !String(k.title || '').trim() && (k.targetValue === '' || k.targetValue == null))
}

/** 年度目标模板 → 追加进编辑表单(toForm 的格式); 返回 { objectives, krs, total } */
export function applyYearTemplate(form, tpl) {
  const objs = tpl?.content?.objectives || []
  if (objs.length) for (let i = form.length - 1; i >= 0; i--) if (isBlankObjective(form[i])) form.splice(i, 1)
  let krs = 0
  for (const o of objs) {
    form.push({
      id: null, title: o.title || '', weight: numStr(o.weight), parentObjectiveId: null,
      keyResults: (o.keyResults || []).map(k => ({
        id: null, title: k.title || '', metricType: k.metricType || 'NUMBER', unit: k.unit || '', targetValue: numStr(k.targetValue),
        currentValue: '', weight: numStr(k.weight), parentKrId: null
      }))
    })
    krs += (o.keyResults || []).length
  }
  return { objectives: objs.length, krs, total: form.length }
}

/** 周规划模板 → 追加进编辑表单(只有事务类); 同分类 + 同预期产出的已有条目跳过(不覆盖、不重复) */
export function applyWeekTemplate(form, tpl, t = k => k) {
  let added = 0
  let skipped = 0
  for (const it of tpl?.content?.items || []) {
    const out = String(it.expectedOutput || '').trim()
    const dup = form.items.some(x => x.kind === 'CHORE' && x.workCategory === it.workCategory && String(x.expectedOutput || '').trim() === out)
    if (dup) { skipped++; continue }
    const row = itemFromCandidate({ kind: 'CHORE', workCategory: it.workCategory }, t)
    row.plannedHours = it.plannedHours == null ? null : Number(it.plannedHours)
    row.expectedOutput = out
    form.items.push(row)
    added++
  }
  return { added, skipped }
}

/** 当前年度草稿 → 模板内容(空的 O / KR 不要); 一个 O 都没有 → null */
export function yearTemplateContent(form) {
  const objectives = (form || []).filter(o => !isBlankObjective(o) && String(o.title || '').trim()).map(o => ({
    title: String(o.title).trim(), weight: toNum(o.weight),
    keyResults: (o.keyResults || []).filter(k => String(k.title || '').trim()).map(k => ({
      title: String(k.title).trim(), metricType: k.metricType || 'NUMBER', targetValue: toNum(k.targetValue), unit: k.unit || null, weight: toNum(k.weight)
    }))
  })).filter(o => o.keyResults.length)
  return objectives.length ? { objectives } : null
}

/** 当前周规划 → 模板内容(只收事务类: 功能 / 文档每周不同, 不进模板); 没有事务类 → null */
export function weekTemplateContent(form) {
  const items = (form?.items || []).filter(it => it.kind === 'CHORE' && it.workCategory).map(it => ({
    workCategory: it.workCategory, plannedHours: toNum(it.plannedHours), expectedOutput: String(it.expectedOutput || '').trim() || null
  }))
  return items.length ? { items } : null
}

/** 预览: 每行一句 */
export function templatePreview(tpl, t = k => k) {
  if (!tpl?.content) return []
  if (tpl.kind === 'YEAR_GOAL') {
    return (tpl.content.objectives || []).flatMap(o => [
      { level: 'O', text: o.weight == null ? o.title : t('okr27.tpl.preview_o', { p0: o.title, p1: o.weight }) },
      ...(o.keyResults || []).map(k => ({
        level: 'KR',
        text: t('okr27.tpl.preview_kr', { p0: k.title, p1: t(`okr27.metric.${k.metricType}`), p2: k.targetValue == null ? '—' : `${k.targetValue}${k.unit ? ` ${k.unit}` : ''}`, p3: k.weight == null ? '—' : k.weight })
      }))
    ])
  }
  return (tpl.content.items || []).map(it => ({
    level: 'ITEM', text: t('okr27.tpl.preview_item', { p0: t(`okr27.week.category.${it.workCategory}`), p1: fmtH(it.plannedHours), p2: it.expectedOutput || '—' })
  }))
}

/** 列表分组: 内置 / 公共 / 我的 */
export function groupTemplates(list = []) {
  const groups = [
    { key: 'builtin', items: list.filter(x => x.builtin) },
    { key: 'public', items: list.filter(x => !x.builtin && x.isPublic) },
    { key: 'mine', items: list.filter(x => !x.builtin && !x.isPublic && x.mine) }
  ]
  return groups.filter(g => g.items.length)
}

/** 「已追加 N 条」: 年度按 KR 条数(附 O 个数), 周规划按条目数; 有跳过的一并说 */
export function appliedMessage(kind, r, t = k => k) {
  if (kind === 'YEAR_GOAL') return t('okr27.tpl.applied_year', { p0: r.krs, p1: r.objectives })
  return r.skipped ? t('okr27.tpl.applied_week_skip', { p0: r.added, p1: r.skipped }) : t('okr27.tpl.applied', { p0: r.added })
}

// ---------------------------------------------------------------- 手机端规划卡片(OKR-25)

/** 编辑抽屉里的手机卡片: 标题 / 小时 / KR 一行字 / 要不要提醒 */
export function mobileCard(it, groups = [], t = k => k) {
  const opt = it.krChoice && it.krChoice !== UNASSIGNED ? groups.flatMap(g => g.options).find(o => String(o.value) === String(it.krChoice)) : null
  let kr
  let warn = false
  if (it.krChoice === UNASSIGNED) kr = t('okr27.week.unassigned') + (it.unassignedReason ? ` · ${it.unassignedReason}` : '')
  else if (opt) kr = opt.label
  else { kr = t('okr27.mobile.kr_missing'); warn = true }
  const hours = it.plannedHours == null || it.plannedHours === '' ? t('okr27.mobile.hours_missing') : fmtH(it.plannedHours)
  return { kr, warn: warn || it.plannedHours == null || it.plannedHours === '', hours }
}

/** 底部弹窗里的快捷小时 */
export const QUICK_HOURS = [1, 2, 4, 8]

/** 底部弹窗的 KR 选项(单选列表): 月度 / 季度分组 + 未归属 */
export function sheetKrOptions(groups = [], t = k => k) {
  return [
    ...groups.map(g => ({ label: t(`okr27.week.kr_${g.level}`) + (g.period ? ` · ${g.period}` : ''), options: g.options })),
    { label: t('okr27.week.kr_other'), options: [{ value: UNASSIGNED, label: t('okr27.week.unassigned') }] }
  ]
}

/** 页面横向溢出(验收: 375 宽 scrollWidth ≤ clientWidth); 浏览器里传 document */
export function hasHorizontalOverflow(doc) {
  const el = doc?.documentElement
  if (!el) return false
  return el.scrollWidth > el.clientWidth + 1
}
