// 0.8.7 需求文档验收(老板 2026-12-25「每个需求文档自动生成一张公司的验收清单, 给客户和负责人签字, 上传回来当作本需求文档结束的验收材料」)
// 纯逻辑: 验收清单数据 → xlsx(打印 A4 横向) / html(浏览器打印 / 存 PDF); 签字件类型白名单; 谁能上传 / 标记验收。
// 路由在 routes/fde/reqdoc-acceptance.js; 签字件存 requirement_doc_attachment(kind=ACCEPTANCE), 与 0.8.2 辅助附件同表同目录
import ExcelJS from 'exceljs'
import { dayStr, daysBetween, cstToday, acceptanceToText } from './requirementDocs.js'
import { extOf, formatBytes, VIDEO_EXTS } from './reqdocAttachments.js'
import { sniffMatches } from './taskAcceptance.js'

export const ATTACHMENT_KINDS = ['FILE', 'ACCEPTANCE']

// ---------------- 签字件 ----------------
export const ACCEPTANCE_MAX_BYTES = 20 * 1024 * 1024        // 文档 / 图片 单文件 20 MB
export const ACCEPTANCE_VIDEO_MAX_BYTES = 200 * 1024 * 1024 // 0.8.22 视频 单文件 200 MB
export const ACCEPTANCE_UPLOAD_MAX_BYTES = ACCEPTANCE_VIDEO_MAX_BYTES // multer 上限取最大的, 具体按类型再判
export const ACCEPTANCE_MAX_COUNT = 10                      // 每份文档最多 10 份签字件(已删不算)
export const ACCEPTANCE_DOC_EXTS = ['pdf', 'jpg', 'jpeg', 'png', 'docx', 'xlsx']
export const ACCEPTANCE_VIDEO_EXTS = VIDEO_EXTS             // 0.8.22 mp4 / mov / webm(验收录屏 / 现场视频)
export const ACCEPTANCE_EXTS = [...ACCEPTANCE_DOC_EXTS, ...ACCEPTANCE_VIDEO_EXTS]

export const isAcceptanceVideo = name => ACCEPTANCE_VIDEO_EXTS.includes(extOf(name))
export const acceptanceMaxBytes = name => (isAcceptanceVideo(name) ? ACCEPTANCE_VIDEO_MAX_BYTES : ACCEPTANCE_MAX_BYTES)

/** 签字件类型 / 大小检查; 合格 null, 否则 { fileName, error, message } */
export function checkAcceptanceMeta({ name, size = 0 }) {
  const ext = extOf(name)
  if (!ACCEPTANCE_EXTS.includes(ext)) {
    return {
      fileName: name, error: 'ATTACHMENT_TYPE',
      message: `「${name}」的类型${ext ? ` .${ext} ` : ' '}不支持。验收材料只收 ${ACCEPTANCE_DOC_EXTS.join(' / ')}（扫描件 / 拍照 / 签好的 Word、Excel）或视频 ${ACCEPTANCE_VIDEO_EXTS.join(' / ')}`
    }
  }
  const max = acceptanceMaxBytes(name)
  if (size > max) {
    return {
      fileName: name, error: 'ATTACHMENT_TOO_LARGE',
      message: `「${name}」有 ${formatBytes(size)}，超过${isAcceptanceVideo(name) ? '视频' : '签字件'}单个上限 ${formatBytes(max)}`
    }
  }
  return null
}

/** 0.8.22 视频要看文件头(改了后缀的 exe / 文本不收); 其余类型沿用 0.8.7 只看扩展名。head = 文件开头 ≥16 字节 */
export function sniffAcceptance(name, head) {
  if (!isAcceptanceVideo(name) || sniffMatches(extOf(name), head)) return null
  return { fileName: name, error: 'ATTACHMENT_TYPE', message: `「${name}」的内容不是真正的视频（扩展名和文件内容对不上），不能作为验收材料` }
}

// ---------------- 权限 ----------------
const same = (a, b) => a != null && b != null && String(a) === String(b)

