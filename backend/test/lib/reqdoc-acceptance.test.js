// 0.8.7 需求文档验收清单(纯逻辑): 排序 / 数据组装 / 签字件白名单 / 权限 / xlsx 版式 / html 转义与打印 CSS
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import {
  sortChecklistTasks, buildChecklist, infoLines, checkAcceptanceMeta, canAccept, canUploadAcceptance, acceptanceWritable,
  renderChecklistXlsx, renderChecklistHtml, wrappedLines, checklistFilename, acceptanceView,
  CHECKLIST_HEADERS, EMPTY_FUNCTIONS, RESULT_BOXES, BLANK, ACCEPTANCE_MAX_BYTES,
  ACCEPTANCE_VIDEO_MAX_BYTES, ACCEPTANCE_EXTS, ACCEPTANCE_UPLOAD_MAX_BYTES, acceptanceMaxBytes, sniffAcceptance
} from '../../src/services/reqdocAcceptance.js'
import { mimeOf, dispositionOf, ATTACHMENT_EXTS, checkAttachmentMeta } from '../../src/services/reqdocAttachments.js'

const DOC = { docNo: 'RD-0007', title: '仓储一期', version: 2, proposedAt: new Date('2026-12-01'), startedAt: new Date('2026-12-02'), launchAt: new Date('2027-01-31') }
const task = (id, docItemNo, title, extra = {}) => ({ id, docItemNo, title, description: null, interactionRequirement: null, acceptanceCriteria: null, ...extra })

