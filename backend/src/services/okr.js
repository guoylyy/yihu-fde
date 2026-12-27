// 周 OKR 的数据操作。路由、MCP(经路由)、定时任务都走这里。
// 与任务 / 工时完全独立: 不读写 Task / Timesheet。5.0 起 O 可挂项目(okr_objective_projects, 只读 Project 校验存在与取名称)。
import prisma from '../lib/prisma.js'
import { deleteKeyResultsById } from '../lib/okrKrDelete.js'
import { pushNotification } from '../lib/notify.js'
import { exemptIds } from './okrExempt.js'
import { okrLimits } from './okrLimits.js'
import {
  normalizeProjectIds, assertProjectsExist, replaceObjectiveProjects, deleteObjectiveProjects, copyObjectiveProjects,
  projectsByObjective, objectiveIdsOfProject
} from './okrObjectiveProjects.js'
import { blockerOwnerNames, riskFields, riskSummary, assertBlockerOwnersExist } from './okrBlockers.js'
import { decisionBriefsByObjective, detachDecisions } from './okrDecisions.js'
import { assertPlanUnlocked, auditPlanChange, loadPlanRows } from './okrPlanAudit.js'
import {
  OkrRuleError, isoWeekOf, weekRange, weekKey, shiftWeek, compareWeek, nextStatus, timeStatus,
  isReopened, isEditable, isScorable, isLate, submitDeadline, normalizePlan, checkKrStatus,
  krProgress, objectiveProgress, personProgress, weightedScore, derivedObjectiveStatus,
  validScore, personalStatus, equalWeights, isPersonMissedInWeek, UPDATE_KINDS,
  creatableRange, isCreatableWeek, isPastWeek, planWritable, isProgressWritable, unhandledKrs,
  shanghaiDateKey, parseMilestones, milestonesWithDone, milestoneStatus, checkMilestoneValue
} from './okrRules.js'
import { Okr27Error, isAutoMetric, AUTO_KR_READONLY_MSG } from './okr27Rules.js'

export { planWritable }

export { OkrRuleError }

const r4 = n => (n == null ? null : Math.round(n * 10000) / 10000)
const forbidden = (msg, code = 8105) => new OkrRuleError(msg, { status: 403, code })
const conflict = (msg, code = 8107) => new OkrRuleError(msg, { status: 409, code })
const notFound = (msg = '不存在', code = 8108) => new OkrRuleError(msg, { status: 404, code })

export const READ_ONLY_MSG = '本周 OKR 已进入复盘或已归档, 计划和进展只读; 需要修改请主管重开本周'
const CLOSED_MSG = '本周 OKR 已归档, 计划、进展和评分只读; 需要修改请 ADMIN 重开本周'

/** 上海日期(用于 OkrUpdate.date, @db.Date) */
function shanghaiDate(now = new Date()) {
  const wall = new Date(now.getTime() + 8 * 3600 * 1000)
  return new Date(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate()))
}

// ---------------------------------------------------------------- 周期

/** 把周期按时间往前推一步(只进不退), 持久化后返回最新行 */
async function syncStatus(cycle, now = new Date(), db = prisma) {
  const want = nextStatus(cycle, now)
  if (!want) return cycle
  return db.okrCycle.update({
    where: { id: cycle.id },
    data: { status: want, ...(want === 'CLOSED' ? { closedAt: now, closedBy: null } : {}) }
  })
}

/** 超出新建窗口的报错文案: 只能为 2026-W01 ~ 2026-W48 之间的周新建或补录计划 */
export function outOfRangeMessage(week, now = new Date()) {
  const { from, to } = creatableRange(now)
  return `${weekKey(week)} 没有 OKR 周期; 只能为 ${weekKey(from)}(本年第一周) ~ ${weekKey(to)}(下周) 之间的周新建或补录计划`
}

/**
 * 取某一周的周期。create=true 时不存在就建(本年第 1 周 ~ 下周; 再往后不建, 防止随手造出几十年后的周期)。
 * 只有写接口(保存/提交计划、顺延)传 create, 读接口不偷偷建过去的周。
 * 补录: 建一个已经过完的周时直接给 IN_PROGRESS, 并按「重开」处理(reopenedAt=now, reopenedBy=null 表示
 * 系统为补录开放), 否则会被时间立刻推成 CLOSED。它和主管重开一样, 等主管归档后才只读。
 * 已经存在的周期(包括已归档的)不受影响 —— 补录放开的只是「没有周期的周」。
 * 返回 null 表示不存在且未建
 */
export async function getCycle(week, { create = false, anyWeek = false, now = new Date(), db = prisma } = {}) {
  let cycle = await db.okrCycle.findUnique({ where: { year_weekNo: { year: week.year, weekNo: week.weekNo } } })
  if (!cycle) {
    if (!create) return null
    // anyWeek: 内部用(顺延到某个已有周期的下一周), 不受「本周/下周」限制
    if (!anyWeek && !isCreatableWeek(week, now)) throw notFound(outOfRangeMessage(week, now))
    const { start, end } = weekRange(week.year, week.weekNo)
    const backfill = isPastWeek(week, now)
    try {
      cycle = await db.okrCycle.create({
        data: {
          year: week.year, weekNo: week.weekNo, startDate: start, endDate: end,
          status: backfill ? 'IN_PROGRESS' : timeStatus({ startDate: start, endDate: end }, now),
          ...(backfill ? { reopenedAt: now, reopenedBy: null } : {})
        }
      })
    } catch (e) {
      // 并发首建撞唯一键: 读回已存在的那条, 保证同一周永远只有一个周期
      if (e.code !== 'P2002') throw e
      cycle = await db.okrCycle.findUnique({ where: { year_weekNo: { year: week.year, weekNo: week.weekNo } } })
    }
  }
  return syncStatus(cycle, now, db)
}

export function cycleView(cycle, now = new Date()) {
  return {
    id: String(cycle.id),
    year: cycle.year,
    weekNo: cycle.weekNo,
    key: weekKey(cycle),
    startDate: cycle.startDate,
    endDate: cycle.endDate,
    submitDeadline: submitDeadline(cycle.startDate),
    status: cycle.status,
    // reopenedBy 为空的「重开」是系统为补录开放的, 界面上不显示「已重开」
    reopened: isReopened(cycle) && cycle.reopenedBy != null,
    // 补录: 这一周已经过完(周日 24:00 之后), 此时写的计划记迟交
    backfilled: new Date(cycle.endDate).getTime() < now.getTime(),
    reopenedAt: cycle.reopenedAt,
    closedAt: cycle.closedAt,
    editable: isEditable(cycle.status),
    // OKR 3.0: KR 进展与完成开关、自评、主管评分只要没归档都能做(不再卡周五 / 周日)
    progressWritable: isProgressWritable(cycle.status),
    scorable: isScorable(cycle.status),
    deadlinePassed: now.getTime() >= submitDeadline(cycle.startDate).getTime()
  }
}

// ---------------------------------------------------------------- 读

const USER_SELECT = { id: true, name: true, username: true, avatarUrl: true, role: true }

async function loadUsers(ids) {
  const uniq = [...new Set(ids.filter(v => v != null).map(String))].map(BigInt)
  if (!uniq.length) return new Map()
  const rows = await prisma.user.findMany({ where: { id: { in: uniq } }, select: USER_SELECT })
  return new Map(rows.map(u => [String(u.id), { id: String(u.id), name: u.name, username: u.username, avatarUrl: u.avatarUrl, role: u.role }]))
}

function krView(k) {
  return {
    id: String(k.id), seq: k.seq, title: k.title, metricType: k.metricType, unit: k.unit,
    targetValue: k.targetValue, currentValue: k.currentValue, weight: k.weight, status: k.status,
    // 6.0: 阶段型带阶段明细(done 已按已完成阶段数回写), 其他类型为 null
    milestones: k.metricType === 'MILESTONE' ? parseMilestones(k.milestones) : null,
    blockers: k.blockers ?? null,
    progress: r4(krProgress(k)), updatedAt: k.updatedAt
  }
}

