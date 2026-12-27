// OKR 2.0(okr27) 年 / 季 / 月目标(OKR-02 / 03 / 04)与自动 KR 类型(OKR-05)的数据操作。路由 routes/okr27.js 与 /plan/changes 共用。
//
// 存储: 复用 okr_objectives / okr_key_results —— 年 / 季 / 月 O 挂 period_id(cycle_id 为空), 季 O.parentObjectiveId → 年 O,
// 季 KR.parentKrId → 年 KR(月同理 → 季)。年度目标的状态在 okr27_goal_states(某人某年一行)。
//
// 年度: DRAFT → SUBMITTED(提交, 按硬约束校验) → CONFIRMED(主管确认) → LOCKED。
//   - 提交过(SUBMITTED / CONFIRMED)再保存也按硬约束校验; CONFIRMED 下有改动 → 回到 SUBMITTED, 要重新确认
//   - LOCKED 下直接保存 409(GOAL_LOCKED), 只能走 /plan/changes(带 period), 批准后套用并留痕
//   - 自动锁定(01-15 24:00 或确认满 7 天)留给 P0-b 的定时任务; 本单只有 ADMIN 手动锁定(POST /goals/lock), 状态与权限都已支持
//   - Q6(老板已拍板): 年度目标截止未提交 → 主管可代填, 记操作人(targetUserId, 代管范围同 OKR 2.0)
// 季度: 没有已提交的年度目标 → 422 YEAR_REQUIRED; 每条季度 KR 必须挂本人当年的年度 KR(没挂 422 PARENT_KR_REQUIRED,
//   挂别人的 403); 目标值默认 = 年度 ÷ 4; 季度开始前 7 天开放编辑; 季度开始后改目标值 / 改上级要写原因(留痕)。
// 月度: 同上, 上级是同一季度的季度 KR(没有季度目标 → 422 QUARTER_REQUIRED), 默认 ÷ 3, 从上月倒数第 5 个工作日开放。
// 自动类型(AUTO_HOURS / AUTO_FEATURES): 当前值只能由系统写; 保存时带了不一样的 currentValue → 400 AUTO_KR_READONLY。
//
// 权限(服务层校验, 不只藏按钮):
//   看: 本人 / ADMIN / 主管评分范围覆盖此人(managerScoreScope) / 有代管权限的人; 其余 403(工程师看不了别人的目标)
//   改: 本人, 或代管(resolveOkrTarget, 路由层解析 targetUserId); 助手一律不能写(路由 humanOnly)
//   确认: 主管评分范围覆盖此人; 非 ADMIN 不能确认自己的(与 0.6.5 周计划主管确认同口径)
// 每次落库把计划层差异写进 okr_plan_audit(period_id 非空), 状态变化(提交 / 确认 / 锁定 / 退回待确认)也各记一条。
import prisma from '../lib/prisma.js'
import { deleteKeyResultsById } from '../lib/okrKrDelete.js'
import { pushNotification } from '../lib/notify.js'
import { getDataScope } from '../lib/auth.js'
import { OkrRuleError, shanghaiDateKey, krProgress, objectiveProgress, personProgress, parseMilestones } from './okrRules.js'
import { canManageOkrOf, managerScoreScope, scopeCovers } from './okrAccess.js'
import { diffPlans, ACTION_LABELS } from './okrPlanAudit.js'
import { managersOf, assertCanDecide, isSelfDecide, SELF_DECIDE_MARK } from './okrPlanConfirm.js'
import { exemptIds } from './okrExempt.js'
import { findPeriod, periodView } from './okr27Periods.js'
import { computeOwnerYear, calcView } from './okr27Calc.js'
import { alignmentsOf } from './okr27Align.js'
import {
  Okr27Error, GOAL_LEVELS, YEAR_READY_STATES, AUTO_KR_READONLY_MSG, isAutoMetric, parsePeriodKey, periodKey,
  normalizeGoals, throwGoalErrors, defaultChildTarget, effectiveRollupWeights, openDateOf, nextMonthHintWindow,
  quarterOfMonth, dbDateKey, checkReason, REASON_RANGE, YEAR_LOCK_KEY, yearLockDateOf, yearLockDue
} from './okr27Rules.js'

const r4 = n => (n == null ? null : Math.round(n * 10000) / 10000)
const USER_SELECT = { id: true, name: true, username: true, avatarUrl: true, role: true }
const LEVEL_LABEL = { YEAR: '年度', QUARTER: '季度', MONTH: '月度' }
const CHILD_LABEL = { YEAR: '季度', QUARTER: '月度' }
const GOAL_LINK = (level, key, ownerId) => `/admin/okr/goals?level=${level}&period=${key}${ownerId ? `&userId=${ownerId}` : ''}`
const bad = (msg, code = 8205) => new OkrRuleError(msg, { code })
const isAdminUser = u => getDataScope(u?.role) === 'ALL'

export const NOTIFY = {
  SUBMITTED: 'OKR27_GOAL_SUBMITTED', CONFIRMED: 'OKR27_GOAL_CONFIRMED', CHANGE_REQUEST: 'OKR_PLAN_CHANGE_REQUEST', CHANGE_DECIDED: 'OKR_PLAN_CHANGE_DECIDED',
  // 0.8.13: 主管代填(Q6)通知本人 / 自动锁定前 3 天提醒(本人 + 主管)/ 已自动锁定(本人)
  PROXY: 'OKR27_GOAL_PROXY', LOCK_SOON: 'OKR27_GOAL_LOCK_SOON', LOCKED: 'OKR27_GOAL_LOCKED'
}

// ---------------------------------------------------------------- 周期 / 人

/** level + period 参数 → 周期行; 格式不对 400, 没生成 404 */
export async function resolvePeriod(level, raw) {
  if (!GOAL_LEVELS.includes(level)) throw new Okr27Error('BAD_REQUEST', 'level 只能是 YEAR / QUARTER / MONTH')
  const k = parsePeriodKey(raw, level)
  if (!k) throw new Okr27Error('BAD_REQUEST', `period 格式不对: 年度 2027 / 季度 2027-Q1 / 月度 2027-01`)
  return findPeriod(level, k)
}

async function loadOwner(ownerId) {
  if (!/^\d+$/.test(String(ownerId ?? ''))) throw new Okr27Error('BAD_REQUEST', 'userId 不合法')
  const u = await prisma.user.findFirst({ where: { id: BigInt(ownerId), deletedAt: null }, select: USER_SELECT })
  if (!u) throw new OkrRuleError('用户不存在', { status: 404, code: 8108 })
  return u
}

const brief = u => (u ? { id: String(u.id), name: u.name || u.username, username: u.username, avatarUrl: u.avatarUrl ?? null, role: u.role } : null)

async function userMap(ids) {
  const uniq = [...new Set(ids.filter(v => v != null).map(String))]
  if (!uniq.length) return new Map()
  const rows = await prisma.user.findMany({ where: { id: { in: uniq.map(BigInt) } }, select: USER_SELECT })
  return new Map(rows.map(u => [String(u.id), brief(u)]))
}

