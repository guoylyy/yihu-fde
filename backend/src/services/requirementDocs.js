// 0.7.0 P1-a FDE 定位重构: 需求文档(一个交付节点, 取代里程碑)的纯逻辑 ——
// 功能清单表格解析 / 状态机 / 编号 / 导出。路由在 routes/fde/requirement-docs.js
// 需求原文: 20261213-FDE需求文档-系统定位重构-v1.3.md(4.3 基础格式、4.6 状态机、6.1 拆解)

// ---------------- 错误码(沿用 { code, message } 风格, 另带 error 字符串便于前端/测试按名判断) ----------------
export const ERR = {
  STATE_INVALID:           { status: 400, code: 8301, error: 'STATE_INVALID' },
  SELF_APPROVAL_FORBIDDEN: { status: 403, code: 8302, error: 'SELF_APPROVAL_FORBIDDEN' },
  COMMENT_REQUIRED:        { status: 422, code: 8303, error: 'COMMENT_REQUIRED' },
  DOC_NOT_EDITABLE:        { status: 409, code: 8304, error: 'DOC_NOT_EDITABLE' },
  NO_FUNCTION_TABLE:       { status: 422, code: 8305, error: 'NO_FUNCTION_TABLE' },
  FORBIDDEN:               { status: 403, code: 8306, error: 'FORBIDDEN' },
  NOT_FOUND:               { status: 404, code: 8307, error: 'NOT_FOUND' },
  VALIDATION:              { status: 400, code: 8308, error: 'VALIDATION' },
  LEGACY_EXISTS:           { status: 409, code: 8309, error: 'LEGACY_EXISTS' },
  // 0.7.0 P2-a 排序: ids 必须恰好等于该文档当前全部功能(不多不少不重复)
  REORDER_MISMATCH:        { status: 422, code: 8310, error: 'REORDER_MISMATCH' },
  // 0.7.7 移除 / 作废
  VOID_PENDING:            { status: 409, code: 8311, error: 'VOID_PENDING' },
  DELETE_NOT_ALLOWED:      { status: 409, code: 8312, error: 'DELETE_NOT_ALLOWED' },
  DOC_VOIDED:              { status: 409, code: 8313, error: 'DOC_VOIDED' },
  // 0.8.0 需求文档校验(services/reqdocValidation.js): 拒绝一律 422, code 分细; details = 完整校验结果
  REQDOC_FILE_TYPE:        { status: 422, code: 8320, error: 'REQDOC_FILE_TYPE' },
  REQDOC_FILE_TOO_LARGE:   { status: 422, code: 8321, error: 'REQDOC_FILE_TOO_LARGE' },
  REQDOC_EMPTY:            { status: 422, code: 8322, error: 'REQDOC_EMPTY' },
  REQDOC_NO_FUNCTIONS:     { status: 422, code: 8323, error: 'REQDOC_NO_FUNCTIONS' },
  REQDOC_DUPLICATE_TITLE:  { status: 422, code: 8324, error: 'REQDOC_DUPLICATE_TITLE' },
  REQDOC_STRICT:           { status: 422, code: 8325, error: 'REQDOC_STRICT' },
  // 0.8.1 每个功能必须带交互要求: 入库时有功能没写 → 422(data.missing 指到第几条); confirm 传 waiveInteraction:true 可显式豁免
  INTERACTION_REQUIRED:    { status: 422, code: 8326, error: 'INTERACTION_REQUIRED' },
  // 0.8.2 辅助附件(services/reqdocAttachments.js): 类型 / 大小 / 数量 → 422, 同文件(sha256 相同)重复 → 409
  ATTACHMENT_TYPE:         { status: 422, code: 8340, error: 'ATTACHMENT_TYPE' },
  ATTACHMENT_TOO_LARGE:    { status: 422, code: 8341, error: 'ATTACHMENT_TOO_LARGE' },
  TOO_MANY_ATTACHMENTS:    { status: 422, code: 8342, error: 'TOO_MANY_ATTACHMENTS' },
  ATTACHMENT_DUPLICATE:    { status: 409, code: 8343, error: 'ATTACHMENT_DUPLICATE' },
  // 0.8.3 重新解析 docx 图片: 不是 docx / 原件已不在
  DOCX_SOURCE_MISSING:     { status: 409, code: 8350, error: 'DOCX_SOURCE_MISSING' },
  // 0.8.4 重新解析(补图): 已软删的文档 → 409(不是 404, 让管理员知道文档还在回收站)
  DOC_DELETED:             { status: 409, code: 8351, error: 'DOC_DELETED' },
  // 0.8.6 时间跨度: 新建缺提出 / 开始 / 上线时间 → 422(details.missing 指字段); 日期格式不对 / 上线早于开始 → 422(details.invalid)
  TIMELINE_REQUIRED:       { status: 422, code: 8360, error: 'TIMELINE_REQUIRED' },
  TIMELINE_INVALID:        { status: 422, code: 8361, error: 'TIMELINE_INVALID' },
  // 0.8.7 验收: 没有签字件(附件 kind=ACCEPTANCE)就标记验收 / 已验收时删掉最后一份签字件 → 409
  ACCEPTANCE_FILE_REQUIRED: { status: 409, code: 8370, error: 'ACCEPTANCE_FILE_REQUIRED' },
  // 0.8.8 执行状态 / 负责人
  EXEC_NOT_ALLOWED:        { status: 409, code: 8380, error: 'EXEC_NOT_ALLOWED' },
  OWNER_INVALID:           { status: 422, code: 8381, error: 'OWNER_INVALID' },
  // 0.8.21 功能验收材料(services/taskAcceptance.js): 类型 / 大小 / 数量 → 422, 同文件重复 → 409(data.existing = 已有那条);
  // 已验收功能删最后一份 → 409。8394(进入 VERIFIED 时 0 材料 → 422)0.8.22 起不再抛出(材料可选), 码保留不复用
  ACCEPTANCE_FILE_TYPE:         { status: 422, code: 8390, error: 'ACCEPTANCE_FILE_TYPE' },
  ACCEPTANCE_FILE_TOO_LARGE:    { status: 422, code: 8391, error: 'ACCEPTANCE_FILE_TOO_LARGE' },
  TOO_MANY_FILES:               { status: 422, code: 8392, error: 'TOO_MANY_FILES' },
  ACCEPTANCE_FILE_DUPLICATE:    { status: 409, code: 8393, error: 'ACCEPTANCE_FILE_DUPLICATE' },
  ACCEPTANCE_EVIDENCE_REQUIRED: { status: 422, code: 8394, error: 'ACCEPTANCE_EVIDENCE_REQUIRED' },
  ACCEPTANCE_EVIDENCE_LAST:     { status: 409, code: 8395, error: 'ACCEPTANCE_EVIDENCE_LAST' },
  // 0.8.22 需求文档从非已上线标「已上线」时还没有验收材料(kind=ACCEPTANCE 未删附件) → 422(8395 已被上面占用, 顺延 8396)
  DOC_ACCEPTANCE_FILE_REQUIRED: { status: 422, code: 8396, error: 'DOC_ACCEPTANCE_FILE_REQUIRED' }
}

export class DocError extends Error {
  constructor(kind, message, data, details) {
    super(message)
    this.kind = kind
    this.data = data
    this.details = details
  }
}

export function sendDocError(res, e) {
  const k = ERR[e.kind] || ERR.VALIDATION
  return res.status(k.status).json({ code: k.code, error: k.error, message: e.message, ...(e.data ? { data: e.data } : {}), ...(e.details ? { details: e.details } : {}) })
}