function updateView(u, users) {
  return {
    id: String(u.id), krId: u.krId != null ? String(u.krId) : null, date: u.date, kind: u.kind,
    content: u.content, valueBefore: u.valueBefore, valueAfter: u.valueAfter,
    statusBefore: u.statusBefore, statusAfter: u.statusAfter,
    source: u.source, sourceQuote: u.sourceQuote,
    createdBy: users.get(String(u.createdBy)) || { id: String(u.createdBy) }, createdAt: u.createdAt,
    // 主管代填: 前端显示「由 XX 代填」
    onBehalfOf: u.operatorId != null ? (users.get(String(u.operatorId)) || { id: String(u.operatorId) }) : null
  }
}

function objectiveView(o, users, { detail = true, blockerNames = new Map(), today } = {}) {
  const krs = [...(o.keyResults || [])].sort((a, b) => a.seq - b.seq)
  const v = {
    id: String(o.id), seq: o.seq, title: o.title, description: o.description, weight: o.weight,
    status: o.status, selfScore: o.selfScore, managerScore: o.managerScore, managerComment: o.managerComment,
    // 6.0: 风险等级 + 卡点摘要 { text, ownerId, ownerName, dueDate, overdue }
    ...riskFields(o, blockerNames, today),
    submittedAt: o.submittedAt, lateSubmit: o.lateSubmit,
    submittedByOperator: !!o.submittedByOperator,
    onBehalfOf: o.operatorId != null ? (users.get(String(o.operatorId)) || { id: String(o.operatorId) }) : null,
    progress: r4(objectiveProgress({ keyResults: krs })),
    keyResults: krs.map(krView)
  }
  if (detail) {
    v.updates = (o.updates || []).map(u => updateView(u, users))
    v.scores = (o.scores || []).map(s => ({
      id: String(s.id), role: s.role, score: s.score, comment: s.comment, source: s.source, at: s.at,
      scorer: users.get(String(s.scorerId)) || { id: String(s.scorerId) },
      onBehalfOf: s.operatorId != null ? (users.get(String(s.operatorId)) || { id: String(s.operatorId) }) : null
    }))
    v.misses = (o.misses || []).map(m => ({
      id: String(m.id), reason: m.reason, createdAt: m.createdAt,
      carriedToCycleId: m.carriedToCycleId != null ? String(m.carriedToCycleId) : null,
      carriedToObjectiveId: m.carriedToObjId != null ? String(m.carriedToObjId) : null
    }))
  }
  return v
}

/** 某人某周的 OKR(含 KR、进展、评分历史) */
export async function personWeek(cycle, ownerId, { detail = true, updatesPerObjective = 30, now = new Date() } = {}) {
  const objectives = await prisma.okrObjective.findMany({
    where: { cycleId: cycle.id, ownerId: BigInt(ownerId) },
    orderBy: { seq: 'asc' },
    include: {
      keyResults: true,
      ...(detail ? {
        updates: { orderBy: { createdAt: 'desc' }, take: updatesPerObjective },
        scores: { orderBy: { at: 'desc' } },
        misses: { orderBy: { createdAt: 'desc' } }
      } : {})
    }
  })
  const userIds = [ownerId]
  for (const o of objectives) {
    userIds.push(o.operatorId)
    if (!detail) continue
    for (const u of o.updates) userIds.push(u.createdBy, u.operatorId)
    for (const s of o.scores) userIds.push(s.scorerId, s.operatorId)
  }
  const users = await loadUsers(userIds)
  const projects = await projectsByObjective(objectives.map(o => o.id))
  const blockerNames = await blockerOwnerNames(objectives)
  // 9.0: 每个 O 最近 3 条决策
  const decisions = await decisionBriefsByObjective(objectives.map(o => o.id))
  const today = shanghaiDateKey(now)
  const views = objectives.map(o => ({
    ...objectiveView(o, users, { detail, blockerNames, today }),
    projects: projects.get(String(o.id)) || [],
    decisions: decisions.get(String(o.id)) || []
  }))
  const cv = cycleView(cycle, now)
  return {
    cycle: cv,
    owner: users.get(String(ownerId)) || { id: String(ownerId) },
    // 与团队 / 统计同口径: NONE / ON_TIME / LATE; 补录的周提交即 LATE
    submission: personSummary(cycle, objectives).submission,
    backfilled: cv.backfilled,
    personalStatus: personalStatus(cycle.status, objectives),
    completion: r4(personProgress(objectives)),
    selfScore: weightedScore(objectives, 'selfScore'),
    managerScore: weightedScore(objectives, 'managerScore'),
    objectives: views
  }
}

// ---------------------------------------------------------------- 计划

/**
 * 保存计划(草稿)或提交。整份覆盖: 传进来的就是这周的全部 O/KR。
 * - 带 id 的更新, 不带的新建, 没传的删除(已有进展/评分的不许删, 提示改成 DROPPED)
 * - 已提交过的人再保存也按提交标准校验, 免得提交后把权重改坏
 * - 提交: 未提交的 O 打上 submittedAt; 过了周一 24:00 记 lateSubmit, 不拦
 * - 同一周反复提交不会产生第二个周期(周期按 year+weekNo 唯一)
 * - 0.6.2: 这人这周计划已二级确认(CONFIRMED) → 400 / 8201, 只能走变更申请; 审批通过时由 okrPlanConfirm 带 change 调用(跳过锁)。
 *   每次落库都把计划层差异逐条写进 okr_plan_audit(actorId 缺省 = 实际操作人)
 * change: { actorId, reason } —— 变更申请批准后套用: 跳过锁校验, 审批人记为 actor, source=CHANGE_APPLY,
 *   新增的 O 跟着这份计划原来的迟交标记走(不因为审批晚了把整份计划记成迟交)
 */
export async function savePlan({ ownerId, operatorId = null, week, objectives, submit = false, change = null, now = new Date() }) {
  const cycle = await getCycle(week, { create: true, now })
  if (!(await canWritePlan(cycle, BigInt(ownerId)))) throw forbidden(READ_ONLY_MSG)
  return prisma.$transaction(tx => writePlan(tx, { cycle, ownerId, operatorId, objectives, submit, change, now }), PLAN_TX)
}

/**
 * writePlan 的事务一律 READ COMMITTED(0.8.18)。
 * replaceObjectiveProjects 是「先按 objective_id 删关联, 再插新关联」。REPEATABLE READ 下, 删一个还没有关联的 O(新建的 O 总在
 * 唯一索引尾部)会在索引尾部(supremum)加 X 间隙锁; 间隙锁彼此兼容, 两个人同时保存周计划就各持一把, 再各自往这个间隙插入,
 * 互等 → InnoDB 回滚其中一个(P2034) → 500。全量测试里 okr-v5 保存计划偶发 500 就是它, 用两个连接可以稳定复现。
 * READ COMMITTED 下普通删除不加间隙锁, 两边都只锁自己的行; 同一个 O 的并发保存仍由先更新 O 行拿到的行锁串行
 * (后者的 DELETE 是当前读, 会删掉前者刚提交的关联, 最终只留后提交的那份)。变更申请的预演 / 批准两条路同样用这个配置
 */
export const PLAN_TX = Object.freeze({ timeout: 20000, isolationLevel: 'ReadCommitted' })

const DRY_RUN = Symbol('okr-plan-dry-run')

/**
 * 0.6.2 变更申请预演: 在事务里按 savePlan 同一套逻辑把 objectives 落一遍, 拿到计划层差异后整体回滚, 库里什么都不留。
 * 落库会失败的(删有进展的 O / KR、权重不合法 ...)在这里就原样抛出, 提交申请时就能拦下。返回 diff 行
 */
export async function previewPlan({ cycle, ownerId, operatorId = null, objectives, submit = false, now = new Date() }) {
  let diffs = null
  try {
    await prisma.$transaction(async (tx) => {
      const r = await writePlan(tx, { cycle, ownerId, operatorId, objectives, submit, change: { actorId: operatorId ?? ownerId, reason: null }, dryRun: true, now })
      diffs = r.diffs
      throw DRY_RUN
    }, PLAN_TX)
  } catch (e) {
    if (e !== DRY_RUN) throw e
  }
  return diffs
}

