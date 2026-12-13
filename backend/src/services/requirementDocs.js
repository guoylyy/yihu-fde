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
  REORDER_MISMATCH:        { status: 422, code: 8310, error: 'REORDER_MISMATCH' }
}

export class DocError extends Error {
  constructor(kind, message, data) {
    super(message)
    this.kind = kind
    this.data = data
  }
}

export function sendDocError(res, e) {
  const k = ERR[e.kind] || ERR.VALIDATION
  return res.status(k.status).json({ code: k.code, error: k.error, message: e.message, ...(e.data ? { data: e.data } : {}) })
}

// ---------------- 状态机(4.6) ----------------
export const DOC_STATUSES = ['LEGACY', 'DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED']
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

export const ACTION_LABELS = { SUBMIT: '提交', APPROVE: '批准', REJECT: '驳回', REVOKE: '撤回' }
export const STATUS_LABELS = { LEGACY: '历史', DRAFT: '草稿', PENDING_REVIEW: '待评审', APPROVED: '已批准', REJECTED: '已驳回' }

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

// ---------------- 功能清单表格解析(4.3 / 6.1: 一行 = 一个功能, 不做语义理解) ----------------
const COLUMN_ALIASES = {
  itemNo: ['编号', '序号', 'no', 'id', '#'],
  name: ['功能名称', '功能', '名称', 'name'],
  description: ['说明', '描述', '功能说明', 'description'],
  acceptanceCriteria: ['验收标准', '验收', 'acceptance', 'acceptancecriteria'],
  priority: ['优先级', 'priority']
}

function headerKey(cell) {
  const h = cell.replace(/[*`_\s]/g, '').toLowerCase()
  for (const [key, names] of Object.entries(COLUMN_ALIASES)) if (names.includes(h)) return key
  return null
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

/** 找「功能清单」章节: 标题里含「功能清单」的任意级 ATX 标题, 到下一个同级或更高级标题为止(围栏代码块里的 # 不算) */
function findSection(lines) {
  let inFence = false
  let start = -1
  let level = 0
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) { inFence = !inFence; continue }
    if (inFence) continue
    const h = /^(#{1,6})\s+(.*)$/.exec(lines[i])
    if (!h) continue
    if (start < 0) {
      if (h[2].includes('功能清单')) { start = i; level = h[1].length }
    } else if (h[1].length <= level) {
      return { start, end: i }
    }
  }
  return start < 0 ? null : { start, end: lines.length }
}

/**
 * 解析 Markdown 第四节功能清单表格 → 功能草稿(不落库)。
 * 返回 [{itemNo, name, description, acceptanceCriteria, priority, priorityRaw, line}], line 为原文 1 起行号。
 * 数量 = 表格数据行数(表头、分隔行、全空行不算)。章节或表格(含「功能名称」列)找不到 → DocError NO_FUNCTION_TABLE
 */
export function extractFunctions(md) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n')
  const sec = findSection(lines)
  if (!sec) throw new DocError('NO_FUNCTION_TABLE', '文档里没有「功能清单」章节(## 四、功能清单), 无法拆解功能')

  // 章节内第一张「表头 + 分隔行」齐全的表
  let header = null
  let i = sec.start + 1
  for (; i < sec.end - 1; i++) {
    if (isTableLine(lines[i]) && isTableLine(lines[i + 1]) && isSeparatorRow(splitRow(lines[i + 1]))) {
      header = splitRow(lines[i]).map(headerKey)
      break
    }
  }
  if (!header || !header.includes('name')) {
    throw new DocError('NO_FUNCTION_TABLE', '「功能清单」章节下没有找到功能表格(表头需含「功能名称」列)')
  }

  const items = []
  for (let j = i + 2; j < sec.end && isTableLine(lines[j]); j++) {
    const cells = splitRow(lines[j])
    if (isSeparatorRow(cells)) continue
    if (cells.every(c => !cellText(c))) continue
    const row = {}
    header.forEach((key, k) => { if (key && row[key] === undefined) row[key] = cellText(cells[k] ?? '') })
    items.push({
      itemNo: row.itemNo || null,
      name: row.name || '',
      description: row.description || null,
      acceptanceCriteria: row.acceptanceCriteria || null,
      priority: normalizePriority(row.priority),
      priorityRaw: row.priority || null,
      line: j + 1
    })
  }
  return items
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
export const PLAN_EDITABLE_STATUSES = ['DRAFT', 'REJECTED', 'APPROVED']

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
    return `v${a.docVersion} ${a.operatorName} ${ACTION_LABELS[a.action] || a.action}（${fmt(a.decidedAt)}）${c}`
  }).join(' → ')
}

/**
 * 导出 Markdown: 正文 + 功能清单表格(系统当前功能) + 审批轨迹一行 + 评论摘要
 * functions: [{itemNo, name, description, acceptanceCriteria(文本), priority, status}]
 * comments: [{anchorType, anchorRef, authorName, body, createdAt, resolvedAt}]
 */
export function buildExportMarkdown(doc, { functions, approvals, comments }) {
  const out = []
  out.push(`<!-- ${doc.docNo || ''} v${doc.version} · ${STATUS_LABELS[doc.status] || doc.status} · 导出于 ${fmt(new Date())} -->`)
  out.push('')
  out.push((doc.contentMd || `# ${doc.title}\n\n（原件为 ${doc.docType}，无可导出的正文）`).trimEnd())
  out.push('', '---', '', '## 附：功能清单（系统确认）', '')
  if (functions.length) {
    out.push('| 编号 | 功能名称 | 说明 | 验收标准 | 优先级 | 状态 |', '|---|---|---|---|---|---|')
    for (const f of functions) {
      out.push(`| ${mdCell(f.itemNo)} | ${mdCell(f.name)} | ${mdCell(f.description)} | ${mdCell(f.acceptanceCriteria)} | ${mdCell(f.priority)} | ${mdCell(f.status)} |`)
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
