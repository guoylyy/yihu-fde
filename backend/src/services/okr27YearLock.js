// OKR 2.0(okr27)0.8.13 年度目标自动锁定(文档 5.1)。cron 每天 02:00(lib/cron.js 每小时一次的定时里, 上海 02:00 后当天第一次)调
// okr27YearLockTick; ADMIN 也能手动跑(POST /api/okr/v27/admin/year-lock-tick)。
//
// 扫所有 SUBMITTED / CONFIRMED 的年度目标(okr27_goal_states), 两者先到就锁(LOCKED, locked_by 空 = 系统):
//   ① 锁定日(app_settings okr27.yearLockDate, 默认 Y-01-15; 规则见 okr27Rules.yearLockDateOf)24:00 之后
//   ② 主管确认(CONFIRMED)满 7 天
// 到期前 3 天先提醒一次: 本人 + 主管(managersOf), 同一人同一年只提醒一次(按通知表去重); 第一次扫到时已经到期的直接锁, 不补提醒。
// 锁定: lockYear(写 okr_plan_audit「已锁定(系统：…)」)+ audit_logs(okr27.goals.autolock)+ 通知本人。
// 之后直接保存 409 GOAL_LOCKED, 只能走 /plan/changes 变更申请(0.8.9 已支持)。DRAFT 不锁 —— 截止没交的由主管代填(Q6)。
// opts.years / userIds 只给测试用(不碰共享库里别人的年度目标)。
import prisma from '../lib/prisma.js'
import { Okr27Error, YEAR_LOCK_KEY, yearLockDateOf, yearLockDue, periodKey } from './okr27Rules.js'
import { lockYear, notifySafe, NOTIFY } from './okr27Goals.js'
import { managersOf } from './okrPlanConfirm.js'

const REASON_TEXT = { LOCK_DATE: d => `锁定日 ${d} 24:00`, CONFIRMED_7D: () => '主管确认满 7 天' }

/** 上海时间 'MM-DD HH:mm' */
function fmtAt(d) {
  const x = new Date(new Date(d).getTime() + 8 * 3600e3)
  const p = n => String(n).padStart(2, '0')
  return `${x.getUTCFullYear()}-${p(x.getUTCMonth() + 1)}-${p(x.getUTCDate())} ${p(x.getUTCHours())}:${p(x.getUTCMinutes())}`
}

export async function yearLockSetting(db = prisma) {
  const row = await db.appSetting.findUnique({ where: { key: YEAR_LOCK_KEY } }).catch(() => null)
  return row?.value ?? null
}

/** 某年的锁定日(给页面 / 测试看) */
export async function yearLockDate(year) {
  return yearLockDateOf(year, await yearLockSetting())
}

async function userName(id) {
  const u = await prisma.user.findUnique({ where: { id: BigInt(id) }, select: { name: true, username: true } })
  return u?.name || u?.username || `#${id}`
}

/**
 * 跑一次。返回 { scanned, locked: [{ ownerId, period, reason }], reminded: [{ ownerId, period, dueAt }], skipped }
 */
export async function okr27YearLockTick(now = new Date(), { years = null, userIds = null } = {}) {
  const raw = await yearLockSetting()
  const states = await prisma.okr27GoalState.findMany({
    where: { status: { in: ['SUBMITTED', 'CONFIRMED'] }, ...(userIds ? { ownerId: { in: userIds.map(BigInt) } } : {}) },
    orderBy: { id: 'asc' }
  })
  const pids = [...new Set(states.map(s => String(s.periodId)))]
  const periods = pids.length
    ? await prisma.okr27Period.findMany({ where: { id: { in: pids.map(BigInt) }, type: 'YEAR', ...(years ? { year: { in: years } } : {}) } })
    : []
  const pmap = new Map(periods.map(p => [String(p.id), p]))
  const out = { scanned: 0, locked: [], reminded: [], skipped: 0 }
  for (const st of states) {
    const p = pmap.get(String(st.periodId))
    if (!p) continue
    out.scanned++
    const lockDate = yearLockDateOf(p.year, raw)
    const due = yearLockDue(st, lockDate)
    if (!due) continue
    const key = periodKey(p)
    const ownerId = String(st.ownerId)
    if (now.getTime() >= due.dueAt.getTime()) {
      const why = REASON_TEXT[due.reason](lockDate.slice(5))
      try {
        await lockYear({ period: p, ownerId, actorId: null, now, systemReason: why })
      } catch (e) {
        // 并发里别人先锁了 / 状态变了: 跳过
        if (e instanceof Okr27Error && e.errName === 'GOAL_STATE') { out.skipped++; continue }
        throw e
      }
      await prisma.auditLog.create({
        data: { userType: 'INTERNAL', userId: null, action: 'okr27.goals.autolock', resourceType: 'okr27_period', resourceId: p.id, details: { ownerId, period: key, reason: due.reason, lockDate, dueAt: due.dueAt, from: st.status } }
      }).catch(e => console.error('[okr27 autolock audit]', e.message))
      await notifySafe([{
        userId: ownerId, actorId: null, type: NOTIFY.LOCKED, data: { period: key, ownerId, reason: due.reason },
        title: `${key} 年度目标已自动锁定`, body: `${why}，系统已锁定；之后要改请在「OKR 目标 → 年度」点「申请变更」并写原因`,
        link: `/admin/okr/goals?level=YEAR&period=${key}`
      }])
      out.locked.push({ ownerId, period: key, reason: due.reason })
      continue
    }
    if (now.getTime() >= due.remindAt.getTime()) {
      const data = { period: key, ownerId }
      const sent = await prisma.notification.count({ where: { type: NOTIFY.LOCK_SOON, data: JSON.stringify(data) } })
      if (sent) continue
      const at = fmtAt(due.dueAt)
      const name = await userName(ownerId)
      const pending = st.status === 'SUBMITTED'
      await notifySafe([
        {
          userId: ownerId, actorId: null, type: NOTIFY.LOCK_SOON, data,
          title: `${key} 年度目标将在 ${at} 自动锁定`, body: `锁定后改动只能提交变更申请${pending ? '；主管还没确认' : ''}，要改请在锁定前修改`,
          link: `/admin/okr/goals?level=YEAR&period=${key}`
        },
        ...(await managersOf(ownerId)).map(uid => ({
          userId: uid, actorId: null, type: NOTIFY.LOCK_SOON, data,
          title: `${name} 的 ${key} 年度目标将在 ${at} 自动锁定`, body: pending ? '还没确认，请尽快确认或退回修改' : '已确认，锁定后改动走变更申请',
          link: `/admin/okr/goals?level=YEAR&period=${key}&userId=${ownerId}`
        }))
      ])
      out.reminded.push({ ownerId, period: key, dueAt: due.dueAt })
    }
  }
  return out
}
