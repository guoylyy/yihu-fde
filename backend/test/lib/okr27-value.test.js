// 0.8.16 OKR-23 交付价值折算 —— 纯规则(okr27ValueRules.js)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { valueOf, valueByProject, normalizeMethod, DEFAULT_VALUE_METHOD } from '../../src/services/okr27ValueRules.js'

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