/** savePlan 的落库部分(调用方负责周期可写校验与开事务)。dryRun: 不写审计, 返回 diffs 供预演 */
export async function writePlan(tx, { cycle, ownerId, operatorId = null, objectives, submit = false, change = null, dryRun = false, now = new Date() }) {
  const owner = BigInt(ownerId)
  // 代管留痕: 他人代为保存/提交记操作人; 本人自己保存时清空
  const operator = operatorId != null && String(operatorId) !== String(ownerId) ? BigInt(operatorId) : null
  {
    if (!change) await assertPlanUnlocked(tx, cycle.id, owner)
    const existing = await tx.okrObjective.findMany({
      where: { cycleId: cycle.id, ownerId: owner },
      include: { keyResults: true, _count: { select: { updates: true, scores: true, misses: true } } }
    })
    const alreadySubmitted = existing.some(o => o.submittedAt)
    const today = shanghaiDateKey(now)
    // 0.6.5: O / KR 数量上限读系统设置
    const limits = await okrLimits(tx)
    const plan = normalizePlan(objectives, { strict: submit || alreadySubmitted, today, limits })
    // 5.0: 每个 O 的 projectIds(normalizePlan 与入参逐条对应); null = 没传, 不动已有关联
    const projectIdsOf = plan.map((o, i) => normalizeProjectIds(objectives[i]?.projectIds, o.title))
    await assertProjectsExist(projectIdsOf.flatMap(ids => ids || []), tx)
    await assertBlockerOwnersExist(plan.map(o => o.blockerOwnerId), tx)
    const by = operator ?? owner
    const projectLinks = []

    const byId = new Map(existing.map(o => [String(o.id), o]))
    const keepIds = new Set(plan.filter(o => o.id).map(o => o.id))
    for (const o of plan) {
      if (o.id && !byId.has(o.id)) throw new OkrRuleError(`O ${o.id} 不是${operator ? '此人' : '你'}这周的`, { code: 8101 })
    }

    // 删除: 没出现在新计划里的 O
    for (const old of existing) {
      if (keepIds.has(String(old.id))) continue
      const c = old._count
      if (c.updates || c.scores || c.misses) {
        throw conflict(`「${old.title}」已有进展或评分记录, 不能删除; 不做了可以把它的状态改成 DROPPED`)
      }
      await deleteKeyResultsById(tx, old.keyResults.map(k => k.id))
      await deleteObjectiveProjects(tx, old.id)
      // 9.0: 挂在这个 O 上的决策保留(objectiveId 置空 + detail 加「[原 O 已删除]」), 不级联删除
      await detachDecisions(tx, old)
      await tx.okrObjective.delete({ where: { id: old.id } })
    }

    // 迟交按被操作人这一周的截止判定(周期即被操作人的周期), 与谁点的提交无关
    const late = change ? existing.some(o => o.lateSubmit) : isLate(cycle.startDate, now)
    for (const [i, o] of plan.entries()) {
      const live = o.status !== 'DROPPED'
      const submitFields = submit && live ? { submittedAt: now, lateSubmit: late, submittedByOperator: operator != null } : {}
      let objId
      if (o.id) {
        const old = byId.get(o.id)
        objId = old.id
        await tx.okrObjective.update({
          where: { id: objId },
          data: {
            seq: o.seq, title: o.title, description: o.description, weight: o.weight, status: o.status,
            ...blockerData(o),
            operatorId: operator,
            // 已提交的保留第一次的提交时间与迟交标记
            ...(old.submittedAt ? {} : submitFields)
          }
        })
        const oldKrs = new Map(old.keyResults.map(k => [String(k.id), k]))
        const keepKr = new Set(o.keyResults.filter(k => k.id).map(k => k.id))
        for (const k of o.keyResults) {
          if (k.id && !oldKrs.has(k.id)) throw new OkrRuleError(`KR ${k.id} 不属于「${o.title}」`, { code: 8102 })
        }
        for (const ok of old.keyResults) {
          if (keepKr.has(String(ok.id))) continue
          const n = await tx.okrUpdate.count({ where: { krId: ok.id } })
          if (n) throw conflict(`KR「${ok.title}」已有进展记录, 不能删除`)
          await tx.okrKeyResult.delete({ where: { id: ok.id } })
        }
        for (const k of o.keyResults) {
          if (k.id) {
            const ok = oldKrs.get(k.id)
            // 当前值/状态的变化走「追加进展」留痕, 计划里只改定义; 类型变了状态不相容就清掉
            let status = ok.status
            try { checkKrStatus(k.metricType, status) } catch { status = k.metricType === 'BINARY' ? null : 'ON_TRACK' }
            if (status == null && k.metricType !== 'BINARY') status = 'ON_TRACK'
            const ms = k.metricType === 'MILESTONE' ? milestonePlanUpdate(ok, k, status, today) : { milestones: null }
            if (ms.status) status = ms.status
            await tx.okrKeyResult.update({
              where: { id: ok.id },
              data: {
                seq: k.seq, title: k.title, metricType: k.metricType, unit: k.unit, targetValue: k.targetValue, weight: k.weight, status, milestones: ms.milestones,
                ...(k.blockers !== undefined ? { blockers: k.blockers } : {})
              }
            })
          } else {
            await tx.okrKeyResult.create({ data: krData(objId, k) })
          }
        }
      } else {
        const created = await tx.okrObjective.create({
          data: {
            cycleId: cycle.id, ownerId: owner, seq: o.seq, title: o.title, description: o.description,
            weight: o.weight, status: o.status, ...blockerData(o), operatorId: operator, ...submitFields
          }
        })
        objId = created.id
        for (const k of o.keyResults) await tx.okrKeyResult.create({ data: krData(objId, k) })
      }
      // 全量替换项目关联: O 行已被上面的 update / create 锁住, 并发保存同一 O 会在这里排队
      if (projectIdsOf[i] !== null) {
        await replaceObjectiveProjects(tx, objId, projectIdsOf[i], by)
        projectLinks.push({ objectiveId: String(objId), projectIds: projectIdsOf[i] })
      }
      const fresh = await tx.okrObjective.findUnique({ where: { id: objId }, include: { keyResults: true } })
      const st = derivedObjectiveStatus(fresh)
      if (st !== fresh.status) await tx.okrObjective.update({ where: { id: objId }, data: { status: st } })
    }
    const diffs = await auditPlanChange(tx, {
      cycleId: cycle.id, ownerId: owner, actorId: change ? change.actorId : by, before: existing,
      source: change ? 'CHANGE_APPLY' : 'DIRECT', reason: change?.reason ?? null, write: !dryRun, now
    })
    return { cycle, late: submit ? late : undefined, projectLinks, audited: diffs.length, diffs }
  }
}

/** 见 okrRules.planWritable; 只在复盘期才需要查这人交没交过 */
export async function canWritePlan(cycle, ownerId, db = prisma) {
  if (isEditable(cycle.status)) return true
  if (cycle.status !== 'REVIEW') return false
  const n = await db.okrObjective.count({ where: { cycleId: cycle.id, ownerId: BigInt(ownerId), submittedAt: { not: null } } })
  return planWritable(cycle.status, n > 0)
}

function krData(objectiveId, k) {
  return {
    objectiveId, seq: k.seq, title: k.title, metricType: k.metricType, unit: k.unit,
    targetValue: k.targetValue, currentValue: k.currentValue ?? 0, weight: k.weight, status: k.status,
    milestones: k.milestones ? JSON.stringify(k.milestones) : null,
    blockers: k.blockers ?? null
  }
}

/** O 的卡点 / 风险字段: 没传的不写(不动已有的) */
function blockerData(o) {
  const d = {}
  if (o.blockers !== undefined) {
    d.blockers = o.blockers
    d.blockerOwnerId = o.blockerOwnerId != null ? BigInt(o.blockerOwnerId) : null
    d.blockerDueDate = o.blockerDueDate ? new Date(`${o.blockerDueDate}T00:00:00.000Z`) : null
  }
  if (o.riskLevel !== undefined) d.riskLevel = o.riskLevel
  return d
}

/**
 * 计划里改已有的阶段型 KR: 已完成阶段数(currentValue)只走进展接口改, 这里沿用旧值。
 * 没传 milestones = 沿用旧的阶段明细(老前端不认识这个字段, 整份覆盖时不能把阶段清掉), 此时目标值要等于旧阶段数。
 * 阶段数不能少于已完成数; 换类型过来时旧当前值也得是合法的已完成阶段数。返回 { milestones(JSON|null), status }
 */