/**
 * 能不能看某人的目标: 本人 / ADMIN / 主管评分范围覆盖 / 代管。不能 → 403。返回 { scope, proxy }
 */
export async function assertCanView(viewer, owner, { viaAssistant = false } = {}) {
  const mine = String(viewer.id) === String(owner.id)
  const scope = await managerScoreScope(viewer)
  const proxy = !mine && !viaAssistant && await canManageOkrOf(viewer, owner.id, { targetRole: owner.role })
  if (!mine && !isAdminUser(viewer) && !scopeCovers(scope, owner.id) && !proxy) {
    throw new Okr27Error('GOAL_FORBIDDEN', '只能看自己的目标；主管看本团队，管理员看全部')
  }
  return { scope, proxy, mine }
}

// ---------------------------------------------------------------- 读

function loadSet(db, periodId, ownerId) {
  return db.okrObjective.findMany({
    where: { periodId: BigInt(periodId), ownerId: BigInt(ownerId), level: 'PERSONAL' },
    include: { keyResults: true },
    orderBy: { seq: 'asc' }
  })
}

const stateRow = (db, periodId, ownerId) => db.okr27GoalState.findUnique({ where: { periodId_ownerId: { periodId: BigInt(periodId), ownerId: BigInt(ownerId) } } })

/** 事务里锁住某人某年的状态行(没有就建 DRAFT), 返回最新行。年度保存 / 提交 / 确认 / 锁定 / 变更都先调它 */
async function lockState(tx, periodId, ownerId) {
  const key = { periodId: BigInt(periodId), ownerId: BigInt(ownerId) }
  await tx.okr27GoalState.upsert({ where: { periodId_ownerId: key }, create: { ...key, status: 'DRAFT' }, update: {} })
  await tx.$queryRaw`SELECT id FROM okr27_goal_states WHERE period_id = ${key.periodId} AND owner_id = ${key.ownerId} FOR UPDATE`
  return tx.okr27GoalState.findUnique({ where: { periodId_ownerId: key } })
}

const yearPeriodOf = (db, year) => db.okr27Period.findUnique({ where: { type_year_seq: { type: 'YEAR', year, seq: 1 } } })
const quarterPeriodOf = (db, year, q) => db.okr27Period.findUnique({ where: { type_year_seq: { type: 'QUARTER', year, seq: q } } })

/** 上级周期(季 → 年, 月 → 所在季); 年度 null */
async function parentPeriodOf(db, level, period) {
  if (level === 'QUARTER') return yearPeriodOf(db, period.year)
  if (level === 'MONTH') return quarterPeriodOf(db, period.year, quarterOfMonth(period.seq))
  return null
}

/** 季 / 月的前置: 季度要有已提交的年度目标, 月度要有所在季度的季度 KR */
async function requirementOf(db, level, period, ownerId) {
  if (level === 'YEAR') return { ok: true, error: null, message: null, hint: null }
  const parent = await parentPeriodOf(db, level, period)
  if (level === 'QUARTER') {
    const st = parent ? await stateRow(db, parent.id, ownerId) : null
    const ok = !!st && YEAR_READY_STATES.includes(st.status)
    return { ok, error: ok ? null : 'YEAR_REQUIRED', message: ok ? null : '没有年度目标，不能建季度目标', hint: ok ? null : '请先提交年度目标' }
  }
  const n = parent ? await db.okrKeyResult.count({ where: { objective: { periodId: parent.id, ownerId: BigInt(ownerId), level: 'PERSONAL' } } }) : 0
  const q = quarterOfMonth(period.seq)
  return { ok: n > 0, error: n > 0 ? null : 'QUARTER_REQUIRED', message: n > 0 ? null : '没有季度目标，不能建月度目标', hint: n > 0 ? null : `请先建 Q${q} 季度目标` }
}

function windowOf(level, period, today) {
  const start = dbDateKey(period.startDate)
  const openDate = openDateOf(level, { year: period.year, seq: period.seq, start })
  return { openDate, open: !openDate || today >= openDate, started: today >= start, settled: !!period.settledAt }
}

/** 同一上级下的子 KR 生效拆解权重: Map<krId, 权重> */
async function rollupWeightsOf(db, krs) {
  const parentIds = [...new Set(krs.filter(k => k.parentKrId != null).map(k => String(k.parentKrId)))]
  const out = new Map()
  if (!parentIds.length) return out
  const sibs = await db.okrKeyResult.findMany({ where: { parentKrId: { in: parentIds.map(BigInt) } }, select: { id: true, parentKrId: true, rollupWeight: true }, orderBy: { id: 'asc' } })
  const groups = new Map()
  for (const s of sibs) {
    const k = String(s.parentKrId)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(s)
  }
  for (const list of groups.values()) {
    const ws = effectiveRollupWeights(list)
    list.forEach((s, i) => out.set(String(s.id), ws[i]))
  }
  return out
}

function krView(k, rollup = new Map(), calc = null) {
  const auto = isAutoMetric(k.metricType)
  // 0.8.11 OKR-12: 进度一律用系统算的(自动类型 / 逐级汇总 / 手填类同 krProgress); 算不出来时回落到旧口径
  const c = calc?.get(String(k.id)) || null
  return {
    id: String(k.id), seq: k.seq, title: k.title, metricType: k.metricType, unit: k.unit,
    targetValue: k.targetValue,
    // 自动类型的当前值只认系统写的 autoValue(P0-b 自动计算前为 0)
    currentValue: auto ? (k.autoValue ?? 0) : k.currentValue,
    weight: k.weight, status: k.status,
    parentKrId: k.parentKrId != null ? String(k.parentKrId) : null,
    rollupWeight: k.rollupWeight ?? null,
    rollupWeightEffective: rollup.get(String(k.id)) ?? null,
    auto, autoValue: k.autoValue ?? null, autoProgress: k.autoProgress ?? null, autoComputedAt: k.autoComputedAt ?? null,
    milestones: k.metricType === 'MILESTONE' ? parseMilestones(k.milestones) : null,
    progress: c && !c.error ? c.progress : r4(auto ? (k.autoProgress ?? 0) : krProgress(k)),
    ...(c ? { calc: calcView(c), currentValue: auto ? (c.value ?? 0) : k.currentValue } : {})
  }
}

/** 自动类型按 autoProgress 算进度(O / 个人汇总用) */
const forProgress = k => (isAutoMetric(k.metricType) ? { ...k, metricType: 'NUMBER', targetValue: 1, currentValue: k.autoProgress ?? 0, status: null } : k)

