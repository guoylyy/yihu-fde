// 0.7.0 P1-a 需求文档纯逻辑: 功能清单表格解析 / 状态机 / 优先级 / docx 转换 / 导出(不连库)
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  extractFunctions, nextStatus, TRANSITIONS, DOC_STATUSES, normalizePriority, splitRow, DocError,
  acceptanceToJson, acceptanceToText, buildExportMarkdown, approvalTrailLine, formatDocNo, parseDocNo, completionRate
} from '../../src/services/requirementDocs.js'
import { htmlToMarkdown } from '../../src/services/docxMarkdown.js'

const DOC = `# 示例项目 需求文档 v1

## 一、背景
为什么做。

## 四、功能清单

| 编号 | 功能名称 | 说明 | 验收标准 | 优先级 |
|---|---|---|---|---|
| F-01 | 装箱日报汇总 | 按日期区间汇总各工段完成箱数 | 选区间后合计正确<br>导出一致 | P0 |
|  |  |  |  |  |
| F-02 | 试搭通知单 PDF | 按现场模板生成 | 下载可打开 | 高 |
|---|---|---|---|---|
| F-03 | 管道\\|阀门清单 | 含竖线 | 竖线不拆列 | P2 |

## 五、数据与接口影响

| 编号 | 功能名称 |
|---|---|
| X-1 | 不该算进来 |
`

describe('extractFunctions: 第四节表格 → 功能草稿', () => {
  test('草稿数 = 数据行数(空行、多余分隔行不算), 下一章节的表不算', () => {
    const items = extractFunctions(DOC)
    assert.equal(items.length, 3)
    assert.deepEqual(items.map(i => i.itemNo), ['F-01', 'F-02', 'F-03'])
  })

  test('字段按表头映射; <br> 转换行; \\| 不拆列; 行号指向原文', () => {
    const [a, b, c] = extractFunctions(DOC)
    assert.equal(a.name, '装箱日报汇总')
    assert.equal(a.description, '按日期区间汇总各工段完成箱数')
    assert.equal(a.acceptanceCriteria, '选区间后合计正确\n导出一致')
    assert.equal(a.priority, 'URGENT')
    assert.equal(a.priorityRaw, 'P0')
    assert.equal(b.priority, 'HIGH')
    assert.equal(c.name, '管道|阀门清单')
    const lines = DOC.split('\n')
    assert.ok(lines[a.line - 1].includes('F-01'))
    assert.ok(lines[c.line - 1].includes('F-03'))
  })

  test('表头顺序可变、列可缺', () => {
    const md = `## 4. 功能清单\n\n| 优先级 | 功能名称 | 编号 |\n|:--|:-:|--:|\n| 低 | 甲 | A1 |\n| | 乙 | A2 |\n`
    const items = extractFunctions(md)
    assert.equal(items.length, 2)
    assert.deepEqual(items[0], { itemNo: 'A1', name: '甲', description: null, acceptanceCriteria: null, priority: 'LOW', priorityRaw: '低', line: 5 })
    assert.equal(items[1].priority, 'MEDIUM')
  })

  test('没有功能清单章节 → NO_FUNCTION_TABLE', () => {
    assert.throws(() => extractFunctions('# 标题\n\n## 一、背景\n\n| 编号 | 功能名称 |\n|---|---|\n| 1 | x |\n'),
      e => e instanceof DocError && e.kind === 'NO_FUNCTION_TABLE')
    assert.throws(() => extractFunctions(''), e => e.kind === 'NO_FUNCTION_TABLE')
    assert.throws(() => extractFunctions(null), e => e.kind === 'NO_FUNCTION_TABLE')
  })

  test('有章节但没有表格 / 表头没有「功能名称」 → NO_FUNCTION_TABLE', () => {
    assert.throws(() => extractFunctions('## 四、功能清单\n\n待补\n\n## 五、其他\n'), e => e.kind === 'NO_FUNCTION_TABLE')
    assert.throws(() => extractFunctions('## 四、功能清单\n\n| 编号 | 备注 |\n|---|---|\n| 1 | x |\n'), e => e.kind === 'NO_FUNCTION_TABLE')
  })

  test('围栏代码块里的「## 四、功能清单」不算章节', () => {
    const md = '# x\n\n```\n## 四、功能清单\n| 编号 | 功能名称 |\n|---|---|\n| 1 | a |\n```\n'
    assert.throws(() => extractFunctions(md), e => e.kind === 'NO_FUNCTION_TABLE')
  })

  test('表头 + 分隔行但没有数据行 → 空数组', () => {
    assert.deepEqual(extractFunctions('## 四、功能清单\n\n| 编号 | 功能名称 |\n|---|---|\n'), [])
  })

  test('子标题(###)不截断章节, 同级标题截断', () => {
    const md = '## 四、功能清单\n\n### 4.1 说明\n\n| 编号 | 功能名称 |\n|---|---|\n| 1 | a |\n| 2 | b |\n\n## 五、其他\n'
    assert.equal(extractFunctions(md).length, 2)
  })

  test('splitRow 去首尾竖线', () => {
    assert.deepEqual(splitRow('| a | b |'), ['a', 'b'])
    assert.deepEqual(splitRow('a | b'), ['a', 'b'])
    assert.deepEqual(splitRow('| a \\| b | c |'), ['a | b', 'c'])
  })
})