// ---------------- 状态机(4.6) ----------------
export const DOC_STATUSES = ['LEGACY', 'DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'VOIDED']
export const DOC_TYPES = ['MD', 'DOCX', 'PDF']
export const EDITABLE_STATUSES = ['DRAFT', 'REJECTED']

/**
 * 只允许这五条迁移, 其余一律 400 STATE_INVALID:
 *   DRAFT → PENDING_REVIEW / REJECTED → PENDING_REVIEW   (submit)
 *   PENDING_REVIEW → APPROVED                             (approve)
 *   PENDING_REVIEW → REJECTED                             (reject)
 *   PENDING_REVIEW → DRAFT                                (revoke)
 * TODO(P1-b): APPROVED → 内容变更 → 版本 +1 回到 PENDING_REVIEW(新版本流程), 本轮不做
 */
export const TRANSITIONS = {
  SUBMIT:  { from: ['DRAFT', 'REJECTED'], to: 'PENDING_REVIEW' },
  APPROVE: { from: ['PENDING_REVIEW'], to: 'APPROVED' },
  REJECT:  { from: ['PENDING_REVIEW'], to: 'REJECTED' },
  REVOKE:  { from: ['PENDING_REVIEW'], to: 'DRAFT' }
}

export function nextStatus(action, from) {
  const t = TRANSITIONS[action]
  if (!t || !t.from.includes(from)) return null
  return t.to
}

/**
 * 0.7.3 自批口径(老板 2026-12-13, 覆盖需求文档 v1.3 §4.6「同一个人不能既提交又批准」):
 * 管理员(ADMIN) / 本项目负责人(project.managerId = 本人) / 总经理 满足其一, 就能批准自己提交的需求文档;
 * 其余角色仍 403 SELF_APPROVAL_FORBIDDEN。总经理在 FDE 里没有内置角色, 认角色码 GENERAL_MANAGER 或后台角色名「总经理」。
 * 返回自批依据(空数组 = 不能自批): ['ADMIN' | 'PROJECT_MANAGER' | 'GENERAL_MANAGER', ...]
 */
export const SELF_APPROVE_GM_CODES = ['GENERAL_MANAGER']
export const SELF_APPROVE_GM_NAMES = ['总经理']
export const SELF_APPROVE_BASIS_LABELS = { ADMIN: 'ADMIN', PROJECT_MANAGER: '项目负责人', GENERAL_MANAGER: '总经理' }

export function selfApproveBasis({ role, roleName, userId, managerId } = {}) {
  const basis = []
  if (role === 'ADMIN') basis.push('ADMIN')
  if (managerId != null && userId != null && String(managerId) === String(userId)) basis.push('PROJECT_MANAGER')
  if (SELF_APPROVE_GM_CODES.includes(role) || SELF_APPROVE_GM_NAMES.includes(String(roleName || '').trim())) basis.push('GENERAL_MANAGER')
  return basis
}

/** 审计 summary: 「自批（ADMIN / 项目负责人）」 */
export function selfApproveSummary(basis) {
  return `自批（${basis.map(b => SELF_APPROVE_BASIS_LABELS[b] || b).join(' / ')}）`
}

export const ACTION_LABELS = {
  SUBMIT: '提交', APPROVE: '批准', REJECT: '驳回', REVOKE: '撤回',
  VOID_SUBMIT: '申请作废', VOID_APPROVE: '批准作废', VOID_REJECT: '驳回作废'
}
export const STATUS_LABELS = { LEGACY: '历史', DRAFT: '草稿', PENDING_REVIEW: '待评审', APPROVED: '已批准', REJECTED: '已驳回', VOIDED: '已作废' }

// ---------------- 0.7.7 移除 / 作废(老板 2026-12-13: 「需求文档需要有移除或者作废的功能, 同样也要审批, 草稿就不要审批了」) ----------------
//   DRAFT / REJECTED  → 直接软删(不审批); 提交人本人 / 创建人 / ADMIN / 项目负责人可删; 功能不删, 解除绑定转为手工创建
//   PENDING_REVIEW    → 409, 先撤回再删
//   APPROVED          → 只能申请作废(必须审批), 通过后 VOIDED; 功能按申请时选的 DETACH(解除绑定) / ARCHIVE(一并归档) 处理
//   LEGACY / VOIDED   → 不能删
export const DELETABLE_STATUSES = ['DRAFT', 'REJECTED']
export const VOID_HANDLES = ['DETACH', 'ARCHIVE']
export const VOID_REASON_MIN = 5

/**
 * 删除前的状态校验: 能删返回 null; 不能删抛 DocError(DELETE_NOT_ALLOWED 409), data.next 提示下一步
 *   PENDING_REVIEW → next='REVOKE'(先撤回); APPROVED → next='VOID'(申请作废); 其余 next=null
 */
export function assertDeletable(status) {
  if (DELETABLE_STATUSES.includes(status)) return null
  if (status === 'PENDING_REVIEW') throw new DocError('DELETE_NOT_ALLOWED', '审批中的文档不能直接删除, 请先撤回到草稿再删', { status, next: 'REVOKE' })
  if (status === 'APPROVED') throw new DocError('DELETE_NOT_ALLOWED', '已批准的文档不能删除, 只能申请作废(需审批)', { status, next: 'VOID' })
  if (status === 'VOIDED') throw new DocError('DELETE_NOT_ALLOWED', '已作废的文档不能删除', { status, next: null })
  throw new DocError('DELETE_NOT_ALLOWED', `当前状态 ${status} 不能删除(仅草稿 / 已驳回可删)`, { status, next: null })
}

const truthy = v => ['1', 'true', 'yes'].includes(String(v ?? '').toLowerCase())

// ---------------- 0.8.6 时间跨度(提出 / 开始 / 上线) ----------------
// 老板 12-24: 「需求文档多了, 没有时间跨度就无法排优先级」。只存日历日(@db.Date), 进出一律 'YYYY-MM-DD';
// 「今天」按北京时间(与 fmtTime / planLabel 同口径)
export const TIMELINE_FIELDS = ['proposedAt', 'startedAt', 'launchAt']
export const TIMELINE_LABELS = { proposedAt: '提出时间', startedAt: '开始时间', launchAt: '上线时间' }
const DAY_MS = 86400e3

/** 'YYYY-MM-DD'(或以它开头的 ISO 串) → UTC 零点的 Date; 空 → null; 不是合法日历日 → undefined */
export function parseDay(v) {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : new Date(Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate()))
  const s = String(v ?? '').trim()
  if (!s) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(s)
  if (!m) return undefined
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (y < 1970 || y > 2100) return undefined
  const dt = new Date(Date.UTC(y, mo - 1, d))
  return dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? dt : undefined
}

/** Date / 'YYYY-MM-DD' → 'YYYY-MM-DD'; 空 → null */
export const dayStr = v => (v ? new Date(v).toISOString().slice(0, 10) : null)

/** 北京时间的今天 'YYYY-MM-DD' */
export const cstToday = (now = new Date()) => new Date(now.getTime() + 8 * 3600e3).toISOString().slice(0, 10)

/** 两个日历日相差几天(b - a); 任一为空 → null */
export function daysBetween(a, b) {
  const x = parseDay(a); const y = parseDay(b)
  if (!x || !y) return null
  return Math.round((y - x) / DAY_MS)
}

/**
 * 请求体 → { proposedAt, startedAt, launchAt }(Date)。三者都必填:
 *   缺任一 → 422 TIMELINE_REQUIRED, details.missing = 缺的字段, message「请填写上线时间」;
 *   不是合法日期 → 422 TIMELINE_INVALID(details.invalid, reason=FORMAT);
 *   上线早于开始 → 422 TIMELINE_INVALID(details.invalid=['launchAt'], reason=LAUNCH_BEFORE_START)
 */
export function parseTimeline(body = {}) {
  const out = {}
  const missing = []
  const invalid = []
  for (const f of TIMELINE_FIELDS) {
    const d = parseDay(body?.[f])
    if (d === null) missing.push(f)
    else if (d === undefined) invalid.push(f)
    else out[f] = d
  }
  if (missing.length) {
    throw new DocError('TIMELINE_REQUIRED', `请填写${missing.map(f => TIMELINE_LABELS[f]).join('/')}(提出时间 / 开始时间 / 上线时间都是必填)`,
      null, { missing, fields: TIMELINE_FIELDS })
  }
  if (invalid.length) {
    throw new DocError('TIMELINE_INVALID', `${invalid.map(f => TIMELINE_LABELS[f]).join('/')}不是合法日期(格式 YYYY-MM-DD)`,
      null, { invalid, reason: 'FORMAT' })
  }
  if (out.launchAt < out.startedAt) {
    throw new DocError('TIMELINE_INVALID', `上线时间不能早于开始时间(开始 ${dayStr(out.startedAt)}, 上线 ${dayStr(out.launchAt)})`,
      null, { invalid: ['launchAt'], reason: 'LAUNCH_BEFORE_START' })
  }
  return out
}

/**
 * 一份文档的时间跨度摘要(列表 / 详情 / 筛选项 / 导出共用):
 *   filled      三个日期是否都填了(老文档 false → 前端显示「未填」)
 *   spanDays    开始 → 上线 的天数(统一口径: 开始→上线; 提出时间只在详情单独显示)
 *   phase       NOT_STARTED(今天 < 开始) / IN_PROGRESS / OVERDUE / LAUNCHED(已上线) / UNSET(缺开始或上线); 已作废 → null(不算逾期)
 *   overdueDays 逾期天数(今天 - 上线), 不逾期 0
 * 0.8.8 逾期口径: 只有 已批准(APPROVED) 且 执行状态不是已上线 且 上线时间 < 今天 才算逾期;
 *   已上线(execStatus=LAUNCHED)永不逾期(phase=LAUNCHED); 草稿 / 待评审 / 已驳回 过了上线时间也不标逾期(还没批, 谈不上逾期)
 */
export function timelineSummary(doc, now = new Date()) {
  const proposedAt = dayStr(doc?.proposedAt)
  const startedAt = dayStr(doc?.startedAt)
  const launchAt = dayStr(doc?.launchAt)
  const today = cstToday(now)
  const spanDays = daysBetween(startedAt, launchAt)
  let phase = 'UNSET'
  let overdueDays = 0
  if (doc?.status === 'VOIDED') phase = null
  else if (doc?.execStatus === 'LAUNCHED') phase = 'LAUNCHED'
  else if (launchAt && today > launchAt && doc?.status === 'APPROVED') { phase = 'OVERDUE'; overdueDays = daysBetween(launchAt, today) }
  else if (startedAt && launchAt) phase = today < startedAt ? 'NOT_STARTED' : 'IN_PROGRESS'
  return { proposedAt, startedAt, launchAt, filled: !!(proposedAt && startedAt && launchAt), spanDays, phase, overdueDays }
}

