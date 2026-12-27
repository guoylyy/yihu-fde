// OKR 2.0(okr27) 周期: 生成(OKR-01)与查询。纯计算在 okr27Rules.buildYearPeriods。
//
// 生成: 年 → 季 → 月 → 周 逐层 createMany(skipDuplicates), 唯一键 (type, year, seq) 拦重复 —— 重复生成 0 新增,
// 已有的行不动(包括 parent_id)。上级 id 每层建完后按 key 读回。
// 定时: 每小时随 okrTick 跑一次 okr27PeriodTick —— 当年(≥ okr27.startDate 的年份)缺了就补, 12 月起把下一年也生成(「每年 12-01 自动生成下一年」)。
import prisma from '../lib/prisma.js'
import { shanghaiDateKey } from './okrRules.js'
import {
  Okr27Error, buildYearPeriods, expectedCounts, periodKey, periodStatus, dbDateKey, keyToDate, PERIOD_TYPES
} from './okr27Rules.js'

export const START_DATE_KEY = 'okr27.startDate'
export const DEFAULT_START_DATE = '2027-01-01'

/** 新体系起始日(app_settings okr27.startDate, 坏值回默认) */
export async function okr27StartDate(db = prisma) {
  const row = await db.appSetting.findUnique({ where: { key: START_DATE_KEY } }).catch(() => null)
  const v = String(row?.value ?? '').trim()
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : DEFAULT_START_DATE
}

/**
 * 「下一年」= max(今年, 新体系起始年) + 1: 2026 年里(起始 2027)是 2028 —— 文档 OKR-01 的「生成 2028 周期」;
 * 起始年本身由 cron(12 月)/ 启动时自动生成
 */
export function nextGeneratableYear(now = new Date(), startDate = DEFAULT_START_DATE) {
  return Math.max(Number(shanghaiDateKey(now).slice(0, 4)), Number(String(startDate).slice(0, 4))) + 1
}

/** 能生成的年份: 2000 ~ 下一年(防手滑造出几十年后的周期) */
export function assertGeneratableYear(year, now = new Date(), startDate = DEFAULT_START_DATE) {
  const max = nextGeneratableYear(now, startDate)
  if (!Number.isInteger(year) || year < 2000 || year > max) {
    throw new Okr27Error('PERIOD_YEAR_INVALID', `只能生成 2000 ~ ${max} 年的周期`)
  }
}

export function periodView(p, today = shanghaiDateKey()) {
  return {
    id: String(p.id), type: p.type, year: p.year, seq: p.seq, key: periodKey(p),
    startDate: dbDateKey(p.startDate), endDate: dbDateKey(p.endDate),
    parentId: p.parentId != null ? String(p.parentId) : null,
    monthOfWeek: p.monthOfWeek ?? null,
    // 周的归属季度(按归属月), 页面上显示「4 月 / Q2」
    quarterOfWeek: p.monthOfWeek ? Math.floor((p.monthOfWeek - 1) / 3) + 1 : null,
    status: periodStatus(p, today),
    settledAt: p.settledAt ?? null
  }
}

/**
 * 生成某年全部周期; 返回 { year, created: { YEAR, QUARTER, MONTH, WEEK }, createdTotal, total, expected, ms }
 */
export async function generatePeriods(year, { now = new Date() } = {}) {
  const t0 = Date.now()
  const list = buildYearPeriods(year)
  const today = shanghaiDateKey(now)
  const created = {}
  const idByKey = new Map()
  for (const type of PERIOD_TYPES) {
    const rows = list.filter(p => p.type === type)
    const r = await prisma.okr27Period.createMany({
      skipDuplicates: true,
      data: rows.map(p => ({
        type, year: p.year, seq: p.seq, startDate: keyToDate(p.start), endDate: keyToDate(p.end),
        parentId: p.parentKey ? idByKey.get(p.parentKey) ?? null : null,
        monthOfWeek: p.monthOfWeek, status: periodStatus(p, today)
      }))
    })
    created[type] = r.count
    const saved = await prisma.okr27Period.findMany({ where: { type, year }, select: { id: true, type: true, year: true, seq: true } })
    for (const s of saved) idByKey.set(periodKey(s), s.id)
  }
  const total = await prisma.okr27Period.count({ where: { year } })
  return {
    year, created, createdTotal: Object.values(created).reduce((s, n) => s + n, 0), total,
    expected: expectedCounts(year), ms: Date.now() - t0
  }
}

/** 某年周期列表(按 type、seq 排) + 是否生成齐 */
export async function listPeriods(year, { type, now = new Date() } = {}) {
  const today = shanghaiDateKey(now)
  const rows = await prisma.okr27Period.findMany({
    where: { year, ...(type ? { type } : {}) },
    orderBy: [{ seq: 'asc' }]
  })
  const order = Object.fromEntries(PERIOD_TYPES.map((t, i) => [t, i]))
  rows.sort((a, b) => order[a.type] - order[b.type] || a.seq - b.seq)
  const expected = expectedCounts(year)
  const counts = Object.fromEntries(PERIOD_TYPES.map(t => [t, rows.filter(r => r.type === t).length]))
  const complete = type ? null : PERIOD_TYPES.every(t => counts[t] >= expected[t])
  return { year, counts, expected, exists: rows.length > 0, complete, periods: rows.map(r => periodView(r, today)) }
}

/** 按层 + key 取周期; 没有 → 404(提示去生成) */
export async function findPeriod(type, { year, seq }) {
  const p = await prisma.okr27Period.findUnique({ where: { type_year_seq: { type, year, seq } } })
  if (!p) throw new Okr27Error('PERIOD_NOT_FOUND', `${year} 年的 OKR 周期还没生成，请管理员在「OKR 设置 → 周期」里生成`)
  return p
}

/** 定时: 当年缺了补上; 12 月起生成下一年。早于 okr27.startDate 的年份不生成 */
export async function okr27PeriodTick(now = new Date()) {
  const today = shanghaiDateKey(now)
  const startYear = Number((await okr27StartDate()).slice(0, 4))
  const cur = Number(today.slice(0, 4))
  const years = [cur, ...(Number(today.slice(5, 7)) === 12 ? [cur + 1] : [])].filter(y => y >= startYear)
  const out = []
  for (const y of years) {
    const have = await prisma.okr27Period.count({ where: { year: y } })
    const want = Object.values(expectedCounts(y)).reduce((s, n) => s + n, 0)
    if (have >= want) continue
    const r = await generatePeriods(y, { now })
    out.push({ year: y, created: r.createdTotal })
  }
  return { generated: out }
}
