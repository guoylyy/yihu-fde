// 0.7.0 P1-a 需求文档纯逻辑: 功能清单表格解析 / 状态机 / 优先级 / docx 转换 / 导出(不连库)
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  extractFunctions, parseFunctions, mapHeader, NO_FUNCTION_SUGGESTION, nextStatus, TRANSITIONS, DOC_STATUSES, normalizePriority, splitRow, DocError,
  acceptanceToJson, acceptanceToText, buildExportMarkdown, approvalTrailLine, formatDocNo, parseDocNo, completionRate,
  selfApproveBasis, selfApproveSummary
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
    assert.deepEqual(items[0], { itemNo: 'A1', name: '甲', description: null, interaction: null, acceptanceCriteria: null, priority: 'LOW', priorityRaw: '低', line: 5 })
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

// ---------------- 0.7.2 真实写法 fixtures(按 S1 → S2 → S3 → S4 → 422 依次尝试) ----------------
// ① 标准: 「## 四、功能清单」+ 五列表格
const FX1_STANDARD = `# 装箱系统 需求文档 v2

## 一、背景
现场靠纸质单汇总。

## 二、目标
| 指标 | 目标值 |
|---|---|
| 日报出数时间 | 早 9 点前 |

## 四、功能清单

| 编号 | 功能名称 | 说明 | 验收标准 | 优先级 |
|---|---|---|---|---|
| F-01 | 装箱日报汇总 | 按日期区间汇总 | 合计正确 | P0 |
| F-02 | 试搭通知单 | 按模板生成 PDF | 下载可打开 | P1 |
| F-03 | 异常上报 | 扫码上报 | 主管收到 | 中 |
| F-04 | 工段看板 | 大屏展示 | 与日报一致 | 低 |

## 五、数据与接口影响
无
`

// ② 同义: 「## 三、功能需求」+ 三列表格(序号 / 功能名称 / 描述)
const FX2_FUNC_REQ = `# 仓储升级需求说明书

## 一、项目背景
| 编号 | 功能名称 |
|---|---|
| X-1 | 背景里的表不能算 |

## 二、业务流程
入库 → 上架 → 出库。

## 三、功能需求

| 序号 | 功能名称 | 描述 |
|---|---|---|
| 1 | 入库扫码 | PDA 扫箱码入库 |
| 2 | 库位推荐 | 按品类推荐空库位 |
| 3 | 出库复核 | 出库前二次扫码 |

## 四、非功能需求
响应 < 1s。
`

// ③ 同义: 「## 二、功能描述」+ 表头只有「功能」「说明」, 没有验收列
const FX3_FUNC_DESC = `# 门店巡检小程序

## 一、目标
巡检留痕。

## 二、功能描述

| 功能 | 说明 |
| --- | --- |
| 巡检打卡 | 到店定位打卡 |
| 问题拍照 | 拍照并选问题类型 |
`

// ④ 无章节: 正文里直接一张表, 表头「序号 / 需求 / 备注」(标题不像功能章节)
const FX4_NO_SECTION = `# 质检系统 v1

客户口述整理如下，先按这张表做。

| 序号 | 需求 | 备注 |
|:-:|---|---|
| 1 | 来料抽检记录 | 按批次 |
| 2 | 不良品登记 | 带照片 |
| 3 | 质检日报 | 每天 18 点推送 |
| 4 | 供应商评分 | 月度 |

## 附：联系人
| 角色 | 姓名 |
|---|---|
| 客户 | 王工 |
`

// ⑤ 列表式: 「## 本期交付」下 5 条「- F1 xxx」, 没有表格
const FX5_LIST = `# 排产助手

## 一、背景
- 现在靠 Excel 排产
- 每天改三次

## 本期交付

- F1 订单导入：从 ERP 导出的 Excel 导入
- F2 产能日历
- F3 自动排产；按交期优先
- 【P0】F4 插单重排
- F5 排产结果导出 —— 导出给车间

## 不在范围
- F9 设备联网
`

