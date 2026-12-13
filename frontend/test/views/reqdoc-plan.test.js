// 0.7.0 P2-a 需求文档功能清单: 排序(拖拽 / 键盘 / 触屏 ↑↓) + 粗排计划 + 完成数 / 完成率; 交付清单导出无数据 204 提示
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  docActions, moveItem, dropTarget, planLabel, hasPlan, planBody, functionStats, sameOrder, PLAN_BUCKETS, ARRANGE_STATUSES
} from '../../src/views/admin/reqdocs/reqDocUtils.js'
import * as Vue from 'vue'
import { compileView, renderView, t } from '../helpers/sfc-render.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))

// ---------------- 纯逻辑 ----------------
test('moveItem: 挪到目标下标, 不改原数组; 越界 / 原地返回原数组', () => {
  const a = ['a', 'b', 'c', 'd']
  assert.deepEqual(moveItem(a, 0, 2), ['b', 'c', 'a', 'd'])
  assert.deepEqual(moveItem(a, 3, 0), ['d', 'a', 'b', 'c'])
  assert.deepEqual(moveItem(a, 1, 2), ['a', 'c', 'b', 'd'])
  assert.deepEqual(a, ['a', 'b', 'c', 'd'], '原数组不动')
  assert.equal(moveItem(a, 1, 1), a)
  assert.equal(moveItem(a, 0, 4), a)
  assert.equal(moveItem(a, -1, 0), a)
})

test('dropTarget: 拖到某行上半 / 下半 → 挪完后的下标(与 moveItem 配合)', () => {
  const a = ['a', 'b', 'c', 'd']
  // a 拖到 c 下半 → [b, c, a, d]
  assert.deepEqual(moveItem(a, 0, dropTarget(0, 2, true)), ['b', 'c', 'a', 'd'])
  // a 拖到 c 上半 → [b, a, c, d]
  assert.deepEqual(moveItem(a, 0, dropTarget(0, 2, false)), ['b', 'a', 'c', 'd'])
  // d 拖到 b 上半 → [a, d, b, c]
  assert.deepEqual(moveItem(a, 3, dropTarget(3, 1, false)), ['a', 'd', 'b', 'c'])
  // d 拖到 a 上半 → 第一
  assert.deepEqual(moveItem(a, 3, dropTarget(3, 0, false)), ['d', 'a', 'b', 'c'])
  // b 拖到 d 下半 → 最后
  assert.deepEqual(moveItem(a, 1, dropTarget(1, 3, true)), ['a', 'c', 'd', 'b'])
  // 拖到自己 / 紧挨着的缝 → 不动
  assert.equal(dropTarget(1, 1, false), 1)
  assert.equal(dropTarget(1, 1, true), 1)
  assert.equal(dropTarget(1, 0, true), 1)
})

test('计划显示 / 请求体: 三档 or 日期二选一; 今年的日期只显示月-日', () => {
  const now = new Date('2026-12-12T04:00:00Z')
  assert.deepEqual(planLabel({ planBucket: 'THIS_WEEK' }, now), { key: 'reqdoc.plan.THIS_WEEK', text: null })
  assert.deepEqual(planLabel({ dueDate: '2026-12-20' }, now), { key: null, text: '12-20' })
  assert.deepEqual(planLabel({ dueDate: '2027-01-05' }, now), { key: null, text: '2027-01-05' })
  assert.deepEqual(planLabel({}, now), { key: 'reqdoc.plan.none', text: null })
  assert.equal(hasPlan({ planBucket: 'NEXT_WEEK' }), true)
  assert.equal(hasPlan({ dueDate: '2026-12-20' }), true)
  assert.equal(hasPlan({}), false)
  assert.deepEqual(PLAN_BUCKETS, ['THIS_WEEK', 'NEXT_WEEK', 'THIS_MONTH'])
  assert.deepEqual(planBody('THIS_MONTH'), { planBucket: 'THIS_MONTH' })
  assert.deepEqual(planBody('CLEAR'), { planBucket: null, dueDate: null })
  assert.deepEqual(planBody('DATE', '2026-12-31'), { dueDate: '2026-12-31' })
  assert.equal(planBody('DATE'), null)
  assert.equal(planBody('BOGUS'), null)
})

test('完成数 / 完成率: 完成 = 已完成 / 已验收 / 已归档; 0 个功能 0%', () => {
  assert.deepEqual(functionStats([{ status: 'DONE' }, { status: 'ARCHIVED' }, { status: 'VERIFIED' }, { status: 'TODO' }, { status: 'BLOCKED' }]), { done: 3, total: 5, rate: 60 })
  assert.deepEqual(functionStats([{ done: true }, { done: false }, { done: false }]), { done: 1, total: 3, rate: 33 }, '后端给了 done 就用它')
  assert.deepEqual(functionStats([]), { done: 0, total: 0, rate: 0 })
  assert.equal(sameOrder(['1', '2'], [1, 2]), true)
  assert.equal(sameOrder(['1', '2'], ['2', '1']), false)
})

