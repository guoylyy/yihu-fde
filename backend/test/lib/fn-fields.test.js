// 0.7.9 纯逻辑: 名称拆编号 / 功能小节并进说明与验收 / 认不出的列 / 无验收提示 / 回填配对与只填空 / 批量请求体 / 审计 diff / 候选人合并
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseFunctions, splitNameNo, headingCore, parseWarnings, matchFunctions, planBackfill, NO_ACCEPTANCE_HINT, locateFunction
} from '../../src/services/requirementDocs.js'
import { parseBulkBody, quickDiff, quickSnapshot } from '../../src/routes/fde/tasks.js'
import { matchPerson, mergeCandidates } from '../../src/services/assignable.js'

// RD-0001 同款: 对照表「功能 | 落在哪里 | 现有基础」, 每个功能另有「### Fn 名称」小节; 业务规则里有同名小节「### 优先级」
const RD = `# 健康生产需求文档

## 业务规则

### 优先级

- 订单带优先级标记。

## 功能需求

| 功能 | 落在哪里 | 现有基础 |
|---|---|---|
| F1 工作中心与标准周期 | 系统设置，新增一个分区 | 现有 11 道工序 |
| F2 优先级 | 订单管理 | 已有四档 |

### F1 工作中心与标准周期

- 维护工作中心清单：名称、顺序、负责人。

**交互需求**

- 每行一个工作中心，可拖动调整顺序。

**验收标准**

- ☐ 拖动后顺序保存
- ☐ 未归属的工序给出提示

### F2 优先级

- 沿用订单已有的优先级字段。
- 验收：修改后各看板即时更新

## 验收标准

- ☐ 全局验收, 不属于某一条功能
`

describe('0.7.9 解析: 名称拆编号 + 功能小节', () => {
  test('splitNameNo: F1 / F-02、/ REQ-3: 拆出; 纯中文 / 纯数字 / 只有编号 → null', () => {
    assert.deepEqual(splitNameNo('F1 工作中心与标准周期'), { itemNo: 'F1', name: '工作中心与标准周期' })
    assert.deepEqual(splitNameNo('F-02、装箱节点'), { itemNo: 'F-02', name: '装箱节点' })
    assert.deepEqual(splitNameNo('REQ-3：导出'), { itemNo: 'REQ-3', name: '导出' })
    assert.deepEqual(splitNameNo('F3自动倒排'), { itemNo: 'F3', name: '自动倒排' })
    assert.equal(splitNameNo('装箱节点'), null)
    assert.equal(splitNameNo('F1'), null)
    assert.equal(splitNameNo('PDF 导出'), null)
  })

  test('headingCore 去掉章节自带编号', () => {
    assert.equal(headingCore('4.1 F1 工作中心'), 'F1 工作中心')
    assert.equal(headingCore('四、功能清单'), '功能清单')
    assert.equal(headingCore('第三章 需求'), '需求')
    assert.equal(headingCore('（一）巡检'), '巡检')
    assert.equal(headingCore('F2 装箱节点'), 'F2 装箱节点')
  })

  test('RD-0001 写法: 编号从名称拆出; 说明 = 小节正文 + 「- 列名：值」; 小节里的验收块 / 行内「验收：」进验收', () => {
    const r = parseFunctions(RD)
    assert.equal(r.strategy, 'S2')
    assert.deepEqual(r.items.map(i => [i.itemNo, i.name, i.detailTitle]), [['F1', '工作中心与标准周期', 'F1 工作中心与标准周期'], ['F2', '优先级', 'F2 优先级']])
    const [f1, f2] = r.items
    // 0.8.1: 小节里的「**交互需求**」块进交互要求, 不再混在说明里
    assert.equal(f1.description, '- 维护工作中心清单：名称、顺序、负责人。\n\n- 落在哪里：系统设置，新增一个分区\n- 现有基础：现有 11 道工序')
    assert.equal(f1.interaction, '- 每行一个工作中心，可拖动调整顺序。')
    assert.equal(f1.acceptanceCriteria, '拖动后顺序保存\n未归属的工序给出提示')
    assert.equal(f2.interaction, null, 'F2 小节没写交互')
    assert.ok(!f2.description.includes('订单带优先级标记'), '编号小节「### F2 优先级」优先于同名的业务规则小节')
    assert.equal(f2.acceptanceCriteria, '修改后各看板即时更新')
    assert.ok(!f2.description.includes('全局验收'), '文末的全局验收标准不算进某一条')
    assert.deepEqual(r.warnings, [])
  })

  test('有说明列时其余列照旧忽略; 没有说明列时才收进说明', () => {
    const withDesc = parseFunctions('## 功能点\n\n| 名称 | 说明 | 负责人 |\n|---|---|---|\n| 甲 | 做甲 | 张三 |\n')
    assert.equal(withDesc.items[0].description, '做甲')
    const noDesc = parseFunctions('## 功能点\n\n| 名称 | 负责人 |\n|---|---|\n| 甲 | 张三 |\n')
    assert.equal(noDesc.items[0].description, '- 负责人：张三')
  })

  test('有编号列时名称不拆; 纯数字编号不去匹配小节(免得撞章节号)', () => {
    const r = parseFunctions('## 功能清单\n\n| 编号 | 名称 |\n|---|---|\n| 1 | F9 导出 |\n\n## 1 其他\n\n正文\n')
    assert.deepEqual([r.items[0].itemNo, r.items[0].name, r.items[0].detailTitle], ['1', 'F9 导出', undefined])
  })

  test('没有验收 → warnings 带 NO_ACCEPTANCE; 有一条就不提示; 空清单不提示', () => {
    assert.deepEqual(parseWarnings([{ acceptanceCriteria: null, interaction: 'i' }]), [{ code: 'NO_ACCEPTANCE', message: NO_ACCEPTANCE_HINT }])
    assert.deepEqual(parseWarnings([{ acceptanceCriteria: null, interaction: 'i' }, { acceptanceCriteria: 'x' }]), [])
    assert.deepEqual(parseWarnings([]), [])
    assert.equal(NO_ACCEPTANCE_HINT, '本文档没有验收标准列，建议补充')
  })
})