describe('0.8.7 验收清单纯逻辑', () => {
  test('sortChecklistTasks: 功能编号自然序(F-2 < F-10), 没编号的排后面, 同编号按创建序', () => {
    const out = sortChecklistTasks([task(5, null, 'e'), task(1, 'F-10', 'a'), task(2, 'F-2', 'b'), task(4, null, 'd'), task(3, 'F-2', 'c')])
    assert.deepEqual(out.map(t => t.id), [2, 3, 1, 4, 5])
  })

  test('buildChecklist: 抬头 / 信息行 / 明细(结果列放勾选框, 备注留空); 客户拿不到 → 横线', () => {
    const d = buildChecklist({
      doc: DOC, project: { code: 'P-01', name: '仓储项目' }, customerName: '甲公司', exporterName: '张三', now: new Date('2026-12-26T03:00:00Z'),
      tasks: [task(1, 'F-01', '入库', { description: '扫码入库', interactionRequirement: '点「入库」弹窗', acceptanceCriteria: [{ text: '入库后库存 +1' }, { text: '有日志' }] })]
    })
    assert.equal(d.title, '甲公司 · 仓储项目 需求验收清单')
    assert.equal(d.spanDays, 60)
    assert.equal(d.functionCount, 1)
    assert.equal(d.generatedOn, '2026-12-26')
    assert.deepEqual(d.rows[0], { seq: 1, itemNo: 'F-01', name: '入库', description: '扫码入库', interaction: '点「入库」弹窗', acceptance: '入库后库存 +1\n有日志', result: RESULT_BOXES, remark: '' })
    const lines = infoLines(d).join('\n')
    for (const s of ['RD-0007', '仓储一期', '2026-12-01', '2026-12-02', '2027-01-31', '跨度 60 天', '功能总数：1', '生成日期：2026-12-26', '导出人：张三']) assert.ok(lines.includes(s), s)
    const noCustomer = buildChecklist({ doc: { ...DOC, startedAt: null }, project: { name: '仓储项目' }, tasks: [] })
    assert.equal(noCustomer.title, `${BLANK} · 仓储项目 需求验收清单`)
    assert.equal(noCustomer.spanDays, null)
    assert.match(infoLines(noCustomer)[2], /开始时间：—/)
    assert.equal(checklistFilename(d, 'xlsx'), 'RD-0007-需求验收清单-仓储一期.xlsx')
  })

  test('checkAcceptanceMeta: pdf / jpg / png / docx / xlsx 放行; html / exe 拒收; 超 20MB 拒收', () => {
    for (const n of ['签字.pdf', 'a.JPG', 'b.jpeg', 'c.png', 'd.docx', 'e.xlsx']) assert.equal(checkAcceptanceMeta({ name: n }), null, n)
    assert.equal(checkAcceptanceMeta({ name: 'x.html' }).error, 'ATTACHMENT_TYPE')
    assert.equal(checkAcceptanceMeta({ name: 'x.exe' }).error, 'ATTACHMENT_TYPE')
    assert.equal(checkAcceptanceMeta({ name: 'x.pdf', size: ACCEPTANCE_MAX_BYTES }), null)
    assert.equal(checkAcceptanceMeta({ name: 'x.pdf', size: ACCEPTANCE_MAX_BYTES + 1 }).error, 'ATTACHMENT_TOO_LARGE')
  })

  test('0.8.22 视频: mp4 / mov / webm 放行(≤200MB), 文档 / 图片仍 ≤20MB; 视频看文件头; 辅助附件白名单不变', () => {
    assert.deepEqual(ACCEPTANCE_EXTS, ['pdf', 'jpg', 'jpeg', 'png', 'docx', 'xlsx', 'mp4', 'mov', 'webm'])
    assert.equal(ACCEPTANCE_VIDEO_MAX_BYTES, 200 * 1024 * 1024)
    assert.equal(ACCEPTANCE_UPLOAD_MAX_BYTES, ACCEPTANCE_VIDEO_MAX_BYTES)
    for (const n of ['验收录屏.mp4', 'b.MOV', 'c.webm']) {
      assert.equal(checkAcceptanceMeta({ name: n, size: ACCEPTANCE_VIDEO_MAX_BYTES }), null, n)
      assert.equal(acceptanceMaxBytes(n), ACCEPTANCE_VIDEO_MAX_BYTES)
    }
    const big = checkAcceptanceMeta({ name: '验收录屏.mp4', size: ACCEPTANCE_VIDEO_MAX_BYTES + 1 })
    assert.equal(big.error, 'ATTACHMENT_TOO_LARGE')
    assert.match(big.message, /视频单个上限 200\.0 MB/)
    assert.equal(checkAcceptanceMeta({ name: 'a.pdf', size: 25 * 1024 * 1024 }).error, 'ATTACHMENT_TOO_LARGE', 'pdf 仍是 20MB')
    assert.equal(acceptanceMaxBytes('a.png'), ACCEPTANCE_MAX_BYTES)
    assert.match(checkAcceptanceMeta({ name: 'x.avi' }).message, /mp4 \/ mov \/ webm/)

    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(8)])
    const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(14)])
    assert.equal(sniffAcceptance('a.mp4', mp4), null)
    assert.equal(sniffAcceptance('a.mov', mp4), null)
    assert.equal(sniffAcceptance('a.webm', webm), null)
    assert.equal(sniffAcceptance('a.mp4', exe).error, 'ATTACHMENT_TYPE')
    assert.equal(sniffAcceptance('a.pdf', exe), null, '非视频沿用 0.8.7 只看扩展名')

    assert.equal(mimeOf('a.mp4'), 'video/mp4')
    assert.equal(mimeOf('a.mov'), 'video/quicktime')
    assert.equal(mimeOf('a.webm'), 'video/webm')
    assert.equal(dispositionOf('a.mp4'), 'inline')
    assert.ok(!ATTACHMENT_EXTS.includes('mp4'), '辅助附件(FILE)白名单不加视频')
    assert.equal(checkAttachmentMeta({ name: 'a.mp4' }).error, 'ATTACHMENT_TYPE')
  })

  test('权限: 标记 = ADMIN / 本项目负责人; 上传另加有文档审批权的 PM; 作废 / 删除只读', () => {
    assert.equal(canAccept({ userId: 1n, role: 'ADMIN' }), true)
    assert.equal(canAccept({ userId: 2n, role: 'MANAGER', managerId: 2n }), true)
    assert.equal(canAccept({ userId: 3n, role: 'MANAGER', managerId: 2n }), false)
    assert.equal(canAccept({ userId: 4n, role: 'FDE_ENGINEER', managerId: 2n }), false)
    assert.equal(canUploadAcceptance({ userId: 3n, role: 'MANAGER', managerId: 2n, canManageDocs: true }), true)
    assert.equal(canUploadAcceptance({ userId: 4n, role: 'FDE_ENGINEER', managerId: 2n, canManageDocs: false }), false)
    assert.equal(canUploadAcceptance({ userId: null, role: 'ADMIN' }), false)
    assert.equal(acceptanceWritable({ status: 'APPROVED' }), true)
    assert.equal(acceptanceWritable({ status: 'VOIDED' }), false)
    assert.equal(acceptanceWritable({ status: 'APPROVED', deletedAt: new Date() }), false)
    const at = new Date()
    assert.deepEqual(acceptanceView({ acceptedAt: at, acceptedBy: 9n }, new Map([['9', '老板']])), { accepted: true, acceptedAt: at, acceptedBy: 9n, acceptedByName: '老板' })
    assert.equal(acceptanceView({}).accepted, false)
  })

  test('wrappedLines: 中文按 2 宽度, 换行符另起一行', () => {
    assert.equal(wrappedLines('', 10), 1)
    assert.equal(wrappedLines('abc', 10), 1)
    assert.equal(wrappedLines('一二三四五六七八九十', 11), 2)
    assert.equal(wrappedLines('a\nb\nc', 10), 3)
  })

  test('xlsx: A4 横向 / 1 页宽 / 表头行重复 / 页脚页码; 表头 8 列带底色; 0 功能一行提示; 结论与签字区', async () => {
    const d = buildChecklist({ doc: DOC, project: { name: '仓储项目' }, customerName: '甲公司', tasks: [], exporterName: '张三' })
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await renderChecklistXlsx(d))
    const ws = wb.worksheets[0]
    assert.equal(ws.pageSetup.orientation, 'landscape')
    assert.equal(ws.pageSetup.paperSize, 9)
    assert.equal(ws.pageSetup.fitToWidth, 1)
    assert.equal(ws.pageSetup.fitToHeight, 0)
    assert.match(ws.headerFooter.oddFooter, /&P/)
    assert.equal(ws.getCell('A1').value, '甲公司 · 仓储项目 需求验收清单')
    assert.equal(ws.getCell('A1').font.bold, true)
    let header = 0
    ws.eachRow((row, n) => { if (row.getCell(1).value === '序号') header = n })
    assert.ok(header > 0)
    assert.equal(ws.pageSetup.printTitlesRow, `${header}:${header}`)
    assert.deepEqual(CHECKLIST_HEADERS.map((_, i) => ws.getRow(header).getCell(i + 1).value), CHECKLIST_HEADERS)
    assert.equal(ws.getRow(header).getCell(1).fill.fgColor.argb, 'FFEDE9E3')
    assert.equal(ws.getRow(header + 1).getCell(1).value, EMPTY_FUNCTIONS)
    const all = []
    ws.eachRow(row => row.eachCell(c => all.push(String(c.value ?? ''))))
    const joined = all.join('\n')
    for (const s of ['验收结论', '有条件通过', '遗留问题', '甲方（客户）签字', '乙方（项目负责人）签字', '乙方盖章']) assert.ok(joined.includes(s), s)
  })

  test('html: @page A4 横向、打印按钮(带 nonce)、内容转义; 0 功能一行提示', () => {
    const d = buildChecklist({ doc: DOC, project: { name: '<b>项目</b>' }, tasks: [task(1, 'F-01', '<script>alert(1)</script>', { description: '第一行\n第二行' })] })
    const html = renderChecklistHtml(d, { nonce: 'abc123' })
    assert.match(html, /@page \{ size: A4 landscape; margin: 12mm; \}/)
    assert.match(html, /<script nonce="abc123">/)
    assert.match(html, /window\.print\(\)/)
    assert.match(html, /data-test="print"/)
    assert.ok(!html.includes('<script>alert(1)'), '功能名称转义')
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
    assert.ok(html.includes('&lt;b&gt;项目&lt;/b&gt;'))
    assert.ok(html.includes('第一行<br>第二行'))
    for (const h of CHECKLIST_HEADERS) assert.ok(html.includes(`<th>${h}</th>`), h)
    // 0.8.20 手机: 表格包在横向滚动框里(只在屏幕 ≤767 生效), 打印照旧整张表
    assert.match(html, /<div class="tbl">\n<table>/)
    assert.match(html, /@media screen and \(max-width: 767px\) \{[^@]*\.tbl \{ overflow-x: auto;[^@]*\.tbl table \{ min-width: 900px; \}/)
    const empty = renderChecklistHtml(buildChecklist({ doc: DOC, project: { name: 'x' }, tasks: [] }))
    assert.ok(empty.includes(EMPTY_FUNCTIONS))
    assert.ok(empty.includes('甲方（客户）签字'))
  })
})
