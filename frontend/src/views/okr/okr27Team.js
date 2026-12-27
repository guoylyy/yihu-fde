// 0.8.13 OKR 2.0「OKR → 团队」(OKR-15 团队向下看)的前端纯函数(有单测)。权限与数字以后端为准(/api/okr/v27/team/week, 403 = 8432);
// 这里只决定界面怎么画: 状态标签、百分比、行的跳转、筛选参数、催交提示。
import { fmtH } from './okr27Week.js'

export const SUBMISSIONS = ['UNSUBMITTED', 'LATE', 'SUBMITTED']
export const SUBMISSION_TONE = { UNSUBMITTED: 'danger', LATE: 'info', SUBMITTED: 'success' }
export const TEAM_FORBIDDEN = 8432
export const REMIND_TOO_SOON = 8433
export const UNPLANNED_HIGH = 0.3

/** 0.3636 → '36%'; null → '—' */
export function pct(r) {
  if (r == null || r === '' || !Number.isFinite(Number(r))) return '—'
  return `${Math.round(Number(r) * 100)}%`
}

/** 计划外占比超 30% 标橙 */
export const unplannedHigh = r => Number(r?.unplannedRatio) > UNPLANNED_HIGH + 1e-9

/** 页面筛选 → 接口参数(空的不带) */
export function teamParams(week, f = {}) {
  return {
    week,
    ...(f.team ? { team: String(f.team) } : {}),
    ...(f.project ? { project: String(f.project) } : {}),
    ...(f.onlyUnsubmitted ? { onlyUnsubmitted: '1' } : {}),
    ...(f.unplannedOver ? { unplannedOver: '1' } : {})
  }
}

/** 地址栏 query → 筛选 */
export function filtersFromQuery(q = {}) {
  const on = v => ['1', 'true'].includes(String(v ?? ''))
  return { team: q.team ? String(q.team) : '', project: q.project ? String(q.project) : '', onlyUnsubmitted: on(q.onlyUnsubmitted), unplannedOver: on(q.unplannedOver) }
}

/** 行 → 这个人的「我的本周」(只读); 项目模式且只有一个项目时带 projectId(数字与这一行同口径) */
export function personWeekLink(row, data) {
  const q = { week: data?.week, userId: String(row.user.id) }
  if (data?.mode === 'PROJECT' && data.projectScope?.length === 1) q.projectId = String(data.projectScope[0])
  return { path: '/admin/okr/week', query: q }
}

/** 行 → 这个人的「我的 OKR」(只读; 项目负责人不给) */
export function personOkrLink(row, data) {
  if (!row?.can?.viewOkr) return null
  const year = String(data?.week || '').slice(0, 4)
  return { path: '/admin/okr/tree', query: { userId: String(row.user.id), ...(year ? { year } : {}) } }
}

/** 代填年度目标 → OKR 目标页(年度, 带 userId; 有代管权限时页面能编辑 / 提交) */
export function proxyYearLink(row) {
  if (!row?.can?.proxyYear || !row.year) return null
  return { path: '/admin/okr/goals', query: { level: 'YEAR', period: String(row.year.period), userId: String(row.user.id), proxy: '1' } }
}

/** 一行的数字(表格 / 卡片共用) */
export function rowCells(row) {
  return {
    planned: fmtH(row.plannedHours),
    actual: fmtH(row.actualHours),
    unplanned: pct(row.unplannedRatio),
    done: String(row.doneCount ?? 0),
    verified: String(row.verifiedCount ?? 0),
    monthKr: row.monthKrAvg == null ? '—' : pct(row.monthKrAvg)
  }
}

/** 403(没有查看该团队的权限)→ 整页显示 403 */
export function isForbidden(err) {
  return err?.code === TEAM_FORBIDDEN || err?.data?.code === TEAM_FORBIDDEN
}

/** 催交按钮: 1 小时内催过的显示「已提醒」并置灰(后端同样 429) */
export function remindState(row, now = Date.now()) {
  if (!row?.can?.remind) return { show: false, disabled: true }
  const last = row.remindedAt ? new Date(row.remindedAt).getTime() : 0
  const recent = last && now - last < 3600e3
  return { show: true, disabled: !!recent, recent: !!recent }
}
