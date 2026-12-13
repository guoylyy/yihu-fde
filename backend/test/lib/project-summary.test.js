// 0.7.0 P2-b 项目总结纯逻辑: 请求体校验 / 交付按文档分组 / 导出 Markdown
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSummaryBody, groupDelivered, buildSummaryMarkdown, SummaryError, HEADLINE_MAX } from '../../src/services/projectSummary.js'

test('parseSummaryBody: 一句话压成一行; 补充说明空串 → null; 缺 period / 超长 / 非字符串 → SummaryError(400)', () => {
  assert.deepEqual(parseSummaryBody({ period: '2026-12', headline: ' a \n b ', note: '  ' }), { period: '2026-12', headline: 'a b', note: null })
  assert.deepEqual(parseSummaryBody({ period: '2026-12' }), { period: '2026-12', headline: '', note: null }, '一句话可为空')
  assert.equal(parseSummaryBody({ period: '2026-12', note: 'x\r\ny' }).note, 'x\ny')
  for (const bad of [{ headline: 'x' }, { period: '2026-12', headline: 'x'.repeat(HEADLINE_MAX + 1) }, { period: '2026-12', note: 1 }, { period: '2026-12', headline: {} }]) {
    assert.throws(() => parseSummaryBody(bad), e => e instanceof SummaryError && e.status === 400, JSON.stringify(bad).slice(0, 60))
  }
  assert.equal(parseSummaryBody({ period: '2026-12', headline: 'x'.repeat(HEADLINE_MAX) }).headline.length, HEADLINE_MAX)
})

test('groupDelivered: 按文档编号分组, 未挂文档排最后; 组内按完成时间', () => {
  const g = groupDelivered([
    { id: '3', name: '散活', docId: null, completedAt: '2026-12-03T00:00:00Z' },
    { id: '2', name: 'B2', docId: '20', docNo: 'RD-0002', docTitle: '报表', completedAt: '2026-12-05T00:00:00Z' },
    { id: '1', name: 'A1', docId: '10', docNo: 'RD-0001', docTitle: '仓储', completedAt: '2026-12-09T00:00:00Z' },
    { id: '4', name: 'A0', docId: '10', docNo: 'RD-0001', docTitle: '仓储', completedAt: '2026-12-01T00:00:00Z' }
  ])
  assert.deepEqual(g.map(x => x.docNo), ['RD-0001', 'RD-0002', null])
  assert.deepEqual(g[0].functions.map(f => f.name), ['A0', 'A1'])
  assert.deepEqual(groupDelivered([]), [])
})

test('buildSummaryMarkdown: 三块都空时各写一句兜底; 完成率 null 显示 —; 没有一句话不出那一行', () => {
  const md = buildSummaryMarkdown({ project: { name: '演示', code: 'P-1' }, period: '2026-12', stats: { completed: 0, planned: 0, rate: null, blockedCount: 0 } })
  assert.equal(md, [
    '**【项目总结】演示（P-1）· 2026-12**',
    '本期完成 0 个 · 计划 0 个 · 完成率 — · 阻塞 0 个',
    '', '**✅ 交付了什么（0）**', '- 本期没有完成的功能',
    '', '**⏳ 没交付什么（0）**', '- 本期计划都已完成',
    '', '**⛔ 卡在哪（0）**', '- 当前没有阻塞'
  ].join('\n'))
})

test('buildSummaryMarkdown: 有内容时 —— 文档行「编号 标题：功能、功能」, 未交付带计划 / 延期, 阻塞带原因与起始日(北京时间)', () => {
  const md = buildSummaryMarkdown({
    project: { name: '仓储', code: 'WMS' }, period: '2026-12',
    summary: { headline: '交付两个，卡一个', note: '多行\n补充' },
    stats: { completed: 2, planned: 3, rate: 33, blockedCount: 1 },
    delivered: [{ docId: '1', docNo: 'RD-0001', docTitle: '一期', functions: [{ name: '入库' }, { name: '出库' }] }],
    notDelivered: [{ name: '盘点', plan: '本月', delayDays: 0, reason: '未开始' }, { name: '对账', plan: '2026-12-01', delayDays: 3, reason: '进行中，未完成（已过截止日）' }],
    blocked: [{ name: 'ERP', note: '', since: '2026-12-08T20:00:00Z' }]
  })
  assert.match(md, /^\*\*【项目总结】仓储（WMS）· 2026-12\*\*\n一句话：交付两个，卡一个\n/)
  assert.match(md, /- RD-0001 一期：入库、出库/)
  assert.match(md, /- 盘点（计划 本月）：未开始/)
  assert.match(md, /- 对账（计划 2026-12-01，延期 3 天）：进行中/)
  assert.match(md, /- ERP：未写原因（12-09 起）/, '20:00Z = 北京次日 04:00')
  assert.match(md, /补充：多行\n补充$/)
})
