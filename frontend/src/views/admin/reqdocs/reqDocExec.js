// 0.8.8 需求文档执行状态 + 提交人 / 批准人 / 负责人(前端纯逻辑; 后端 services/reqdocExec.js 为准)
// 不依赖 Vue 与 DOM; 文案只给 i18n key(reqdocExec.*)
import { todayStr, shortDay, dayOnly } from './reqDocTimeline.js'

export const EXEC_STATUSES = ['NOT_STARTED', 'IN_PROGRESS', 'LAUNCHED']
/** 列表执行状态 chips(进 URL ?exec=): '' 全部 / 待开始 / 进行中 / 已上线 */
export const EXEC_FILTERS = ['', ...EXEC_STATUSES]
export const normalizeExec = v => (EXEC_STATUSES.includes(v) ? v : '')
export const execOf = doc => (EXEC_STATUSES.includes(doc?.execStatus) ? doc.execStatus : 'NOT_STARTED')
export const matchExec = (doc, exec) => !exec || execOf(doc) === exec

/** 执行状态小标 → { key, params, tone }: 已上线 · 12-26(绿) / 进行中(蓝) / 待开始(灰) */
export function execBadge(doc, now = new Date()) {
  const s = execOf(doc)
  if (s === 'LAUNCHED') {
    const d = shortDay(doc?.launchedAt, now)
    return { key: d ? 'reqdocExec.launched_on' : 'reqdocExec.status.LAUNCHED', params: { d }, tone: 'success' }
  }
  return { key: `reqdocExec.status.${s}`, params: {}, tone: s === 'IN_PROGRESS' ? 'primary' : 'info' }
}

/** 列表标题旁的绿标(只有已上线才出) */
export const launchedTag = (doc, now = new Date()) => (execOf(doc) === 'LAUNCHED' ? execBadge(doc, now) : null)

/** 「提交人」一格: 提交过的用提交人, 草稿回落到创建人 */
export const proposerName = doc => doc?.submittedByName || doc?.createdByName || ''

/**
 * 详情头部执行区按钮:
 *   canLaunch     能改 + 未上线 → 「标记已上线」
 *   canUnlaunch   能改 + 已上线 → 「撤回上线」
 *   acceptedHint  已验收但没标上线 → 一行小提示「已验收，可标记上线」(有权限才提示)
 *   canEditOwner  能改派负责人
 */
export function execUi(doc = {}) {
  const v = doc.viewer || {}
  const readonly = !!doc.voided || !!doc.deleted
  const can = !readonly && !!v.canManageExec
  const launched = execOf(doc) === 'LAUNCHED'
  return {
    launched,
    canLaunch: can && !launched,
    canUnlaunch: can && launched,
    acceptedHint: can && !launched && !!doc.accepted,
    canEditOwner: !readonly && !!v.canEditOwner
  }
}

/**
 * 0.8.22 标记已上线前要有验收材料(签字件, 详情 acceptanceFileCount): 未上线且明确是 0 份 → true(先引导去验收区上传)
 * 字段缺失(老接口)按「不知道」处理, 不拦, 交给后端 422 DOC_ACCEPTANCE_FILE_REQUIRED 兜底
 */
export function launchNeedsAcceptance(doc = {}) {
  if (execOf(doc) === 'LAUNCHED' || doc?.acceptanceFileCount == null) return false
  return !(Number(doc.acceptanceFileCount) > 0)
}
/** 后端拦下的「没有验收材料」错误(api 层抛出的 Error, data = 响应体) */
export const isAcceptanceRequiredError = e => e?.data?.error === 'DOC_ACCEPTANCE_FILE_REQUIRED'

/** 标记已上线弹窗: 默认今天; 晚于今天的日期不可选 */
export const defaultLaunchDay = (now = new Date()) => todayStr(now)
export const isFutureDay = (d, now = new Date()) => {
  const s = dayOnly(d instanceof Date ? d.toISOString() : d)
  return !!s && s > todayStr(now)
}
/** el-date-picker 的 disabled-date(给的是本地零点的 Date): 按本地日历日比 */
export function disableFuture(date, now = new Date()) {
  const local = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  return local > todayStr(now)
}
