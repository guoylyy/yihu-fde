// 0.7.5 看板 / 规划「需求文档」筛选的纯逻辑: 排序 sortFilterDocs / 汇总 summarizeFilterDocs / 规划按文档筛 roadmapDocPredicate(不连库)
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { sortFilterDocs, summarizeFilterDocs, FILTER_DOC_STATUSES } from '../../src/routes/fde/tasks.js'
import { roadmapDocPredicate } from '../../src/services/roadmap.js'

const doc = (id, status, count, approvedAt = null) => ({ id: BigInt(id), status, count, approvedAt: approvedAt ? new Date(approvedAt) : null })

describe('sortFilterDocs: 已批准优先 → count 降序 → approvedAt 降序 → id 降序', () => {
  test('已批准 0 条排在草稿 5 条前面(修复点: 批准后没拆解的不沉底)', () => {
    const r = sortFilterDocs([doc(1, 'DRAFT', 5), doc(2, 'APPROVED', 0, '2026-12-13')])
    assert.deepEqual(r.map(d => d.id), [2n, 1n])
  })
  test('同为已批准: count 多的在前; count 相同按批准时间新的在前', () => {
    const r = sortFilterDocs([
      doc(1, 'APPROVED', 0, '2026-12-01'), doc(2, 'APPROVED', 0, '2026-12-13'), doc(3, 'APPROVED', 3, '2026-11-01')
    ])
    assert.deepEqual(r.map(d => d.id), [3n, 2n, 1n])
  })
  test('未批准内部按 count 降序, 都 0 条时 id 大的(新建的)在前', () => {
    const r = sortFilterDocs([doc(1, 'DRAFT', 0), doc(2, 'LEGACY', 4), doc(3, 'PENDING_REVIEW', 0)])
    assert.deepEqual(r.map(d => d.id), [2n, 3n, 1n])
  })
  test('不改原数组; id 可以是字符串', () => {
    const src = [{ id: '5', status: 'DRAFT', count: 0 }, { id: '7', status: 'DRAFT', count: 0 }]
    const r = sortFilterDocs(src)
    assert.deepEqual(r.map(d => d.id), ['7', '5'])
    assert.equal(src[0].id, '5')
  })
})

describe('summarizeFilterDocs: 三类汇总', () => {
  test('已批准 / 待审批 / 空文档(0 条, 不论状态) / 草稿 / 历史', () => {
    const s = summarizeFilterDocs([
      doc(1, 'APPROVED', 0), doc(2, 'APPROVED', 3), doc(3, 'PENDING_REVIEW', 0), doc(4, 'DRAFT', 0), doc(5, 'LEGACY', 2), doc(6, 'REJECTED', 1)
    ])
    assert.deepEqual(s, { approvedCount: 2, pendingCount: 1, emptyCount: 3, draftCount: 1, legacyCount: 1 })
  })
  test('空列表全 0', () => {
    assert.deepEqual(summarizeFilterDocs([]), { approvedCount: 0, pendingCount: 0, emptyCount: 0, draftCount: 0, legacyCount: 0 })
  })
  test('下拉列的状态: 不含 REJECTED(驳回的只在挂着功能时由接口补进来)', () => {
    assert.deepEqual([...FILTER_DOC_STATUSES].sort(), ['APPROVED', 'DRAFT', 'LEGACY', 'PENDING_REVIEW'])
  })
})

describe('roadmapDocPredicate: 规划按文档筛', () => {
  const tasks = [{ id: 1n, requirementDocId: 10n }, { id: 2n, requirementDocId: 11n }, { id: 3n, requirementDocId: null }]
  test('数字 id → 只要该文档的功能', () => {
    assert.deepEqual(tasks.filter(roadmapDocPredicate('10')).map(t => t.id), [1n])
    assert.deepEqual(tasks.filter(roadmapDocPredicate(11)).map(t => t.id), [2n])
  })
  test('none → 手工创建', () => {
    assert.deepEqual(tasks.filter(roadmapDocPredicate('none')).map(t => t.id), [3n])
  })
  test('文档没有功能 → 空(不是 null)', () => {
    assert.deepEqual(tasks.filter(roadmapDocPredicate('999')), [])
  })
  test('空 / 非法值 → null(不筛)', () => {
    for (const v of [undefined, null, '', 'abc', '-1', '1,2']) assert.equal(roadmapDocPredicate(v), null, String(v))
  })
})
