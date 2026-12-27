// 0.8.11 OKR 2.0(P0-b1)前端: 我的本周「实际 h / 偏差 / 计划外」+ 我的 OKR 树 + KR 明细抽屉
//   ① 纯函数(okr27Week.js 新增 / okr27Tree.js)
//   ② 渲染: 我的本周(偏差橙色、未开工灰、计划外一行与明细、加入下周规划、工时更新于、结算快照、下周建议条)/ 树 / 抽屉
//   ③ 接线: 路由 / 菜单 / 接口; ④ 文案(文档原文)
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { compileView, renderView } from '../helpers/sfc-render.js'
import {
  PLAN_STATUS_TONE, ITEM_STATUS_TONE, fmtH, actualOf, itemSub, itemLink, krLink, krOptionLabel, topStats, actualCell, fmtDiff, fmtRate,
  unplannedLine, unplannedWhat, updatedHm, candidateFromSuggestion
} from '../../src/views/okr/okr27Week.js'
import {
  pct, barWidth, defaultExpanded, periodLabel, settledLabel, formulaText, calcBadge, timeText, toneClass, krIndex, krChain, weekLink, goalLink,
  featureState, taskLink, timesheetLink, DRAWER_TABS
} from '../../src/views/okr/okr27Tree.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')
const fill = (s, p) => s.replace(/\{(\w+)\}/g, (_, k) => p[k])
const tz = (k, p = {}) => { const v = k.split('.').reduce((o, x) => o?.[x], zh); return typeof v === 'string' ? fill(v, p) : k }

// ---------------------------------------------------------------- 造数(同验收 ②: 功能 A 计划 8h、文档 D 计划 4h)
const VIEW = () => ({
  week: '2027-W06', status: 'IN_PROGRESS', phase: 'CURRENT', defaultAvailableHours: 40, workdays: 5,
  period: { key: '2027-W06', startDate: '2027-02-08', endDate: '2027-02-14' }, belongs: { month: 2, quarter: 1, monthKey: '2027-02', quarterKey: '2027-Q1' },
  owner: { id: '7', name: 'B0811 林晓' },
  plan: { id: '1', status: 'IN_PROGRESS', availableHours: 40, lateSubmit: false },
  items: [
    { id: '11', kind: 'TASK', label: '功能A', taskId: '101', krId: '501', plannedHours: 8, status: 'TODO', statusSource: 'AUTO', project: { name: '甲项目' }, kr: { id: '501', title: '本月投入 20h', objectiveTitle: '2 月', level: 'MONTH', period: '2027-02', progress: 0.6 } },
    { id: '12', kind: 'REQ_DOC', label: 'RD-0003 文档D', requirementDocId: '30', krId: '501', plannedHours: 4, status: 'TODO', statusSource: 'AUTO', project: { name: '甲项目' }, kr: { id: '501', title: '本月投入 20h', objectiveTitle: '2 月', level: 'MONTH', period: '2027-02', progress: 0.6 } },
    { id: '13', kind: 'CHORE', label: '会议沟通', workCategory: 'MEETING', plannedHours: 2, status: 'TODO', statusSource: 'AUTO', unassignedReason: '会议沟通', kr: null }
  ],
  summary: { plannedHours: 14, availableHours: 40, remainingHours: 26, unassignedCount: 1, unassignedHours: 2, doneCount: 0 },
  krOptions: { month: { krs: [] }, quarter: { krs: [] } },
  suggestions: [],
  can: { edit: true, submit: false }
})
const ACTUALS = () => ({
  week: '2027-W06', source: 'LIVE', updatedAt: '2027-02-10T02:32:00Z', nextWeek: '2027-W07',
  items: [
    { itemId: '11', plannedHours: 8, actualHours: 11, diff: 3, rate: 1.375, status: 'DOING', flags: { overrun: true, notStarted: false } },
    { itemId: '12', plannedHours: 4, actualHours: 3, diff: -1, rate: 0.75, status: 'DOING', flags: { overrun: false, notStarted: false } },
    { itemId: '13', plannedHours: 2, actualHours: 0, diff: -2, rate: 0, status: 'TODO', flags: { overrun: false, notStarted: true } }
  ],
  unplanned: { hours: 2, ratio: 0.125, count: 1, rows: [{ id: '901', workDate: '2027-02-10', hours: 2, status: 'APPROVED', project: { id: '3', name: '甲项目' }, task: { id: '103', title: '功能C' }, content: '帮同事排查', suggested: false }] },
  total: 16, plannedActualHours: 14, totalHours: 16, pendingHours: 3, approvedHours: 13,
  features: { done: 1, verified: 2, doneItems: 0 }
})

