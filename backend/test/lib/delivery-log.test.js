// 0.7.0 P1-c 交付流水纯逻辑: 状态流转 → 事件 / 东八区日周月区间 / 粗排档落区间 / LEGACY 文档正文(不连库)
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  deliveryEvents, parseDay, parseWeek, parseMonth, bucketsInPeriod, dueDateInPeriod, dueDateEnd, cstDateStr, PeriodError
} from '../../src/services/deliveryLog.js'
import { legacyContentMd, EXPORT_COLUMNS } from '../../src/routes/fde/delivery.js'

describe('deliveryEvents: 只在状态真变化时写', () => {
  const cases = [
    ['TODO', 'IN_PROGRESS', ['STARTED']],
    ['QUEUED', 'IN_PROGRESS', ['STARTED']],
    ['IN_PROGRESS', 'DONE', ['COMPLETED']],
    ['TODO', 'VERIFIED', ['COMPLETED']],
    ['DONE', 'VERIFIED', []],                       // 同一次交付, 不重复记完成
    ['VERIFIED', 'DONE', []],
    ['IN_PROGRESS', 'BLOCKED', ['BLOCKED']],
    ['BLOCKED', 'IN_PROGRESS', ['UNBLOCKED', 'STARTED']],
    ['BLOCKED', 'TODO', ['UNBLOCKED']],
    ['BLOCKED', 'DONE', ['UNBLOCKED', 'COMPLETED']],
    ['DONE', 'IN_PROGRESS', ['REOPENED', 'STARTED']],
    ['VERIFIED', 'TODO', ['REOPENED']],
    ['DONE', 'BLOCKED', ['REOPENED', 'BLOCKED']],
    ['ARCHIVED', 'TODO', ['REOPENED']],
    ['DONE', 'ARCHIVED', []],                        // 迁移归档不是交付事件
    ['IN_PROGRESS', 'QUEUED', []],
    ['TODO', 'QUEUED', []],
    [null, 'TODO', []],
    [null, 'IN_PROGRESS', ['STARTED']],
    [null, 'DONE', ['COMPLETED']]
  ]
  for (const [from, to, want] of cases) {
    test(`${from} → ${to} = ${want.join('+') || '不写'}`, () => assert.deepEqual(deliveryEvents(from, to), want))
  }
  test('重复提交同一状态什么都不写', () => {
    for (const s of ['TODO', 'IN_PROGRESS', 'DONE', 'VERIFIED', 'BLOCKED']) assert.deepEqual(deliveryEvents(s, s), [])
  })
})

describe('区间按东八区切', () => {
  test('parseDay: 北京时间 0 点 = UTC 前一天 16 点, 左闭右开 24h', () => {
    const d = parseDay('2026-12-12')
    assert.equal(d.start.toISOString(), '2026-12-11T16:00:00.000Z')
    assert.equal(d.end.toISOString(), '2026-12-12T16:00:00.000Z')
    // UTC 12-12 17:00 已经是北京 12-13
    assert.equal(parseDay(null, new Date('2026-12-12T17:00:00Z')).key, '2026-12-13')
    assert.throws(() => parseDay('2026-02-30'), PeriodError)
    assert.throws(() => parseDay('20261212'), PeriodError)
  })

  test('parseWeek: ISO 周, 周一 0 点起 7 天; 跨年周归属正确', () => {
    const w = parseWeek('2026-W50')
    assert.equal(cstDateStr(w.start), '2026-12-07')
    assert.equal(cstDateStr(new Date(w.end - 1)), '2026-12-13')
    assert.equal(parseWeek('2026-W1').key, '2026-W01')
    assert.equal(cstDateStr(parseWeek('2026-W01').start), '2025-12-29')
    assert.equal(parseWeek(null, new Date('2027-01-01T04:00:00Z')).key, '2026-W53')   // 2026 有 53 周
    assert.equal(parseWeek(null, new Date('2026-12-13T15:59:00Z')).key, '2026-W50')   // 北京周日 23:59
    assert.equal(parseWeek(null, new Date('2026-12-13T16:00:00Z')).key, '2026-W51')   // 北京周一 00:00
    assert.throws(() => parseWeek('2025-W53'), PeriodError)
    assert.throws(() => parseWeek('2026-50'), PeriodError)
  })

  test('parseMonth: 自然月, 12 月跨年', () => {
    const m = parseMonth('2026-12')
    assert.equal(m.start.toISOString(), '2026-11-30T16:00:00.000Z')
    assert.equal(m.end.toISOString(), '2026-12-31T16:00:00.000Z')
    assert.equal(parseMonth(null, new Date('2026-11-30T16:30:00Z')).key, '2026-12')
    assert.throws(() => parseMonth('2026-13'), PeriodError)
  })

  test('dueDate(日历日)落区间 / 截止日结束时刻', () => {
    const w = parseWeek('2026-W50')
    assert.equal(dueDateInPeriod(new Date('2026-12-07T00:00:00Z'), w), true)
    assert.equal(dueDateInPeriod(new Date('2026-12-13T00:00:00Z'), w), true)
    assert.equal(dueDateInPeriod(new Date('2026-12-14T00:00:00Z'), w), false)
    assert.equal(dueDateInPeriod(null, w), false)
    assert.equal(dueDateEnd(new Date('2026-12-07T00:00:00Z')).toISOString(), '2026-12-07T16:00:00.000Z')
  })
})

