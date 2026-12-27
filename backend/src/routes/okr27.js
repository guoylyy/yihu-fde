// OKR 2.0(2027, 代号 okr27) —— /api/okr/v27, 错误码 8400–8449(见 services/okr27Rules.js ERR)
//
// 0.8.9(P0-a 第一半): 周期生成(OKR-01)、年 / 季 / 月目标录入与校验(OKR-02 / 03 / 04)、两种自动 KR 类型(OKR-05)。
// 周时间规划 / 我的本周 / 自动计算 / 树视图 / 团队向下看 / 新旧切换留给 0.8.10 及以后; 现有周 OKR(/api/okr)不动。
//
//   GET  /periods?year=&type=            周期列表(登录可读; 页面只给 ADMIN)
//   POST /periods/generate { year }      生成某年周期(ADMIN; 唯一键幂等, 重复生成 0 新增)
//   GET  /goals?level=&period=&userId=   某人某期目标(本人 / ADMIN / 本团队主管 / 代管, 其余 403)
//   POST /goals { level, period, objectives, reason?, targetUserId? }   保存(年度 = 草稿; 季 / 月 = 生效)
//   POST /goals/submit { period, objectives?, targetUserId? }          提交年度目标
//   POST /goals/confirm { period, userId }                             主管确认(主管评分范围; 非 ADMIN 不能确认自己)
//   POST /goals/lock { period, userId }                                ADMIN 手动锁定(自动锁定是 P0-b)
//   GET  /goals/team?period=                                            团队确认列表(主管评分范围)
//   GET  /goals/audit?level=&period=&userId=                            修改记录(本人 / 主管评分范围)
// 年度目标锁定后的变更申请走 /api/okr/plan/changes(带 period)。
// 助手(MCP)只能读, 写接口一律 403(与周 OKR 计划同一原则)。
//
// 0.8.10(P0-a 第二半): 周时间规划(OKR-06 / 07 / 08 / 09)+ 我的本周的计划 h / 已用 h(OKR-13)。口径见 services/okr27Plan.js
//   GET  /time-plan?week=2027-W02&userId=     某人这周的规划(条目、可用工时、状态、可挂的 KR); 看别人同年度目标的范围
//   PUT  /time-plan?week=  { availableHours?, availableReasonType?, availableReason?, note?, items }   保存(草稿只查格式; 已提交的按提交口径)
//   POST /time-plan/submit { week, ...同 PUT; 不带 items = 按已存的提交 }                           提交(即生效, 不要主管确认)
//   GET  /time-plan/candidates?week=&tab=tasks|pool|projects|chores|krs&q=&page=                    添加条目的 5 个来源
//   GET  /time-plan/actuals?week=&userId=&live=   计划 vs 实际(0.8.11 OKR-11 完整匹配: 功能 → 文档 → 事务类分类, 其余计划外);
//                                              已结算的周返回结算快照(live=1 强制实时)
//
// 0.8.11(P0-b1): 工时自动匹配(OKR-11)、自动达成计算与月结(OKR-12)、我的 OKR 树(OKR-14)。口径见 services/okr27Calc.js
//   POST   /time-plan/suggestions { week, timesheetId }   计划外工时「加入下周规划」(先存成下周建议; 只能本人)
//   DELETE /time-plan/suggestions/:id                     删掉一条建议(只能本人)
//   GET    /tree?year=&userId=                            我的 OKR 树: 年 → 季 → 月 → 周, 每层进度 + 时间进度 + 颜色(看别人同目标的范围)
//   GET    /krs/:id/breakdown                             KR 明细抽屉: 功能 · 工时 · 周规划条目(看这条 KR 所属人的范围)
//
// 0.8.13(P0-b2): 复制上周未完成项 + 下周建议(OKR-10)、团队向下看 + 催交(OKR-15)、年度自动锁定(5.1)。口径见 services/okr27Carry.js / okr27Team.js / okr27YearLock.js
//   POST /time-plan/copy-last { week, items? }   可带入清单(只算不写): 上周未完成且功能未完成的条目, 计划工时 = max(1, 上周计划 − 实际), 跨月 KR 清空标 needsKr, 本周已有的跳过(skipped)
//   GET  /time-plan/suggestions?week=            下周建议: 上周计划外的功能 / 两周内到期 / 我负责的文档里还没排进规划的功能
//   GET  /team/week?week=&team=&project=&onlyUnsubmitted=&unplannedOver=   团队向下看(ADMIN 全部 / MANAGER 本团队 / 项目负责人只看自己项目上的条目与工时, 其余 403)
//   POST /team/remind { week, userId }           催交(同一人 1 小时内只一次, 429)
//   POST /admin/year-lock-tick                    ADMIN 手动跑一次年度自动锁定(cron 每天 02:00 跑同一个)
//   GET /time-plan、/time-plan/actuals 多一个 projectId: 项目负责人看别人时只给挂在自己项目上的条目与工时
//
// 0.8.14(P1-a): 自评备注 + 主管复核(OKR-17)、计划变更留痕(OKR-18)、周结算卡(OKR-19)。口径见 services/okr27Review.js / okr27PlanChange.js / okr27Settlement.js
//   POST /krs/:id/note   { periodId?, content }                       自评备注(本人; ≤500 字, 空 = 清掉; 不改数字)
//   POST /krs/:id/review { periodId?, reviewedProgress(0–1), reason }  主管复核(主管评分范围 / ADMIN; 原因 10–500 字, 否则 422; 只增不改)
//   GET  /krs/:id/reviews                                              复核记录(原值 / 新值 / 原因 / 操作人 / 时间; 看这条 KR 的范围)
//   PUT  /time-plan 多一个 changeReason: 已提交的规划有改动时必填(4–200 字, 422), 字段级旧 → 新写进 okr_plan_audit(TIME_PLAN / TIME_ITEM); 已结算 409 PLAN_SETTLED
//   GET  /time-plan/audit?week=&userId=                                时间规划修改记录(本人 / 主管, 其余 403)
//   GET  /week-settlement?week=&userId=                                周结算卡(本人 / 主管 / ADMIN): 功能 · 文档 · 工时(按项目 / KR / 计划外)· 计划 vs 实际 · 补充说明
//   POST /week-settlement/note { week, content }                       结算卡补充说明(本人, ≤500 字)
//
// 0.8.15(P1-b): 风险提醒(OKR-20)、对齐视图(OKR-21)、导出(OKR-22)。口径见 services/okr27Risk.js / okr27Align.js / okr27Export.js
//   GET  /risk?asOf=                            我的风险(实时; 4 条规则, 红 / 黄条 + 去处理链接; 免提交名单 exempt=true 不算)
//   GET  /team/risk?team=&asOf=                 团队风险(主管本团队 / ADMIN 全部; 按规则分组名单, total = 「风险 N」徽标)
//   POST /admin/risk-tick                       ADMIN 手动跑一次每日 09:00 的扫描 + 推送(同一人同一规则每天只推 1 次)
//   GET  /align-goals?year=&level=              当年的公司 / 部门 O(「对齐到」下拉 / 对齐页)
//   POST /align-goals { level, year, title, description?, teamId?, parentObjectiveId? }   建公司 O(ADMIN)/ 部门 O(ADMIN / 部门负责人)
//   PUT  /align-goals/:id { title?, description?, parentObjectiveId? } · DELETE /align-goals/:id(下面挂着 O → 409)
//   PUT  /goals/:id/alignment { parentObjectiveId | null }   年度 O「对齐到」(只能指向当年的公司 / 部门 O, 否则 422)
//   GET  /align?year=                           对齐树: 公司 O → 部门 O → 个人 O, 达成 % + 投入 h(子节点之和); 看不了的人只显示「1 人」
//   GET  /export?scope=personal-year|team-month|week-plan&format=xlsx|docx&year=&month=&week=&userId=&team=
//                                               导出(权限同个人页 / 团队页; 无权 403「无权导出该成员」; >5000 行按月拆表, 响应头 X-Okr-Export-Split)
//
// 0.8.16(P2): 价值折算(OKR-23)、目标 / 规划模板(OKR-24)。移动端打磨(OKR-25)只改前端。口径见 services/okr27Value.js / okr27Templates.js
//   GET  /value?scope=person&userId=&year=&period=   个人交付价值: total + byMonth + byProject + byKr(本人 / 主管评分范围 / ADMIN, 其余 403 VALUE_FORBIDDEN)
//   GET  /value?scope=team&period=2027-W02&userIds=1,2,3   团队列: 只返回看得见的人(rows[userId]), 看不见的人不返回字段
//   GET  /value-settings                             当前口径(A / B / C, 默认 C)+ 上次重算
//   PUT  /value-settings { method, year? }           切换口径(ADMIN): 存 app_settings okr27.valueMethod → 全年重算, 返回人数 / 耗时
//   0.8.17: 月结(次月 5 日 02:00)时价值也冻结到 okr27_value_snapshots; 已结算月读快照(带 locked), 切换口径只影响未结算月。
//   GET  /value-settings?year= 多返回 locks(该年已冻结的期 / 人数 / 口径)
//   POST /value-settings/resettle { period }         ADMIN 重算已结算月(按当前口径覆盖快照, 写审计 okr27.value.resettle); 未结算 409 VALUE_NOT_SETTLED
//   GET  /templates?kind=YEAR_GOAL|WEEK_PLAN         内置 + 公共 + 我的
//   GET  /templates/:id                              单份(预览)
//   POST /templates { kind, name, roleTag?, isPublic?, content }   建(公共只有 ADMIN)
//   PUT  /templates/:id · DELETE /templates/:id      改 / 删(公共只有 ADMIN, 私有只有本人, 其余 403 TEMPLATE_FORBIDDEN; 内置不能改)
import express from 'express'
import { internalAuth } from '../lib/auth.js'
import { logInternalAction } from '../lib/audit.js'
import { OkrRuleError, shanghaiDateKey } from '../services/okrRules.js'
import { resolveOkrTarget, managerScoreScope, scopeCovers } from '../services/okrAccess.js'
import { Okr27Error, quarterOfMonth } from '../services/okr27Rules.js'
import { listPeriods, generatePeriods, assertGeneratableYear, nextGeneratableYear, okr27StartDate } from '../services/okr27Periods.js'
import {
  resolvePeriod, goalsView, saveGoals, confirmYear, lockYear, goalTeam, goalAudit, currentPayload, assertCanView
} from '../services/okr27Goals.js'
import prisma from '../lib/prisma.js'
import { resolveWeekPeriod, planView, savePlan, candidates, actuals, addSuggestion, removeSuggestion } from '../services/okr27Plan.js'
import { ownerTree, krBreakdown } from '../services/okr27Calc.js'
import { copyLast, nextWeekSuggestions } from '../services/okr27Carry.js'
import { teamWeek, remindPlan, projectScopeFor, teamAccess, REMIND_ACTION } from '../services/okr27Team.js'
import { okr27YearLockTick, yearLockDate } from '../services/okr27YearLock.js'
import { saveNote, reviewKr, reviewHistory, canReview, loadKr } from '../services/okr27Review.js'
import { planAudit, assertCanSeePlanAudit } from '../services/okr27PlanChange.js'
import { weekSettlement, saveWeeklyNote } from '../services/okr27Settlement.js'
import { pushNotification } from '../lib/notify.js'
import { myRisks, teamRisks, okr27RiskTick, parseAsOf } from '../services/okr27Risk.js'
import { teamMemberIds } from '../services/okr27Team.js'
import { createAlignGoal, updateAlignGoal, deleteAlignGoal, listAlignGoals, setAlignment, alignTree } from '../services/okr27Align.js'
import { export27, SPLIT_NOTICE } from '../services/okr27Export.js'
import { personValue, teamValue, valueSettings, setValueMethod, resettleValuePeriod, periodByKey, valueScope, canSeeValue } from '../services/okr27Value.js'
import { listTemplates27, getTemplate27, createTemplate27, updateTemplate27, deleteTemplate27 } from '../services/okr27Templates.js'

