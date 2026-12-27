// 单元测试 - 0.8.14 OKR 2.0 P1-a 纯规则: 复核 / 备注入参(OKR-17)、规划修改 diff 与原因(OKR-18)、结算卡验收状态 / 按 KR 汇总(OKR-19)
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { checkReviewInput, checkNoteInput } from '../../src/services/okr27Review.js'
import { planChangeDiff, checkChangeReason, targetKey } from '../../src/services/okr27PlanChange.js'
import { acceptanceState, hoursByKr } from '../../src/services/okr27Settlement.js'

const names = {
  item: it => (it.kind === 'TASK' ? `功能 ${{ 1: 'A', 2: 'B', 3: 'C' }[it.taskId]}` : it.kind === 'REQ_DOC' ? `文档 D${it.requirementDocId}` : `事务 ${it.workCategory}`),
  kr: id => ({ 10: 'O1 › KR 甲', 11: 'O1 › KR 乙' })[id] || null
}
const plan = (items, extra = {}) => ({ availableHours: 40, availableReasonType: null, availableReason: null, items, ...extra })

describe('OKR-17 复核 / 备注入参', () => {
  test('复核: 0–1 之间 + 原因 10–500 字; 不写原因 / 9 字 / 越界 / 非数字 → 422 带 path', () => {
    assert.deepEqual(checkReviewInput({ reviewedProgress: '0.85', reason: '  客户现场验收已通过了  ' }), { progress: 0.85, reason: '客户现场验收已通过了' })
    assert.deepEqual(checkReviewInput({ reviewedProgress: 0, reason: '一二三四五六七八九十' }).progress, 0)
    const bad = (input, path) => assert.throws(() => checkReviewInput(input), e => e.status === 422 && e.code === 8435 && e.data.errors.some(x => x.path === path))
    bad({ reviewedProgress: 0.8 }, 'reason')
    bad({ reviewedProgress: 0.8, reason: '一二三四五六七八九' }, 'reason')
    bad({ reviewedProgress: 0.8, reason: '字'.repeat(501) }, 'reason')
    bad({ reviewedProgress: 1.01, reason: '一二三四五六七八九十' }, 'reviewedProgress')
    bad({ reviewedProgress: -0.1, reason: '一二三四五六七八九十' }, 'reviewedProgress')
    bad({ reviewedProgress: 'abc', reason: '一二三四五六七八九十' }, 'reviewedProgress')
    bad({ reviewedProgress: '', reason: '一二三四五六七八九十' }, 'reviewedProgress')
  })

  test('备注: 去首尾空白, 空 = 清掉, 500 字以内; 501 字 / 非文字 422', () => {
    assert.equal(checkNoteInput('  本月受客户延期影响  '), '本月受客户延期影响')
    assert.equal(checkNoteInput(''), '')
    assert.equal(checkNoteInput(null), '')
    assert.equal(checkNoteInput('字'.repeat(500)).length, 500)
    assert.throws(() => checkNoteInput('字'.repeat(501)), e => e.status === 422 && e.code === 8437)
    assert.throws(() => checkNoteInput({ a: 1 }), e => e.status === 422)
  })
})

