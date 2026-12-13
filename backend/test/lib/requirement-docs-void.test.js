// 0.7.7 需求文档移除 / 作废的纯逻辑: 删除前状态校验 / 谁能删 / 作废申请参数 / 功能处理 / 列表筛选
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  assertDeletable, canDeleteDoc, parseVoidRequestBody, voidTaskPatch, listFilterWhere, DocError,
  DOC_STATUSES, ACTION_LABELS, STATUS_LABELS, buildExportMarkdown
} from '../../src/services/requirementDocs.js'

const kindOf = fn => { try { fn(); return null } catch (e) { assert.ok(e instanceof DocError); return { kind: e.kind, data: e.data, message: e.message } } }

test('状态机含 VOIDED, 审批轨迹动作有中文名', () => {
  assert.ok(DOC_STATUSES.includes('VOIDED'))
  assert.equal(STATUS_LABELS.VOIDED, '已作废')
  assert.equal(ACTION_LABELS.VOID_SUBMIT, '申请作废')
  assert.equal(ACTION_LABELS.VOID_APPROVE, '批准作废')
  assert.equal(ACTION_LABELS.VOID_REJECT, '驳回作废')
})

test('assertDeletable: 草稿 / 已驳回能删; 审批中 next=REVOKE; 已批准 next=VOID; 其余 409 无 next', () => {
  assert.equal(kindOf(() => assertDeletable('DRAFT')), null)
  assert.equal(kindOf(() => assertDeletable('REJECTED')), null)
  const p = kindOf(() => assertDeletable('PENDING_REVIEW'))
  assert.equal(p.kind, 'DELETE_NOT_ALLOWED')
  assert.equal(p.data.next, 'REVOKE')
  assert.match(p.message, /撤回/)
  assert.equal(kindOf(() => assertDeletable('APPROVED')).data.next, 'VOID')
  assert.equal(kindOf(() => assertDeletable('VOIDED')).data.next, null)
  assert.equal(kindOf(() => assertDeletable('LEGACY')).kind, 'DELETE_NOT_ALLOWED')
})

test('canDeleteDoc: 创建人 / 提交人 / ADMIN / 项目负责人; 别人不行', () => {
  const doc = { createdBy: 10n, submittedBy: 11n }
  assert.equal(canDeleteDoc(doc, { userId: 10, role: 'FDE_ENGINEER' }), true)
  assert.equal(canDeleteDoc(doc, { userId: '11', role: 'FDE_ENGINEER' }), true)
  assert.equal(canDeleteDoc(doc, { userId: 99, role: 'ADMIN' }), true)
  assert.equal(canDeleteDoc(doc, { userId: 7, role: 'MANAGER', managerId: 7n }), true)
  assert.equal(canDeleteDoc(doc, { userId: 8, role: 'MANAGER', managerId: 7n }), false)
  assert.equal(canDeleteDoc(doc, { userId: 12, role: 'FDE_ENGINEER' }), false)
  assert.equal(canDeleteDoc({ createdBy: 10n, submittedBy: null }, { userId: null, role: 'FDE_ENGINEER' }), false)
})

test('parseVoidRequestBody: 原因 ≥5 字(按字符数), handleFunctions 只能 DETACH / ARCHIVE(大小写不敏感)', () => {
  assert.deepEqual(parseVoidRequestBody({ reason: '  客户取消了  ', handleFunctions: 'detach' }), { reason: '客户取消了', handleFunctions: 'DETACH' })
  assert.deepEqual(parseVoidRequestBody({ reason: '方案整体换掉', handleFunctions: 'ARCHIVE' }).handleFunctions, 'ARCHIVE')
  assert.equal(kindOf(() => parseVoidRequestBody({ reason: '不要了', handleFunctions: 'DETACH' })).kind, 'VALIDATION')
  assert.equal(kindOf(() => parseVoidRequestBody({ reason: '     ', handleFunctions: 'DETACH' })).kind, 'VALIDATION')
  assert.equal(kindOf(() => parseVoidRequestBody({ reason: '理由足够长了', handleFunctions: 'DELETE' })).kind, 'VALIDATION')
  assert.equal(kindOf(() => parseVoidRequestBody({ reason: '理由足够长了' })).kind, 'VALIDATION')
  assert.equal(kindOf(() => parseVoidRequestBody(null)).kind, 'VALIDATION')
  assert.equal(kindOf(() => parseVoidRequestBody({ reason: 'x'.repeat(2001), handleFunctions: 'DETACH' })).kind, 'VALIDATION')
})

test('voidTaskPatch: DETACH 解绑 + 标记; ARCHIVE 归档(已归档不动, 保留原 archivedAt)', () => {
  const now = new Date('2026-12-13T08:00:00Z')
  assert.deepEqual(voidTaskPatch('DETACH', { status: 'DONE' }, 5n, now), { requirementDocId: null, detachedDocId: 5n, fromVoidedDoc: true })
  assert.deepEqual(voidTaskPatch('ARCHIVE', { status: 'IN_PROGRESS', archivedAt: null }, 5n, now), { status: 'ARCHIVED', archivedAt: now })
  const old = new Date('2026-01-01T00:00:00Z')
  assert.equal(voidTaskPatch('ARCHIVE', { status: 'ARCHIVED', archivedAt: old }, 5n, now), null)
  assert.deepEqual(voidTaskPatch('ARCHIVE', { status: 'VERIFIED', archivedAt: old }, 5n, now), { status: 'ARCHIVED', archivedAt: old })
  assert.equal(kindOf(() => voidTaskPatch('NOPE', {}, 5n, now)).kind, 'VALIDATION')
})

test('listFilterWhere: 默认不含已作废 / 已删除; includeVoided / includeDeleted / status=VOIDED / status=DELETED', () => {
  assert.deepEqual(listFilterWhere({}), { deletedAt: null, status: { not: 'VOIDED' } })
  assert.deepEqual(listFilterWhere({ includeVoided: '1' }), { deletedAt: null })
  assert.deepEqual(listFilterWhere({ includeDeleted: 'true' }), { status: { not: 'VOIDED' } })
  assert.deepEqual(listFilterWhere({ includeDeleted: '1', includeVoided: '1' }), {})
  assert.deepEqual(listFilterWhere({ status: 'VOIDED' }), { deletedAt: null, status: { in: ['VOIDED'] } })
  assert.deepEqual(listFilterWhere({ status: 'DELETED' }), { deletedAt: { not: null } })
  assert.deepEqual(listFilterWhere({ status: 'DRAFT,DELETED' }), { deletedAt: { not: null }, status: { in: ['DRAFT'] } })
  assert.deepEqual(listFilterWhere({ status: 'draft,approved' }), { deletedAt: null, status: { in: ['DRAFT', 'APPROVED'] } })
  assert.equal(kindOf(() => listFilterWhere({ status: 'GONE' })).kind, 'VALIDATION')
})

test('导出: 已作废的文档顶部写明作废原因', () => {
  const md = buildExportMarkdown(
    { docNo: 'RD-0009', version: 1, status: 'VOIDED', title: 't', contentMd: '# t', voidedAt: new Date('2026-12-13T02:00:00Z'), voidReason: '客户取消\n本期' },
    { functions: [], approvals: [{ docVersion: 1, operatorName: '老板', action: 'VOID_APPROVE', decidedAt: new Date('2026-12-13T02:00:00Z'), comment: null }], comments: [] }
  )
  assert.match(md, /已作废/)
  assert.match(md, /> \*\*已作废\*\*（2026-12-13 10:00）：客户取消 本期/)
  assert.match(md, /批准作废/)
})
