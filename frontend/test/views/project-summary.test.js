// 0.7.0 P2-b 项目总结页 /admin/projects/:id/summary: 四个数 + 完成率, 三块(交付了什么 / 没交付什么 / 卡在哪),
// 一句话总结(能写的人输入框, 保存后只读; 其他人只读), 导出 Markdown(复制粘群)
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as Vue from 'vue'
import {
  currentMonth, isMonth, statCards, rateText, ratePercent, cstMd, cstMdHm, daysSince, reasonOf, copyText
} from '../../src/views/admin/projects/projectSummaryUtils.js'
import { planLabel } from '../../src/views/admin/reqdocs/reqDocUtils.js'
import { compileView, renderView, t } from '../helpers/sfc-render.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))

test('currentMonth 按东八区; isMonth 只认 YYYY-MM 且月份 01-12', () => {
  assert.equal(currentMonth(new Date('2026-11-30T16:30:00Z')), '2026-12', 'UTC 11-30 16:30 = 北京 12-01 00:30')
  assert.equal(currentMonth(new Date('2026-12-31T15:59:00Z')), '2026-12')
  assert.ok(isMonth('2026-01') && isMonth('2026-12'))
  for (const bad of ['2026-13', '2026-00', '202612', '', null, '2026-1']) assert.ok(!isMonth(bad), String(bad))
})

test('statCards: 四个数(完成 / 计划 / 未完成 / 阻塞), 未完成 > 0 标黄、阻塞 > 0 标红; 没数据全是 —', () => {
  const c = statCards({ completed: 3, planned: 4, notDelivered: 2, blockedCount: 1, rate: 25 })
  assert.deepEqual(c.map(x => [x.key, x.value, x.tone]), [['completed', 3, 'ok'], ['planned', 4, ''], ['notDelivered', 2, 'warn'], ['blocked', 1, 'bad']])
  assert.deepEqual(statCards(null).map(x => x.value), ['—', '—', '—', '—'])
  assert.deepEqual(statCards({ completed: 0, planned: 0, notDelivered: 0, blockedCount: 0 }).map(x => x.tone), ['ok', '', '', ''])
  assert.equal(rateText(null), '—')
  assert.equal(rateText(0), '0%')
  assert.equal(ratePercent(null), 0)
  assert.equal(ratePercent(140), 100)
})

test('时间显示按东八区; daysSince 向下取整', () => {
  assert.equal(cstMd('2026-12-08T20:00:00Z'), '12-09')
  assert.equal(cstMdHm('2026-12-08T20:05:00Z'), '12-09 04:05')
  assert.equal(cstMd(null), '')
  const now = new Date('2026-12-12T00:00:00Z')
  assert.equal(daysSince('2026-12-09T12:00:00Z', now), 2)
  assert.equal(daysSince('2026-12-13T00:00:00Z', now), 0, '未来时间不出负数')
})

test('reasonOf: 按 reasonCode 翻译(英文界面不出中文), 阻塞原因原样带上, 逾期追加后缀', () => {
  assert.deepEqual(reasonOf({ reasonCode: 'LATE', completedAt: '2025-06-02T02:00:00Z' }), { key: 'projectSummary.reason_late', params: { d: '06-02' }, overdue: false })
  assert.deepEqual(reasonOf({ reasonCode: 'BLOCKED', note: '等接口', overdue: true }), { key: 'projectSummary.reason_blocked_note', params: { note: '等接口' }, overdue: true })
  assert.equal(reasonOf({ reasonCode: 'BLOCKED' }).key, 'projectSummary.reason_blocked')
  assert.equal(reasonOf({ reasonCode: 'IN_PROGRESS' }).key, 'projectSummary.reason_in_progress')
  assert.equal(reasonOf({ reasonCode: 'NOT_STARTED' }).key, 'projectSummary.reason_not_started')
  const zh = load('zh-CN.json').projectSummary
  const en = load('en.json').projectSummary
  for (const k of Object.keys(zh)) assert.ok(en[k], `en 缺 projectSummary.${k}`)
  for (const k of Object.keys(en)) assert.ok(zh[k], `zh 缺 projectSummary.${k}`)
  assert.doesNotMatch(JSON.stringify(en), /[一-龥]/, '英文文案里没有中文')
})