/** 0.8.6 列表排序(sort=): 默认上线时间最近优先; 没填的一律排最后, 同值按最近更新 */
export const LIST_SORTS = ['launchAt_asc', 'launchAt_desc', 'startedAt_desc', 'updatedAt_desc']
export const DEFAULT_LIST_SORT = 'launchAt_asc'
export function sortDocs(list, sort = DEFAULT_LIST_SORT) {
  const key = LIST_SORTS.includes(sort) ? sort : DEFAULT_LIST_SORT
  const [field, dir] = key.split('_')
  const sign = dir === 'asc' ? 1 : -1
  const t = v => (v ? new Date(v).getTime() : null)
  const recent = (a, b) => (t(b.updatedAt) || 0) - (t(a.updatedAt) || 0) || (Number(b.id) - Number(a.id))
  return [...(list || [])].sort((a, b) => {
    if (field === 'updatedAt') return recent(a, b)
    const x = t(a[field]); const y = t(b[field])
    if (x == null && y == null) return recent(a, b)
    if (x == null) return 1
    if (y == null) return -1
    return (x - y) * sign || recent(a, b)
  })
}

/**
 * 0.7.7 列表筛选 → where 片段:
 *   默认: 不含已作废(VOIDED)、不含已删除
 *   includeVoided=1 带上已作废; includeDeleted=1 带上已删除(任何状态)
 *   status=A,B 只看这些状态; 状态里写 VOIDED 等同 includeVoided; 写 DELETED = 只看已删除
 *   0.8.8 execStatus=A,B(NOT_STARTED / IN_PROGRESS / LAUNCHED) 再按执行状态筛, 与 status 叠加
 */
export const EXEC_STATUSES = ['NOT_STARTED', 'IN_PROGRESS', 'LAUNCHED']
export function listFilterWhere(q = {}) {
  const parts = String(q.status ?? '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean)
  const bad = parts.find(s => s !== 'DELETED' && !DOC_STATUSES.includes(s))
  if (bad) throw new DocError('VALIDATION', `status 只能是 ${[...DOC_STATUSES, 'DELETED'].join('/')}`)
  const onlyDeleted = parts.includes('DELETED')
  const statuses = parts.filter(s => s !== 'DELETED')
  const includeVoided = truthy(q.includeVoided) || statuses.includes('VOIDED')
  const includeDeleted = truthy(q.includeDeleted) || onlyDeleted
  const where = {}
  if (onlyDeleted && !statuses.length) where.deletedAt = { not: null }
  else if (!includeDeleted) where.deletedAt = null
  if (statuses.length) where.status = { in: statuses }
  else if (!includeVoided && !onlyDeleted) where.status = { not: 'VOIDED' }
  if (onlyDeleted && statuses.length) where.deletedAt = { not: null }
  const execs = [...new Set((Array.isArray(q.execStatus) ? q.execStatus.join(',') : String(q.execStatus ?? ''))
    .split(',').map(s => s.trim().toUpperCase()).filter(Boolean))]
  const badExec = execs.find(s => !EXEC_STATUSES.includes(s))
  if (badExec) throw new DocError('VALIDATION', `execStatus 只能是 ${EXEC_STATUSES.join('/')}`)
  if (execs.length) where.execStatus = { in: execs }
  return where
}

/** 谁能删草稿 / 已驳回: 创建人、提交人本人、ADMIN、本项目负责人 */
export function canDeleteDoc(doc, { userId, role, managerId } = {}) {
  const me = userId == null ? null : String(userId)
  if (!me) return false
  if (role === 'ADMIN') return true
  if (managerId != null && String(managerId) === me) return true
  return String(doc.createdBy) === me || (doc.submittedBy != null && String(doc.submittedBy) === me)
}

/** POST /:id/void-requests 请求体 → {reason, handleFunctions}; 不合法抛 VALIDATION(400) */
export function parseVoidRequestBody(body) {
  const b = body && typeof body === 'object' ? body : {}
  const reason = typeof b.reason === 'string' ? b.reason.trim() : ''
  if ([...reason].length < VOID_REASON_MIN) throw new DocError('VALIDATION', `作废原因必填, 至少 ${VOID_REASON_MIN} 个字`)
  if (reason.length > 2000) throw new DocError('VALIDATION', '作废原因过长(上限 2000 字)')
  const handleFunctions = String(b.handleFunctions || '').trim().toUpperCase()
  if (!VOID_HANDLES.includes(handleFunctions)) throw new DocError('VALIDATION', 'handleFunctions 只能是 DETACH(解除绑定, 功能保留) 或 ARCHIVE(功能一并归档)')
  return { reason, handleFunctions }
}

/**
 * 作废通过后每条功能要改成什么(纯函数, 便于单测):
 *   DETACH  → requirementDocId=null, detachedDocId=原文档, fromVoidedDoc=true(状态不动)
 *   ARCHIVE → status=ARCHIVED(已归档的不动), archivedAt=now(看板默认不显示); 仍挂在原文档下
 */
export function voidTaskPatch(handle, task, docId, now = new Date()) {
  if (handle === 'DETACH') return { requirementDocId: null, detachedDocId: docId, fromVoidedDoc: true }
  if (handle === 'ARCHIVE') {
    if (task.status === 'ARCHIVED' && task.archivedAt) return null
    return { status: 'ARCHIVED', archivedAt: task.archivedAt || now }
  }
  throw new DocError('VALIDATION', `未知的功能处理方式 ${handle}`)
}

// ---------------- 编号 ----------------
export function formatDocNo(n) { return `RD-${String(n).padStart(4, '0')}` }

export function parseDocNo(no) {
  const m = /^RD-(\d+)$/.exec(no || '')
  return m ? Number(m[1]) : 0
}

/**
 * 建文档并分配项目内递增 docNo(含已软删的, 编号不复用)。
 * 并发撞 (project_id, doc_no) 唯一约束时重试; 撞 (project_id, legacy_slot) 说明该项目已有 LEGACY 文档
 */
export async function createDoc(prisma, data) {
  const isLegacy = data.status === 'LEGACY'
  for (let attempt = 0; attempt < 6; attempt++) {
    const rows = await prisma.requirementDoc.findMany({ where: { projectId: data.projectId, docNo: { not: null } }, select: { docNo: true } })
    const max = rows.reduce((m, r) => Math.max(m, parseDocNo(r.docNo)), 0)
    try {
      return await prisma.requirementDoc.create({
        data: { ...data, docNo: formatDocNo(max + 1), legacySlot: isLegacy ? 'LEGACY' : null }
      })
    } catch (e) {
      if (e.code !== 'P2002') throw e
      const target = String(e.meta?.target || '')
      if (target.includes('legacy')) throw new DocError('LEGACY_EXISTS', '该项目已有一份历史需求文档(LEGACY), 每个项目只能有一份')
      // docNo 撞了: 重新取号
    }
  }
  throw new Error('分配文档编号失败(并发过高), 请重试')
}

// ---------------- 优先级 ----------------
const PRIORITY_MAP = [
  [/^(p0|紧急|urgent|最高)$/i, 'URGENT'],
  [/^(p1|高|high)$/i, 'HIGH'],
  [/^(p2|中|medium|普通|一般)$/i, 'MEDIUM'],
  [/^(p3|p4|低|low)$/i, 'LOW']
]
export const TASK_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT']

/** 文档里写的优先级(P0/高/HIGH…)映射到任务优先级; 认不出给 MEDIUM */
export function normalizePriority(raw) {
  const s = String(raw ?? '').trim()
  if (TASK_PRIORITIES.includes(s.toUpperCase())) return s.toUpperCase()
  for (const [re, v] of PRIORITY_MAP) if (re.test(s)) return v
  return 'MEDIUM'
}

// ---------------- 功能清单解析(4.3 / 6.1: 一行 = 一个功能, 不做语义理解) ----------------
// 0.7.2 兼容真实写法: 按顺序尝试, 命中即停, 返回用的是哪一条(strategy)
//   S1 指定标题: 标题含「功能清单」, 取其下第一张认得出名称列的表
//   S2 同义标题: 标题含 功能 > 交付内容/本期交付/需求项 > 需求/范围(按档、档内按文中顺序), 取其下第一张能用的表
//   S3 全文找表: 整篇里认得出名称列、数据行 ≥1 的表, 取行数最多的
//   S4 列表兜底: 没有可用表格时, 找每项以 F1 / 1) / 【P0】 / 「名称」 开头的列表, 一项一条
//   S5 都没有 → NO_FUNCTION_TABLE(422), details 带全部标题 + 跳过原因 + 建议
// 排除误伤: 标题含 非功能 / 不在范围 / 背景 / 术语 / 修订记录 的章节(含其子章节)里的表和列表一律不用;
// 文档标题(全文唯一的一级标题且在最前)不算同义章节, 否则「# xx 需求文档」会把整篇都圈进 S2
const EXCLUDE_RE = /非功能|不在范围|背景|术语|修订记录/
const S1_RE = /功能清单/
const S2_TIERS = [/功能/, /交付内容|本期交付|需求项/, /需求|范围/]
export const PARSE_STRATEGIES = ['S1', 'S2', 'S3', 'S4', 'SP']
export const NO_FUNCTION_SUGGESTION = '把功能写成一个表格（列：编号/名称/说明/交互要求/验收标准/优先级），或把标题改成含「功能」二字'

// 列名: 先精确匹配, 再按「包含」宽容匹配; 其余列忽略, 缺列不报错, 缺名称列这张表就不算功能表
const COLUMN_ALIASES = {
  itemNo: ['编号', '序号', '编号/id', 'no', 'id', '#', '功能编号', '需求编号'],
  name: ['功能名称', '名称', '功能', '需求', '需求名称', '功能点', '功能项', '需求项', 'name'],
  description: ['说明', '描述', '备注', '内容', '功能说明', '功能描述', '需求描述', '需求说明', 'description'],
  // 0.8.1 交互要求(谁、在哪点、弹出什么、怎么校验、成功 / 失败怎么提示)
  interaction: ['交互要求', '交互说明', '交互', '操作流程', '页面交互', '交互设计', '交互逻辑', '交互需求', 'interaction', 'ux'],
  acceptanceCriteria: ['验收标准', '验收', '完成标准', '判定标准', 'acceptance', 'acceptancecriteria'],
  priority: ['优先级', '优先', '级别', 'priority']
}
const COLUMN_FUZZY = [
  ['itemNo', h => /编号|序号/.test(h)],
  // 交互列排在名称 / 说明之前: 「交互说明」「功能交互」不能被当成说明 / 名称
  ['interaction', h => /交互|操作流程/.test(h)],
  ['acceptanceCriteria', h => /验收|完成标准|判定标准/.test(h)],
  ['priority', h => /优先/.test(h)],
  ['name', h => /名称/.test(h) || (/功能|需求/.test(h) && !/说明|描述|备注|内容|编号|验收|优先/.test(h))],
  ['description', h => /说明|描述|备注|内容/.test(h)]
]
// 没有名称列时, 「描述」类列就当名称用(只有一列文本的写法: 编号 | 描述 | 优先级)
const DESC_AS_NAME = ['描述', '说明', '功能描述', '需求描述', '功能说明', '需求说明', 'description']

const normHeader = cell => String(cell || '')
  .replace(/[*`_~\s]/g, '')
  .replace(/[（(][^）)]*[）)]/g, '')
  .replace(/[.:：。]+$/, '')
  .toLowerCase()

function headerKey(cell) {
  const h = normHeader(cell)
  if (!h) return null
  for (const [key, names] of Object.entries(COLUMN_ALIASES)) if (names.includes(h)) return key
  for (const [key, test] of COLUMN_FUZZY) if (test(h)) return key
  return null
}

/** 表头 → 每列对应的字段(同字段只认第一列); 认不出名称列返回 null */
export function mapHeader(cells) {
  const keys = cells.map(headerKey)
  const seen = new Set()
  const out = keys.map(k => (k && !seen.has(k) ? (seen.add(k), k) : null))
  if (!out.includes('name')) {
    const k = cells.findIndex((c, i) => out[i] === 'description' && DESC_AS_NAME.includes(normHeader(c)))
    if (k < 0) return null
    out[k] = 'name'
    // 名称列让给了「描述」, 其余没被占用的说明类列(备注 / 内容)补位成说明
    const d = keys.findIndex((key, i) => i !== k && key === 'description')
    if (d >= 0) out[d] = 'description'
  }
  return out
}

/** 拆一行表格: 去首尾竖线, 认 \| 转义 */
export function splitRow(line) {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  const cells = []
  let cur = ''
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue }
    if (s[i] === '|') { cells.push(cur.trim()); cur = ''; continue }
    cur += s[i]
  }
  cells.push(cur.trim())
  return cells
}

const isTableLine = l => /^\s*\|/.test(l)
const isSeparatorRow = cells => cells.length > 0 && cells.every(c => /^:?-{1,}:?$/.test(c.replace(/\s/g, '')))
const cellText = c => c.replace(/<br\s*\/?>/gi, '\n').trim()
const LIST_RE = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/

/**
 * 扫一遍正文(围栏代码块里的不算): ATX 标题(带章节结束行)、表格(表头 + 分隔行齐全)、列表块(顶层项)
 */
function scanDoc(lines) {
  const headings = []
  const tables = []
  const lists = []
  let inFence = false
  let list = null
  const closeList = () => { if (list) { lists.push(list); list = null } }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (/^\s*(```|~~~)/.test(l)) { inFence = !inFence; closeList(); continue }
    if (inFence) continue
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l)
    if (h) {
      closeList()
      headings.push({ line: i, level: h[1].length, text: h[2].trim(), title: `${h[1]} ${h[2].trim()}` })
      continue
    }
    if (isTableLine(l)) {
      closeList()
      if (i + 1 < lines.length && isTableLine(lines[i + 1]) && isSeparatorRow(splitRow(lines[i + 1]))) {
        const t = { line: i, header: splitRow(l), rows: [] }
        let j = i + 2
        for (; j < lines.length && isTableLine(lines[j]); j++) {
          const cells = splitRow(lines[j])
          if (isSeparatorRow(cells) || cells.every(c => !cellText(c))) continue
          t.rows.push({ cells, line: j })
        }
        tables.push(t)
        i = j - 1
      }
      continue
    }
    const m = LIST_RE.exec(l)
    if (m) {
      const indent = m[1].replace(/\t/g, '    ').length
      if (!list) list = { line: i, indent, items: [] }
      if (indent <= list.indent + 1) list.items.push({ line: i, ordered: /\d/.test(m[2]), marker: m[2], text: m[3].trim() })
      continue   // 更深缩进的是子项, 不单算
    }
    if (!l.trim() || (list && /^\s{2,}\S/.test(l))) continue   // 空行 / 续行不打断列表
    closeList()
  }
  closeList()
  // 章节结束 = 下一个同级或更高级标题
  headings.forEach((hd, k) => {
    const next = headings.slice(k + 1).find(x => x.level <= hd.level)
    hd.end = next ? next.line : lines.length
  })
  return { headings, tables, lists }
}

