// 单测 - 0.8.9 OKR 2.0(okr27) 纯规则: 周期生成 / 归属月 / 编辑窗口 / 年季月目标校验 / 自动 KR / 默认拆解值
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { nextGeneratableYear, assertGeneratableYear } from '../../src/services/okr27Periods.js'
import {
  buildYearPeriods, expectedCounts, periodKey, parsePeriodKey, periodStatus, openDateOf, lastNthWorkday, nextMonthHintWindow,
  normalizeGoals, defaultChildTarget, effectiveRollupWeights, isAutoMetric, GOAL_METRIC_TYPES, throwGoalErrors, checkReason
} from '../../src/services/okr27Rules.js'

const kr = (title, extra = {}) => ({ title, metricType: 'NUMBER', targetValue: 10, ...extra })
const o2 = (title, weight, n = 2) => ({ title, weight, keyResults: Array.from({ length: n }, (_, i) => kr(`${title}-${i + 1}`)) })

describe('okr27 周期', () => {
  test('2027: 1+4+12+52 = 69, W01 / W52 起止, 跨月的周按周四归属', () => {
    const ps = buildYearPeriods(2027)
    assert.equal(ps.length, 69)
    assert.deepEqual(expectedCounts(2027), { YEAR: 1, QUARTER: 4, MONTH: 12, WEEK: 52 })
    const w = seq => ps.find(p => p.type === 'WEEK' && p.seq === seq)
    assert.deepEqual([w(1).start, w(1).end], ['2027-01-04', '2027-01-10'])
    assert.deepEqual([w(52).start, w(52).end], ['2027-12-27', '2028-01-02'])
    assert.equal(w(13).start, '2027-03-29')
    assert.equal(w(13).monthOfWeek, 4)
    assert.equal(w(13).parentKey, '2027-04')
    assert.equal(w(52).monthOfWeek, 12)
    const feb = ps.find(p => p.type === 'MONTH' && p.seq === 2)
    assert.deepEqual([feb.start, feb.end, feb.parentKey], ['2027-02-01', '2027-02-28', '2027-Q1'])
    assert.equal(ps.find(p => p.type === 'QUARTER' && p.seq === 4).end, '2027-12-31')
    // 每个月至少有一周归属它, 且周按 seq 连续
    for (let m = 1; m <= 12; m++) assert.ok(ps.some(p => p.type === 'WEEK' && p.monthOfWeek === m), `${m} 月有归属周`)
  })

  test('53 周的年(2026): 2026-W53 = 12-28 ~ 2027-01-03, 归 12 月', () => {
    const ps = buildYearPeriods(2026)
    assert.equal(ps.filter(p => p.type === 'WEEK').length, 53)
    const w53 = ps.find(p => p.type === 'WEEK' && p.seq === 53)
    assert.deepEqual([w53.start, w53.end, w53.monthOfWeek], ['2026-12-28', '2027-01-03', 12])
  })

  test('key 互转 + 不合法返回 null', () => {
    for (const p of [{ type: 'YEAR', year: 2027, seq: 1 }, { type: 'QUARTER', year: 2027, seq: 2 }, { type: 'MONTH', year: 2027, seq: 11 }, { type: 'WEEK', year: 2027, seq: 9 }]) {
      assert.deepEqual(parsePeriodKey(periodKey(p)), p)
    }
    assert.equal(parsePeriodKey('2027-Q5'), null)
    assert.equal(parsePeriodKey('2027-13'), null)
    assert.equal(parsePeriodKey('2027-W53'), null)
    assert.equal(parsePeriodKey('2027-Q1', 'MONTH'), null)
    assert.equal(parsePeriodKey('1999'), null)
  })

  test('状态与编辑窗口: 季度提前 7 天, 下月从当月倒数第 5 个工作日', () => {
    const q1 = { start: '2027-01-01', end: '2027-03-31' }
    assert.equal(periodStatus(q1, '2026-12-26'), 'UPCOMING')
    assert.equal(periodStatus(q1, '2027-02-01'), 'OPEN')
    assert.equal(periodStatus(q1, '2027-04-01'), 'SETTLING')
    assert.equal(periodStatus({ ...q1, settledAt: new Date() }, '2027-04-10'), 'SETTLED')
    assert.equal(openDateOf('QUARTER', { year: 2027, seq: 2, start: '2027-04-01' }), '2027-03-25')
    // 2026-12 最后 5 个工作日: 25(五) 28 29 30 31 → 1 月从 12-25 开放
    assert.equal(lastNthWorkday(2026, 12, 5), '2026-12-25')
    assert.equal(openDateOf('MONTH', { year: 2027, seq: 1, start: '2027-01-01' }), '2026-12-25')
    // 2027-01 最后 5 个工作日: 25 26 27 28 29 → 2 月从 01-25 开放
    assert.equal(openDateOf('MONTH', { year: 2027, seq: 2, start: '2027-02-01' }), '2027-01-25')
    assert.equal(openDateOf('YEAR', { year: 2027, seq: 1, start: '2027-01-01' }), null)
    assert.deepEqual(nextMonthHintWindow('2027-01-26'), { year: 2027, seq: 2 })
    assert.equal(nextMonthHintWindow('2027-01-22'), null)
    assert.deepEqual(nextMonthHintWindow('2026-12-28'), { year: 2027, seq: 1 })
  })
})