const router = express.Router()
router.use(internalAuth)

const ok = (res, data) => res.json({ code: 0, data })

function fail(res, e, scope) {
  if (e instanceof OkrRuleError) {
    return res.status(e.status).json({ code: e.code, ...(e.errName ? { error: e.errName } : {}), message: e.message, ...(e.data !== undefined ? { data: e.data } : {}) })
  }
  console.error(`[okr27 ${scope}]`, e)
  res.status(500).json({ code: 9001, message: e.message })
}

const viaAssistant = req => req.user?.via === 'mcp'
const isAdmin = req => req.user?.role === 'ADMIN'

function humanOnly(what) {
  return (req, res, next) => {
    if (!viaAssistant(req)) return next()
    res.status(403).json({ code: 8406, error: 'GOAL_FORBIDDEN', message: `助手不能代${what}，请本人在 OKR 目标页面上操作` })
  }
}

/** 没传 period 时的默认: 当年 / 当季 / 当月(早于 okr27.startDate 的用起始日那一期) */
async function periodParam(level, raw) {
  if (raw != null && raw !== '') return raw
  const start = await okr27StartDate()
  const today = shanghaiDateKey()
  const d = today < start ? start : today
  const y = d.slice(0, 4)
  const m = Number(d.slice(5, 7))
  if (level === 'QUARTER') return `${y}-Q${quarterOfMonth(m)}`
  if (level === 'MONTH') return `${y}-${String(m).padStart(2, '0')}`
  return y
}