function milestonePlanUpdate(old, k, status, today) {
  const done = Number(old.currentValue)
  let list = k.milestones
  if (!list) {
    const prev = old.metricType === 'MILESTONE' ? parseMilestones(old.milestones) : []
    if (prev.length && prev.length !== k.targetValue) {
      throw new OkrRuleError(`「${k.title}」有 ${prev.length} 个阶段, 目标值却是 ${k.targetValue}; 改阶段数请把 milestones 一起传上来`, { code: 8102 })
    }
    list = prev.length ? prev : null
  }
  if (!Number.isInteger(done) || done < 0 || done > k.targetValue) {
    throw new OkrRuleError(`「${k.title}」已完成 ${old.currentValue} 个阶段, 阶段型 KR 的阶段数要 ≥ 已完成数(且已完成数是整数)`, { code: 8102 })
  }
  const withDone = list ? milestonesWithDone(list, done) : null
  return {
    milestones: withDone ? JSON.stringify(withDone) : null,
    status: milestoneStatus({ done, target: k.targetValue, milestones: withDone, status, today })
  }
}

// ---------------------------------------------------------------- 进展

async function loadObjective(objectiveId, db = prisma) {
  if (!/^\d+$/.test(String(objectiveId))) throw notFound('O 不存在')
  const o = await db.okrObjective.findUnique({ where: { id: BigInt(objectiveId) }, include: { cycle: true, keyResults: true } })
  if (!o) throw notFound('O 不存在')
  // 0.8.9: 年 / 季 / 月目标(OKR 2.0, 挂 period)不走周 OKR 的进展 / 完成 / 评分接口
  if (o.cycleId == null) throw new Okr27Error('GOAL_KR_NOT_WEEKLY', '这是年 / 季 / 月目标，进展不走周 OKR 接口；请在「OKR 目标」页修改')
  o.cycle = await syncStatus(o.cycle)
  return o
}

function assertOwner(o, userId, what = '只能改自己的 OKR') {
  if (String(o.ownerId) !== String(userId)) throw forbidden(what, 8109)
}

function assertWritable(o) {
  if (!isProgressWritable(o.cycle.status)) throw forbidden(READ_ONLY_MSG)
  if (!o.submittedAt) throw conflict('这周的 OKR 还没提交, 先让本人在页面上提交计划', 8110)
  if (o.status === 'DROPPED') throw conflict(`「${o.title}」已放弃(DROPPED), 不再记进展`)
}

/** BINARY 的值只有 0/1, 并和状态联动 */
function binaryValue(v) {
  const n = Number(v)
  if (n !== 0 && n !== 1) throw new OkrRuleError('是/否型 KR 的值只能是 1(完成) 或 0(未完成)', { code: 8104 })
  return n
}

/**
 * 推进一条 KR 并写一条 OkrUpdate(过程数据只增不改)。
 * value / status 都可选, 至少给一个或给 content
 */
async function applyKrChange(tx, { o, kr, value, status, content, kind, source, sourceQuote, agentProfileId, userId, operatorId = null, now }) {
  const before = { value: kr.currentValue, status: kr.status }
  let newValue = kr.currentValue
  let newStatus = kr.status
  let milestones
  if (kr.metricType === 'MILESTONE') {
    // 阶段型: 值 = 已完成阶段数(0..阶段数的整数); 明确标 DONE = 全部阶段完成; 状态与阶段 done 由服务器推导回写
    const explicit = status !== undefined && status !== null && status !== '' ? checkKrStatus(kr.metricType, status) : null
    newValue = value !== undefined && value !== null && value !== '' ? checkMilestoneValue(value, kr.targetValue, kr.title) : kr.currentValue
    if (explicit === 'DONE') newValue = Number(kr.targetValue)
    const list = milestonesWithDone(parseMilestones(kr.milestones), newValue)
    newStatus = milestoneStatus({ done: newValue, target: Number(kr.targetValue), milestones: list, status: explicit ?? kr.status, explicit: !!explicit, today: shanghaiDateKey(now) })
    milestones = list.length ? JSON.stringify(list) : kr.milestones
    value = undefined
    status = undefined
  }
  if (value !== undefined && value !== null && value !== '') {
    newValue = kr.metricType === 'BINARY' ? binaryValue(value) : Number(value)
    if (!Number.isFinite(newValue)) throw new OkrRuleError('数值不是数字', { code: 8104 })
    if (kr.metricType === 'BINARY' && (status === undefined || status === null || status === '')) {
      newStatus = newValue === 1 ? 'DONE' : (kr.status === 'MISSED' ? 'MISSED' : null)
    }
  }
  if (status !== undefined && status !== null && status !== '') {
    newStatus = checkKrStatus(kr.metricType, status)
    if (kr.metricType === 'BINARY') newValue = newStatus === 'DONE' ? 1 : 0
  }
  await tx.okrKeyResult.update({ where: { id: kr.id }, data: { currentValue: newValue, status: newStatus, ...(milestones !== undefined ? { milestones } : {}) } })
  const text = String(content || '').trim() || autoContent(kr, before, { value: newValue, status: newStatus })
  const upd = await tx.okrUpdate.create({
    data: {
      cycleId: o.cycleId, objectiveId: o.id, krId: kr.id, date: shanghaiDate(now), kind,
      content: text.slice(0, 5000),
      valueBefore: before.value, valueAfter: newValue,
      statusBefore: before.status, statusAfter: newStatus,
      source, sourceQuote: sourceQuote ? String(sourceQuote).slice(0, 1000) : null,
      agentProfileId: agentProfileId ? BigInt(agentProfileId) : null,
      createdBy: BigInt(userId), operatorId: operatorId != null ? BigInt(operatorId) : null
    }
  })
  const fresh = await tx.okrObjective.findUnique({ where: { id: o.id }, include: { keyResults: true } })
  const st = derivedObjectiveStatus(fresh)
  if (st !== fresh.status) await tx.okrObjective.update({ where: { id: o.id }, data: { status: st } })
  return upd
}

function autoContent(kr, before, after) {
  const unit = kr.unit || ''
  const parts = []
  if (before.value !== after.value) parts.push(`当前值 ${before.value}${unit} → ${after.value}${unit}`)
  if (before.status !== after.status) parts.push(`状态 ${before.status || '未定'} → ${after.status || '未定'}`)
  return `「${kr.title}」${parts.join(', ') || '无变化'}`
}

/** 追加进展: 文字必填, 可挂到某条 KR 并同时推进它的数值 */
/**
 * userId = 实际操作人; ownerId = 被操作人(缺省 = userId)。ownerId ≠ userId 即主管代填,
 * 代管权限由路由层 resolveOkrTarget 校验, 这里只校验 O 确实属于被操作人
 */
const proxyOf = (ownerId, userId) => (ownerId != null && String(ownerId) !== String(userId) ? userId : null)