describe('状态机: 只允许五条迁移', () => {
  test('全组合里恰好 5 条合法', () => {
    const ok = []
    for (const action of Object.keys(TRANSITIONS)) {
      for (const from of DOC_STATUSES) {
        const to = nextStatus(action, from)
        if (to) ok.push(`${from}-${action}->${to}`)
      }
    }
    assert.deepEqual(ok.sort(), [
      'DRAFT-SUBMIT->PENDING_REVIEW',
      'PENDING_REVIEW-APPROVE->APPROVED',
      'PENDING_REVIEW-REJECT->REJECTED',
      'PENDING_REVIEW-REVOKE->DRAFT',
      'REJECTED-SUBMIT->PENDING_REVIEW'
    ].sort())
  })

  test('LEGACY 不能走任何迁移; 未知动作返回 null', () => {
    for (const a of Object.keys(TRANSITIONS)) assert.equal(nextStatus(a, 'LEGACY'), null)
    assert.equal(nextStatus('DELETE', 'DRAFT'), null)
  })
})

describe('其他纯函数', () => {
  test('优先级映射', () => {
    assert.equal(normalizePriority('P0'), 'URGENT')
    assert.equal(normalizePriority('p1'), 'HIGH')
    assert.equal(normalizePriority('中'), 'MEDIUM')
    assert.equal(normalizePriority('低'), 'LOW')
    assert.equal(normalizePriority('HIGH'), 'HIGH')
    assert.equal(normalizePriority(''), 'MEDIUM')
    assert.equal(normalizePriority('看情况'), 'MEDIUM')
  })

  test('docNo 编号', () => {
    assert.equal(formatDocNo(1), 'RD-0001')
    assert.equal(formatDocNo(12345), 'RD-12345')
    assert.equal(parseDocNo('RD-0042'), 42)
    assert.equal(parseDocNo(null), 0)
  })

  test('验收标准文本 ↔ Json', () => {
    const j = acceptanceToJson('甲\n\n乙')
    assert.deepEqual(j, [{ acNo: 'AC-1', text: '甲' }, { acNo: 'AC-2', text: '乙' }])
    assert.equal(acceptanceToText(j), '甲\n乙')
    assert.equal(acceptanceToJson(''), null)
    assert.equal(acceptanceToText(null), null)
  })

  test('完成率', () => {
    assert.equal(completionRate([]), 0)
    assert.equal(completionRate([{ status: 'DONE' }, { status: 'VERIFIED' }, { status: 'TODO' }]), 67)
  })

  test('docx HTML → Markdown: 标题 / 段落 / 列表 / 表格(首行作表头, 单元格竖线转义)', () => {
    const md = htmlToMarkdown('<h1>标题</h1><p>正文 <strong>粗</strong></p><ul><li>一<ul><li>一.一</li></ul></li></ul><h2>四、功能清单</h2><table><tr><td><p>编号</p></td><td><p>功能名称</p></td></tr><tr><td><p>1</p></td><td><p>a|b</p><p>第二段</p></td></tr></table>')
    assert.equal(md, '# 标题\n\n正文 **粗**\n\n- 一\n  - 一.一\n\n## 四、功能清单\n\n| 编号 | 功能名称 |\n|---|---|\n| 1 | a\\|b<br>第二段 |\n')
    assert.equal(extractFunctions(md)[0].name, 'a|b\n第二段')
  })

  test('导出: 正文 + 功能表 + 审批轨迹一行 + 评论摘要', () => {
    const doc = { docNo: 'RD-0001', version: 1, status: 'APPROVED', title: 't', docType: 'MD', contentMd: '# t\n\n正文' }
    const approvals = [
      { docVersion: 1, action: 'SUBMIT', operatorName: '张三', decidedAt: new Date('2026-12-13T02:00:00Z'), comment: null },
      { docVersion: 1, action: 'APPROVE', operatorName: '李四', decidedAt: new Date('2026-12-13T03:00:00Z'), comment: '可以' }
    ]
    const md = buildExportMarkdown(doc, {
      functions: [{ itemNo: 'F-1', name: 'a|b', description: null, acceptanceCriteria: 'x\ny', priority: 'HIGH', status: 'DONE' }],
      approvals,
      comments: [
        { anchorType: 'DOC', authorName: '王五', body: '已改', createdAt: new Date(), resolvedAt: new Date() },
        { anchorType: 'LINE', anchorRef: '12', authorName: '赵六', body: '这行再想想', createdAt: new Date(), resolvedAt: null }
      ]
    })
    assert.ok(md.includes('# t\n\n正文'))
    assert.ok(md.includes('| F-1 | a\\|b |  | x<br>y | HIGH | DONE |'))
    assert.ok(md.includes('完成率：100%（1/1）'))
    assert.ok(md.includes('v1 张三 提交（2026-12-13 10:00） → v1 李四 批准（2026-12-13 11:00）：「可以」'))
    assert.ok(md.includes('共 2 条，已解决 1 条，未解决 1 条。'))
    assert.ok(md.includes('［LINE 12］赵六'))
    assert.equal(approvalTrailLine([]), '暂无审批记录')
  })
})
