// 0.8.15 OKR 2.0(P1-b)前端: 风险提醒(OKR-20)、对齐视图(OKR-21)、导出(OKR-22)
//   ① 纯函数: okr27P1b.js(风险条 / 徽标 / 对齐树压平 / 节点名 / 下拉 / 表单校验 / 导出参数 / 默认月 / 下载)
//   ② 渲染: 风险条、团队风险抽屉、导出弹窗、「对齐到」下拉、对齐树页
//   ③ 接线: 接口 / 路由 / 页面挂载 / 文案中英齐全
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { compileView, renderView } from '../helpers/sfc-render.js'
import {
  RISK_RULES, RISK_TAG, routeOf, riskBars, riskBadge, riskPersonLink, fmtPct, fmtHours, flattenTree, defaultOpen, nodeLabel,
  alignOptions, alignGoalErrors, EXPORT_SCOPES, PAGE_SCOPES, exportParams, exportUrl27, defaultMonth, download27
} from '../../src/views/okr/okr27P1b.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')

const RISK = () => ({
  exempt: false, asOf: '2027-02-10T01:00:00.000Z',
  items: [
    { rule: 'KR_LAG', level: 'red', message: '2 月 KR“交付 4 个”落后：10% / 时间 36%', link: '/admin/okr/tree?year=2027', data: { krId: '10' } },
    { rule: 'PLAN_UNSUBMITTED', level: 'red', message: '本周（2027-W06）时间规划还没提交', link: '/admin/okr/week?week=2027-W06', data: {} },
    { rule: 'UNPLANNED_HIGH', level: 'yellow', message: '上周计划外工时 6h，占实际 40%（超过 30%）', link: '/admin/okr/week?week=2027-W05', data: {} }
  ]
})

const TEAM_RISK = () => ({
  total: 3, people: 2,
  groups: [
    { rule: 'KR_LAG', level: 'red', count: 1, people: [{ user: { id: '7', name: '张三' }, items: [{ message: '2 月 KR“交付”落后：10% / 时间 36%' }] }] },
    { rule: 'PLAN_UNSUBMITTED', level: 'red', count: 2, people: [{ user: { id: '7', name: '张三' }, items: [{ message: '本周规划未提交' }] }, { user: { id: '8', name: '李四' }, items: [{ message: '本周规划未提交' }] }] },
    { rule: 'UNPLANNED_HIGH', level: 'yellow', count: 0, people: [] },
    { rule: 'NO_MONTH_KR', level: 'yellow', count: 0, people: [] }
  ]
})

// 1 公司 + 2 部门 + 3 个人(其中 1 个看不了)
const TREE = () => ({
  year: 2027,
  roots: [{
    type: 'COMPANY', id: 'c1', visible: true, title: '全年交付 40 个项目', progress: 0.5, hours: 30, people: 3,
    children: [
      { type: 'DEPT', id: 'd1', visible: true, title: '交付一部 20 个', team: { id: '1', name: '交付一部' }, progress: 0.6, hours: 20, people: 2,
        children: [
          { type: 'PERSON', id: 'p1', visible: true, label: '张三', title: '交付 10 个', progress: 0.8, hours: 12, people: 1, link: '/admin/okr/tree?year=2027&userId=7', children: [] },
          { type: 'PERSON', id: 'p2', visible: false, label: '1 人', title: null, progress: 0.4, hours: 8, people: 1, link: null, children: [] }
        ] },
      { type: 'DEPT', id: 'd2', visible: true, title: '交付二部 20 个', team: { id: '2', name: '交付二部' }, progress: 0.4, hours: 10, people: 1,
        children: [{ type: 'PERSON', id: 'p3', visible: true, label: '王五', title: '交付 8 个', progress: 0.4, hours: 10, people: 1, link: '/admin/okr/tree?year=2027&userId=9', children: [] }] }
    ]
  }],
  summary: { companies: 1, depts: 2, people: 3, objectives: 3, hours: 30 },
  can: { createCompany: true, createDept: false },
  teams: []
})

