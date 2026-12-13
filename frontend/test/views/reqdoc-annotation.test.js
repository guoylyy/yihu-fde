// 0.7.0 P2-b 需求文档标注(需求 4.5): 选中正文 → 单色高亮(只标不评论); 点高亮看谁标的、何时、可标记已解决
// 定位: 偏移对得上用偏移, 对不上按原文找最近一处, 找不到计入「定位不到」; 重叠的高亮切成互不重叠的段
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { placeAnnotations, toSegments, visibleAnnotations, annotationStats } from '../../src/views/admin/reqdocs/reqDocAnnotations.js'
import { compileView, renderView, t } from '../helpers/sfc-render.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const TEXT = '一、背景\n客户现有仓库靠纸质单据流转。\n二、范围\n本期只做成品仓。纸质单据不再保留。'

test('placeAnnotations: 偏移处正好是原文 → 原位; 对不上 → 找离原偏移最近的一处(moved); 找不到 → unplaced', () => {
  const i1 = TEXT.indexOf('纸质单据')
  const i2 = TEXT.lastIndexOf('纸质单据')
  const { placed, unplaced } = placeAnnotations(TEXT, [
    { id: 1, quote: '纸质单据', startOffset: i1 },
    { id: 2, quote: '纸质单据', startOffset: i2 + 3 },            // 偏了 3 → 最近的是第二处
    { id: 3, quote: '本期只做成品仓', startOffset: 0 },             // 偏移错了 → 按原文找到
    { id: 4, quote: '已经删掉的一句', startOffset: 5 },
    { id: 5, quote: '', startOffset: 0 }
  ])
  assert.deepEqual(placed.map(p => [p.id, p.start, p.end, p.moved]), [
    [1, i1, i1 + 4, false], [2, i2, i2 + 4, true], [3, TEXT.indexOf('本期'), TEXT.indexOf('本期') + 7, true]
  ])
  assert.deepEqual(unplaced.map(a => a.id), [4, 5])
  assert.deepEqual(placeAnnotations('', []), { placed: [], unplaced: [] })
})

test('toSegments: 不重叠原样; 重叠切段, 每段带覆盖它的全部 id; 相邻且同一组 id 的段合并', () => {
  assert.deepEqual(toSegments([{ id: 1, start: 0, end: 4 }, { id: 2, start: 10, end: 12 }]), [{ start: 0, end: 4, ids: ['1'] }, { start: 10, end: 12, ids: ['2'] }])
  assert.deepEqual(toSegments([{ id: 1, start: 0, end: 6 }, { id: 2, start: 4, end: 10 }]), [
    { start: 0, end: 4, ids: ['1'] }, { start: 4, end: 6, ids: ['1', '2'] }, { start: 6, end: 10, ids: ['2'] }
  ])
  assert.deepEqual(toSegments([{ id: 1, start: 0, end: 10 }, { id: 2, start: 3, end: 5 }]), [
    { start: 0, end: 3, ids: ['1'] }, { start: 3, end: 5, ids: ['1', '2'] }, { start: 5, end: 10, ids: ['1'] }
  ])
  assert.deepEqual(toSegments([]), [])
})

test('visibleAnnotations / annotationStats: 默认不画已解决; 勾了显示已解决全画; 计数', () => {
  const list = [{ id: 1, resolved: false }, { id: 2, resolved: true }, { id: 3, resolved: false }]
  assert.deepEqual(visibleAnnotations(list).map(a => a.id), [1, 3])
  assert.deepEqual(visibleAnnotations(list, true).map(a => a.id), [1, 2, 3])
  assert.deepEqual(annotationStats(list, [{ id: 3 }]), { open: 2, resolved: 1, unplaced: 1 })
})

