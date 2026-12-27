// 单测 - 0.8.11 OKR 2.0 P0-b1 纯规则(okr27CalcRules.js): 计划 vs 实际匹配、关联区间、AUTO 公式、逐级汇总、时间进度与颜色、结算时刻
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  matchTimesheets, itemActual, pastWednesday, linkSegments, krOfTimesheet, featureCandidates, verifiedIn, ratio, rollupProgress,
  workdaysBetween, timeProgress, paceTone, periodSettleAt, weekSettleAt, cents, hoursOf
} from '../../src/services/okr27CalcRules.js'
import { parseWorkdayConfig } from '../../src/services/okr27PlanRules.js'

const ts = (id, h, extra = {}) => ({ id: String(id), hours: h, status: 'APPROVED', taskId: null, workCategory: null, ...extra })

describe('计划 vs 实际匹配(OKR-11)', () => {
  test('① 功能 → ② 文档(功能没被单独认领)→ ③ 事务类分类; 其余计划外; 计划内 + 计划外 = 合计(误差 0)', () => {
    const items = [
      { id: 'a', kind: 'TASK', taskId: '1', plannedHours: 8 },
      { id: 'd', kind: 'REQ_DOC', requirementDocId: '50', plannedHours: 4 },
      { id: 'c', kind: 'CHORE', workCategory: 'MEETING', plannedHours: 2 }
    ]
    const taskDoc = new Map([['1', '50'], ['2', '50'], ['3', '60']])
    const rows = [
      ts(1, 9, { taskId: '1' }), // 功能 A: 虽然 A 也在文档 50 下, 被 TASK 条目认领 → 算 A
      ts(2, 3, { taskId: '2', status: 'SUBMITTED' }), // 文档 50 下的另一个功能 → 算文档条目
      ts(3, 2, { taskId: '3' }), // 文档 60, 没条目 → 计划外
      ts(4, 1.25, { workCategory: 'MEETING' }),
      ts(5, 0.5, { workCategory: 'TRAINING' })
    ]
    const m = matchTimesheets(items, rows, { taskDoc })
    assert.equal(hoursOf(m.items.get('a').cents), 9)
    assert.equal(hoursOf(m.items.get('d').cents), 3)
    assert.equal(hoursOf(m.items.get('d').pendingCents), 3)
    assert.equal(hoursOf(m.items.get('c').cents), 1.25)
    assert.deepEqual(m.unplanned.map(r => r.id), ['3', '5'])
    assert.equal(hoursOf(m.unplannedCents), 2.5)
    assert.equal(m.matchedCents + m.unplannedCents, m.totalCents)
    assert.equal(hoursOf(m.totalCents), 15.75)
    assert.equal(m.items.get('a').via, 'TASK')
    assert.equal(m.items.get('d').via, 'REQ_DOC')
  })

  test('每条工时只匹配一次: 同一功能 / 同一分类的第二个条目拿不到; 小数按分累加没有浮点误差', () => {
    const items = [
      { id: 'x', kind: 'TASK', taskId: '1' }, { id: 'y', kind: 'TASK', taskId: '1' },
      { id: 'c1', kind: 'CHORE', workCategory: 'ROUTINE' }, { id: 'c2', kind: 'CHORE', workCategory: 'ROUTINE' }
    ]
    const rows = [ts(1, 0.1, { taskId: '1' }), ts(2, 0.2, { taskId: '1' }), ts(3, 0.7, { workCategory: 'ROUTINE' })]
    const m = matchTimesheets(items, rows)
    assert.equal(m.items.get('x').rowIds.length, 2)
    assert.equal(m.items.get('y').rowIds.length, 0)
    assert.equal(m.items.get('c2').cents, 0)
    assert.equal(hoursOf(m.totalCents), 1)
    assert.equal(hoursOf(m.items.get('x').cents), 0.3)
  })

  test('条目: 偏差 = 实际 − 计划, 执行率 = 实际 ÷ 计划; >+30% 标 overrun; 实际 0 且过了周三 → 未开工; 有工时自动推成进行中, 手标不动', () => {
    const a = itemActual({ plannedHours: 8, actualCents: 900, baseStatus: 'TODO', weekStart: '2027-01-11', today: '2027-01-12' })
    assert.equal(a.diff, 1)
    assert.equal(a.rate, 1.125)
    assert.equal(a.status, 'DOING')
    assert.equal(a.flags.overrun, false)
    assert.equal(itemActual({ plannedHours: 10, actualCents: 1301, weekStart: '2027-01-11', today: '2027-01-12' }).flags.overrun, true)
    assert.equal(itemActual({ plannedHours: 10, actualCents: 1300, weekStart: '2027-01-11', today: '2027-01-12' }).flags.overrun, false)
    assert.equal(itemActual({ plannedHours: 4, actualCents: 0, weekStart: '2027-01-11', today: '2027-01-13' }).flags.notStarted, false) // 周三当天
    assert.equal(itemActual({ plannedHours: 4, actualCents: 0, weekStart: '2027-01-11', today: '2027-01-14' }).flags.notStarted, true)
    assert.equal(itemActual({ plannedHours: 4, actualCents: 0, baseStatus: 'DONE', weekStart: '2027-01-11', today: '2027-01-14' }).flags.notStarted, false)
    assert.equal(itemActual({ plannedHours: 4, actualCents: 100, baseStatus: 'TODO', statusSource: 'MANUAL', weekStart: '2027-01-11', today: '2027-01-14' }).status, 'TODO')
    assert.equal(itemActual({ plannedHours: null, actualCents: 100, weekStart: '2027-01-11', today: '2027-01-14' }).rate, null)
    assert.ok(pastWednesday('2027-01-11', '2027-01-20'))
  })
})

