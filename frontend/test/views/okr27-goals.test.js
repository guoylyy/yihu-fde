// 0.8.9 OKR 2.0(P0-a1)前端: 周期设置 + 年 / 季 / 月目标
//   ① 纯函数(okr27.js): 周期切换 / 表单 ↔ 接口(自动类型不带当前值)/ 字段级报错 / 拆解默认值 ÷4 ÷3 / 拆解按钮置灰原因
//   ② 渲染: 编辑抽屉的红字 + 自动类型只读与小字; 目标页的前置提示与置灰; 周期设置的归属月
//   ③ 接线: 路由 / 菜单 / 接口 / 系统设置里的周期卡片; 现有周 OKR 页面不动
//   ④ 文案中英齐全
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { compileView, renderView } from '../helpers/sfc-render.js'
import {
  LEVELS, METRIC_OPTIONS, isAutoMetric, defaultPeriod, validPeriod, shiftPeriod, parentPeriodKey, weekBelongs, generateUi,
  emptyObjective, toForm, toPayload, onMetricChange, weightSum, errorsByPath, errorsOf, objectiveErrors, krError,
  splitDrafts, mergeSplit, parentKrTitle, splitUi, krValueText, pendingConfirmCount, shToday
} from '../../src/views/okr/okr27.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')

const PARENTS = {
  objectives: [
    { id: '10', title: '交付能力', keyResults: [
      { id: '101', title: '交付 120 个功能', metricType: 'NUMBER', unit: '个', targetValue: 120, defaultTarget: 30, children: 0 },
      { id: '102', title: '投入 1600h', metricType: 'AUTO_HOURS', unit: 'h', targetValue: 1600, defaultTarget: 400, children: 1 }
    ] },
    { id: '20', title: '客户满意', keyResults: [{ id: '201', title: '满意度 90%', metricType: 'PERCENT', unit: null, targetValue: 90, defaultTarget: 90, children: 0 }] }
  ]
}