/** 标记 / 取消验收: 只有 ADMIN 与本项目负责人 */
export function canAccept({ userId, role, managerId } = {}) {
  if (userId == null) return false
  return role === 'ADMIN' || same(managerId, userId)
}

/** 上传签字件: ADMIN / 本项目负责人 / 有文档审批权(milestone.manage, 即 PM)且能看到这份文档的人 */
export function canUploadAcceptance({ userId, role, managerId, canManageDocs = false } = {}) {
  if (userId == null) return false
  return canAccept({ userId, role, managerId }) || !!canManageDocs
}

/** 已作废 / 已删的文档: 验收区只读 */
export const acceptanceWritable = doc => !!doc && !doc.deletedAt && doc.status !== 'VOIDED'

export function acceptanceView(doc, names = new Map()) {
  return {
    accepted: !!doc?.acceptedAt,
    acceptedAt: doc?.acceptedAt || null,
    acceptedBy: doc?.acceptedBy ?? null,
    acceptedByName: doc?.acceptedBy != null ? names.get(String(doc.acceptedBy)) || null : null
  }
}

// ---------------- 验收清单数据 ----------------
export const CHECKLIST_HEADERS = ['序号', '功能编号', '功能名称', '说明', '交互要求', '验收标准', '验收结果', '备注']
export const RESULT_BOXES = '□通过 □不通过'
export const CONCLUSION_LINE = '验收结论：□ 验收通过　　□ 有条件通过　　□ 不通过'
export const ISSUES_LABEL = '遗留问题：'
export const SIGN_A = '甲方（客户）签字：__________________　　日期：____________'
export const SIGN_B = '乙方（项目负责人）签字：__________________　　日期：____________　　（乙方盖章）'
export const EMPTY_FUNCTIONS = '（本需求文档尚未拆出功能）'
export const BLANK = '________________'

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

/** 按功能编号(自然序: F-2 < F-10)排, 没编号的排后面, 再按创建序(id) */
export function sortChecklistTasks(tasks = []) {
  return [...tasks].sort((a, b) => {
    const x = a.docItemNo ? String(a.docItemNo) : ''
    const y = b.docItemNo ? String(b.docItemNo) : ''
    if (x && !y) return -1
    if (!x && y) return 1
    return (x && y ? collator.compare(x, y) : 0) || (Number(a.id) - Number(b.id))
  })
}

const text = v => (v == null ? '' : String(v).replace(/\r\n?/g, '\n').trim())

/**
 * 组装验收清单数据(xlsx / html 共用):
 *   doc       requirement_doc 行; project {code, name}; customerName 拿不到传 null(抬头留横线)
 *   tasks     挂在该文档下、未删除的功能 task 行; exporterName 导出人; now 生成时间
 */
export function buildChecklist({ doc, project = {}, customerName = null, tasks = [], exporterName = '', brandName = '', now = new Date() }) {
  const startedAt = dayStr(doc.startedAt)
  const launchAt = dayStr(doc.launchAt)
  const rows = sortChecklistTasks(tasks).map((t, i) => ({
    seq: i + 1,
    itemNo: text(t.docItemNo),
    name: text(t.title),
    description: text(t.description),
    interaction: text(t.interactionRequirement),
    acceptance: text(acceptanceToText(t.acceptanceCriteria)),
    result: RESULT_BOXES,
    remark: ''
  }))
  const customer = text(customerName)
  const projectName = text(project.name)
  return {
    title: `${customer || BLANK} · ${projectName || BLANK} 需求验收清单`,
    customerName: customer || null,
    projectName, projectCode: text(project.code),
    brandName: text(brandName),
    docNo: doc.docNo || '', docTitle: text(doc.title), version: doc.version || 1,
    proposedAt: dayStr(doc.proposedAt), startedAt, launchAt,
    spanDays: daysBetween(startedAt, launchAt),
    functionCount: rows.length,
    generatedOn: cstToday(now),
    exporterName: text(exporterName),
    rows
  }
}

