// 0.8.0 需求文档校验(services/reqdocValidation.js)纯逻辑: 不连库
// 规则: 拒绝 = 文件类型 / 超 10MB / 空(只有标题或图片) / 0 功能 / 同名; 建议 = 缺验收 / 缺编号 / 少于 3 条 / 名称重复; 严格模式下建议也拒绝
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  checkFileMeta, contentChecks, decide, duplicateIssue, bodyText, itemWarnings, rejectionError,
  RULES, BLOCK_CODES, WARN_CODES, SUGGESTIONS, REQDOC_MAX_BYTES, SPEC_PATH, TEMPLATE_PATH
} from '../../src/services/reqdocValidation.js'
import { ERR, parseFunctions } from '../../src/services/requirementDocs.js'

const FIVE = `# 装箱系统 需求文档

## 一、背景
现场靠手抄。

## 四、功能清单

| 编号 | 功能名称 | 说明 | 交互要求 | 验收标准 | 优先级 |
|---|---|---|---|---|---|
| F-01 | 装箱日报汇总 | 汇总 | 主管点「汇总」选区间，表格刷新 | 合计正确 | P0 |
| F-02 | 箱号扫码录入 | 扫码 | 工人扫码，列表顶部出现新行；重复箱号红字提示 | 1 秒内 | P0 |
| F-03 | 异常上报 | 拍照 | 点「上报」弹窗拍照，提交成功 toast | 5 分钟内 | P1 |
`
const PROSE = `# 仓库系统需求

## 一、背景
现场靠手抄。

## 二、我们想要的
希望能做一个日报汇总，还要能扫码录入，最好还能导出 Excel。

## 三、非功能需求

| 功能 | 要求 |
|---|---|
| 性能 | 1 秒 |
`
const TWO_COL = `# 两列表格

## 功能

| 功能名称 | 说明 |
|---|---|
| 日报汇总 | 按日 |
| 扫码录入 | 手持 |
| 日报导出 | Excel |
`