/** 第 line 行所在的各级章节(外 → 内) */
const pathOf = (headings, line) => headings.filter(h => h.line < line && line < h.end)

/** 第 line 行是否落在被排除的章节里(只看 under 及其以内的章节; under 为空看整条路径) */
function inExcluded(headings, line, under) {
  return pathOf(headings, line).some(h => (!under || h.level >= under.level) && EXCLUDE_RE.test(h.text))
}

// 0.7.9 名称里带编号(「F1 工作中心与标准周期」/「F-02、装箱节点」)且没有编号列 → 拆出编号, 名称去掉前缀
const NAME_NO_RE = /^([A-Za-z]{1,6}[-_]?\d+(?:[.-]\d+)*)(?:[\s.、:：)）]+|(?=[一-龥]))(.+)$/
export function splitNameNo(name) {
  const m = NAME_NO_RE.exec(String(name || '').trim())
  if (!m || !m[2].trim()) return null
  return { itemNo: m[1], name: m[2].trim() }
}

/**
 * 表格数据行 → 功能草稿。
 * 0.7.9: 没有编号列时从名称前缀拆编号; 没有说明列时, 认不出的列(如「落在哪里」「现有基础」)按「列名：值」收进 _extras, 稍后并进说明
 */
function tableItems(t, keys) {
  const noCol = keys.includes('itemNo')
  const descCol = keys.includes('description')
  const extraHeads = descCol ? [] : keys.map((k, i) => (k ? null : stripInline(cellText(t.header[i] ?? '')) || null))
  return t.rows.map(({ cells, line }) => {
    const row = {}
    keys.forEach((key, k) => { if (key && row[key] === undefined) row[key] = cellText(cells[k] ?? '') })
    let itemNo = row.itemNo || null
    let name = row.name || ''
    if (!noCol) {
      const sp = splitNameNo(name)
      if (sp) { itemNo = sp.itemNo; name = sp.name }
    }
    const extras = extraHeads.map((h, i) => {
      const v = h ? cellText(cells[i] ?? '') : ''
      return v ? `${h}：${v}` : null
    }).filter(Boolean)
    return {
      itemNo,
      name,
      description: row.description || null,
      interaction: row.interaction || null,
      acceptanceCriteria: row.acceptanceCriteria || null,
      priority: normalizePriority(row.priority),
      priorityRaw: row.priority || null,
      line: line + 1,
      ...(extras.length ? { _extras: extras } : {})
    }
  })
}

