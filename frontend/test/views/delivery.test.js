// 0.7.0 P1-c 交付三视图前端: 区间 key(东八区日 / ISO 周 / 月) / 翻页 / 导出地址 + 模板渲染 + 路由 / 导航 / 项目详情 / 里程碑提示页
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DELIVERY_TABS, dayKey, weekKey, monthKey, weekRange, shiftKey, currentKey, normalizeKey, isFuture, periodParam,
  periodLabel, fmtTime, rateText, reasonTag, reasonKey, docPercent, exportUrl, filenameFromDisposition
} from '../../src/views/admin/delivery/deliveryUtils.js'
import { buildNav, activeMenuPath } from '../../src/views/admin/navMenu.js'
import { compileView, renderView, t } from '../helpers/sfc-render.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(read(`locales/${f}`))

// ---------------- 纯逻辑 ----------------
test('区间 key 按东八区: UTC 16:00 起已是北京下一天; ISO 周跨年', () => {
  const t1 = new Date('2026-12-12T15:59:00Z')
  const t2 = new Date('2026-12-12T16:00:00Z')
  assert.equal(dayKey(t1), '2026-12-12')
  assert.equal(dayKey(t2), '2026-12-13')
  assert.equal(weekKey(new Date('2026-12-13T15:59:00Z')), '2026-W50')
  assert.equal(weekKey(new Date('2026-12-13T16:00:00Z')), '2026-W51')
  assert.equal(weekKey(new Date('2027-01-01T04:00:00Z')), '2026-W53')
  assert.equal(monthKey(new Date('2026-11-30T16:30:00Z')), '2026-12')
  assert.deepEqual(weekRange('2026-W50'), { from: '2026-12-07', to: '2026-12-13' })
  assert.deepEqual(weekRange('2026-W01'), { from: '2025-12-29', to: '2026-01-04' })
  assert.equal(weekRange('bad'), null)
})

test('前后翻: 日跨月、周跨年、月跨年; 不能翻到未来', () => {
  assert.equal(shiftKey('today', '2026-12-01', -1), '2026-11-30')
  assert.equal(shiftKey('week', '2026-W53', 1), '2027-W01')
  assert.equal(shiftKey('week', '2026-W01', -1), '2025-W52')
  assert.equal(shiftKey('month', '2026-12', 1), '2027-01')
  assert.equal(shiftKey('month', '2026-01', -1), '2025-12')
  const now = new Date('2026-12-09T04:00:00Z')
  assert.equal(currentKey('week', now), '2026-W50')
  assert.equal(isFuture('week', '2026-W51', now), true)
  assert.equal(isFuture('month', '2026-12', now), false)
  assert.equal(normalizeKey('month', 'nope', now), '2026-12')
  assert.equal(normalizeKey('today', '2026-01-02', now), '2026-01-02')
})

test('接口参数 / 显示 / 完成率 / 原因标签 / 导出地址', () => {
  assert.deepEqual(DELIVERY_TABS, ['today', 'week', 'month'])
  assert.deepEqual(DELIVERY_TABS.map(periodParam), ['date', 'week', 'month'])
  assert.equal(periodLabel('week', '2026-W50'), '2026-W50 · 12-07 ~ 12-13')
  assert.equal(periodLabel('month', '2026-12'), '2026-12')
  assert.equal(fmtTime('2026-12-12T02:05:00Z'), '10:05')
  assert.equal(fmtTime('2026-12-12T02:05:00Z', { withDate: true }), '12-12 10:05')
  assert.equal(fmtTime(null), '—')
  assert.equal(rateText(null), '—')
  assert.equal(rateText(67), '67%')
  assert.equal(reasonTag('BLOCKED'), 'danger')
  assert.equal(reasonKey('WHAT'), 'delivery.reason.NOT_STARTED')
  assert.equal(docPercent({ done: 1, total: 3 }), 33)
  assert.equal(docPercent({ done: 0, total: 0 }), 0)
  assert.equal(exportUrl({ month: '2026-12', projectId: 7 }), '/api/fde/delivery/export?month=2026-12&format=csv&projectId=7')
  assert.equal(exportUrl({ month: '2026-12', format: 'md' }), '/api/fde/delivery/export?month=2026-12&format=md')
  assert.equal(filenameFromDisposition(`attachment; filename="x"; filename*=UTF-8''${encodeURIComponent('交付清单-全部-2026-12.csv')}`), '交付清单-全部-2026-12.csv')
})