function objectiveView(o, rollup, calc = null) {
  const krs = [...o.keyResults].sort((a, b) => a.seq - b.seq)
  const co = calc?.objectives.get(String(o.id))
  return {
    id: String(o.id), seq: o.seq, title: o.title, description: o.description, weight: o.weight,
    parentObjectiveId: o.parentObjectiveId != null ? String(o.parentObjectiveId) : null,
    progress: co && co.progress != null ? co.progress : r4(objectiveProgress({ keyResults: krs.map(forProgress) })),
    ...(co ? { tone: co.tone, timeProgress: co.timeProgress } : {}),
    keyResults: krs.map(k => krView(k, rollup, calc?.krs))
  }
}

function stateView(st, users) {
  if (!st) return { status: 'DRAFT', submittedAt: null, submittedBy: null, confirmedAt: null, confirmedBy: null, lockedAt: null, lockedBy: null, operator: null }
  const u = id => (id == null ? null : users.get(String(id)) || { id: String(id) })
  return {
    status: st.status, submittedAt: st.submittedAt, submittedBy: u(st.submittedBy),
    confirmedAt: st.confirmedAt, confirmedBy: u(st.confirmedBy),
    lockedAt: st.lockedAt, lockedBy: u(st.lockedBy), operator: u(st.operatorId)
  }
}

/** 拆解弹窗左侧: 上级 O / KR(季度看年度, 月度看所在季度), 带默认目标值与本期已拆条数 */
async function parentOptionsOf(db, level, period, ownerId) {
  if (level === 'YEAR') return null
  const parent = await parentPeriodOf(db, level, period)
  if (!parent) return { period: null, objectives: [] }
  const objs = await loadSet(db, parent.id, ownerId)
  const krIds = objs.flatMap(o => o.keyResults.map(k => k.id))
  const children = krIds.length
    ? await db.okrKeyResult.findMany({ where: { parentKrId: { in: krIds }, objective: { periodId: period.id } }, select: { parentKrId: true } })
    : []
  const count = new Map()
  for (const c of children) count.set(String(c.parentKrId), (count.get(String(c.parentKrId)) || 0) + 1)
  return {
    period: periodView(parent),
    objectives: objs.map(o => ({
      id: String(o.id), title: o.title, weight: o.weight,
      keyResults: [...o.keyResults].sort((a, b) => a.seq - b.seq).map(k => ({
        id: String(k.id), title: k.title, metricType: k.metricType, unit: k.unit, targetValue: k.targetValue, weight: k.weight,
        defaultTarget: defaultChildTarget(k, level), children: count.get(String(k.id)) || 0
      }))
    }))
  }
}

/** 月度页的黄条: 今天在当月最后 5 个工作日内、下月还没有月度 KR → { period: '2027-02' } */
async function nextMonthHint(db, ownerId, today) {
  const nx = nextMonthHintWindow(today)
  if (!nx) return null
  const p = await db.okr27Period.findUnique({ where: { type_year_seq: { type: 'MONTH', year: nx.year, seq: nx.seq } } })
  const n = p ? await db.okrKeyResult.count({ where: { objective: { periodId: p.id, ownerId: BigInt(ownerId), level: 'PERSONAL' } } }) : 0
  return n ? null : { period: periodKey({ type: 'MONTH', ...nx }), exists: !!p }
}

/** 某人某期的目标(GET /goals) */
export async function goalsView({ viewer, viaAssistant = false, ownerId, level, period, now = new Date() }) {
  const owner = await loadOwner(ownerId)
  const { scope, proxy, mine } = await assertCanView(viewer, owner, { viaAssistant })
  const today = shanghaiDateKey(now)
  const objs = await loadSet(prisma, period.id, owner.id)
  const rollup = await rollupWeightsOf(prisma, objs.flatMap(o => o.keyResults))
  const year = level === 'YEAR'
  const st = year ? await stateRow(prisma, period.id, owner.id) : null
  const status = st?.status ?? 'DRAFT'
  const users = await userMap([st?.submittedBy, st?.confirmedBy, st?.lockedBy, st?.operatorId])
  const req = await requirementOf(prisma, level, period, owner.id)
  const win = windowOf(level, period, today)
  const pending = year ? await prisma.okrPlanChange.findFirst({ where: { periodId: period.id, ownerId: owner.id, status: 'PENDING' }, select: { id: true, requestedBy: true, createdAt: true } }) : null
  const actor = (mine || proxy) && !viaAssistant
  const isAdmin = isAdminUser(viewer)
  const calc = objs.length ? await computeOwnerYear(owner.id, period.year, { now }).catch((e) => { console.error('[okr27 goalsView calc]', e); return null }) : null
  const views = objs.map(o => objectiveView(o, rollup, calc))
  // 0.8.15 OKR-21: 年度 O 的「对齐到」(公司 / 部门 O; 没对齐 = null)
  if (year && views.length) {
    const al = await alignmentsOf(views.map(v => v.id))
    for (const v of views) v.alignment = al.get(v.id) ?? null
  }
  const cp = calc?.periods.get(String(period.id))
  // 0.8.13 年度自动锁定: 锁定日(okr27.yearLockDate)与这个人什么时候会被锁(提交 / 确认后才有)
  let autoLock = null
  if (year) {
    const lockDate = yearLockDateOf(period.year, (await prisma.appSetting.findUnique({ where: { key: YEAR_LOCK_KEY } }).catch(() => null))?.value)
    const due = yearLockDue({ status, confirmedAt: st?.confirmedAt }, lockDate)
    autoLock = { lockDate, dueAt: due?.dueAt ?? null, reason: due?.reason ?? null }
  }
  return {
    level, period: periodView(period, today), owner: brief(owner),
    state: year ? stateView(st, users) : null,
    autoLock,
    objectives: views,
    completion: cp && cp.progress != null ? cp.progress : r4(personProgress(objs.map(o => ({ ...o, status: 'ON_TRACK', keyResults: o.keyResults.map(forProgress) })))),
    timeProgress: cp?.timeProgress ?? null,
    requirement: req,
    window: win,
    parentOptions: await parentOptionsOf(prisma, level, period, owner.id),
    hints: level === 'MONTH' ? { nextMonthMissing: await nextMonthHint(prisma, owner.id, today) } : {},
    pendingChange: pending ? { id: String(pending.id), createdAt: pending.createdAt } : null,
    can: {
      edit: actor && !win.settled && (year ? status !== 'LOCKED' : (req.ok && win.open)),
      submit: year && actor && status !== 'LOCKED',
      // 主管确认: 评分范围覆盖此人; 非 ADMIN 不能确认自己的
      confirm: year && !viaAssistant && status === 'SUBMITTED' && scopeCovers(scope, owner.id) && (!mine || isAdmin),
      lock: year && !viaAssistant && isAdmin && ['SUBMITTED', 'CONFIRMED'].includes(status),
      requestChange: year && actor && status === 'LOCKED' && !pending,
      viewAudit: mine || scopeCovers(scope, owner.id),
      proxy,
      // 0.8.15 OKR-21「对齐到」下拉: 本人 / 代管 / ADMIN(锁定后也能改, 对齐不影响达成计算)
      align: year && !viaAssistant && (mine || proxy || isAdmin)
    }
  }
}