test('排序 / 计划权限: 草稿 / 已驳回 / 已批准 + task.edit; 评审中、LEGACY 不行', () => {
  const ctx = { userId: '10', role: 'FDE_ENGINEER', managerId: '20', can: () => true }
  assert.deepEqual(ARRANGE_STATUSES, ['DRAFT', 'REJECTED', 'APPROVED'])
  for (const s of ['DRAFT', 'REJECTED', 'APPROVED']) assert.equal(docActions({ status: s, createdBy: '99' }, ctx).arrange, true, s)
  for (const s of ['PENDING_REVIEW', 'LEGACY']) assert.equal(docActions({ status: s, createdBy: '10' }, ctx).arrange, false, s)
  assert.equal(docActions({ status: 'DRAFT', createdBy: '10' }, { ...ctx, can: p => p !== 'task.edit' }).arrange, false)
})

// ---------------- 页面 ----------------
const fn = (over = {}) => ({ id: '1', itemNo: 'F-01', name: '装箱日报', acceptanceCriteria: '合计正确', priority: 'HIGH', status: 'TODO', done: false, planBucket: null, dueDate: null, assigneeId: null, ...over })
// el-dropdown: 触发器 + 下拉菜单两个插槽都画出来(看菜单项)
const dropdownStub = { setup: (_, { slots }) => () => Vue.h('div', [slots.default?.(), slots.dropdown?.()]) }

async function renderDetail(over = {}) {
  const render = compileView('views/admin/reqdocs/RequirementDocDetail.vue')
  const functions = over.functions || [
    fn({ id: '1', itemNo: 'F-01', status: 'DONE', done: true, planBucket: 'THIS_WEEK' }),
    fn({ id: '2', itemNo: 'F-02', dueDate: '2026-12-20' }),
    fn({ id: '3', itemNo: 'F-03', status: 'ARCHIVED', done: true })
  ]
  const doc = { id: '7', docNo: 'RD-0001', title: '一期', status: 'DRAFT', version: 1, docType: 'MD', functionCount: functions.length, functions, approvals: [], ...over.doc }
  const arranging = over.arranging ?? true
  const state = {
    doc, project: null, loading: false, loadError: '', backTo: '/', lastDecision: null, isPdf: false, contentHtml: '', showTocColumn: false,
    toc: [], isMobile: false, activeHead: '', sideTab: 'functions', drafts: null, busy: '', comments: [], sortedComments: [], openCommentCount: 0,
    team: [], editOpen: false, selBtn: null, composer: null, flashComment: '', liveMsg: '',
    acts: { arrange: arranging, export: true }, arranging,
    fnStats: { done: 2, total: 3, rate: 67 },
    fnRows: functions.map(f => ({ ...f, _key: `f${f.id}` })),
    fnRowClass: () => '', dragFrom: null, PLAN_BUCKETS, hasPlan,
    planText: r => { const l = planLabel(r, new Date('2026-12-12T04:00:00Z')); return l.key ? t(l.key) : l.text },
    planDialog: { open: false, row: null, date: '' },
    PRIORITY_TAG: {}, priorityLabel: p => p, taskStatusLabel: s => s, assigneeName: () => '—', statusTag: () => 'info', statusKey: () => 'reqdoc.status.DRAFT',
    actionKey: a => a, ACTION_DOT: {}, fmtTime: () => '', anchorLabel: () => '', commentHtml: () => '',
    onDragStart() {}, onDragEnd() {}, onDragOver() {}, onDrop() {}, onDragLeave() {}, onHandleKey() {}, moveFn() {}, onPlanCommand() {}, confirmPlanDate() {},
    jump() {}, load() {}, doExtract() {}, doConfirm() {}, doExport() {}, openFunctionComposer() {}, jumpToAnchor() {}, toggleResolved() {}, sendComment() {}, submitAnchored() {},
    onBodyMouseUp() {}, onBodyClick() {}, openSelectionComposer() {}, onSaved() {}, explainNewVersion() {}, doSubmit() {}, doApprove() {}, doReject() {}, doRevoke() {},
    ArrowLeft: 'i', Edit: 'i', Download: 'i', Share: 'i', Delete: 'i', ChatDotRound: 'i', Location: 'i'
  }
  return renderView(render, state, {
    'el-tabs': true, 'el-tab-pane': true, 'el-alert': true, 'el-timeline': true, 'el-timeline-item': true, 'el-result': true,
    'el-dropdown': dropdownStub, 'el-dropdown-menu': true, 'el-dropdown-item': true, 'ReqDocEditorDialog': true, 'ReqDocCommentBox': true
  })
}