describe('① 纯函数', () => {
  test('routeOf: 后端 link → router-link 对象; 空 → null', () => {
    assert.deepEqual(routeOf('/admin/okr/week?week=2027-W06'), { path: '/admin/okr/week', query: { week: '2027-W06' } })
    assert.deepEqual(routeOf('/admin/okr/goals?level=MONTH&period=2027-02'), { path: '/admin/okr/goals', query: { level: 'MONTH', period: '2027-02' } })
    assert.equal(routeOf(''), null)
  })

  test('riskBars: 每条命中一条, 红 is-danger / 黄 is-warn, 带「去处理」路由; 免提交 / 空 → []', () => {
    const bars = riskBars(RISK())
    assert.equal(bars.length, 3)
    assert.deepEqual(bars.map(b => b.cls), ['is-danger', 'is-danger', 'is-warn'])
    assert.deepEqual(bars[1].to, { path: '/admin/okr/week', query: { week: '2027-W06' } })
    assert.equal(bars[0].key, 'KR_LAG-10')
    assert.deepEqual(riskBars({ exempt: true, items: RISK().items }), [])
    assert.deepEqual(riskBars(null), [])
    assert.deepEqual(riskBars({ items: [] }), [])
  })

  test('riskBadge / riskPersonLink / RISK_TAG', () => {
    assert.equal(riskBadge(TEAM_RISK()), 3)
    assert.equal(riskBadge({ total: 0 }), 0)
    assert.equal(riskBadge(null), 0)
    assert.deepEqual(riskPersonLink({ user: { id: '7' } }, '2027-W06'), { path: '/admin/okr/week', query: { userId: '7', week: '2027-W06', from: 'team' } })
    assert.deepEqual(riskPersonLink({ user: { id: '7' } }, ''), { path: '/admin/okr/week', query: { userId: '7', from: 'team' } })
    assert.deepEqual(RISK_RULES, ['KR_LAG', 'PLAN_UNSUBMITTED', 'UNPLANNED_HIGH', 'NO_MONTH_KR'])
    assert.equal(RISK_TAG.red, 'danger')
  })

  test('fmtPct / fmtHours', () => {
    assert.equal(fmtPct(0.456), '46%')
    assert.equal(fmtPct(null), '—')
    assert.equal(fmtHours(12.345), '12.35h')
    assert.equal(fmtHours(null), '0h')
  })

  test('flattenTree / defaultOpen: 默认公司 / 部门全展开; 收起部门后个人不出', () => {
    const t = TREE()
    const open = defaultOpen(t.roots)
    assert.deepEqual([...open].sort(), ['c1', 'd1', 'd2'])
    const rows = flattenTree(t.roots, open)
    assert.deepEqual(rows.map(r => `${r.depth}:${r.node.id}`), ['0:c1', '1:d1', '2:p1', '2:p2', '1:d2', '2:p3'])
    assert.equal(rows[2].hasKids, false)
    open.delete('d1')
    assert.deepEqual(flattenTree(t.roots, open).map(r => r.node.id), ['c1', 'd1', 'd2', 'p3'])
    assert.deepEqual(flattenTree([], new Set()), [])
  })

  test('nodeLabel: 公司 / 部门 = 标题; 个人 = 姓名 · O; 看不了 = 「1 人」', () => {
    const [c] = TREE().roots
    assert.equal(nodeLabel(c), '全年交付 40 个项目')
    assert.equal(nodeLabel(c.children[0].children[0]), '张三 · 交付 10 个')
    assert.equal(nodeLabel(c.children[0].children[1]), '1 人')
    assert.equal(nodeLabel({ type: 'PERSON', visible: false }), '1 人')
  })

  test('alignOptions: 公司 O 在前, 部门 O 带部门名', () => {
    const t = (k) => ({ 'okr27.align.level.COMPANY': '公司 O', 'okr27.align.level.DEPT': '部门 O' })[k]
    const opts = alignOptions([
      { id: '2', level: 'DEPT', title: '一部 20 个', team: { name: '交付一部' } },
      { id: '1', level: 'COMPANY', title: '全年 40 个' }
    ], t)
    assert.deepEqual(opts.map(o => o.value), ['1', '2'])
    assert.equal(opts[0].label, '公司 O · 全年 40 个')
    assert.equal(opts[1].label, '部门 O（交付一部） · 一部 20 个')
    assert.deepEqual(alignOptions(), [])
  })

  test('alignGoalErrors: 标题 2–200; 部门 O 要选部门', () => {
    assert.deepEqual(alignGoalErrors({ level: 'COMPANY', title: '全年交付 40 个' }), {})
    assert.deepEqual(Object.keys(alignGoalErrors({ level: 'COMPANY', title: 'x' })), ['title'])
    assert.deepEqual(Object.keys(alignGoalErrors({ level: 'COMPANY', title: 'x'.repeat(201) })), ['title'])
    assert.deepEqual(Object.keys(alignGoalErrors({ level: 'DEPT', title: '一部 20 个' })), ['teamId'])
    assert.deepEqual(alignGoalErrors({ level: 'DEPT', title: '一部 20 个', teamId: '1' }), {})
  })

  test('exportParams / exportUrl27: 只带该范围要的参数, 空值不带', () => {
    const base = { format: 'xlsx', week: '2027-W06', year: '2027', month: '2027-02', userId: '7', team: '3' }
    assert.deepEqual(exportParams({ ...base, scope: 'personal-year' }), { scope: 'personal-year', format: 'xlsx', year: '2027', userId: '7' })
    assert.deepEqual(exportParams({ ...base, scope: 'team-month' }), { scope: 'team-month', format: 'xlsx', month: '2027-02', team: '3' })
    assert.deepEqual(exportParams({ ...base, scope: 'week-plan', userId: '' }), { scope: 'week-plan', format: 'xlsx', week: '2027-W06' })
    assert.equal(exportUrl27({ scope: 'team-month', format: 'docx', month: '2027-02' }), '/api/okr/v27/export?scope=team-month&format=docx&month=2027-02')
    assert.deepEqual(EXPORT_SCOPES, ['personal-year', 'team-month', 'week-plan'])
    assert.deepEqual(PAGE_SCOPES, { week: ['week-plan', 'personal-year'], tree: ['personal-year'], team: ['team-month'] })
  })

  test('defaultMonth: 周的归属月', () => {
    assert.equal(defaultMonth('2027-W05', 2), '2027-02')
    assert.equal(defaultMonth('2027-W01', null), '2027-01')
    assert.equal(defaultMonth('bad', 3), '')
  })

  test('download27: 成功 → 按 Content-Disposition 命名并点 <a download>, 带拆表标记; 403 → 抛后端原文', async () => {
    const clicked = []
    const doc = {
      body: { appendChild() {} },
      createElement: () => ({ style: {}, click() { clicked.push(this.download) }, remove() {} })
    }
    const urlApi = { createObjectURL: () => 'blob:x', revokeObjectURL() {} }
    let called = ''
    const ok = {
      ok: true, status: 200,
      headers: new Headers({ 'Content-Disposition': `attachment; filename="x.xlsx"; filename*=UTF-8''${encodeURIComponent('OKR2027-张三-年度-20270131.xlsx')}`, 'X-Okr-Export-Split': 'month' }),
      blob: async () => new Blob(['abc'])
    }
    const r = await download27({ scope: 'personal-year', format: 'xlsx', year: '2027', userId: '7' }, {
      fetchImpl: async (url, init) => { called = url; assert.equal(init.headers.Authorization, 'Bearer tk'); return ok }, token: 'tk', doc, urlApi
    })
    assert.equal(called, '/api/okr/v27/export?scope=personal-year&format=xlsx&year=2027&userId=7')
    assert.deepEqual(r, { name: 'OKR2027-张三-年度-20270131.xlsx', size: 3, split: 'month' })
    assert.deepEqual(clicked, ['OKR2027-张三-年度-20270131.xlsx'])

    const forbidden = { ok: false, status: 403, json: async () => ({ code: 8445, message: '无权导出该成员' }) }
    await assert.rejects(
      download27({ scope: 'personal-year', year: '2027', userId: '99' }, { fetchImpl: async () => forbidden, token: '', doc, urlApi }),
      e => e.message === '无权导出该成员' && e.status === 403
    )
  })
})