const levelOf = raw => String(raw || 'YEAR').toUpperCase()

/** 被查看 / 被确认的人: query.userId / body.userId, 缺省自己 */
function subjectOf(req) {
  const raw = req.body?.userId ?? req.query.userId
  if (raw == null || raw === '') return String(req.user.id)
  if (!/^\d+$/.test(String(raw))) throw new Okr27Error('BAD_REQUEST', 'userId 不合法')
  return String(raw)
}

const onBehalfOf = t => (t.onBehalf ? { ownerId: t.ownerId, operatorId: t.operatorId } : null)

// ---------------------------------------------------------------- 周期(OKR-01)

router.get('/periods', async (req, res) => {
  try {
    const start = await okr27StartDate()
    const raw = req.query.year
    const year = raw == null || raw === '' ? Math.max(Number(shanghaiDateKey().slice(0, 4)), Number(start.slice(0, 4))) : Number(raw)
    if (!Number.isInteger(year) || year < 2000 || year > 2999) throw new Okr27Error('BAD_REQUEST', 'year 要是 2000–2999 的整数')
    const type = req.query.type ? String(req.query.type).toUpperCase() : undefined
    if (type && !['YEAR', 'QUARTER', 'MONTH', 'WEEK'].includes(type)) throw new Okr27Error('BAD_REQUEST', 'type 只能是 YEAR / QUARTER / MONTH / WEEK')
    const data = await listPeriods(year, { type })
    ok(res, { ...data, startDate: start, generatable: { min: 2000, max: nextGeneratableYear(new Date(), start) }, can: { generate: isAdmin(req) && !viaAssistant(req) } })
  } catch (e) { fail(res, e, 'periods') }
})

router.post('/periods/generate', humanOnly('生成 OKR 周期'), async (req, res) => {
  try {
    if (!isAdmin(req)) throw new Okr27Error('GOAL_FORBIDDEN', '只有管理员能生成 OKR 周期')
    const year = Number(req.body?.year)
    assertGeneratableYear(year, new Date(), await okr27StartDate())
    const r = await generatePeriods(year)
    await logInternalAction(req, 'okr27.periods.generate', { resourceType: 'okr27_period', details: { year, created: r.created, createdTotal: r.createdTotal, total: r.total } })
    ok(res, r)
  } catch (e) { fail(res, e, 'periods/generate') }
})

// ---------------------------------------------------------------- 目标(OKR-02 / 03 / 04 / 05)

router.get('/goals', async (req, res) => {
  try {
    const level = levelOf(req.query.level)
    const period = await resolvePeriod(level, await periodParam(level, req.query.period))
    ok(res, await goalsView({ viewer: req.user, viaAssistant: viaAssistant(req), ownerId: subjectOf(req), level, period }))
  } catch (e) { fail(res, e, 'goals') }
})

async function write(req, res, { submit }) {
  const level = submit ? 'YEAR' : levelOf(req.body?.level)
  const period = await resolvePeriod(level, req.body?.period)
  const t = await resolveOkrTarget(req.user, req.body?.targetUserId, { viaAssistant: viaAssistant(req) })
  let objectives = req.body?.objectives
  if (submit && (objectives === undefined || objectives === null)) objectives = await currentPayload(period, t.ownerId)
  const r = await saveGoals({ target: t, level, period, objectives, reason: req.body?.reason, submit })
  if (submit || t.onBehalf || r.reverted || r.diffs.length) {
    await logInternalAction(req, submit ? 'okr27.goals.submit' : 'okr27.goals.save', {
      resourceType: 'okr27_period', resourceId: period.id,
      details: { level, period: req.body?.period, diffCount: r.diffs.length, ...(r.status ? { status: r.status } : {}), ...(r.reverted ? { reverted: true } : {}), ...(t.onBehalf ? { ownerId: t.ownerId, onBehalf: true } : {}) }
    })
  }
  const view = await goalsView({ viewer: req.user, ownerId: t.ownerId, level, period })
  ok(res, { ...view, saved: { diffCount: r.diffs.length, status: r.status, submitted: r.submitted, reverted: r.reverted }, onBehalfOf: onBehalfOf(t) })
}

