// 0.8.8 需求文档执行状态(纯逻辑): 请求体校验 / 谁能改 / 能不能改 / 视图字段 / 列表筛选 where
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { parseExecBody, parseOwnerBody, canManageExec, execBlocker, execView, approverView, EXEC_STATUSES } from '../../src/services/reqdocExec.js'
import { listFilterWhere, timelineSummary, DocError } from '../../src/services/requirementDocs.js'

const NOW = new Date('2026-12-26T04:00:00Z')   // 北京时间 2026-12-26 12:00

describe('0.8.8 执行状态纯逻辑', () => {
  test('parseExecBody: LAUNCHED 默认今天(北京时间) / 指定过去日期 / 晚于今天 400; IN_PROGRESS 清日期; 其他值 400', () => {
    assert.equal(parseExecBody({ execStatus: 'LAUNCHED' }, NOW).launchedAt.toISOString().slice(0, 10), '2026-12-26')
    assert.equal(parseExecBody({ execStatus: 'launched', launchedAt: '2026-12-20' }, NOW).launchedAt.toISOString().slice(0, 10), '2026-12-20')
    // UTC 12-26 17:00 = 北京 12-27 01:00, 12-27 不算未来
    assert.doesNotThrow(() => parseExecBody({ execStatus: 'LAUNCHED', launchedAt: '2026-12-27' }, new Date('2026-12-26T17:00:00Z')))
    assert.throws(() => parseExecBody({ execStatus: 'LAUNCHED', launchedAt: '2026-12-27' }, NOW), e => e instanceof DocError && e.kind === 'VALIDATION')
    assert.throws(() => parseExecBody({ execStatus: 'LAUNCHED', launchedAt: '2026/12/20' }, NOW), e => e.kind === 'VALIDATION')
    assert.deepEqual(parseExecBody({ execStatus: 'IN_PROGRESS', launchedAt: '2026-12-20' }, NOW), { execStatus: 'IN_PROGRESS', launchedAt: null })
    for (const v of ['NOT_STARTED', '', 'DONE', undefined]) assert.throws(() => parseExecBody({ execStatus: v }, NOW), e => e.kind === 'VALIDATION')
  })

  test('parseOwnerBody: id 字符串 / 数字 → BigInt; null / 空串 = 清空; 非法 400', () => {
    assert.equal(parseOwnerBody({ ownerId: '12' }), 12n)
    assert.equal(parseOwnerBody({ ownerId: 7 }), 7n)
    assert.equal(parseOwnerBody({ ownerId: null }), null)
    assert.equal(parseOwnerBody({ ownerId: '' }), null)
    for (const v of ['abc', 0, -3, undefined]) assert.throws(() => parseOwnerBody({ ownerId: v }), e => e.kind === 'VALIDATION')
  })

  test('canManageExec: ADMIN / 本项目负责人; 其他人不行', () => {
    assert.equal(canManageExec({ userId: 1n, role: 'ADMIN', managerId: 9n }), true)
    assert.equal(canManageExec({ userId: 9n, role: 'MANAGER', managerId: '9' }), true)
    assert.equal(canManageExec({ userId: 3n, role: 'MANAGER', managerId: 9n }), false)
    assert.equal(canManageExec({ userId: 3n, role: 'FDE_ENGINEER', managerId: null }), false)
    assert.equal(canManageExec({ role: 'ADMIN' }), false)
  })

  test('execBlocker: 已删 409 DOC_DELETED / 已作废 409 DOC_VOIDED / 未批准 409 EXEC_NOT_ALLOWED(负责人不限评审状态)', () => {
    assert.equal(execBlocker({ status: 'APPROVED' }), null)
    assert.equal(execBlocker({ status: 'LEGACY' }), null)
    assert.equal(execBlocker({ status: 'APPROVED', deletedAt: new Date() }).kind, 'DOC_DELETED')
    assert.equal(execBlocker({ status: 'VOIDED' }).kind, 'DOC_VOIDED')
    for (const s of ['DRAFT', 'PENDING_REVIEW', 'REJECTED']) {
      assert.equal(execBlocker({ status: s }).kind, 'EXEC_NOT_ALLOWED')
      assert.equal(execBlocker({ status: s }, { forOwner: true }), null)
    }
    assert.equal(execBlocker({ status: 'VOIDED' }, { forOwner: true }).kind, 'DOC_VOIDED')
  })

  test('execView / approverView: 负责人名字、批准人(名字优先查 users, 回落 operatorName)、isOverdue 跟 timeline', () => {
    const names = new Map([['5', '王五'], ['8', '李四']])
    const doc = { execStatus: 'LAUNCHED', launchedAt: new Date('2026-12-26'), ownerId: 5n, status: 'APPROVED', startedAt: '2026-12-01', launchAt: '2026-12-20' }
    const v = execView(doc, { names, approval: { operatorId: 8n, operatorName: '旧名', decidedAt: new Date('2026-12-02T03:00:00Z') }, timeline: timelineSummary(doc, NOW) })
    assert.deepEqual({ ...v, approvedAt: v.approvedAt.toISOString() }, {
      execStatus: 'LAUNCHED', launchedAt: '2026-12-26', ownerId: 5n, ownerName: '王五',
      approvedBy: 8n, approvedByName: '李四', approvedAt: '2026-12-02T03:00:00.000Z', isOverdue: false
    })
    const late = { ...doc, execStatus: 'IN_PROGRESS', launchedAt: null }
    assert.equal(execView(late, { timeline: timelineSummary(late, NOW) }).isOverdue, true)
    assert.equal(execView({}, {}).execStatus, 'NOT_STARTED', '老数据没有列 → 待开始')
    assert.equal(approverView({ operatorId: 99n, operatorName: '离职的人', decidedAt: null }).approvedByName, '离职的人')
    assert.deepEqual(approverView(null), { approvedBy: null, approvedByName: null, approvedAt: null })
  })

  test('listFilterWhere: execStatus 单个 / 逗号多选 / 数组, 与 status 叠加; 非法 400', () => {
    assert.deepEqual(listFilterWhere({ execStatus: 'LAUNCHED' }).execStatus, { in: ['LAUNCHED'] })
    assert.deepEqual(listFilterWhere({ execStatus: 'in_progress,NOT_STARTED' }).execStatus, { in: ['IN_PROGRESS', 'NOT_STARTED'] })
    assert.deepEqual(listFilterWhere({ execStatus: ['LAUNCHED', 'IN_PROGRESS'] }).execStatus, { in: ['LAUNCHED', 'IN_PROGRESS'] })
    const w = listFilterWhere({ execStatus: 'LAUNCHED', status: 'APPROVED' })
    assert.deepEqual([w.status, w.execStatus, w.deletedAt], [{ in: ['APPROVED'] }, { in: ['LAUNCHED'] }, null])
    assert.equal(listFilterWhere({}).execStatus, undefined)
    assert.throws(() => listFilterWhere({ execStatus: 'DONE' }), e => e.kind === 'VALIDATION')
    assert.deepEqual(EXEC_STATUSES, ['NOT_STARTED', 'IN_PROGRESS', 'LAUNCHED'])
  })
})