describe('0.7.9 回填: 配对 + 只填空', () => {
  const items = [
    { itemNo: 'F1', name: '工作中心与标准周期', description: 'd1', acceptanceCriteria: 'a1', priority: 'MEDIUM', priorityRaw: null },
    { itemNo: 'F2', name: '装箱节点', description: 'd2', acceptanceCriteria: null, priority: 'HIGH', priorityRaw: '高' },
    { itemNo: 'F3', name: '自动倒排', description: 'd3', acceptanceCriteria: null, priority: 'MEDIUM', priorityRaw: null }
  ]
  test('先按编号, 再按标题(= 名称 或 编号+名称); 一条只配一次; 配不上的分别列出', () => {
    const tasks = [
      { id: 1n, title: 'F1 工作中心与标准周期', docItemNo: null },
      { id: 2n, title: '随便改了名', docItemNo: 'F2' },
      { id: 3n, title: '自动倒排', docItemNo: null },
      { id: 4n, title: '手工加的', docItemNo: null }
    ]
    const m = matchFunctions(items, tasks)
    assert.deepEqual(m.pairs.map(p => [String(p.task.id), p.item.itemNo, p.by]), [['1', 'F1', 'title'], ['2', 'F2', 'itemNo'], ['3', 'F3', 'title']])
    assert.deepEqual(m.unmatchedTasks.map(t => String(t.id)), ['4'])
    assert.deepEqual(m.unmatchedItems, [])
  })

  test('只填空: 有值的说明 / 验收 / 编号不动; 编号被别的功能占了不写; 优先级只在默认「中」且文档明确时写', () => {
    const tasks = [
      { id: 1n, title: 'F1 工作中心与标准周期', description: null, acceptanceCriteria: null, docItemNo: null, sortOrder: 0, priority: 'MEDIUM' },
      { id: 2n, title: '装箱节点', description: '手工写的', acceptanceCriteria: [], docItemNo: null, sortOrder: 1, priority: 'MEDIUM' },
      { id: 3n, title: '自动倒排', description: '  ', acceptanceCriteria: null, docItemNo: null, sortOrder: 2, priority: 'LOW' },
      { id: 9n, title: '别的', description: null, acceptanceCriteria: null, docItemNo: 'F3', sortOrder: 3, priority: 'MEDIUM' }
    ]
    const plan = planBackfill(matchFunctions(items, tasks).pairs, tasks)
    const by = Object.fromEntries(plan.map(p => [String(p.taskId), p]))
    assert.deepEqual(by['1'].patch, { description: 'd1', acceptanceCriteria: [{ acNo: 'AC-1', text: 'a1' }], docItemNo: 'F1' })
    assert.deepEqual(by['2'].patch, { docItemNo: 'F2', priority: 'HIGH' }, '说明有值不覆盖; 验收为空数组但文档也没有; 优先级默认中 + 文档写了高')
    // 「别的」占着 F3 → 按编号先配给了它, 自动倒排(3) 没配上
    assert.equal(by['3'], undefined)
    assert.deepEqual(by['9'].patch, { description: 'd3' })
  })

  test('排序: 文档功能从没排过(全是 0)才按文档顺序写; 已排过不动; 第二遍全空 → 幂等', () => {
    const fresh = [
      { id: 1n, title: '工作中心与标准周期', description: null, acceptanceCriteria: null, docItemNo: null, sortOrder: 0, priority: 'MEDIUM' },
      { id: 2n, title: '装箱节点', description: null, acceptanceCriteria: null, docItemNo: null, sortOrder: 0, priority: 'MEDIUM' }
    ]
    const p1 = planBackfill(matchFunctions(items, fresh).pairs, fresh)
    assert.deepEqual(p1.map(p => p.patch.sortOrder), [undefined, 1])
    const filled = fresh.map((t, i) => ({ ...t, ...p1[i].patch, acceptanceCriteria: p1[i].patch.acceptanceCriteria || t.acceptanceCriteria }))
    const p2 = planBackfill(matchFunctions(items, filled).pairs, filled)
    assert.deepEqual(p2.map(p => p.fields), [[], []])
  })
})

