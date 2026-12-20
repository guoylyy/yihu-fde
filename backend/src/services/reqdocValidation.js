// 0.8.0 需求文档校验(服务端为准, 前端照着展示): 上传弹窗预检 / 新建 / 提交评审 三处共用 validateContent + decide。
// 老板 2026-12-13:「对于不符合要求的需求文档, 要加以提示, 甚至拒绝, 并且给比较明确的反馈」
//
// 结果形状 { verdict, blocking[], warnings[], strict, summary, parse }
//   verdict: PASS 通过 / WARN 有建议(仍可提交) / REJECT 拒绝(blocking 非空; 或严格模式下 warnings 非空)
//   每条 issue: { code, level: 'BLOCK'|'WARN', message, suggestions?: string[], data?: {} }
// 拒绝时接口回 422, error = 第一条 blocking 的 code(严格模式拦 warning 时为 REQDOC_STRICT), details = 整个结果
import { parseFunctions, DocError, STATUS_LABELS, interactionGaps, INTERACTION_HINT } from './requirementDocs.js'

export const REQDOC_MAX_MB = 10
export const REQDOC_MAX_BYTES = REQDOC_MAX_MB * 1024 * 1024
export const REQDOC_EXTS = ['md', 'markdown', 'docx', 'pdf']
export const MIN_ITEMS = 3
export const SPEC_PATH = '/admin/docs/reqdoc-spec'
export const TEMPLATE_PATH = '/docs/templates/reqdoc-template.md'
export const STRICT_SETTING = 'reqdoc.strictValidation'

export const BLOCK_CODES = ['REQDOC_FILE_TYPE', 'REQDOC_FILE_TOO_LARGE', 'REQDOC_EMPTY', 'REQDOC_NO_FUNCTIONS', 'REQDOC_DUPLICATE_TITLE']
export const WARN_CODES = ['W_NO_INTERACTION', 'W_NO_ACCEPTANCE', 'W_NO_ITEM_NO', 'W_FEW_ITEMS', 'W_DUP_NAMES']

/** 规则清单(规范页「校验规则」一节直接渲染这份; 改规则只改这里) */
export const RULES = [
  { code: 'REQDOC_FILE_TYPE', level: 'BLOCK', title: '文件类型不支持', when: '不是 .md / .docx / .pdf（老版 .doc、.wps、图片、压缩包都不收）' },
  { code: 'REQDOC_FILE_TOO_LARGE', level: 'BLOCK', title: '文件超过 10 MB', when: '文件大于 10 MB（通常是塞了大图）' },
  { code: 'REQDOC_EMPTY', level: 'BLOCK', title: '没有正文', when: '解析后没有文字：空文档、只有标题、全是图片或扫描件' },
  { code: 'REQDOC_NO_FUNCTIONS', level: 'BLOCK', title: '识别不出功能', when: '按「功能清单 → 同义标题 → 全文表格 → 列表」都找不到功能，0 个功能' },
  { code: 'REQDOC_DUPLICATE_TITLE', level: 'BLOCK', title: '同名文档已存在', when: '同一项目下已有同名、同版本的文档（已删除 / 已作废的不算）' },
  { code: 'W_NO_INTERACTION', level: 'WARN', title: '缺交互要求', when: '没有「交互要求」列，或有功能的交互要求是空的（生成功能时会 422 拦下，除非显式豁免）' },
  { code: 'W_NO_ACCEPTANCE', level: 'WARN', title: '没有验收标准', when: '所有功能都没写验收标准（没有「验收标准」列）' },
  { code: 'W_NO_ITEM_NO', level: 'WARN', title: '没有编号', when: '所有功能都没有编号（没有「编号」列，名称里也没带 F-01 这类前缀）' },
  { code: 'W_FEW_ITEMS', level: 'WARN', title: '功能少于 3 条', when: `只识别到 1–${MIN_ITEMS - 1} 个功能` },
  { code: 'W_DUP_NAMES', level: 'WARN', title: '功能名称重复', when: '有两个以上功能名称相同（忽略空格与大小写）' }
]

export const SUGGESTIONS = {
  REQDOC_FILE_TYPE: [
    '用 Word 另存为 .docx，或直接写成 .md 再上传',
    '老版 .doc / .wps / 图片 / 压缩包都不支持，先转换',
    '不确定怎么写：下载《需求文档规范》里的模板照着填'
  ],
  REQDOC_FILE_TOO_LARGE: [
    '压缩或删掉文档里的大图片（解析只看文字和表格）',
    '内容太多就拆成几份需求文档分别上传',
    '截图、原型图放知识库或附件，需求文档里只留文字和功能表格'
  ],
  REQDOC_EMPTY: [
    '确认上传的是带文字的文档，不是截图或扫描件',
    '扫描件先转成文字（OCR）或另存为 .docx 再上传',
    '下载《需求文档规范》里的模板，把功能清单表格填好再上传'
  ],
  REQDOC_NO_FUNCTIONS: [
    '把功能所在章节的标题改成带「功能」二字，例如「## 四、功能清单」',
    '把功能写成六列表格：编号 | 功能名称 | 说明 | 交互要求 | 验收标准 | 优先级（一行一个功能）',
    '直接下载《需求文档规范》里的模板，把内容搬进去'
  ],
  W_NO_INTERACTION: [
    '在功能清单表格「说明」后加一列「交互要求」，每行都填',
    `交互要求写清：${INTERACTION_HINT}（入口 · 页面或弹窗 · 字段与校验 · 状态与反馈 · 异常与空态 · 权限 · 桌面/手机）`,
    '只写「点击按钮保存」不算；详见《需求文档规范》→「交互要求怎么写」'
  ],
  REQDOC_DUPLICATE_TITLE: [
    '改一个能区分的标题（如加上「二期」「v2」或日期）',
    '要更新原文档：打开已有文档，草稿 / 已驳回的可以直接改内容',
    '原文档已批准且要作废：在原文档里申请作废后再上传'
  ]
}