describe('② 渲染', () => {
  test('风险条: 红 / 黄条 + 规则名 + 原文 + 「去处理」; 没命中不渲染', async () => {
    const render = compileView('components/okr/Okr27RiskBar.vue')
    const html = await renderView(render, { bars: riskBars(RISK()) })
    assert.match(html, /data-test="okr27-risk-bars"/)
    assert.equal((html.match(/class="rb-bar is-danger"/g) || []).length, 2)
    assert.equal((html.match(/class="rb-bar is-warn"/g) || []).length, 1)
    assert.match(html, /① Monthly KR behind/)
    assert.match(html, /落后：10% \/ 时间 36%/)
    assert.match(html, /data-test="okr27-risk-go-PLAN_UNSUBMITTED"/)
    assert.match(html, /Fix it →/)
    const none = await renderView(render, { bars: [] })
    assert.doesNotMatch(none, /okr27-risk-bars/)
  })

  test('团队风险: 「风险 3」徽标 + 抽屉按规则分组, 点人进他的本周; 没人的组显示「没有人命中」', async () => {
    const render = compileView('components/okr/Okr27TeamRisk.vue')
    const html = await renderView(render, { data: TEAM_RISK(), total: 3, open: true, isMobile: false, week: '2027-W06', RISK_TAG, riskPersonLink })
    assert.match(html, /Risks 3/)
    assert.match(html, /class="tr-badge hot"/)
    for (const r of RISK_RULES) assert.match(html, new RegExp(`okr27-team-risk-group-${r}`))
    assert.match(html, /data-test="okr27-team-risk-PLAN_UNSUBMITTED-8"/)
    assert.match(html, /李四/)
    assert.equal((html.match(/Nobody/g) || []).length, 2)
    const zero = await renderView(render, { data: { total: 0, people: 0, groups: [] }, total: 0, open: false, isMobile: false, week: '', RISK_TAG, riskPersonLink })
    assert.match(zero, /Risks 0/)
    assert.doesNotMatch(zero, /tr-badge hot/)
  })

  test('导出弹窗: 列出该页能导出的范围 + Excel / Word + 范围说明', async () => {
    const render = compileView('components/okr/Okr27ExportButton.vue')
    const html = await renderView(render, { open: true, busy: false, isMobile: false, scopes: PAGE_SCOPES.week, scope: 'week-plan', format: 'xlsx', hint: 'H', go() {} })
    assert.match(html, /data-test="okr27-export-btn"/)
    assert.match(html, /okr27-export-scope-week-plan/)
    assert.match(html, /okr27-export-scope-personal-year/)
    assert.doesNotMatch(html, /okr27-export-scope-team-month/)
    assert.match(html, /Weekly plan detail/)
    assert.match(html, /Excel/)
    assert.match(html, /Word/)
  })

  test('「对齐到」: 可改 → 下拉; 只读 → 显示已对齐的标题; 没对齐 → 提示「不出现在对齐视图里」', async () => {
    const render = compileView('components/okr/Okr27AlignSelect.vue')
    const editable = await renderView(render, { objective: { id: '5', alignment: null }, editable: true, value: '', options: [], busy: false, change() {} })
    assert.match(editable, /okr27-align-select-5/)
    assert.match(editable, /do not appear in the alignment view/)
    const ro = await renderView(render, { objective: { id: '5', alignment: { id: '1', title: '全年交付 40 个' } }, editable: false, value: '1', options: [], busy: false, change() {} })
    assert.doesNotMatch(ro, /okr27-align-select-5/)
    assert.match(ro, /全年交付 40 个/)
    assert.doesNotMatch(ro, /do not appear in the alignment view/)
  })

  test('对齐树页: 公司 → 部门 → 个人, 每个节点 % 和 h; 看不了的人只显示「1 人」不能点; ADMIN 有「新建公司 O」', async () => {
    const render = compileView('views/okr/OkrAlign.vue')
    const data = TREE()
    const state = {
      loading: false, loadError: '', data, year: 2027, rows: flattenTree(data.roots, defaultOpen(data.roots)), companies: [],
      goalOf: id => (id === 'c1' ? { id, can: { edit: true } } : null), dlgOpen: false, dlgGoal: null, dlgLevel: 'COMPANY',
      TYPE_TAG: { COMPANY: 'danger', DEPT: 'warning', PERSON: 'info' }, nodeLabel, fmtPct, fmtHours, go() {}, toggle() {}, openNew() {}, openEdit() {}, remove() {}, load() {}
    }
    const html = await renderView(render, state)
    assert.match(html, /data-test="okr27-align-tree"/)
    const num = (kind, id) => html.match(new RegExp(`data-test="okr27-align-${kind}-${id}"[^>]*>([^<]+)<`))[1]
    assert.equal(num('progress', 'c1'), '50%')
    assert.equal(num('hours', 'c1'), '30h')
    assert.equal(num('hours', 'd1'), '20h')
    assert.equal(num('progress', 'p1'), '80%')
    assert.equal(num('hours', 'p2'), '8h')
    assert.match(html, /data-test="okr27-align-person-p1"/)
    assert.doesNotMatch(html, /okr27-align-person-p2/)
    assert.match(html, /1 人/)
    assert.match(html, /交付一部/)
    assert.match(html, /okr27-align-new-company/)
    assert.doesNotMatch(html, /okr27-align-new-dept/)
    assert.match(html, /okr27-align-edit-c1/)
    assert.doesNotMatch(html, /okr27-align-edit-d1/)
    // 空树: 提示先建公司 O
    const empty = await renderView(render, { ...state, data: { ...data, roots: [], summary: { companies: 0, depts: 0, people: 0, hours: 0 } }, rows: [] })
    assert.match(empty, /okr27-align-empty/)
  })

  test('我的本周 / 团队 / 树 / 目标页 渲染不报错(新组件以桩挂上)', async () => {
    const goals = compileView('views/okr/OkrGoals.vue')
    assert.ok(goals)
    for (const f of ['views/okr/MyWeek.vue', 'views/okr/TeamWeek.vue', 'views/okr/OkrTree.vue']) assert.ok(compileView(f))
  })
})