// ---- 列表项: 前缀拆编号 / 优先级 / 名称, 名称取首句, 其余当说明 ----
const PRIORITY_TAG_RE = /^【\s*(P[0-4]|紧急|最高|高|中|低)\s*】\s*/i
const PREFIX_RES = [
  [/^【\s*([^】\s][^】]{0,29}?)\s*】\s*/, 'itemNo'],                         // 【F1】
  [/^「([^」]{1,100})」\s*[:：]?\s*/, 'name'],                                 // 「名称」说明
  [/^([A-Za-z]{1,6}[-_]?\d+(?:[.-]\d+)*)(?:[\s.、:：)）]+|(?=[一-龥]))/, 'itemNo'],  // F1 / F-01 / REQ-3
  [/^(\d{1,3}(?:\.\d+)*)[)）、]\s*/, 'itemNo']                                // 1) / 1、
]
const stripInline = s => s.replace(/\*\*|__|`/g, '').trim()

/** 一个列表项 → 功能; 没有认得出的前缀返回 null(有序列表在功能章节里时, 序号本身就算前缀) */
function listItem(it, allowBareOrdered) {
  let text = stripInline(it.text)
  const got = {}
  for (let guard = 0; guard < 4; guard++) {
    const p = PRIORITY_TAG_RE.exec(text)
    if (p && !got.priority) { got.priority = p[1]; text = text.slice(p[0].length); continue }
    const hit = PREFIX_RES.find(([re, key]) => !got[key] && re.test(text))
    if (!hit) break
    const m = hit[0].exec(text)
    got[hit[1]] = m[1].trim()
    text = text.slice(m[0].length)
  }
  if (!got.itemNo && !got.priority && !got.name) {
    if (!(allowBareOrdered && it.ordered)) return null
    got.itemNo = it.marker.replace(/[.)]$/, '')
  }
  let name = got.name
  let rest = text.trim()
  if (!name) {
    const cut = /[。；;！？!?：:]|\s[—–-]{1,2}\s|——/.exec(rest)
    name = (cut ? rest.slice(0, cut.index) : rest).trim()
    rest = cut ? rest.slice(cut.index + cut[0].length).trim() : ''
  }
  rest = rest.replace(/^[:：—–\-\s]+/, '').trim()
  if (!name) return null
  return {
    itemNo: got.itemNo || null,
    name,
    description: rest || null,
    interaction: null,
    acceptanceCriteria: null,
    priority: normalizePriority(got.priority),
    priorityRaw: got.priority || null,
    line: it.line + 1
  }
}

/** 列表块里每一项都认得出才算功能列表 */
function listItems(list, allowBareOrdered) {
  const items = list.items.map(it => listItem(it, allowBareOrdered))
  return items.length && items.every(Boolean) ? items : null
}

// ---- 0.7.9 每条功能的「详细小节」: 正文里另有「### F1 工作中心与标准周期」这样的小节时, 小节正文 = 说明, 其中的「验收标准」块 = 验收 ----
export const NO_ACCEPTANCE_HINT = '本文档没有验收标准列，建议补充'
const DESC_MAX = 20000
const escapeRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const squash = s => String(s || '').replace(/\s+/g, '').toLowerCase()
/** 标题去掉自带的章节编号(「4.1 」「四、」「第三章」「（一）」), 留下正文 */
export function headingCore(text) {
  return stripInline(String(text || ''))
    .replace(/^第[一二三四五六七八九十两\d]{1,3}[章节部分]\s*/, '')
    .replace(/^[一二三四五六七八九十两]{1,3}\s*[、.．:：)）]\s*/, '')
    .replace(/^[（(][一二三四五六七八九十\d]{1,3}[）)]\s*/, '')
    .replace(/^\d{1,3}(?:\.\d{1,3})*(?:[、.．:：)）]\s*|\s+)/, '')
    .trim()
}
/**
 * 找这条功能自己的小节, 先认编号再认名称: ① 标题以字母编号开头(F1 / REQ-3; 纯数字编号不认, 免得和章节号撞) 或 = 编号+名称;
 * ② 标题 = 名称(「### 装箱节点」这种同名的业务规则小节排在「### F2 装箱节点」之后才会用到)。表格所在的祖先章节不算
 */
function findDetailHeading(headings, item, { docTitle, used }) {
  const row = (item.line || 0) - 1
  const no = item.itemNo ? String(item.itemNo).trim() : ''
  const nm = squash(item.name)
  const noRe = no && /[A-Za-z]/.test(no) ? new RegExp(`^${escapeRe(no)}(?:[\\s.、:：)）]|$)`, 'i') : null
  const cands = headings.filter(h => h !== docTitle && !used.has(h) && !(h.line < row && row < h.end) && !EXCLUDE_RE.test(h.text))
    .map(h => ({ h, core: headingCore(h.text) }))
  const byNo = cands.find(({ core }) => (noRe && noRe.test(core)) || (no && nm && squash(core) === squash(no) + nm))
  if (byNo) return byNo.h
  return nm ? (cands.find(({ core }) => squash(core) === nm)?.h || null) : null
}
const LABEL_RE = /^\s*(?:\*\*|__)\s*([^*_]{1,20}?)\s*[:：]?\s*(?:\*\*|__)\s*[:：]?\s*$|^\s*([^\s|#*\-][^|#]{0,11}?)[:：]\s*$/
const INLINE_AC_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:验收标准|验收条件|验收)(?:\*\*|__)?\s*[:：]\s*(.+)$/
// 0.8.1 小节里的交互块: 「交互：xxx」「**交互要求**：xxx」一行, 或「交互要求：」/ 含「交互」的子标题下面一块
const IX_WORDS = '交互要求|交互说明|交互需求|交互设计|交互逻辑|页面交互|操作流程|交互'
const INLINE_IX_RE = new RegExp(`^\\s*(?:[-*+]\\s+)?(?:\\*\\*|__)?(?:${IX_WORDS})(?:\\*\\*|__)?\\s*[:：]\\s*(.+)$`)
const IX_LABEL_RE = /交互|操作流程/
const AC_LINE_CLEAN = l => l.replace(/^\s*(?:[-*+]|\d{1,3}[.)、])\s+/, '').replace(/^[☐☑✅□■◻]\s*/, '').trim()
/**
 * 小节正文 → {description, acceptance, interaction}; 「**验收标准**」/「验收标准：」/ 含「验收」的子标题 下面那一块算验收,
 * 0.8.1 「交互要求：」/ 含「交互」的子标题 下面那一块算交互, 都到下一个标签 / 同级标题为止
 */
function sectionDetail(lines, h) {
  const buf = { desc: [], ac: [], ix: [] }
  let mode = 'desc'
  let blockLevel = 0
  let fence = false
  for (const l of lines.slice(h.line + 1, h.end)) {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence
    if (!fence) {
      const hd = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l)
      if (hd) {
        if (/验收/.test(hd[2])) { mode = 'ac'; blockLevel = hd[1].length; continue }
        if (IX_LABEL_RE.test(hd[2])) { mode = 'ix'; blockLevel = hd[1].length; continue }
        if (mode !== 'desc' && hd[1].length <= blockLevel) mode = 'desc'
      } else {
        const lb = LABEL_RE.exec(l)
        if (lb) {
          const label = lb[1] || lb[2]
          if (/验收/.test(label)) { mode = 'ac'; blockLevel = 7; continue }
          if (IX_LABEL_RE.test(label)) { mode = 'ix'; blockLevel = 7; continue }
          if (mode !== 'desc') mode = 'desc'
        } else {
          const inl = INLINE_AC_RE.exec(l)
          if (inl) { buf.ac.push(inl[1]); continue }
          const ix = INLINE_IX_RE.exec(l)
          if (ix) { buf.ix.push(ix[1].trim()); continue }
        }
      }
    }
    buf[mode].push(l)
  }
  const description = buf.desc.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  const acceptance = buf.ac.map(AC_LINE_CLEAN).filter(Boolean).join('\n')
  const interaction = buf.ix.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return { description: description || null, acceptance: acceptance || null, interaction: interaction ? interaction.slice(0, DESC_MAX) : null }
}
/**
 * 草稿补全: 行内说明 + 小节正文 + 认不出的列(「- 列名：值」) 依次拼成说明; 行内没有验收的用小节里的验收块。
 * 找到小节的带 detailTitle(小节标题原文), 没找到不带该字段
 */
function enrichItems(items, { lines, headings, docTitle }) {
  const used = new Set()
  return items.map(it => {
    const { _extras, ...base } = it
    const h = findDetailHeading(headings, base, { docTitle, used })
    let detail = null
    if (h) { used.add(h); detail = sectionDetail(lines, h) }
    const parts = [base.description, detail?.description, _extras ? _extras.map(x => `- ${x}`).join('\n') : null].filter(Boolean)
    if (!h && !_extras) return base
    const out = { ...base, description: parts.length ? parts.join('\n\n').slice(0, DESC_MAX) : null }
    if (!out.acceptanceCriteria && detail?.acceptance) out.acceptanceCriteria = detail.acceptance
    if (!out.interaction && detail?.interaction) out.interaction = detail.interaction
    if (h) out.detailTitle = h.text
    return out
  })
}
/** 0.7.9 生成结果的提示(不报错): 一条验收都没有 → 建议补验收列; 0.8.1 一条交互要求都没有 → 提示补交互要求列(入库时会被拦) */
export function parseWarnings(items) {
  const out = []
  if (items.length && !items.some(i => i.acceptanceCriteria)) out.push({ code: 'NO_ACCEPTANCE', message: NO_ACCEPTANCE_HINT })
  if (items.length && !items.some(i => !blankText(i.interaction))) out.push({ code: 'NO_INTERACTION', message: NO_INTERACTION_HINT })
  return out
}

// ---------------- 0.8.1 交互要求(老板 2026-12-20:「需求文档每个功能必须包含交互需求」) ----------------
export const INTERACTION_HINT = '谁点哪、出现什么、怎么校验、成功/失败提示'
export const NO_INTERACTION_HINT = `本文档没有交互要求列；每个功能都要写交互要求（${INTERACTION_HINT}），否则生成功能时会被拦下`
export const INTERACTION_MAX = 20000
const blankText = v => v == null || !String(v).trim()

/** 缺交互要求的功能: [{index(1 起, 第几条), itemNo, name}] */
export function interactionGaps(items) {
  const out = []
  items.forEach((it, i) => { if (blankText(it.interaction)) out.push({ index: i + 1, itemNo: it.itemNo || null, name: it.name || '' }) })
  return out
}

/** 「本文档第 N 条功能「xxx」缺少交互要求；请补…」(多条时带上共几条、是哪几条) */
export function interactionGapMessage(gaps) {
  if (!gaps.length) return ''
  const g = gaps[0]
  const more = gaps.length > 1 ? `（共 ${gaps.length} 条缺：第 ${gaps.slice(0, 20).map(x => x.index).join('、')}${gaps.length > 20 ? '…' : ''} 条）` : ''
  return `本文档第 ${g.index} 条功能「${g.name}」缺少交互要求${more}；请补「${INTERACTION_HINT}」`
}

/**
 * 解析正文 → 功能草稿(不落库) + 用的哪条策略。
 * 返回 {strategy, sectionTitle, tableHeader, items, skippedHeadings, warnings}
 *   items: [{itemNo, name, description, interaction, acceptanceCriteria, priority, priorityRaw, line, detailTitle?}], line 为原文 1 起行号;
 *     0.8.1 interaction = 「交互要求」列(同义: 交互说明 / 交互 / 操作流程 / 页面交互 / 交互设计 / 交互逻辑), 没有列时取小节里的「交互：」块
 *     表格: 一行一条(表头、分隔行、全空行不算); 列表: 一项一条
 *     0.7.9: 名称自带编号(F1 xxx)且无编号列 → 拆出 itemNo; 正文里有这条功能自己的小节(### F1 xxx)时, 小节正文并进说明、
 *     小节里的验收块补验收, detailTitle = 小节标题; 无说明列时认不出的列以「- 列名：值」并进说明
 *   warnings: [{code, message}] 不阻断的提示(NO_ACCEPTANCE = 一条验收都没有)
 *   sectionTitle: 命中的章节标题原样(如「## 三、功能需求」), S3 为表格所在章节(没有为 null)
 *   tableHeader: 用到的表格的表头(列表为 [])
 *   skippedHeadings: [{title, line, reason}] 跳过的章节, reason = EXCLUDED(含非功能/背景等) | NO_TABLE(标题像功能章节但下面没有能用的表 / 列表)
 * 都没有 → DocError NO_FUNCTION_TABLE, details = {headings, skippedHeadings(全部标题及原因, 另有 NOT_MATCHED / DOC_TITLE), suggestion}
 */
export function parseFunctions(md, { plainText = false } = {}) {
  // 0.8.3 图片不参与功能解析: 行内图片抹掉(行号不变), 只剩图片的行当空行 —— 与 docx 图片还被丢弃时的解析结果一致
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n').map(dropImages)
  const { headings, tables, lists } = scanDoc(lines)
  const level1 = headings.filter(h => h.level === 1)
  const docTitle = level1.length === 1 && headings[0] === level1[0] ? level1[0] : null
  const reasons = new Map()   // heading → reason
  for (const h of headings) if (EXCLUDE_RE.test(h.text)) reasons.set(h, 'EXCLUDED')
  const skipped = () => headings.filter(h => reasons.has(h)).map(h => ({ title: h.title, line: h.line + 1, reason: reasons.get(h) }))
  const usable = (t, under) => !inExcluded(headings, t.line, under) && mapHeader(t.header)
  const inSection = (x, h) => x.line > h.line && x.line < h.end
  const hit = (strategy, h, t, raw) => {
    const items = enrichItems(raw, { lines, headings, docTitle })
    return { strategy, sectionTitle: h ? h.title : null, tableHeader: t ? t.header : [], items, skippedHeadings: skipped(), warnings: parseWarnings(items) }
  }

  // S1 / S2: 关键词章节下第一张能用的表
  const s1 = headings.filter(h => S1_RE.test(h.text) && !EXCLUDE_RE.test(h.text))
  const s2 = []
  for (const re of S2_TIERS) {
    for (const h of headings) {
      if (h === docTitle || EXCLUDE_RE.test(h.text) || !re.test(h.text) || s1.includes(h) || s2.includes(h)) continue
      s2.push(h)
    }
  }
  for (const [strategy, cands] of [['S1', s1], ['S2', s2]]) {
    for (const h of cands) {
      for (const t of tables) {
        if (!inSection(t, h)) continue
        const keys = usable(t, h)
        if (keys) return hit(strategy, h, t, tableItems(t, keys))
      }
      if (!reasons.has(h)) reasons.set(h, 'NO_TABLE')
    }
  }

  // S3: 全文挑数据行最多的一张(同样多取靠前的)
  let best = null
  for (const t of tables) {
    const keys = t.rows.length ? usable(t, null) : null
    if (keys && (!best || t.rows.length > best.t.rows.length)) best = { t, keys }
  }
  if (best) {
    const path = pathOf(headings, best.t.line)
    return hit('S3', path[path.length - 1] || null, best.t, tableItems(best.t, best.keys))
  }

  // S4: 先在关键词章节里找(有序列表的序号也算前缀), 再全文找每项都带前缀的列表里最长的
  for (const h of [...s1, ...s2]) {
    for (const l of lists) {
      if (!inSection(l, h) || inExcluded(headings, l.line, h)) continue
      const items = listItems(l, true)
      if (items) { reasons.delete(h); return hit('S4', h, null, items) }
    }
  }
  let bestList = null
  for (const l of lists) {
    if (inExcluded(headings, l.line, null)) continue
    const items = listItems(l, false)
    if (items && (!bestList || items.length > bestList.items.length)) bestList = { l, items }
  }
  if (bestList) {
    const path = pathOf(headings, bestList.l.line)
    return hit('S4', path[path.length - 1] || null, null, bestList.items)
  }

  // SP(0.8.0, 仅 PDF): 抽出来的纯文字没有 Markdown 结构, 表格行变成「F-01 名称 说明 … P0」——
  // 同一字母前缀的编号行 ≥2 行才算功能清单(免得「V1 版本说明」这种单行误伤), 取最多的一组
  if (plainText) {
    const sp = plainTextItems(lines)
    if (sp) return hit('SP', null, null, sp)
  }

  // S5
  const all = headings.map(h => ({
    title: h.title, line: h.line + 1, reason: reasons.get(h) || (h === docTitle ? 'DOC_TITLE' : 'NOT_MATCHED')
  }))
  const message = headings.length
    ? `没有找到能拆成功能的表格或列表（看了 ${headings.length} 个标题）。建议：${NO_FUNCTION_SUGGESTION}`
    : `文档里没有标题，也没有能拆成功能的表格或列表。建议：${NO_FUNCTION_SUGGESTION}`
  // 0.8.0 明确反馈: 文档里的表格为什么没用上(落在排除章节 / 认不出名称列 / 没有数据行)
  const tableNotes = tables.map(t => ({
    line: t.line + 1,
    header: t.header,
    section: pathOf(headings, t.line).slice(-1)[0]?.title || null,
    reason: inExcluded(headings, t.line, null) ? 'EXCLUDED' : !mapHeader(t.header) ? 'NO_NAME_COLUMN' : 'NO_ROWS'
  }))
  throw new DocError('NO_FUNCTION_TABLE', message, null, {
    headings: headings.map(h => h.title), skippedHeadings: all, suggestion: NO_FUNCTION_SUGGESTION, tables: tableNotes
  })
}

const MD_IMAGE_RE = /!\[[^\]]*\]\([^)\s]*\)/g
/** 一行去掉 Markdown 图片; 只有图片(和空白)的行 → 空行 */
function dropImages(line) {
  if (!line.includes('![')) return line
  const out = line.replace(MD_IMAGE_RE, '')
  return out.trim() ? out : ''
}

const PLAIN_ROW_RE = /^\s*([A-Za-z]{1,6})([-_]?)(\d+(?:[.-]\d+)*)\s+(\S.*)$/
const PLAIN_PRIORITY_RE = /^(P[0-4]|紧急|最高|高|中|低)$/i
/** PDF 纯文字行 → 功能草稿: 名称 = 编号后第一段, 末段是优先级就拆出来, 其余当说明; 不够两行返回 null */
function plainTextItems(lines) {
  const groups = new Map()
  lines.forEach((l, i) => {
    const m = PLAIN_ROW_RE.exec(l)
    if (!m) return
    const key = m[1].toUpperCase()
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push({ m, i })
  })
  const best = [...groups.values()].filter(g => g.length >= 2).sort((a, b) => b.length - a.length)[0]
  if (!best) return null
  return best.map(({ m, i }) => {
    const cells = m[4].trim().split(/\t+|\s{2,}|\s+/).filter(Boolean)
    const last = cells.length > 1 && PLAIN_PRIORITY_RE.test(cells[cells.length - 1]) ? cells.pop() : null
    const [name, ...rest] = cells
    return {
      itemNo: `${m[1]}${m[2]}${m[3]}`,
      name,
      description: rest.join(' ') || null,
      interaction: null,
      acceptanceCriteria: null,
      priority: normalizePriority(last),
      priorityRaw: last,
      line: i + 1
    }
  })
}

/** 只要功能草稿(老调用方 / 测试用); 找不到同样抛 NO_FUNCTION_TABLE */
export function extractFunctions(md) {
  return parseFunctions(md).items
}

const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
/** 一 ~ 九十九 的中文数字 → 整数; 认不出返回 null */
function cnNumber(s) {
  if (!s) return null
  if (s === '十') return 10
  const m = /^([一二三四五六七八九两])?十([一二三四五六七八九])?$/.exec(s)
  if (m) return (m[1] ? CN_DIGITS[m[1]] : 1) * 10 + (m[2] ? CN_DIGITS[m[2]] : 0)
  return s.length === 1 && CN_DIGITS[s] ? CN_DIGITS[s] : null
}
/** 标题自带的编号: 「四、功能清单」→ '4', 「第三章 需求」→ '3', 「4. 功能」/「4、功能」→ '4', 「3.2 功能清单」→ '3.2'; 没有 → null */
export function headingNumber(text) {
  const t = String(text || '').trim()
  let m = /^第([一二三四五六七八九十两]{1,3})[章节部分]/.exec(t)
  if (m && cnNumber(m[1])) return String(cnNumber(m[1]))
  m = /^([一二三四五六七八九十两]{1,3})\s*[、.．:：)）]/.exec(t)
  if (m && cnNumber(m[1])) return String(cnNumber(m[1]))
  m = /^(\d{1,3}(?:\.\d{1,3})*)(?:[、.．:：)）]|\s)/.exec(t)
  if (m) return m[1]
  return null
}

/**
 * 0.7.4 功能 → 文档原文定位: 用和「解析功能」同一套规则重新解析当前正文, 按编号(没有编号按名称)找回这条功能所在的行。
 * 返回 {sectionTitle, sectionNo, index, line, text} | null
 *   sectionNo: 所在章节的编号 —— 标题自带编号(「四、」「4.」「3.2」)用它; 否则按层级序号(文档标题不算), 嵌套的 '3.1'; 不在任何章节下为 null
 *   index: 在功能清单里是第几条(1 起); line: 原文行号(1 起); text: 那一行原文(表格行 / 列表项, ≤500 字)
 * 正文改过、编号对不上、解析不出功能时返回 null(调用方只显示文档标题)
 */
export function locateFunction(md, { itemNo, title } = {}) {
  if (!md) return null
  let parsed
  try { parsed = parseFunctions(md) } catch { return null }
  // 0.7.9: 老数据没存编号、标题自带「F1 xxx」时, 从标题拆出编号再找
  const split = splitNameNo(String(title || '').trim()) || {}
  const no = itemNo == null || !String(itemNo).trim() ? (split.itemNo || '') : String(itemNo).trim()
  const name = String(title || '').trim()
  let idx = no ? parsed.items.findIndex(it => it.itemNo && String(it.itemNo).trim() === no) : -1
  if (idx < 0 && name) idx = parsed.items.findIndex(it => String(it.name || '').trim() === name)
  if (idx < 0 && split.itemNo && split.name) idx = parsed.items.findIndex(it => String(it.name || '').trim() === split.name)
  if (idx < 0) return null
  const item = parsed.items[idx]
  const lines = String(md).replace(/\r\n?/g, '\n').split('\n')
  const { headings } = scanDoc(lines)
  const level1 = headings.filter(h => h.level === 1)
  const docTitle = level1.length === 1 && headings[0] === level1[0] ? level1[0] : null
  // 章节序号: 标题自己写了编号(「四、」「4.」「3.2」)就用它, 和读者看到的一致(作者跳号也不改口);
  // 没写编号的逐级数「同一父章节下、同级、排在前面的标题」; 文档标题不参与
  const path = pathOf(headings, item.line - 1).filter(h => h !== docTitle)
  const section = path.at(-1) || null
  const own = section ? headingNumber(section.text) : null
  let sectionNo = null
  if (own && own.includes('.')) sectionNo = own
  else if (path.length) {
    sectionNo = path.map(h => {
      const n = headingNumber(h.text)
      if (n) return n
      const parent = pathOf(headings, h.line).filter(x => x !== docTitle && x.level < h.level).at(-1)
      return String(headings.filter(x => x !== docTitle && x.level === h.level && x.line <= h.line &&
        (parent ? x.line > parent.line && x.line < parent.end : true)).length)
    }).join('.')
  }
  return {
    sectionTitle: section ? section.text : null,
    sectionNo,
    index: idx + 1,
    line: item.line,
    text: (lines[item.line - 1] || '').trim().slice(0, 500)
  }
}

// ---------------- 验收标准: 文档里是一段文字, 落 task.acceptance_criteria(Json [{acNo,text}]) ----------------
export function acceptanceToJson(text) {
  const parts = String(text || '').split(/\n+/).map(s => s.trim()).filter(Boolean)
  return parts.length ? parts.slice(0, 50).map((t, i) => ({ acNo: `AC-${i + 1}`, text: t.slice(0, 500) })) : null
}

export function acceptanceToText(json) {
  if (!Array.isArray(json)) return typeof json === 'string' ? json : null
  const s = json.map(a => (a && a.text) || '').filter(Boolean).join('\n')
  return s || null
}

// ---------------- 功能完成率 ----------------
// 0.7.0 P2-a 口径: 完成 = DONE | VERIFIED | ARCHIVED(历史迁移归档的也是做完了的); 完成率 = 完成功能数 / 全部功能数
export const DONE_STATUSES = ['DONE', 'VERIFIED', 'ARCHIVED']
export function completionRate(functions) {
  if (!functions.length) return 0
  return Math.round((functions.filter(f => DONE_STATUSES.includes(f.status)).length / functions.length) * 100)
}

// ---------------- 粗排计划(0.7.0 P2-a) ----------------
// 计划 = 粗排三档(相对「现在」: 本周 / 下周 / 本月) 或 具体日期(dueDate), 二选一
export const PLAN_BUCKETS = ['THIS_WEEK', 'NEXT_WEEK', 'THIS_MONTH']
export const PLAN_BUCKET_LABELS = { THIS_WEEK: '本周', NEXT_WEEK: '下周', THIS_MONTH: '本月' }
/** 计划在可修改的文档状态下才能改; LEGACY 只读, 评审中冻结 */
export const PLAN_EDITABLE_STATUSES = ['DRAFT', 'REJECTED', 'APPROVED']   // VOIDED 只读

/** 计划的中文显示: 档名优先, 否则日期 YYYY-MM-DD, 都没有 '' */
export function planText(t) {
  if (t?.planBucket && PLAN_BUCKET_LABELS[t.planBucket]) return PLAN_BUCKET_LABELS[t.planBucket]
  if (t?.dueDate) return new Date(t.dueDate).toISOString().slice(0, 10)
  return ''
}

/**
 * PATCH .../plan 的请求体 → 要写的 {planBucket, dueDate}; 不合法抛 DocError(VALIDATION)。
 *   {planBucket:'THIS_WEEK'}        → 档, 清掉日期
 *   {dueDate:'2026-12-20'}          → 日期, 清掉档
 *   {planBucket:null} / {dueDate:null} / 两个都 null → 清空计划
 *   两个都给了非空值                 → 400(二选一)
 */
export function parsePlanBody(body) {
  const b = body && typeof body === 'object' ? body : {}
  const hasB = Object.prototype.hasOwnProperty.call(b, 'planBucket')
  const hasD = Object.prototype.hasOwnProperty.call(b, 'dueDate')
  if (!hasB && !hasD) throw new DocError('VALIDATION', '请给 planBucket 或 dueDate(二选一; 传 null 清空计划)')
  const bucket = b.planBucket == null || b.planBucket === '' ? null : String(b.planBucket)
  const due = b.dueDate == null || b.dueDate === '' ? null : String(b.dueDate)
  if (bucket && due) throw new DocError('VALIDATION', 'planBucket 与 dueDate 只能二选一')
  if (bucket && !PLAN_BUCKETS.includes(bucket)) throw new DocError('VALIDATION', `planBucket 只能是 ${PLAN_BUCKETS.join('/')}`)
  if (due) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(due)
    const d = m ? new Date(`${due}T00:00:00Z`) : null
    if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== due) throw new DocError('VALIDATION', 'dueDate 格式应为 YYYY-MM-DD 且是有效日期')
    return { planBucket: null, dueDate: d }
  }
  return { planBucket: bucket, dueDate: null }
}

/**
 * 排序校验: ids 必须恰好等于 currentIds(不多不少不重复), 否则抛 REORDER_MISMATCH(422)。
 * 返回 BigInt 数组(按新顺序)
 */
export function checkReorderIds(ids, currentIds) {
  if (!Array.isArray(ids)) throw new DocError('VALIDATION', 'ids 必须是数组(按新顺序的全部功能 id)')
  const want = ids.map(v => String(v ?? '').trim())
  const cur = new Set(currentIds.map(String))
  const seen = new Set()
  const dup = want.find(v => (seen.has(v) ? true : (seen.add(v), false)))
  if (dup !== undefined) throw new DocError('REORDER_MISMATCH', `ids 里 ${dup} 重复`)
  const extra = want.filter(v => !cur.has(v))
  const missing = [...cur].filter(v => !seen.has(v))
  if (extra.length || missing.length) {
    throw new DocError('REORDER_MISMATCH', `ids 必须恰好是该文档当前全部 ${cur.size} 个功能(多了 ${extra.length} 个, 少了 ${missing.length} 个), 请刷新后再排`, { extra, missing })
  }
  return want.map(v => BigInt(v))
}

// ---------------- 导出 ----------------
function fmt(d) {
  if (!d) return ''
  // 东八区展示
  const t = new Date(new Date(d).getTime() + 8 * 3600e3).toISOString()
  return `${t.slice(0, 10)} ${t.slice(11, 16)}`
}

const mdCell = s => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')

/** 审批轨迹一行: 「v1 张三 提交(…) → 李四 驳回(…):「意见」 → …」 */
export function approvalTrailLine(approvals) {
  if (!approvals.length) return '暂无审批记录'
  return approvals.map(a => {
    const c = a.comment ? `：「${a.comment.replace(/\s+/g, ' ')}」` : ''
    const self = a.selfApproved ? '（自批）' : ''
    return `v${a.docVersion} ${a.operatorName} ${ACTION_LABELS[a.action] || a.action}${self}（${fmt(a.decidedAt)}）${c}`
  }).join(' → ')
}

/**
 * 导出 Markdown: 正文 + 功能清单表格(系统当前功能) + 审批轨迹一行 + 评论摘要
 * functions: [{itemNo, name, description, interaction, interactionWaived, acceptanceCriteria(文本), priority, status}]
 * comments: [{anchorType, anchorRef, authorName, body, createdAt, resolvedAt}]
 */
export function buildExportMarkdown(doc, { functions, approvals, comments }) {
  const out = []
  out.push(`<!-- ${doc.docNo || ''} v${doc.version} · ${STATUS_LABELS[doc.status] || doc.status} · 导出于 ${fmt(new Date())} -->`)
  out.push('')
  // 0.8.6 时间跨度
  const tl = timelineSummary(doc)
  out.push(tl.filled
    ? `> 提出 ${tl.proposedAt} · 开始 ${tl.startedAt} · 上线 ${tl.launchAt}（跨度 ${tl.spanDays} 天${tl.phase === 'OVERDUE' ? ` · 已逾期 ${tl.overdueDays} 天` : ''}）`
    : '> 时间跨度：未填（提出时间 / 开始时间 / 上线时间）', '')
  if (doc.status === 'VOIDED') {
    // 0.7.7 已作废: 顶部一行写清原因 / 时间
    out.push(`> **已作废**（${fmt(doc.voidedAt)}）：${String(doc.voidReason || '').replace(/\s+/g, ' ')}`, '')
  }
  out.push((doc.contentMd || `# ${doc.title}\n\n（原件为 ${doc.docType}，无可导出的正文）`).trimEnd())
  out.push('', '---', '', '## 附：功能清单（系统确认）', '')
  if (functions.length) {
    out.push('| 编号 | 功能名称 | 说明 | 交互要求 | 验收标准 | 优先级 | 状态 |', '|---|---|---|---|---|---|---|')
    for (const f of functions) {
      const ix = f.interaction || (f.interactionWaived ? '（交互待补）' : '')
      out.push(`| ${mdCell(f.itemNo)} | ${mdCell(f.name)} | ${mdCell(f.description)} | ${mdCell(ix)} | ${mdCell(f.acceptanceCriteria)} | ${mdCell(f.priority)} | ${mdCell(f.status)} |`)
    }
    out.push('', `完成率：${completionRate(functions)}%（${functions.filter(f => DONE_STATUSES.includes(f.status)).length}/${functions.length}）`)
  } else {
    out.push('尚未确认功能。')
  }
  out.push('', '## 附：审批轨迹', '', approvalTrailLine(approvals))
  const resolved = comments.filter(c => c.resolvedAt).length
  out.push('', '## 附：评论摘要', '', `共 ${comments.length} 条，已解决 ${resolved} 条，未解决 ${comments.length - resolved} 条。`)
  const open = comments.filter(c => !c.resolvedAt)
  if (open.length) {
    out.push('')
    for (const c of open) {
      const where = c.anchorType && c.anchorType !== 'DOC' ? `［${c.anchorType}${c.anchorRef ? ` ${c.anchorRef}` : ''}］` : ''
      out.push(`- ${where}${c.authorName || ''}（${fmt(c.createdAt)}）：${String(c.body).replace(/\s+/g, ' ').slice(0, 200)}`)
    }
  }
  return out.join('\n') + '\n'
}