export const HEADING_REASON_TEXT = {
  EXCLUDED: '标题含「非功能 / 不在范围 / 背景 / 术语 / 修订记录」，按约定不在这里找功能',
  NO_TABLE: '标题像功能章节，但下面没有能识别的表格或列表',
  NOT_MATCHED: '标题里没有「功能 / 需求 / 范围 / 交付」等关键词，没当成功能章节',
  DOC_TITLE: '这是文档标题'
}
export const TABLE_REASON_TEXT = {
  EXCLUDED: '表格在被排除的章节里（非功能 / 背景 / 术语…）',
  NO_NAME_COLUMN: '认不出「功能名称」列（表头要有 功能名称 / 名称 / 功能 / 需求 之一）',
  NO_ROWS: '表格没有数据行'
}

const issue = (code, message, extra = {}) => ({
  code, level: code.startsWith('W_') ? 'WARN' : 'BLOCK', message,
  ...(SUGGESTIONS[code] ? { suggestions: SUGGESTIONS[code] } : {}),
  ...extra
})

export const fileExt = name => (/\.([^.]+)$/.exec(String(name || ''))?.[1] || '').toLowerCase()

/** 文件层面(类型 / 大小): 返回 blocking issue 或 null */
export function checkFileMeta({ name, size }) {
  const ext = fileExt(name)
  if (!REQDOC_EXTS.includes(ext)) {
    return issue('REQDOC_FILE_TYPE', `「${name}」是 ${ext ? `.${ext}` : '无扩展名'} 文件，需求文档只收 .md / .docx / .pdf`, { data: { ext } })
  }
  if (size > REQDOC_MAX_BYTES) {
    const mb = (size / 1024 / 1024).toFixed(1)
    return issue('REQDOC_FILE_TOO_LARGE', `文件 ${mb} MB，超过 ${REQDOC_MAX_MB} MB 上限`, { data: { size, maxBytes: REQDOC_MAX_BYTES } })
  }
  return null
}