describe('① 纯函数', () => {
  test('周期: 默认当年 / 当季 / 当月, 早于 2027-01-01 落到起始期; 合法性; 左右切换跨年; 上级周期', () => {
    assert.equal(defaultPeriod('YEAR', '2026-12-26'), '2027')
    assert.equal(defaultPeriod('QUARTER', '2026-12-26'), '2027-Q1')
    assert.equal(defaultPeriod('MONTH', '2026-12-26'), '2027-01')
    assert.equal(defaultPeriod('QUARTER', '2027-05-03'), '2027-Q2')
    assert.equal(defaultPeriod('MONTH', '2027-11-30'), '2027-11')
    assert.ok(validPeriod('YEAR', '2027') && validPeriod('QUARTER', '2027-Q4') && validPeriod('MONTH', '2027-12'))
    assert.ok(!validPeriod('QUARTER', '2027-Q5') && !validPeriod('MONTH', '2027-13') && !validPeriod('YEAR', '27'))
    assert.equal(shiftPeriod('YEAR', '2027', 1), '2028')
    assert.equal(shiftPeriod('QUARTER', '2027-Q4', 1), '2028-Q1')
    assert.equal(shiftPeriod('QUARTER', '2027-Q1', -1), '2026-Q4')
    assert.equal(shiftPeriod('MONTH', '2027-01', -1), '2026-12')
    assert.equal(shiftPeriod('MONTH', '2027-12', 1), '2028-01')
    assert.equal(parentPeriodKey('QUARTER', '2027-Q2'), '2027')
    assert.equal(parentPeriodKey('MONTH', '2027-05'), '2027-Q2')
    assert.equal(parentPeriodKey('YEAR', '2027'), null)
    assert.match(shToday(new Date('2026-12-25T17:00:00Z')), /^2026-12-26$/, '上海时间')
    assert.deepEqual(LEVELS, ['YEAR', 'QUARTER', 'MONTH'])
  })

  test('周期设置: W13 归属 4 月 / Q2; 生成按钮在下一年齐了时置灰', () => {
    assert.deepEqual(weekBelongs({ monthOfWeek: 4 }), { month: 4, quarter: 2 })
    assert.equal(weekBelongs({ monthOfWeek: null }), null)
    const full = generateUi({ year: 2028, counts: { YEAR: 1, QUARTER: 4, MONTH: 12, WEEK: 52 }, expected: { YEAR: 1, QUARTER: 4, MONTH: 12, WEEK: 52 } })
    assert.deepEqual(full, { year: 2028, complete: true, counts: '1/4/12/52' })
    const none = generateUi({ year: 2028, counts: {}, expected: { YEAR: 1, QUARTER: 4, MONTH: 12, WEEK: 53 } })
    assert.equal(none.complete, false)
    assert.equal(none.counts, '1/4/12/53')
  })

  test('OKR-05 类型下拉多两项自动类型; 切到自动: 单位默认 h / 个、当前值清空; 提交时自动类型不带 currentValue', () => {
    assert.deepEqual(METRIC_OPTIONS.slice(-2), ['AUTO_HOURS', 'AUTO_FEATURES'])
    assert.ok(isAutoMetric('AUTO_HOURS') && isAutoMetric('AUTO_FEATURES') && !isAutoMetric('NUMBER'))
    const k = { metricType: 'AUTO_HOURS', unit: '', currentValue: '12' }
    onMetricChange(k)
    assert.equal(k.unit, 'h')
    assert.equal(k.currentValue, '')
    const f = { metricType: 'AUTO_FEATURES', unit: 'x', currentValue: '3' }
    assert.equal(onMetricChange(f).unit, '个')
    const form = [{ id: null, title: ' 交付 ', weight: '100', keyResults: [
      { id: '5', title: '工时', metricType: 'AUTO_HOURS', unit: 'h', targetValue: '1600', currentValue: '99', weight: '60', parentKrId: null },
      { id: null, title: '功能', metricType: 'NUMBER', unit: '个', targetValue: '120', currentValue: '7', weight: '40', parentKrId: null }
    ] }]
    const p = toPayload(form, 'YEAR')
    assert.equal(p[0].title, '交付')
    assert.ok(!('currentValue' in p[0].keyResults[0]), '自动类型不带当前值')
    assert.equal(p[0].keyResults[0].id, '5')
    assert.equal(p[0].keyResults[1].currentValue, 7)
    assert.equal(p[0].keyResults[0].targetValue, 1600)
    assert.ok(!('parentKrId' in p[0].keyResults[0]), '年度不带上级')
    const q = toPayload([{ ...form[0], parentObjectiveId: '10', keyResults: [{ ...form[0].keyResults[1], parentKrId: '101' }] }], 'QUARTER')
    assert.equal(q[0].parentObjectiveId, '10')
    assert.equal(q[0].keyResults[0].parentKrId, '101')
    const b = toPayload([{ title: 'o', weight: '', keyResults: [{ title: 'k', metricType: 'BINARY', targetValue: '', currentValue: '', weight: '' }] }])
    assert.equal(b[0].keyResults[0].targetValue, 1)
    assert.equal(b[0].weight, null)
  })

  test('表单: 接口 → 表单数字转字符串; 新 O 默认 2 条 KR; 权重合计', () => {
    const f = toForm([{ id: '1', title: 'O', weight: 50, keyResults: [{ id: '2', title: 'K', metricType: 'AUTO_HOURS', unit: 'h', targetValue: 100, currentValue: 12.5, weight: 100 }] }])
    assert.equal(f[0].weight, '50')
    assert.equal(f[0].keyResults[0].currentValue, '12.5')
    assert.equal(emptyObjective().keyResults.length, 2)
    assert.equal(weightSum([{ weight: '33.33' }, { weight: '33.33' }, { weight: '33.34' }]), 100)
    assert.equal(weightSum([{ weight: '' }, { weight: '90' }]), 90)
  })

  test('字段级报错: 422 data.errors(带 path)→ 按 O / KR 字段取', () => {
    const err = { message: 'x', data: { code: 8404, data: { errors: [
      { name: 'GOAL_INVALID', path: 'oWeights', message: 'O 权重合计 90，要等于 100' },
      { path: 'o.0.krs', message: '“交付”的 KR 需要 2–5 个，当前 1 个' },
      { path: 'o.0.kr.0.targetValue', message: '“工时”的目标值要大于 0' },
      { path: 'o.0.kr.0.targetValue', message: '重复的只留第一条' }
    ] } } }
    const map = errorsOf(err)
    assert.equal(map.oWeights, 'O 权重合计 90，要等于 100')
    assert.deepEqual(objectiveErrors(map, 0), ['“交付”的 KR 需要 2–5 个，当前 1 个'])
    assert.equal(krError(map, 0, 0, 'targetValue'), '“工时”的目标值要大于 0')
    assert.equal(krError(map, 0, 1, 'targetValue'), '')
    assert.deepEqual(errorsOf({ message: 'no data' }), {})
    assert.deepEqual(errorsByPath([{ message: 'no path' }]), {})
  })

  test('OKR-03 / 04 拆解: 勾选的上级 KR → 草稿(目标值 = 后端默认 ÷4 / ÷3); 并进本期按上级 O 分组、权重清空', () => {
    const d = splitDrafts(PARENTS, ['101', '201'])
    assert.equal(d.length, 2)
    assert.equal(d[0].targetValue, '30', '120 ÷ 4')
    assert.equal(d[0].parentTarget, 120)
    assert.equal(d[0].parentKrId, '101')
    assert.equal(d[1].targetValue, '90', '百分比保持上级值')
    const cur = [{ id: '7', title: '交付能力 Q1', weight: 100, parentObjectiveId: '10', keyResults: [{ id: '8', title: '已有', metricType: 'NUMBER', targetValue: 10, weight: 100, parentKrId: '102' }] }]
    const form = mergeSplit(cur, d, PARENTS)
    assert.equal(form.length, 2, '已有对应 O 的追加, 没有的新建')
    assert.equal(form[0].keyResults.length, 2)
    assert.ok(form[0].keyResults.every(k => k.weight === ''), '受影响 O 的 KR 权重清空(后端均分)')
    assert.equal(form[1].title, '客户满意')
    assert.equal(form[1].parentObjectiveId, '20')
    assert.ok(form.every(o => o.weight === ''), '新建了 O → O 权重也清空')
    assert.equal(parentKrTitle(PARENTS, '201'), '客户满意 › 满意度 90%')
    assert.equal(parentKrTitle(PARENTS, '999'), '')
  })

  test('拆解按钮: 没年度目标 → 置灰 +「请先提交年度目标」; 未到编辑时间 / 只读也置灰', () => {
    assert.deepEqual(splitUi({ requirement: { ok: false, hint: '请先提交年度目标' }, window: { open: true }, can: { edit: false } }), { disabled: true, reason: { text: '请先提交年度目标' } })
    const notOpen = splitUi({ period: { key: '2027-Q2' }, requirement: { ok: true }, window: { open: false, openDate: '2027-03-25' }, can: { edit: false } })
    assert.deepEqual(notOpen.reason, { key: 'okr27.not_open', params: { p0: '2027-Q2', p1: '2027-03-25' } })
    assert.equal(splitUi({ requirement: { ok: true }, window: { open: true }, can: { edit: false } }).reason.key, 'okr27.readonly')
    assert.deepEqual(splitUi({ requirement: { ok: true }, window: { open: true }, can: { edit: true } }), { disabled: false, reason: null })
    assert.equal(splitUi(null).disabled, true)
  })

  test('KR 数字 / 团队待确认人数', () => {
    assert.equal(krValueText({ metricType: 'AUTO_HOURS', unit: 'h', currentValue: 0, targetValue: 400 }), '0 / 400h')
    assert.equal(krValueText({ metricType: 'PERCENT', currentValue: 30, targetValue: 90 }), '30 / 90%')
    assert.equal(krValueText({ metricType: 'BINARY' }), null)
    assert.equal(pendingConfirmCount([{ can: { confirm: true } }, { can: { confirm: false } }, {}]), 1)
  })
})