describe('关联链(5.2)与自动公式(5.4)', () => {
  const S = '2027-03-01'
  const E = '2027-03-31'
  const links = [
    { id: '1', krId: '10', targetType: 'TASK', targetId: '100', validFrom: '2027-03-08', validTo: '2027-03-14' },
    { id: '2', krId: '11', targetType: 'TASK', targetId: '100', validFrom: '2027-03-15', validTo: null },
    { id: '3', krId: '10', targetType: 'REQ_DOC', targetId: '7', validFrom: '2027-03-01', validTo: null }
  ]
  test('区间: 第一条往前管到期初, 换挂后旧的管到新的一天前; 工时按日期归 KR; 直接关联优先于文档', () => {
    const segs = linkSegments(links, S, E)
    assert.deepEqual(segs.get('TASK:100'), [{ krId: '10', from: S, to: '2027-03-14' }, { krId: '11', from: '2027-03-15', to: E }])
    const taskDoc = new Map([['100', '7'], ['200', '7']])
    assert.equal(krOfTimesheet({ taskId: '100', workDate: '2027-03-02' }, segs, taskDoc), '10')
    assert.equal(krOfTimesheet({ taskId: '100', workDate: '2027-03-20' }, segs, taskDoc), '11')
    assert.equal(krOfTimesheet({ taskId: '200', workDate: '2027-03-20' }, segs, taskDoc), '10') // 只挂了文档
    assert.equal(krOfTimesheet({ taskId: '300', workDate: '2027-03-20' }, segs, taskDoc), null)
    assert.equal(krOfTimesheet({ taskId: null, workDate: '2027-03-20' }, segs, taskDoc), null)
    // 同一周内更正(validTo = validFrom, 同日后一条接替)→ 前一条作废, 后一条管整期
    const same = linkSegments([
      { id: '5', krId: '20', targetType: 'TASK', targetId: '9', validFrom: '2027-03-08', validTo: '2027-03-08' },
      { id: '6', krId: '21', targetType: 'TASK', targetId: '9', validFrom: '2027-03-08', validTo: null }
    ], S, E)
    assert.deepEqual(same.get('TASK:9'), [{ krId: '21', from: S, to: E }])
  })

  test('AUTO_FEATURES 候选: 直接挂的 + 挂文档且本期没有直接关联的; 验收 = VERIFIED 且 verified_at 在期内, 或文档 accepted_at 在期内', () => {
    const segs = linkSegments(links, S, E)
    const c = featureCandidates('10', segs, [{ id: '100', requirementDocId: '7' }, { id: '200', requirementDocId: '7' }, { id: '300', requirementDocId: null }])
    assert.deepEqual([...c].sort(), ['100', '200'])
    assert.deepEqual([...featureCandidates('11', segs, [{ id: '100', requirementDocId: '7' }])], ['100'])
    assert.equal(verifiedIn({ status: 'VERIFIED', verifiedKey: '2027-03-05' }, S, E), 'VERIFIED')
    assert.equal(verifiedIn({ status: 'VERIFIED', verifiedKey: '2027-02-28' }, S, E), null)
    assert.equal(verifiedIn({ status: 'DONE', verifiedKey: '2027-03-05' }, S, E), null)
    assert.equal(verifiedIn({ status: 'DONE', docAcceptedKey: '2027-03-31' }, S, E), 'DOC_ACCEPTED')
  })

  test('AUTO_HOURS / AUTO_FEATURES 各 2 例: min(1, 实际 ÷ 目标)', () => {
    assert.equal(ratio(12, 20), 0.6)
    assert.equal(ratio(31, 20), 1)
    assert.equal(ratio(3, 4), 0.75)
    assert.equal(ratio(0, 5), 0)
    assert.equal(ratio(3, 0), 0)
  })

  test('逐级汇总: Σ(p × 拆解权重) ÷ Σ 权重; 没填的均分; 季度 = 3 个月加权、年度 = 4 季加权', () => {
    assert.ok(Math.abs(rollupProgress([{ progress: 0.6 }, { progress: 0.9 }, { progress: 0 }]) - 0.5) < 1e-9)
    assert.ok(Math.abs(rollupProgress([{ progress: 1, rollupWeight: 50 }, { progress: 0.5, rollupWeight: 30 }, { progress: 0, rollupWeight: 20 }]) - 0.65) < 1e-9)
    assert.ok(Math.abs(rollupProgress([{ progress: 0.8, rollupWeight: 40 }, { progress: 0.4 }, { progress: 0.2 }]) - (0.32 + 0.12 + 0.06)) < 1e-9)
    assert.ok(Math.abs(rollupProgress([{ progress: 0.5 }, { progress: 0.5 }, { progress: 0.25 }, { progress: 0 }]) - 0.3125) < 1e-9)
    assert.equal(rollupProgress([]), null)
  })
})