const dash = v => (v ? v : '—')
const spanText = d => (d.spanDays == null ? '' : `（跨度 ${d.spanDays} 天）`)

/** 信息区几行文字(xlsx 每行合并一整行; html 同文案) */
export function infoLines(d) {
  return [
    `客户：${d.customerName || BLANK}　　项目：${d.projectName || '—'}${d.projectCode ? `（${d.projectCode}）` : ''}`,
    `文档编号：${dash(d.docNo)}　　文档标题：${dash(d.docTitle)}　　版本：v${d.version}`,
    `提出时间：${dash(d.proposedAt)}　　开始时间：${dash(d.startedAt)}　　上线时间：${dash(d.launchAt)}${spanText(d)}`,
    `功能总数：${d.functionCount}　　生成日期：${d.generatedOn}　　导出人：${dash(d.exporterName)}`
  ]
}

export const checklistFilename = (d, ext) => `${d.docNo || 'RD'}-需求验收清单-${d.docTitle || '未命名'}`.replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 120) + `.${ext}`

// ---------------- xlsx ----------------
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const COL_WIDTHS = [6, 10, 18, 34, 34, 34, 15, 14]
const WRAP_COLS = [3, 4, 5, 6] // 0 基: 说明 / 交互 / 验收标准 + 功能名称
const thin = { style: 'thin', color: { argb: 'FF8A847A' } }
const BORDER = { top: thin, left: thin, bottom: thin, right: thin }
const FONT = 'Microsoft YaHei'

/** 估算一个格子换行后要几行(中文按 2 个宽度单位, 列宽单位 ≈ 1 个英文字符) */
export function wrappedLines(value, width) {
  const usable = Math.max(1, width - 1)
  return String(value || '').split('\n').reduce((sum, line) => {
    let w = 0
    for (const ch of line) w += /[\u0000-\u00ff]/.test(ch) ? 1 : 2
    return sum + Math.max(1, Math.ceil(w / usable))
  }, 0)
}

