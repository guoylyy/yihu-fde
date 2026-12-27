// 0.8.10 OKR 2.0(P0-a2)前端: 我的本周 + 周时间规划编辑 + 新旧切换
//   ① 纯函数(okr27Week.js): 默认周 / 旧周判定与跳转 / 表单 ↔ 接口 / 合计与提示 / 添加去重 / KR 下拉分组 / 字段级错误
//   ② 渲染: 我的本周(桌面表格、375 卡片、空状态、迟交灰标、只读)/ 编辑抽屉(超工时红字、未归属说明 + 红字、可用工时原因)/ 选择器置灰
//   ③ 接线: 路由 / 菜单 / 接口 / 旧周 OKR 页灰条与跳转
//   ④ 文案(文档原文)
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { h } from 'vue'
import { compileView, renderView } from '../helpers/sfc-render.js'
import {
  mondayOf, isLegacyWeek, defaultWeekKey, validWeekKey, legacyRedirect, fmtH, topStats, actualOf, itemSub, formFromView, toPlanPayload,
  actualCell, fmtDiff, fmtRate, unplannedLine, unplannedWhat, updatedHm, candidateFromSuggestion,
  formSummary, overCapacityParams, unassignedConfirm, availableChanged, missingReasons, itemFromCandidate, inForm, candidateKey, addToForm,
  moveTo, krOptionLabel, krGroups, krEmptyHint, krLink, itemLink, planErrorsOf, itemError, UNASSIGNED, PLAN_STATUS_TONE, ITEM_STATUS_TONE,
  ITEM_STATUSES, REASON_TYPES, CANDIDATE_TABS
} from '../../src/views/okr/okr27Week.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')
const fill = (s, p) => s.replace(/\{(\w+)\}/g, (_, k) => p[k])

const VIEW = () => ({
  week: '2027-W02', status: 'DRAFT', phase: 'FUTURE', defaultAvailableHours: 40, workdays: 5,
  period: { key: '2027-W02', startDate: '2027-01-11', endDate: '2027-01-17' }, belongs: { month: 1, quarter: 1, monthKey: '2027-01', quarterKey: '2027-Q1' },
  owner: { id: '7', name: 'B0810 林晓' },
  plan: { id: '1', status: 'DRAFT', availableHours: 32, availableReasonType: 'LEAVE', availableReasonLabel: '请假', availableReason: '周五请假', lateSubmit: false },
  items: [
    { id: '11', kind: 'TASK', label: '登录页', taskId: '101', krId: '501', plannedHours: 8, expectedOutput: '联调完', status: 'DOING', statusSource: 'AUTO', project: { name: '甲项目' }, doc: { docNo: 'RD-0003' }, task: { docItemNo: '4' }, kr: { id: '501', title: '本月投入 130h', objectiveTitle: '月度交付', level: 'MONTH', period: '2027-01', progress: 0.35 } },
    { id: '12', kind: 'TASK', label: '导出', taskId: '102', krId: '502', plannedHours: 8, status: 'TODO', statusSource: 'MANUAL', project: { name: '甲项目' }, kr: { id: '502', title: '验收 3 个功能', objectiveTitle: '月度交付', level: 'MONTH', period: '2027-01', progress: 0 } },
    { id: '13', kind: 'CHORE', label: '会议沟通', workCategory: 'MEETING', krId: null, plannedHours: 4, status: 'TODO', statusSource: 'AUTO', unassignedReason: '会议沟通', kr: null }
  ],
  summary: { plannedHours: 20, availableHours: 32, remainingHours: 12, unassignedCount: 1, unassignedHours: 4, doneCount: 0 },
  krOptions: {
    month: { level: 'MONTH', period: '2027-01', krs: [{ id: '501', title: '本月投入 130h', objectiveTitle: '月度交付', progress: 0.35 }, { id: '502', title: '验收 3 个功能', objectiveTitle: '月度交付', progress: 0 }] },
    quarter: { level: 'QUARTER', period: '2027-Q1', krs: [{ id: '601', title: '本季投入 400h', objectiveTitle: '季度交付', progress: 0.1 }] }
  },
  can: { edit: true, submit: true }
})
const ACTUALS = { totalHours: 6, pendingHours: 3, byTask: [{ taskId: '101', hours: 5 }], updatedAt: '2027-01-12T02:32:00Z' }

