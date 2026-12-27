// 单元测试 - 0.8.10 OKR 2.0 周时间规划纯规则(okr27PlanRules.js): 可用工时 / 迟交 / 规整 / 提交校验 / 新旧切换判定
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseWorkdayConfig, weekWorkdays, defaultAvailableHours, isLateSubmit, deadlineOf, normalizeTimePlan, duplicateItems,
  planSummary, submitErrors, autoItemStatus, weeklySwitchState, isBridgeWeek, parseYearRanges, switchMessage, CATEGORY_LABEL
} from '../../src/services/okr27PlanRules.js'
import { weekRange } from '../../src/services/okrRules.js'

const task = (taskId, h, extra = {}) => ({ kind: 'TASK', taskId: String(taskId), plannedHours: h, krId: '9', ...extra })
const chore = (cat, h, extra = {}) => ({ kind: 'CHORE', workCategory: cat, plannedHours: h, ...extra })

describe('可用工时(OKR-06)', () => {
  test('默认 = 工作日 × 8h: 2027-W01(01-04 起)= 40h; 配了节假日 / 调休按配置', () => {
    assert.equal(defaultAvailableHours('2027-01-04'), 40)
    assert.deepEqual(weekWorkdays('2027-01-04'), ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08'])
    // 2026-W53: 01-01(周五)放假 → 32h; 调休周日上班 → +8h
    const cfg = parseWorkdayConfig(JSON.stringify({ holidays: ['2027-01-01'], workdays: ['2027-01-03'] }))
    assert.equal(defaultAvailableHours('2026-12-28', cfg), 40)
    assert.equal(defaultAvailableHours('2026-12-28', parseWorkdayConfig({ holidays: ['2027-01-01'] })), 32)
    assert.equal(defaultAvailableHours('2027-01-04', parseWorkdayConfig('坏 json')), 40)
  })
})

describe('迟交(OKR-09 / 5.5)', () => {
  const mon = weekRange(2027, 2).start // 2027-01-11 00:00 上海
  test('周一 24:00 之前不算迟交, 之后算; 首周不计迟交, 截止放到周三 24:00', () => {
    assert.equal(isLateSubmit(mon, new Date(mon.getTime() + 23.9 * 3600e3)), false)
    assert.equal(isLateSubmit(mon, new Date(mon.getTime() + 24 * 3600e3)), true)
    assert.equal(isLateSubmit(mon, new Date(mon.getTime() + 5 * 24 * 3600e3), { firstWeek: true }), false)
    const w1 = weekRange(2027, 1).start
    assert.equal(deadlineOf(w1, { firstWeek: true }).toISOString(), '2027-01-06T16:00:00.000Z', '01-06 24:00 上海')
    assert.equal(deadlineOf(mon).toISOString(), '2027-01-11T16:00:00.000Z')
  })
})

describe('规整(PUT 的格式校验)', () => {
  test('可用工时: 默认值不用写原因; 改成 32 不写原因 → AVAILABLE_REASON_REQUIRED; 选了「请假」通过; 「其他」要写文字', () => {
    const ok = normalizeTimePlan({ items: [] }, { defaultHours: 40 })
    assert.equal(ok.errors.length, 0)
    assert.equal(ok.plan.availableHours, 40)
    const bad = normalizeTimePlan({ availableHours: 32, items: [] }, { defaultHours: 40 })
    assert.equal(bad.errors[0].name, 'AVAILABLE_REASON_REQUIRED')
    assert.match(bad.errors[0].message, /可用工时改成了 32h（默认 40h），要选原因/)
    const leave = normalizeTimePlan({ availableHours: 32, availableReasonType: 'LEAVE', availableReason: '请假 1 天', items: [] }, { defaultHours: 40 })
    assert.equal(leave.errors.length, 0)
    assert.equal(leave.plan.availableReasonType, 'LEAVE')
    const other = normalizeTimePlan({ availableHours: 36, availableReasonType: 'OTHER', items: [] }, { defaultHours: 40 })
    assert.equal(other.errors[0].name, 'AVAILABLE_REASON_REQUIRED')
    // 改回默认值: 原因清空
    const back = normalizeTimePlan({ availableHours: 40, availableReasonType: 'LEAVE', availableReason: 'x', items: [] }, { defaultHours: 40 })
    assert.equal(back.plan.availableReasonType, null)
    assert.equal(back.plan.availableReason, null)
    assert.equal(normalizeTimePlan({ availableHours: 33.3, availableReasonType: 'LEAVE', items: [] }, { defaultHours: 40 }).errors[0].name, 'PLAN_INVALID')
  })

  test('条目: 计划工时 0.5–40 且 0.5 步长; 类型 / 分类; 草稿可以先不填工时; 事务类默认未归属, 说明 = 分类名', () => {
    const r = normalizeTimePlan({ items: [task(1, 8), task(2, null), chore('MEETING', 4, { krId: null })] }, { defaultHours: 40 })
    assert.equal(r.errors.length, 0)
    assert.equal(r.plan.items[1].plannedHours, null)
    assert.equal(r.plan.items[2].unassignedReason, CATEGORY_LABEL.MEETING)
    for (const h of [0, 0.3, 40.5, 7.25, -1]) {
      const e = normalizeTimePlan({ items: [task(1, h)] }, { defaultHours: 40 }).errors
      assert.equal(e[0]?.name, 'PLAN_INVALID', `计划工时 ${h} 应拦`)
      assert.equal(e[0].path, 'items.0.plannedHours')
    }
    assert.equal(normalizeTimePlan({ items: [task(1, 0.5), task(2, 40)] }, { defaultHours: 40 }).errors.length, 0)
    assert.equal(normalizeTimePlan({ items: [{ kind: 'X' }] }, { defaultHours: 40 }).errors[0].path, 'items.0.kind')
    assert.equal(normalizeTimePlan({ items: [chore('LUNCH', 1)] }, { defaultHours: 40 }).errors[0].path, 'items.0.workCategory')
    assert.equal(normalizeTimePlan({ items: [task(1, 2, { krId: null, unassignedReason: 'x'.repeat(101) })] }, { defaultHours: 40 }).errors[0].name, 'UNASSIGNED_REASON_REQUIRED')
    // 挂了 KR 的条目不留未归属说明; 手动状态
    const m = normalizeTimePlan({ items: [task(1, 2, { unassignedReason: '不该留', status: 'DONE', statusSource: 'MANUAL' })] }, { defaultHours: 40 })
    assert.equal(m.plan.items[0].unassignedReason, null)
    assert.deepEqual([m.plan.items[0].status, m.plan.items[0].statusSource], ['DONE', 'MANUAL'])
    assert.equal(normalizeTimePlan({ items: [task(1, 2, { status: 'DONE' })] }, { defaultHours: 40 }).plan.items[0].statusSource, 'AUTO')
  })

  test('重复: 同一功能 / 同一份文档第二次出现才报; 事务类可以重复', () => {
    const d = duplicateItems([task(1, 1), task(2, 1), task(1, 2), { kind: 'REQ_DOC', requirementDocId: '5' }, { kind: 'REQ_DOC', requirementDocId: '5' }, chore('MEETING', 1), chore('MEETING', 1)])
    assert.deepEqual(d.map(x => [x.path, x.kind, x.id]), [['items.2', 'TASK', '1'], ['items.4', 'REQ_DOC', '5']])
  })
})

describe('提交校验(OKR-09)', () => {
  test('合计 > 可用 → PLAN_OVER_CAPACITY, 提示原文带小时数', () => {
    const e = submitErrors([task(1, 20), task(2, 20), chore('MEETING', 6, { unassignedReason: '例会周报' })], 40)
    assert.equal(e[0].name, 'PLAN_OVER_CAPACITY')
    assert.equal(e[0].message, '计划 46h 超过本周可用 40h，请减 6h 或调整可用工时')
    assert.deepEqual(e[0].data, { plannedHours: 46, availableHours: 40, overHours: 6 })
    assert.deepEqual(submitErrors([task(1, 20), task(2, 20)], 40), [])
  })

  test('没填工时 / 空规划 → PLAN_INVALID; 没挂功能或文档(事务类除外)→ ITEM_TARGET_REQUIRED', () => {
    assert.equal(submitErrors([], 40)[0].name, 'PLAN_INVALID')
    assert.equal(submitErrors([task(1, null)], 40)[0].path, 'items.0.plannedHours')
    const e = submitErrors([{ kind: 'TASK', taskId: null, plannedHours: 2, krId: '9' }, chore('ROUTINE', 2, { unassignedReason: '日常事务' })], 40)
    assert.deepEqual(e.map(x => x.name), ['ITEM_TARGET_REQUIRED'])
  })

  test('没挂 KR: 说明 4–100 字才过(UNASSIGNED_REASON_REQUIRED); 有说明的未归属不拦', () => {
    assert.equal(submitErrors([task(1, 2, { krId: null })], 40)[0].name, 'UNASSIGNED_REASON_REQUIRED')
    assert.equal(submitErrors([task(1, 2, { krId: null, unassignedReason: '三个字' })], 40)[0].name, 'UNASSIGNED_REASON_REQUIRED')
    assert.deepEqual(submitErrors([task(1, 2, { krId: null, unassignedReason: '临时支援客户' })], 40), [])
  })

  test('汇总: 未归属条数 / 小时 / 占比', () => {
    const s = planSummary([task(1, 8), task(2, 8), chore('MEETING', 4, { krId: null })], 32)
    assert.deepEqual(
      [s.plannedHours, s.remainingHours, s.over, s.unassignedCount, s.unassignedHours, s.unassignedRatio],
      [20, 12, false, 1, 4, 0.2]
    )
  })
})

describe('条目状态 / 新旧切换', () => {
  test('AUTO 状态跟功能 / 文档走; 事务类保持', () => {
    assert.equal(autoItemStatus({ kind: 'TASK' }, { task: { status: 'IN_PROGRESS' } }), 'DOING')
    assert.equal(autoItemStatus({ kind: 'TASK' }, { task: { status: 'VERIFIED' } }), 'DONE')
    assert.equal(autoItemStatus({ kind: 'TASK' }, { task: { status: 'QUEUED' } }), 'TODO')
    assert.equal(autoItemStatus({ kind: 'REQ_DOC' }, { doc: { execStatus: 'LAUNCHED' } }), 'DONE')
    assert.equal(autoItemStatus({ kind: 'REQ_DOC' }, { doc: { execStatus: 'IN_PROGRESS', acceptedAt: null } }), 'TODO')
    assert.equal(autoItemStatus({ kind: 'CHORE', status: 'DOING' }), 'DOING')
  })

  test('切换三态(0.8.10a): 整周在起始日前 ARCHIVED; 跨起始日的 2026-W53 照旧可写(null); 周一不早于起始日 RETIRED; off 回滚; 测试放行年份', () => {
    const opt = { startDate: '2027-01-01' }
    assert.equal(weeklySwitchState('2026-12-07', opt), 'ARCHIVED') // 2026-W50
    assert.equal(weeklySwitchState('2026-12-21', opt), 'ARCHIVED') // 2026-W52(周日 12-27 仍在起始日前)
    assert.equal(weeklySwitchState('2026-12-28', opt), null) // 2026-W53: 12-28 ~ 01-03 跨过起始日 → 旧周 OKR 照旧可写
    assert.equal(weeklySwitchState('2027-01-04', opt), 'RETIRED') // 2027-W01
    assert.equal(weeklySwitchState('2027-01-11', opt), 'RETIRED')
    // 边界: 起始日正好是周日 / 周一
    assert.equal(weeklySwitchState('2026-12-28', { startDate: '2027-01-03' }), null) // 周日 = 起始日 → 桥接
    assert.equal(weeklySwitchState('2026-12-28', { startDate: '2027-01-04' }), 'ARCHIVED') // 起始日是下周一 → 整周在前
    assert.equal(weeklySwitchState('2027-01-04', { startDate: '2027-01-04' }), 'RETIRED')
    assert.ok(isBridgeWeek('2026-12-28', '2027-01-01'))
    assert.ok(!isBridgeWeek('2026-12-21', '2027-01-01') && !isBridgeWeek('2027-01-04', '2027-01-01') && !isBridgeWeek('2026-12-28', null))
    assert.equal(weeklySwitchState('2027-01-04', { ...opt, enabled: false }), null)
    const by = parseYearRanges('2000-2002, 2990 ,坏,2999-2998')
    assert.deepEqual([...by].sort(), [2000, 2001, 2002, 2990, 2998, 2999])
    assert.equal(weeklySwitchState('2001-03-05', { ...opt, year: 2001, bypassYears: by }), null)
    assert.equal(weeklySwitchState('2026-12-07', { ...opt, year: 2026, bypassYears: by }), 'ARCHIVED')
    assert.equal(switchMessage('ARCHIVED', '2027-01-01'), '2026 年及以前的周 OKR 已归档，只读')
    assert.equal(switchMessage('RETIRED', '2027-01-01'), '2027 年起周 OKR 停用，请提交时间规划')
  })
})