export async function appendUpdate({ objectiveId, userId, ownerId, content, krId, valueAfter, status, kind = 'MIDWEEK', source = 'MANUAL', sourceQuote, agentProfileId, now = new Date() }) {
  // 0.8.9 OKR-05: 想借进展接口改自动类型 KR 的数值, 同样 400 AUTO_KR_READONLY
  if (krId != null && /^\d+$/.test(String(krId)) && valueAfter !== undefined && valueAfter !== null && valueAfter !== '') {
    const k = await prisma.okrKeyResult.findUnique({ where: { id: BigInt(krId) }, select: { metricType: true } })
    if (k && isAutoMetric(k.metricType)) throw new Okr27Error('AUTO_KR_READONLY', AUTO_KR_READONLY_MSG)
  }
  const o = await loadObjective(objectiveId)
  const operatorId = proxyOf(ownerId, userId)
  assertOwner(o, ownerId ?? userId, operatorId ? '这个 O 不属于目标员工' : '只能给自己的 OKR 追加进展')
  assertWritable(o)
  const text = String(content ?? '').trim()
  if (!text) throw new OkrRuleError('进展内容不能为空', { code: 8111 })
  if (!UPDATE_KINDS.includes(kind)) throw new OkrRuleError(`kind 只能是 ${UPDATE_KINDS.join('/')}`, { code: 8111 })
  const hasValue = valueAfter !== undefined && valueAfter !== null && valueAfter !== ''
  const hasStatus = status !== undefined && status !== null && status !== ''
  let kr = null
  if (krId != null && krId !== '') {
    kr = o.keyResults.find(k => String(k.id) === String(krId))
    if (!kr) throw new OkrRuleError('这条 KR 不属于这个 O', { code: 8102 })
  } else if (hasValue || hasStatus) {
    throw new OkrRuleError('要改数值或状态请指明是哪条 KR(krId)', { code: 8111 })
  }
  return prisma.$transaction(async (tx) => {
    if (kr && (hasValue || hasStatus)) {
      return applyKrChange(tx, { o, kr, value: valueAfter, status, content: text, kind, source, sourceQuote, agentProfileId, userId, operatorId, now })
    }
    return tx.okrUpdate.create({
      data: {
        cycleId: o.cycleId, objectiveId: o.id, krId: kr ? kr.id : null, date: shanghaiDate(now), kind,
        content: text.slice(0, 5000),
        valueBefore: kr ? kr.currentValue : null, valueAfter: kr ? kr.currentValue : null,
        source, sourceQuote: sourceQuote ? String(sourceQuote).slice(0, 1000) : null,
        agentProfileId: agentProfileId ? BigInt(agentProfileId) : null,
        createdBy: BigInt(userId), operatorId: operatorId != null ? BigInt(operatorId) : null
      }
    })
  })
}

/** 直接改 KR 当前值/状态(周中), 同样留一条 OkrUpdate */
export async function patchKr({ krId, userId, ownerId, currentValue, status, note, source = 'MANUAL', sourceQuote, agentProfileId, now = new Date() }) {
  if (!/^\d+$/.test(String(krId))) throw notFound('KR 不存在')
  const kr = await prisma.okrKeyResult.findUnique({ where: { id: BigInt(krId) } })
  if (!kr) throw notFound('KR 不存在')
  // 0.8.9 OKR-05: 自动类型 KR 的当前值只能由系统写(页面 / 助手 MCP 同一条路, 都在这里拒)
  if (isAutoMetric(kr.metricType)) throw new Okr27Error('AUTO_KR_READONLY', AUTO_KR_READONLY_MSG)
  const o = await loadObjective(kr.objectiveId)
  const operatorId = proxyOf(ownerId, userId)
  assertOwner(o, ownerId ?? userId, operatorId ? '这条 KR 不属于目标员工' : '只能改自己的 KR')
  assertWritable(o)
  const hasValue = currentValue !== undefined && currentValue !== null && currentValue !== ''
  const hasStatus = status !== undefined && status !== null && status !== ''
  if (!hasValue && !hasStatus) throw new OkrRuleError('currentValue 和 status 至少给一个', { code: 8111 })
  return prisma.$transaction(tx => applyKrChange(tx, {
    o, kr, value: currentValue, status, content: note, kind: 'MIDWEEK', source, sourceQuote, agentProfileId, userId, operatorId, now
  }))
}

/**
 * KR 完成开关: done=true → DONE(BINARY 值 1, 数值型值 = 目标值); done=false → MISSED(明确「未完成」,
 * 数值型的当前值不动, 进度由人另填; BINARY 的值随状态为 0)。
 * 阶段型(6.0): done=true = 全部阶段置完成; done=false = 只把状态改 MISSED, 阶段不动。同样留一条 OkrUpdate。
 * 返回该 KR 最新状态 + 所属 O 的完成度 / 状态 + 本人这周的整体完成度, 前端拿来立刻重算
 */
export async function completeKr({ krId, userId, ownerId, done, note, source = 'MANUAL', sourceQuote, agentProfileId, now = new Date() }) {
  if (typeof done !== 'boolean') throw new OkrRuleError('done 要是 true 或 false', { code: 8111 })
  if (!/^\d+$/.test(String(krId))) throw notFound('KR 不存在')
  const kr = await prisma.okrKeyResult.findUnique({ where: { id: BigInt(krId) } })
  if (!kr) throw notFound('KR 不存在')
  if (isAutoMetric(kr.metricType)) throw new Okr27Error('AUTO_KR_READONLY', AUTO_KR_READONLY_MSG)
  const o = await loadObjective(kr.objectiveId)
  const operatorId = proxyOf(ownerId, userId)
  assertOwner(o, ownerId ?? userId, operatorId ? '这条 KR 不属于目标员工' : '只能改自己的 KR')
  assertWritable(o)
  const value = done ? (kr.metricType === 'BINARY' ? 1 : kr.targetValue) : undefined
  const upd = await prisma.$transaction(tx => applyKrChange(tx, {
    o, kr, value, status: done ? 'DONE' : 'MISSED', content: note, kind: 'MIDWEEK',
    source, sourceQuote, agentProfileId, userId, operatorId, now
  }))
  const fresh = await prisma.okrObjective.findUnique({ where: { id: o.id }, include: { keyResults: true } })
  const krs = [...fresh.keyResults].sort((a, b) => a.seq - b.seq)
  const mine = await prisma.okrObjective.findMany({ where: { cycleId: o.cycleId, ownerId: o.ownerId }, include: { keyResults: true } })
  return {
    update: upd,
    kr: krView(krs.find(k => k.id === kr.id)),
    objective: { id: String(fresh.id), status: fresh.status, progress: r4(objectiveProgress({ keyResults: krs })) },
    completion: r4(personProgress(mine))
  }
}

// ---------------------------------------------------------------- 评分

/**
 * 自评前置: 这人这周每个未 DROPPED 的 O 下每条 KR 都处理完了(DONE / MISSED, 或数值型记过进度)。
 * 缺哪条就点名: 还有 2 条 KR 没有标记完成或未完成：O1-KR3、O2-KR1
 */
async function assertKrsHandled(o) {
  const objs = await prisma.okrObjective.findMany({
    where: { cycleId: o.cycleId, ownerId: o.ownerId, status: { not: 'DROPPED' } },
    include: { keyResults: true }
  })
  const krIds = objs.flatMap(x => x.keyResults.map(k => k.id))
  const ups = krIds.length
    ? await prisma.okrUpdate.findMany({ where: { krId: { in: krIds }, valueAfter: { not: null } }, select: { krId: true, valueBefore: true, valueAfter: true } })
    : []
  // 记过进度 = 有一条真的改了数值的进展(只挂在 KR 上的文字进展不算)
  const progressed = new Set(ups.filter(u => u.valueAfter !== u.valueBefore).map(u => String(u.krId)))
  const left = unhandledKrs(objs, progressed)
  if (left.length) {
    throw new OkrRuleError(`还有 ${left.length} 条 KR 没有标记完成或未完成：${left.join('、')}`, { code: 8112 })
  }
}

export async function scoreObjective({ objectiveId, userId, ownerId, role, score, comment, source = 'MANUAL' }) {
  const o = await loadObjective(objectiveId)
  const value = validScore(score)
  // OKR 3.0: 不卡时间, 只有归档(CLOSED)是硬限制
  if (!isScorable(o.cycle.status)) throw forbidden(CLOSED_MSG)
  if (!o.submittedAt) throw conflict('这周的 OKR 还没提交, 先让本人在页面上提交计划', 8110)
  let operatorId = null
  if (role === 'SELF') {
    // 主管代改自评: 自评仍记在本人名下(scorerId = 本人), 操作人另记 operatorId
    operatorId = proxyOf(ownerId, userId)
    assertOwner(o, ownerId ?? userId, operatorId ? '这个 O 不属于目标员工' : '自评只能评自己的 O')
    await assertKrsHandled(o)
  } else {
    if (String(o.ownerId) === String(userId)) throw forbidden('不能给自己打主管分', 8109)
    // 0.6.3: 主管评的是「这周做到几分」, 不等员工自评(自评只是参考); 以后员工再自评也不覆盖主管分(两个独立字段)。
    // 8115 不再抛 —— 一个人不交自评, 不该卡住主管评分进而卡住全公司归档
  }
  const text = comment ? String(comment).trim().slice(0, 500) : null
  return prisma.$transaction(async (tx) => {
    const s = await tx.okrScore.create({
      data: {
        cycleId: o.cycleId, objectiveId: o.id, scorerId: operatorId ? o.ownerId : BigInt(userId), role, score: value, comment: text, source,
        operatorId: operatorId != null ? BigInt(operatorId) : null
      }
    })
    await tx.okrObjective.update({
      where: { id: o.id },
      data: role === 'SELF' ? { selfScore: value } : { managerScore: value, managerComment: text }
    })
    return s
  })
}