router.post('/goals', humanOnly('保存目标'), async (req, res) => {
  try { await write(req, res, { submit: false }) } catch (e) { fail(res, e, 'goals post') }
})

router.post('/goals/submit', humanOnly('提交年度目标'), async (req, res) => {
  try { await write(req, res, { submit: true }) } catch (e) { fail(res, e, 'goals/submit') }
})

/** 主管确认 / 锁定的对象: body.userId 必填 */
function targetUserOf(req) {
  const raw = req.body?.userId
  if (raw == null || raw === '' || !/^\d+$/.test(String(raw))) throw new Okr27Error('BAD_REQUEST', 'userId 必填(要处理谁的年度目标)')
  return String(raw)
}

router.post('/goals/confirm', humanOnly('确认年度目标'), async (req, res) => {
  try {
    const period = await resolvePeriod('YEAR', req.body?.period)
    const ownerId = targetUserOf(req)
    const self = ownerId === String(req.user.id)
    const scope = await managerScoreScope(req.user)
    if ((self && !isAdmin(req)) || !scopeCovers(scope, ownerId)) {
      throw new Okr27Error('GOAL_FORBIDDEN', '只有管理员或本团队主管能确认年度目标(主管不能确认自己的)')
    }
    await confirmYear({ period, ownerId, actorId: req.user.id })
    await logInternalAction(req, 'okr27.goals.confirm', { resourceType: 'okr27_period', resourceId: period.id, details: { period: req.body?.period, ownerId, ...(self ? { selfConfirm: true } : {}) } })
    ok(res, await goalsView({ viewer: req.user, ownerId, level: 'YEAR', period }))
  } catch (e) { fail(res, e, 'goals/confirm') }
})

router.post('/goals/lock', humanOnly('锁定年度目标'), async (req, res) => {
  try {
    if (!isAdmin(req)) throw new Okr27Error('GOAL_FORBIDDEN', '只有管理员能手动锁定年度目标')
    const period = await resolvePeriod('YEAR', req.body?.period)
    const ownerId = targetUserOf(req)
    await lockYear({ period, ownerId, actorId: req.user.id })
    await logInternalAction(req, 'okr27.goals.lock', { resourceType: 'okr27_period', resourceId: period.id, details: { period: req.body?.period, ownerId } })
    ok(res, await goalsView({ viewer: req.user, ownerId, level: 'YEAR', period }))
  } catch (e) { fail(res, e, 'goals/lock') }
})

router.get('/goals/team', async (req, res) => {
  try {
    const period = await resolvePeriod('YEAR', await periodParam('YEAR', req.query.period))
    ok(res, await goalTeam({ viewer: req.user, period }))
  } catch (e) { fail(res, e, 'goals/team') }
})

router.get('/goals/audit', async (req, res) => {
  try {
    const level = levelOf(req.query.level)
    const period = await resolvePeriod(level, await periodParam(level, req.query.period))
    const ownerId = subjectOf(req)
    if (ownerId !== String(req.user.id) && !scopeCovers(await managerScoreScope(req.user), ownerId)) {
      throw new Okr27Error('GOAL_FORBIDDEN', '只能看自己的修改记录；主管看本团队，管理员看全部')
    }
    const owner = await prisma.user.findUnique({ where: { id: BigInt(ownerId) }, select: { id: true, role: true } })
    if (owner) await assertCanView(req.user, owner)
    ok(res, { ownerId, ...(await goalAudit(period, ownerId, { limit: req.query.limit })) })
  } catch (e) { fail(res, e, 'goals/audit') }
})

// ---------------------------------------------------------------- 周时间规划(OKR-06 / 07 / 08 / 09 / 13)

function planHumanOnly(what) {
  return (req, res, next) => {
    if (!viaAssistant(req)) return next()
    res.status(403).json({ code: 8425, error: 'PLAN_FORBIDDEN', message: `助手不能代${what}，请本人在「我的本周」页面上操作` })
  }
}

const weekParam = req => req.query.week ?? req.body?.week

/**
 * 看别人的规划 / 实际时的项目范围: 带 projectId → 只看这个项目(ADMIN / 该项目负责人); 不带且同年度目标的范围看不了 →
 * 项目负责人只看挂在自己项目上的(0.8.13 OKR-15); 都不行 → 原样 403
 */
async function planScope(req, ownerId, wk) {
  const projectId = req.query.projectId
  if (ownerId === String(req.user.id) && (projectId == null || projectId === '')) return null
  if (projectId != null && projectId !== '') return projectScopeFor(req.user, ownerId, wk, projectId)
  const owner = await prisma.user.findUnique({ where: { id: BigInt(ownerId) }, select: { id: true, role: true } })
  if (!owner) throw new Okr27Error('BAD_REQUEST', '用户不存在')
  try {
    await assertCanView(req.user, owner, { viaAssistant: viaAssistant(req) })
    return null
  } catch (e) {
    if (viaAssistant(req)) throw e
    const scope = await projectScopeFor(req.user, ownerId, wk)
    if (!scope) throw e
    return scope
  }
}

router.get('/time-plan', async (req, res) => {
  try {
    const wk = await resolveWeekPeriod(weekParam(req))
    const ownerId = subjectOf(req)
    const projectScope = await planScope(req, ownerId, wk)
    const view = await planView({ viewer: req.user, viaAssistant: viaAssistant(req), ownerId, wk, projectScope })
    // 0.8.13: 「OKR → 团队」入口(ADMIN / 有团队范围 / 项目负责人才显示)
    if (ownerId === String(req.user.id) && !viaAssistant(req)) view.can.teamView = (await teamAccess(req.user)).any
    // 0.8.14 OKR-18「修改记录」入口: 本人 / 主管
    view.can.audit = !projectScope && await assertCanSeePlanAudit(req.user, ownerId, { viaAssistant: viaAssistant(req) }).then(() => true, () => false)
    ok(res, view)
  } catch (e) { fail(res, e, 'time-plan') }
})