// ---------------- 0.7.0 P2-b 标注(需求 4.5): 选中正文 → 单色高亮, 只标不评论 ----------------
export const ANNOTATION_QUOTE_MAX = 1000

/**
 * POST /:id/annotations 的请求体 → {quote, startOffset, endOffset, anchorRef}; 不合法抛 DocError(VALIDATION)。
 * 偏移 = 渲染后正文纯文字(textContent)里的字符区间 [start, end), quote 是这段原文(原样存, 偏移对不上时前端按它重新找),
 * 所以 end - start 必须等于 quote 的长度; anchorRef 沿用行级评论的锚点(源文行号 / 段落标题), 只作回跳兜底
 */
export function parseAnnotationBody(body) {
  const b = body && typeof body === 'object' ? body : {}
  const quote = typeof b.quote === 'string' ? b.quote : ''
  if (!quote.trim()) throw new DocError('VALIDATION', 'quote(选中的原文)不能为空')
  if (quote.length > ANNOTATION_QUOTE_MAX) throw new DocError('VALIDATION', `一次最多标 ${ANNOTATION_QUOTE_MAX} 字`)
  const s = b.startOffset
  const e = b.endOffset
  if (!Number.isInteger(s) || !Number.isInteger(e) || s < 0 || e <= s) throw new DocError('VALIDATION', 'startOffset / endOffset 必须是整数且 0 ≤ start < end')
  if (e - s !== quote.length) throw new DocError('VALIDATION', 'endOffset - startOffset 必须等于 quote 的长度')
  const anchorRef = b.anchorRef == null || b.anchorRef === '' ? null : String(b.anchorRef).trim().slice(0, 255) || null
  return { quote, startOffset: s, endOffset: e, anchorRef }
}