const calc = (progress, extra = {}) => ({ value: null, target: null, progress, pendingHours: 0, source: 'AUTO', settled: false, error: false, formula: null, timeProgress: 0.3, tone: 'green', ...extra })
const TREE = () => ({
  year: 2027, today: '2027-02-10', owner: { id: '7', name: 'B0811 林晓' }, yearState: { status: 'SUBMITTED' }, banner: 'YEAR_UNCONFIRMED',
  tree: {
    id: '1', type: 'YEAR', key: '2027', progress: 0.35, timeProgress: 0.11, tone: 'green', current: true, settledAt: null,
    objectives: [{ id: 'o1', title: '年度交付', weight: 100, progress: 0.35, tone: 'green', keyResults: [{ id: '1', title: '全年投入 240h', metricType: 'AUTO_HOURS', parentKrId: null, calc: calc(0.35, { source: 'ROLLUP', formula: { kind: 'ROLLUP', children: 4 } }) }] }],
    children: [
      {
        id: '2', type: 'QUARTER', key: '2027-Q1', progress: 0.53, timeProgress: 0.45, tone: 'green', current: true, settledAt: null,
        objectives: [{ id: 'o2', title: 'Q1 交付', weight: 100, progress: 0.53, tone: 'green', keyResults: [{ id: '2', title: 'Q1 投入 60h', metricType: 'AUTO_HOURS', parentKrId: '1', calc: calc(0.53, { source: 'ROLLUP', formula: { kind: 'ROLLUP', children: 3 } }) }] }],
        children: [
          { id: '5', type: 'MONTH', key: '2027-01', progress: 0.6, timeProgress: 1, tone: 'red', current: false, settledAt: '2027-02-04T18:00:00Z', objectives: [], weeks: [] },
          {
            id: '6', type: 'MONTH', key: '2027-02', progress: 0.6, timeProgress: 0.4, tone: 'green', current: true, settledAt: null,
            objectives: [{
              id: 'o3', title: '2 月', weight: 100, progress: 0.6, tone: 'green',
              keyResults: [
                { id: '3', title: '本月投入 20h', metricType: 'AUTO_HOURS', parentKrId: '2', calc: calc(0.6, { value: 12, target: 20, pendingHours: 4, formula: { kind: 'HOURS', value: 12, target: 20 } }) },
                { id: '4', title: '验收 4 个', metricType: 'AUTO_FEATURES', parentKrId: '2', calc: calc(0.75, { value: 3, target: 4, settled: true, formula: { kind: 'FEATURES', value: 3, target: 4 } }) },
                { id: '9', title: '异常', metricType: 'AUTO_HOURS', parentKrId: '2', calc: calc(null, { error: true, source: 'ERROR' }) }
              ]
            }],
            weeks: [{ id: 'w6', key: '2027-W06', start: '2027-02-08', end: '2027-02-14', status: 'IN_PROGRESS', current: true, plannedHours: 14, actualHours: 16, itemCount: 3 }]
          },
          { id: '7', type: 'MONTH', key: '2027-03', progress: null, timeProgress: 0, tone: null, current: false, settledAt: null, objectives: [], weeks: [] }
        ]
      },
      { id: '3', type: 'QUARTER', key: '2027-Q2', progress: null, timeProgress: 0, tone: null, current: false, settledAt: null, objectives: [], children: [] }
    ]
  }
})
const BREAKDOWN = () => ({
  kr: { id: '3', title: '本月投入 20h', metricType: 'AUTO_HOURS', objectiveTitle: '2 月' },
  period: { key: '2027-02', type: 'MONTH' }, owner: { id: '7' },
  calc: calc(0.6, { value: 12, target: 20, pendingHours: 3, formula: { kind: 'HOURS', value: 12, target: 20 } }),
  tasks: [
    { id: '101', title: '功能A', status: 'IN_PROGRESS', hours: 9, counted: false, verifiedBy: null, project: { name: '甲项目' } },
    { id: '102', title: '功能B', status: 'VERIFIED', hours: 3, counted: true, verifiedBy: 'VERIFIED', project: { name: '甲项目' }, doc: { docNo: 'RD-0003' } }
  ],
  hours: { total: 12, autoHours: 12, pending: 3, byWeek: [{ week: '2027-W06', hours: 12, pendingHours: 3, count: 2 }], rows: [{ id: '801', workDate: '2027-02-08', hours: 9, status: 'APPROVED', task: '功能A', project: '甲项目', content: '联调' }, { id: '802', workDate: '2027-02-09', hours: 3, status: 'SUBMITTED', task: '功能B', project: '甲项目' }] },
  features: { counted: 1, candidates: 2 },
  planItems: [{ id: '11', week: '2027-W06', kind: 'TASK', label: '功能A', plannedHours: 8, actualHours: 9 }, { id: '12', week: '2027-W06', kind: 'REQ_DOC', label: 'RD-0003 文档D', plannedHours: 4, actualHours: 3 }]
})