/** 提交时不带 items: 用已存的那一版(可用工时 / 原因 / 条目原样) */
async function storedBody(userId, wk) {
  const v = await planView({ viewer: { id: userId }, ownerId: userId, wk })
  return {
    availableHours: v.plan?.availableHours, availableReasonType: v.plan?.availableReasonType, availableReason: v.plan?.availableReason, note: v.plan?.note,
    items: v.items.map(i => ({ ...i, status: i.statusSource === 'MANUAL' ? i.status : null }))
  }
}

async function writePlan(req, res, submit) {
  if (req.body?.userId != null && String(req.body.userId) !== String(req.user.id)) throw new Okr27Error('PLAN_FORBIDDEN', '时间规划只能本人编辑')
  const wk = await resolveWeekPeriod(weekParam(req))
  const body = submit && !Array.isArray(req.body?.items) ? await storedBody(req.user.id, wk) : req.body
  const r = await savePlan({ userId: req.user.id, wk, body, submit })
  if (r.submitted || r.resaved) {
    await logInternalAction(req, r.submitted ? 'okr27.timeplan.submit' : 'okr27.timeplan.save', {
      resourceType: 'okr27_time_plan', resourceId: r.planId,
      details: { week: `${wk.week.year}-W${String(wk.week.weekNo).padStart(2, '0')}`, status: r.status, lateSubmit: r.lateSubmit, plannedHours: r.summary.plannedHours, availableHours: r.summary.availableHours, items: r.summary.itemCount, unassignedHours: r.summary.unassignedHours, links: r.links, ...(r.changes?.length ? { changes: r.changes.length } : {}) }
    })
  }
  const view = await planView({ viewer: req.user, ownerId: String(req.user.id), wk })
  view.can.audit = true
  ok(res, { ...view, saved: { submitted: r.submitted, resaved: r.resaved, lateSubmit: r.lateSubmit, links: r.links, changes: r.changes || [] } })
}

router.put('/time-plan', planHumanOnly('编辑时间规划'), async (req, res) => {
  try { await writePlan(req, res, false) } catch (e) { fail(res, e, 'time-plan put') }
})

router.post('/time-plan/submit', planHumanOnly('提交时间规划'), async (req, res) => {
  try { await writePlan(req, res, true) } catch (e) { fail(res, e, 'time-plan/submit') }
})

router.get('/time-plan/candidates', async (req, res) => {
  try {
    const wk = await resolveWeekPeriod(weekParam(req))
    const tab = String(req.query.tab || 'tasks').toLowerCase()
    ok(res, await candidates({ userId: req.user.id, wk, tab, q: req.query.q, page: req.query.page }))
  } catch (e) { fail(res, e, 'time-plan/candidates') }
})

router.get('/time-plan/actuals', async (req, res) => {
  try {
    const wk = await resolveWeekPeriod(weekParam(req))
    const ownerId = subjectOf(req)
    const projectScope = await planScope(req, ownerId, wk)
    const live = ['1', 'true'].includes(String(req.query.live || ''))
    ok(res, await actuals({ ownerId, wk, live, projectIds: projectScope }))
  } catch (e) { fail(res, e, 'time-plan/actuals') }
})

// 0.8.14 OKR-18 时间规划修改记录(本人 / 主管; 其他人 403)
router.get('/time-plan/audit', async (req, res) => {
  try {
    const wk = await resolveWeekPeriod(weekParam(req))
    const ownerId = subjectOf(req)
    await assertCanSeePlanAudit(req.user, ownerId, { viaAssistant: viaAssistant(req) })
    ok(res, await planAudit({ ownerId, wk, limit: req.query.limit }))
  } catch (e) { fail(res, e, 'time-plan/audit') }
})

// ---------------------------------------------------------------- 周结算卡(OKR-19)

router.get('/week-settlement', async (req, res) => {
  try {
    const wk = await resolveWeekPeriod(weekParam(req))
    ok(res, await weekSettlement({ viewer: req.user, viaAssistant: viaAssistant(req), ownerId: subjectOf(req), wk }))
  } catch (e) { fail(res, e, 'week-settlement') }
})

router.post('/week-settlement/note', planHumanOnly('写结算卡补充说明'), async (req, res) => {
  try {
    if (req.body?.userId != null && String(req.body.userId) !== String(req.user.id)) throw new Okr27Error('PLAN_FORBIDDEN', '结算卡的补充说明只能本人写')
    const wk = await resolveWeekPeriod(weekParam(req))
    ok(res, await saveWeeklyNote({ userId: req.user.id, wk, content: req.body?.content }))
  } catch (e) { fail(res, e, 'week-settlement/note') }
})

// 0.8.13 OKR-10 复制上周未完成项(只算不写, 本人; 页面把结果加进编辑表单, 保存时才落库)
router.post('/time-plan/copy-last', planHumanOnly('复制上周未完成项'), async (req, res) => {
  try {
    if (req.body?.userId != null && String(req.body.userId) !== String(req.user.id)) throw new Okr27Error('PLAN_FORBIDDEN', '时间规划只能本人编辑')
    const wk = await resolveWeekPeriod(weekParam(req))
    const items = Array.isArray(req.body?.items) ? req.body.items : null
    ok(res, await copyLast({ userId: req.user.id, wk, items }))
  } catch (e) { fail(res, e, 'time-plan/copy-last') }
})

// 0.8.13 OKR-10 下周建议(本人)
router.get('/time-plan/suggestions', async (req, res) => {
  try {
    const wk = await resolveWeekPeriod(weekParam(req))
    ok(res, await nextWeekSuggestions({ userId: req.user.id, wk }))
  } catch (e) { fail(res, e, 'time-plan/suggestions get') }
})

router.post('/time-plan/suggestions', planHumanOnly('加入下周规划'), async (req, res) => {
  try {
    const wk = await resolveWeekPeriod(weekParam(req))
    const r = await addSuggestion({ userId: req.user.id, wk, timesheetId: req.body?.timesheetId })
    ok(res, r)
  } catch (e) { fail(res, e, 'time-plan/suggestions') }
})