test('copyText: 有 clipboard 用 clipboard; 被拒落到 execCommand 兜底', async () => {
  let got = ''
  assert.equal(await copyText('x', { nav: { clipboard: { writeText: async s => { got = s } } } }), true)
  assert.equal(got, 'x')
  const removed = []
  const doc = {
    body: { appendChild() {} },
    createElement: () => ({ style: {}, setAttribute() {}, select() {}, remove() { removed.push(1) } }),
    execCommand: () => true
  }
  assert.equal(await copyText('y', { nav: { clipboard: { writeText: async () => { throw new Error('denied') } } }, doc }), true)
  assert.equal(removed.length, 1, '临时文本框用完即删')
  assert.equal(await copyText('z', { nav: {}, doc: null }), false)
})

// ---------------- 模板 ----------------
const DATA = {
  period: '2025-05',
  project: { id: '7', code: 'WMS', name: '仓储项目' },
  delivered: [
    { docId: '10', docNo: 'RD-0001', docTitle: '仓储一期', functions: [{ id: '1', name: '入库单', completedAt: '2025-05-08T02:00:00Z', assigneeName: '林晓' }] },
    { docId: null, docNo: null, docTitle: null, functions: [{ id: '7', name: '临时修数', completedAt: '2025-05-12T09:00:00Z' }] }
  ],
  notDelivered: [
    { id: '2', name: '出库单', dueDate: '2025-05-20', planBucket: null, reasonCode: 'IN_PROGRESS', overdue: true, delayDays: 9 },
    { id: '3', name: '盘点', dueDate: '2025-05-25', planBucket: null, reasonCode: 'LATE', completedAt: '2025-06-02T02:00:00Z', delayDays: 8 }
  ],
  blocked: [{ id: '4', name: '对接 ERP', note: '等客户接口', since: '2025-05-15T03:00:00Z' }],
  stats: { completed: 2, planned: 4, plannedDone: 1, notDelivered: 2, rate: 25, blockedCount: 1 },
  summary: null, canEdit: true, markdown: '**【项目总结】仓储项目（WMS）· 2025-05**'
}

function state(over = {}) {
  const data = Vue.ref({ ...DATA, ...over })
  return {
    projectId: '7', period: '2025-05', data, loading: false, error: '', saving: false, exportOpen: false,
    editing: false, form: { headline: '', note: '' },
    cards: statCards(data.value.stats), rateText, ratePercent, cstMd, cstMdHm, daysSince,
    planText: f => { const p = planLabel(f, new Date('2026-12-12T00:00:00Z')); return p.key ? t(p.key) : p.text },
    reasonLine: f => { const r = reasonOf(f); const s = t(r.key, r.params); return r.overdue ? s + t('projectSummary.reason_overdue_suffix') : s },
    onPeriodChange() {}, startEdit() {}, save() {}, copy() {}, download() {},
    ArrowLeft: 'i', Share: 'i',
    ...over.__state
  }
}