/** 验收清单 → xlsx Buffer(A4 横向, 缩放到 1 页宽, 表头行打印时每页重复, 页脚「第 x 页 共 y 页」) */
export async function renderChecklistXlsx(d) {
  const wb = new ExcelJS.Workbook()
  wb.creator = d.exporterName || 'FDE'
  wb.created = new Date()
  const ws = wb.addWorksheet('验收清单', {
    pageSetup: {
      paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      horizontalCentered: true,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.2, footer: 0.25 }
    },
    headerFooter: { oddFooter: '&C第 &P 页 共 &N 页', evenFooter: '&C第 &P 页 共 &N 页' },
    views: [{ showGridLines: false }]
  })
  ws.columns = COL_WIDTHS.map(width => ({ width }))
  const last = COL_WIDTHS.length
  const merged = (rowNo, value, { font = {}, align = {}, height } = {}) => {
    ws.mergeCells(rowNo, 1, rowNo, last)
    const c = ws.getCell(rowNo, 1)
    c.value = value
    c.font = { name: FONT, size: 10, ...font }
    c.alignment = { vertical: 'middle', wrapText: true, ...align }
    if (height) ws.getRow(rowNo).height = height
    return c
  }

  let r = 1
  merged(r++, d.title, { font: { size: 16, bold: true }, align: { horizontal: 'center' }, height: 30 })
  for (const line of infoLines(d)) merged(r++, line, { height: 18 })
  r++ // 空一行

  const headerRow = r
  const hr = ws.getRow(r++)
  hr.values = CHECKLIST_HEADERS
  hr.height = 22
  hr.eachCell(c => {
    c.font = { name: FONT, size: 10, bold: true }
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDE9E3' } }
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
    c.border = BORDER
  })

  if (!d.rows.length) {
    ws.mergeCells(r, 1, r, last)
    const c = ws.getCell(r, 1)
    c.value = EMPTY_FUNCTIONS
    c.font = { name: FONT, size: 10, color: { argb: 'FF8A847A' } }
    c.alignment = { vertical: 'middle', horizontal: 'center' }
    for (let i = 1; i <= last; i++) ws.getCell(r, i).border = BORDER
    ws.getRow(r++).height = 28
  }
  for (const x of d.rows) {
    const vals = [x.seq, x.itemNo, x.name, x.description, x.interaction, x.acceptance, x.result, x.remark]
    const row = ws.getRow(r++)
    row.values = vals
    row.eachCell({ includeEmpty: true }, (c, col) => {
      c.font = { name: FONT, size: 10 }
      c.border = BORDER
      c.alignment = { vertical: 'top', wrapText: true, horizontal: [1, 2, 7].includes(col) ? 'center' : 'left' }
    })
    const lines = Math.max(2, ...vals.map((v, i) => (WRAP_COLS.includes(i) || i === 2 ? wrappedLines(v, COL_WIDTHS[i]) : 1)))
    row.height = Math.min(409, 14 * lines + 6)
  }

  r++ // 空一行
  merged(r++, CONCLUSION_LINE, { font: { bold: true, size: 11 }, height: 24 })
  const issuesStart = r
  ws.mergeCells(r, 1, r + 2, last)
  const issues = ws.getCell(r, 1)
  issues.value = ISSUES_LABEL
  issues.font = { name: FONT, size: 10, bold: true }
  issues.alignment = { vertical: 'top', wrapText: true }
  for (let rr = r; rr <= r + 2; rr++) {
    ws.getRow(rr).height = 20
    for (let i = 1; i <= last; i++) ws.getCell(rr, i).border = BORDER
  }
  r = issuesStart + 3
  r++ // 空一行
  ws.mergeCells(r, 1, r, 4)
  ws.mergeCells(r, 5, r, last)
  for (const [col, v] of [[1, SIGN_A], [5, SIGN_B]]) {
    const c = ws.getCell(r, col)
    c.value = v
    c.font = { name: FONT, size: 11 }
    c.alignment = { vertical: 'bottom', wrapText: true }
  }
  ws.getRow(r).height = 40
  r++
  if (d.brandName) {
    ws.mergeCells(r, 5, r, last)
    const c = ws.getCell(r, 5)
    c.value = `乙方：${d.brandName}`
    c.font = { name: FONT, size: 9, color: { argb: 'FF8A847A' } }
  }

  ws.pageSetup.printTitlesRow = `${headerRow}:${headerRow}`
  ws.pageSetup.printArea = `A1:H${r}`
  return Buffer.from(await wb.xlsx.writeBuffer())
}

// ---------------- html(打印视图) ----------------
export const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
const cell = v => escapeHtml(v).replace(/\n/g, '<br>')
/** 签字行按「　　」切成不拆行的几段(「（乙方盖章）」不会断成两行) */
const signHtml = line => line.split('　　').map(part => `<span class="nb">${escapeHtml(part)}</span>`).join('　　')