// ---------------------------------------------------------------- 写

const toId = v => (v == null ? null : BigInt(v))

/** 季 / 月: 上级 KR 必须存在、是本人的、在上级周期里; O 的 parentObjectiveId 与 KR 的上级一致 */
function validateParents(level, owner, plan, parentKrs, parentPeriod) {
  const where = level === 'QUARTER' ? `${parentPeriod?.year ?? ''} 年度` : `${parentPeriod ? periodKey(parentPeriod) : ''} 季度`
  for (const o of plan) {
    const objIds = new Set()
    for (const k of o.keyResults) {
      const p = parentKrs.get(k.parentKrId)
      if (!p) throw new Okr27Error('PARENT_KR_INVALID', `「${k.title}」挂的上级 KR #${k.parentKrId} 不存在`)
      if (String(p.objective.ownerId) !== String(owner)) {
        throw new Okr27Error('GOAL_FORBIDDEN', level === 'QUARTER' ? '上级 KR 必须是本人当年的年度 KR' : '上级 KR 必须是本人本季度的季度 KR')
      }
      if (!parentPeriod || String(p.objective.periodId) !== String(parentPeriod.id)) {
        throw new Okr27Error('PARENT_KR_INVALID', `「${k.title}」的上级要是 ${where} KR`)
      }
      objIds.add(String(p.objective.id))
    }
    if (o.parentObjectiveId) {
      if ([...objIds].some(id => id !== o.parentObjectiveId)) {
        throw new Okr27Error('PARENT_KR_INVALID', `“${o.title}”下的 KR 要挂在同一个上级 O 的 KR 上`)
      }
    } else if (objIds.size === 1) {
      o.parentObjectiveId = [...objIds][0]
    }
  }
}

/** 删 O / KR 前: 下面已经拆了下级的不能删 */
async function assertDeletable(tx, level, removedObjs, removedKrs) {
  if (level === 'MONTH') return
  if (removedKrs.length) {
    const child = await tx.okrKeyResult.findFirst({ where: { parentKrId: { in: removedKrs.map(k => k.id) } }, select: { parentKrId: true } })
    if (child) {
      const k = removedKrs.find(x => String(x.id) === String(child.parentKrId))
      throw new Okr27Error('GOAL_IN_USE', `KR「${k?.title}」下面已经拆了${CHILD_LABEL[level]} KR，不能删除；先删下级 KR`)
    }
  }
  if (removedObjs.length) {
    const child = await tx.okrObjective.findFirst({ where: { parentObjectiveId: { in: removedObjs.map(o => o.id) } }, select: { parentObjectiveId: true } })
    if (child) {
      const o = removedObjs.find(x => String(x.id) === String(child.parentObjectiveId))
      throw new Okr27Error('GOAL_IN_USE', `“${o?.title}”下面已经拆了${CHILD_LABEL[level]}目标，不能删除`)
    }
  }
}

function krData(k, old) {
  const auto = isAutoMetric(k.metricType)
  let currentValue = old ? old.currentValue : 0
  if (!auto && k.currentValue != null) currentValue = k.currentValue
  if (k.metricType === 'BINARY') currentValue = currentValue >= 1 ? 1 : 0
  if (k.metricType === 'MILESTONE' && k.targetValue != null) currentValue = Math.max(0, Math.min(Math.round(currentValue), k.targetValue))
  return {
    seq: k.seq, title: k.title, metricType: k.metricType, unit: k.unit, targetValue: k.targetValue, weight: k.weight,
    currentValue,
    status: k.metricType === 'BINARY' ? (currentValue === 1 ? 'DONE' : null) : (k.status || 'ON_TRACK'),
    milestones: k.milestones ? JSON.stringify(k.milestones) : null,
    parentKrId: toId(k.parentKrId), rollupWeight: k.rollupWeight
  }
}

/**
 * 整份覆盖写一期目标(调用方已开事务、已校验状态与前置)。plan = normalizeGoals 的结果。
 * 带 id 的更新(id 要属于这一期), 不带的新建, 没出现的删除(下面拆了下级的不许删)
 */
async function writeGoalSet(tx, { level, period, owner, operator, plan, existing }) {
  const byId = new Map(existing.map(o => [String(o.id), o]))
  for (const o of plan) {
    if (o.id && !byId.has(o.id)) throw new Okr27Error('BAD_REQUEST', `O ${o.id} 不是这一期的目标`)
    const old = o.id ? byId.get(o.id) : null
    const krIds = new Set((old?.keyResults || []).map(k => String(k.id)))
    for (const k of o.keyResults) if (k.id && !krIds.has(k.id)) throw new Okr27Error('BAD_REQUEST', `KR ${k.id} 不属于“${o.title}”`)
  }
  const keep = new Set(plan.filter(o => o.id).map(o => o.id))
  const removedObjs = existing.filter(o => !keep.has(String(o.id)))
  const removedKrs = removedObjs.flatMap(o => o.keyResults)
  for (const o of plan) {
    if (!o.id) continue
    const keepKr = new Set(o.keyResults.filter(k => k.id).map(k => k.id))
    for (const k of byId.get(o.id).keyResults) if (!keepKr.has(String(k.id))) removedKrs.push(k)
  }
  await assertDeletable(tx, level, removedObjs, removedKrs)
  await deleteKeyResultsById(tx, removedKrs.map(k => k.id))
  if (removedObjs.length) await tx.okrObjective.deleteMany({ where: { id: { in: removedObjs.map(o => o.id) } } })

  for (const o of plan) {
    const data = {
      seq: o.seq, title: o.title, description: o.description, weight: o.weight,
      parentObjectiveId: toId(o.parentObjectiveId), operatorId: operator
    }
    if (o.id) {
      const old = byId.get(o.id)
      await tx.okrObjective.update({ where: { id: old.id }, data })
      const oldKrs = new Map(old.keyResults.map(k => [String(k.id), k]))
      for (const k of o.keyResults) {
        if (k.id) await tx.okrKeyResult.update({ where: { id: BigInt(k.id) }, data: krData(k, oldKrs.get(k.id)) })
        else await tx.okrKeyResult.create({ data: { objectiveId: old.id, ...krData(k, null) } })
      }
    } else {
      const created = await tx.okrObjective.create({
        data: { ...data, periodId: period.id, cycleId: null, ownerId: owner, status: 'ON_TRACK', submittedAt: null }
      })
      for (const k of o.keyResults) await tx.okrKeyResult.create({ data: { objectiveId: created.id, ...krData(k, null) } })
    }
  }
}

/** 自动类型 KR: 带了与库里不一样的 currentValue → 400 AUTO_KR_READONLY */
function assertAutoUntouched(plan, existing) {
  const old = new Map(existing.flatMap(o => o.keyResults).map(k => [String(k.id), k]))
  for (const o of plan) {
    for (const k of o.keyResults) {
      if (!isAutoMetric(k.metricType) || k.currentValue == null) continue
      const prev = k.id ? old.get(k.id) : null
      const stored = prev ? (isAutoMetric(prev.metricType) ? (prev.autoValue ?? 0) : prev.currentValue) : 0
      if (Number(k.currentValue) !== Number(stored)) throw new Okr27Error('AUTO_KR_READONLY', AUTO_KR_READONLY_MSG, { krId: k.id, title: k.title })
    }
  }
}