describe('② 渲染', () => {
  const drawerRender = compileView('components/okr/Okr27GoalDrawer.vue')
  const helpers = { METRIC_OPTIONS, isAutoMetric, objectiveErrors, krError, weightSum, onMetricChange, emptyKr: () => ({}), emptyObjective, emit() {} }

  test('年度编辑抽屉: 后端 422 的原文标到字段下(O 数 / KR 数 / 权重 / 目标值); 自动类型当前值只读 + 小字「系统按工时/验收自动计算」', async () => {
    const form = toForm([{ title: '交付', weight: 90, keyResults: [
      { title: '投入工时', metricType: 'AUTO_HOURS', unit: 'h', targetValue: 0, weight: 100 }
    ] }])
    const errors = {
      oWeights: 'O 权重合计 90，要等于 100',
      'o.0.krs': '“交付”的 KR 需要 2–5 个，当前 1 个',
      'o.0.kr.0.targetValue': '“投入工时”的目标值要大于 0'
    }
    const html = await renderView(drawerRender, {
      ...helpers, modelValue: true, level: 'YEAR', view: { period: { key: '2027' } }, mode: 'edit', busy: '', errors,
      form, reason: '', title: 'Yearly · 2027', needReason: false, topErrors: [errors.oWeights], parentKrs: [], isMobile: true
    }, { 'el-drawer': true })
    assert.match(html, /data-test="okr27-top-error"[^>]*>O 权重合计 90，要等于 100</)
    assert.match(html, /data-test="okr27-o-error-0"[^>]*>“交付”的 KR 需要 2–5 个，当前 1 个</)
    assert.match(html, /data-test="okr27-kr-target-error-0-0"[^>]*>“投入工时”的目标值要大于 0</)
    assert.match(html, /data-test="okr27-kr-auto-0-0"[^>]*>Calculated by the system from hours \/ acceptance</)
    assert.match(html, /readonly disabled placeholder="—" data-test="okr27-kr-current-0-0"/)
    assert.match(html, /Objective weights total 90/)
    assert.ok(!html.includes('okr27-kr-parent-'), '年度没有上级 KR 下拉')
  })

  test('季度抽屉: 每条 KR 有上级 KR 下拉; 本期已开始要写原因', async () => {
    const form = toForm([{ title: 'Q1', weight: 100, parentObjectiveId: '10', keyResults: [{ title: 'k', metricType: 'NUMBER', targetValue: 30, weight: 100, parentKrId: '101' }] }])
    const html = await renderView(drawerRender, {
      ...helpers, modelValue: true, level: 'QUARTER', view: { period: { key: '2027-Q1' } }, mode: 'edit', busy: '', errors: { 'o.0.kr.0.parentKrId': '季度 KR「k」要挂一条上级年度 KR' },
      form, reason: '', title: 'Quarterly · 2027-Q1', needReason: true, topErrors: [], parentKrs: [{ id: '101', label: '交付能力 › 交付 120 个功能' }], isMobile: false
    }, { 'el-drawer': true })
    assert.match(html, /data-test="okr27-kr-parent-0-0"/)
    assert.match(html, /交付能力 › 交付 120 个功能/)
    assert.match(html, /季度 KR「k」要挂一条上级年度 KR/)
    assert.match(html, /data-test="okr27-reason"/)
  })

  const pageRender = compileView('views/okr/OkrGoals.vue')
  const pageState = (view, extra = {}) => ({
    LEVELS, STATE_TONE: {}, isAutoMetric, parentKrTitle, krValueText, shortTime: s => s,
    tab: view.level, periodKey: view.period.key, view, team: [], changes: [], busy: '', errors: {}, loading: false, loadError: '',
    showTeam: true, teamPending: 0, isMine: true, split: splitUi(view), splitReason: splitUi(view).reason?.text || '',
    drawerOpen: false, drawerMode: 'edit', drawerInitial: null, splitOpen: false, changesOpen: false, isMobile: true,
    setTab() {}, shift() {}, viewPerson() {}, goNextMonth() {}, openDrawer() {}, submitCurrent() {}, confirmYear() {}, lockYear() {},
    save() {}, requestChange() {}, onSplitNext() {}, onDecided() {}, ...extra
  })
  const SUBS = { Okr27GoalDrawer: true, Okr27SplitDialog: true, OkrChangeReviewDialog: true }
  const baseView = (over = {}) => ({
    level: 'QUARTER', period: { key: '2027-Q1', startDate: '2027-01-01', endDate: '2027-03-31' }, owner: { id: '1', name: 'B089 E' }, state: null,
    objectives: [], completion: 0, requirement: { ok: false, hint: '请先提交年度目标' }, window: { open: true, started: false }, parentOptions: { objectives: [] },
    hints: {}, pendingChange: null, can: { edit: false, submit: false, confirm: false, lock: false, requestChange: false }, ...over
  })

  test('季度页: 没年度目标 → 拆解按钮置灰 + 提示「请先提交年度目标」', async () => {
    const html = await renderView(pageRender, pageState(baseView()), SUBS)
    assert.match(html, /data-test="okr27-requirement"[^>]*>请先提交年度目标</)
    assert.match(html, /<div type="primary" disabled data-test="okr27-split-btn"/)
    assert.match(html, /content="请先提交年度目标"/, '悬停提示同一句')
    assert.match(html, /Break down from yearly/)
  })

  test('年度页: 已提交 → 状态标签 + 待确认条; 主管看下属 → 确认按钮; 自动 KR 打「自动」标 + 小字; 月度页提示下月缺目标', async () => {
    const view = baseView({
      level: 'YEAR', period: { key: '2027', startDate: '2027-01-01', endDate: '2027-12-31' }, requirement: { ok: true }, state: { status: 'SUBMITTED' },
      objectives: [{ id: '1', title: '交付', weight: 100, keyResults: [{ id: '2', title: '投入', metricType: 'AUTO_HOURS', unit: 'h', currentValue: 0, targetValue: 1600, weight: 100 }] }],
      can: { edit: true, submit: true, confirm: true, lock: true, requestChange: false }
    })
    const html = await renderView(pageRender, pageState(view, { isMine: false }), SUBS)
    assert.match(html, /data-test="okr27-state"[^>]*>Submitted · awaiting manager</)
    assert.match(html, /data-test="okr27-confirm"/)
    assert.match(html, /data-test="okr27-lock"/)
    assert.match(html, /data-test="okr27-viewing"/)
    assert.match(html, /data-test="okr27-kr-auto-tag-0-0"/)
    assert.match(html, /0 \/ 1600h/)
    assert.ok(!html.includes('okr27-split-btn'), '年度没有拆解按钮')
    const month = baseView({ level: 'MONTH', period: { key: '2027-01', startDate: '2027-01-01', endDate: '2027-01-31' }, requirement: { ok: true }, hints: { nextMonthMissing: true } })
    const mh = await renderView(pageRender, pageState(month), SUBS)
    assert.match(mh, /data-test="okr27-next-month"[^>]*>\s*Next month has no monthly KRs yet/)
  })

  test('周期设置: 周页签每行起止 + 归属「4 月 / Q2」; 生成按钮文案带年份', async () => {
    const render = compileView('components/okr/Okr27PeriodSettings.vue')
    const html = await renderView(render, {
      TYPES: ['YEAR', 'QUARTER', 'MONTH', 'WEEK'], PERIOD_STATUS_TONE: {}, belongs: weekBelongs, loading: false, generating: false, maxYear: 2027, year: 2027, type: 'WEEK',
      counts: { YEAR: 1, QUARTER: 4, MONTH: 12, WEEK: 52 }, gen: { year: 2028, complete: false }, shift() {}, generate() {},
      rows: [{ id: '1', key: '2027-W13', type: 'WEEK', startDate: '2027-03-29', endDate: '2027-04-04', monthOfWeek: 4, status: 'UPCOMING' }]
    })
    assert.match(html, /2027-W13/)
    assert.match(html, /2027-03-29 ~ 2027-04-04/)
    assert.match(html, /data-test="okr27-period-belongs"[^>]*>Month 4 \/ Q2</)
    assert.match(html, /Generate 2028 periods/)
  })
})

