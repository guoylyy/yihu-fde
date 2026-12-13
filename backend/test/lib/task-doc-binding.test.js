// 0.7.4 功能 ↔ 需求文档: 原文定位 locateFunction / 列表筛选参数 docFilterWhere 的纯逻辑(不连库)
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { locateFunction, headingNumber } from '../../src/services/requirementDocs.js'
import { docFilterWhere } from '../../src/routes/fde/tasks.js'

const MD = [
  '# 装箱系统 需求文档 v1',
  '',
  '## 一、背景', '说明',
  '## 二、范围', '本期',
  '## 三、角色', '仓管',
  '## 四、功能清单',
  '',
  '| 优先级 | 编号 | 功能名称 | 验收标准 |',
  '|---|---|---|---|',
  '| P0 | F-01 | 装箱日报汇总 | 能看 |',
  '| P0 | F-02 | 试搭通知单 PDF | 能导 |',
  '| P1 | F-03 | 箱号扫码录入 | 能扫 |',
  '## 五、非功能需求',
  '| 编号 | 名称 |', '|---|---|', '| N-1 | 性能 |'
].join('\n')

describe('locateFunction: 功能 → 文档第几节第几条 + 原文那一行', () => {
  test('按编号: 第 4 节第 3 条, 行号与原文行', () => {
    const r = locateFunction(MD, { itemNo: 'F-03', title: '别的名字' })
    assert.deepEqual(r, { sectionTitle: '四、功能清单', sectionNo: '4', index: 3, line: 15, text: '| P1 | F-03 | 箱号扫码录入 | 能扫 |' })
  })
  test('没编号按名称找; 编号对不上也退到名称', () => {
    assert.equal(locateFunction(MD, { title: '试搭通知单 PDF' }).index, 2)
    assert.equal(locateFunction(MD, { itemNo: 'F-99', title: '装箱日报汇总' }).index, 1)
  })
  test('嵌套章节给层级序号; 没有文档标题时从第一个标题数起', () => {
    const md = '## 一、概述\n\n## 二、需求\n### 2.1 角色\nx\n### 2.2 功能清单\n| 编号 | 名称 |\n|--|--|\n| X1 | 甲 |\n| X2 | 乙 |'
    const r = locateFunction(md, { itemNo: 'X2' })
    assert.equal(r.sectionNo, '2.2')
    assert.equal(r.sectionTitle, '2.2 功能清单')
    assert.equal(r.index, 2)
  })
  test('标题自带编号优先(作者跳号时和读者看到的一致): 「四、」跟在「二、」后面仍是第 4 节', () => {
    const md = '# 装箱系统 需求文档 v1\n## 一、背景\n## 二、目标\n## 四、功能清单\n| 编号 | 名称 |\n|--|--|\n| F-01 | 甲 |\n## 五、数据\n'
    assert.equal(locateFunction(md, { itemNo: 'F-01' }).sectionNo, '4')
    const nested = '# T\n## 三、需求\n### 功能清单\n| 编号 | 名称 |\n|--|--|\n| F-01 | 甲 |\n'
    assert.equal(locateFunction(nested, { itemNo: 'F-01' }).sectionNo, '3.1', '父级用自带编号, 子级没编号按序号')
  })
  test('headingNumber: 中文数字 / 第X章 / 阿拉伯 / 多级; 认不出 null', () => {
    assert.equal(headingNumber('四、功能清单'), '4')
    assert.equal(headingNumber('十二、附录'), '12')
    assert.equal(headingNumber('二十、x'), '20')
    assert.equal(headingNumber('第三章 需求'), '3')
    assert.equal(headingNumber('4. 功能'), '4')
    assert.equal(headingNumber('4、功能'), '4')
    assert.equal(headingNumber('3.2 功能清单'), '3.2')
    assert.equal(headingNumber('功能清单'), null)
    assert.equal(headingNumber('一期需求'), null, '「一期」不是编号')
    assert.equal(headingNumber('2026 年计划'), null, '四位数年份不是编号')
  })
  test('列表写法同样能定位', () => {
    const md = '# T\n\n## 功能\n\n- F1 登录：账号密码\n- F2 退出：一键\n'
    const r = locateFunction(md, { itemNo: 'F2' })
    assert.equal(r.sectionNo, '1')
    assert.equal(r.text, '- F2 退出：一键')
  })
  test('找不到 / 解析不出 / 空正文 → null, 不抛', () => {
    assert.equal(locateFunction(MD, { itemNo: 'F-99', title: '没有' }), null)
    assert.equal(locateFunction('随便写点字', { itemNo: 'F-01' }), null)
    assert.equal(locateFunction(null, { itemNo: 'F-01' }), null)
    assert.equal(locateFunction(MD, {}), null)
  })
})

describe('docFilterWhere: requirementDocId 查询参数', () => {
  test('单值 / 逗号多值(去重) / none / 混合', () => {
    assert.deepEqual(docFilterWhere('408'), { requirementDocId: { in: [408n] } })
    assert.deepEqual(docFilterWhere('408, 527,408'), { requirementDocId: { in: [408n, 527n] } })
    assert.deepEqual(docFilterWhere('none'), { requirementDocId: null })
    assert.deepEqual(docFilterWhere('none,528'), { OR: [{ requirementDocId: null }, { requirementDocId: { in: [528n] } }] })
    assert.deepEqual(docFilterWhere(['408', '527']), { requirementDocId: { in: [408n, 527n] } })
  })
  test('空 / 非法值 → 不筛', () => {
    assert.equal(docFilterWhere(undefined), undefined)
    assert.equal(docFilterWhere(''), undefined)
    assert.equal(docFilterWhere('abc,-1'), undefined)
    assert.deepEqual(docFilterWhere('abc,12'), { requirementDocId: { in: [12n] } })
  })
})