describe('okr27 年度目标校验(文档原文)', () => {
  const msg = (input, strict = true) => normalizeGoals('YEAR', input, { strict }).errors.map(e => e.message)

  test('O 数 ∉ [1,3]', () => {
    assert.equal(msg([])[0], '年度 O 至少 1 个')
    assert.equal(msg([o2('a', 25), o2('b', 25), o2('c', 25), o2('d', 25)])[0], '年度 O 最多 3 个')
    // 草稿: 0 个可以, 4 个不行
    assert.deepEqual(msg([], false), [])
    assert.equal(msg([o2('a', 25), o2('b', 25), o2('c', 25), o2('d', 25)], false)[0], '年度 O 最多 3 个')
  })

  test('KR 数 ∉ [2,5]、O / KR 权重合计 ≠ 100(±0.01)', () => {
    assert.equal(msg([o2('交付能力', 100, 1)])[0], '“交付能力”的 KR 需要 2–5 个，当前 1 个')
    assert.equal(msg([o2('交付能力', 100, 6)])[0], '“交付能力”的 KR 需要 2–5 个，当前 6 个')
    assert.equal(msg([o2('a', 60), o2('b', 30)])[0], 'O 权重合计 90，要等于 100')
    assert.deepEqual(msg([o2('a', 33.33), o2('b', 33.33), o2('c', 33.33)]), [], '33.33×3 = 99.99 在误差内')
    const badKr = o2('交付能力', 100)
    badKr.keyResults[0].weight = 40
    badKr.keyResults[1].weight = 50
    assert.equal(msg([badKr])[0], '“交付能力”的 KR 权重合计 90，要等于 100')
    // 不填权重 → 均分
    const { objectives } = normalizeGoals('YEAR', [o2('a'), o2('b'), o2('c')], { strict: true })
    assert.deepEqual(objectives.map(o => o.weight), [33.33, 33.33, 33.34])
  })

  test('KR 必须量化: 目标值 > 0; 自动类型草稿也必填', () => {
    const o = o2('a', 100)
    o.keyResults[0].targetValue = null
    assert.equal(msg([o])[0], '“a-1”的目标值要大于 0')
    assert.deepEqual(msg([o], false), [], '手填类草稿可以先空着')
    o.keyResults[0].metricType = 'AUTO_HOURS'
    assert.equal(msg([o], false)[0], '“a-1”的目标值要大于 0')
    o.keyResults[0].targetValue = -1
    assert.equal(msg([o], false)[0], '“a-1”的目标值要大于 0')
  })

  test('throwGoalErrors 抛第一类错误, data.errors 带全部路径', () => {
    const { errors } = normalizeGoals('YEAR', [o2('a', 60, 1), o2('b', 30)], { strict: true })
    assert.throws(() => throwGoalErrors(errors), (e) => {
      assert.equal(e.status, 422)
      assert.equal(e.code, 8404)
      assert.equal(e.errName, 'GOAL_INVALID')
      assert.deepEqual(e.data.errors.map(x => x.path), ['o.0.krs', 'oWeights'])
      return true
    })
  })
})