/** 周期开始后改了目标值 / 上级的 KR(需要写原因) */
function startedEdits(plan, existing) {
  const old = new Map(existing.flatMap(o => o.keyResults).map(k => [String(k.id), k]))
  const out = []
  for (const o of plan) {
    for (const k of o.keyResults) {
      const p = k.id ? old.get(k.id) : null
      if (!p) continue
      if (Number(p.targetValue) !== Number(k.targetValue) || String(p.parentKrId ?? '') !== String(k.parentKrId ?? '')) out.push(k.title)
    }
  }
  return out
}

/** 计划层差异 + 上级变化(diffPlans 不比 parentKrId) */
function goalDiffs(before, after) {
  const rows = diffPlans(before, after)
  const old = new Map(before.flatMap(o => o.keyResults.map(k => [String(k.id), { k, o }])))
  for (const o of after) {
    for (const k of o.keyResults) {
      const p = old.get(String(k.id))
      if (p && String(p.k.parentKrId ?? '') !== String(k.parentKrId ?? '')) {
        rows.push({ action: 'KR_EDIT', targetType: 'KR', targetRef: `O${o.seq}.KR${k.seq} ${k.title}`.slice(0, 120), field: 'parentKrId', beforeText: p.k.parentKrId ? `上级 KR #${p.k.parentKrId}` : '（无）', afterText: k.parentKrId ? `上级 KR #${k.parentKrId}` : '（无）' })
      }
    }
  }
  return rows
}

function writeGoalAudit(db, { periodId, ownerId, actorId, rows, reason = null, source = 'DIRECT', now }) {
  if (!rows.length) return null
  return db.okrPlanAudit.createMany({
    data: rows.map(d => ({
      action: d.action, targetType: d.targetType ?? 'PLAN', targetRef: d.targetRef ?? null, field: d.field ?? null,
      beforeText: d.beforeText ?? null, afterText: d.afterText ?? null,
      cycleId: null, periodId: BigInt(periodId), ownerId: BigInt(ownerId), actorId: BigInt(actorId),
      reason: reason ? String(reason).slice(0, 2000) : null, source, createdAt: now
    }))
  })
}

export async function notifySafe(list) {
  for (const n of list) {
    try { await pushNotification({ channels: ['site'], ...n }) } catch (e) { console.error('[okr27 notify]', e.message) }
  }
}

/**
 * 保存(草稿)或提交一期目标。target = resolveOkrTarget 的结果(代管时 operatorId 非空)。
 * 返回 { diffs, status(年度), submitted, reverted(CONFIRMED → SUBMITTED) }
 * change: 变更申请批准时套用 { actorId, reason } —— 跳过锁定检查, 状态保持 LOCKED, 留痕 source=CHANGE_APPLY
 * dryRun: 变更申请预演 —— 整个事务回滚, 只返回 diffs
 */
export async function saveGoals({ target, level, period, objectives, reason, submit = false, change = null, dryRun = false, now = new Date() }) {
  if (submit && level !== 'YEAR') throw new Okr27Error('BAD_REQUEST', '只有年度目标需要提交；季度 / 月度保存即生效')
  const owner = BigInt(target.ownerId)
  const operator = target.operatorId != null && String(target.operatorId) !== String(target.ownerId) ? BigInt(target.operatorId) : null
  const actorId = change ? change.actorId : (operator ?? owner)
  const today = shanghaiDateKey(now)
  const DRY = Symbol('dry')
  let result
  try {
    await prisma.$transaction(async (tx) => {
      let st = null
      if (level === 'YEAR') {
        st = await lockState(tx, period.id, owner)
        if (st.status === 'LOCKED' && !change) throw new Okr27Error('GOAL_LOCKED', '年度目标已锁定，改动请提交变更申请')
      } else {
        // 同一人当年的目标写入串行: 锁年度状态行(季度的前置就是它, 没有行时下面的前置校验会拦)
        const yp = await yearPeriodOf(tx, period.year)
        if (yp) await tx.$queryRaw`SELECT id FROM okr27_goal_states WHERE period_id = ${yp.id} AND owner_id = ${owner} FOR UPDATE`
      }
      const existing = await loadSet(tx, period.id, owner)
      const win = windowOf(level, period, today)
      if (win.settled) throw new Okr27Error('GOAL_LOCKED', `${periodKey(period)} 已结算，只读`)
      const input = objectives
      let parentPeriod = null
      let parentKrs = new Map()
      if (level !== 'YEAR' && Array.isArray(input) && (input.length || existing.length)) {
        if (input.length) {
          const req = await requirementOf(tx, level, period, owner)
          if (!req.ok) throw new Okr27Error(req.error, req.message)
        }
        if (!win.open) throw new Okr27Error('PERIOD_NOT_OPEN', `${periodKey(period)} 要到 ${win.openDate} 才能编辑`)
        parentPeriod = await parentPeriodOf(tx, level, period)
        const ids = [...new Set(input.flatMap(o => (Array.isArray(o?.keyResults) ? o.keyResults : []).map(k => k?.parentKrId)).filter(v => v != null && v !== '' && /^\d+$/.test(String(v))).map(String))]
        const rows = ids.length
          ? await tx.okrKeyResult.findMany({ where: { id: { in: ids.map(BigInt) } }, include: { objective: { select: { id: true, ownerId: true, periodId: true } } } })
          : []
        parentKrs = new Map(rows.map(r => [String(r.id), r]))
      }
      const strict = level !== 'YEAR' || submit || !!change || ['SUBMITTED', 'CONFIRMED'].includes(st?.status)
      const { objectives: plan, errors } = normalizeGoals(level, input, { strict, parentKrs })
      throwGoalErrors(errors)
      if (level !== 'YEAR') validateParents(level, owner, plan, parentKrs, parentPeriod)
      assertAutoUntouched(plan, existing)
      let why = null
      if (level !== 'YEAR' && win.started) {
        const edits = startedEdits(plan, existing)
        if (edits.length) {
          why = checkReason(reason)
          if (!why) {
            throw new Okr27Error('REASON_REQUIRED', `${periodKey(period)} 已开始，改目标值或上级要写原因（${REASON_RANGE[0]}–${REASON_RANGE[1]} 字）`, { krs: edits })
          }
        }
      }
      await writeGoalSet(tx, { level, period, owner, operator, plan, existing })
      const after = await loadSet(tx, period.id, owner)
      const diffs = goalDiffs(existing, after)
      if (dryRun) { result = { diffs }; throw DRY }
      const source = change ? 'CHANGE_APPLY' : 'DIRECT'
      await writeGoalAudit(tx, { periodId: period.id, ownerId: owner, actorId, rows: diffs, reason: change?.reason ?? why ?? (reason ? String(reason).trim() || null : null), source, now })

      let status = st?.status ?? null
      let reverted = false
      if (level === 'YEAR' && !change) {
        const data = { operatorId: operator }
        if (submit) {
          Object.assign(data, { status: 'SUBMITTED', submittedAt: now, submittedBy: actorId, confirmedAt: null, confirmedBy: null })
          reverted = st.status === 'CONFIRMED'
          await writeGoalAudit(tx, { periodId: period.id, ownerId: owner, actorId, now, rows: [{ action: 'GOAL_SUBMIT', beforeText: STATE_LABEL[st.status], afterText: operator ? '已提交(主管代填)' : '已提交，等待主管确认' }] })
        } else if (st.status === 'CONFIRMED' && diffs.length) {
          // CONFIRMED 下有改动 → 回到 SUBMITTED, 要重新确认
          Object.assign(data, { status: 'SUBMITTED', confirmedAt: null, confirmedBy: null })
          reverted = true
          await writeGoalAudit(tx, { periodId: period.id, ownerId: owner, actorId, now, rows: [{ action: 'GOAL_UNCONFIRM', beforeText: '已确认', afterText: '已修改，回到待主管确认' }] })
        }
        const u = await tx.okr27GoalState.update({ where: { id: st.id }, data })
        status = u.status
      }
      result = { diffs, status, submitted: !!submit, reverted }
    }, { timeout: 20000 })
  } catch (e) {
    if (e !== DRY) throw e
  }
  if (!dryRun && level === 'YEAR' && (submit || result.reverted)) {
    const name = await ownerName(owner)
    const key = periodKey(period)
    await notifySafe((await managersOf(owner)).map(uid => ({
      userId: uid, actorId, type: NOTIFY.SUBMITTED, data: { period: key, ownerId: String(owner) },
      title: `${name} 已提交 ${key} 年度目标，待你确认`,
      body: result.reverted ? `${key} 年度目标确认后又改过，需要重新确认` : `${key} 年度目标已提交，主管确认后生效`,
      link: GOAL_LINK('YEAR', key, owner)
    })))
  }
  // 0.8.13 Q6 主管代填年度目标: 本人收到通知(操作人记在 submitted_by / operator_id 与修改记录里)
  if (!dryRun && level === 'YEAR' && operator && !change && (submit || result.diffs.length)) {
    const key = periodKey(period)
    const opName = await ownerName(operator)
    await notifySafe([{
      userId: String(owner), actorId: String(operator), type: NOTIFY.PROXY, data: { period: key, ownerId: String(owner), operatorId: String(operator), submitted: !!submit },
      title: `${opName} 代填了你的 ${key} 年度目标`,
      body: submit ? '已代你提交，等待主管确认；可以在「OKR 目标 → 年度」查看，确认前还能修改' : '已代你保存草稿，请查看后提交',
      link: GOAL_LINK('YEAR', key)
    }])
  }
  return result
}