// ⑥ 误伤防护: 「## 非功能需求」在前且有一张表, 「## 五、功能清单」在后 → 必须选后者
const FX6_GUARD = `# 报表平台需求文档

## 三、非功能需求

| 编号 | 需求 | 指标 |
|---|---|---|
| N-1 | 性能 | 1s 内出数 |
| N-2 | 可用性 | 99.9% |
| N-3 | 安全 | 等保二级 |

## 五、功能清单

| 编号 | 功能名称 | 优先级 |
|---|---|---|
| F-1 | 自定义报表 | 高 |
| F-2 | 定时推送 | 中 |
`

// ⑦ 都没有: 只有文字段落
const FX7_NOTHING = `# 会议纪要整理

## 一、背景
客户想做一个系统。

## 二、讨论
大家觉得先做报表。

### 2.1 待定
下周再聊。
`

describe('0.7.2 解析策略: 真实写法 fixtures', () => {
  test('① 标准「## 四、功能清单」+ 五列表格 → S1, 4 条, 五列都映射', () => {
    const r = parseFunctions(FX1_STANDARD)
    assert.equal(r.strategy, 'S1')
    assert.equal(r.sectionTitle, '## 四、功能清单')
    assert.deepEqual(r.tableHeader, ['编号', '功能名称', '说明', '验收标准', '优先级'])
    assert.equal(r.items.length, 4)
    assert.deepEqual(r.items.map(i => i.priority), ['URGENT', 'HIGH', 'MEDIUM', 'LOW'])
    assert.deepEqual(r.items[0], { itemNo: 'F-01', name: '装箱日报汇总', description: '按日期区间汇总', interaction: null, acceptanceCriteria: '合计正确', priority: 'URGENT', priorityRaw: 'P0', line: 15 })
    assert.ok(r.skippedHeadings.some(h => h.title === '## 一、背景' && h.reason === 'EXCLUDED'))
  })

  test('② 「## 三、功能需求」+ 三列表格 → S2; 背景里的表、文档标题里的「需求」都不算', () => {
    const r = parseFunctions(FX2_FUNC_REQ)
    assert.equal(r.strategy, 'S2')
    assert.equal(r.sectionTitle, '## 三、功能需求')
    assert.deepEqual(r.tableHeader, ['序号', '功能名称', '描述'])
    assert.deepEqual(r.items.map(i => [i.itemNo, i.name, i.description]), [
      ['1', '入库扫码', 'PDA 扫箱码入库'], ['2', '库位推荐', '按品类推荐空库位'], ['3', '出库复核', '出库前二次扫码']
    ])
    assert.ok(r.skippedHeadings.some(h => h.title === '## 四、非功能需求' && h.reason === 'EXCLUDED'))
  })

  test('③ 「## 二、功能描述」+ 表头只有「功能」「说明」 → S2, 缺验收列也能解析', () => {
    const r = parseFunctions(FX3_FUNC_DESC)
    assert.equal(r.strategy, 'S2')
    assert.equal(r.sectionTitle, '## 二、功能描述')
    assert.equal(r.items.length, 2)
    assert.deepEqual(r.items[0], { itemNo: null, name: '巡检打卡', description: '到店定位打卡', interaction: null, acceptanceCriteria: null, priority: 'MEDIUM', priorityRaw: null, line: 10 })
  })

  test('④ 无功能章节, 正文直接一张「序号/需求/备注」表 → S3, 取行数最多的那张', () => {
    const r = parseFunctions(FX4_NO_SECTION)
    assert.equal(r.strategy, 'S3')
    assert.equal(r.sectionTitle, '# 质检系统 v1')
    assert.deepEqual(r.tableHeader, ['序号', '需求', '备注'])
    assert.equal(r.items.length, 4)
    assert.deepEqual(r.items.map(i => i.name), ['来料抽检记录', '不良品登记', '质检日报', '供应商评分'])
    assert.equal(r.items[2].description, '每天 18 点推送')
    assert.equal(r.items[0].itemNo, '1')
  })

  test('⑤ 「## 本期交付」下 5 条「- F1 xxx」 → S4, 5 条; 编号取前缀, 名称取首句, 其余当说明; 不在范围的列表不算', () => {
    const r = parseFunctions(FX5_LIST)
    assert.equal(r.strategy, 'S4')
    assert.equal(r.sectionTitle, '## 本期交付')
    assert.deepEqual(r.tableHeader, [])
    assert.equal(r.items.length, 5)
    assert.deepEqual(r.items.map(i => [i.itemNo, i.name, i.description]), [
      ['F1', '订单导入', '从 ERP 导出的 Excel 导入'],
      ['F2', '产能日历', null],
      ['F3', '自动排产', '按交期优先'],
      ['F4', '插单重排', null],
      ['F5', '排产结果导出', '导出给车间']
    ])
    assert.equal(r.items[3].priority, 'URGENT')
    assert.equal(r.items[3].priorityRaw, 'P0')
    const lines = FX5_LIST.split('\n')
    assert.ok(lines[r.items[0].line - 1].includes('F1 订单导入'))
  })

  test('⑥ 「## 非功能需求」的表在前、「## 五、功能清单」在后 → 选后者(S1)', () => {
    const r = parseFunctions(FX6_GUARD)
    assert.equal(r.strategy, 'S1')
    assert.equal(r.sectionTitle, '## 五、功能清单')
    assert.deepEqual(r.items.map(i => i.itemNo), ['F-1', 'F-2'])
    assert.ok(r.skippedHeadings.some(h => h.title === '## 三、非功能需求' && h.reason === 'EXCLUDED'))
    // 就算没有功能清单章节, 非功能需求那张表也不能被 S2 / S3 捡走
    const noS1 = FX6_GUARD.slice(0, FX6_GUARD.indexOf('## 五、功能清单'))
    assert.throws(() => parseFunctions(noS1), e => e.kind === 'NO_FUNCTION_TABLE')
  })

  test('⑦ 都没有 → NO_FUNCTION_TABLE, details 带全部标题 + 跳过原因 + 建议文案', () => {
    let err
    try { parseFunctions(FX7_NOTHING) } catch (e) { err = e }
    assert.ok(err instanceof DocError)
    assert.equal(err.kind, 'NO_FUNCTION_TABLE')
    assert.ok(err.message.includes(NO_FUNCTION_SUGGESTION))
    assert.deepEqual(err.details.headings, ['# 会议纪要整理', '## 一、背景', '## 二、讨论', '### 2.1 待定'])
    assert.deepEqual(err.details.skippedHeadings, [
      { title: '# 会议纪要整理', line: 1, reason: 'DOC_TITLE' },
      { title: '## 一、背景', line: 3, reason: 'EXCLUDED' },
      { title: '## 二、讨论', line: 6, reason: 'NOT_MATCHED' },
      { title: '### 2.1 待定', line: 9, reason: 'NOT_MATCHED' }
    ])
    assert.equal(err.details.suggestion, '把功能写成一个表格（列：编号/名称/说明/交互要求/验收标准/优先级），或把标题改成含「功能」二字')
  })
})