router.delete('/time-plan/suggestions/:id', planHumanOnly('删除下周建议'), async (req, res) => {
  try { ok(res, await removeSuggestion({ userId: req.user.id, id: req.params.id })) } catch (e) { fail(res, e, 'time-plan/suggestions delete') }
})

// ---------------------------------------------------------------- 团队向下看 / 催交(OKR-15)

const flag = v => ['1', 'true', 'yes'].includes(String(v ?? '').toLowerCase())

router.get('/team/week', async (req, res) => {
  try {
    const wk = await resolveWeekPeriod(weekParam(req))
    ok(res, await teamWeek({
      viewer: req.user, wk, teamId: req.query.team || null, projectId: req.query.project || null,
      onlyUnsubmitted: flag(req.query.onlyUnsubmitted), unplannedOver: flag(req.query.unplannedOver)
    }))
  } catch (e) { fail(res, e, 'team/week') }
})

router.post('/team/remind', planHumanOnly('催交时间规划'), async (req, res) => {
  try {
    const wk = await resolveWeekPeriod(weekParam(req))
    const userId = req.body?.userId
    const r = await remindPlan({
      viewer: req.user, wk, userId,
      logAudit: details => logInternalAction(req, REMIND_ACTION, { resourceType: 'user', resourceId: String(userId), details })
    })
    ok(res, r)
  } catch (e) { fail(res, e, 'team/remind') }
})

// ---------------------------------------------------------------- 年度自动锁定(5.1)

router.post('/admin/year-lock-tick', humanOnly('跑年度自动锁定'), async (req, res) => {
  try {
    if (!isAdmin(req)) throw new Okr27Error('GOAL_FORBIDDEN', '只有管理员能手动跑年度自动锁定')
    const r = await okr27YearLockTick(new Date())
    await logInternalAction(req, 'okr27.goals.lock-tick', { resourceType: 'okr27_period', details: { scanned: r.scanned, locked: r.locked.length, reminded: r.reminded.length } })
    ok(res, r)
  } catch (e) { fail(res, e, 'admin/year-lock-tick') }
})

router.get('/year-lock', async (req, res) => {
  try {
    const start = await okr27StartDate()
    const raw = req.query.year
    const year = raw == null || raw === '' ? Math.max(Number(shanghaiDateKey().slice(0, 4)), Number(start.slice(0, 4))) : Number(raw)
    if (!Number.isInteger(year) || year < 2000 || year > 2999) throw new Okr27Error('BAD_REQUEST', 'year 要是 2000–2999 的整数')
    ok(res, { year, lockDate: await yearLockDate(year), confirmLockDays: 7, remindDays: 3 })
  } catch (e) { fail(res, e, 'year-lock') }
})

// ---------------------------------------------------------------- 我的 OKR 树 / KR 明细(OKR-12 / 14)

/** 看别人: 同年度目标的范围(本人 / ADMIN / 主管评分范围 / 代管), 其余 403 */
async function assertSubject(req, ownerId) {
  if (String(ownerId) === String(req.user.id)) return
  const owner = await prisma.user.findUnique({ where: { id: BigInt(ownerId) }, select: { id: true, role: true } })
  if (!owner) throw new Okr27Error('BAD_REQUEST', '用户不存在')
  await assertCanView(req.user, owner, { viaAssistant: viaAssistant(req) })
}

router.get('/tree', async (req, res) => {
  try {
    const start = await okr27StartDate()
    const raw = req.query.year
    const year = raw == null || raw === '' ? Math.max(Number(shanghaiDateKey().slice(0, 4)), Number(start.slice(0, 4))) : Number(raw)
    if (!Number.isInteger(year) || year < 2000 || year > 2999) throw new Okr27Error('BAD_REQUEST', 'year 要是 2000–2999 的整数')
    const ownerId = subjectOf(req)
    await assertSubject(req, ownerId)
    // 0.8.14 OKR-17: 「写备注」只给本人, 「复核」只给主管评分范围 / ADMIN(不能复核自己的, ADMIN 除外)
    const can = { note: ownerId === String(req.user.id) && !viaAssistant(req), review: await canReview(req.user, ownerId, { viaAssistant: viaAssistant(req) }) }
    ok(res, await ownerTree({ ownerId, year, can }))
  } catch (e) { fail(res, e, 'tree') }
})

router.get('/krs/:id/breakdown', async (req, res) => {
  try {
    if (!/^\d+$/.test(String(req.params.id))) throw new Okr27Error('BAD_REQUEST', 'KR id 不合法')
    const kr = await prisma.okrKeyResult.findUnique({ where: { id: BigInt(req.params.id) }, select: { objective: { select: { ownerId: true, periodId: true } } } })
    if (!kr || kr.objective?.periodId == null) throw new Okr27Error('BAD_REQUEST', 'KR 不存在或不是年 / 季 / 月目标的 KR')
    await assertSubject(req, String(kr.objective.ownerId))
    ok(res, await krBreakdown({ krId: req.params.id }))
  } catch (e) { fail(res, e, 'krs/breakdown') }
})

// ---------------------------------------------------------------- 自评备注 / 主管复核(OKR-17)

router.post('/krs/:id/note', humanOnly('写自评备注'), async (req, res) => {
  try {
    const r = await saveNote({ viewer: req.user, krId: req.params.id, periodId: req.body?.periodId, content: req.body?.content })
    ok(res, r)
  } catch (e) { fail(res, e, 'krs/note') }
})

