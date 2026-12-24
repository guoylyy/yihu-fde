// 0.8.6 需求文档时间跨度(前端)
//   ① 纯函数: 默认值 / 就地校验 / 实时跨度 / 422 映射 / 摘要(未开始·进行中·已逾期 N 天) / 列表一格 / 排序 / URL query
//   ② 接线: 新建弹窗三个必填日期 + 提交带上 + 422 红字不关弹窗; 列表「时间跨度」列 + 逾期红标 + 排序进 URL; 详情头部一行 + 改时间入口
//   ③ 文案中英齐全
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  defaultTimeline, validateTimeline, liveSpan, timelineErrorsFromApi, timelineOf, spanCell, phaseBadge, shortDay,
  sortDocs, normalizeSort, LIST_SORTS, DEFAULT_SORT, todayStr
} from '../../src/views/admin/reqdocs/reqDocTimeline.js'
import { toListQuery, fromListQuery } from '../../src/views/admin/reqdocs/reqDocUtils.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')
const NOW = new Date('2026-12-24T04:00:00Z')   // 北京时间 2026-12-24 12:00

describe('① 纯函数', () => {
  test('defaultTimeline: 提出 / 开始 = 今天(北京时间), 上线空', () => {
    assert.deepEqual(defaultTimeline(NOW), { proposedAt: '2026-12-24', startedAt: '2026-12-24', launchAt: '' })
    assert.equal(todayStr(new Date('2026-12-23T17:00:00Z')), '2026-12-24', 'UTC 17 点已是北京次日')
  })
  test('validateTimeline: 缺哪个报哪个; 上线早于开始报在上线', () => {
    assert.deepEqual(validateTimeline({ proposedAt: '2026-12-24', startedAt: '2026-12-24', launchAt: '' }), { launchAt: 'reqdocTime.err_required_launchAt' })
    assert.deepEqual(Object.keys(validateTimeline({})), ['proposedAt', 'startedAt', 'launchAt'])
    assert.deepEqual(validateTimeline({ proposedAt: '2026-12-01', startedAt: '2026-12-10', launchAt: '2026-12-09' }), { launchAt: 'reqdocTime.err_launch_before_start' })
    assert.deepEqual(validateTimeline({ proposedAt: '2026-12-01', startedAt: '2026-12-10', launchAt: '2026-12-10' }), {})
  })
  test('liveSpan: 开始→上线天数; 缺 / 倒挂 → null', () => {
    assert.equal(liveSpan({ startedAt: '2026-12-20', launchAt: '2027-01-15' }), 26)
    assert.equal(liveSpan({ startedAt: '2026-12-20', launchAt: '' }), null)
    assert.equal(liveSpan({ startedAt: '2026-12-20', launchAt: '2026-12-19' }), null)
  })
  test('timelineErrorsFromApi: 422 TIMELINE_REQUIRED / TIMELINE_INVALID → 字段红字; 别的错误 null', () => {
    assert.deepEqual(timelineErrorsFromApi({ data: { error: 'TIMELINE_REQUIRED', details: { missing: ['launchAt'] } } }), { launchAt: 'reqdocTime.err_required_launchAt' })
    assert.deepEqual(timelineErrorsFromApi({ data: { error: 'TIMELINE_INVALID', details: { invalid: ['launchAt'], reason: 'LAUNCH_BEFORE_START' } } }), { launchAt: 'reqdocTime.err_launch_before_start' })
    assert.deepEqual(timelineErrorsFromApi({ data: { error: 'TIMELINE_INVALID', details: { invalid: ['proposedAt'], reason: 'FORMAT' } } }), { proposedAt: 'reqdocTime.err_format' })
    assert.equal(timelineErrorsFromApi({ data: { error: 'REQDOC_NO_FUNCTIONS' } }), null)
    assert.equal(timelineErrorsFromApi(new Error('x')), null)
  })
  test('timelineOf / phaseBadge: 未开始 / 进行中 / 已逾期 N 天; 已作废不算逾期; 老文档 UNSET', () => {
    const base = { proposedAt: '2026-12-18', startedAt: '2026-12-20', launchAt: '2027-01-15', status: 'APPROVED' }
    const t = timelineOf(base, NOW)
    assert.equal(t.filled, true)
    assert.equal(t.spanDays, 26)
    assert.equal(t.phase, 'IN_PROGRESS')
    assert.deepEqual(phaseBadge(base, NOW), { key: 'reqdocTime.in_progress', params: {}, tone: 'primary' })
    assert.equal(phaseBadge({ ...base, startedAt: '2026-12-25' }, NOW).key, 'reqdocTime.not_started')
    assert.deepEqual(phaseBadge({ ...base, startedAt: '2026-12-01', launchAt: '2026-12-23' }, NOW), { key: 'reqdocTime.overdue', params: { n: 1 }, tone: 'danger' })
    assert.equal(phaseBadge({ ...base, launchAt: '2026-12-24' }, NOW).key, 'reqdocTime.in_progress', '上线当天不算逾期')
    assert.equal(phaseBadge({ ...base, launchAt: '2026-12-23', status: 'VOIDED' }, NOW), null)
    assert.equal(timelineOf({ status: 'APPROVED' }, NOW).phase, 'UNSET')
    assert.equal(phaseBadge({ status: 'APPROVED' }, NOW), null)
  })
  test('spanCell: 开始 → 上线 · N 天(MM-DD); 远日期写全; 未填', () => {
    assert.deepEqual(spanCell({ startedAt: '2026-12-20', launchAt: '2027-01-15' }, NOW), { filled: true, key: 'reqdocTime.span_cell', params: { from: '12-20', to: '01-15', n: 26 } })
    assert.deepEqual(spanCell({ startedAt: null, launchAt: null }, NOW), { filled: false, key: 'reqdocTime.unset', params: {} })
    assert.equal(spanCell({ startedAt: '2026-12-20' }, NOW).filled, false, '缺上线也算未填')
    assert.equal(shortDay('2025-01-02', NOW), '2025-01-02')
    assert.equal(shortDay('2027-06-30', NOW), '06-30')
  })
  test('sortDocs: 默认上线最近优先, 没填排最后; 三种排序', () => {
    const rows = [
      { id: 1, docNo: 'OLD', launchAt: null, startedAt: null, updatedAt: '2026-12-24T00:00:00Z' },
      { id: 2, docNo: 'B', launchAt: '2027-02-01', startedAt: '2026-12-01', updatedAt: '2026-12-01T00:00:00Z' },
      { id: 3, docNo: 'A', launchAt: '2027-01-01', startedAt: '2026-12-10', updatedAt: '2026-12-02T00:00:00Z' },
      { id: 4, docNo: 'C', launchAt: '2027-03-01', startedAt: '2026-12-20', updatedAt: '2026-12-03T00:00:00Z' }
    ]
    const nos = l => l.map(r => r.docNo).join(',')
    assert.equal(nos(sortDocs(rows)), 'A,B,C,OLD')
    assert.equal(nos(sortDocs(rows, 'launchAt_desc')), 'C,B,A,OLD')
    assert.equal(nos(sortDocs(rows, 'startedAt_desc')), 'C,A,B,OLD')
    assert.equal(nos(sortDocs(rows, 'updatedAt_desc')), 'OLD,C,A,B')
    assert.equal(normalizeSort('x'), DEFAULT_SORT)
    assert.deepEqual(LIST_SORTS, ['launchAt_asc', 'launchAt_desc', 'startedAt_desc', 'updatedAt_desc'])
  })
  test('URL query: sort 进地址(默认值不写); 读回非法值落默认', () => {
    assert.deepEqual(toListQuery({ projectId: '7', sort: 'launchAt_desc', page: 1 }), { projectId: '7', sort: 'launchAt_desc' })
    assert.deepEqual(toListQuery({ projectId: '7', sort: 'launchAt_asc', page: 1 }), { projectId: '7' })
    assert.equal(fromListQuery({ sort: 'startedAt_desc' }).sort, 'startedAt_desc')
    assert.equal(fromListQuery({ sort: 'bogus' }).sort, 'launchAt_asc')
    assert.equal(fromListQuery({}).sort, 'launchAt_asc')
  })
})