describe('0.7.2 解析细节', () => {
  test('列映射宽容: 名称 / 编号/ID / No. / 判定标准 / 级别; 其余列忽略', () => {
    const md = '## 功能点\n\n| No. | 名称 | 内容 | 判定标准 | 级别 | 负责人 |\n|---|---|---|---|---|---|\n| A | 甲 | 做甲 | 甲能用 | P2 | 张三 |\n'
    const [a] = extractFunctions(md)
    assert.deepEqual(a, { itemNo: 'A', name: '甲', description: '做甲', interaction: null, acceptanceCriteria: '甲能用', priority: 'MEDIUM', priorityRaw: 'P2', line: 5 })
    assert.deepEqual(mapHeader(['编号/ID', '需求名称', '备注', '完成标准', '优先']), ['itemNo', 'name', 'description', 'acceptanceCriteria', 'priority'])
  })

  test('没有名称列时「描述」当名称(只有一列文本); 只有备注列不算功能表', () => {
    assert.deepEqual(mapHeader(['编号', '描述', '优先级']), ['itemNo', 'name', 'priority'])
    assert.deepEqual(mapHeader(['编号', '描述', '备注']), ['itemNo', 'name', 'description'])
    assert.equal(mapHeader(['编号', '备注']), null)
    assert.equal(mapHeader(['版本', '日期', '修改人']), null)
  })

  test('S2 关键词分档: 「功能」类标题优先于「需求概述」, 即便后者在前', () => {
    const md = '# t\n\n## 一、需求概述\n\n| 需求 | 说明 |\n|---|---|\n| 总览 | x |\n\n## 二、系统功能\n\n| 功能 | 说明 |\n|---|---|\n| 甲 | a |\n| 乙 | b |\n'
    const r = parseFunctions(md)
    assert.equal(r.strategy, 'S2')
    assert.equal(r.sectionTitle, '## 二、系统功能')
    assert.equal(r.items.length, 2)
  })

  test('S2 章节里 ### 非功能子章节的表跳过, 取同章节下一张', () => {
    const md = '## 三、功能需求\n\n### 3.1 非功能\n\n| 需求 | 指标 |\n|---|---|\n| 性能 | 1s |\n\n### 3.2 功能点\n\n| 功能 | 说明 |\n|---|---|\n| 甲 | a |\n'
    const r = parseFunctions(md)
    assert.equal(r.strategy, 'S2')
    assert.deepEqual(r.items.map(i => i.name), ['甲'])
  })

  test('S1 功能清单下第一张表没有名称列 → 往后找; 都没有再落到 S2 / S3', () => {
    const md = '## 四、功能清单\n\n| 编号 | 备注 |\n|---|---|\n| 1 | x |\n\n| 编号 | 功能名称 |\n|---|---|\n| 2 | y |\n'
    const r = parseFunctions(md)
    assert.equal(r.strategy, 'S1')
    assert.deepEqual(r.items.map(i => i.name), ['y'])
  })

  test('S4 列表前缀: 1) / 1、/ 【F1】/ 「名称」; 功能章节下的普通有序列表序号当编号', () => {
    const md = '## 交付内容\n\n1) 甲功能；说明甲\n2) 乙功能\n\n## 其他\n'
    assert.deepEqual(parseFunctions(md).items.map(i => [i.itemNo, i.name, i.description]), [['1', '甲功能', '说明甲'], ['2', '乙功能', null]])
    const md2 = '## 需求范围\n\n- 【F1】甲\n- 「乙 查询」：按日期查\n'
    assert.deepEqual(parseFunctions(md2).items.map(i => [i.itemNo, i.name, i.description]), [['F1', '甲', null], [null, '乙 查询', '按日期查']])
    const md3 = '## 二、功能\n\n1. 甲\n   - 子项不单算\n2. 乙\n'
    const r3 = parseFunctions(md3)
    assert.equal(r3.strategy, 'S4')
    assert.deepEqual(r3.items.map(i => [i.itemNo, i.name]), [['1', '甲'], ['2', '乙']])
  })

  test('S4 全文兜底只认每项都带前缀的列表; 普通无序列表不算', () => {
    assert.throws(() => parseFunctions('# t\n\n## 讨论\n\n- 先做报表\n- 再做看板\n'), e => e.kind === 'NO_FUNCTION_TABLE')
    const r = parseFunctions('# t\n\n## 讨论\n\n- F1 报表\n- F2 看板\n')
    assert.equal(r.strategy, 'S4')
    assert.equal(r.sectionTitle, '## 讨论')
    assert.equal(r.items.length, 2)
  })

  test('S3 只挑有数据行的表; 空表不算', () => {
    assert.throws(() => parseFunctions('正文\n\n| 功能 | 说明 |\n|---|---|\n'), e => e.kind === 'NO_FUNCTION_TABLE')
    const r = parseFunctions('正文\n\n| 功能 | 说明 |\n|---|---|\n| 甲 | a |\n')
    assert.equal(r.strategy, 'S3')
    assert.equal(r.sectionTitle, null)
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
    assert.ok(md.includes('| F-1 | a\\|b |  |  | x<br>y | HIGH | DONE |'))
    assert.ok(md.includes('完成率：100%（1/1）'))
    assert.ok(md.includes('v1 张三 提交（2026-12-13 10:00） → v1 李四 批准（2026-12-13 11:00）：「可以」'))
    assert.ok(md.includes('共 2 条，已解决 1 条，未解决 1 条。'))
    assert.ok(md.includes('［LINE 12］赵六'))
    assert.equal(approvalTrailLine([]), '暂无审批记录')
  })
})