describe('OKR-18 规划修改 diff', () => {
  const A = { id: '100', kind: 'TASK', taskId: '1', plannedHours: '8.00', krId: '10', expectedOutput: null }
  const B = { kind: 'TASK', taskId: '2', plannedHours: 4, krId: '10' }

  test('改小时 + 新增 + 改可用工时: 「功能 A 计划 8h → 12h」「新增 功能 B 4h」「可用工时 40h → 36h」', () => {
    const d = planChangeDiff(plan([A]), plan([{ ...A, plannedHours: 12 }, B], { availableHours: 36, availableReasonType: 'LEAVE', availableReason: '周五请假' }), names)
    assert.deepEqual(d.map(x => x.line), ['可用工时 40h → 36h', '可用工时原因 （空） → 请假（周五请假）', '功能 A 计划 8h → 12h', '新增 功能 B 4h'])
    const h = d.find(x => x.field === 'plannedHours')
    assert.deepEqual([h.action, h.targetType, h.before, h.after], ['TIME_ITEM_UPDATE', 'TIME_ITEM', '8h', '12h'])
    assert.equal(d.find(x => x.field === 'availableHours').targetType, 'TIME_PLAN')
    const add = d.find(x => x.action === 'TIME_ITEM_ADD')
    assert.deepEqual([add.before, add.after], [null, '功能 B 4h · O1 › KR 甲'])
  })

  test('换 KR / 删条目 / 改预期产出; 只改状态和顺序 → 没有改动', () => {
    const C = { id: '101', kind: 'CHORE', workCategory: 'MEETING', plannedHours: 2, krId: null, unassignedReason: '会议沟通' }
    const d = planChangeDiff(plan([A, C]), plan([{ ...A, krId: '11', expectedOutput: '导出上线' }]), names)
    assert.deepEqual(d.map(x => [x.action, x.field, x.before, x.after]), [
      ['TIME_ITEM_UPDATE', 'krId', 'O1 › KR 甲', 'O1 › KR 乙'],
      ['TIME_ITEM_UPDATE', 'expectedOutput', '（空）', '导出上线'],
      ['TIME_ITEM_REMOVE', 'item', '事务 MEETING 2h · 未归属', null]
    ])
    assert.deepEqual(planChangeDiff(plan([A, C]), plan([{ ...C, status: 'DONE', statusSource: 'MANUAL' }, { ...A, status: 'DONE' }]), names), [])
  })

  test('没带 id 的新条目按「同一目标」认领被删的旧条目 → 算修改不算增删; KR 取不到名字回落 id; 挂 KR → 未归属', () => {
    const d = planChangeDiff(plan([A]), plan([{ kind: 'TASK', taskId: '1', plannedHours: 8, krId: null, unassignedReason: '临时支援' }]), { item: names.item })
    assert.deepEqual(d.map(x => [x.action, x.field, x.before, x.after]), [['TIME_ITEM_UPDATE', 'krId', 'KR #10', '未归属']])
    assert.equal(targetKey({ kind: 'REQ_DOC', requirementDocId: 5 }), 'D5')
    assert.equal(targetKey({ kind: 'CHORE', workCategory: 'ROUTINE' }), 'CROUTINE')
  })

  test('原因 4–200 字, 否则 422 CHANGE_REASON_REQUIRED', () => {
    assert.equal(checkChangeReason('  客户追加  '), '客户追加')
    for (const bad of [undefined, '', '改了', '字'.repeat(201)]) {
      assert.throws(() => checkChangeReason(bad), e => e.status === 422 && e.code === 8438)
    }
  })
})

describe('OKR-19 结算卡', () => {
  test('验收状态: VERIFIED / 归档 / 文档签回 = 已验收; DONE = 待验收; 回到未完成 = 打回', () => {
    assert.equal(acceptanceState({ status: 'VERIFIED' }), 'ACCEPTED')
    assert.equal(acceptanceState({ status: 'ARCHIVED' }), 'ACCEPTED')
    assert.equal(acceptanceState({ status: 'DONE' }, { acceptedAt: new Date() }), 'ACCEPTED')
    assert.equal(acceptanceState({ status: 'DONE' }, { acceptedAt: new Date(), deletedAt: new Date() }), 'PENDING')
    assert.equal(acceptanceState({ status: 'DONE' }), 'PENDING')
    assert.equal(acceptanceState({ status: 'IN_PROGRESS' }), 'REJECTED')
    assert.equal(acceptanceState({ status: 'REWORK' }), 'REJECTED')
  })

  test('按 KR 汇总: 同一 KR 的条目相加, 没挂的进未归属, 计划外单列; 合计按分累加误差 0', () => {
    const r = hoursByKr([{ krId: '10', actualHours: 0.1 }, { krId: '10', actualHours: 0.2 }, { krId: null, actualHours: 3 }, { krId: '11', actualHours: 0 }], 2)
    assert.deepEqual(r.rows, [{ krId: '10', hours: 0.3 }, { krId: null, hours: 3 }, { krId: '11', hours: 0 }])
    assert.equal(r.unplannedHours, 2)
    assert.deepEqual(hoursByKr([], 0), { rows: [], unplannedHours: 0 })
  })
})