// ---------------------------------------------------------------- 未达成

export async function markMiss({ objectiveId, userId, ownerId, reason, carryToNextWeek = false, now = new Date() }) {
  const o = await loadObjective(objectiveId)
  const operatorId = proxyOf(ownerId, userId)
  assertOwner(o, ownerId ?? userId, operatorId ? '这个 O 不属于目标员工' : '只能填自己的未达成原因')
  if (!isScorable(o.cycle.status)) throw forbidden(o.cycle.status === 'CLOSED' ? READ_ONLY_MSG : '计划阶段还不能标记未达成')
  if (!o.submittedAt) throw conflict('这周的 OKR 还没提交, 先让本人在页面上提交计划', 8110)
  if (['DONE', 'DROPPED'].includes(o.status)) throw conflict(`「${o.title}」状态是 ${o.status}, 不需要填未达成原因`)
  const text = String(reason ?? '').trim()
  if (!text) throw new OkrRuleError('请写未达成的原因', { code: 8112 })

  let nextCycle = null
  if (carryToNextWeek) {
    nextCycle = await getCycle(shiftWeek(o.cycle, 1), { create: true, anyWeek: true, now })
    if (!isEditable(nextCycle.status)) throw conflict('下周已经进入复盘或归档, 不能顺延过去')
  }

  return prisma.$transaction(async (tx) => {
    let carried = null
    let carryBefore = null
    if (nextCycle) {
      // 0.6.2: 顺延是往下周计划里加 O(计划层); 下周已二级确认 → 8201, 要走变更申请
      await assertPlanUnlocked(tx, nextCycle.id, o.ownerId)
      carryBefore = await loadPlanRows(tx, nextCycle.id, o.ownerId)
      const theirs = await tx.okrObjective.findMany({ where: { cycleId: nextCycle.id, ownerId: o.ownerId, status: { not: 'DROPPED' } } })
      carried = await tx.okrObjective.create({
        data: {
          cycleId: nextCycle.id, ownerId: o.ownerId, seq: theirs.length + 1, title: o.title,
          description: [`顺延自 ${weekKey(o.cycle)}`, o.description].filter(Boolean).join('\n'),
          weight: 0, status: 'ON_TRACK',
          // 6.0: 卡点 / 风险跟着走(依赖往往还没解决)
          blockers: o.blockers, blockerOwnerId: o.blockerOwnerId, blockerDueDate: o.blockerDueDate, riskLevel: o.riskLevel
        }
      })
      // 5.0: 顺延的 O 带上原 O 的项目
      await copyObjectiveProjects(tx, o.id, carried.id, userId)
      const krWeights = equalWeights(o.keyResults.length)
      const krs = [...o.keyResults].sort((a, b) => a.seq - b.seq)
      for (const [i, k] of krs.entries()) {
        await tx.okrKeyResult.create({
          data: {
            objectiveId: carried.id, seq: i + 1, title: k.title, metricType: k.metricType, unit: k.unit,
            targetValue: k.targetValue, currentValue: k.metricType === 'BINARY' ? 0 : k.currentValue,
            weight: k.weight ?? krWeights[i], status: k.metricType === 'BINARY' ? null : 'ON_TRACK',
            // 6.0: 阶段型带上阶段明细(已完成的阶段照旧算完成)
            milestones: k.metricType === 'MILESTONE' ? k.milestones : null,
            blockers: k.blockers
          }
        })
      }
      // 下周还没提交: 草稿重新均分权重; 已提交: 顺延的这条权重 0、未提交, 需本人调权重后再提交
      if (!theirs.some(t => t.submittedAt)) {
        const all = [...theirs, carried]
        const ws = equalWeights(all.length)
        for (const [i, t] of all.entries()) await tx.okrObjective.update({ where: { id: t.id }, data: { weight: ws[i] } })
      }
      await auditPlanChange(tx, { cycleId: nextCycle.id, ownerId: o.ownerId, actorId: userId, before: carryBefore, reason: `顺延自 ${weekKey(o.cycle)}`, now })
    }
    const miss = await tx.okrMiss.create({
      data: {
        objectiveId: o.id, reason: text.slice(0, 1000), createdBy: BigInt(userId),
        carriedToCycleId: nextCycle ? nextCycle.id : null, carriedToObjId: carried ? carried.id : null
      }
    })
    await tx.okrObjective.update({ where: { id: o.id }, data: { status: 'MISSED' } })
    await tx.okrUpdate.create({
      data: {
        cycleId: o.cycleId, objectiveId: o.id, date: shanghaiDate(now), kind: 'FINAL',
        content: `未达成: ${text.slice(0, 900)}${nextCycle ? ` (已顺延到 ${weekKey(nextCycle)})` : ''}`,
        statusBefore: o.status, statusAfter: 'MISSED', source: 'MANUAL', createdBy: BigInt(userId),
        operatorId: operatorId != null ? BigInt(operatorId) : null
      }
    })
    return { miss, carried, nextCycle }
  })
}

// ---------------------------------------------------------------- 团队

/**
 * 应该交 OKR 的人: 在职的 FDE 工程师; 主管/老板自己也交了的话一并列出。
 * OKR 免提交白名单里的人不算(即使他自己交了也不进团队列表 / 统计); includeExempt=true 时一并列出(周评分进度要标「免提交」)
 */
export async function participants(cycleId, { includeExempt = false } = {}) {
  const exempt = includeExempt ? new Set() : await exemptIds()
  const engineers = await prisma.user.findMany({
    where: { role: { in: ['FDE_ENGINEER', 'TEAM_LEAD'] }, status: 1, deletedAt: null },
    select: { id: true }
  })
  const owners = cycleId
    ? await prisma.okrObjective.findMany({ where: { cycleId }, select: { ownerId: true }, distinct: ['ownerId'] })
    : []
  return [...new Set([...engineers.map(e => String(e.id)), ...owners.map(o => String(o.ownerId))])].filter(id => !exempt.has(id))
}

export function personSummary(cycle, objs) {
  const live = objs.filter(o => o.status !== 'DROPPED')
  const submitted = live.length > 0 && live.every(o => o.submittedAt)
  const krs = live.flatMap(o => o.keyResults)
  return {
    submitted,
    submission: submitted ? (live.some(o => o.lateSubmit) ? 'LATE' : 'ON_TIME') : 'NONE',
    objectiveCount: live.length,
    krTotal: krs.length,
    krDone: krs.filter(k => k.status === 'DONE').length,
    completion: submitted ? r4(personProgress(live)) : null,
    selfScore: weightedScore(live, 'selfScore'),
    managerScore: weightedScore(live, 'managerScore'),
    personalStatus: personalStatus(cycle.status, objs)
  }
}

/** 团队行里的一条 O(简版, 带项目) */
function teamObjectiveView(o, projects, blockerNames, today, decisions) {
  const krs = [...(o.keyResults || [])].sort((a, b) => a.seq - b.seq)
  return {
    id: String(o.id), seq: o.seq, title: o.title, weight: o.weight, status: o.status,
    ...riskFields(o, blockerNames, today),
    submitted: !!o.submittedAt, progress: r4(objectiveProgress({ keyResults: krs })),
    selfScore: o.selfScore, managerScore: o.managerScore,
    projects: projects.get(String(o.id)) || [],
    decisions: decisions.get(String(o.id)) || []
  }
}

/**
 * onlyUserIds: 可见范围(Set<string>), null = 全部(老板)
 * projectId(5.0): 只在每行的 objectives 里留挂了该项目的 O; 人照样全列(没挂的人 objectives 为空)。
 * 每行的汇总(提交 / 完成度 / 评分)仍按人算, 不因筛选改变口径
 */