test('功能清单: 列头显示完成数 / 总数与完成率; 有手柄(可拖 + 键盘)与 ↑↓ 兜底按钮; 计划列显示档 / 日期 / 未排', async () => {
  const html = await renderDetail()
  assert.ok(html.includes(t('reqdoc.functions_rate', { d: 2, n: 3, r: 67 })), '完成 2/3 · 67%')
  assert.equal((html.match(/data-test="rdd-fn-handle"/g) || []).length, 3)
  assert.match(html, /draggable="true"/)
  assert.equal((html.match(/data-test="rdd-fn-up"/g) || []).length, 3)
  assert.equal((html.match(/data-test="rdd-fn-down"/g) || []).length, 3)
  assert.ok(html.includes(t('reqdoc.f_plan')))
  assert.equal((html.match(/data-test="rdd-fn-plan"/g) || []).length, 3)
  assert.ok(html.includes(t('reqdoc.plan.THIS_WEEK')))
  assert.ok(html.includes('12-20'))
  assert.ok(html.includes(t('reqdoc.plan.none')))
  for (const b of [...PLAN_BUCKETS, 'DATE', 'CLEAR']) assert.match(html, new RegExp(`data-test="rdd-plan-${b}"`))
  // 负责人并到状态列下面一行(右栏放不下 8 列); 计划列紧跟名称, 手机上不横滑也能看到
  assert.equal((html.match(/data-test="rdd-fn-owner"/g) || []).length, 3)
  const src = read('views/admin/reqdocs/RequirementDocDetail.vue')
  const cols = [...src.matchAll(/<el-table-column[^>]*:label="\$t\('reqdoc\.(f_[a-z]+)'\)/g)].map(m => m[1])
  assert.deepEqual(cols, ['f_no', 'f_name', 'f_plan', 'f_status', 'f_priority', 'f_ac'])
})

test('功能清单只读(评审中 / LEGACY / 没权限): 没有手柄 / ↑↓ / 计划下拉, 计划只显示', async () => {
  const html = await renderDetail({ arranging: false, doc: { status: 'PENDING_REVIEW' } })
  assert.doesNotMatch(html, /data-test="rdd-fn-handle"/)
  assert.doesNotMatch(html, /data-test="rdd-fn-up"/)
  assert.doesNotMatch(html, /data-test="rdd-fn-plan"/)
  assert.ok(html.includes(t('reqdoc.plan.THIS_WEEK')), '计划仍然显示')
  assert.ok(html.includes(t('reqdoc.functions_rate', { d: 2, n: 3, r: 67 })))
})

test('页面接线: 原生 HTML5 drag(不引第三方拖拽库) + 失败回滚 + 触屏 / 窄屏显示 ↑↓', () => {
  const src = read('views/admin/reqdocs/RequirementDocDetail.vue')
  assert.match(src, /@dragstart="onDragStart\(/)
  assert.match(src, /@dragover="onDragOver"/)
  assert.match(src, /@drop="onDrop"/)
  assert.match(src, /@keydown="onHandleKey\(/)
  assert.match(src, /reorderFunctions\(/)
  assert.match(src, /setFunctionPlan\(/)
  assert.match(src, /savedOrder\.map\(id => byId\.get\(id\)\)/, '失败回滚到上次存好的顺序')
  assert.match(src, /reqdoc\.reorder_failed/)
  assert.match(src, /@media \(hover: none\), \(max-width: 767px\)/)
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
  const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
  assert.ok(!deps.some(d => /sortable|draggable|dnd/i.test(d)), deps.join(','))
  const api = read('api/index.js')
  assert.match(api, /functions\/reorder`, \{ method: 'PATCH'/)
  assert.match(api, /functions\/\$\{taskId\}\/plan`, \{ method: 'PATCH'/)
})

test('交付清单导出: 后端 204 → 提示「本月没有交付记录」, 不下空文件', () => {
  const src = read('views/admin/delivery/DeliveryViews.vue')
  assert.match(src, /res\.status === 204[\s\S]{0,80}delivery\.export_empty/)
  assert.equal(load('zh-CN.json').delivery.export_empty, '本月没有交付记录')
  assert.ok(load('en.json').delivery.export_empty)
})

test('文案: 新增 reqdoc.plan.* / 排序文案中英都有', () => {
  const zh = load('zh-CN.json').reqdoc
  const en = load('en.json').reqdoc
  for (const k of ['f_plan', 'functions_rate', 'drag_handle', 'move_up', 'move_down', 'moved_to', 'reorder_saved', 'reorder_failed', 'arrange_tip']) {
    assert.ok(zh[k] && en[k], k)
  }
  assert.deepEqual(Object.keys(zh.plan).sort(), Object.keys(en.plan).sort())
  assert.equal(zh.plan.THIS_WEEK, '本周')
  assert.equal(zh.plan.NEXT_WEEK, '下周')
  assert.equal(zh.plan.THIS_MONTH, '本月')
})
