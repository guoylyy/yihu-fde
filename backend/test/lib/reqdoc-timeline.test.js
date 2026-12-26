// 0.8.6 需求文档时间跨度: 纯逻辑(日期解析 / 必填校验 / 跨度与逾期 / 排序)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseDay, parseTimeline, timelineSummary, sortDocs, daysBetween, cstToday, dayStr, DocError, ERR, buildExportMarkdown
} from '../../src/services/requirementDocs.js'

const NOW = new Date('2026-12-24T04:00:00Z')   // 北京时间 2026-12-24 12:00

test('parseDay: 合法日历日 / 空 / 非法', () => {
  assert.equal(parseDay('2026-12-24').toISOString(), '2026-12-24T00:00:00.000Z')
  assert.equal(parseDay('2026-12-24T15:00:00.000Z').toISOString(), '2026-12-24T00:00:00.000Z')
  assert.equal(parseDay(''), null)
  assert.equal(parseDay(null), null)
  assert.equal(parseDay('  '), null)
  assert.equal(parseDay('2026-02-30'), undefined)
  assert.equal(parseDay('2026/12/24'), undefined)
  assert.equal(parseDay('0026-12-24'), undefined)
  assert.equal(dayStr(parseDay('2027-01-15')), '2027-01-15')
})

test('parseTimeline: 缺字段 → TIMELINE_REQUIRED(missing 按字段顺序); 上线早于开始 / 非法 → TIMELINE_INVALID', () => {
  const err = fn => { try { fn(); return null } catch (e) { return e } }
  const e1 = err(() => parseTimeline({ startedAt: '2026-12-01' }))
  assert.ok(e1 instanceof DocError)
  assert.equal(e1.kind, 'TIMELINE_REQUIRED')
  assert.deepEqual(e1.details.missing, ['proposedAt', 'launchAt'])
  assert.match(e1.message, /^请填写提出时间\/上线时间/)
  assert.deepEqual(ERR.TIMELINE_REQUIRED, { status: 422, code: 8360, error: 'TIMELINE_REQUIRED' })
  assert.deepEqual(ERR.TIMELINE_INVALID, { status: 422, code: 8361, error: 'TIMELINE_INVALID' })

  const e2 = err(() => parseTimeline({ proposedAt: '2026-12-01', startedAt: '2026-12-10', launchAt: '2026-12-09' }))
  assert.equal(e2.kind, 'TIMELINE_INVALID')
  assert.deepEqual(e2.details, { invalid: ['launchAt'], reason: 'LAUNCH_BEFORE_START' })

  const e3 = err(() => parseTimeline({ proposedAt: 'x', startedAt: '2026-12-10', launchAt: '2026-12-11' }))
  assert.equal(e3.details.reason, 'FORMAT')

  const ok = parseTimeline({ proposedAt: '2026-12-20', startedAt: '2026-12-20', launchAt: '2027-01-15' })
  assert.equal(dayStr(ok.launchAt), '2027-01-15')
  // 提出晚于开始不拦(只拦上线早于开始)
  assert.doesNotThrow(() => parseTimeline({ proposedAt: '2026-12-25', startedAt: '2026-12-20', launchAt: '2026-12-20' }))
})