describe('0.7.3 自批口径 selfApproveBasis', () => {
  test('ADMIN 可自批(不论是否项目负责人)', () => {
    assert.deepEqual(selfApproveBasis({ role: 'ADMIN', userId: 1n, managerId: 9n }), ['ADMIN'])
    assert.deepEqual(selfApproveBasis({ role: 'ADMIN', userId: 9n, managerId: 9n }), ['ADMIN', 'PROJECT_MANAGER'])
  })
  test('项目负责人 = project.managerId 指向本人(任意角色), id 字符串 / BigInt 混用也认', () => {
    assert.deepEqual(selfApproveBasis({ role: 'MANAGER', userId: '42', managerId: 42n }), ['PROJECT_MANAGER'])
    assert.deepEqual(selfApproveBasis({ role: 'FDE_ENGINEER', userId: 42n, managerId: '42' }), ['PROJECT_MANAGER'])
  })
  test('总经理: 角色码 GENERAL_MANAGER 或后台角色名「总经理」', () => {
    assert.deepEqual(selfApproveBasis({ role: 'GENERAL_MANAGER', userId: 1n, managerId: 2n }), ['GENERAL_MANAGER'])
    assert.deepEqual(selfApproveBasis({ role: 'GM_CUSTOM', roleName: ' 总经理 ', userId: 1n, managerId: 2n }), ['GENERAL_MANAGER'])
  })
  test('其余角色 / 非本项目负责人 / 项目无负责人 → 不能自批', () => {
    assert.deepEqual(selfApproveBasis({ role: 'MANAGER', roleName: '项目经理', userId: 1n, managerId: 2n }), [])
    assert.deepEqual(selfApproveBasis({ role: 'FDE_ENGINEER', userId: 1n, managerId: null }), [])
    assert.deepEqual(selfApproveBasis({ role: 'SALES', roleName: '商务', userId: 1n }), [])
    assert.deepEqual(selfApproveBasis(), [])
  })
  test('审计 summary 与导出轨迹标记', () => {
    assert.equal(selfApproveSummary(['ADMIN']), '自批（ADMIN）')
    assert.equal(selfApproveSummary(['ADMIN', 'PROJECT_MANAGER']), '自批（ADMIN / 项目负责人）')
    const at = new Date('2026-12-13T02:00:00Z')
    const line = approvalTrailLine([
      { docVersion: 1, operatorName: '王', action: 'SUBMIT', decidedAt: at, selfApproved: false },
      { docVersion: 1, operatorName: '王', action: 'APPROVE', decidedAt: at, selfApproved: true }
    ])
    assert.match(line, /王 提交（/)
    assert.match(line, /王 批准（自批）（/)
  })
})