export async function teamView(week, { now = new Date(), onlyUserIds = null, projectId = null } = {}) {
  const cur = isoWeekOf(now)
  const cycle = await getCycle(week, { create: compareWeek(week, cur) >= 0 && compareWeek(week, cur) <= 1, now })
  const ids = (await participants(cycle?.id)).filter(id => !onlyUserIds || onlyUserIds.has(id))
  const users = await loadUsers(ids)
  const objs = cycle
    ? await prisma.okrObjective.findMany({ where: { cycleId: cycle.id }, include: { keyResults: true } })
    : []
  const byOwner = new Map()
  for (const o of objs) {
    const k = String(o.ownerId)
    if (!byOwner.has(k)) byOwner.set(k, [])
    byOwner.get(k).push(o)
  }
  const projects = await projectsByObjective(objs.map(o => o.id))
  const inProject = projectId != null ? await objectiveIdsOfProject(projectId, objs.map(o => o.id)) : null
  const blockerNames = await blockerOwnerNames(objs)
  const decisions = await decisionBriefsByObjective(objs.map(o => o.id))
  const today = shanghaiDateKey(now)
  const rows = ids.filter(id => users.has(id)).map(id => ({
    user: users.get(id),
    ...(cycle ? personSummary(cycle, byOwner.get(id) || []) : { submitted: false, submission: 'NONE', objectiveCount: 0, krTotal: 0, krDone: 0, completion: null, selfScore: null, managerScore: null, personalStatus: 'NOT_SUBMITTED' }),
    // 6.0: 这人这周最高风险等级 + 卡点数 / 逾期卡点数(按人, 不因 projectId 筛选改变)
    ...riskSummary(byOwner.get(id) || [], today),
    objectives: (byOwner.get(id) || [])
      .filter(o => !inProject || inProject.has(String(o.id)))
      .sort((a, b) => a.seq - b.seq)
      .map(o => teamObjectiveView(o, projects, blockerNames, today, decisions))
  }))
  // 稳定排序: 未交的在前(主管先看到), 其余按名字
  const order = { NONE: 0, LATE: 1, ON_TIME: 2 }
  rows.sort((a, b) => order[a.submission] - order[b.submission] || String(a.user.name).localeCompare(String(b.user.name), 'zh'))

  const submittedRows = rows.filter(r => r.submitted)
  const avg = submittedRows.length
    ? r4(submittedRows.reduce((s, r) => s + (r.completion || 0), 0) / submittedRows.length)
    : null

  return {
    cycle: cycle ? cycleView(cycle, now) : { ...weekStub(week), status: null },
    summary: { expected: rows.length, submitted: submittedRows.length, late: rows.filter(r => r.submission === 'LATE').length, avgCompletion: avg },
    rows,
    lowStreak: await lowStreak(week, ids, users, now)
  }
}

function weekStub(week) {
  const { start, end } = weekRange(week.year, week.weekNo)
  return { year: week.year, weekNo: week.weekNo, key: weekKey(week), startDate: start, endDate: end, submitDeadline: submitDeadline(start) }
}

/**
 * 连续两周完成率 < 60% 的人(不排名): 取截至该周、已进入复盘或归档的最近两周,
 * 两周都交了计划且完成率都低于阈值才算。进行中的周不参与, 免得周二就把所有人都标出来。
 * 完整的人级预警(按最近 N 个已结束周数连续周数)见 GET /api/okr/risk/people(services/okrRisk.js)
 */
async function lowStreak(week, ids, users, now) {
  const recent = await prisma.okrCycle.findMany({
    where: {
      status: { in: ['REVIEW', 'CLOSED'] },
      OR: [{ year: { lt: week.year } }, { year: week.year, weekNo: { lte: week.weekNo } }]
    },
    orderBy: [{ year: 'desc' }, { weekNo: 'desc' }],
    take: 2
  })
  if (recent.length < 2) return { weeks: recent.map(weekKey), people: [] }
  const objs = await prisma.okrObjective.findMany({
    where: { cycleId: { in: recent.map(c => c.id) } },
    include: { keyResults: true }
  })
  const people = []
  for (const id of ids) {
    const per = recent.map(c => {
      const mine = objs.filter(o => String(o.ownerId) === id && o.cycleId === c.id)
      return personSummary(c, mine)
    })
    // 判定统一走 okrRules.isPersonMissedInWeek(10.0); 这里只取「已进入复盘或归档」的周, 视为已结束
    if (per.every(p => isPersonMissedInWeek(p)) && users.has(id)) {
      people.push({ user: users.get(id), completions: per.map(p => p.completion) })
    }
  }
  return { weeks: recent.map(weekKey), people }
}

// ---------------------------------------------------------------- 历史

export async function history(ownerId, weeks = 12, { now = new Date() } = {}) {
  const n = Math.max(1, Math.min(52, Number(weeks) || 12))
  const cur = isoWeekOf(now)
  const keys = []
  for (let i = n - 1; i >= 0; i--) keys.push(shiftWeek(cur, -i))
  const cycles = await prisma.okrCycle.findMany({
    where: { OR: keys.map(k => ({ year: k.year, weekNo: k.weekNo })) }
  })
  const byKey = new Map(cycles.map(c => [weekKey(c), c]))
  const objs = cycles.length
    ? await prisma.okrObjective.findMany({ where: { cycleId: { in: cycles.map(c => c.id) }, ownerId: BigInt(ownerId) }, include: { keyResults: true } })
    : []
  const users = await loadUsers([ownerId])
  return {
    owner: users.get(String(ownerId)) || { id: String(ownerId) },
    weeks: keys.map(k => {
      const c = byKey.get(weekKey(k))
      if (!c) return { key: weekKey(k), year: k.year, weekNo: k.weekNo, status: null, submitted: false, completion: null, selfScore: null, managerScore: null, late: false }
      const s = personSummary(c, objs.filter(o => o.cycleId === c.id))
      return {
        key: weekKey(k), year: k.year, weekNo: k.weekNo, status: c.status,
        submitted: s.submitted, late: s.submission === 'LATE',
        completion: s.completion, selfScore: s.selfScore, managerScore: s.managerScore,
        objectiveCount: s.objectiveCount
      }
    })
  }
}

// ---------------------------------------------------------------- 归档 / 重开

/** 归档某一周。还没进入周五复盘的周不能提前归档 —— 重开过的周不受此限 */
export async function closeCycle(week, { by = null, now = new Date() } = {}) {
  const cycle = await getCycle(week, { now })
  if (!cycle) throw notFound(`${weekKey(week)} 没有 OKR 周期`)
  if (cycle.status === 'CLOSED') return { cycle, changed: false }
  const reopened = isReopened(cycle)
  if (!reopened && cycle.status !== 'REVIEW' && !['REVIEW', 'CLOSED'].includes(timeStatus(cycle, now))) {
    throw conflict(`${weekKey(week)} 还没到周五复盘, 不能提前归档`)
  }
  const updated = await prisma.okrCycle.update({
    where: { id: cycle.id },
    data: { status: 'CLOSED', closedAt: now, closedBy: by != null ? BigInt(by) : null }
  })
  return { cycle: updated, changed: true }
}

/**
 * 主管评分完成 → 归档这一周(正常流程唯一的归档入口)。只看已提交、未 DROPPED 的 O(没提交的草稿打不了分, 不算缺项)。
 * 0.6.3 缺项判定分两类:
 *   - 已交自评但没有主管分 → 拦(8116 + missing[]): 这是主管该干的活, 必须评完;
 *     allowUnscoredSelfScored=true(ADMIN 显式开关)时放行, 列进 unscored[], 路由记 OKR_CLOSE_WITH_UNSCORED 审计
 *   - 员工没交自评(selfScore 为空) → 不拦, 按未评归档; 这些人按人汇总进 pendingSelfScore[], 界面要点名, 不当 0 分处理
 * 归档后计划 / 进展 / 自评 / 主管分一律只读; 已归档的再调不报错(changed=false)
 */