test('timelineSummary: 跨度按 开始→上线; 未开始 / 进行中 / 已逾期 N 天; 老文档 UNSET; 已作废不算逾期', () => {
  const base = { proposedAt: '2026-12-18', startedAt: '2026-12-20', launchAt: '2027-01-15', status: 'APPROVED' }
  assert.deepEqual(timelineSummary(base, NOW), { proposedAt: '2026-12-18', startedAt: '2026-12-20', launchAt: '2027-01-15', filled: true, spanDays: 26, phase: 'IN_PROGRESS', overdueDays: 0 })
  assert.equal(timelineSummary({ ...base, startedAt: '2026-12-25' }, NOW).phase, 'NOT_STARTED')
  assert.equal(timelineSummary({ ...base, launchAt: '2026-12-24' }, NOW).phase, 'IN_PROGRESS', '上线当天还不算逾期')
  const late = timelineSummary({ ...base, startedAt: '2026-12-01', launchAt: '2026-12-23' }, NOW)
  assert.equal(late.phase, 'OVERDUE')
  assert.equal(late.overdueDays, 1)
  assert.equal(timelineSummary({ ...base, launchAt: '2026-12-23', status: 'VOIDED' }, NOW).phase, null)
  // 0.8.8: 已上线永不逾期; 没批准的过了上线时间也不算逾期
  const launched = timelineSummary({ ...base, startedAt: '2026-12-01', launchAt: '2026-12-23', execStatus: 'LAUNCHED' }, NOW)
  assert.deepEqual([launched.phase, launched.overdueDays], ['LAUNCHED', 0])
  for (const status of ['DRAFT', 'PENDING_REVIEW', 'REJECTED', 'LEGACY']) {
    assert.notEqual(timelineSummary({ ...base, startedAt: '2026-12-01', launchAt: '2026-12-23', status }, NOW).phase, 'OVERDUE', status)
  }
  const old = timelineSummary({ status: 'APPROVED' }, NOW)
  assert.deepEqual(old, { proposedAt: null, startedAt: null, launchAt: null, filled: false, spanDays: null, phase: 'UNSET', overdueDays: 0 })
  // 北京时间跨日: UTC 12-23 17:00 = 北京 12-24 01:00
  assert.equal(cstToday(new Date('2026-12-23T17:00:00Z')), '2026-12-24')
  assert.equal(daysBetween('2026-12-20', '2027-01-15'), 26)
})

test('sortDocs: 默认上线时间升序; 没填的最后; 同值按最近更新', () => {
  const rows = [
    { id: 1, launchAt: null, startedAt: null, updatedAt: '2026-12-24' },
    { id: 2, launchAt: '2027-02-01', startedAt: '2026-12-01', updatedAt: '2026-12-01' },
    { id: 3, launchAt: '2027-01-01', startedAt: '2026-12-10', updatedAt: '2026-12-02' },
    { id: 4, launchAt: '2027-01-01', startedAt: '2026-11-01', updatedAt: '2026-12-20' },
    { id: 5, launchAt: null, startedAt: null, updatedAt: '2026-12-10' }
  ]
  const ids = l => l.map(r => r.id)
  assert.deepEqual(ids(sortDocs(rows)), [4, 3, 2, 1, 5])
  assert.deepEqual(ids(sortDocs(rows, 'launchAt_desc')), [2, 4, 3, 1, 5])
  assert.deepEqual(ids(sortDocs(rows, 'startedAt_desc')), [3, 2, 4, 1, 5])
  assert.deepEqual(ids(sortDocs(rows, 'updatedAt_desc')), [1, 4, 5, 3, 2])
  assert.deepEqual(ids(sortDocs(rows, 'bogus')), [4, 3, 2, 1, 5])
  assert.deepEqual(ids(rows), [1, 2, 3, 4, 5], '不改原数组')
})

test('导出 md 顶部带时间跨度; 老文档写「未填」', () => {
  const doc = { docNo: 'RD-0001', version: 1, status: 'APPROVED', title: 't', contentMd: '# t', startedAt: '2026-12-20', launchAt: '2027-01-15', proposedAt: '2026-12-18' }
  const md = buildExportMarkdown(doc, { functions: [], approvals: [], comments: [] })
  assert.match(md, /> 提出 2026-12-18 · 开始 2026-12-20 · 上线 2027-01-15（跨度 26 天/)
  const old = buildExportMarkdown({ ...doc, startedAt: null, launchAt: null, proposedAt: null }, { functions: [], approvals: [], comments: [] })
  assert.match(old, /时间跨度：未填/)
})