const STATE_LABEL = { DRAFT: '草稿', SUBMITTED: '已提交', CONFIRMED: '已确认', LOCKED: '已锁定' }

async function ownerName(ownerId) {
  const u = await prisma.user.findUnique({ where: { id: BigInt(ownerId) }, select: { name: true, username: true } })
  return u?.name || u?.username || `#${ownerId}`
}

/** 主管确认年度目标: 只能从 SUBMITTED 确认; 已确认 / 已锁定 409; 还没提交 409。范围由调用方校验 */
export async function confirmYear({ period, ownerId, actorId, now = new Date() }) {
  const owner = BigInt(ownerId)
  const self = String(ownerId) === String(actorId)
  await prisma.$transaction(async (tx) => {
    const st = await lockState(tx, period.id, owner)
    if (st.status === 'CONFIRMED' || st.status === 'LOCKED') throw new Okr27Error('GOAL_STATE', `年度目标已${STATE_LABEL[st.status].slice(1)}，不用重复确认`)
    if (st.status !== 'SUBMITTED') throw new Okr27Error('GOAL_STATE', '年度目标还没提交，不能确认')
    await tx.okr27GoalState.update({ where: { id: st.id }, data: { status: 'CONFIRMED', confirmedAt: now, confirmedBy: BigInt(actorId) } })
    await writeGoalAudit(tx, { periodId: period.id, ownerId: owner, actorId, now, source: 'CONFIRM', rows: [{ action: 'MANAGER_CONFIRM', beforeText: '已提交', afterText: self ? '已确认(管理员自确认)' : '已确认' }] })
  })
  const key = periodKey(period)
  await notifySafe([{
    userId: ownerId, actorId: self ? null : actorId, type: NOTIFY.CONFIRMED, data: { period: key, ownerId: String(ownerId) },
    title: `${key} 年度目标已确认`, body: '再修改会回到待主管确认；锁定后改动要提交变更申请', link: GOAL_LINK('YEAR', key)
  }])
}

/** ADMIN 手动锁定(自动锁定是 P0-b 的定时任务, 也调这里): SUBMITTED / CONFIRMED → LOCKED */
export async function lockYear({ period, ownerId, actorId = null, now = new Date(), systemReason = null }) {
  const owner = BigInt(ownerId)
  await prisma.$transaction(async (tx) => {
    const st = await lockState(tx, period.id, owner)
    if (st.status === 'LOCKED') throw new Okr27Error('GOAL_STATE', '年度目标已锁定')
    if (!['SUBMITTED', 'CONFIRMED'].includes(st.status)) throw new Okr27Error('GOAL_STATE', '年度目标还没提交，不能锁定')
    await tx.okr27GoalState.update({ where: { id: st.id }, data: { status: 'LOCKED', lockedAt: now, lockedBy: actorId != null ? BigInt(actorId) : null } })
    await writeGoalAudit(tx, { periodId: period.id, ownerId: owner, actorId: actorId ?? owner, now, source: 'CONFIRM', rows: [{ action: 'GOAL_LOCK', beforeText: STATE_LABEL[st.status], afterText: actorId ? '已锁定(管理员)' : `已锁定(系统${systemReason ? '：' + systemReason : ''})` }] })
  })
}

/**
 * 团队确认列表(GET /goals/team): 主管评分范围里的人 + 年度状态。ADMIN 全部(在职工程师 / 组长 / 经理, 免提交除外, 再加交过的人);
 * 范围为空(工程师) → rows 为空
 */