// ---------------- 模板渲染 ----------------
const STUB = { 'el-dropdown': true, 'el-dropdown-menu': true, 'el-dropdown-item': true, 'el-alert': true }
const item = (over = {}) => ({ id: '1', name: '装箱日报', itemNo: 'F-01', docId: '9', docNo: 'RD-0001', docTitle: '一期', assigneeName: '张三', projectName: 'P', time: '2026-12-12T02:00:00Z', ...over })
const baseState = (over = {}) => ({
  DELIVERY_TABS, periodLabel, fmtTime, rateText, reasonTag, reasonKey, docPercent,
  tab: 'today', key: '2026-12-12', atCurrent: true, loading: false, exporting: false, error: '', projectId: '',
  data: { today: null, week: null, month: null }, todaySections: [], maxAssignee: 1,
  setTab() {}, shift() {}, resetKey() {}, doExport() {}, ArrowLeft: null, ArrowRight: null, Download: null,
  ...over
})

test('今日视图: 完成 / 进行中 / 阻塞三栏, 每项带需求文档 / 负责人 / 时间, 阻塞带原因; 今日没有导出按钮', async () => {
  const render = compileView('views/admin/delivery/DeliveryViews.vue')
  const today = { completed: [item()], inProgress: [item({ id: '2', name: '通知单', docId: null, assigneeName: null })], blocked: [item({ id: '3', name: '扫码', reason: '等客户接口' })] }
  const html = await renderView(render, baseState({
    data: { today, week: null, month: null },
    todaySections: [{ key: 'completed', list: today.completed }, { key: 'inProgress', list: today.inProgress }, { key: 'blocked', list: today.blocked }]
  }), STUB)
  assert.match(html, /data-test="dv-today-completed"/)
  assert.match(html, /装箱日报/)
  assert.match(html, /RD-0001 一期/)
  assert.match(html, /张三/)
  assert.match(html, /10:00/)
  assert.match(html, /等客户接口/)
  assert.ok(html.includes(t('delivery.no_doc')) && html.includes(t('delivery.unassigned')))
  assert.doesNotMatch(html, /data-test="dv-export"/)
  assert.ok(html.includes(t('delivery.basis_completed')))
})

test('本月视图: 完成率 / 按需求文档 / 延期 + 右上导出清单', async () => {
  const render = compileView('views/admin/delivery/DeliveryViews.vue')
  const month = {
    completionRate: 67, completedCount: 5, plannedCount: 3, plannedDoneCount: 2,
    byDoc: [{ docId: '9', docNo: 'RD-0001', title: '一期', total: 3, done: 2 }, { docId: null, total: 1, done: 1 }],
    delayed: [item({ id: '4', delayType: 'OVERDUE', delayDays: 3, dueDate: '2026-12-01' })],
    completed: [item()]
  }
  const html = await renderView(render, baseState({ tab: 'month', key: '2026-12', data: { today: null, week: null, month } }), STUB)
  assert.match(html, /data-test="dv-export"/)
  assert.match(html, /data-test="dv-month-rate"[^>]*>67%/)
  assert.match(html, /2\/3/)
  assert.ok(html.includes(t('delivery.delay.OVERDUE', { n: 3 })))
  assert.ok(html.includes(t('delivery.due', { d: '2026-12-01' })))
})

test('本周视图: 完成 / 计划 / 按负责人 / 未完成带原因', async () => {
  const render = compileView('views/admin/delivery/DeliveryViews.vue')
  const week = {
    completedCount: 4, plannedCount: 6, plannedDoneCount: 3,
    byAssignee: [{ userId: '1', name: '张三', count: 3 }, { userId: null, name: null, count: 1 }],
    unfinished: [item({ id: '5', reasonCode: 'BLOCKED', note: '等接口', overdue: true })],
    completed: []
  }
  const html = await renderView(render, baseState({ tab: 'week', key: '2026-W50', maxAssignee: 3, data: { today: null, week, month: null } }), STUB)
  assert.match(html, /data-test="dv-week-completed"[^>]*>4/)
  assert.match(html, /data-test="dv-week-planned"[^>]*>6/)
  assert.match(html, /width:100%/)
  assert.match(html, /等接口/)
  assert.ok(html.includes(t('delivery.reason.BLOCKED')) && html.includes(t('delivery.overdue')))
})

