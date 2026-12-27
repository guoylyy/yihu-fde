// 0.8.15 OKR 2.0 P1-b 纯规则: 风险(OKR-20)、对齐(OKR-21)、导出拆表 / 文件名(OKR-22)。不碰数据库
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  krLagHit, unplannedHit, planDeadlinePassed, fromSecondWeek, parseAsOf, riskMessage, groupByRule, sortItems, riskTickDue
} from '../../src/services/okr27Risk.js'
import { alignError, avgProgress } from '../../src/services/okr27Align.js'
import { splitSheet, export27FileNames } from '../../src/services/okr27Export.js'

describe('OKR-20 风险规则', () => {
  test('① 落后 = 达成率 < 时间进度 − 20 个百分点(严格小于)', () => {
    assert.equal(krLagHit(0.35, 0.6), true)
    assert.equal(krLagHit(0.4, 0.6), false, '正好差 20 不算')
    assert.equal(krLagHit(0.39, 0.6), true)
    assert.equal(krLagHit(null, 0.6), false)
    assert.equal(krLagHit(0.1, null), false)
  })

  test('③ 计划外 > 实际 × 30%(严格大于, 实际 0 不算)', () => {
    assert.equal(unplannedHit(300, 1000), false)
    assert.equal(unplannedHit(301, 1000), true)
    assert.equal(unplannedHit(0, 0), false)
    assert.equal(unplannedHit(400, 400), true)
  })

  test('② 周一 18:00(上海)起', () => {
    assert.equal(planDeadlinePassed('2027-02-08', new Date('2027-02-08T09:59:59Z')), false)
    assert.equal(planDeadlinePassed('2027-02-08', new Date('2027-02-08T10:00:00Z')), true)
  })

  test('① 本月第 2 周起', () => {
    const weeks = ['2027-03-08', '2027-03-01', '2027-03-15']
    assert.equal(fromSecondWeek(weeks, '2027-03-07'), false)
    assert.equal(fromSecondWeek(weeks, '2027-03-08'), true)
    assert.equal(fromSecondWeek(['2027-03-01'], '2027-03-30'), false, '只有 1 周的月不算')
  })

  test('asOf: 日期 = 当天 09:00(上海), 无时区按上海, 带时区原样', () => {
    assert.equal(parseAsOf('2027-02-08').toISOString(), '2027-02-08T01:00:00.000Z')
    assert.equal(parseAsOf('2027-02-08T18:30').toISOString(), '2027-02-08T10:30:00.000Z')
    assert.equal(parseAsOf('2027-02-08T18:30:00Z').toISOString(), '2027-02-08T18:30:00.000Z')
    assert.equal(parseAsOf('不是日期'), null)
    assert.equal(parseAsOf(''), null)
  })

  test('文案与需求文档的例子一致', () => {
    assert.equal(riskMessage('KR_LAG', { month: 1, krTitle: '交付 5 个功能', progress: 0.35, timeProgress: 0.6 }), '1 月 KR“交付 5 个功能”落后：35% / 时间 60%')
    assert.equal(riskMessage('PLAN_UNSUBMITTED', { week: '2027-W06', draft: true }), '2027-W06 时间规划还没提交（还是草稿）')
    assert.equal(riskMessage('UNPLANNED_HIGH', { week: '2027-W05', unplannedHours: 6, totalHours: 15, ratio: 0.4 }), '上周（2027-W05）计划外工时 6h，占实际 15h 的 40%（超过 30%）')
    assert.equal(riskMessage('NO_MONTH_KR', { month: 2 }), '2 月还没有月度 KR，周规划无法挂月度目标')
  })

  test('排序: 红在前, 同色按规则序号; 分组: 四条规则都在, total = 人 × 规则', () => {
    const items = sortItems([{ rule: 'NO_MONTH_KR', level: 'yellow' }, { rule: 'PLAN_UNSUBMITTED', level: 'red' }, { rule: 'KR_LAG', level: 'red' }])
    assert.deepEqual(items.map(i => i.rule), ['KR_LAG', 'PLAN_UNSUBMITTED', 'NO_MONTH_KR'])
    const byUser = new Map([
      ['1', { user: { id: '1', name: '乙' }, items: [{ rule: 'KR_LAG' }, { rule: 'KR_LAG' }, { rule: 'NO_MONTH_KR' }] }],
      ['2', { user: { id: '2', name: '甲' }, items: [{ rule: 'KR_LAG' }] }],
      ['3', { user: { id: '3', name: '丙' }, items: [] }]
    ])
    const g = groupByRule(byUser)
    assert.deepEqual(g.groups.map(x => x.count), [2, 0, 0, 1])
    assert.equal(g.total, 3)
    assert.equal(g.people, 2)
    assert.equal(g.groups[0].people.find(p => p.user.id === '1').items.length, 2, '同一人多条 KR 落后合成一行')
  })

  test('cron: 09:00(上海)后当天第一次才跑', () => {
    assert.equal(riskTickDue(new Date('2027-02-08T00:59:00Z'), null).due, false)
    const r = riskTickDue(new Date('2027-02-08T01:00:00Z'), null)
    assert.deepEqual(r, { due: true, day: '2027-02-08' })
    assert.equal(riskTickDue(new Date('2027-02-08T05:00:00Z'), '2027-02-08').due, false)
  })
})