describe('① 纯函数', () => {
  test('我的本周: 实际 / 偏差 / 执行率; 偏差 > +30% 橙(overrun)、实际 0 且过周三灰(idle); 状态用匹配后的; 老接口回落按功能汇总', () => {
    const v = VIEW()
    const a = ACTUALS()
    const c = v.items.map(it => actualCell(it, a))
    assert.deepEqual(c.map(x => [x.actual, x.diff, x.tone, x.status]), [[11, 3, 'overrun', 'DOING'], [3, -1, '', 'DOING'], [0, -2, 'idle', 'TODO']])
    assert.deepEqual([fmtDiff(1), fmtDiff(-2), fmtDiff(0), fmtDiff(null)], ['+1h', '−2h', '0h', '—'])
    assert.deepEqual([fmtRate(1.125), fmtRate(1), fmtRate(null)], ['112.5%', '100%', ''])
    const old = { byTask: [{ taskId: '101', hours: 5 }] }
    assert.equal(actualOf(v.items[0], old), 5)
    assert.equal(actualOf(v.items[1], old), null)
    assert.deepEqual(actualCell(v.items[0], old), { actual: 5, diff: null, rate: null, tone: '', status: 'TODO' })
  })

  test('计划外一行 / 明细的功能列 / 更新时间(上海 HH:mm) / 顶部 4 个数(完成 = 条目完成, 验收 = 本周验收功能数) / 下周建议 → 候选', () => {
    assert.deepEqual(unplannedLine(ACTUALS()), { hours: 2, pct: 13, count: 1, rows: ACTUALS().unplanned.rows })
    assert.equal(unplannedLine({ unplanned: { hours: 0, rows: [] } }), null)
    assert.equal(unplannedWhat({ task: { title: '功能C' } }), '功能C')
    assert.equal(unplannedWhat({ task: null, categoryLabel: '会议沟通' }), '会议沟通')
    assert.equal(unplannedWhat({}), '—')
    assert.equal(updatedHm('2027-02-10T02:32:00Z'), '10:32')
    assert.equal(updatedHm(null), '')
    const s = topStats(VIEW(), ACTUALS())
    assert.deepEqual(s.map(x => [x.key, x.value]), [['planned', '14h'], ['used', '16h'], ['done', '0'], ['accepted', '2']])
    assert.deepEqual(candidateFromSuggestion({ kind: 'TASK', taskId: '103', label: '功能C', project: { name: '甲' } }), { kind: 'TASK', taskId: '103', title: '功能C', project: { name: '甲' } })
    assert.deepEqual(candidateFromSuggestion({ kind: 'CHORE', workCategory: 'MEETING' }), { kind: 'CHORE', workCategory: 'MEETING' })
    assert.equal(candidateFromSuggestion({ kind: 'CHORE', workCategory: null }), null)
  })

  test('树: 百分比 / 宽度 / 默认展开当年当季当月(没有当前就第一个) / 周期名 / 已结算', () => {
    assert.deepEqual([pct(0.625), pct(null), pct(1)], ['63%', '—', '100%'])
    assert.deepEqual([barWidth(0.5), barWidth(1.5), barWidth(null)], [50, 100, 0])
    assert.deepEqual([...defaultExpanded(TREE().tree)], ['2027', '2027-Q1', '2027-02'])
    const future = TREE().tree
    future.current = false
    for (const q of future.children) { q.current = false; for (const m of q.children) m.current = false }
    assert.deepEqual([...defaultExpanded(future)], ['2027', '2027-Q1', '2027-01'])
    assert.equal(defaultExpanded(null).size, 0)
    const t = TREE().tree
    assert.deepEqual([periodLabel(t, tz), periodLabel(t.children[0], tz), periodLabel(t.children[0].children[0], tz)], ['2027 年', 'Q1', '1 月'])
    assert.equal(settledLabel(t.children[0].children[0], tz), '1 月已结算')
  })

  test('KR 小字: 「62% · 系统算」/ 含待审 4h / 已结算 / 计算失败(不显示 0); 公式(实际 31h ÷ 目标 50h、已验收 3 ÷ 目标 5、子 KR 加权、阶段、手填)', () => {
    assert.deepEqual(calcBadge(calc(0.62, { pendingHours: 4 }), tz), { main: '62% · 系统算', pending: '含待审 4h', settled: false, error: false })
    assert.deepEqual(calcBadge(calc(0.75, { settled: true, pendingHours: 4 }), tz), { main: '75% · 系统算', pending: null, settled: true, error: false })
    assert.deepEqual(calcBadge(calc(null, { error: true }), tz), { main: '计算失败，已通知管理员', pending: null, settled: false, error: true })
    assert.equal(calcBadge(calc(0.4, { source: 'MANUAL' }), tz).main, '40% · 手填')
    assert.equal(formulaText({ formula: { kind: 'HOURS', value: 31, target: 50 } }, tz), '实际 31h ÷ 目标 50h')
    assert.equal(formulaText({ formula: { kind: 'FEATURES', value: 3, target: 5 } }, tz), '已验收 3 ÷ 目标 5')
    assert.equal(formulaText({ formula: { kind: 'ROLLUP', children: 3 } }, tz), '3 条子 KR 按拆解权重加权')
    assert.equal(formulaText({ formula: { kind: 'MILESTONE', value: 1, target: 4 } }, tz), '已完成阶段 1 ÷ 4')
    assert.equal(formulaText({ formula: { kind: 'NUMBER', value: 6, target: 10 } }, tz), '当前 6 ÷ 目标 10（手填）')
    assert.equal(formulaText({ progress: 1, formula: { kind: 'BINARY' } }, tz), '已完成')
    assert.equal(formulaText(null, tz), '')
    assert.equal(timeText(0.42, tz), '时间已过 42%')
    assert.deepEqual([toneClass('red'), toneClass('x')], ['tone-red', ''])
  })

  test('链路: 月 KR → 季 KR → 年 KR(parentKrId 一致); 链接: 周 → 我的本周, 期 → 目标页, 功能 / 工时; 抽屉页签与验收文案', () => {
    const idx = krIndex(TREE().tree)
    assert.deepEqual(krChain(idx, '3').map(k => [k.id, k.level]), [['3', 'MONTH'], ['2', 'QUARTER'], ['1', 'YEAR']])
    assert.deepEqual(krChain(idx, '4').map(k => k.id), ['4', '2', '1'])
    assert.deepEqual(weekLink({ key: '2027-W06' }, '9'), { path: '/admin/okr/week', query: { week: '2027-W06', userId: '9' } })
    assert.deepEqual(weekLink({ key: '2027-W06' }), { path: '/admin/okr/week', query: { week: '2027-W06' } })
    assert.deepEqual(goalLink({ type: 'MONTH', key: '2027-02' }), { path: '/admin/okr/goals', query: { level: 'MONTH', period: '2027-02' } })
    assert.deepEqual(taskLink(5), { path: '/admin/tasks', query: { open: '5' } })
    assert.deepEqual(timesheetLink({ id: 8 }), { path: '/admin/timesheets', query: { detail: '8' } })
    assert.deepEqual(DRAWER_TABS, ['tasks', 'hours', 'items'])
    assert.deepEqual(['VERIFIED', 'DOC_ACCEPTED'].map(v => featureState({ verifiedBy: v })), ['verified', 'doc_accepted'])
    assert.deepEqual([featureState({ status: 'VERIFIED' }), featureState({ status: 'DONE' }), featureState({ status: 'TODO' })], ['verified_other', 'pending', 'doing'])
  })
})