export async function goalTeam({ viewer, period }) {
  const scope = await managerScoreScope(viewer)
  if (scope instanceof Set && !scope.size) return { period: periodView(period), rows: [] }
  const states = await prisma.okr27GoalState.findMany({ where: { periodId: period.id } })
  let ids
  if (scope === null) {
    const exempt = await exemptIds()
    const us = await prisma.user.findMany({ where: { role: { in: ['FDE_ENGINEER', 'TEAM_LEAD', 'MANAGER'] }, status: 1, deletedAt: null }, select: { id: true } })
    ids = [...new Set([...us.map(u => String(u.id)), ...states.map(s => String(s.ownerId))])].filter(id => !exempt.has(id))
  } else {
    ids = [...scope]
  }
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids.map(BigInt) }, deletedAt: null }, select: USER_SELECT }) : []
  const byOwner = new Map(states.map(s => [String(s.ownerId), s]))
  const counts = users.length
    ? await prisma.okrObjective.findMany({ where: { periodId: period.id, level: 'PERSONAL', ownerId: { in: users.map(u => u.id) } }, select: { ownerId: true, _count: { select: { keyResults: true } } } })
    : []
  const isAdmin = isAdminUser(viewer)
  const order = { SUBMITTED: 0, DRAFT: 1, CONFIRMED: 2, LOCKED: 3 }
  const rows = users.map((u) => {
    const s = byOwner.get(String(u.id))
    const mine = counts.filter(c => String(c.ownerId) === String(u.id))
    const status = s?.status ?? 'DRAFT'
    return {
      user: brief(u), status, submittedAt: s?.submittedAt ?? null, confirmedAt: s?.confirmedAt ?? null, lockedAt: s?.lockedAt ?? null,
      objectiveCount: mine.length, krCount: mine.reduce((n, c) => n + c._count.keyResults, 0),
      can: { confirm: status === 'SUBMITTED' && (String(u.id) !== String(viewer.id) || isAdmin), lock: isAdmin && ['SUBMITTED', 'CONFIRMED'].includes(status) }
    }
  }).sort((a, b) => order[a.status] - order[b.status] || String(a.user.name).localeCompare(String(b.user.name), 'zh'))
  return { period: periodView(period), rows }
}