// ---------------- 路由 / 导航 / 页面 ----------------
test('路由: /admin/delivery(project.view) + /delivery 短地址; /admin/milestones 落提示页不 404; 都在兜底前', () => {
  const router = read('router/index.js')
  assert.match(router, /path: 'delivery', name: 'AdminDelivery', component: \(\) => import\('@\/views\/admin\/delivery\/Delivery\.vue'\),\s*meta: \{ requiredPerm: 'project\.view'/)
  assert.match(router, /\{ path: '\/delivery', redirect: to => \(\{ path: '\/admin\/delivery', query: to\.query \}\) \}/)
  assert.match(router, /path: 'milestones', name: 'AdminMilestonesRetired'/)
  for (const p of ["path: 'delivery'", "path: 'milestones'"]) assert.ok(router.indexOf(p) < router.indexOf("path: ':pathMatch(.*)*'"), p)
  assert.equal(typeof compileView('views/admin/delivery/MilestonesRetired.vue'), 'function')
  assert.equal(typeof compileView('views/admin/delivery/Delivery.vue'), 'function')
  const ms = read('views/admin/delivery/MilestonesRetired.vue')
  assert.match(ms, /ms_merged_title/)
  assert.match(ms, /\/admin\/requirement-docs/)
})

test('导航: 交付组「功能」后是「交付视图」, 按 project.view 显示; 标题与高亮', () => {
  const items = buildNav({ can: () => true, role: 'ADMIN' }).find(g => g.key === 'delivery').items
  const i = items.findIndex(x => x.path === '/admin/delivery')
  assert.equal(items[i - 1].path, '/admin/tasks')
  assert.equal(items[i].title, 'nav.delivery_views')
  const none = buildNav({ can: p => p !== 'project.view', role: 'MANAGER' }).flatMap(g => g.items.map(x => x.path))
  assert.ok(!none.includes('/admin/delivery'))
  assert.equal(activeMenuPath('/admin/delivery'), '/admin/delivery')
  assert.match(read('views/admin/AdminLayout.vue'), /'\/admin\/delivery': \$t\('nav\.delivery_views'\)/)
})

test('项目详情: 左栏原里程碑位置是「需求文档」(列全部文档 + 新建), 有「交付」栏复用 DeliveryViews; 里程碑栏只剩提示', () => {
  const src = read('views/admin/AdminProjectDetail.vue')
  const nav = src.slice(src.indexOf('const pdNavItems'), src.indexOf('])', src.indexOf('const pdNavItems')))
  const names = [...nav.matchAll(/name: '(\w+)'/g)].map(m => m[1])
  assert.deepEqual(names.slice(0, 5), ['roadmap', 'records', 'reqdocs', 'board', 'delivery'])
  assert.match(src, /const PD_TABS = \[[^\]]*'reqdocs'[^\]]*'delivery'/)
  const rd = src.slice(src.indexOf('<el-tab-pane name="reqdocs">'), src.indexOf('</el-tab-pane>', src.indexOf('<el-tab-pane name="reqdocs">')))
  assert.match(rd, /v-for="d in reqDocList"/)
  assert.match(rd, /data-test="pd-reqdocs-new"/)
  assert.match(rd, /goNewReqDoc/)
  assert.match(src, /<el-tab-pane name="delivery" lazy>\s*<DeliveryViews :project-id="String\(pid\(\)\)" \/>/)
  const ms = src.slice(src.indexOf('<el-tab-pane name="milestones">'), src.indexOf('</el-tab-pane>', src.indexOf('<el-tab-pane name="milestones">')))
  assert.match(ms, /pd-ms-merged/)
  assert.doesNotMatch(ms, /el-timeline|openMilestone|msKeyword/, '里程碑栏不再列历史里程碑')
  assert.equal(typeof compileView('views/admin/AdminProjectDetail.vue'), 'function')
})

test('文案: delivery.* 中英 key 一致; 导出 / 口径文案在', () => {
  const zh = load('zh-CN.json').delivery
  const en = load('en.json').delivery
  const keys = o => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v).map(x => `${k}.${x}`) : [k])).sort()
  assert.deepEqual(keys(zh), keys(en))
  assert.equal(zh.export, '导出清单')
  assert.deepEqual(zh.tab, { today: '今日', week: '本周', month: '本月' })
  assert.equal(load('zh-CN.json').nav.delivery_views, '交付视图')
})

test('看板: 阻塞(BLOCKED)放「进行中」泳道并标红, 两个看板都用同一映射', async () => {
  const { boardLaneOf } = await import('../../src/utils/labels.js')
  assert.equal(boardLaneOf('BLOCKED'), 'IN_PROGRESS')
  assert.equal(boardLaneOf('TODO'), 'TODO')
  for (const f of ['views/admin/Tasks.vue', 'views/admin/AdminProjectDetail.vue']) {
    const src = read(f)
    assert.match(src, /boardLaneOf\(t\.status\) === c\.status/, f)
    assert.match(src, /data-test="card-blocked"/, f)
    assert.equal(typeof compileView(f), 'function')
  }
})