describe('reqdoc 校验规则', () => {
  test('规则清单: 5 条拒绝 + 5 条建议(0.8.1 + W_NO_INTERACTION), code 与 ERR 对得上, 每条拒绝都有三条建议', () => {
    assert.deepEqual(RULES.map(r => r.code), [...BLOCK_CODES, ...WARN_CODES])
    for (const r of RULES) assert.equal(r.level, r.code.startsWith('W_') ? 'WARN' : 'BLOCK')
    for (const c of BLOCK_CODES) {
      assert.equal(ERR[c].status, 422, c)
      assert.equal(ERR[c].error, c)
      assert.equal(SUGGESTIONS[c].length, 3, `${c} 三条建议`)
    }
    assert.equal(ERR.REQDOC_STRICT.status, 422)
    assert.deepEqual([...BLOCK_CODES, 'REQDOC_STRICT'].map(c => ERR[c].code), [8320, 8321, 8322, 8323, 8324, 8325])
  })

  test('文件: 只收 md / markdown / docx / pdf; > 10MB 拒绝, 正好 10MB 放行', () => {
    for (const n of ['a.md', 'a.MARKDOWN', 'b.docx', 'c.PDF']) assert.equal(checkFileMeta({ name: n, size: 1 }), null, n)
    const t = checkFileMeta({ name: '需求.doc', size: 1 })
    assert.equal(t.code, 'REQDOC_FILE_TYPE')
    assert.match(t.message, /「需求\.doc」是 \.doc 文件/)
    assert.equal(checkFileMeta({ name: 'noext', size: 1 }).code, 'REQDOC_FILE_TYPE')
    assert.equal(checkFileMeta({ name: 'a.md', size: REQDOC_MAX_BYTES }), null)
    const big = checkFileMeta({ name: 'a.md', size: 11 * 1024 * 1024 })
    assert.equal(big.code, 'REQDOC_FILE_TOO_LARGE')
    assert.equal(big.message, '文件 11.0 MB，超过 10 MB 上限')
  })

  test('① 六列表格(0.8.1 含交互要求) → 通过: 已识别 3 个功能, 来自「## 四、功能清单」', () => {
    const r = decide(contentChecks(FIVE))
    assert.equal(r.verdict, 'PASS')
    assert.equal(r.blocked, false)
    assert.equal(r.summary, '已识别 3 个功能，来自「## 四、功能清单」')
    assert.deepEqual(r.parse.names[0], { itemNo: 'F-01', name: '装箱日报汇总' })
    assert.equal(r.specUrl, SPEC_PATH)
    assert.equal(r.templateUrl, TEMPLATE_PATH)
  })

  test('② 空 / 只有标题 / 只有图片 → REQDOC_EMPTY, 文案说清是哪种', () => {
    const empty = decide(contentChecks(''))
    assert.equal(empty.blocking[0].code, 'REQDOC_EMPTY')
    assert.match(empty.summary, /文档是空的/)
    assert.match(decide(contentChecks('# 只有标题\n\n## 二级\n')).summary, /只有标题/)
    const img = decide(contentChecks('# 需求\n\n![a](a.png)\n<img src="b.png">\n'))
    assert.equal(img.blocking[0].code, 'REQDOC_EMPTY')
    assert.match(img.summary, /只有标题和 2 张图片/)
    assert.match(decide(contentChecks(null, { docType: 'PDF' })).summary, /扫描件/)
    assert.equal(bodyText('| a |\n|---|\n').empty, false)
  })

  test('③ 散文无表格 → REQDOC_NO_FUNCTIONS: 全部标题 + 每个标题跳过原因 + 表格为什么没用上 + 三条建议', () => {
    const r = decide(contentChecks(PROSE))
    assert.equal(r.verdict, 'REJECT')
    const b = r.blocking[0]
    assert.equal(b.code, 'REQDOC_NO_FUNCTIONS')
    assert.match(b.message, /文档里有 4 个标题、1 张表格/)
    assert.deepEqual(b.data.headings, ['# 仓库系统需求', '## 一、背景', '## 二、我们想要的', '## 三、非功能需求'])
    assert.deepEqual(b.data.skippedHeadings.map(h => [h.title, h.reason]), [
      ['# 仓库系统需求', 'DOC_TITLE'], ['## 一、背景', 'EXCLUDED'], ['## 二、我们想要的', 'NOT_MATCHED'], ['## 三、非功能需求', 'EXCLUDED']
    ])
    assert.ok(b.data.skippedHeadings.every(h => h.reasonText), '每个标题都有中文原因')
    assert.deepEqual(b.data.tables.map(t => [t.section, t.reason]), [['## 三、非功能需求', 'EXCLUDED']])
    assert.equal(b.suggestions.length, 3)
    assert.match(b.suggestions[0], /「功能」/)
    assert.match(b.suggestions[1], /编号 \| 功能名称 \| 说明 \| 交互要求 \| 验收标准 \| 优先级/)
    assert.match(b.suggestions[2], /模板/)
    // 表格缺名称列: 说得出「认不出功能名称列」
    const noName = decide(contentChecks('# x\n\n## 功能清单\n\n| 编号 | 优先级 |\n|---|---|\n| 1 | P0 |\n'))
    assert.equal(noName.blocking[0].data.tables[0].reason, 'NO_NAME_COLUMN')
    assert.equal(noName.blocking[0].data.skippedHeadings.find(h => h.title === '## 功能清单').reason, 'NO_TABLE')
  })

  test('④ 两列表格(无交互、无验收、无编号) → WARN: 恰好三条建议, 仍可提交', () => {
    const r = decide(contentChecks(TWO_COL))
    assert.equal(r.verdict, 'WARN')
    assert.equal(r.blocked, false)
    assert.deepEqual(r.warnings.map(w => w.code), ['W_NO_INTERACTION', 'W_NO_ACCEPTANCE', 'W_NO_ITEM_NO'])
    assert.equal(r.summary, '已识别 3 个功能，来自「## 功能」')
  })

  test('建议: 少于 3 条 / 名称重复(忽略空格大小写); 名称里带编号不算缺编号', () => {
    const w = itemWarnings([{ name: '日报', itemNo: 'F1', acceptanceCriteria: 'x', interaction: 'i' }, { name: ' 日 报', itemNo: 'F2', acceptanceCriteria: null, interaction: 'i' }])
    assert.deepEqual(w.map(x => x.code), ['W_FEW_ITEMS', 'W_DUP_NAMES'])
    assert.match(w[1].message, /「日报」×2/)
    assert.deepEqual(itemWarnings([]), [])
    const r = decide(contentChecks('# x\n\n## 功能\n\n| 功能名称 | 交互 | 验收标准 |\n|---|---|---|\n| F1 日报 | 点开 | a |\n| F2 扫码 | 扫码 | b |\n| F3 导出 | 点导出 | c |\n'))
    assert.equal(r.verdict, 'PASS', JSON.stringify(r.warnings))
  })

  test('严格模式: 有建议即拒绝(REQDOC_STRICT); 没建议照常通过', () => {
    const strict = decide({ ...contentChecks(TWO_COL), strict: true })
    assert.equal(strict.verdict, 'REJECT')
    assert.equal(strict.strict, true)
    assert.match(strict.summary, /严格校验已开启：下面 3 条建议要改完才能提交/)
    const e = rejectionError(strict)
    assert.equal(e.kind, 'REQDOC_STRICT')
    assert.equal(e.details.warnings.length, 3)
    assert.equal(decide({ ...contentChecks(FIVE), strict: true }).verdict, 'PASS')
    assert.equal(rejectionError(decide(contentChecks(PROSE))).kind, 'REQDOC_NO_FUNCTIONS')
  })

  test('同名: 给已有文档的编号 / 版本 / 状态 / 链接', () => {
    assert.equal(duplicateIssue(null), null)
    const d = duplicateIssue({ id: 42n, docNo: 'RD-0003', version: 1, status: 'APPROVED', title: '装箱一期' })
    assert.equal(d.code, 'REQDOC_DUPLICATE_TITLE')
    assert.equal(d.message, '本项目已有同名文档「装箱一期」（RD-0003 v1，已批准）')
    assert.deepEqual(d.data, { docId: '42', docNo: 'RD-0003', version: 1, status: 'APPROVED', title: '装箱一期', url: '/admin/requirement-docs/42' })
  })

  test('PDF 纯文字兜底(SP): 同一字母前缀的编号行 ≥2 才算; 单行「V1 xx」不误伤; 非 PDF 不走', () => {
    const txt = '装箱需求\n编号 功能名称 说明 验收标准 优先级\nF-01 日报汇总 按日期 合计正确 P0\nF-02 扫码 手持 P1\nV1 版本说明'
    const r = parseFunctions(txt, { plainText: true })
    assert.equal(r.strategy, 'SP')
    assert.deepEqual(r.items.map(i => [i.itemNo, i.name, i.priority]), [['F-01', '日报汇总', 'URGENT'], ['F-02', '扫码', 'HIGH']])
    assert.equal(r.items[0].description, '按日期 合计正确')
    assert.throws(() => parseFunctions(txt), e => e.kind === 'NO_FUNCTION_TABLE')
    assert.throws(() => parseFunctions('V1 版本说明\n正文', { plainText: true }), e => e.kind === 'NO_FUNCTION_TABLE')
    assert.equal(decide(contentChecks(txt, { docType: 'PDF' })).parse.strategy, 'SP')
  })
})