describe('① 纯函数', () => {
  test('周: 周一日期; 2026-W53 及以前是旧周 OKR; 2026 年里默认看 2027-W01; 旧地址带 2026 的周 → 旧只读页, 其余 → 我的本周', () => {
    assert.equal(mondayOf('2027-W01'), '2027-01-04')
    assert.equal(mondayOf('2026-W53'), '2026-12-28')
    assert.ok(isLegacyWeek('2026-W53') && isLegacyWeek('2026-W50') && !isLegacyWeek('2027-W01'))
    assert.equal(defaultWeekKey(new Date('2026-12-26T04:00:00Z')), '2027-W01')
    assert.equal(defaultWeekKey(new Date('2027-02-10T04:00:00Z')), '2027-W06')
    assert.ok(validWeekKey('2027-W02') && !validWeekKey('2027-2') && !validWeekKey(''))
    assert.deepEqual(legacyRedirect({}), { path: '/admin/okr/week', query: {} })
    assert.deepEqual(legacyRedirect({ week: '2026-W50', userId: '3' }), { path: '/admin/okr/weekly', query: { week: '2026-W50', userId: '3' } })
    assert.deepEqual(legacyRedirect({ week: '2027-W03', ownerId: '9' }), { path: '/admin/okr/week', query: { week: '2027-W03', userId: '9' } })
    assert.deepEqual(legacyRedirect({ week: 'current' }), { path: '/admin/okr/week', query: {} })
  })

  test('顶部 4 个数: 计划 h / 已用 h(含待审)/ 完成 / 验收先「—」; 条目实际 h 只给功能条目', () => {
    const s = topStats(VIEW(), ACTUALS)
    assert.deepEqual(s.map(x => [x.key, x.value]), [['planned', '20h'], ['used', '6h'], ['done', '0'], ['accepted', '—']])
    assert.equal(s[1].sub, 3)
    assert.equal(topStats(VIEW(), null)[1].value, '—')
    assert.equal(actualOf(VIEW().items[0], ACTUALS), 5)
    assert.equal(actualOf(VIEW().items[1], ACTUALS), 0)
    assert.equal(actualOf(VIEW().items[2], ACTUALS), null)
    assert.equal(fmtH(7.5), '7.5h')
    assert.equal(itemSub(VIEW().items[0]), '甲项目 · RD-0003 #4')
  })

  test('表单 ↔ 接口: KR / 未归属 / 事务类 / 手动状态; 未挂 KR 的不带 krId', () => {
    const f = formFromView(VIEW())
    assert.equal(f.availableHours, 32)
    assert.deepEqual(f.items.map(i => i.krChoice), ['501', '502', UNASSIGNED])
    const p = toPlanPayload(f)
    assert.deepEqual(p.items[0], { id: '11', kind: 'TASK', taskId: '101', krId: '501', plannedHours: 8, expectedOutput: '联调完', unassignedReason: null })
    assert.deepEqual(p.items[1].status, 'TODO')
    assert.equal(p.items[1].statusSource, 'MANUAL')
    assert.deepEqual(p.items[2], { id: '13', kind: 'CHORE', workCategory: 'MEETING', krId: null, plannedHours: 4, expectedOutput: null, unassignedReason: '会议沟通' })
    assert.equal(p.availableReasonType, 'LEAVE')
    const empty = formFromView({ defaultAvailableHours: 40, items: [] })
    assert.equal(empty.availableHours, 40)
    assert.equal(availableChanged(empty, 40), false)
    assert.equal(availableChanged({ availableHours: 32 }, 40), true)
  })

  test('合计: 可用 · 已排 · 剩; 超了多少(红字原文); 未归属确认(条数 / 小时 / 占比)', () => {
    const f = formFromView(VIEW())
    const s = formSummary(f)
    assert.deepEqual([s.plannedHours, s.availableHours, s.remainingHours, s.over], [20, 32, 12, false])
    assert.deepEqual(unassignedConfirm(s), { p0: 1, p1: 4, p2: 20 })
    f.availableHours = 40
    f.items[0].plannedHours = 20
    f.items[1].plannedHours = 20
    f.items[2].plannedHours = 6
    const o = formSummary(f)
    assert.equal(o.over, true)
    assert.equal(fill(zh.okr27.week.over_capacity, overCapacityParams(o)), '计划 46h 超过本周可用 40h，请减 6h 或调整可用工时')
    assert.equal(fill(zh.okr27.week.unassigned_confirm, { p0: 3, p1: 6, p2: 15 }), '有 3 条共 6h 未归属（占 15%），确定提交？')
    assert.equal(unassignedConfirm({ unassignedCount: 0 }), null)
  })

  test('未归属说明 4–100 字(前端先拦); 新条目从选择器来: 工时空、带出上次挂的 KR; 事务类默认未归属; 重复跳过', () => {
    const f = formFromView(VIEW())
    f.items[2].unassignedReason = '会议'
    assert.deepEqual(missingReasons(f), [2])
    f.items[2].unassignedReason = '例会 + 周报'
    assert.deepEqual(missingReasons(f), [])
    const t = itemFromCandidate({ kind: 'TASK', taskId: '103', title: '新功能', project: { name: '甲项目' }, doc: { docNo: 'RD-0003' }, docItemNo: '7', suggestedKrId: '601' })
    assert.deepEqual([t.kind, t.taskId, t.plannedHours, t.krChoice, t.sub], ['TASK', '103', null, '601', '甲项目 · RD-0003 #7'])
    const c = itemFromCandidate({ kind: 'CHORE', workCategory: 'TRAINING' }, k => `T(${k})`)
    assert.deepEqual([c.krChoice, c.unassignedReason, c.sub], [UNASSIGNED, 'T(okr27.week.category.TRAINING)', undefined], '事务类副标题只显示一次「事务类」(行模板已带种类)')
    const d = itemFromCandidate({ kind: 'REQ_DOC', requirementDocId: 9, docNo: 'RD-0009', title: '整份' })
    assert.deepEqual([d.requirementDocId, d.label], ['9', 'RD-0009 整份'])
    assert.ok(inForm(f, { kind: 'TASK', taskId: '101' }) && !inForm(f, { kind: 'TASK', taskId: '999' }) && !inForm(f, { kind: 'CHORE', workCategory: 'MEETING' }))
    assert.deepEqual([candidateKey({ kind: 'TASK', taskId: 1 }), candidateKey({ kind: 'REQ_DOC', requirementDocId: 2 }), candidateKey({ kind: 'CHORE', workCategory: 'MEETING' })], ['T1', 'D2', 'CMEETING'])
    const r = addToForm(f, [{ kind: 'TASK', taskId: '101', title: 'dup' }, { kind: 'TASK', taskId: '104', title: '新' }, { kind: 'CHORE', workCategory: 'MEETING' }], k => k)
    assert.deepEqual(r, { added: 2, skipped: 1 })
    assert.equal(f.items.length, 5)
    moveTo(f.items, 4, 0)
    assert.equal(f.items[0].kind, 'CHORE')
    assert.equal(moveTo([1, 2], 0, 5).join(), '1,2')
  })

  test('KR 下拉: 按月度 / 季度分组, 「O 标题 › KR 标题 · 当前 %」; 没有月度 KR → 「去拆解」; 链接', () => {
    assert.equal(krOptionLabel({ objectiveTitle: '月度交付', title: '本月投入 130h', progress: 0.35 }), '月度交付 › 本月投入 130h · 35%')
    const g = krGroups(VIEW())
    assert.deepEqual(g.map(x => [x.level, x.period, x.options.length]), [['month', '2027-01', 2], ['quarter', '2027-Q1', 1]])
    assert.equal(krEmptyHint(VIEW()), null)
    const v = VIEW()
    v.krOptions.month.krs = []
    assert.deepEqual(krEmptyHint(v).link, { path: '/admin/okr/goals', query: { level: 'MONTH', period: '2027-01' } })
    assert.deepEqual(krGroups(v).map(x => x.level), ['quarter'])
    assert.deepEqual(krLink({ period: '2027-Q1' }), { path: '/admin/okr/goals', query: { level: 'QUARTER', period: '2027-Q1' } })
    assert.deepEqual(itemLink({ kind: 'TASK', taskId: '5' }), { path: '/admin/tasks', query: { open: '5' } })
    assert.deepEqual(itemLink({ kind: 'REQ_DOC', requirementDocId: '8' }), { path: '/admin/requirement-docs/8' })
    assert.equal(itemLink({ kind: 'CHORE' }), null)
  })

  test('后端 422 的 data.errors → 行上的错误', () => {
    const err = { message: '第 1 条没挂 KR…', data: { data: { errors: [{ path: 'items.0.unassignedReason', message: '第 1 条没挂 KR，要标「未归属」并写 4–100 字说明' }, { path: 'items.2.krId' }] } } }
    const m = planErrorsOf(err)
    assert.equal(itemError(m, 0), '第 1 条没挂 KR，要标「未归属」并写 4–100 字说明')
    assert.equal(itemError(m, 2), '第 1 条没挂 KR…', '没有 message 的用整体提示')
    assert.equal(itemError(m, 1), '')
  })
})