router.post('/krs/:id/review', humanOnly('复核 KR'), async (req, res) => {
  try {
    const r = await reviewKr({ viewer: req.user, krId: req.params.id, periodId: req.body?.periodId, reviewedProgress: req.body?.reviewedProgress, reason: req.body?.reason })
    const { kr, ownerId } = await loadKr(req.params.id)
    await logInternalAction(req, 'okr27.kr.review', {
      resourceType: 'okr_key_result', resourceId: String(kr.id),
      details: { ownerId, period: r.review.period, autoProgress: r.review.autoProgress, reviewedProgress: r.review.reviewedProgress, reason: r.review.reason, reviewId: r.review.id }
    })
    const pct = v => (v == null ? '—' : `${Math.round(v * 100)}%`)
    const me = await prisma.user.findUnique({ where: { id: BigInt(req.user.id) }, select: { name: true, username: true } })
    await pushNotification({
      userId: ownerId, actorId: String(req.user.id), type: 'OKR27_KR_REVIEWED', channels: ['site'], data: { krId: String(kr.id), reviewId: r.review.id },
      title: `KR「${kr.title}」已被复核为 ${pct(r.review.reviewedProgress)}`,
      body: `${me?.name || me?.username || '主管'} 把 ${r.review.period} 的 KR「${kr.title}」从系统值 ${pct(r.review.autoProgress)} 修正为 ${pct(r.review.reviewedProgress)}，原因：${r.review.reason}`,
      link: `/admin/okr/tree?year=${kr.objective.period.year}`
    }).catch(e => console.error('[okr27 review notify]', e.message))
    ok(res, r)
  } catch (e) { fail(res, e, 'krs/review') }
})

router.get('/krs/:id/reviews', async (req, res) => {
  try {
    const { ownerId } = await loadKr(req.params.id)
    await assertSubject(req, ownerId)
    ok(res, { ...(await reviewHistory(req.params.id)), ownerId, can: { review: await canReview(req.user, ownerId, { viaAssistant: viaAssistant(req) }) } })
  } catch (e) { fail(res, e, 'krs/reviews') }
})

// ---------------------------------------------------------------- 风险提醒(OKR-20)

/** ?asOf=: 测试 / 回看某一时刻的扫描结果(只影响「现在」, 不放宽权限) */
function asOfParam(req) {
  const raw = req.query.asOf
  if (raw == null || raw === '') return new Date()
  const d = parseAsOf(raw)
  if (!d) throw new Okr27Error('BAD_REQUEST', 'asOf 格式: YYYY-MM-DD 或 YYYY-MM-DDTHH:mm(上海时间)')
  return d
}

router.get('/risk', async (req, res) => {
  try { ok(res, await myRisks({ userId: req.user.id, now: asOfParam(req) })) } catch (e) { fail(res, e, 'risk') }
})

router.get('/team/risk', async (req, res) => {
  try {
    ok(res, await teamRisks({ viewer: req.user, teamId: req.query.team || null, now: asOfParam(req), teamAccess, teamMemberIds }))
  } catch (e) { fail(res, e, 'team/risk') }
})

router.post('/admin/risk-tick', humanOnly('跑风险扫描'), async (req, res) => {
  try {
    if (!isAdmin(req)) throw new Okr27Error('GOAL_FORBIDDEN', '只有管理员能手动跑风险扫描')
    const r = await okr27RiskTick(new Date())
    await logInternalAction(req, 'okr27.risk.tick', { resourceType: 'okr27_period', details: { scanned: r.scanned, hits: r.hits, pushed: r.pushed, summaries: r.summaries, ms: r.ms } })
    ok(res, r)
  } catch (e) { fail(res, e, 'admin/risk-tick') }
})

// ---------------------------------------------------------------- 对齐视图(OKR-21)

const yearParam = async (raw) => {
  const start = await okr27StartDate()
  const year = raw == null || raw === '' ? Math.max(Number(shanghaiDateKey().slice(0, 4)), Number(start.slice(0, 4))) : Number(raw)
  if (!Number.isInteger(year) || year < 2000 || year > 2999) throw new Okr27Error('BAD_REQUEST', 'year 要是 2000–2999 的整数')
  return year
}

router.get('/align-goals', async (req, res) => {
  try { ok(res, await listAlignGoals({ viewer: req.user, year: await yearParam(req.query.year), level: req.query.level || null })) } catch (e) { fail(res, e, 'align-goals') }
})

router.post('/align-goals', humanOnly('建公司 / 部门 O'), async (req, res) => {
  try {
    const r = await createAlignGoal({ viewer: req.user, body: req.body || {} })
    await logInternalAction(req, 'okr27.align.create', { resourceType: 'okr_objective', resourceId: r.id, details: { level: r.level, year: r.year, title: r.title, teamId: r.teamId, parentObjectiveId: r.parentObjectiveId } })
    ok(res, r)
  } catch (e) { fail(res, e, 'align-goals post') }
})

router.put('/align-goals/:id', humanOnly('改公司 / 部门 O'), async (req, res) => {
  try {
    const r = await updateAlignGoal({ viewer: req.user, id: req.params.id, body: req.body || {} })
    await logInternalAction(req, 'okr27.align.update', { resourceType: 'okr_objective', resourceId: r.id, details: { title: r.title } })
    ok(res, r)
  } catch (e) { fail(res, e, 'align-goals put') }
})

router.delete('/align-goals/:id', humanOnly('删公司 / 部门 O'), async (req, res) => {
  try {
    const r = await deleteAlignGoal({ viewer: req.user, id: req.params.id })
    await logInternalAction(req, 'okr27.align.delete', { resourceType: 'okr_objective', resourceId: r.id })
    ok(res, r)
  } catch (e) { fail(res, e, 'align-goals delete') }
})

router.put('/goals/:id/alignment', humanOnly('改对齐'), async (req, res) => {
  try {
    const raw = req.body?.parentObjectiveId
    const r = await setAlignment({ viewer: req.user, objectiveId: req.params.id, parentObjectiveId: raw == null || raw === '' ? null : String(raw) })
    await logInternalAction(req, 'okr27.align.set', { resourceType: 'okr_objective', resourceId: r.objectiveId, details: { parentObjectiveId: r.parent?.id ?? null } })
    ok(res, r)
  } catch (e) { fail(res, e, 'goals/alignment') }
})