const IMG_RE = /!\[[^\]]*\]\([^)]*\)|<img\b[^>]*>/gi
/** 正文里除了标题和图片还有没有文字: { empty, images, headingOnly } */
export function bodyText(md) {
  const s = String(md || '')
  const images = (s.match(IMG_RE) || []).length
  const lines = s.replace(IMG_RE, ' ').replace(/<[^>]+>/g, ' ').split(/\r?\n/)
  const headings = lines.filter(l => /^\s{0,3}#{1,6}\s+\S/.test(l)).length
  const body = lines.filter(l => !/^\s{0,3}#{1,6}\s/.test(l)).join('\n')
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, ' ')   // 表格分隔行
  const empty = !/[\p{L}\p{N}]/u.test(body)
  return { empty, images, headings }
}

const nameKey = s => String(s || '').replace(/\s+/g, '').toLowerCase()

/** 由解析出的功能给出 warnings */
export function itemWarnings(items) {
  const out = []
  const n = items.length
  if (!n) return out
  // 0.8.1 交互要求: 整列没有 / 个别功能没写, 都在上传时提示(严格模式阻断), 生成功能时再 422
  const gaps = interactionGaps(items)
  if (gaps.length) {
    const list = gaps.slice(0, 10).map(g => `第 ${g.index} 条「${g.name}」`).join('、') + (gaps.length > 10 ? ` 等 ${gaps.length} 条` : '')
    const message = gaps.length === n
      ? `没有交互要求：${n} 个功能都没写交互要求（${INTERACTION_HINT}），建议加一列「交互要求」；不补的话生成功能时会被拦下`
      : `缺交互要求：${list}没写交互要求（${INTERACTION_HINT}）；不补的话生成功能时会被拦下`
    out.push(issue('W_NO_INTERACTION', message, { data: { missing: gaps, total: n, noColumn: gaps.length === n } }))
  }
  if (!items.some(i => i.acceptanceCriteria)) {
    out.push(issue('W_NO_ACCEPTANCE', `没有验收标准：${n} 个功能都没写「怎样算做完」，建议加一列「验收标准」`))
  }
  if (!items.some(i => i.itemNo)) {
    out.push(issue('W_NO_ITEM_NO', '没有编号：建议加一列「编号」（F-01、F-02…），评审、沟通、对账时好引用'))
  }
  if (n < MIN_ITEMS) {
    out.push(issue('W_FEW_ITEMS', `只识别到 ${n} 个功能（少于 ${MIN_ITEMS} 个）：如果还有别的功能，检查是否都写进了同一张功能表`, { data: { count: n } }))
  }
  const seen = new Map()
  for (const it of items) {
    const k = nameKey(it.name)
    if (!k) continue
    const e = seen.get(k) || { name: it.name, count: 0, lines: [] }
    e.count++
    e.lines.push(it.line)
    seen.set(k, e)
  }
  const dups = [...seen.values()].filter(e => e.count > 1)
  if (dups.length) {
    out.push(issue('W_DUP_NAMES', `功能名称重复：${dups.map(d => `「${d.name}」×${d.count}`).join('、')}，确认时会被当成不同的功能`, { data: { names: dups } }))
  }
  return out
}

/**
 * 正文层面: 空 → REQDOC_EMPTY; 解析不出功能 → REQDOC_NO_FUNCTIONS(带全部标题 + 跳过原因 + 表格为什么没用上 + 三条建议);
 * 能解析 → warnings。PDF 走纯文字兜底(plainText)
 */
export function contentChecks(md, { docType } = {}) {
  const blocking = []
  const text = bodyText(md)
  if (!String(md || '').trim() || text.empty) {
    const why = text.images
      ? `只有${text.headings ? '标题和' : ''} ${text.images} 张图片`
      : text.headings ? '只有标题' : '文档是空的'
    const pdfHint = docType === 'PDF' ? '（PDF 可能是扫描件，抽不出文字）' : ''
    blocking.push(issue('REQDOC_EMPTY', `解析后没有正文文字：${why}${pdfHint}，系统无法从中识别功能`, { data: { images: text.images, headings: text.headings } }))
    return { blocking, warnings: [], parse: null }
  }
  let r
  try {
    r = parseFunctions(md, { plainText: docType === 'PDF' })
  } catch (e) {
    if (!(e instanceof DocError) || e.kind !== 'NO_FUNCTION_TABLE') throw e
    const d = e.details || {}
    const skipped = (d.skippedHeadings || []).map(h => ({ ...h, reasonText: HEADING_REASON_TEXT[h.reason] || h.reason }))
    const tables = (d.tables || []).map(t => ({ ...t, reasonText: TABLE_REASON_TEXT[t.reason] || t.reason }))
    const parts = [`文档里有 ${skipped.length} 个标题`, tables.length ? `${tables.length} 张表格` : '没有表格']
    blocking.push(issue('REQDOC_NO_FUNCTIONS', `没有找到能拆成功能的表格或列表（${parts.join('、')}），0 个功能`, {
      data: { headings: d.headings || [], skippedHeadings: skipped, tables }
    }))
    return { blocking, warnings: [], parse: null }
  }
  const items = r.items
  return {
    blocking,
    warnings: itemWarnings(items),
    parse: {
      strategy: r.strategy, sectionTitle: r.sectionTitle, tableHeader: r.tableHeader, total: items.length,
      names: items.slice(0, 50).map(i => ({ itemNo: i.itemNo, name: i.name }))
    }
  }
}

/** 同名同版本: existing = 已查到的那份(未删除、未作废) */
export function duplicateIssue(existing) {
  if (!existing) return null
  const status = STATUS_LABELS[existing.status] || existing.status
  return issue('REQDOC_DUPLICATE_TITLE', `本项目已有同名文档「${existing.title}」（${existing.docNo} v${existing.version}，${status}）`, {
    data: { docId: String(existing.id), docNo: existing.docNo, version: existing.version, status: existing.status, title: existing.title, url: `/admin/requirement-docs/${existing.id}` }
  })
}

/** 合成结果: 严格模式下 warning 也算拒绝 */
export function decide({ blocking = [], warnings = [], parse = null, strict = false } = {}) {
  const verdict = blocking.length ? 'REJECT' : warnings.length ? (strict ? 'REJECT' : 'WARN') : 'PASS'
  const summary = verdict === 'PASS' || verdict === 'WARN'
    ? (parse?.sectionTitle ? `已识别 ${parse.total} 个功能，来自「${parse.sectionTitle}」` : `已识别 ${parse?.total ?? 0} 个功能`)
    : blocking.length ? blocking[0].message
      : `需求文档严格校验已开启：下面 ${warnings.length} 条建议要改完才能提交`
  return { verdict, blocked: verdict === 'REJECT', strict: !!strict, blocking, warnings, parse, summary, specUrl: SPEC_PATH, templateUrl: TEMPLATE_PATH }
}

/** 拒绝结果 → DocError(422) */
export function rejectionError(result) {
  const kind = result.blocking[0]?.code || 'REQDOC_STRICT'
  return new DocError(kind, result.summary, null, result)
}