// ---------------- 0.7.9 历史功能回填: 重新解析文档, 把空着的说明 / 验收 / 编号 / 排序 / 优先级补上(只填空, 不覆盖) ----------------
export const BACKFILL_FIELDS = ['description', 'acceptanceCriteria', 'interactionRequirement', 'docItemNo', 'sortOrder', 'priority']
const blank = v => v == null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length)
const titleKey = s => String(s || '').replace(/\s+/g, '').toLowerCase()

/**
 * 解析出的草稿 items 与该文档已有功能 tasks 配对: 先按编号(task.docItemNo = item.itemNo), 再按标题完全相同
 * (标题 = 名称, 或 = 编号+名称, 如老数据「F1 工作中心与标准周期」); 一条功能只配一次。
 * 返回 [{task, item, index}](index = item 在文档里的顺序, 0 起), 以及没配上的 items / tasks
 */
export function matchFunctions(items, tasks) {
  const pairs = []
  const usedT = new Set()
  const usedI = new Set()
  items.forEach((it, i) => {
    if (!it.itemNo) return
    const t = tasks.find(x => !usedT.has(x) && x.docItemNo && String(x.docItemNo).trim() === String(it.itemNo).trim())
    if (t) { pairs.push({ task: t, item: it, index: i, by: 'itemNo' }); usedT.add(t); usedI.add(i) }
  })
  items.forEach((it, i) => {
    if (usedI.has(i)) return
    const keys = new Set([titleKey(it.name), it.itemNo ? titleKey(`${it.itemNo}${it.name}`) : null].filter(Boolean))
    const t = tasks.find(x => !usedT.has(x) && keys.has(titleKey(x.title)) && (!x.docItemNo || !it.itemNo || x.docItemNo === it.itemNo))
    if (t) { pairs.push({ task: t, item: it, index: i, by: 'title' }); usedT.add(t); usedI.add(i) }
  })
  pairs.sort((a, b) => a.index - b.index)
  return { pairs, unmatchedItems: items.filter((_, i) => !usedI.has(i)), unmatchedTasks: tasks.filter(t => !usedT.has(t)) }
}