/** 修改记录(GET /goals/audit) */
export async function goalAudit(period, ownerId, { limit } = {}) {
  const n = Math.max(1, Math.min(500, Number(limit) || 200))
  const rows = await prisma.okrPlanAudit.findMany({ where: { periodId: period.id, ownerId: BigInt(ownerId) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: n })
  const users = await userMap(rows.map(r => r.actorId))
  return {
    period: periodKey(period),
    items: rows.map(r => ({
      id: String(r.id), action: r.action, actionLabel: ACTION_LABELS[r.action] || r.action,
      actorId: String(r.actorId), actorName: users.get(String(r.actorId))?.name ?? null,
      targetType: r.targetType, targetRef: r.targetRef, field: r.field, before: r.beforeText, after: r.afterText,
      reason: r.reason, source: r.source, createdAt: r.createdAt
    }))
  }
}

// ---------------------------------------------------------------- 变更申请(复用 /plan/changes, 带 period)

/** 当前年度目标 → 与 POST /goals 的 objectives 同形 */
export function goalPayload(rows) {
  return [...rows].sort((a, b) => a.seq - b.seq).map(o => ({
    id: String(o.id), title: o.title, description: o.description, weight: o.weight,
    keyResults: [...o.keyResults].sort((a, b) => a.seq - b.seq).map(k => ({
      id: String(k.id), title: k.title, metricType: k.metricType, unit: k.unit, targetValue: k.targetValue, weight: k.weight,
      ...(isAutoMetric(k.metricType) ? {} : { currentValue: k.currentValue })
    }))
  }))
}

const periodOfChange = async c => prisma.okr27Period.findUnique({ where: { id: c.periodId } })

/** 预演: 按当前目标把 payload 落一遍再回滚, 返回 diffs; 会失败的(校验 / 删有下级的 KR)原样抛出 */
export async function previewGoalChange(c) {
  const period = await periodOfChange(c)
  const r = await saveGoals({
    target: { ownerId: String(c.ownerId), operatorId: String(c.requestedBy) }, level: period.type, period,
    objectives: c.payload, change: { actorId: c.requestedBy, reason: c.reason }, dryRun: true
  })
  return r.diffs
}

const diffView = d => ({ action: d.action, actionLabel: ACTION_LABELS[d.action] || d.action, targetType: d.targetType, targetRef: d.targetRef, field: d.field, before: d.beforeText, after: d.afterText })

export async function goalChangeView(c, { preview = null, previewError = null } = {}) {
  const users = await userMap([c.ownerId, c.requestedBy, c.decidedBy])
  const period = await periodOfChange(c)
  const u = id => (id == null ? null : users.get(String(id)) || { id: String(id), name: null })
  return {
    id: String(c.id), week: null, cycleId: null, periodId: String(c.periodId), period: period ? periodKey(period) : null, level: period?.type ?? null,
    owner: u(c.ownerId), requestedBy: u(c.requestedBy), reason: c.reason, status: c.status, payload: c.payload,
    decidedBy: u(c.decidedBy), decidedAt: c.decidedAt, decisionNote: c.decisionNote, appliedAt: c.appliedAt, createdAt: c.createdAt, updatedAt: c.updatedAt,
    ...(preview ? { diffCount: preview.length, diffs: preview.map(diffView) } : {}),
    ...(previewError ? { previewError } : {})
  }
}

export async function createGoalChange({ period, ownerId, requestedBy, reason, objectives, now = new Date() }) {
  const why = String(reason ?? '').trim()
  if (!why) throw bad('请写变更原因')
  if (period.type !== 'YEAR') throw bad('只有年度目标锁定后才走变更申请；季度 / 月度直接修改(开始后写原因)')
  const owner = BigInt(ownerId)
  const st = await stateRow(prisma, period.id, owner)
  if (st?.status !== 'LOCKED') throw bad('年度目标还没锁定，直接修改即可，不需要变更申请')
  let payload = objectives
  if (payload === undefined || payload === null) payload = goalPayload(await loadSet(prisma, period.id, owner))
  if (!Array.isArray(payload)) throw bad('objectives 必须是数组(与保存目标同形)')
  const json = JSON.stringify(payload)
  if (Buffer.byteLength(json, 'utf8') > 256 * 1024) throw bad('变更内容太大(上限 256KB)')
  payload = JSON.parse(json)
  const draft = { periodId: period.id, ownerId: owner, requestedBy: BigInt(requestedBy), payload, reason: why }
  const preview = await previewGoalChange(draft)
  const created = await prisma.$transaction(async (tx) => {
    const s = await lockState(tx, period.id, owner)
    if (s.status !== 'LOCKED') throw bad('年度目标还没锁定，直接修改即可，不需要变更申请')
    const pending = await tx.okrPlanChange.findFirst({ where: { periodId: period.id, ownerId: owner, status: 'PENDING' }, select: { id: true } })
    if (pending) throw bad(`已有一条待审批的变更申请(#${pending.id})，等它处理完或先撤回`, 8203)
    const c = await tx.okrPlanChange.create({ data: { cycleId: null, periodId: period.id, ownerId: owner, requestedBy: BigInt(requestedBy), reason: why.slice(0, 2000), payload, status: 'PENDING' } })
    await writeGoalAudit(tx, { periodId: period.id, ownerId: owner, actorId: requestedBy, now, source: 'CHANGE_APPLY', reason: why, rows: [{ action: 'CHANGE_REQUEST', targetRef: `变更申请 #${c.id}`, afterText: `待审批，涉及 ${preview.length} 处改动` }] })
    return c
  }, { isolationLevel: 'ReadCommitted' })
  const name = await ownerName(owner)
  const key = periodKey(period)
  await notifySafe((await managersOf(owner)).map(uid => ({
    userId: uid, actorId: requestedBy, type: NOTIFY.CHANGE_REQUEST, data: { period: key, ownerId: String(owner), changeId: String(created.id) },
    title: `${name} 申请变更 ${key} 年度目标：${why.length > 40 ? `${why.slice(0, 40)}…` : why}`,
    body: `已锁定的年度目标有一条变更申请(${preview.length} 处改动)待你审批`, link: GOAL_LINK('YEAR', key, owner)
  })))
  return goalChangeView(created, { preview })
}

async function notifyGoalDecision(period, c, actorId, approved, note) {
  const key = periodKey(period)
  await notifySafe([{
    userId: c.requestedBy, actorId, type: NOTIFY.CHANGE_DECIDED,
    data: { period: key, ownerId: String(c.ownerId), changeId: String(c.id), result: approved ? 'APPROVED' : 'REJECTED' },
    title: approved ? `${key} 年度目标变更申请已批准，已生效` : `${key} 年度目标变更申请被驳回`,
    body: note ? `意见：${note.slice(0, 200)}` : (approved ? '年度目标已按申请更新' : '年度目标保持不变'),
    link: GOAL_LINK('YEAR', key, String(c.requestedBy) !== String(c.ownerId) ? c.ownerId : null)
  }])
}

export async function approveGoalChange({ c, actorId, scope, note, isAdmin = false, now = new Date() }) {
  assertCanDecide(c, actorId, scope, { isAdmin })
  const selfDecide = isSelfDecide(c, actorId, isAdmin)
  if (c.status !== 'PENDING') throw bad(`这条申请已经是 ${c.status}, 不能再审批`)
  const period = await periodOfChange(c)
  const text = note == null ? null : String(note).trim().slice(0, 2000) || null
  const fresh = await prisma.okrPlanChange.findUnique({ where: { id: c.id } })
  if (fresh.status !== 'PENDING') throw bad(`这条申请已经是 ${fresh.status}, 不能再审批`)
  const r = await saveGoals({
    target: { ownerId: String(c.ownerId), operatorId: String(c.requestedBy) }, level: period.type, period,
    objectives: c.payload, change: { actorId, reason: c.reason }, now
  })
  const updated = await prisma.$transaction(async (tx) => {
    const cur = await tx.okrPlanChange.findUnique({ where: { id: c.id } })
    if (cur.status !== 'PENDING') throw bad(`这条申请已经是 ${cur.status}, 不能再审批`)
    const u = await tx.okrPlanChange.update({ where: { id: c.id }, data: { status: 'APPROVED', decidedBy: BigInt(actorId), decidedAt: now, decisionNote: text, appliedAt: now } })
    await writeGoalAudit(tx, {
      periodId: period.id, ownerId: c.ownerId, actorId, now, source: 'CHANGE_APPLY', reason: c.reason,
      rows: [{ action: 'CHANGE_APPROVE', targetRef: `变更申请 #${c.id}`, beforeText: '待审批', afterText: `已批准并生效${selfDecide ? `(${SELF_DECIDE_MARK})` : ''}，改动 ${r.diffs.length} 处${text ? `；意见：${text}` : ''}` }]
    })
    return u
  })
  await notifyGoalDecision(period, c, actorId, true, text)
  return { ...(await goalChangeView(updated, { preview: r.diffs })), ...(selfDecide ? { selfDecide: true } : {}) }
}

export async function rejectGoalChange({ c, actorId, scope, note, isAdmin = false, now = new Date() }) {
  assertCanDecide(c, actorId, scope, { isAdmin })
  const selfDecide = isSelfDecide(c, actorId, isAdmin)
  const text = String(note ?? '').trim()
  if (!text) throw bad('驳回要写原因(note)')
  if (c.status !== 'PENDING') throw bad(`这条申请已经是 ${c.status}, 不能再审批`)
  const period = await periodOfChange(c)
  const updated = await prisma.$transaction(async (tx) => {
    await lockState(tx, period.id, c.ownerId)
    const cur = await tx.okrPlanChange.findUnique({ where: { id: c.id } })
    if (cur.status !== 'PENDING') throw bad(`这条申请已经是 ${cur.status}, 不能再审批`)
    const u = await tx.okrPlanChange.update({ where: { id: c.id }, data: { status: 'REJECTED', decidedBy: BigInt(actorId), decidedAt: now, decisionNote: text.slice(0, 2000) } })
    await writeGoalAudit(tx, { periodId: period.id, ownerId: c.ownerId, actorId, now, source: 'CHANGE_APPLY', reason: text, rows: [{ action: 'CHANGE_REJECT', targetRef: `变更申请 #${c.id}`, beforeText: '待审批', afterText: `已驳回${selfDecide ? `(${SELF_DECIDE_MARK})` : ''}，目标不变` }] })
    return u
  })
  await notifyGoalDecision(period, c, actorId, false, text)
  return { ...(await goalChangeView(updated)), ...(selfDecide ? { selfDecide: true } : {}) }
}

export async function cancelGoalChange({ c, actorId, now = new Date() }) {
  if (String(c.requestedBy) !== String(actorId)) throw new OkrRuleError('只有申请人能撤回这条变更申请', { status: 403, code: 8206 })
  if (c.status !== 'PENDING') throw bad(`这条申请已经是 ${c.status}, 不能撤回`)
  const updated = await prisma.$transaction(async (tx) => {
    await lockState(tx, c.periodId, c.ownerId)
    const cur = await tx.okrPlanChange.findUnique({ where: { id: c.id } })
    if (cur.status !== 'PENDING') throw bad(`这条申请已经是 ${cur.status}, 不能撤回`)
    const u = await tx.okrPlanChange.update({ where: { id: c.id }, data: { status: 'CANCELED', decidedBy: BigInt(actorId), decidedAt: now } })
    await writeGoalAudit(tx, { periodId: c.periodId, ownerId: c.ownerId, actorId, now, source: 'CHANGE_APPLY', rows: [{ action: 'CHANGE_CANCEL', targetRef: `变更申请 #${c.id}`, beforeText: '待审批', afterText: '申请人已撤回，目标不变' }] })
    return u
  })
  return goalChangeView(updated)
}

/** 当前目标的 payload(提交时没带 objectives = 按当前保存的提交) */
export async function currentPayload(period, ownerId) {
  return goalPayload(await loadSet(prisma, period.id, ownerId))
}