describe('OKR-21 对齐规则', () => {
  const P = (level, year = 2027, periodType = 'YEAR') => ({ level, year, periodType })
  test('只能指向当年的公司 / 部门 O', () => {
    assert.equal(alignError(P('PERSONAL'), P('COMPANY')), null)
    assert.equal(alignError(P('PERSONAL'), P('DEPT')), null)
    assert.equal(alignError(P('DEPT'), P('COMPANY')), null)
    assert.match(alignError(P('PERSONAL'), P('COMPANY', 2028)), /只能对齐到 2027 年/)
    assert.match(alignError(P('PERSONAL'), P('PERSONAL')), /公司 O 或部门 O/)
    assert.match(alignError(P('PERSONAL', 2027, 'QUARTER'), P('COMPANY')), /只有年度 O/)
    assert.match(alignError(P('DEPT'), P('DEPT')), /部门 O 只能挂公司 O/)
    assert.match(alignError(P('COMPANY'), P('COMPANY')), /不能再往上/)
    assert.match(alignError(P('PERSONAL'), null), /不存在/)
  })
  test('上级达成 = 子节点简单平均(空不计)', () => {
    assert.equal(avgProgress([0.4, 0.5]), 0.45)
    assert.equal(avgProgress([0.45, 0.8]), 0.625)
    assert.equal(avgProgress([null, 0.3]), 0.3)
    assert.equal(avgProgress([]), null)
  })
})

describe('OKR-22 导出', () => {
  test('≤ 阈值一张表; 超过按月拆, 月内仍超再切块', () => {
    const rows = [{ m: '01' }, { m: '02' }, { m: '01' }]
    assert.deepEqual(splitSheet('明细', rows, { limit: 5, keyOf: r => r.m }).split, null)
    const s = splitSheet('明细', rows, { limit: 2, keyOf: r => r.m, labelOf: k => `${k}月` })
    assert.equal(s.split, 'month')
    assert.deepEqual(s.sheets.map(x => [x.name, x.rows.length]), [['明细-01月', 2], ['明细-02月', 1]])
    const c = splitSheet('人×KR', rows, { limit: 2 })
    assert.equal(c.split, 'chunk')
    assert.deepEqual(c.sheets.map(x => x.name), ['人×KR (1)', '人×KR (2)'])
  })
  test('文件名: OKR2027-张三-年度-20270131.xlsx', () => {
    assert.equal(export27FileNames({ scope: 'personal-year', year: 2027, owner: { id: '7', name: '张三' } }, 'xlsx', '2027-01-31').utf8, 'OKR2027-张三-年度-20270131.xlsx')
    assert.equal(export27FileNames({ scope: 'personal-year', year: 2027, owner: { id: '7', name: '张三' } }, 'xlsx', '2027-01-31').ascii, 'OKR2027-u7-year-20270131.xlsx')
    assert.equal(export27FileNames({ scope: 'team-month', year: 2027, monthSeq: 1, teamName: null }, 'docx', '2027-01-31').utf8, 'OKR2027-团队-01月-20270131.docx')
    assert.equal(export27FileNames({ scope: 'week-plan', year: 2027, weekNo: 5, owner: { id: '7', name: 'a/b' } }, 'xlsx', '2027-02-01').utf8, 'OKR2027-ab-W05周规划-20270201.xlsx')
  })
})
