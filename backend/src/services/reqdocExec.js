// 0.8.8 需求文档执行状态 + 提交人 / 批准人 / 负责人(老板 2026-12-26「评审状态之外, 执行状态也要管起来:
// 已上线的单独筛出来, 已批准的就是进行中; 已上线的不能再显示『已逾期』; 谁提的、谁批准的、谁来执行都要有」)
// 纯逻辑: 状态集 / 请求体校验 / 谁能改 / 视图字段。路由在 routes/fde/requirement-docs.js(POST /:id/exec-status、/:id/owner、GET /filters)
//   NOT_STARTED 待开始(未批准) → 批准时自动 IN_PROGRESS 进行中 → 手动标 LAUNCHED 已上线(记实际上线日期, 默认今天)
//   撤回上线 → IN_PROGRESS 并清空 launchedAt; 已作废 / 已删除 → 409
import { DocError, EXEC_STATUSES, parseDay, dayStr, cstToday } from './requirementDocs.js'

export { EXEC_STATUSES }
export const EXEC_LABELS = { NOT_STARTED: '待开始', IN_PROGRESS: '进行中', LAUNCHED: '已上线' }
/** 接口能写的目标状态(待开始只由「未批准」自然得到, 不能手动改回) */
export const EXEC_TARGETS = ['IN_PROGRESS', 'LAUNCHED']
/** 能改执行状态的评审状态: 已批准 + 历史(LEGACY 文档本来就在执行) */
export const EXEC_WRITABLE_STATUSES = ['APPROVED', 'LEGACY']

const same = (a, b) => a != null && b != null && String(a) === String(b)

/** 改执行状态 / 改派负责人: ADMIN 与本项目负责人 */
export function canManageExec({ userId, role, managerId } = {}) {
  if (userId == null) return false
  return role === 'ADMIN' || same(managerId, userId)
}

/**
 * 这份文档现在能不能改执行状态 / 负责人: 能 → null; 不能 → DocError
 *   已删除 → 409 DOC_DELETED; 已作废 → 409 DOC_VOIDED;
 *   执行状态另要求已批准 / 历史(草稿 / 待评审 / 已驳回 → 409 EXEC_NOT_ALLOWED); 负责人不限评审状态
 */
export function execBlocker(doc, { forOwner = false } = {}) {
  if (!doc) return new DocError('NOT_FOUND', '需求文档不存在或无权访问')
  if (doc.deletedAt) return new DocError('DOC_DELETED', '文档已删除, 不能修改执行状态 / 负责人', { status: doc.status })
  if (doc.status === 'VOIDED') return new DocError('DOC_VOIDED', '文档已作废, 只读, 不能修改执行状态 / 负责人', { status: doc.status })
  if (!forOwner && !EXEC_WRITABLE_STATUSES.includes(doc.status)) {
    return new DocError('EXEC_NOT_ALLOWED', '需求文档批准后才能标记上线(当前还没批准)', { status: doc.status })
  }
  return null
}
export const execWritable = (doc, opts) => !execBlocker(doc, opts)

/**
 * 0.8.22(老板 2026-12-27「需求文档需要上传了验收材料, 才能标记上线」)
 * 只在「从非已上线 → 已上线」时查: 没有验收材料(kind=ACCEPTANCE 未删附件) → 422 DOC_ACCEPTANCE_FILE_REQUIRED;
 * 撤回上线 / 已上线改日期 / 存量已上线 不查。doc = 改之前的文档行; acceptanceCount = 未删签字件数
 */
export const LAUNCH_NEEDS_ACCEPTANCE_MESSAGE = '请先上传验收材料（验收清单签字件）再标记上线'
export function launchAcceptanceIssue(doc, nextExecStatus, acceptanceCount) {
  if (nextExecStatus !== 'LAUNCHED' || doc?.execStatus === 'LAUNCHED') return null
  if (Number(acceptanceCount) > 0) return null
  return new DocError('DOC_ACCEPTANCE_FILE_REQUIRED', LAUNCH_NEEDS_ACCEPTANCE_MESSAGE, undefined, {
    accepted: !!doc?.acceptedAt, hasAcceptanceFile: false, hint: '到「验收」区上传签字件'
  })
}

/**
 * POST /:id/exec-status 请求体 → { execStatus, launchedAt(Date|null) }
 *   execStatus 只能 IN_PROGRESS / LAUNCHED(400); LAUNCHED 的 launchedAt 默认北京时间今天, 不能晚于今天(400);
 *   IN_PROGRESS(撤回上线 / 设为进行中) → launchedAt 一律清空
 */
export function parseExecBody(body = {}, now = new Date()) {
  const execStatus = String(body?.execStatus ?? '').trim().toUpperCase()
  if (!EXEC_TARGETS.includes(execStatus)) throw new DocError('VALIDATION', `execStatus 只能是 ${EXEC_TARGETS.join(' / ')}`)
  if (execStatus !== 'LAUNCHED') return { execStatus, launchedAt: null }
  const raw = body?.launchedAt
  const today = cstToday(now)
  const d = raw == null || raw === '' ? parseDay(today) : parseDay(raw)
  if (!d) throw new DocError('VALIDATION', 'launchedAt 不是合法日期(格式 YYYY-MM-DD)')
  if (dayStr(d) > today) throw new DocError('VALIDATION', `实际上线日期不能晚于今天(${today})`)
  return { execStatus, launchedAt: d }
}

/** POST /:id/owner 请求体 → ownerId(BigInt) | null(清空); 格式不对 400 */
export function parseOwnerBody(body = {}) {
  const v = body?.ownerId
  if (v === null || v === '') return null
  try {
    const b = BigInt(String(v))
    if (b > 0n) return b
  } catch { /* 落到下面 */ }
  throw new DocError('VALIDATION', 'ownerId 必须是用户 id(清空传 null)')
}

/** 最近一次「批准」(doc_approval action=APPROVE) → 批准人视图; 没有 → 全 null */
export function approverView(approval, names = new Map()) {
  if (!approval) return { approvedBy: null, approvedByName: null, approvedAt: null }
  return {
    approvedBy: approval.operatorId ?? null,
    approvedByName: (approval.operatorId != null ? names.get(String(approval.operatorId)) : null) || approval.operatorName || null,
    approvedAt: approval.decidedAt || null
  }
}

/**
 * 列表 / 详情每份文档带的执行字段:
 *   execStatus / launchedAt('YYYY-MM-DD') / ownerId / ownerName / 批准人(approvedBy/Name/At) / isOverdue(按 0.8.8 口径, 同 timeline.phase==='OVERDUE')
 *   提交人名字用 submittedByName(未提交过的草稿回落到创建人 createdByName, 前端「提交人」一格)
 */
export function execView(doc, { names = new Map(), approval = null, timeline = null } = {}) {
  const nm = v => (v != null ? names.get(String(v)) || null : null)
  return {
    execStatus: EXEC_STATUSES.includes(doc?.execStatus) ? doc.execStatus : 'NOT_STARTED',
    launchedAt: dayStr(doc?.launchedAt),
    ownerId: doc?.ownerId ?? null,
    ownerName: nm(doc?.ownerId),
    ...approverView(approval, names),
    isOverdue: timeline ? timeline.phase === 'OVERDUE' : false
  }
}