describe('② 接线', () => {
  const dialog = read('views/admin/reqdocs/ReqDocEditorDialog.vue')
  const fields = read('views/admin/reqdocs/ReqDocTimelineFields.vue')
  const list = read('views/admin/reqdocs/RequirementDocs.vue')
  const detail = read('views/admin/reqdocs/RequirementDocDetail.vue')
  const tdlg = read('views/admin/reqdocs/ReqDocTimelineDialog.vue')
  const api = read('api/index.js')

  test('新建弹窗: 只在新建时显示三个日期; 提交前就地校验, 不过就 return(不关弹窗)', () => {
    assert.match(dialog, /<ReqDocTimelineFields v-if="!isEdit" v-model="timeline" :errors="tlErrors"/)
    const fn = dialog.slice(dialog.indexOf('async function submit'), dialog.indexOf('// ---------------- 0.8.2 附件'))
    assert.match(fn, /validateTimeline\(timeline\.value\)/)
    assert.match(fn, /if \(Object\.keys\(errs\)\.length \|\| Object\.keys\(tlErrs\)\.length\) return/)
    assert.match(fn, /for \(const f of TIMELINE_FIELDS\) fd\.append\(f, timeline\.value\[f\]\)/, '上传带三个日期')
    assert.match(fn, /docType: 'MD', \.\.\.timeline\.value/, '在线写带三个日期')
    // 422 映射到字段: 早于其它错误处理, 直接 return(不 emit 关闭)
    const iTl = fn.indexOf('timelineErrorsFromApi(e)')
    assert.ok(iTl > 0 && iTl < fn.indexOf('checkFromError(e)'))
    assert.match(fn, /if \(tl\) \{ Object\.assign\(tlErrors, tl\); return \}/)
  })
  test('日期组件: 三个必填 el-form-item(红星) + YYYY-MM-DD + 实时跨度 + 上线早于开始当场红字', () => {
    assert.match(fields, /:error="errorOf\(f\.key\)" required/)
    assert.match(fields, /value-format="YYYY-MM-DD"/)
    assert.match(fields, /data-test="rdt-span"/)
    assert.match(fields, /reqdocTime\.err_launch_before_start/)
    for (const k of ['proposedAt', 'startedAt', 'launchAt']) assert.match(fields, new RegExp(`key: '${k}'`))
  })
  test('列表: 时间跨度列 + 未填灰 + 逾期红标(表格 / 卡片都有); 排序进 URL', () => {
    assert.match(list, /data-test="rd-col-span"/)
    assert.equal((list.match(/data-test="rd-span-unset"/g) || []).length, 2)
    assert.equal((list.match(/data-test="rd-overdue"/g) || []).length, 2)
    assert.match(list, /v-model="filters\.sort"[^>]*data-test="rd-sort"[^>]*@change="search"/)
    assert.match(list, /sortDocs\(filterDocs\(docs\.value, filters\), filters\.sort\)/)
  })
  test('详情: 头部时间一行 + 阶段; 改时间入口按 viewer.canEditTimeline; 保存后重拉', () => {
    assert.match(detail, /data-test="rdd-timeline"/)
    assert.match(detail, /reqdocTime\.head_line/)
    assert.match(detail, /v-if="doc\.viewer\?\.canEditTimeline"[^>]*data-test="rdd-tl-edit"/)
    assert.match(detail, /<ReqDocTimelineDialog v-model="timelineOpen" :doc="doc" @saved="reload" \/>/)
    assert.match(tdlg, /fde\.requirementDocs\.updateTimeline\(props\.doc\.id, form\.value\)/)
    assert.match(api, /updateTimeline: \(id, data\) => request\(`\/api\/fde\/requirement-docs\/\$\{id\}\/timeline`, \{ method: 'PATCH'/)
  })
})

describe('③ 文案', () => {
  const keys = o => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v).map(x => `${k}.${x}`) : [k]))
  test('reqdocTime 中英 key 一致, 且每条非空', () => {
    assert.deepEqual(keys(zh.reqdocTime).sort(), keys(en.reqdocTime).sort())
    for (const k of keys(zh.reqdocTime)) {
      const get = (o) => k.split('.').reduce((a, p) => a?.[p], o)
      assert.ok(String(get(zh.reqdocTime) || '').trim(), `zh ${k}`)
      assert.ok(String(get(en.reqdocTime) || '').trim(), `en ${k}`)
    }
  })
  test('关键文案: 未填 / 已逾期 N 天 / 跨度 / 三个必填红字', () => {
    assert.equal(zh.reqdocTime.unset, '未填')
    assert.equal(zh.reqdocTime.overdue, '已逾期 {n} 天')
    assert.equal(zh.reqdocTime.span_cell, '{from} → {to} · {n} 天')
    assert.equal(zh.reqdocTime.err_required_launchAt, '请填写上线时间')
    assert.equal(zh.reqdocTime.err_launch_before_start, '上线时间不能早于开始时间')
  })
})