/**
 * 每对算出要补的字段(只填空): description / acceptanceCriteria(Json) / interactionRequirement(0.8.1) / docItemNo(同文档里别的功能已占用该编号则跳过)
 * sortOrder: 只在该文档功能从没排过序(全部 sort_order 相同)时按文档顺序写; priority: 只在功能还是默认「中」且文档明确写了别的优先级时写。
 * 返回 [{taskId, patch, fields}](fields 为空 = 没东西可补)
 */
export function planBackfill(pairs, tasks) {
  const takenNos = new Set(tasks.map(t => t.docItemNo).filter(Boolean).map(String))
  const neverSorted = new Set(tasks.map(t => t.sortOrder ?? 0)).size <= 1
  return pairs.map(({ task: t, item: it, index }) => {
    const patch = {}
    if (blank(t.description) && it.description) patch.description = it.description
    if (blank(t.acceptanceCriteria) && it.acceptanceCriteria) {
      const ac = acceptanceToJson(it.acceptanceCriteria)
      if (ac) patch.acceptanceCriteria = ac
    }
    // 0.8.1 交互要求同样只填空; 补上了就不再是「交互待补」
    if (blank(t.interactionRequirement) && !blankText(it.interaction)) {
      patch.interactionRequirement = String(it.interaction).trim().slice(0, INTERACTION_MAX)
      if (t.interactionWaived) patch.interactionWaived = false
    }
    if (blank(t.docItemNo) && it.itemNo && !takenNos.has(String(it.itemNo))) { patch.docItemNo = String(it.itemNo).slice(0, 50); takenNos.add(String(it.itemNo)) }
    if (neverSorted && tasks.length > 1 && (t.sortOrder ?? 0) !== index) patch.sortOrder = index
    if (t.priority === 'MEDIUM' && it.priorityRaw && it.priority !== 'MEDIUM') patch.priority = it.priority
    return { taskId: t.id, patch, fields: Object.keys(patch).filter(k => k !== 'interactionWaived') }
  })
}