test('页面: 四个数 + 完成率, 三块都有内容(文档分组 / 延期天数 / 晚交原因 / 阻塞原因与起始)', async () => {
  const render = compileView('views/admin/projects/ProjectSummary.vue')
  const html = await renderView(render, state(), { 'el-alert': true })
  for (const k of ['completed', 'planned', 'notDelivered', 'blocked']) assert.match(html, new RegExp(`data-test="ps-stat-${k}"`))
  assert.match(html, /data-test="ps-rate-value">25%</)
  assert.match(html, /2 of 4 planned done|1 of 4 planned done/)
  assert.match(html, /RD-0001<\/span>仓储一期/)
  assert.match(html, /No requirement doc/, '未挂文档的一组')
  assert.match(html, /入库单[\s\S]*05-08(<!--\[-->)? · 林晓/)
  assert.match(html, /9 days late/)
  assert.match(html, /In progress, not done \(past due\)/)
  assert.match(html, /Done on 06-02, after this period/)
  assert.match(html, /05-20/, '计划日期')
  assert.match(html, /对接 ERP[\s\S]*since 05-15/)
  assert.match(html, /等客户接口/)
  assert.match(html, /data-test="ps-export"/, '导出按钮在页头')
})

test('一句话总结: 能写且在编辑 → 输入框 + 保存; 保存后只读 + 谁何时保存 + 修改按钮; 只读的人看不到修改', async () => {
  const render = compileView('views/admin/projects/ProjectSummary.vue')
  const editingHtml = await renderView(render, state({ __state: { editing: true } }), { 'el-alert': true })
  assert.match(editingHtml, /data-test="ps-headline-input"/)
  assert.match(editingHtml, /data-test="ps-save"/)
  assert.doesNotMatch(editingHtml, /data-test="ps-cancel"/, '第一次写没有取消')

  const saved = { headline: '五月交付三个，ERP 卡在客户', note: '下周催', updatedByName: '王经理', updatedAt: '2025-06-01T02:00:00Z' }
  const view = await renderView(render, state({ summary: saved }), { 'el-alert': true })
  assert.match(view, /data-test="ps-headline-text">五月交付三个，ERP 卡在客户</)
  assert.match(view, /data-test="ps-note-text">下周催</)
  assert.match(view, /Saved by 王经理 at 06-01 10:00/)
  assert.match(view, /data-test="ps-edit"/)
  assert.doesNotMatch(view, /ps-headline-input/)

  const ro = await renderView(render, state({ summary: saved, canEdit: false }), { 'el-alert': true })
  assert.doesNotMatch(ro, /data-test="ps-edit"/)
  const none = await renderView(render, state({ summary: null, canEdit: false }), { 'el-alert': true })
  assert.match(none, /data-test="ps-headline-empty"/)
})

test('三块都空: 各自的空态文案; 完成率 —', async () => {
  const render = compileView('views/admin/projects/ProjectSummary.vue')
  const html = await renderView(render, state({ delivered: [], notDelivered: [], blocked: [], stats: { completed: 0, planned: 0, plannedDone: 0, notDelivered: 0, rate: null, blockedCount: 0 } }), { 'el-alert': true })
  assert.match(html, /No features completed in this period/)
  assert.match(html, /Everything planned is done/)
  assert.match(html, /Nothing is blocked/)
  assert.match(html, /data-test="ps-rate-value">—</)
  assert.match(html, /Nothing was planned for this period/)
})

test('路由 / 入口 / 接口: /admin/projects/:id/summary 要 project.view; 项目详情左栏「项目总结」跳过去; api 有 summary / saveSummary', () => {
  const router = read('router/index.js')
  assert.match(router, /path: 'projects\/:id\(\\\\d\+\)\/summary', name: 'AdminProjectSummary'[^\n]*ProjectSummary\.vue'\),\n\s*meta: \{ requiredPerm: 'project\.view'/)
  assert.ok(router.indexOf("name: 'AdminProjectSummary'") < router.indexOf("name: 'AdminProjectDetail'"), '写在详情路由前')
  const pd = read('views/admin/AdminProjectDetail.vue')
  assert.match(pd, /\{ name: 'summary', label: \$t\('projectSummary\.entry'\), icon: Tickets, to: `\/admin\/projects\/\$\{route\.params\.id\}\/summary` \}/)
  assert.match(pd, /@click="it\.to \? router\.push\(it\.to\) : \(activeTab = it\.name\)"/)
  const api = read('api/index.js')
  assert.match(api, /summary: \(id, period\) => request\(`\/api\/fde\/projects\/\$\{id\}\/summary`/)
  assert.match(api, /saveSummary: \(id, data\) => request\(`\/api\/fde\/projects\/\$\{id\}\/summary`, \{ method: 'PUT'/)
  const page = read('views/admin/projects/ProjectSummary.vue')
  assert.match(page, /@media \(max-width: 1024px\)[\s\S]*\.ps-blocks \{ grid-template-columns: minmax\(0, 1fr\); \}/, '窄屏三块纵向排')
})