describe('② 渲染', () => {
  const page = compileView('views/okr/MyWeek.vue')
  const pageState = (view, extra = {}) => ({
    PLAN_STATUS_TONE, ITEM_STATUS_TONE, fmtH, actualOf, itemSub, itemLink, krLink, krOptionLabel,
    fmtDiff, fmtRate, unplannedWhat, updatedHm, candidateFromSuggestion,
    weekKeyNow: view?.week || '2027-W02', isMine: true, prevDisabled: false, loading: false, loadError: '', notAvailable: false, view, actuals: extra.actuals ?? ACTUALS,
    editorOpen: false, flash: '', stats: topStats(view, extra.actuals ?? ACTUALS), isMobile: false, go() {}, shift() {}, onSaved() {},
    cells: (view?.items || []).map(it => actualCell(it, extra.actuals ?? ACTUALS)), unplanned: unplannedLine(extra.actuals ?? ACTUALS), unplannedOpen: false,
    suggesting: '', suggestedIds: new Set(), preset: [], suggest() {}, addSuggested() {}, ...extra
  })
  const SUBS = { Okr27PlanEditor: true }

  test('桌面: 4 个数 + 表格(条目 / 计划 h / 挂的 KR / 预期产出 / 状态 / 实际 h)+ 编辑规划; 未归属行红字', async () => {
    const html = await renderView(page, pageState(VIEW()), SUBS)
    assert.match(html, /data-test="okr27-stat-planned"[^>]*><b class="mw-stat-v">20h<\/b>/)
    assert.match(html, /data-test="okr27-stat-used"[^>]*><b class="mw-stat-v">6h<\/b>/)
    assert.match(html, /incl\. 3h pending review/)
    assert.match(html, /data-test="okr27-stat-accepted"[^>]*><b class="mw-stat-v">—<\/b>/)
    assert.match(html, /data-test="okr27-week-table"/)
    for (const col of ['Item', 'Planned h', 'KR', 'Expected output', 'Status', 'Actual h', 'Diff']) assert.ok(html.includes(`<th`) && html.includes(col), col)
    assert.match(html, /月度交付 › 本月投入 130h · 35%/)
    assert.match(html, /class="mw-unassigned">Unassigned<small> · 会议沟通<\/small>/)
    assert.match(html, /data-test="okr27-week-edit"/)
    assert.match(html, /Counts toward month 1 \/ Q1/)
    assert.match(html, /data-test="okr27-week-unassigned"/)
    assert.ok(!html.includes('okr27-week-cards'))
  })

  test('375(手机): 表格变卡片, 计划 / 实际 / KR / 预期产出都在; 已提交 + 迟交灰标; 过去周只读', async () => {
    const v = VIEW()
    v.status = 'SUBMITTED'
    v.plan.lateSubmit = true
    v.phase = 'PAST'
    v.can = { edit: false, submit: false }
    const html = await renderView(page, pageState(v, { isMobile: true }), SUBS)
    assert.ok(!html.includes('okr27-week-table'))
    assert.match(html, /data-test="okr27-week-card-0"/)
    assert.match(html, /data-test="okr27-card-actual-0"><!--\[-->5h<!--\]-->/)
    assert.match(html, /联调完/)
    assert.match(html, /data-test="okr27-week-status"[^>]*>Submitted</)
    assert.match(html, /data-test="okr27-week-late"[^>]*>Late</)
    assert.match(html, /data-test="okr27-week-readonly"/)
    assert.ok(!html.includes('okr27-week-edit'), '过去周没有编辑')
  })

  test('空状态 / 看别人 / 从旧页跳来的提示 / 旧体系的周', async () => {
    const v = VIEW()
    v.items = []
    v.plan = null
    v.status = 'NONE'
    const html = await renderView(page, pageState(v, { isMine: false, flash: '2027 年起每周提交时间规划' }), SUBS)
    assert.match(html, /data-test="okr27-week-empty"[^>]*>\s*<p>No time plan for this week yet<\/p>/)
    assert.match(html, /data-test="okr27-week-viewing"/)
    assert.match(html, /data-test="okr27-week-flash"[^>]*>2027 年起每周提交时间规划</)
    const old = await renderView(page, pageState(null, { loadError: '2027 年起每周提交时间规划；2026-W50 属于旧的周 OKR', notAvailable: true }), SUBS)
    assert.match(old, /data-test="okr27-week-error"/)
    assert.match(old, /Weekly OKR history \(2026 and earlier\)/)
  })

  const editor = compileView('components/okr/Okr27PlanEditor.vue')
  const edState = (form, extra = {}) => ({
    ITEM_STATUSES, REASON_TYPES, UNASSIGNED, fmtH, overCapacityParams, itemError,
    form, errs: {}, topError: '', busy: '', pickOpen: false, dragFrom: -1, unassignedTouched: false,
    sum: formSummary(form), changed: availableChanged(form, 40), groups: krGroups(VIEW()), emptyHint: null, submitted: false,
    view: VIEW(), week: '2027-W02', modelValue: true, mobile: false,
    reset() {}, clearErr() {}, move() {}, onDrop() {}, remove() {}, setStatus() {}, onAdd() {}, save() {}, ...extra
  })
  const Drawer = { setup: (_, { slots }) => () => h('div', [slots.default?.(), slots.footer?.()]) }
  const ED_SUBS = { 'el-drawer': Drawer, 'el-input-number': true, 'el-option-group': true, Okr27PickDialog: true }

  test('编辑抽屉: 「可用 · 已排 · 剩」; 超可用工时 → 红字原文(不弹框); 改了可用工时 → 原因下拉', async () => {
    const f = formFromView(VIEW())
    f.availableHours = 40
    f.items[0].plannedHours = 20
    f.items[1].plannedHours = 20
    f.items[2].plannedHours = 6
    const html = await renderView(editor, edState(f), ED_SUBS)
    assert.match(html, /data-test="okr27-capacity"/)
    assert.match(html, /class="pe-cap is-over"/)
    assert.match(html, /data-test="okr27-over"[^>]*>Planned 46h exceeds the 40h available this week\. Cut 6h or adjust available hours</)
    assert.ok(!html.includes('okr27-reason-type'), '默认 40h 不用选原因')
    const g = formFromView(VIEW())
    const h2 = await renderView(editor, edState(g), ED_SUBS)
    assert.match(h2, /data-test="okr27-reason-type"/)
    assert.match(h2, /data-test="okr27-remaining"[^>]*>12h</)
    assert.match(h2, /data-test="okr27-submit"/)
    assert.match(h2, /data-test="okr27-save-draft"/)
  })

  test('编辑抽屉: 未归属行出说明框 + 红字「未归属工时不计入任何 KR」; 后端字段错误标到行上; 已提交只剩「保存」', async () => {
    const f = formFromView(VIEW())
    const html = await renderView(editor, edState(f, { errs: { 'items.2.unassignedReason': '第 3 条没挂 KR，要标「未归属」并写 4–100 字说明' }, submitted: true }), ED_SUBS)
    assert.match(html, /data-test="okr27-reason-2"/)
    assert.match(html, /data-test="okr27-unassigned-hint-2"[^>]*>Unassigned hours don&#39;t count toward any KR</)
    assert.ok(!html.includes('okr27-reason-0'), '挂了 KR 的行没有说明框')
    assert.match(html, /data-test="okr27-item-err-2"[^>]*>第 3 条没挂 KR/)
    assert.match(html, /data-test="okr27-save"/)
    assert.ok(!html.includes('okr27-submit"'))
    assert.match(html, /月度交付 › 本月投入 130h · 35%/)
    assert.match(html, /Monthly KRs · 2027-01/)
  })

  test('选择器: 5 个页签; 已在规划中的行置灰 + 提示', async () => {
    const pick = compileView('components/okr/Okr27PickDialog.vue')
    const PickRow = { props: ['row', 'sel', 'disabled', 'doc'], setup: p => () => h('div', { 'data-test': `row-${p.row.taskId}`, 'data-off': String(!!p.disabled) }, p.row.title) }
    const html = await renderView(pick, {
      CANDIDATE_TABS, modelValue: true, mobile: true, week: '2027-W02', form: formFromView(VIEW()), tab: 'tasks', q: '', loading: false, error: '',
      rows: [{ kind: 'TASK', taskId: '101', title: '登录页', inPlan: true }, { kind: 'TASK', taskId: '103', title: '新功能', inPlan: false }],
      open: new Set(), picked: new Map(), emptyText: '', isOff: r => !!r.inPlan, isSel: () => false, toggle() {}, flip() {}, setTab() {}, onSearch() {}, load() {}, add() {}, PickRow
    }, { PickRow })
    for (const t of CANDIDATE_TABS) assert.match(html, new RegExp(`data-test="okr27-pick-tab-${t}"`))
    assert.match(html, /data-test="row-101" data-off="true"/)
    assert.match(html, /data-test="row-103" data-off="false"/)
    assert.match(html, /My features.*Requirement pool.*My projects.*Routine.*My KRs/s)
  })
})

describe('③ 接线', () => {
  test('路由: /admin/okr/week(我的本周)、/admin/okr/weekly(原周 OKR 页); /okr 与 /admin/okr 走 legacyRedirect', () => {
    const r = read('router/index.js')
    assert.match(r, /path: 'okr\/week', name: 'AdminOkrWeek', component: \(\) => import\('@\/views\/okr\/MyWeek\.vue'\)/)
    assert.match(r, /path: 'okr\/weekly', name: 'AdminOkrWeekly', component: \(\) => import\('@\/views\/okr\/MyOkr\.vue'\)/)
    assert.match(r, /path: 'okr', name: 'AdminOkr', redirect: to => legacyRedirect\(to\.query\)/)
    assert.match(r, /path: '\/okr', redirect: to => legacyRedirect\(to\.query\)/)
  })

  test('接口: 5 个 time-plan 方法; 旧周 OKR 页: 归档灰条 + 2027 的周跳我的本周(from=legacy); 团队 / 历史 / 个人页链接直达旧页', () => {
    const api = read('api/index.js')
    for (const m of ['timePlan:', 'saveTimePlan:', 'submitTimePlan:', 'candidates:', 'actuals:']) assert.ok(api.includes(m), m)
    assert.match(api, /\/api\/okr\/v27\/time-plan\/submit/)
    const my = read('views/okr/MyOkr.vue')
    assert.match(my, /weeklySwitch\?\.state === 'ARCHIVED'/)
    assert.match(my, /data-test="okr-archived-bar"/)
    assert.match(my, /d\.weeklySwitch\?\.state === 'RETIRED'[\s\S]{0,80}router\.replace\(\{ path: '\/admin\/okr\/week'[\s\S]{0,80}from: 'legacy'/)
    assert.match(read('views/okr/OkrHistory.vue'), /okr27\.week\.archived_bar/)
    for (const f of ['components/okr/OkrHistoryRow.vue', 'components/okr/OkrWeekBar.vue', 'views/okr/TeamOkr.vue', 'views/okr/OkrPerson.vue']) assert.match(read(f), /\/admin\/okr\/weekly/, f)
    assert.match(read('views/okr/OkrGoals.vue'), /to="\/admin\/okr\/week"/)
  })
})

describe('④ 文案', () => {
  test('文档原文: 超工时 / 未归属确认与红字 / 归档灰条 / 跳转提示 / 已在规划中 / 空状态', () => {
    const w = zh.okr27.week
    assert.equal(w.menu, '我的本周')
    assert.equal(w.archived_bar, '2026 年周 OKR 已归档，只读')
    assert.equal(w.from_legacy, '2027 年起每周提交时间规划')
    assert.equal(w.unassigned_hint, '未归属工时不计入任何 KR')
    assert.equal(w.in_plan, '已在规划中')
    assert.equal(w.empty, '本周还没有时间规划')
    assert.equal(w.pick_empty.tasks, '暂无可选的功能，可以从需求池挑一份需求文档')
    assert.deepEqual([w.submit_anyway, w.back_to_edit], ['仍然提交', '返回修改'])
    assert.equal(w.kr_empty_month, '本月还没有月度 KR')
    assert.equal(w.save_failed, '保存失败，请重试')
    assert.deepEqual(Object.keys(w.tab), CANDIDATE_TABS)
    assert.deepEqual(Object.keys(en.okr27.week.reason), REASON_TYPES)
  })
})
