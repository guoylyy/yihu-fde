// OKR-16 新旧切换: 周 OKR 的写接口按这一周落在新体系起始日(app_settings okr27.startDate, 默认 2027-01-01)的哪一边拦下。
//   整周都在起始日之前(2026-W52 及以前)        → 409 ARCHIVED「2026 年及以前的周 OKR 已归档，只读」
//   周一不早于起始日(2027-W01 起)             → 410 WEEKLY_OKR_RETIRED「2027 年起周 OKR 停用，请提交时间规划」
//   跨过起始日的那一周(2026-W53, 12-28~01-03) → 照旧可写(0.8.10a, 需求 §5.5: 属于 2026 年, 按旧的周 OKR 处理; 时间规划不开)
// 读接口与导出照常。回滚: 把 okr27.startDate 设成 off, 周 OKR 恢复原样可写(时间规划仍按默认起始日 2027-01-01)。
// 测试后端另有环境变量 OKR27_SWITCH_BYPASS_YEARS(如 2000-2025,2028-2999), 让存量周 OKR 用例的远期 / 远古测试年份照旧可写;
// 生产不设(见 test/global-setup.js)。
import prisma from '../lib/prisma.js'
import { weekRange } from './okrRules.js'
import { Okr27Error, dateKey } from './okr27Rules.js'
import { START_DATE_KEY, DEFAULT_START_DATE } from './okr27Periods.js'
import { weeklySwitchState, parseYearRanges, switchMessage } from './okr27PlanRules.js'

const TZ_OFFSET_MS = 8 * 3600 * 1000

/** { enabled, startDate }: 设置为 off / disabled → 关闭切换(回滚); 没设或坏值 → 默认起始日 */
export async function switchConfig(db = prisma) {
  const row = await db.appSetting.findUnique({ where: { key: START_DATE_KEY } }).catch(() => null)
  const v = String(row?.value ?? '').trim().replace(/^"|"$/g, '')
  if (/^(off|disabled|false)$/i.test(v)) return { enabled: false, startDate: DEFAULT_START_DATE }
  return { enabled: true, startDate: /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : DEFAULT_START_DATE }
}

const bypassYears = () => parseYearRanges(process.env.OKR27_SWITCH_BYPASS_YEARS)

/** 周一的上海日期 key */
export function weekStartKey(week) {
  return dateKey(new Date(weekRange(week.year, week.weekNo).start.getTime() + TZ_OFFSET_MS))
}

/** 某周的切换状态: { state: 'ARCHIVED'|'RETIRED'|null, message, startDate } */
export async function weeklySwitchOf(week, cfg = null) {
  const c = cfg || await switchConfig()
  const state = weeklySwitchState(weekStartKey(week), { ...c, year: week.year, bypassYears: bypassYears() })
  return { state, message: switchMessage(state, c.startDate), startDate: c.startDate }
}

/** 写接口前置: 这一周归档 / 停用 → 抛 409 / 410 */
export async function assertWeeklyWritable(week) {
  if (!week) return
  const s = await weeklySwitchOf(week)
  if (s.state === 'ARCHIVED') throw new Okr27Error('ARCHIVED', s.message, { week: `${week.year}-W${String(week.weekNo).padStart(2, '0')}`, startDate: s.startDate })
  if (s.state === 'RETIRED') throw new Okr27Error('WEEKLY_OKR_RETIRED', s.message, { week: `${week.year}-W${String(week.weekNo).padStart(2, '0')}`, startDate: s.startDate, redirect: '/admin/okr/week' })
}

// ---------------------------------------------------------------- 由 id 找这一周(找不到或不是周 OKR 的对象 → null, 交给原接口报错)

async function weekOfCycleId(cycleId) {
  if (cycleId == null) return null
  const c = await prisma.okrCycle.findUnique({ where: { id: BigInt(cycleId) }, select: { year: true, weekNo: true } })
  return c ? { year: c.year, weekNo: c.weekNo } : null
}

export async function weekOfObjective(id) {
  if (!/^\d+$/.test(String(id ?? ''))) return null
  const o = await prisma.okrObjective.findUnique({ where: { id: BigInt(id) }, select: { cycleId: true } })
  return o ? weekOfCycleId(o.cycleId) : null // 年 / 季 / 月 O(cycleId 空)不归这里管
}

export async function weekOfKr(id) {
  if (!/^\d+$/.test(String(id ?? ''))) return null
  const k = await prisma.okrKeyResult.findUnique({ where: { id: BigInt(id) }, select: { objective: { select: { cycleId: true } } } })
  return k ? weekOfCycleId(k.objective?.cycleId) : null
}

export async function weekOfChange(id) {
  if (!/^\d+$/.test(String(id ?? ''))) return null
  const c = await prisma.okrPlanChange.findUnique({ where: { id: BigInt(id) }, select: { cycleId: true } })
  return c ? weekOfCycleId(c.cycleId) : null // 年度目标的变更申请(periodId)不拦
}