/** 验收清单 → 独立 html 页面(无侧栏; @page A4 横向; 顶部「打印」按钮, 打印时隐藏)。nonce 给按钮那一小段脚本用(CSP) */
export function renderChecklistHtml(d, { nonce = '' } = {}) {
  const lines = infoLines(d)
  const body = d.rows.length
    ? d.rows.map(x => `<tr><td class="c">${x.seq}</td><td class="c">${cell(x.itemNo)}</td><td>${cell(x.name)}</td><td>${cell(x.description)}</td><td>${cell(x.interaction)}</td><td>${cell(x.acceptance)}</td><td class="c nowrap">${cell(x.result)}</td><td></td></tr>`).join('\n')
    : `<tr><td class="c muted" colspan="${CHECKLIST_HEADERS.length}">${escapeHtml(EMPTY_FUNCTIONS)}</td></tr>`
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(`${d.docNo} ${d.docTitle} 需求验收清单`)}</title>
<style>
@page { size: A4 landscape; margin: 12mm; }
* { box-sizing: border-box; }
body { margin: 0; padding: 16px; font: 12px/1.5 "PingFang SC", "Microsoft YaHei", "Hiragino Sans GB", sans-serif; color: #1c1917; background: #f5f3f0; }
.sheet { max-width: 277mm; margin: 0 auto; padding: 14mm 12mm; background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,.08); }
.toolbar { max-width: 277mm; margin: 0 auto 12px; display: flex; gap: 8px; align-items: center; }
.toolbar button { padding: 6px 16px; border: 1px solid #1c1917; border-radius: 6px; background: #1c1917; color: #fff; font: inherit; font-size: 13px; cursor: pointer; }
.toolbar span { color: #8a847a; font-size: 12px; }
h1 { margin: 0 0 10px; text-align: center; font-size: 20px; letter-spacing: 1px; }
.info { margin: 0 0 12px; padding: 0; list-style: none; }
.info li { padding: 1px 0; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
th, td { border: 1px solid #8a847a; padding: 5px 6px; vertical-align: top; word-break: break-word; }
th { background: #ede9e3; font-weight: 600; text-align: center; }
thead { display: table-header-group; }
tr { page-break-inside: avoid; break-inside: avoid; }
.c { text-align: center; }
.nowrap { white-space: nowrap; }
.muted { color: #8a847a; padding: 14px 6px; }
.conclusion { margin-top: 16px; font-weight: 600; font-size: 13px; }
.issues { margin-top: 8px; min-height: 64px; border: 1px solid #8a847a; padding: 6px; font-weight: 600; }
.signs { margin-top: 28px; display: flex; flex-wrap: wrap; gap: 12px 24px; font-size: 13px; break-inside: avoid; }
.signs > div { flex: 1 1 360px; }
.signs .nb { white-space: nowrap; }
.brand { margin-top: 4px; color: #8a847a; font-size: 11px; }
col.seq { width: 4.5%; } col.no { width: 7%; } col.name { width: 11.5%; } col.wide { width: 19%; } col.res { width: 12%; } col.rmk { width: 8%; }
/* 0.8.20 手机(屏幕 ≤767): 表格放进横向滚动框, 按 A4 横向的比例排(功能编号等不再一字一行); 打印不受影响, 仍是整张 8 列表格 */
@media screen and (max-width: 767px) {
  body { padding: 8px; }
  .sheet { padding: 16px 12px; }
  .tbl { overflow-x: auto; -webkit-overflow-scrolling: touch; }
  .tbl table { min-width: 900px; }
  .toolbar button { flex: none; min-height: 44px; }
}
@media print {
  body { padding: 0; background: #fff; }
  .sheet { max-width: none; padding: 0; box-shadow: none; }
  .toolbar { display: none; }
}
</style>
</head>
<body>
<div class="toolbar"><button type="button" id="print-btn" data-test="print">打印 / 存为 PDF</button><span>打印时选「A4 横向」，目标选「另存为 PDF」即可存 PDF</span></div>
<div class="sheet">
<h1>${escapeHtml(d.title)}</h1>
<ul class="info">${lines.map(l => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
<div class="tbl">
<table>
<colgroup><col class="seq"><col class="no"><col class="name"><col class="wide"><col class="wide"><col class="wide"><col class="res"><col class="rmk"></colgroup>
<thead><tr>${CHECKLIST_HEADERS.map(h => `<th>${h}</th>`).join('')}</tr></thead>
<tbody>
${body}
</tbody>
</table>
</div>
<div class="conclusion">${escapeHtml(CONCLUSION_LINE)}</div>
<div class="issues">${escapeHtml(ISSUES_LABEL)}</div>
<div class="signs"><div>${signHtml(SIGN_A)}</div><div>${signHtml(SIGN_B)}${d.brandName ? `<div class="brand">乙方：${escapeHtml(d.brandName)}</div>` : ''}</div></div>
</div>
<script${nonce ? ` nonce="${escapeHtml(nonce)}"` : ''}>document.getElementById('print-btn').addEventListener('click', function () { window.print() })</script>
</body>
</html>
`
}