describe('okr27 季 / 月目标与自动 KR', () => {
  const parent = { id: '9', title: '全年投入交付', metricType: 'AUTO_HOURS', unit: 'h', targetValue: 400 }

  test('没挂上级 → 只报 PARENT_KR_REQUIRED', () => {
    const { errors } = normalizeGoals('QUARTER', [{ title: '', keyResults: [{ title: 'x', targetValue: 0 }] }])
    assert.deepEqual(errors.map(e => e.name), ['PARENT_KR_REQUIRED'])
    assert.equal(errors[0].message, '季度 KR「x」要挂一条上级年度 KR')
    const m = normalizeGoals('MONTH', [{ title: 'o', keyResults: [{ title: 'y' }] }]).errors
    assert.equal(m[0].message, '月度 KR「y」要挂一条上级季度 KR')
  })

  test('缺的字段从上级带: 目标值 ÷4 / ÷3, 类型 / 单位 / 标题沿用', () => {
    const { objectives, errors } = normalizeGoals('QUARTER', [{ title: '交付能力', keyResults: [{ parentKrId: '9' }] }], { parentKrs: new Map([['9', parent]]) })
    assert.deepEqual(errors, [])
    const k = objectives[0].keyResults[0]
    assert.deepEqual([k.title, k.metricType, k.unit, k.targetValue, k.weight], ['全年投入交付', 'AUTO_HOURS', 'h', 100, 100])
    assert.equal(defaultChildTarget({ metricType: 'NUMBER', targetValue: 100 }, 'MONTH'), 33.33)
    assert.equal(defaultChildTarget({ metricType: 'PERCENT', targetValue: 90 }, 'QUARTER'), 90)
    assert.equal(defaultChildTarget({ metricType: 'BINARY', targetValue: 1 }, 'QUARTER'), 1)
    assert.equal(defaultChildTarget({ metricType: 'MILESTONE', targetValue: 6 }, 'QUARTER'), 2)
  })

  test('拆解权重: 没填的均分剩下的', () => {
    assert.deepEqual(effectiveRollupWeights([{}, {}, {}, {}]), [25, 25, 25, 25])
    assert.deepEqual(effectiveRollupWeights([{ rollupWeight: 40 }, {}, {}]), [40, 30, 30])
    assert.deepEqual(effectiveRollupWeights([{ rollupWeight: 120 }, {}]), [120, 0])
  })

  test('自动类型: 两种都在类型表里; 旧四种不是自动', () => {
    assert.ok(GOAL_METRIC_TYPES.includes('AUTO_HOURS') && GOAL_METRIC_TYPES.includes('AUTO_FEATURES'))
    assert.ok('AUTO_FEATURES'.length <= 20, 'metric_type 加宽到 VARCHAR(20)')
    for (const t of ['BINARY', 'PERCENT', 'NUMBER', 'MILESTONE']) assert.equal(isAutoMetric(t), false)
    assert.equal(isAutoMetric('AUTO_HOURS'), true)
  })

  test('原因 4–200 字', () => {
    assert.equal(checkReason('  太短 '), null)
    assert.equal(checkReason('项目提前开工'), '项目提前开工')
    assert.equal(checkReason('x'.repeat(201)), null)
  })
})

test('生成周期的「下一年」= max(今年, 起始年) + 1: 2026 年里是 2028(文档「生成 2028 周期」), 再往后 422', () => {
  const d = s => new Date(`${s}T04:00:00Z`)
  assert.equal(nextGeneratableYear(d('2026-12-26'), '2027-01-01'), 2028)
  assert.equal(nextGeneratableYear(d('2027-06-01'), '2027-01-01'), 2028)
  assert.equal(nextGeneratableYear(d('2028-12-01'), '2027-01-01'), 2029)
  assert.doesNotThrow(() => assertGeneratableYear(2028, d('2026-12-26'), '2027-01-01'))
  assert.throws(() => assertGeneratableYear(2029, d('2026-12-26'), '2027-01-01'), e => e.errName === 'PERIOD_YEAR_INVALID' && /2000 ~ 2028/.test(e.message))
  assert.throws(() => assertGeneratableYear(1999, d('2026-12-26')), e => e.errName === 'PERIOD_YEAR_INVALID')
})