describe('③ 接线', () => {
  test('接口: risk / teamRisk / alignGoals / createAlignGoal / updateAlignGoal / deleteAlignGoal / setAlignment / alignTree', () => {
    const api = read('api/index.js')
    for (const [fn, path] of [['risk', "'/api/okr/v27/risk?"], ['teamRisk', "'/api/okr/v27/team/risk?"], ['alignTree', "'/api/okr/v27/align?"]]) {
      assert.match(api, new RegExp(`\\b${fn}:`), fn)
      assert.ok(api.includes(path), path)
    }
    for (const fn of ['alignGoals', 'createAlignGoal', 'updateAlignGoal', 'deleteAlignGoal', 'setAlignment']) assert.match(api, new RegExp(`\\b${fn}:`), fn)
    assert.match(api, /\/okr\/v27\/goals\/\$\{[^}]+\}\/alignment/)
  })

  test('路由: /admin/okr/align → OkrAlign', () => {
    const r = read('router/index.js')
    assert.match(r, /path: 'okr\/align'/)
    assert.match(r, /OkrAlign\.vue/)
  })

  test('页面挂载: 我的本周(风险条 + 导出 + 对齐链接)、团队(风险徽标 + 导出)、树(导出)、目标页年度 O(对齐到)', () => {
    const week = read('views/okr/MyWeek.vue')
    assert.match(week, /<Okr27RiskBar v-if="isMine"/)
    assert.match(week, /<Okr27ExportButton [^>]*:scopes="PAGE_SCOPES\.week"/)
    assert.match(week, /okr27-week-align-link/)
    assert.match(week, /riskKey\.value\+\+/)
    const team = read('views/okr/TeamWeek.vue')
    assert.match(team, /<Okr27TeamRisk [^>]*:team="filters\.team"/)
    assert.match(team, /:scopes="PAGE_SCOPES\.team"/)
    assert.match(team, /defaultMonth\(weekKeyNow, data\.period\?\.month\)/)
    const tree = read('views/okr/OkrTree.vue')
    assert.match(tree, /<Okr27ExportButton [^>]*:scopes="PAGE_SCOPES\.tree"/)
    const goals = read('views/okr/OkrGoals.vue')
    assert.match(goals, /<Okr27AlignSelect v-if="tab === 'YEAR'"/)
  })

  test('文案: okr27.risk / export / align 中英 key 一致, 中文与文档一致, 无裸 @', () => {
    const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`]))
    for (const sec of ['risk', 'export', 'align']) {
      assert.deepEqual(keys(zh.okr27[sec]).sort(), keys(en.okr27[sec]).sort(), sec)
      for (const s of [...keys(zh.okr27[sec]), ...keys(en.okr27[sec])]) assert.ok(s)
      const flat = JSON.stringify([zh.okr27[sec], en.okr27[sec]])
      assert.doesNotMatch(flat, /@/, `${sec} 不能有裸 @`)
    }
    assert.equal(zh.okr27.align.not_aligned_hint, '不对齐的 O 不出现在对齐视图里')
    assert.equal(zh.okr27.align.to, '对齐到')
    assert.equal(zh.okr27.risk.go, '去处理')
    assert.equal(zh.okr27.risk.badge, '风险 {p0}')
    assert.equal(zh.okr27.export.button, '导出')
    for (const r of RISK_RULES) assert.ok(zh.okr27.risk.rule[r] && en.okr27.risk.rule[r], r)
    for (const s of EXPORT_SCOPES) assert.ok(zh.okr27.export.scopes[s] && en.okr27.export.hints[s], s)
  })
})
