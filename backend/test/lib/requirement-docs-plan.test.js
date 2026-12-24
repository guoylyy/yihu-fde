// 0.7.0 P2-a 功能排序 / 粗排计划 / 交付清单导出的纯逻辑(不连库)
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parsePlanBody, checkReorderIds, planText, completionRate, DONE_STATUSES, DocError, PLAN_EDITABLE_STATUSES
} from '../../src/services/requirementDocs.js'
import { rfc5987, attachmentDisposition, EXPORT_COLUMNS } from '../../src/routes/fde/delivery.js'

const kindOf = fn => { try { fn(); return null } catch (e) { assert.ok(e instanceof DocError); return e.kind } }

describe('粗排计划 parsePlanBody: 三档 / 日期二选一', () => {
  test('设档清日期, 设日期清档, null 清空', () => {
    assert.deepEqual(parsePlanBody({ planBucket: 'THIS_WEEK' }), { planBucket: 'THIS_WEEK', dueDate: null })
    const d = parsePlanBody({ dueDate: '2026-12-20' })
    assert.equal(d.planBucket, null)
    assert.equal(d.dueDate.toISOString(), '2026-12-20T00:00:00.000Z')
    assert.deepEqual(parsePlanBody({ planBucket: null }), { planBucket: null, dueDate: null })
    assert.deepEqual(parsePlanBody({ planBucket: '', dueDate: null }), { planBucket: null, dueDate: null })
    // 一个给值一个给 null: 以给值的为准
    assert.equal(parsePlanBody({ planBucket: 'NEXT_WEEK', dueDate: null }).planBucket, 'NEXT_WEEK')
  })
  test('非法: 什么都没给 / 两个都给 / 未知档 / 日期格式或日历不对 → VALIDATION', () => {
    for (const b of [undefined, {}, { planBucket: 'THIS_WEEK', dueDate: '2026-12-20' }, { planBucket: 'TODAY' },
      { dueDate: '2026-2-3' }, { dueDate: '2026-02-30' }, { dueDate: '2026-13-01' }, { dueDate: 'tomorrow' }]) {
      assert.equal(kindOf(() => parsePlanBody(b)), 'VALIDATION', JSON.stringify(b))
    }
  })
  test('LEGACY / 评审中不能改计划', () => {
    assert.deepEqual(PLAN_EDITABLE_STATUSES, ['DRAFT', 'REJECTED', 'APPROVED'])
  })
  test('planText: 档名优先, 否则日期, 都没有空串', () => {
    assert.equal(planText({ planBucket: 'THIS_WEEK' }), '本周')
    assert.equal(planText({ planBucket: 'NEXT_WEEK', dueDate: new Date('2026-12-20') }), '下周')
    assert.equal(planText({ planBucket: 'THIS_MONTH' }), '本月')
    assert.equal(planText({ dueDate: new Date('2026-12-20T00:00:00Z') }), '2026-12-20')
    assert.equal(planText({}), '')
    assert.equal(planText(null), '')
  })
})

describe('排序 checkReorderIds: 恰好等于当前全部功能', () => {
  const cur = [11n, 12n, 13n]
  test('同一集合换顺序 → BigInt 数组(新顺序)', () => {
    assert.deepEqual(checkReorderIds(['13', 11, '12'], cur), [13n, 11n, 12n])
    assert.deepEqual(checkReorderIds([], []), [])
  })
  test('少 / 多 / 重复 / 陌生 id → REORDER_MISMATCH; 不是数组 → VALIDATION', () => {
    assert.equal(kindOf(() => checkReorderIds(['11', '12'], cur)), 'REORDER_MISMATCH')
    assert.equal(kindOf(() => checkReorderIds(['11', '12', '13', '14'], cur)), 'REORDER_MISMATCH')
    assert.equal(kindOf(() => checkReorderIds(['11', '12', '12'], cur)), 'REORDER_MISMATCH')
    assert.equal(kindOf(() => checkReorderIds(['11', '12', '99'], cur)), 'REORDER_MISMATCH')
    assert.equal(kindOf(() => checkReorderIds(['11', '12', 'abc'], cur)), 'REORDER_MISMATCH')
    assert.equal(kindOf(() => checkReorderIds('11,12,13', cur)), 'VALIDATION')
    assert.equal(kindOf(() => checkReorderIds(undefined, cur)), 'VALIDATION')
  })
})

describe('完成率口径', () => {
  test('完成 = DONE | VERIFIED | ARCHIVED; 完成率 = 完成数 / 全部', () => {
    assert.deepEqual(DONE_STATUSES, ['DONE', 'VERIFIED', 'ARCHIVED'])
    assert.equal(completionRate([{ status: 'DONE' }, { status: 'ARCHIVED' }, { status: 'TODO' }, { status: 'BLOCKED' }]), 50)
    assert.equal(completionRate([{ status: 'CLOSED' }]), 0)
  })
})

describe('交付清单导出的文件名 / 列', () => {
  test('RFC 5987: 中文与 ( ) \' * 都编码, 能原样解回', () => {
    const name = "交付清单_P(1)'x*_2026-12.csv"
    const enc = rfc5987(name)
    assert.ok(!/[()'*]/.test(enc), enc)
    assert.equal(decodeURIComponent(enc), name)
  })
  test('Content-Disposition: filename 是 ASCII 兜底, filename* 是 UTF-8 原名', () => {
    const cd = attachmentDisposition('交付清单_PRJ-01_2026-12.csv', 'delivery_PRJ-01_2026-12.csv')
    assert.equal(cd, `attachment; filename="delivery_PRJ-01_2026-12.csv"; filename*=UTF-8''${encodeURIComponent('交付清单_PRJ-01_2026-12.csv')}`)
    assert.match(attachmentDisposition('x', '项目"a;b'), /filename="___a_b"/)
  })
  test('列: 项目名称打头, 含计划列', () => {
    assert.equal(EXPORT_COLUMNS[0], '项目名称')
    assert.ok(EXPORT_COLUMNS.indexOf('计划') > EXPORT_COLUMNS.indexOf('验收标准'))
    assert.equal(EXPORT_COLUMNS.length, 13)   // 0.8.6 +文档开始时间 / 文档上线时间
  })
})