test('提示条: 有标注时显示「高亮 N 处 · 已解决 M 处 · 定位不到」和「显示已解决」; 没标注不出', async () => {
  const render = compileView('views/admin/reqdocs/RequirementDocDetail.vue')
  const base = {
    doc: { id: '7', docNo: 'RD-0001', title: '一期', status: 'APPROVED', version: 1, docType: 'MD', functionCount: 0, functions: [], approvals: [] },
    project: null, loading: false, loadError: '', backTo: '/', lastDecision: null, isPdf: false, contentHtml: '<p>正文</p>', showTocColumn: false,
    toc: [], isMobile: false, activeHead: '', sideTab: 'functions', drafts: null, busy: '', comments: [], sortedComments: [], openCommentCount: 0,
    team: [], editOpen: false, selBtn: null, composer: null, flashComment: '', liveMsg: '', acts: {}, arranging: false,
    fnStats: { done: 0, total: 0, rate: 0 }, fnRows: [], fnRowClass: () => '', dragFrom: null, PLAN_BUCKETS: [], hasPlan: () => false, planText: () => '',
    planDialog: { open: false, row: null, date: '' }, PRIORITY_TAG: {}, priorityLabel: p => p, taskStatusLabel: s => s, assigneeName: () => '—',
    statusTag: () => 'info', statusKey: () => 'reqdoc.status.APPROVED', actionKey: a => a, ACTION_DOT: {}, fmtTime: () => '', anchorLabel: () => '', commentHtml: () => '',
    annotations: [], annStats: { open: 0, resolved: 0, unplaced: 0 }, showResolvedAnn: false, annPop: null, annPopItems: [],
    ArrowLeft: 'i', Edit: 'i', Download: 'i', Share: 'i', Delete: 'i', ChatDotRound: 'i', Location: 'i'
  }
  const stubs = { 'el-tabs': true, 'el-tab-pane': true, 'el-alert': true, 'el-timeline': true, 'el-timeline-item': true, 'el-result': true, 'el-dropdown': true, 'el-dropdown-menu': true, 'el-dropdown-item': true, ReqDocEditorDialog: true, ReqDocCommentBox: true }
  const none = await renderView(render, base, stubs)
  assert.doesNotMatch(none, /data-test="rdd-ann-bar"/)
  const html = await renderView(render, { ...base, annotations: [{ id: 1 }, { id: 2 }, { id: 3 }], annStats: { open: 2, resolved: 1, unplaced: 1 } }, stubs)
  assert.match(html, /data-test="rdd-ann-bar"/)
  assert.ok(html.includes(t('reqdoc.ann_count', { n: 2 })))
  assert.ok(html.includes(t('reqdoc.ann_resolved_count', { n: 1 })))
  assert.ok(html.includes(t('reqdoc.ann_unplaced', { n: 1 }).replace(/'/g, '&#39;')), 'SSR 把撇号转义成 &#39;')
  assert.match(html, /data-test="rdd-ann-show-resolved"/)
})

test('页面接线: 选区浮出「评论」+「高亮」; 点高亮出浮层(谁标的 / 何时 / 标记已解决 · 重新打开); 内容 / 标注 / 开关变了重画; 接口三条', () => {
  const src = read('views/admin/reqdocs/RequirementDocDetail.vue')
  assert.match(src, /data-test="rdd-sel-comment"/)
  assert.match(src, /data-test="rdd-sel-highlight" @mousedown\.prevent @touchstart\.prevent="addHighlight" @click="addHighlight"/)
  assert.match(src, /data-test="rdd-ann-pop"/)
  assert.match(src, /a\.resolved \? 'rdd-ann-reopen' : 'rdd-ann-resolve'/)
  assert.match(src, /\$t\('reqdoc\.ann_marked_at', \{ at: fmtTime\(a\.createdAt\) \}\)/)
  assert.match(src, /watch\(\[contentHtml, annotations, showResolvedAnn\], \(\) => nextTick\(paintAnnotations\)\)/)
  assert.match(src, /const mk = e\.target\?\.closest\?\.\('mark\.rdd-hl'\)/)
  assert.match(src, /startOffset: s\.offsets\.start, endOffset: s\.offsets\.end/)
  assert.match(src, /\.rdd-md mark\.rdd-hl \{ background: #fde68a;/, '单一高亮色')
  const api = read('api/index.js')
  assert.match(api, /annotations: \(id\) => request\(`\/api\/fde\/requirement-docs\/\$\{id\}\/annotations`\)/)
  assert.match(api, /annotate: \(id, data\) => request\(`\/api\/fde\/requirement-docs\/\$\{id\}\/annotations`, \{ method: 'POST'/)
  assert.match(api, /resolveAnnotation: \(annotationId, resolved\) => request\(`\/api\/fde\/requirement-docs\/annotations\/\$\{annotationId\}\/resolve`/)
  const zh = load('zh-CN.json').reqdoc
  const en = load('en.json').reqdoc
  for (const k of Object.keys(zh).filter(k => k.startsWith('ann_') || k === 'highlight_btn')) assert.ok(en[k], `en 缺 reqdoc.${k}`)
})