describe('0.7.9 批量请求体 / 审计 diff / 候选人', () => {
  test('parseBulkBody: 合法组合; 清空负责人 / 日期; 各种不合法', () => {
    const ok = parseBulkBody({ ids: ['1', 2, '1'], set: { assigneeUserId: '7', dueDate: '2026-12-31', status: 'QUEUED', priority: 'HIGH' } })
    assert.deepEqual(ok.ids, [1n, 2n], '去重')
    assert.deepEqual(ok.set, { assigneeUserId: 7n, dueDate: '2026-12-31', status: 'QUEUED', priority: 'HIGH' })
    assert.deepEqual(parseBulkBody({ ids: ['1'], set: { assigneeId: null, dueDate: '' } }).set, { assigneeId: null, dueDate: null })
    for (const bad of [
      {}, { ids: [] }, { ids: ['x'], set: { priority: 'LOW' } }, { ids: ['1'], set: {} },
      { ids: ['1'], set: { dueDate: '2026/12/31' } }, { ids: ['1'], set: { status: 'ARCHIVED' } }, { ids: ['1'], set: { priority: 'P0' } },
      { ids: Array.from({ length: 201 }, (_, i) => String(i + 1)), set: { priority: 'LOW' } }
    ]) assert.ok(parseBulkBody(bad).error, JSON.stringify(bad).slice(0, 60))
  })

  test('quickDiff: 只列变了的字段, 日期按日历日比', () => {
    const a = quickSnapshot({ assigneeId: 5n, dueDate: new Date('2026-12-31T00:00:00Z'), status: 'TODO', priority: 'MEDIUM' })
    const b = quickSnapshot({ assigneeId: 5n, dueDate: new Date('2026-12-31T00:00:00Z'), status: 'TODO', priority: 'HIGH' })
    assert.deepEqual(quickDiff(a, b), { fields: ['priority'], before: { priority: 'MEDIUM' }, after: { priority: 'HIGH' } })
    assert.deepEqual(quickDiff(a, a).fields, [])
    const c = quickSnapshot({ assigneeId: null, dueDate: null, status: 'TODO', priority: 'MEDIUM' })
    assert.deepEqual(quickDiff(a, c).fields, ['assigneeId', 'dueDate'])
  })

  test('候选人: 成员优先去重、各自按姓名排; 姓名 / 工号模糊搜', () => {
    const m = [{ userId: '2', name: '王工', username: 'wang' }, { userId: '1', name: '李工', username: 'li' }]
    const d = [{ userId: '2', name: '王工', username: 'wang' }, { userId: '3', name: '赵工', username: 'zhao01' }]
    const list = mergeCandidates(m, d)
    assert.deepEqual(list.map(p => [p.userId, p.source]), [['1', 'member'], ['2', 'member'], ['3', 'dept']])
    assert.ok(matchPerson(list[2], 'ZHAO'))
    assert.ok(matchPerson(list[1], '王'))
    assert.ok(!matchPerson(list[1], '赵'))
    assert.ok(matchPerson(list[0], ''))
  })
})

test('0.7.9 locateFunction: 老数据没存编号、标题带「F2 xxx」也能定位; 无编号标题不报错', () => {
  const md = '# 文档\n\n## 四、功能需求\n\n| 功能 | 落在哪里 |\n|---|---|\n| F1 工作中心 | 设置 |\n| F2 装箱节点 | 订单 |\n'
  const r = locateFunction(md, { itemNo: null, title: 'F2 装箱节点' })
  assert.equal(r.index, 2)
  assert.equal(r.sectionNo, '4')
  assert.equal(locateFunction(md, { itemNo: '', title: '不存在' }), null)
})