describe('③ 接线', () => {
  test('路由 /admin/okr/goals; 周 OKR 原路由都在; 菜单「目标管理 → 目标」', () => {
    const r = read('router/index.js')
    assert.match(r, /path: 'okr\/goals', name: 'AdminOkrGoals', component: \(\) => import\('@\/views\/okr\/OkrGoals\.vue'\)/)
    for (const name of ['AdminOkr', 'AdminOkrWeek', 'AdminOkrWeekly', 'AdminOkrHistory', 'AdminOkrTeam', 'AdminOkrPerson']) assert.match(r, new RegExp(`name: '${name}'`))
    // 0.8.19 挪进「目标管理」, 在组里简称「目标」; 可见性不变(okr 模块开着全员)
    assert.match(read('views/admin/navMenu.js'), /'\/admin\/okr\/goals', title: 'nav\.okr_goals', icon: 'Flag', show: okrOn \}/)
    assert.match(read('views/admin/navMenu.js'), /const okrOn = moduleEnabled\('okr'\)/)
  })

  test('接口: /api/okr/v27 周期 / 目标 / 确认 / 锁定; 变更申请复用 /plan/changes(带 period)', () => {
    const api = read('api/index.js')
    for (const p of ['/api/okr/v27/periods?', '/api/okr/v27/periods/generate', '/api/okr/v27/goals?', '/api/okr/v27/goals/submit', '/api/okr/v27/goals/confirm', '/api/okr/v27/goals/lock', '/api/okr/v27/goals/team?']) assert.ok(api.includes(p), p)
    assert.match(api, /requestChange: \(\{ period, reason, objectives \}, targetUserId\) => request\('\/api\/okr\/plan\/changes'/)
  })

  test('系统设置 OKR 页签(只给 ADMIN)第一张卡片是周期; 页面用到的子组件都在', () => {
    const s = read('views/admin/SystemSettings.vue')
    assert.match(s, /v-if="isAdmin"[^>]*name="okr"/)
    assert.ok(s.indexOf('<Okr27PeriodSettings') > s.indexOf('name="okr"'))
    const page = read('views/okr/OkrGoals.vue')
    for (const c of ['Okr27GoalDrawer', 'Okr27SplitDialog', 'OkrChangeReviewDialog']) assert.match(page, new RegExp(`import ${c} from`))
    assert.match(read('components/okr/Okr27SplitDialog.vue'), /splitDrafts\(props\.view\?\.parentOptions, picked\.value\)/)
  })

  test('现有周 OKR 页面不 import okr27 的模块(0.8.10 起只多一条归档灰条文案 okr27.week.*)', () => {
    for (const f of ['views/okr/MyOkr.vue', 'views/okr/TeamOkr.vue', 'views/okr/OkrHistory.vue', 'views/okr/OkrPerson.vue']) {
      assert.ok(!/from ['"][^'"]*okr27/.test(read(f)), f)
      assert.ok(!/okr27\.(?!week\.)/.test(read(f)), `${f} 只用 okr27.week.* 文案`)
    }
  })
})

describe('④ 文案', () => {
  const flat = (o, pre = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${pre}${k}.`) : [[`${pre}${k}`, v]]))
  test('okr27 中英键一致、无空值、不含 vue-i18n 特殊字符(@ |)', () => {
    const z = flat(zh.okr27)
    const e = flat(en.okr27)
    assert.deepEqual(z.map(([k]) => k).sort(), e.map(([k]) => k).sort())
    for (const [k, v] of [...z, ...e]) {
      assert.ok(String(v).trim(), k)
      assert.ok(!/[@|]/.test(v), `${k}: ${v}`)
      assert.ok(!/\{(?!p\d\})/.test(v), `${k} 只允许 {p0} 这类占位: ${v}`)
    }
  })
  test('文档原文: 自动类型小字 / 提交提示 / 下月提示 / 类型下拉', () => {
    assert.equal(zh.okr27.auto_hint, '系统按工时/验收自动计算')
    assert.equal(zh.okr27.submitted_ok, '已提交，等待主管确认')
    assert.equal(zh.okr27.next_month_missing, '下月还没有月度 KR，周规划将无法挂目标')
    assert.equal(zh.okr27.metric.AUTO_HOURS, '按工时自动算（h）')
    assert.equal(zh.okr27.metric.AUTO_FEATURES, '按验收功能数自动算（个）')
    assert.equal(zh.okr27.periods.generate, '生成 {p0} 周期')
    assert.equal(zh.okr27.periods.generated_tip, '{p0} 周期已生成')
  })
})
