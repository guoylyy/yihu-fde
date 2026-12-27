// 0.8.16 OKR-23 交付价值折算 —— 纯规则(okr27ValueRules.js); 0.8.17 月结快照的切月 / 拼段
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { valueOf, valueByProject, normalizeMethod, DEFAULT_VALUE_METHOD, splitByMonths, composeValue } from '../../src/services/okr27ValueRules.js'

const projects = new Map([
  ['1', { id: '1', name: 'P1', budget: 100000, totalHours: 200 }],
  ['2', { id: '2', name: 'P2', budget: null, totalHours: 50 }],
  ['3', { id: '3', name: 'P3', budget: 9999.99, totalHours: 3 }]
])
const rows = [{ projectId: '1', hours: 10 }, { projectId: '1', hours: 2.5 }, { projectId: '2', hours: 4 }]

test('口径: 默认 C, 只认 A / B / C', () => {
  assert.equal(DEFAULT_VALUE_METHOD, 'C')
  assert.equal(normalizeMethod('b'), 'B')
  assert.equal(normalizeMethod('D'), null)
  assert.equal(valueOf(rows, [], { projects }).method, 'C')
})

test('A 工时成本 = 工时 × 日费率 ÷ 8, 按分取整; 没有日费率 → amount null + RATE', () => {
  assert.equal(valueOf(rows, [], { method: 'A', dailyRate: 800, projects }).amount, 1650)
  assert.equal(valueOf([{ projectId: '1', hours: 0.5 }], [], { method: 'A', dailyRate: 333.33 }).amount, 20.83)
  const miss = valueOf(rows, [], { method: 'A', dailyRate: null })
  assert.equal(miss.amount, null)
  assert.equal(miss.missing, 'RATE')
  assert.equal(valueOf([], [], { method: 'A', dailyRate: 800 }).amount, 0)
})

test('B 预算分摊 = 预算 × 工时 ÷ 项目总工时; 缺预算的项目单列, 全缺 → null + BUDGET', () => {
  const v = valueOf(rows, [], { method: 'B', projects })
  assert.equal(v.amount, 6250)
  assert.equal(v.partial, true)
  assert.deepEqual(v.missingProjects, [{ id: '2', name: 'P2' }])
  // 9999.99 × 1 ÷ 3 = 3333.33
  assert.equal(valueOf([{ projectId: '3', hours: 1 }], [], { method: 'B', projects }).amount, 3333.33)
  const all = valueOf([{ projectId: '2', hours: 1 }], [], { method: 'B', projects })
  assert.equal(all.amount, null)
  assert.equal(all.missing, 'BUDGET')
})

test('C = 项目数 + 验收功能数 + 工时(功能所在项目也算项目)', () => {
  const v = valueOf(rows, [{ id: '9', projectId: '3' }], { method: 'C', projects })
  assert.deepEqual([v.projects, v.features, v.hours, v.amount], [3, 1, 16.5, null])
})

test('按项目拆: 每个项目一行, 缺预算的那行 amount null', () => {
  const list = valueByProject(rows, [], { method: 'B', projects })
  assert.deepEqual(list.map(r => [r.project.id, r.hours, r.amount]), [['1', 12.5, 6250], ['2', 4, null]])
})

// ---------------------------------------------------------------- 0.8.17 月结快照: 切月 / 拼段

describe('0.8.17 splitByMonths / composeValue', () => {
  const JAN = { id: '1', key: '2027-01', start: '2027-01-01', end: '2027-01-31', valueSettledAt: 'x' }
  const FEB = { id: '2', key: '2027-02', start: '2027-02-01', end: '2027-02-28', valueSettledAt: 'x' }

  test('整年: 已结算的 1、2 月整月, 其余实时; 没有已结算月 = 整段实时', () => {
    const r = splitByMonths('2027-01-01', '2027-12-31', [FEB, JAN])
    assert.deepEqual(r.whole.map(m => m.key), ['2027-01', '2027-02'])
    assert.deepEqual(r.partial, [])
    assert.deepEqual(r.live, [['2027-03-01', '2027-12-31']])
    assert.deepEqual(splitByMonths('2027-03-01', '2027-03-31', [JAN]), { whole: [], partial: [], live: [['2027-03-01', '2027-03-31']] })
  })

  test('跨月周: 1 月那几天是已结算月的一部分, 2 月那几天实时', () => {
    const r = splitByMonths('2027-01-25', '2027-02-07', [JAN])
    assert.deepEqual(r.whole, [])
    assert.deepEqual(r.partial.map(p => [p.month.key, p.start, p.end]), [['2027-01', '2027-01-25', '2027-01-31']])
    assert.deepEqual(r.live, [['2027-02-01', '2027-02-07']])
  })

  test('拼段: 1 月锁定 B 50000 + 2 月实时 B 25000 → 75000, 项目 / 功能去重, lockedParts', () => {
    const v = composeValue([
      { key: '2027-01', value: { method: 'B', hours: 10, amount: 50000, features: 1, projects: 1 }, projectIds: ['7'], featureIds: ['9'], locked: { method: 'B', settledAt: 's' } },
      { key: 'LIVE', value: { method: 'B', hours: 5, amount: 25000, features: 1, projects: 1 }, projectIds: ['7'], featureIds: ['9'], locked: null }
    ], 'B')
    assert.deepEqual({ amount: v.amount, hours: v.hours, projects: v.projects, features: v.features, partial: v.partial }, { amount: 75000, hours: 15, projects: 1, features: 1, partial: false })
    assert.deepEqual(v.lockedParts, [{ key: '2027-01', method: 'B', settledAt: 's' }])
    assert.equal(v.formula.composed, true)
    assert.deepEqual(v.formula.parts.map(p => [p.key, p.locked]), [['2027-01', true], ['LIVE', false]])
  })

  test('拼段: 1 月按 C 结算(没有金额)+ 2 月 B → 金额只算 2 月, 标 partial; 当前口径 C → 不出金额', () => {
    const parts = [
      { key: '2027-01', value: { method: 'C', hours: 10, amount: null, features: 0, projects: 1 }, projectIds: ['7'], featureIds: [], locked: { method: 'C' } },
      { key: 'LIVE', value: { method: 'B', hours: 5, amount: 25000, features: 0, projects: 1 }, projectIds: ['8'], featureIds: [], locked: null }
    ]
    const b = composeValue(parts, 'B')
    assert.deepEqual({ amount: b.amount, partial: b.partial, projects: b.projects }, { amount: 25000, partial: true, projects: 2 })
    assert.equal(composeValue(parts, 'C').amount, null)
  })

  test('只有一段: 原样返回, 带 locked(key + 口径)', () => {
    const v = composeValue([{ key: '2027-01', value: { method: 'B', hours: 6, amount: 60000 }, locked: { method: 'B', settledAt: 's' } }], 'A')
    assert.equal(v.amount, 60000)
    assert.deepEqual(v.locked, { key: '2027-01', method: 'B', settledAt: 's' })
  })
})
