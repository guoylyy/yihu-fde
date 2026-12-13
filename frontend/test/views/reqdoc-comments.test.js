// 0.7.0 P1-b2 需求文档行级评论: 锚点推算(选区 → SECTION / LINE, 功能行 → FUNCTION)、锚点展示、@ 解析、排序
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  headingsOf, sectionOfLine, plainOf, locateLine, anchorFromSelection, anchorFromFunction, anchorText, extractMentions, sortComments, squash
} from '../../src/views/admin/reqdocs/reqDocComments.js'

const MD = `# 装箱系统 需求文档 v1

## 一、背景
现场装箱靠**手抄**，月底对账要两天。

\`\`\`
## 代码块里的井号不算标题
\`\`\`

## 四、功能清单

| 优先级 | 编号 | 功能名称 | 验收标准 |
|---|---|---|---|
| P0 | F-01 | 装箱日报汇总 | 选区间后合计正确 |
| P1 | F-02 | 试搭通知单 PDF | 下载可打开 |

## 五、数据与接口影响
- 新增 [箱号表](http://x) 一张
- 现场装箱数据回写
`

test('标题: 跳过代码块; 行号从 1 起; 行所在段落', () => {
  assert.deepEqual(headingsOf(MD).map(h => [h.level, h.text, h.line]), [
    [1, '装箱系统 需求文档 v1', 1], [2, '一、背景', 3], [2, '四、功能清单', 10], [2, '五、数据与接口影响', 17]
  ])
  assert.equal(sectionOfLine(MD, 4), '一、背景')
  assert.equal(sectionOfLine(MD, 14), '四、功能清单')
  assert.equal(sectionOfLine(MD, 3), '一、背景', '标题行本身')
  assert.equal(sectionOfLine('正文\n# 标题', 1), '')
})

test('Markdown 行 → 可见文字', () => {
  assert.equal(plainOf('## 一、背景'), '一、背景')
  assert.equal(plainOf('现场装箱靠**手抄**，月底'), '现场装箱靠手抄，月底')
  assert.equal(plainOf('- 新增 [箱号表](http://x) 一张'), '新增 箱号表 一张')
  assert.equal(plainOf('| P0 | F-01 | 装箱日报汇总 |'), 'P0 F-01 装箱日报汇总')
})

test('选区 → 源文行号: 去掉强调 / 链接语法后能对上; 同字多处时段落内优先; 找不到 0', () => {
  assert.equal(locateLine(MD, '现场装箱靠手抄，月底对账要两天。'), 4)
  assert.equal(locateLine(MD, '试搭通知单 PDF'), 15)
  assert.equal(locateLine(MD, '箱号表 一张'), 18)
  // 「现场装箱」在第 4 行和第 19 行都有: 给了段落就落在该段落
  assert.equal(locateLine(MD, '现场装箱', '五、数据与接口影响'), 19)
  assert.equal(locateLine(MD, '现场装箱', '一、背景'), 4)
  // 跨段选择(第一段 + 下一段): 用第一段有字的内容定位
  assert.equal(locateLine(MD, '\n月底对账要两天。\n\n四、功能清单'), 4)
  assert.equal(locateLine(MD, '根本不存在的字'), 0)
  assert.equal(locateLine(MD, '   '), 0)
})

test('选区锚点: 选中标题 → SECTION; 正文 → LINE + 片段; 定位不到 → 退到所在段落 SECTION', () => {
  assert.deepEqual(anchorFromSelection({ md: MD, quote: '一、背景', section: '一、背景', onHeading: true }),
    { anchorType: 'SECTION', anchorRef: '一、背景', anchorQuote: '一、背景' })
  assert.deepEqual(anchorFromSelection({ md: MD, quote: '月底对账\n要两天', section: '一、背景' }),
    { anchorType: 'LINE', anchorRef: '4', anchorQuote: '月底对账 要两天' })
  assert.deepEqual(anchorFromSelection({ md: MD, quote: '渲染后才有的字', section: '四、功能清单' }),
    { anchorType: 'SECTION', anchorRef: '四、功能清单', anchorQuote: '渲染后才有的字' })
  assert.equal(anchorFromSelection({ md: '', quote: 'x', section: '', fallback: 'RD 标题' }).anchorRef, 'RD 标题')
  assert.equal(anchorFromSelection({ md: MD, quote: 'a'.repeat(900), section: '' }).anchorQuote.length, 500)
})

test('功能行锚点: 编号优先, 没编号用 #taskId', () => {
  assert.deepEqual(anchorFromFunction({ id: 9, itemNo: 'F-03', name: '箱号扫码录入' }), { anchorType: 'FUNCTION', anchorRef: 'F-03', anchorQuote: '箱号扫码录入' })
  assert.equal(anchorFromFunction({ id: 9, itemNo: null, name: 'x' }).anchorRef, '#9')
})

test('锚点展示: 段落 / 行(带所在段落) / 功能 / 整篇', () => {
  assert.deepEqual(anchorText({ anchorType: 'SECTION', anchorRef: '一、背景' }), { key: 'reqdoc.anchor_section', params: { s: '一、背景' } })
  assert.deepEqual(anchorText({ anchorType: 'LINE', anchorRef: '15' }, MD), { key: 'reqdoc.anchor_line_in', params: { n: '15', s: '四、功能清单' } })
  assert.deepEqual(anchorText({ anchorType: 'LINE', anchorRef: '1' }, '正文'), { key: 'reqdoc.anchor_line', params: { n: '1' } })
  assert.deepEqual(anchorText({ anchorType: 'FUNCTION', anchorRef: 'F-02' }), { key: 'reqdoc.anchor_function', params: { no: 'F-02' } })
  assert.equal(anchorText({ anchorType: 'DOC' }).key, 'reqdoc.anchor_doc')
})

test('@ 解析: 只认团队名单; 长名字先匹配, 「张三」不误中「张三丰」; 去重', () => {
  const team = [{ userId: '1', name: '张三' }, { userId: '2', name: '张三丰' }, { userId: '3', name: 'Sam Chen' }]
  assert.deepEqual(extractMentions('@张三丰 看下', team), ['2'])
  assert.deepEqual(extractMentions('@张三 @张三丰 @Sam Chen @路人 @张三', team).sort(), ['1', '2', '3'])
  assert.deepEqual(extractMentions('没有提及', team), [])
  assert.deepEqual(extractMentions('@张三', []), [])
})

test('评论按时间正序, 同时间按 id', () => {
  const t = '2026-12-12T10:00:00Z'
  assert.deepEqual(sortComments([{ id: 3, createdAt: '2026-12-12T11:00:00Z' }, { id: 2, createdAt: t }, { id: 1, createdAt: t }]).map(c => c.id), [1, 2, 3])
  assert.equal(squash('  a \n b  '), 'a b')
})