describe('粗排档相对「现在」落区间', () => {
  const now = new Date('2026-12-09T04:00:00Z')   // 北京 2026-12-09 周三, W50
  test('本周视图只认 THIS_WEEK, 下周视图只认 NEXT_WEEK, 月档不摊进周', () => {
    assert.deepEqual(bucketsInPeriod('week', parseWeek('2026-W50'), now), ['THIS_WEEK'])
    assert.deepEqual(bucketsInPeriod('week', parseWeek('2026-W51'), now), ['NEXT_WEEK'])
    assert.deepEqual(bucketsInPeriod('week', parseWeek('2026-W49'), now), [])
  })
  test('本月视图: 三档都算; 别的月一个都不算', () => {
    assert.deepEqual(bucketsInPeriod('month', parseMonth('2026-12'), now), ['THIS_WEEK', 'NEXT_WEEK', 'THIS_MONTH'])
    assert.deepEqual(bucketsInPeriod('month', parseMonth('2026-11'), now), [])
  })
  test('月底: 下周一已是下月, NEXT_WEEK 算到下月', () => {
    const end = new Date('2026-12-30T04:00:00Z')   // 北京 12-30 周三, 下周一 2027-01-04
    assert.deepEqual(bucketsInPeriod('month', parseMonth('2026-12'), end), ['THIS_WEEK', 'THIS_MONTH'])
    assert.deepEqual(bucketsInPeriod('month', parseMonth('2027-01'), end), ['NEXT_WEEK'])
  })
})

describe('LEGACY 历史需求文档正文', () => {
  test('按原里程碑(模块)分组, 含状态 / 负责人 / 完成时间, 未归属的排最后', () => {
    const md = legacyContentMd({ name: '装箱系统' }, [
      { id: 3n, title: '扫码 | 录入', status: 'ARCHIVED', assigneeId: 9n, completedAt: new Date('2026-03-01T02:00:00Z'), milestoneId: 2n },
      { id: 1n, title: '日报', status: 'TODO', assigneeId: null, completedAt: null, milestoneId: null },
      { id: 2n, title: '通知单', status: 'IN_PROGRESS', assigneeId: 9n, completedAt: null, milestoneId: 1n }
    ], {
      milestones: new Map([['1', { name: '一期', sortOrder: 1 }], ['2', { name: '二期', sortOrder: 2 }]]),
      names: new Map([['9', '张三']]),
      generatedAt: new Date('2026-12-12T02:00:00Z')
    })
    assert.match(md, /^# 装箱系统 历史需求文档/)
    assert.match(md, /共 3 个功能，已完成 1 个/)
    const i1 = md.indexOf('## 一期（1）'), i2 = md.indexOf('## 二期（1）'), i3 = md.indexOf('## 未归属里程碑（1）')
    assert.ok(i1 > 0 && i1 < i2 && i2 < i3, '按里程碑排序分组, 未归属在最后')
    assert.match(md, /\| #3 \| 扫码 \\\| 录入 \| 已完成（已归档） \| 张三 \| 2026-03-01 10:00 \|/)
    assert.match(md, /\| #1 \| 日报 \| 待开始 \| — \| — \|/)
  })
  test('导出列名固定为中文十列(P2-a 补「项目名称」「计划」)', () => {
    assert.deepEqual(EXPORT_COLUMNS, ['项目名称', '需求文档编号', '需求文档标题', '文档开始时间', '文档上线时间', '功能编号', '功能名称', '交互要求', '验收标准', '计划', '状态', '负责人', '完成时间'])
  })
})