router.get('/align', async (req, res) => {
  try { ok(res, await alignTree({ viewer: req.user, year: await yearParam(req.query.year) })) } catch (e) { fail(res, e, 'align') }
})

// ---------------------------------------------------------------- 导出(OKR-22)

router.get('/export', async (req, res) => {
  try {
    const r = await export27(req.user, req.query, { viaAssistant: viaAssistant(req) })
    const d = r.data
    // 等审计落库再回包: 导出了谁的数据要查得到
    await logInternalAction(req, 'okr27.export', {
      resourceType: 'okr27_period',
      details: { scope: d.scope, format: r.format, year: d.year, ...(d.owner ? { subjectId: d.owner.id } : {}), ...(d.month ? { month: d.month } : {}), ...(d.week ? { week: d.week } : {}), ...(d.people ? { people: d.people.length } : {}), ...(r.split ? { split: r.split } : {}) }
    })
    res.setHeader('Content-Type', r.contentType)
    res.setHeader('Content-Disposition', r.disposition)
    res.setHeader('Content-Length', r.buffer.length)
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Okr-Export-Split, X-Okr-Export-Notice')
    if (r.split) {
      res.setHeader('X-Okr-Export-Split', r.split)
      res.setHeader('X-Okr-Export-Notice', encodeURIComponent(SPLIT_NOTICE))
    }
    res.end(r.buffer)
  } catch (e) { fail(res, e, 'export') }
})

// ---------------------------------------------------------------- 交付价值(OKR-23)

router.get('/value', async (req, res) => {
  try {
    const scope = String(req.query.scope || 'person').toLowerCase()
    if (scope === 'team') {
      const ids = String(req.query.userIds || '').split(',').map(s => s.trim()).filter(Boolean)
      if (!ids.length) throw new Okr27Error('BAD_REQUEST', 'userIds 必填(逗号分隔)')
      if (ids.length > 300) throw new Okr27Error('BAD_REQUEST', 'userIds 最多 300 个')
      const period = await periodByKey(req.query.period ?? req.query.week ?? req.query.month)
      return ok(res, await teamValue({ viewer: req.user, userIds: ids, period }))
    }
    if (scope !== 'person') throw new Okr27Error('BAD_REQUEST', 'scope 只能是 person / team')
    const ownerId = subjectOf(req)
    await assertSubject(req, ownerId)
    if (!canSeeValue(req.user, ownerId, await valueScope(req.user))) throw new Okr27Error('VALUE_FORBIDDEN', '交付价值只对本人、主管和管理员可见')
    const period = req.query.period ? await periodByKey(req.query.period) : null
    const year = period ? period.year : await yearParam(req.query.year)
    ok(res, { ownerId, ...(await personValue({ ownerId, year, period })) })
  } catch (e) { fail(res, e, 'value') }
})

router.get('/value-settings', async (req, res) => {
  try {
    const year = await yearParam(req.query.year)
    ok(res, await valueSettings(req.user, { viaAssistant: viaAssistant(req), year }))
  } catch (e) { fail(res, e, 'value-settings') }
})

router.put('/value-settings', humanOnly('切换价值口径'), async (req, res) => {
  try {
    const year = await yearParam(req.body?.year)
    const r = await setValueMethod({ viewer: req.user, method: req.body?.method, year })
    await logInternalAction(req, 'okr27.value.method', { resourceType: 'appSetting', details: { from: r.previous, to: r.method, year, people: r.recalc.people, ms: r.recalc.ms, errors: r.recalc.errors } })
    ok(res, { ...r, settings: await valueSettings(req.user, { year }) })
  } catch (e) { fail(res, e, 'value-settings put') }
})

router.post('/value-settings/resettle', humanOnly('重算已结算月的价值'), async (req, res) => {
  try {
    const r = await resettleValuePeriod({ viewer: req.user, key: req.body?.period })
    await logInternalAction(req, 'okr27.value.resettle', { resourceType: 'okr27_period', details: { period: r.period, method: r.method, people: r.people, before: r.before, after: r.after } })
    ok(res, { ...r, settings: await valueSettings(req.user, { year: Number(r.period.slice(0, 4)) }) })
  } catch (e) { fail(res, e, 'value-settings resettle') }
})

// ---------------------------------------------------------------- 目标 / 规划模板(OKR-24)

router.get('/templates', async (req, res) => {
  try { ok(res, await listTemplates27({ viewer: req.user, kind: req.query.kind })) } catch (e) { fail(res, e, 'templates') }
})

router.get('/templates/:id', async (req, res) => {
  try { ok(res, await getTemplate27({ viewer: req.user, id: req.params.id })) } catch (e) { fail(res, e, 'templates/:id') }
})

router.post('/templates', humanOnly('建模板'), async (req, res) => {
  try {
    const r = await createTemplate27({ viewer: req.user, body: req.body || {} })
    await logInternalAction(req, 'okr27.template.create', { resourceType: 'okr_template', resourceId: r.id, details: { kind: r.kind, name: r.name, isPublic: r.isPublic } })
    ok(res, r)
  } catch (e) { fail(res, e, 'templates post') }
})

router.put('/templates/:id', humanOnly('改模板'), async (req, res) => {
  try {
    const r = await updateTemplate27({ viewer: req.user, id: req.params.id, body: req.body || {} })
    await logInternalAction(req, 'okr27.template.update', { resourceType: 'okr_template', resourceId: r.id, details: { kind: r.kind, name: r.name, isPublic: r.isPublic } })
    ok(res, r)
  } catch (e) { fail(res, e, 'templates put') }
})

router.delete('/templates/:id', humanOnly('删模板'), async (req, res) => {
  try {
    const r = await deleteTemplate27({ viewer: req.user, id: req.params.id })
    await logInternalAction(req, 'okr27.template.delete', { resourceType: 'okr_template', resourceId: r.id })
    ok(res, r)
  } catch (e) { fail(res, e, 'templates delete') }
})

export default router