export async function closeByScore(week, { by, now = new Date(), allowUnscoredSelfScored = false }) {
  const cycle = await getCycle(week, { now })
  if (!cycle) throw notFound(`${weekKey(week)} 没有 OKR 周期`)
  if (cycle.status === 'CLOSED') return { cycle, changed: false, scored: 0, unscored: [], pendingSelfScore: [], pendingSelfScoreTotal: 0 }
  return prisma.$transaction(async (tx) => {
    const objs = await tx.okrObjective.findMany({
      where: { cycleId: cycle.id, status: { not: 'DROPPED' }, submittedAt: { not: null } },
      select: { id: true, ownerId: true, seq: true, title: true, selfScore: true, managerScore: true },
      orderBy: [{ ownerId: 'asc' }, { seq: 'asc' }]
    })
    if (!objs.length) throw new OkrRuleError(`${weekKey(week)} 还没有人提交 OKR, 没有可评分的内容, 不能归档`, { code: 8116 })
    const noSelf = objs.filter(o => o.selfScore == null)
    const left = objs.filter(o => o.selfScore != null && o.managerScore == null)
    const users = await loadUsers([...noSelf, ...left].map(o => o.ownerId))
    const nameOf = id => { const u = users.get(String(id)); return u?.name || u?.username || String(id) }
    const pendingSelfScore = []
    for (const o of noSelf) {
      const id = String(o.ownerId)
      const row = pendingSelfScore.find(p => p.userId === id)
      if (row) row.objectiveCount++
      else pendingSelfScore.push({ userId: id, name: nameOf(id), objectiveCount: 1 })
    }
    const pending = { pendingSelfScore, pendingSelfScoreTotal: pendingSelfScore.length }
    const listed = left.map(o => ({ objectiveId: String(o.id), ownerId: String(o.ownerId), ownerName: nameOf(o.ownerId), seq: o.seq, title: o.title }))
    if (listed.length && !allowUnscoredSelfScored) {
      const label = listed.map(m => `${m.ownerName} O${m.seq}「${m.title}」`).join('、')
      throw new OkrRuleError(`还有 ${listed.length} 个 O 没有主管评分, 评完才能完成本周：${label}`, { code: 8116, data: { missing: listed, ...pending } })
    }
    const updated = await tx.okrCycle.update({
      where: { id: cycle.id },
      data: { status: 'CLOSED', closedAt: now, closedBy: BigInt(by) }
    })
    return { cycle: updated, changed: true, scored: objs.filter(o => o.managerScore != null).length, unscored: listed, ...pending }
  })
}

export async function reopenCycle(week, { by, now = new Date() }) {
  const cycle = await getCycle(week, { now })
  if (!cycle) throw notFound(`${weekKey(week)} 没有 OKR 周期`)
  if (!['REVIEW', 'CLOSED'].includes(cycle.status)) throw conflict('本周还在进行中, 不需要重开')
  const before = cycle.status
  const updated = await prisma.okrCycle.update({
    where: { id: cycle.id },
    data: { status: 'IN_PROGRESS', reopenedAt: now, reopenedBy: BigInt(by) }
  })
  return { cycle: updated, before }
}

/**
 * 定时任务: 保证本周周期存在(下周一自动生成新周期), 并把已过完却还停在周中的周期推到复盘(不归档)。
 * 幂等, 可反复跑
 */
// 只扫最近 12 周过完的周期; 更早的(比如定时任务停过很久)在被读到时由 getCycle 顺手推进, 不会漏
const TICK_LOOKBACK_MS = 12 * 7 * 24 * 3600 * 1000

export async function okrTick(now = new Date()) {
  const current = await getCycle(isoWeekOf(now), { create: true, now })
  // OKR 3.0: 过完的周不再按时间归档 —— 只把还停在 PLANNING / IN_PROGRESS 的推到 REVIEW(好让列表状态对得上),
  // 归档只由主管评分完成(close-by-score)或 ADMIN 应急归档触发
  const stale = await prisma.okrCycle.findMany({
    where: { status: { in: ['PLANNING', 'SUBMITTED', 'IN_PROGRESS'] }, endDate: { lt: now, gte: new Date(now.getTime() - TICK_LOOKBACK_MS) } }
  })
  let advanced = 0
  for (const c of stale) {
    if (await syncStatus(c, now) !== c) advanced++
  }
  return { current: weekKey(current), currentStatus: current.status, closed: 0, advanced }
}

// ---------------------------------------------------------------- 周一提醒

export const REMIND_HOUR = 10   // 周一 10:00(上海)之后第一次 tick 发
export const REMIND_TYPE = 'OKR_NOT_SUBMITTED'
export const REMIND_SUMMARY_TYPE = 'OKR_NOT_SUBMITTED_SUMMARY'

/**
 * 周一未提交提醒: 给本周还没交计划的在职 FDE 工程师各发一条站内通知, 给老板(ADMIN)发一条汇总。
 * 挂在 cron 的每小时 OKR tick 上: 只在上海时间周一 10:00 之后、本周周期为 PLANNING 时动作。
 * 幂等: 以通知表里同一周(data.week)的已发记录为准, 一周每人最多一条, 进程重启不重发。
 * dryRun=true 只算名单不发
 */
export async function okrMondayReminder(now = new Date(), { dryRun = false } = {}) {
  const wall = new Date(now.getTime() + 8 * 3600 * 1000)
  const week = isoWeekOf(now)
  const key = weekKey(week)
  if (wall.getUTCDay() !== 1 || wall.getUTCHours() < REMIND_HOUR) return { week: key, skipped: 'not-monday-10' }
  const cycle = await prisma.okrCycle.findUnique({ where: { year_weekNo: { year: week.year, weekNo: week.weekNo } } })
  if (!cycle || cycle.status !== 'PLANNING') return { week: key, skipped: 'no-planning-cycle' }

  // 免提交白名单里的人不提醒、不进未交汇总
  const exempt = await exemptIds()
  const engineers = (await prisma.user.findMany({
    where: { role: { in: ['FDE_ENGINEER', 'TEAM_LEAD'] }, status: 1, deletedAt: null },
    select: { id: true, name: true, username: true },
    orderBy: { id: 'asc' }
  })).filter(u => !exempt.has(String(u.id)))
  const objs = await prisma.okrObjective.findMany({
    where: { cycleId: cycle.id, ownerId: { in: engineers.map(u => u.id) } },
    select: { ownerId: true, status: true, submittedAt: true }
  })
  const missing = engineers.filter(u => {
    const live = objs.filter(o => o.ownerId === u.id && o.status !== 'DROPPED')
    return !(live.length > 0 && live.every(o => o.submittedAt))
  })

  const data = { week: key }
  const dataStr = JSON.stringify(data)
  const already = new Set((await prisma.notification.findMany({
    where: { type: REMIND_TYPE, data: dataStr, userId: { in: missing.map(u => u.id) } },
    select: { userId: true }
  })).map(n => String(n.userId)))
  const toRemind = missing.filter(u => !already.has(String(u.id)))

  const admins = missing.length
    ? await prisma.user.findMany({ where: { role: 'ADMIN', status: 1, deletedAt: null }, select: { id: true } })
    : []
  const summarized = new Set((await prisma.notification.findMany({
    where: { type: REMIND_SUMMARY_TYPE, data: dataStr, userId: { in: admins.map(a => a.id) } },
    select: { userId: true }
  })).map(n => String(n.userId)))
  const bosses = admins.filter(a => !summarized.has(String(a.id)))

  const names = missing.map(u => u.name || u.username)
  const summaryBody = `本周 ${missing.length} 人未交：${names.join(' / ')}`
  if (!dryRun) {
    for (const u of toRemind) {
      await pushNotification({
        userId: u.id, type: REMIND_TYPE, channels: ['site'], data,
        title: '本周 OKR 还没提交',
        body: `${key} 的计划今天(周一)24:00 前提交, 过了截止仍可交, 但会记为迟交`,
        link: `/admin/okr?week=${key}`
      })
    }
    for (const a of bosses) {
      await pushNotification({
        userId: a.id, type: REMIND_SUMMARY_TYPE, channels: ['site'], data,
        title: `${key} OKR 未提交汇总`,
        body: summaryBody,
        link: `/admin/okr/team?week=${key}`
      })
    }
  }
  return { week: key, missing: names, reminded: toRemind.length, summarized: bosses.length }
}
