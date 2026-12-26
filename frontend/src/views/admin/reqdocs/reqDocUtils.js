// 0.7.0 P1-b1 需求文档前端的纯逻辑: 状态徽标 / 按钮权限 / 上传校验 / 列表筛选分页 / 目录。
// 不依赖 Vue 与 DOM, 便于 node --test 直接测; 文案只给 i18n key, 由页面翻译。
// 后端口径见 backend/src/routes/fde/requirement-docs.js 与 services/requirementDocs.js
import { LIST_SORTS, DEFAULT_SORT, normalizeSort } from './reqDocTimeline.js'
import { matchExec, normalizeExec } from './reqDocExec.js'

export const DOC_STATUSES = ['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'LEGACY', 'VOIDED']
/** 0.7.7 列表状态筛选的选项: 各状态 + 「已删除」(软删的文档只在这里看得到) */
export const LIST_STATUS_OPTIONS = [...DOC_STATUSES, 'DELETED']
export const EDITABLE_STATUSES = ['DRAFT', 'REJECTED']

/** 状态 → el-tag type(草稿灰 / 待评审黄 / 已批准绿 / 已驳回红 / 历史灰) */
export const STATUS_TAG = { DRAFT: 'info', PENDING_REVIEW: 'warning', APPROVED: 'success', REJECTED: 'danger', LEGACY: 'info', VOIDED: 'danger' }
export const statusTag = s => STATUS_TAG[s] || 'info'
export const statusKey = s => `reqdoc.status.${DOC_STATUSES.includes(s) ? s : 'DRAFT'}`
export const actionKey = a => `reqdoc.action.${a}`
export const ACTION_DOT = { SUBMIT: 'primary', APPROVE: 'success', REJECT: 'danger', REVOKE: 'info', VOID_SUBMIT: 'warning', VOID_APPROVE: 'danger', VOID_REJECT: 'info' }

// ---------------- 0.7.7 移除 / 作废 ----------------
export const VOID_HANDLES = ['DETACH', 'ARCHIVE']
export const VOID_REASON_MIN = 5

/**
 * 列表行 / 详情头部给哪个「移除类」按钮(后端 viewer 是权威, 这里只按状态选一个):
 *   'restore' 已删除且能恢复(ADMIN) / 'delete' 草稿·已驳回且能删 / 'revoke' 审批中且是提交人 /
 *   'void' 已批准、无在途申请且能申请 / 'void_pending' 已批准且作废审批中(只显示状态) / null
 */
export function rowAction(row, { userId } = {}) {
  if (!row) return null
  const v = row.viewer || {}
  if (row.deleted) return v.canRestore ? 'restore' : null
  if (EDITABLE_STATUSES.includes(row.status)) return v.canDelete ? 'delete' : null
  if (row.status === 'PENDING_REVIEW') return same(row.submittedBy, userId) ? 'revoke' : null
  if (row.status === 'APPROVED') {
    if (row.voidRequest) return 'void_pending'
    return v.canRequestVoid ? 'void' : null
  }
  return null
}

/** 作废申请表单就地校验: 返回 { field: i18nKey }, 空对象 = 通过 */
export function validateVoidForm({ reason, handleFunctions } = {}) {
  const errs = {}
  if ([...String(reason || '').trim()].length < VOID_REASON_MIN) errs.reason = 'reqdoc.void_err_reason'
  if (!VOID_HANDLES.includes(handleFunctions)) errs.handleFunctions = 'reqdoc.void_err_handle'
  return errs
}

/** 影响条数那句话: { key, params } —— 「该文档下 3 个功能将被解除绑定」/「…将一并归档」/ 0 个时说明不影响功能 */
export function voidImpact(handleFunctions, n) {
  const count = Number(n) || 0
  if (!count) return { key: 'reqdoc.void_impact_none', params: {} }
  return { key: handleFunctions === 'ARCHIVE' ? 'reqdoc.void_impact_archive' : 'reqdoc.void_impact_detach', params: { n: count } }
}

// ---------------- 上传校验(与后端 multer 一致: .md/.markdown/.docx/.pdf, ≤10MB; 0.8.0 从 20MB 收到 10MB, 见 reqDocCheck.js) ----------------
export const ACCEPT_EXT = ['md', 'markdown', 'docx', 'pdf']
export const ACCEPT_ATTR = '.md,.markdown,.docx,.pdf'
export const MAX_FILE_MB = 10
export const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024

export function fileExt(name) {
  const m = /\.([^./\\]+)$/.exec(String(name || ''))
  return m ? m[1].toLowerCase() : ''
}

/** 返回 null 表示通过, 否则是错误类型: 'type' | 'size' | 'empty' */
export function validateFile(file) {
  if (!file) return 'empty'
  if (!ACCEPT_EXT.includes(fileExt(file.name))) return 'type'
  if (file.size > MAX_FILE_BYTES) return 'size'
  if (file.size === 0) return 'empty'
  return null
}

/** 文件名去扩展名(取不到正文一级标题时的兜底) */
export function titleFromFilename(name) {
  return String(name || '').replace(/\.[^.]+$/, '').trim()
}

/**
 * 0.7.0 P1-b2 正文第一个一级标题「# 标题」; 跳过 ``` / ~~~ 代码块里的 #; 去掉收尾的 #。取不到返回 ''。
 * 与后端 firstHeading 同口径(后端在不带 title 时用它, 再兜底文件名)
 */
export function titleFromMarkdown(md) {
  let fence = null
  for (const raw of String(md || '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(raw)
    if (f) {
      if (!fence) fence = f[1][0]
      else if (f[1][0] === fence) fence = null
      continue
    }
    if (fence) continue
    const m = /^\s{0,3}#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(raw)
    if (m && m[1].trim()) return m[1].trim().slice(0, 200)
  }
  return ''
}

/** 新建时的默认标题: 正文一级标题优先, 取不到才用文件名 */
export function defaultDocTitle({ contentMd = '', filename = '' } = {}) {
  return titleFromMarkdown(contentMd) || titleFromFilename(filename)
}

/** 新建表单就地校验: 返回 { field: i18nKey } , 空对象 = 通过 */
export function validateCreateForm({ mode, projectId, title, file, contentMd }) {
  const errs = {}
  if (!projectId) errs.projectId = 'reqdoc.err_project'
  if (mode === 'upload') {
    const f = validateFile(file)
    if (f) errs.file = `reqdoc.err_file_${f}`
    if (!String(title || '').trim() && !file) errs.title = 'reqdoc.err_title'
  } else {
    // 在线写: 标题空时取正文一级标题(后端同口径), 两样都没有才报错
    if (!String(title || '').trim() && !titleFromMarkdown(contentMd)) errs.title = 'reqdoc.err_title'
    if (!String(contentMd || '').trim()) errs.contentMd = 'reqdoc.err_content'
  }
  return errs
}

// ---------------- 按钮权限 ----------------
const same = (a, b) => a != null && b != null && String(a) === String(b)

/**
 * 详情页头部按钮: 按状态与身份算出该显示哪些。后端还会再拦一遍, 这里只是不给看不能点的按钮。
 *   编辑   = DRAFT/REJECTED 且(创建人或 ADMIN)
 *   提交   = DRAFT/REJECTED 且创建人
 *   批准/驳回 = PENDING_REVIEW 且(项目负责人或 ADMIN)且有 milestone.manage 且不是提交人
 *              0.7.3: 能自批的人(ADMIN / 本项目负责人 / 总经理)是提交人也给, selfApprove=true → 按钮显示「批准（自批）」
 *   撤回   = PENDING_REVIEW 且提交人
 *   拆解/确认入库(重新解析 / 确认入库) = 有 task.create 且 DRAFT/REJECTED(0.7.0 P1-b2: 批准后只读, 评审中也不动功能清单)
 *              0.7.5 例外: APPROVED 且 functionCount === 0(批准后还没拆解)可以首次拆解, 有了功能就恢复只读(与后端一致)
 *   editLocked = APPROVED 且本来有编辑资格: 仍给「编辑」按钮, 点了提示走新版本(新版本流程未上线)
 * @param {object} doc  详情(status/createdBy/submittedBy/originalUrl)
 * @param {object} ctx  { userId, role, managerId, can, canSelfApprove }
 *   canSelfApprove: 后端详情 viewerSelfApprove.allowed(权威); 没给时按 ADMIN 或本项目负责人兜底
 */
export function docActions(doc, { userId, role, managerId, can = () => false, canSelfApprove } = {}) {
  if (!doc) return {}
  const isAdmin = role === 'ADMIN'
  const isCreator = same(doc.createdBy, userId)
  const isSubmitter = same(doc.submittedBy, userId)
  const isManager = same(managerId, userId)
  const editable = EDITABLE_STATUSES.includes(doc.status)
  const pending = doc.status === 'PENDING_REVIEW'
  const selfApprover = typeof canSelfApprove === 'boolean' ? canSelfApprove : (isAdmin || isManager)
  const reviewer = (isAdmin || isManager || selfApprover) && can('milestone.manage') && (!isSubmitter || selfApprover)
  return {
    edit: editable && (isCreator || isAdmin) && can('task.edit'),
    submit: editable && isCreator && can('task.create'),
    approve: pending && reviewer,
    reject: pending && reviewer,
    revoke: pending && isSubmitter,
    download: !!doc.originalUrl,
    export: true,
    extract: (editable || (doc.status === 'APPROVED' && doc.functionCount === 0)) && can('task.create'),
    editLocked: doc.status === 'APPROVED' && (isCreator || isAdmin) && can('task.edit'),
    // 0.7.0 P2-a 功能清单排序 / 粗排计划: 草稿 / 已驳回 / 已批准都能排(评审中冻结, LEGACY 只读), 要 task.edit
    arrange: ARRANGE_STATUSES.includes(doc.status) && can('task.edit'),
    // 0.7.3 提交人自己就能批: 批准按钮写「批准（自批）」, 下方说明会记入审批轨迹
    selfApprove: pending && reviewer && isSubmitter,
    // 提交人看到待评审时, 给一句「等谁审」的提示而不是空白(能自批的人改看自批说明)
    waitingReview: pending && isSubmitter && !reviewer,
    // 0.8.3 Word 原件重新解析(补图片): docx 且原件在、未作废、未批准, 要 task.edit(只补图, 不改文字 / 状态 / 版本)
    reparseDocx: canReparseDocx(doc, can),
    // 0.8.4 已批准文档「重新解析（补图）」: 只给 ADMIN / 本项目负责人(后端 POST /:id/reparse-images 同口径)
    reparseImages: canReparseImages(doc, { isAdmin, isManager })
  }
}

// ---------------- 0.8.3 Word 图片: 重新解析 ----------------
const hasDocxSource = doc => !!doc && doc.docType === 'DOCX' && !!doc.originalUrl && doc.status !== 'VOIDED' && !doc.voided && !doc.deleted
/** 顶部「重新解析」按钮: docx 上传、原件还在、未作废、未批准, 且有 task.edit(后端 POST /:id/reparse-docx 同口径; 0.8.4 已批准的改走补图) */
export function canReparseDocx(doc, can = () => false) {
  return hasDocxSource(doc) && doc.status !== 'APPROVED' && can('task.edit')
}
/** 0.8.4 已批准文档的「重新解析（补图）」: docx、原件在、未作废 / 未删除, 且是 ADMIN 或本项目负责人 */
export function canReparseImages(doc, { isAdmin = false, isManager = false } = {}) {
  return hasDocxSource(doc) && doc.status === 'APPROVED' && (isAdmin || isManager)
}
/** 重新解析结果 → 提示文案 {key, params}: 补了几张 / 没有变化 */
export function reparseDocxMessage(r) {
  return r?.changed && r.added > 0
    ? { key: 'reqdoc.reparse_docx_done', params: { n: r.added } }
    : { key: 'reqdoc.reparse_docx_nochange', params: {} }
}
/** 正文里所有图片地址(点图放大时给查看器的列表) + 被点那张的下标 */
export function imagePreview(root, target) {
  const imgs = [...(root?.querySelectorAll?.('img') || [])]
  return { urls: imgs.map(i => i.currentSrc || i.src), index: Math.max(0, imgs.indexOf(target)) }
}

// ---------------- 功能清单排序 / 粗排计划(0.7.0 P2-a) ----------------
/** 能调整顺序 / 计划的文档状态(与后端 PLAN_EDITABLE_STATUSES 一致) */
export const ARRANGE_STATUSES = ['DRAFT', 'REJECTED', 'APPROVED']
export const PLAN_BUCKETS = ['THIS_WEEK', 'NEXT_WEEK', 'THIS_MONTH']
/** 完成 = DONE | VERIFIED | ARCHIVED(与后端 DONE_STATUSES 一致) */
export const FN_DONE_STATUSES = ['DONE', 'VERIFIED', 'ARCHIVED']

/** 把 from 位置的元素挪到 to 位置(to 是挪完后的下标); 返回新数组, 原数组不动; 越界 / 不动返回原数组 */
export function moveItem(list, from, to) {
  const arr = Array.isArray(list) ? list : []
  if (from === to || from < 0 || to < 0 || from >= arr.length || to >= arr.length) return arr
  const out = arr.slice()
  const [x] = out.splice(from, 1)
  out.splice(to, 0, x)
  return out
}

/**
 * 拖到某行的上半 / 下半 → 挪完后的下标。overIndex = 鼠标所在行, after = 是否在该行下半。
 * 例: [a,b,c,d] 把 a(0) 拖到 c 下半 → 2; 把 d(3) 拖到 b 上半 → 1
 */
export function dropTarget(from, overIndex, after) {
  let to = overIndex + (after ? 1 : 0)   // 插入点(原数组里的缝)
  if (from < to) to -= 1                 // 先拿掉自己, 后面的缝前移一位
  return to
}

/** 计划显示: { key, params } 交给 $t; 档名优先, 否则日期(MM-DD, 跨年带年), 都没有 = 未排 */
export function planLabel(row, now = new Date()) {
  if (row?.planBucket && PLAN_BUCKETS.includes(row.planBucket)) return { key: `reqdoc.plan.${row.planBucket}`, text: null }
  if (row?.dueDate) {
    const d = String(row.dueDate).slice(0, 10)
    const thisYear = String(new Date(now.getTime() + 8 * 3600e3).getUTCFullYear())
    return { key: null, text: d.startsWith(thisYear) ? d.slice(5) : d }
  }
  return { key: 'reqdoc.plan.none', text: null }
}
export const hasPlan = row => !!(row?.planBucket || row?.dueDate)

/** 计划下拉的命令 → PATCH .../plan 请求体; DATE 需要另选日期, 返回 null */
export function planBody(command, date = null) {
  if (PLAN_BUCKETS.includes(command)) return { planBucket: command }
  if (command === 'CLEAR') return { planBucket: null, dueDate: null }
  if (command === 'DATE') return date ? { dueDate: date } : null
  return null
}

/** 完成数 / 总数 / 完成率(%, 整数; 0 个功能时 0) */
export function functionStats(functions) {
  const list = Array.isArray(functions) ? functions : []
  const done = list.filter(f => (f.done != null ? f.done : FN_DONE_STATUSES.includes(f.status))).length
  return { done, total: list.length, rate: list.length ? Math.round(done / list.length * 100) : 0 }
}

/** 两个 id 顺序是否一样 */
export const sameOrder = (a, b) => a.length === b.length && a.every((v, i) => String(v) === String(b[i]))

// ---------------- 列表: 前端筛选 + 分页(后端按项目一次给全) ----------------
/**
 * 0.7.7 列表一次取全(含已作废 / 已删除), 前端筛:
 *   status=DELETED 只看已删除; 其余一律不含已删除
 *   status=VOIDED 只看已作废; 没选状态时, 已作废只在 showVoided 打开时出现
 */
export function filterDocs(list, { status = '', keyword = '', showVoided = false, exec = '' } = {}) {
  const kw = String(keyword || '').trim().toLowerCase()
  return (list || []).filter(d => {
    if (!matchExec(d, exec)) return false   // 0.8.8 执行状态 chips, 与评审状态叠加
    if (status === 'DELETED') { if (!d.deleted) return false }
    else if (d.deleted) return false
    else if (status && d.status !== status) return false
    else if (!status && d.status === 'VOIDED' && !showVoided) return false
    if (!kw) return true
    return [d.title, d.docNo, d.originalName, d.createdByName, d.submittedByName, d.ownerName].some(v => String(v || '').toLowerCase().includes(kw))
  })
}

export function paginate(list, page, size) {
  const p = Math.max(1, Number(page) || 1)
  return list.slice((p - 1) * size, p * size)
}

/** 列表 URL query ⇄ 筛选状态(0.8.6 + sort: 默认 launchAt_asc 不写进地址) */
export const LIST_QUERY_KEYS = ['projectId', 'status', 'exec', 'keyword', 'page', 'voided', 'sort']
export function toListQuery({ projectId, status, exec, keyword, page, showVoided, sort }) {
  const q = {}
  if (projectId) q.projectId = String(projectId)
  if (status) q.status = status
  if (normalizeExec(exec)) q.exec = exec
  if (keyword) q.keyword = keyword
  if (page > 1) q.page = String(page)
  if (showVoided) q.voided = '1'
  if (sort && sort !== DEFAULT_SORT && LIST_SORTS.includes(sort)) q.sort = sort
  return q
}
export function fromListQuery(q = {}) {
  return {
    projectId: q.projectId ? String(q.projectId) : '',
    status: LIST_STATUS_OPTIONS.includes(q.status) ? q.status : '',
    exec: normalizeExec(q.exec),
    keyword: q.keyword ? String(q.keyword) : '',
    page: Math.max(1, Number(q.page) || 1),
    showVoided: q.voided === '1',
    sort: normalizeSort(q.sort)
  }
}

/** 列表行的「功能数(含完成数)」: 列表接口只给总数, 完成数在详情; 有就显示 x/y */
export function functionCountText(row) {
  const total = row.functionCount || 0
  return row.doneCount != null ? `${row.doneCount}/${total}` : String(total)
}

// ---------------- 功能解析来源(0.7.2) ----------------
// 后端 POST /:id/extract 按 S1 功能清单 → S2 同义标题 → S3 全文找表 → S4 列表 依次尝试, 返回用了哪条、从哪个章节
export const EXTRACT_STRATEGIES = ['S1', 'S2', 'S3', 'S4', 'SP']

/** 解析结果 → 来源那句话的 i18n {key, params}: 「从「## 三、功能需求」解析出 12 条（按表格）」; 没有章节标题时不提章节 */
export function extractSourceText(r) {
  if (!r || !EXTRACT_STRATEGIES.includes(r.strategy)) return null
  const n = r.total ?? r.items?.length ?? 0
  const how = `reqdoc.extract_how.${r.strategy}`
  return r.sectionTitle
    ? { key: 'reqdoc.extract_src', params: { title: r.sectionTitle, n }, how }
    : { key: 'reqdoc.extract_src_nosec', params: { n }, how }
}

/** 422 NO_FUNCTION_TABLE 的错误 → {headings, skippedHeadings, suggestion}; 别的错误返回 null(照常报错) */
export function extractFailure(err) {
  const body = err?.data
  if (!body || body.error !== 'NO_FUNCTION_TABLE') return null
  const d = body.details || {}
  return {
    headings: Array.isArray(d.headings) ? d.headings : [],
    skippedHeadings: Array.isArray(d.skippedHeadings) ? d.skippedHeadings : [],
    suggestion: d.suggestion || ''
  }
}

/**
 * 0.8.1 确认入库被拦(422 INTERACTION_REQUIRED: 有功能没写交互要求) → {message, missing:[{index, itemNo, name}]}; 别的错误返回 null
 */
export function interactionFailure(err) {
  const body = err?.data
  if (!body || body.error !== 'INTERACTION_REQUIRED') return null
  const missing = Array.isArray(body.data?.missing) ? body.data.missing : []
  return { message: body.message || '', missing }
}

/** 0.8.1 草稿里缺交互要求的条目(1 起序号, 与后端 422 的「第 N 条」同口径) */
export function draftInteractionGaps(drafts) {
  return (drafts || []).map((d, i) => ({ index: i + 1, itemNo: d.itemNo || null, name: d.name || '', ok: !!String(d.interaction ?? '').trim() })).filter(x => !x.ok).map(({ ok, ...x }) => x)
}

/** 手工添加的一条草稿(没有原文行号, line = 0); 名称空返回 null */
export function manualDraft(name, seq = 0) {
  const n = String(name ?? '').trim()
  if (!n) return null
  return { itemNo: null, name: n.slice(0, 200), description: null, interaction: null, acceptanceCriteria: null, priority: 'MEDIUM', priorityRaw: null, line: 0, manual: seq + 1 }
}

// ---------------- 目录 ----------------
/**
 * 渲染后的标题节点 → 目录项。只收 h1–h3; level 归一成相对最小级(1 起), 便于缩进。
 * @param {{tag: string, text: string, id: string}[]} heads
 */
export function tocFromHeadings(heads) {
  const items = (heads || [])
    .map(h => ({ level: Number(String(h.tag).replace(/\D/g, '')), text: String(h.text || '').trim(), id: h.id }))
    .filter(h => h.level >= 1 && h.level <= 3 && h.text)
  if (!items.length) return []
  const min = Math.min(...items.map(h => h.level))
  return items.map(h => ({ ...h, depth: h.level - min }))
}

// ---------------- 杂项 ----------------
/** 东八区 YYYY-MM-DD HH:mm(审批轨迹 / 最近审批) */
export function fmtTime(d) {
  if (!d) return ''
  const t = new Date(new Date(d).getTime() + 8 * 3600e3).toISOString()
  return `${t.slice(0, 10)} ${t.slice(11, 16)}`
}

export const PRIORITY_TAG = { URGENT: 'danger', HIGH: 'warning', MEDIUM: '', LOW: 'info' }

/** 导出文件名(与后端 Content-Disposition 同口径, 兜底用) */
export function exportFilename(doc) {
  const safe = String(doc?.title || 'doc').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60)
  return `${doc?.docNo || 'RD'}-v${doc?.version || 1}-${safe}.md`
}

/** 从 Content-Disposition 取 filename*(UTF-8) / filename */
export function filenameFromDisposition(h) {
  if (!h) return ''
  const star = /filename\*=UTF-8''([^;]+)/i.exec(h)
  if (star) { try { return decodeURIComponent(star[1]) } catch { /* fallthrough */ } }
  const plain = /filename="?([^";]+)"?/i.exec(h)
  if (plain) { try { return decodeURIComponent(plain[1]) } catch { return plain[1] } }
  return ''
}
