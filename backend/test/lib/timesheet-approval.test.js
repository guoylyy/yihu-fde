// 0.8.5 工时审批台纯函数: status 归一 / 卡片状态 / 驳回原因 / 回复内容校验
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeStatus, cardStatus, checkRejectReason, checkCommentContent, todayYmd, QUEUE_STATUSES } from '../../src/services/timesheetApproval.js'

describe('services/timesheetApproval.js', () => {
  test('normalizeStatus: 缺省 PENDING; SUBMITTED 视同 PENDING; 不分大小写; 非法 null', () => {
    assert.equal(normalizeStatus(), 'PENDING')
    assert.equal(normalizeStatus('submitted'), 'PENDING')
    assert.equal(normalizeStatus('approved'), 'APPROVED')
    assert.equal(normalizeStatus('ALL'), 'ALL')
    assert.equal(normalizeStatus('DRAFT'), null, '草稿不进审批台')
    assert.deepEqual(QUEUE_STATUSES.ALL, ['SUBMITTED', 'APPROVED', 'REJECTED'])
  })
  test('cardStatus: 有待审 → PENDING; 否则有驳回 → REJECTED; 否则 APPROVED', () => {
    assert.equal(cardStatus([{ status: 'APPROVED' }, { status: 'SUBMITTED' }, { status: 'REJECTED' }]), 'PENDING')
    assert.equal(cardStatus([{ status: 'APPROVED' }, { status: 'REJECTED' }]), 'REJECTED')
    assert.equal(cardStatus([{ status: 'APPROVED' }]), 'APPROVED')
  })
  test('checkRejectReason: 必填(去空白), ≤500 字(按字符数, 中文不按字节)', () => {
    assert.ok(checkRejectReason(''))
    assert.ok(checkRejectReason('   '))
    assert.ok(checkRejectReason(undefined))
    assert.equal(checkRejectReason('字'.repeat(500)), null)
    assert.ok(checkRejectReason('字'.repeat(501)))
    assert.equal(checkRejectReason('  内容笼统 '), null)
  })
  test('checkCommentContent: 必填, ≤1000 字', () => {
    assert.ok(checkCommentContent(''))
    assert.equal(checkCommentContent('收到'), null)
    assert.ok(checkCommentContent('a'.repeat(1001)))
  })
  test('todayYmd: 本地日期', () => {
    assert.equal(todayYmd(new Date(2026, 11, 23, 23, 59)), '2026-12-23')
    assert.equal(todayYmd(new Date(2026, 0, 2, 0, 1)), '2026-01-02')
  })
})
