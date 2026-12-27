// 单测 - 0.8.13 OKR 2.0 P0-b2 纯规则: 复制上周的计划工时 / 带不带(okr27PlanRules.js)、年度自动锁定的锁定日与到期时刻(okr27Rules.js)
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { carryHours, carrySkipReason, normalizeTimePlan } from '../../src/services/okr27PlanRules.js'
import { yearLockDateOf, yearLockDue, endOfDayShanghai, ERR } from '../../src/services/okr27Rules.js'

describe('复制上周: 计划工时 = max(1, 上周计划 − 上周实际)(OKR-10)', () => {
  test('公式抽查 + 0.5 取整 + 下限 1h / 上限 40h', () => {
    assert.equal(carryHours(8, 3), 5)
    assert.equal(carryHours(6, 2.5), 3.5)
    assert.equal(carryHours(4, 0), 4)
    assert.equal(carryHours(2, 1.5), 1) // 0.5 → 最少 1h
    assert.equal(carryHours(3, 5), 1) // 超支了也带 1h
    assert.equal(carryHours(6, 2.25), 4) // 3.75 → 4(0.5 步长, 四舍五入)
    assert.equal(carryHours(6, 2.3), 3.5) // 3.7 → 3.5
    assert.equal(carryHours(null, 0), 1) // 上周没填计划工时
    assert.equal(carryHours(80, 0), 40)
  })

  test('带不带: 条目完成 / 功能 DONE·VERIFIED / 功能已删 / 文档作废不带; 事务类按条目状态', () => {
    const task = (status, extra = {}) => ({ status, deletedAt: null, ...extra })
    assert.equal(carrySkipReason({ kind: 'TASK' }, { status: 'DOING', task: task('IN_PROGRESS') }), null)
    assert.equal(carrySkipReason({ kind: 'TASK' }, { status: 'DOING', task: task('DONE') }), 'TASK_DONE') // 手标进行中但功能已完成
    assert.equal(carrySkipReason({ kind: 'TASK' }, { status: 'TODO', task: task('VERIFIED') }), 'TASK_DONE')
    assert.equal(carrySkipReason({ kind: 'TASK' }, { status: 'DONE', task: task('IN_PROGRESS') }), 'ITEM_DONE') // 手标完成
    assert.equal(carrySkipReason({ kind: 'TASK' }, { status: 'TODO', task: task('TODO', { deletedAt: new Date() }) }), 'TASK_GONE')
    assert.equal(carrySkipReason({ kind: 'TASK' }, { status: 'TODO', task: null }), 'TASK_GONE')
    assert.equal(carrySkipReason({ kind: 'CHORE' }, { status: 'TODO' }), null)
    assert.equal(carrySkipReason({ kind: 'CHORE' }, { status: 'DONE' }), 'ITEM_DONE')
    assert.equal(carrySkipReason({ kind: 'REQ_DOC' }, { status: 'TODO', doc: { status: 'APPROVED', deletedAt: null } }), null)
    assert.equal(carrySkipReason({ kind: 'REQ_DOC' }, { status: 'TODO', doc: { status: 'VOIDED', deletedAt: null } }), 'DOC_GONE')
    assert.equal(carrySkipReason({ kind: 'REQ_DOC' }, { status: 'DONE', doc: { status: 'APPROVED', deletedAt: null } }), 'ITEM_DONE')
  })

  test('保存时 carriedFromItemId 原样带上(只认数字 id)', () => {
    const { plan, errors } = normalizeTimePlan({ items: [
      { kind: 'TASK', taskId: '1', plannedHours: 2, carriedFromItemId: '88' },
      { kind: 'TASK', taskId: '2', plannedHours: 2, carriedFromItemId: 'x' },
      { kind: 'CHORE', workCategory: 'MEETING', plannedHours: 1 }
    ] })
    assert.deepEqual(errors, [])
    assert.deepEqual(plan.items.map(i => i.carriedFromItemId), ['88', null, null])
  })
})

describe('年度自动锁定(5.1)', () => {
  test('锁定日: 默认 Y-01-15; 设置落在 1–6 月算当年、7–12 月算下一年(提前锁); 坏值 / 别的年份按默认', () => {
    assert.equal(yearLockDateOf(2027, null), '2027-01-15')
    assert.equal(yearLockDateOf(2027, '2027-01-20'), '2027-01-20')
    assert.equal(yearLockDateOf(2027, '2026-12-25'), '2026-12-25')
    assert.equal(yearLockDateOf(2028, '2027-01-20'), '2028-01-15')
    assert.equal(yearLockDateOf(2027, '2027-02-30'), '2027-01-15') // 不存在的日期
    assert.equal(yearLockDateOf(2027, 'off'), '2027-01-15')
    assert.equal(yearLockDateOf(2027, '"2027-01-18"'), '2027-01-18') // JSON 字符串形态也认
  })

  test('到期: 锁定日 24:00(上海)与确认满 7 天两者先到; 提醒 = 到期前 3 天; 草稿 / 已锁定 → null', () => {
    assert.equal(endOfDayShanghai('2027-01-15').toISOString(), '2027-01-15T16:00:00.000Z')
    const sub = yearLockDue({ status: 'SUBMITTED' }, '2027-01-15')
    assert.equal(sub.reason, 'LOCK_DATE')
    assert.equal(sub.dueAt.toISOString(), '2027-01-15T16:00:00.000Z')
    assert.equal(sub.remindAt.toISOString(), '2027-01-12T16:00:00.000Z')
    const early = yearLockDue({ status: 'CONFIRMED', confirmedAt: '2027-01-02T02:00:00.000Z' }, '2027-01-15')
    assert.equal(early.reason, 'CONFIRMED_7D')
    assert.equal(early.dueAt.toISOString(), '2027-01-09T02:00:00.000Z')
    const late = yearLockDue({ status: 'CONFIRMED', confirmedAt: '2027-01-12T02:00:00.000Z' }, '2027-01-15')
    assert.equal(late.reason, 'LOCK_DATE') // 确认 + 7 天晚于锁定日
    assert.equal(yearLockDue({ status: 'DRAFT' }, '2027-01-15'), null)
    assert.equal(yearLockDue({ status: 'LOCKED' }, '2027-01-15'), null)
  })

  test('新错误码 8432–8434', () => {
    assert.deepEqual(ERR.TEAM_FORBIDDEN, { code: 8432, status: 403 })
    assert.deepEqual(ERR.REMIND_TOO_SOON, { code: 8433, status: 429 })
    assert.deepEqual(ERR.REMIND_NOT_NEEDED, { code: 8434, status: 409 })
  })
})