describe('② 渲染', () => {
  const page = compileView('views/okr/MyWeek.vue')
  const pageState = (view, actuals, extra = {}) => ({
    PLAN_STATUS_TONE, ITEM_STATUS_TONE, fmtH, itemSub, itemLink, krLink, krOptionLabel, fmtDiff, fmtRate, unplannedWhat, updatedHm, candidateFromSuggestion,
    weekKeyNow: view?.week || '2027-W06', isMine: true, prevDisabled: false, loading: false, loadError: '', notAvailable: false, view, actuals,
    editorOpen: false, flash: '', stats: topStats(view, actuals), isMobile: false, go() {}, shift() {}, onSaved() {},
    cells: (view?.items || []).map(it => actualCell(it, actuals)), unplanned: unplannedLine(actuals), unplannedOpen: false,
    suggesting: '', suggestedIds: new Set(), preset: [], suggest() {}, addSuggested() {}, ...extra
  })
  const SUBS = { Okr27PlanEditor: true }

  test('桌面: 实际 h / 偏差两列; 偏差 > +30% 橙色、执行率; 实际 0 且过了周三灰「未开工」; 计划外一行; 右上「工时更新于 10:32」; 验收数', async () => {
    const html = await renderView(page, pageState(VIEW(), ACTUALS()), SUBS)
    assert.match(html, />Actual h<\/th><th class="num">Diff<\/th>/)
    assert.match(html, /class="num is-overrun" data-test="okr27-diff-0"[^>]*>\s*\+3h<small class="mw-rate">137\.5%<\/small>/)
    assert.match(html, /data-test="okr27-diff-1"[^>]*>\s*−1h/)
    assert.ok(!/is-overrun" data-test="okr27-diff-1"/.test(html))
    assert.match(html, /data-test="okr27-actual-0"[^>]*><!--\[-->11h<!--\]-->/)
    assert.match(html, /data-test="okr27-actual-2"[^>]*><span class="mw-idle" data-test="okr27-idle">Not started<\/span>/)
    assert.match(html, /data-test="okr27-week-unplanned"/)
    assert.match(html, /Unplanned hours 2h/)
    assert.match(html, /13% of actual · 1 entries/)
    assert.ok(!html.includes('okr27-unplanned-list'), '默认收起')
    assert.match(html, /data-test="okr27-week-updated"[^>]*>\s*Hours updated 10:32/)
    assert.match(html, /data-test="okr27-stat-accepted"[^>]*><b class="mw-stat-v">2<\/b>/)
    assert.match(html, /data-test="okr27-stat-used"[^>]*><b class="mw-stat-v">16h<\/b>/)
    // 状态按匹配后的(有工时 → 进行中)
    assert.match(html, /data-test="okr27-week-row-0"[\s\S]*?Doing/)
  })

  test('点开计划外: 列出日期 / 项目 / 功能 / 内容 + 「加入下周规划」; 已加入的变「已加入下周」; 看别人没有按钮', async () => {
    const html = await renderView(page, pageState(VIEW(), ACTUALS(), { unplannedOpen: true }), SUBS)
    assert.match(html, /data-test="okr27-unplanned-list"/)
    assert.match(html, /data-test="okr27-unplanned-901"[\s\S]*?2027-02-10[\s\S]*?甲项目[\s\S]*?功能C[\s\S]*?帮同事排查[\s\S]*?2h/)
    assert.match(html, /data-test="okr27-unplanned-add-901"[^>]*>Add to next week/)
    const a = ACTUALS()
    a.unplanned.rows[0].suggested = true
    const done = await renderView(page, pageState(VIEW(), a, { unplannedOpen: true }), SUBS)
    assert.match(done, /data-test="okr27-unplanned-suggested"[^>]*>Added to next week/)
    const other = await renderView(page, pageState(VIEW(), ACTUALS(), { unplannedOpen: true, isMine: false }), SUBS)
    assert.ok(!other.includes('okr27-unplanned-add-901'))
  })

  test('375: 卡片里也有实际 / 偏差 / 未开工; 已结算的周显示快照说明; 下周建议条「加入规划」', async () => {
    const v = VIEW()
    v.suggestions = [{ id: '61', kind: 'TASK', taskId: '103', label: '功能C', hours: 2, inPlan: false }, { id: '62', kind: 'CHORE', workCategory: 'MEETING', label: '会议沟通', hours: 1, inPlan: true }]
    const a = { ...ACTUALS(), source: 'SNAPSHOT', updatedAt: '2027-02-14T18:00:00Z' }
    const html = await renderView(page, pageState(v, a, { isMobile: true }), SUBS)
    assert.match(html, /data-test="okr27-card-actual-0"[\s\S]*?11h[\s\S]*?is-overrun">\+3h/)
    assert.match(html, /data-test="okr27-card-actual-2"><span class="mw-idle">Not started/)
    assert.match(html, /data-test="okr27-week-updated"[^>]*>\s*Settled · snapshot 02:00/)
    assert.match(html, /data-test="okr27-week-actuals-note"[^>]*>\s*This week is settled/)
    assert.match(html, /data-test="okr27-week-suggestions"/)
    assert.match(html, /data-test="okr27-suggest-add-61"[^>]*>Add to plan/)
    assert.ok(!html.includes('okr27-suggest-add-62'), '已在规划里的不再给按钮')
  })

  const tree = compileView('views/okr/OkrTree.vue')
  const treeState = (data, extra = {}) => ({
    PLAN_STATUS_TONE, periodLabel, settledLabel, weekLink, goalLink, year: 2027, minYear: 2027, isMine: true, ownerQuery: '', loading: false, loadError: '', data,
    open: defaultExpanded(data?.tree), isOpen: n => defaultExpanded(data?.tree).has(n.key), toggle() {}, go() {}, openDetail() {}, drawerOpen: false, drawerKr: '', isMobile: false, ...extra
  })
  const TREE_SUBS = { Okr27KrDrawer: true, Okr27TreeBar: true }

  test('树: 年度未确认黄条; 默认展开当年 / 当季 / 当月(Q2、1 月、3 月收起); 1 月已结算锁标; 周行带计划 / 实际', async () => {
    const html = await renderView(tree, treeState(TREE()), { ...TREE_SUBS, Okr27TreeObjectives: true })
    assert.match(html, /data-test="okr27-tree-banner"[^>]*>\s*Annual goals awaiting manager confirmation/)
    assert.match(html, /aria-expanded="true" data-test="okr27-tree-toggle-2027"/)
    assert.match(html, /aria-expanded="true" data-test="okr27-tree-toggle-2027-Q1"/)
    assert.match(html, /aria-expanded="true" data-test="okr27-tree-toggle-2027-02"/)
    assert.match(html, /aria-expanded="false" data-test="okr27-tree-toggle-2027-Q2"/)
    assert.match(html, /data-test="okr27-tree-settled-2027-01"[^>]*>🔒 Month 1 settled/)
    assert.match(html, /data-test="okr27-tree-week-2027-W06"[\s\S]*?Plan 14h · Actual 16h/)
    assert.ok(!html.includes('okr27-tree-weeks-2027-01'), '收起的月不渲染周')
    const conf = TREE()
    conf.banner = null
    assert.ok(!(await renderView(tree, treeState(conf), { ...TREE_SUBS, Okr27TreeObjectives: true })).includes('okr27-tree-banner'))
    const viewing = await renderView(tree, treeState(TREE(), { isMine: false, ownerQuery: '7' }), { ...TREE_SUBS, Okr27TreeObjectives: true })
    assert.match(viewing, /Viewing B0811 林晓(&#39;|')s OKR/)
  })

  test('O / KR: 进度条带「62% · 系统算」与时间进度; 含待审 / 已结算; 计算失败不显示 0; 「明细」按钮; 公式小字', async () => {
    const objs = compileView('components/okr/Okr27TreeObjectives.vue')
    const node = TREE().tree.children[0].children[1]
    const html = await renderView(objs, { node, ownerQuery: '', badgeOf: k => calcBadge(k.calc, tz), formulaText: (c) => formulaText(c, tz), goalLink, settledText: '已结算' }, { Okr27TreeBar: { props: ['progress', 'label', 'time', 'testId', 'tone'], setup: p => () => `[bar ${p.testId} ${p.label || pct(p.progress)} t=${p.time} ${p.tone || ''}]` } })
    assert.match(html, /\[bar okr27-tree-obar-o3 60% t=0\.4 green\]/)
    assert.match(html, /\[bar okr27-tree-krbar-3 60% · 系统算 t=0\.3 green\]/)
    assert.match(html, /data-test="okr27-tree-pending-3"[^>]*>含待审 4h/)
    assert.match(html, /data-test="okr27-tree-locked-4"/)
    assert.ok(!html.includes('okr27-tree-pending-4'), '已结算不再显示含待审')
    assert.match(html, /data-test="okr27-tree-failed-9"[^>]*>计算失败，已通知管理员/)
    assert.ok(!html.includes('okr27-tree-krbar-9'))
    assert.match(html, /data-test="okr27-tree-detail-3"/)
    assert.match(html, /实际 12h ÷ 目标 20h/)
    const empty = await renderView(objs, { node: TREE().tree.children[0].children[2], ownerQuery: '', badgeOf: () => ({}), formulaText: () => '', goalLink, settledText: '' }, {})
    assert.match(empty, /data-test="okr27-tree-empty-2027-03"/)
  })

  test('进度条: 宽度 / 颜色 / 时间刻度 / 「时间已过 x%」', async () => {
    const bar = compileView('components/okr/Okr27TreeBar.vue')
    const html = await renderView(bar, { progress: 0.25, tone: 'red', time: 1, label: '', testId: 'b', toneClass, barWidth, pct, timeText: v => timeText(v, tz) }, {})
    assert.match(html, /class="tb tone-red" data-test="b"/)
    assert.match(html, /tb-fill" style="width:25%;"/)
    assert.match(html, /tb-time" style="left:100%;"/)
    assert.match(html, /时间已过 100%/)
  })

  test('明细抽屉: 功能(状态 / 验收)· 工时(每周 + 逐条, 合计 = KR 实际值)· 周规划(计划 / 实际), 每行可点', async () => {
    const drawer = compileView('components/okr/Okr27KrDrawer.vue')
    const data = BREAKDOWN()
    const state = { modelValue: true, mobile: true, data, loading: false, error: '', tab: 'tasks', badge: calcBadge(data.calc, tz), ownerParam: '', FEATURE_TONE: {}, fmtH, formulaText: (c) => formulaText(c, tz), toneClass, featureState, taskLink, timesheetLink, weekLink, load() {} }
    const html = await renderView(drawer, state, { 'el-drawer': false, 'el-tabs': false, 'el-tab-pane': false })
    assert.match(html, /data-test="okr27-kr-drawer-pct"[^>]*>60% · 系统算/)
    assert.match(html, /实际 12h ÷ 目标 20h/)
    assert.match(html, /含待审 3h/)
    assert.match(html, /data-test="okr27-kr-task-102"[\s\S]*?Accepted/)
    assert.match(html, /data-test="okr27-kr-task-101"[\s\S]*?In progress[\s\S]*?9h/)
    assert.match(html, /data-test="okr27-kr-weeks"[\s\S]*?2027-W06[\s\S]*?12h/)
    assert.match(html, /data-test="okr27-kr-ts-802"[\s\S]*?Pending/)
    assert.match(html, /data-test="okr27-kr-hours-total"[^>]*>Total 12h/)
    assert.match(html, /data-test="okr27-kr-item-11"[\s\S]*?2027-W06 · 功能A[\s\S]*?Plan 8h · Actual 9h/)
    assert.equal(data.hours.total, data.calc.value, '工时合计 = KR 实际值')
  })
})

describe('③ 接线', () => {
  test('路由 /admin/okr/tree; 菜单「我的 OKR」在我的本周之后; 接口 tree / breakdown / addSuggestion; 我的本周用 actualCell', () => {
    assert.match(read('router/index.js'), /path: 'okr\/tree', name: 'AdminOkrTree', component: \(\) => import\('@\/views\/okr\/OkrTree\.vue'\)/)
    const nav = read('views/admin/navMenu.js')
    assert.match(nav, /'\/admin\/okr\/week'[\s\S]{0,200}'\/admin\/okr\/tree', title: 'okr27\.tree\.menu'/)
    const api = read('api/index.js')
    for (const m of ['tree:', 'breakdown:', 'addSuggestion:', 'removeSuggestion:']) assert.ok(api.includes(m), m)
    assert.match(api, /\/api\/okr\/v27\/krs\/\$\{encodeURIComponent\(krId\)\}\/breakdown/)
    assert.match(read('views/okr/MyWeek.vue'), /actualCell\(it, actuals\.value\)/)
    assert.match(read('components/okr/Okr27PlanEditor.vue'), /if \(props\.preset\?\.length\) addToForm\(form\.value, props\.preset, \$t\)/)
  })
})

describe('④ 文案', () => {
  test('文档原文: 未开工 / 计划外工时 6h / 加入下周规划 / 工时更新于 / 系统算 / 含待审 / 已结算 / 时间已过 / 待主管确认 / 计算失败 / 三个页签', () => {
    const w = zh.okr27.week
    const t = zh.okr27.tree
    assert.equal(w.not_started, '未开工')
    assert.equal(fill(w.unplanned_line, { p0: 6 }), '计划外工时 6h')
    assert.equal(w.add_next_week, '加入下周规划')
    assert.equal(fill(w.updated_at, { p0: '10:32' }), '工时更新于 10:32')
    assert.equal(w.col_diff, '偏差')
    assert.equal(t.menu, '我的 OKR')
    assert.equal(t.banner.YEAR_UNCONFIRMED, '年度目标待主管确认')
    assert.equal(fill(t.time_passed, { p0: 40 }), '时间已过 40%')
    assert.equal(fill(t.settled, { p0: '1 月' }), '1 月已结算')
    assert.equal(t.calc_failed, '计算失败，已通知管理员')
    assert.equal(fill(t.f_hours, { p0: 31, p1: 50 }), '实际 31h ÷ 目标 50h')
    assert.equal(fill(t.f_features, { p0: 3, p1: 5 }), '已验收 3 ÷ 目标 5')
    assert.deepEqual([t.tab_tasks, t.tab_hours, t.tab_items].map(s => s.split(' ')[0]), ['功能', '工时', '周规划'])
    // en 与 zh 键一致
    const keys = o => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v).map(x => `${k}.${x}`) : [k])).sort()
    assert.deepEqual(keys(en.okr27.tree), keys(t))
    for (const k of ['not_started', 'unplanned_line', 'add_next_week', 'updated_at', 'col_diff', 'suggest_bar']) assert.ok(en.okr27.week[k], k)
  })
})