describe('时间进度、颜色与结算时刻', () => {
  test('时间进度 = 已过工作日(含今天)÷ 期内总工作日; 节假日 / 调休按 okr27.workdays', () => {
    assert.equal(workdaysBetween('2027-03-01', '2027-03-31').length, 23)
    assert.equal(timeProgress('2027-03-01', '2027-03-31', '2027-02-27'), 0)
    assert.equal(timeProgress('2027-03-01', '2027-03-31', '2027-04-01'), 1)
    assert.equal(timeProgress('2027-03-01', '2027-03-31', '2027-03-05'), Math.round((5 / 23) * 10000) / 10000)
    const cfg = parseWorkdayConfig({ holidays: ['2027-03-01'], workdays: ['2027-03-06'] })
    assert.equal(workdaysBetween('2027-03-01', '2027-03-07', cfg).length, 5)
  })

  test('颜色: p ≥ 时间进度绿; 落后 ≤ 20 个百分点黄; > 20 红', () => {
    assert.equal(paceTone(0.5, 0.5), 'green')
    assert.equal(paceTone(0.31, 0.5), 'yellow')
    assert.equal(paceTone(0.3, 0.5), 'yellow')
    assert.equal(paceTone(0.29, 0.5), 'red')
    assert.equal(paceTone(null, 0.5), null)
  })

  test('结算时刻: 月 / 季 / 年 = 次月 5 日 02:00(上海); 周 = 下周一 02:00', () => {
    assert.equal(periodSettleAt('2027-01-31').toISOString(), '2027-02-04T18:00:00.000Z')
    assert.equal(periodSettleAt('2027-12-31').toISOString(), '2028-01-04T18:00:00.000Z')
    assert.equal(weekSettleAt('2027-01-17').toISOString(), '2027-01-17T18:00:00.000Z')
    assert.equal(cents('2.35'), 235)
  })
})
