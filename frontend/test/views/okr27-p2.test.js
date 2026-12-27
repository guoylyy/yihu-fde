// 0.8.16 OKR 2.0(P2)前端: 交付价值(OKR-23)、目标 / 规划模板(OKR-24)、移动端打磨(OKR-25)
//   ① 纯函数: okr27P2.js(价值格子 / 公式 / 金额 / 模板追加不覆盖 / 存为模板 / 预览 / 分组 / 手机卡片 / KR 单选 / 溢出)
//   ② 渲染: 价值格子、树里 KR 的价值行、团队页价值列、价值口径设置、模板弹窗、编辑抽屉手机卡片、目标抽屉「套用模板」
//   ③ 接线: 接口 / 页面挂载 / 文案中英齐全
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { h } from 'vue'
import { compileView, renderView } from '../helpers/sfc-render.js'
import {
  VALUE_METHODS, DEFAULT_VALUE_METHOD, fmtMoney, valueCell, valueFormula, valueSummary, methodDesc, fmtSecs, isBlankObjective, applyYearTemplate,
  applyWeekTemplate, yearTemplateContent, weekTemplateContent, templatePreview, groupTemplates, appliedMessage, mobileCard, sheetKrOptions, QUICK_HOURS,
  hasHorizontalOverflow
} from '../../src/views/okr/okr27P2.js'
import { emptyObjective, toPayload } from '../../src/views/okr/okr27.js'
import {
  ITEM_STATUSES, REASON_TYPES, UNASSIGNED, fmtH, overCapacityParams, itemError, formFromView, formSummary, availableChanged, krGroups, toPlanPayload
} from '../../src/views/okr/okr27Week.js'
import { i18n } from '../../src/i18n/index.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')
const t = (k, a) => i18n.global.t(k, a)
// 中文文案(断言与文档原文一致时用)
const zt = (k, a = {}) => k.split('.').reduce((o, x) => o?.[x], zh).replace(/\{(\w+)\}/g, (_, n) => String(a[n]))

const V_A = { method: 'A', hours: 15, projects: 2, features: 1, amount: 1500, missing: null, partial: false, missingProjects: [], formula: { method: 'A', hours: 15, rate: 800, amount: 1500 } }
const V_A_MISS = { method: 'A', hours: 6, projects: 1, features: 0, amount: null, missing: 'RATE', partial: false, missingProjects: [], formula: { method: 'A', hours: 6, rate: null, amount: null } }
const V_B = {
  method: 'B', hours: 15, projects: 2, features: 1, amount: 50000, missing: null, partial: true, missingProjects: [{ id: '2', name: '对账中心' }],
  formula: { method: 'B', parts: [{ projectId: '1', name: '结算平台', hours: 10, budget: 100000, totalHours: 20, amount: 50000 }, { projectId: '2', name: '对账中心', hours: 5, budget: null, totalHours: 5, amount: null }] }
}
const V_C = { method: 'C', hours: 15, projects: 2, features: 1, amount: null, missing: null, partial: false, missingProjects: [], formula: { method: 'C', projects: 2, features: 1, hours: 15 } }

const YEAR_TPL = {
  id: 'builtin-fde', kind: 'YEAR_GOAL', name: 'FDE 工程师 · 年度目标', builtin: true, isPublic: true,
  content: { objectives: [{ title: '交付能力', weight: 60, keyResults: [
    { title: '全年投入项目工时', metricType: 'AUTO_HOURS', targetValue: 1200, unit: 'h', weight: 40 },
    { title: '全年验收通过的功能', metricType: 'AUTO_FEATURES', targetValue: 60, unit: '个', weight: 40 },
    { title: '客户满意度', metricType: 'NUMBER', targetValue: 4.5, unit: '分', weight: 20 },
    { title: '经验文章', metricType: 'NUMBER', targetValue: 12, unit: '篇', weight: 0 }
  ] }] },
  counts: { objectives: 1, krs: 4 }, can: { edit: false, delete: false }
}
const WEEK_TPL = {
  id: '9', kind: 'WEEK_PLAN', name: '固定事务', builtin: false, isPublic: false, mine: true,
  content: { items: [{ workCategory: 'MEETING', plannedHours: 2, expectedOutput: '周例会' }, { workCategory: 'ROUTINE', plannedHours: 1, expectedOutput: '写周报' }] },
  counts: { items: 2, hours: 3 }, can: { edit: true, delete: true }, owner: { id: '7', name: '林晓' }
}

const VIEW = () => ({
  week: '2027-W06', status: 'DRAFT', phase: 'CURRENT', defaultAvailableHours: 40, workdays: 5,
  period: { key: '2027-W06', startDate: '2027-02-08', endDate: '2027-02-14' }, owner: { id: '7', name: '林晓' },
  plan: { id: '1', status: 'DRAFT', availableHours: 40 },
  items: [
    { id: '11', kind: 'TASK', label: '结算单改版', taskId: '101', krId: '501', plannedHours: 8, status: 'TODO', statusSource: 'AUTO', project: { name: '结算平台' } },
    { id: '12', kind: 'TASK', label: '发票接口', taskId: '102', krId: null, plannedHours: null, status: 'TODO', statusSource: 'AUTO', project: { name: '结算平台' } },
    { id: '13', kind: 'CHORE', label: '会议沟通', workCategory: 'MEETING', krId: null, plannedHours: 2, status: 'TODO', statusSource: 'AUTO', unassignedReason: '会议沟通' }
  ],
  summary: { plannedHours: 10, availableHours: 40, remainingHours: 30, unassignedCount: 1, unassignedHours: 2, doneCount: 0 },
  krOptions: {
    month: { level: 'MONTH', period: '2027-02', krs: [{ id: '501', title: '本月投入 60h', objectiveTitle: '2 月交付', progress: 0.05 }] },
    quarter: { level: 'QUARTER', period: '2027-Q1', krs: [{ id: '601', title: 'Q1 投入 120h', objectiveTitle: 'Q1 交付', progress: 0.2 }] }
  },
  can: { edit: true, submit: true }
})

describe('① 纯函数', () => {
  test('口径: A / B / C, 默认 C; 说明文案与文档一致', () => {
    assert.deepEqual(VALUE_METHODS, ['A', 'B', 'C'])
    assert.equal(DEFAULT_VALUE_METHOD, 'C')
    assert.match(zt('okr27.value.desc_A'), /工时 × 工程师日费率 ÷ 8/)
    assert.match(zt('okr27.value.desc_C'), /项目数 \+ 验收功能数 \+ 工时（默认）/)
    assert.equal(methodDesc('B', t), t('okr27.value.desc_B'))
    assert.equal(fmtSecs(22), '0.02')
    assert.equal(fmtSecs(12345), '12.3')
  })

  test('金额: ¥ + 千分位, 去掉多余的 0', () => {
    assert.equal(fmtMoney(1500), '¥1,500')
    assert.equal(fmtMoney(95238.1), '¥95,238.1')
    assert.equal(fmtMoney(14285.714), '¥14,285.71')
    assert.equal(fmtMoney(null), '—')
  })

  test('价值格子: A 金额; 缺费率 →「—」+「该项目缺少费率/预算」; B 部分缺预算 → 金额 + 提示; C「2 项目 · 1 功能 · 15h」; 没字段 → null', () => {
    assert.deepEqual(valueCell(V_A, t), { text: '¥1,500', missing: false, partial: false, hint: '' })
    const miss = valueCell(V_A_MISS, k => zt(k))
    assert.equal(miss.text, '—')
    assert.equal(miss.hint, '该项目缺少费率/预算')
    const b = valueCell(V_B, (k, a) => zt(k, a))
    assert.equal(b.text, '¥50,000')
    assert.equal(b.partial, true)
    assert.match(b.hint, /对账中心/)
    assert.equal(valueCell(V_C, (k, a) => zt(k, a)).text, '2 项目 · 1 功能 · 15h')
    assert.equal(valueCell(null), null)
  })

  test('悬停公式: A 工时 × 日费率 ÷ 8; B 每个项目一段, 缺预算的写明; C 不折算金额', () => {
    const z = (k, a) => zt(k, a)
    assert.equal(valueFormula(V_A, z), '工时成本：15h × 日费率 ¥800 ÷ 8 = ¥1,500')
    assert.match(valueFormula(V_A_MISS, z), /日费率（未填）/)
    const fb = valueFormula(V_B, z)
    assert.match(fb, /结算平台：预算 ¥100,000 × 10h ÷ 项目总工时 20h = ¥50,000/)
    assert.match(fb, /对账中心：5h，缺少预算 → —/)
    assert.match(fb, /＝ ¥50,000$/)
    assert.equal(valueFormula(V_C, z), '不折算金额：项目 2 个 + 验收功能 1 个 + 工时 15h')
    assert.equal(valueFormula(null), '')
  })

  test('我的 OKR 顶部: 全年 + 本月', () => {
    const s = valueSummary({ method: 'A', total: V_A, byMonth: [{ key: '2027-01', ...V_A_MISS }, { key: '2027-02', ...V_A }] }, '2027-02')
    assert.equal(s.method, 'A')
    assert.equal(s.year.amount, 1500)
    assert.equal(s.month.key, '2027-02')
    assert.equal(valueSummary(null, '2027-02'), null)
  })

  test('套用年度模板: 追加, 不覆盖已有 O; 只拿掉什么都没填的占位 O; 「已追加 4 条（1 个 O）」', () => {
    const form = [emptyObjective(), { id: '1', title: '已有 O', weight: '40', parentObjectiveId: null, keyResults: [{ id: '2', title: '已有 KR', metricType: 'NUMBER', unit: '', targetValue: '3', currentValue: '', weight: '100', parentKrId: null }] }]
    assert.equal(isBlankObjective(form[0]), true)
    assert.equal(isBlankObjective(form[1]), false)
    const r = applyYearTemplate(form, YEAR_TPL)
    assert.deepEqual(r, { objectives: 1, krs: 4, total: 2 })
    assert.equal(form[0].title, '已有 O', '已有的 O 原样在前')
    assert.equal(form[0].keyResults[0].title, '已有 KR')
    // 套用后草稿与模板一致(转成接口格式比)
    const p = toPayload(form, 'YEAR')[1]
    assert.equal(p.title, '交付能力')
    assert.deepEqual(p.keyResults.map(k => [k.title, k.metricType, k.targetValue, k.unit, k.weight]),
      YEAR_TPL.content.objectives[0].keyResults.map(k => [k.title, k.metricType, k.targetValue, k.unit, k.weight]))
    assert.equal(appliedMessage('YEAR_GOAL', r, (k, a) => zt(k, a)), '已追加 4 条（1 个 O）')
  })

  test('套用周规划模板: 追加事务类, 已有条目保留; 同分类 + 同预期产出的跳过; 「已追加 2 条」', () => {
    const form = formFromView(VIEW())
    const r = applyWeekTemplate(form, WEEK_TPL, t)
    assert.deepEqual(r, { added: 2, skipped: 0 })
    assert.equal(form.items.length, 5)
    assert.deepEqual(form.items.slice(0, 3).map(i => i.label), ['结算单改版', '发票接口', '会议沟通'])
    const added = toPlanPayload(form).items.slice(3)
    assert.deepEqual(added.map(i => [i.kind, i.workCategory, i.plannedHours, i.expectedOutput, i.krId]), [['CHORE', 'MEETING', 2, '周例会', null], ['CHORE', 'ROUTINE', 1, '写周报', null]])
    assert.equal(appliedMessage('WEEK_PLAN', r, (k, a) => zt(k, a)), '已追加 2 条')
    const again = applyWeekTemplate(form, WEEK_TPL, t)
    assert.deepEqual(again, { added: 0, skipped: 2 })
    assert.equal(appliedMessage('WEEK_PLAN', { added: 1, skipped: 1 }, (k, a) => zt(k, a)), '已追加 1 条，跳过 1 条重复')
  })

  test('存为模板: 年度只收填好的 O / KR; 周规划只收事务类(没有 → null)', () => {
    const form = [emptyObjective(), { id: null, title: '交付', weight: '60', keyResults: [{ title: '投入', metricType: 'AUTO_HOURS', targetValue: '100', unit: 'h', weight: '100' }, { title: '', metricType: 'NUMBER', targetValue: '' }] }]
    assert.deepEqual(yearTemplateContent(form), { objectives: [{ title: '交付', weight: 60, keyResults: [{ title: '投入', metricType: 'AUTO_HOURS', targetValue: 100, unit: 'h', weight: 100 }] }] })
    assert.equal(yearTemplateContent([emptyObjective()]), null)
    assert.deepEqual(weekTemplateContent(formFromView(VIEW())), { items: [{ workCategory: 'MEETING', plannedHours: 2, expectedOutput: null }] })
    assert.equal(weekTemplateContent({ items: [{ kind: 'TASK', taskId: '1' }] }), null)
  })

  test('预览 / 分组: O + KR 行; 周规划每条「分类 · 小时 · 预期产出」; 内置 / 公共 / 我的', () => {
    const lines = templatePreview(YEAR_TPL, (k, a) => zt(k, a))
    assert.equal(lines.length, 5)
    assert.equal(lines[0].text, 'O · 交付能力（权重 60）')
    assert.match(lines[1].text, /^KR · 全年投入项目工时 · .+ · 目标 1200 h · 权重 40$/)
    assert.deepEqual(templatePreview(WEEK_TPL, (k, a) => zt(k, a)).map(l => l.text), ['会议沟通 · 2h · 周例会', '日常事务 · 1h · 写周报'])
    const g = groupTemplates([YEAR_TPL, { ...WEEK_TPL, id: '3', isPublic: true, mine: false }, WEEK_TPL, { id: '4', isPublic: false, mine: false }])
    assert.deepEqual(g.map(x => [x.key, x.items.length]), [['builtin', 1], ['public', 1], ['mine', 1]])
  })

  test('手机卡片: 小时 / KR 一行字; 没挂 KR 或没填小时 → 提醒; 底部弹窗 KR 单选 = 月度 / 季度 + 未归属', () => {
    const view = VIEW()
    const form = formFromView(view)
    const groups = krGroups(view)
    const c0 = mobileCard(form.items[0], groups, t)
    assert.equal(c0.hours, '8h')
    assert.match(c0.kr, /本月投入 60h/)
    assert.equal(c0.warn, false)
    const c1 = mobileCard(form.items[1], groups, (k, a) => zt(k, a))
    assert.equal(c1.kr, '还没挂 KR')
    assert.equal(c1.hours, '待填')
    assert.equal(c1.warn, true)
    assert.match(mobileCard(form.items[2], groups, (k, a) => zt(k, a)).kr, /^未归属 · 会议沟通$/)
    const opts = sheetKrOptions(groups, t)
    assert.equal(opts.length, 3)
    assert.deepEqual(opts.at(-1).options.map(o => o.value), [UNASSIGNED])
    assert.deepEqual(QUICK_HOURS, [1, 2, 4, 8])
  })

  test('横向溢出判断: scrollWidth > clientWidth + 1', () => {
    assert.equal(hasHorizontalOverflow({ documentElement: { scrollWidth: 375, clientWidth: 375 } }), false)
    assert.equal(hasHorizontalOverflow({ documentElement: { scrollWidth: 420, clientWidth: 375 } }), true)
    assert.equal(hasHorizontalOverflow(null), false)
  })
})

describe('② 渲染', () => {
  const Tip = { props: ['content'], setup: (p, { slots }) => () => h('span', { 'data-tip': p.content }, slots.default?.()) }

  test('价值格子: 金额 + 悬停公式; 缺费率显示「—」和提示; 没有值什么都不画', async () => {
    const render = compileView('components/okr/Okr27ValueCell.vue')
    const html = await renderView(render, { cell: valueCell(V_B, t), formula: valueFormula(V_B, t), testId: 'x', block: false }, { 'el-tooltip': Tip })
    assert.match(html, /data-test="x"/)
    assert.match(html, />¥50,000</)
    assert.match(html, /data-tip="[^"]*budget ¥100,000 × 10h ÷ project total 20h = ¥50,000/)
    assert.match(html, /data-test="x-hint"/)
    const miss = await renderView(render, { cell: valueCell(V_A_MISS, t), formula: valueFormula(V_A_MISS, t), testId: 'y', block: false })
    assert.match(miss, />—</)
    assert.match(miss, /This project has no rate\/budget/)
    const none = await renderView(render, { cell: null, formula: '', testId: '', block: false })
    assert.doesNotMatch(none, /class="vc/)
  })

  test('树里的 KR: 有价值 → 「交付价值」一行; 没有(看不到)→ 不显示', async () => {
    const render = compileView('components/okr/Okr27TreeObjectives.vue')
    const node = { key: '2027-02', timeProgress: 0.4, objectives: [{ id: 'o1', title: '2 月交付', weight: 100, progress: 0.1, tone: 'red', keyResults: [{ id: 'k1', title: '本月投入', calc: { progress: 0.1, tone: 'red', timeProgress: 0.4, formula: null } }] }] }
    const subs = { Okr27TreeBar: true, Okr27ValueCell: { props: ['value', 'testId'], setup: p => () => h('i', { 'data-test': p.testId }, String(p.value?.amount)) } }
    const st = { node, ownerQuery: '', can: null, badgeOf: () => ({ main: '10%' }), settledText: '', calcBadge: () => ({ main: '10%' }), formulaText: () => '', goalLink: () => '/', pctOf: () => '', reviewedLabel: () => '', reviewTip: () => '' }
    const html = await renderView(render, { ...st, values: { k1: V_A } }, subs)
    assert.match(html, /data-test="okr27-tree-value-k1"/)
    assert.match(html, /Delivered value/)
    assert.match(html, /data-test="okr27-tree-value-cell-k1">1500</)
    const hidden = await renderView(render, { ...st, values: null }, subs)
    assert.doesNotMatch(hidden, /okr27-tree-value-k1/)
  })

  test('价值口径设置: A / B / C 三项 + 默认标; 非管理员按钮置灰 + 「只有管理员能切换口径」; 上次重算一行', async () => {
    const render = compileView('components/okr/Okr27ValueSettings.vue')
    const base = { VALUE_METHODS, DEFAULT_VALUE_METHOD, methodDesc, loading: false, busy: false, method: 'C', saved: 'C', save() {}, locks: [], year: 2027, lockText: () => '', resettling: '', resettle() {} }
    const html = await renderView(render, { ...base, can: { edit: true }, recalcText: 'R' })
    for (const m of VALUE_METHODS) assert.match(html, new RegExp(`okr27-value-method-${m}`))
    assert.match(html, /A Labour cost/)
    assert.match(html, />Default</)
    assert.match(html, /data-test="okr27-value-recalc"[^>]*>R</)
    assert.doesNotMatch(html, /Only admins can switch/)
    const ro = await renderView(render, { ...base, can: { edit: false }, recalcText: '' })
    assert.match(ro, /Only admins can switch the method/)
  })

  test('模板弹窗: 分组列表 + 预览 + 「套用」; 「存为模板」没内容时置灰提示', async () => {
    const render = compileView('components/okr/Okr27TemplateDialog.vue')
    const list = [YEAR_TPL]
    const st = {
      modelValue: true, kind: 'YEAR_GOAL', mobile: false, loading: false, busy: false, mode: 'pick', data: { templates: list, can: { createPublic: false } },
      groups: groupTemplates(list), selectedId: YEAR_TPL.id, selected: YEAR_TPL, draft: { name: '', roleTag: '', isPublic: false },
      countText: () => '1 O · 4 KR', templatePreview, saveContent: null, apply() {}, startSave() {}, saveTemplate() {}, rename() {}, remove() {}
    }
    const Dlg = { setup: (_, { slots }) => () => h('div', [slots.default?.(), slots.footer?.()]) }
    const html = await renderView(render, st, { 'el-dialog': Dlg })
    assert.match(html, /data-test="okr27-tpl-item-builtin-fde"/)
    assert.match(html, /Built-in/)
    assert.match(html, /O · 交付能力/)
    assert.match(html, /appends the template to the draft; nothing is overwritten/)
    assert.match(html, /data-test="okr27-tpl-apply"/)
    assert.match(html, /The draft has no complete objectives and KRs yet/)
    assert.doesNotMatch(html, /okr27-tpl-rename/, '内置不能改')
    const save = await renderView(render, { ...st, mode: 'save', saveContent: YEAR_TPL.content, data: { templates: list, can: { createPublic: true } } }, { 'el-dialog': Dlg })
    assert.match(save, /data-test="okr27-tpl-save-form"/)
    assert.match(save, /data-test="okr27-tpl-public"/)
  })

  test('编辑抽屉(手机): 条目变卡片(小时 / KR / 提醒), 底部「已排 / 可用」+ 提交按钮; 桌面仍是逐行编辑', async () => {
    const editor = compileView('components/okr/Okr27PlanEditor.vue')
    const view = VIEW()
    const form = formFromView(view)
    const st = (mobile) => ({
      ITEM_STATUSES, REASON_TYPES, UNASSIGNED, fmtH, overCapacityParams, itemError,
      form, errs: {}, topError: '', busy: '', pickOpen: false, dragFrom: -1, unassignedTouched: false,
      sum: formSummary(form), changed: availableChanged(form, 40), groups: krGroups(view), emptyHint: null, submitted: false,
      view, week: '2027-W06', modelValue: true, mobile,
      reset() {}, clearErr() {}, move() {}, onDrop() {}, remove() {}, setStatus() {}, onAdd() {}, save() {}
    })
    const Drawer = { setup: (_, { slots }) => () => h('div', [slots.default?.(), slots.footer?.()]) }
    const subs = { 'el-drawer': Drawer, 'el-option-group': true, Okr27PickDialog: true }
    const m = await renderView(editor, st(true), subs)
    assert.match(m, /data-test="okr27-mcards"/)
    assert.match(m, /data-test="okr27-mcard-hours-0"[^>]*>8h</)
    assert.match(m, /data-test="okr27-mcard-hours-1"[^>]*>To fill</)
    assert.match(m, /data-test="okr27-mcard-kr-1"[^>]*>No KR yet</)
    assert.match(m, /Tap a card to edit hours and KR/)
    assert.match(m, /data-test="okr27-foot-cap"[^>]*>Planned 10h \/ available 40h</)
    assert.match(m, /data-test="okr27-submit"/)
    assert.match(m, /data-test="okr27-plan-tpl"/)
    assert.doesNotMatch(m, /data-test="okr27-hours-0"/, '手机不再逐行展开输入框')
    const d = await renderView(editor, st(false), subs)
    assert.doesNotMatch(d, /okr27-mcards/)
    assert.match(d, /data-test="okr27-hours-0"/)
    assert.doesNotMatch(d, /okr27-foot-cap/)
  })

  test('目标抽屉(年度): 「套用模板」按钮; O 超过 3 个提示; 变更申请模式不显示', async () => {
    const render = compileView('components/okr/Okr27GoalDrawer.vue')
    const base = {
      modelValue: true, level: 'YEAR', view: { period: { key: '2027' } }, mode: 'edit', busy: '', errors: {}, isMobile: false, title: 'T', needReason: false, topErrors: [],
      parentKrs: [], reason: '', METRIC_OPTIONS: ['NUMBER'], isAutoMetric: () => false, weightSum: () => 100, objectiveErrors: () => [], krError: () => '',
      emptyKr() {}, emptyObjective() {}, onMetricChange() {}, emit() {}
    }
    const html = await renderView(render, { ...base, form: [emptyObjective()] })
    assert.match(html, /data-test="okr27-goal-tpl"/)
    assert.match(html, /Use template/)
    assert.doesNotMatch(html, /okr27-goal-tpl-too-many/)
    const many = await renderView(render, { ...base, form: [emptyObjective(), emptyObjective(), emptyObjective(), emptyObjective()] })
    assert.match(many, /At most 3 yearly objectives; you have 4/)
    const change = await renderView(render, { ...base, mode: 'change', form: [emptyObjective()] })
    assert.doesNotMatch(change, /okr27-goal-tpl"/)
  })

  test('页面编译: 树 / 团队 / 我的本周 / 系统设置', () => {
    for (const f of ['views/okr/OkrTree.vue', 'views/okr/TeamWeek.vue', 'views/okr/MyWeek.vue', 'views/admin/SystemSettings.vue']) assert.ok(compileView(f), f)
  })
})

describe('③ 接线', () => {
  test('接口: value / teamValue / valueSettings / setValueMethod / templates / template / createTemplate / updateTemplate / deleteTemplate', () => {
    const api = read('api/index.js')
    for (const fn of ['value', 'teamValue', 'valueSettings', 'setValueMethod', 'templates', 'template', 'createTemplate', 'updateTemplate', 'deleteTemplate']) assert.match(api, new RegExp(`\\b${fn}:`), fn)
    assert.ok(api.includes("'/api/okr/v27/value?'"))
    assert.ok(api.includes("'/api/okr/v27/value-settings'"))
    assert.ok(api.includes("'/api/okr/v27/templates?'"))
    assert.match(api, /scope: 'team'/)
  })

  test('页面挂载: 树(顶部价值 + KR 价值)、团队(价值列 + 卡片)、设置(价值口径)、编辑抽屉 / 目标抽屉(模板)、我的本周(手机底部按钮)', () => {
    const tree = read('views/okr/OkrTree.vue')
    assert.match(tree, /data-test="okr27-tree-value"/)
    assert.match(tree, /:values="valueData\?\.byKr \|\| null"/)
    assert.match(tree, /fde\.okr27\.value\(/)
    const team = read('views/okr/TeamWeek.vue')
    assert.match(team, /okr27-team-value-h/)
    assert.match(team, /fde\.okr27\.teamValue\(/)
    assert.match(team, /okr27-team-card-value-/)
    assert.match(read('views/admin/SystemSettings.vue'), /<Okr27ValueSettings \/>/)
    const ed = read('components/okr/Okr27PlanEditor.vue')
    assert.match(ed, /<Okr27TemplateDialog v-model="tplOpen" kind="WEEK_PLAN"/)
    assert.match(ed, /direction="btt"/)
    assert.match(read('components/okr/Okr27GoalDrawer.vue'), /kind="YEAR_GOAL"/)
    assert.match(read('views/okr/MyWeek.vue'), /position: fixed;[^}]*bottom: calc\(12px \+ env\(safe-area-inset-bottom\)\)/)
  })

  test('文案: okr27.value / tpl / mobile 中英 key 一致, 中文与文档一致', () => {
    const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`]))
    for (const sec of ['value', 'tpl', 'mobile']) {
      assert.deepEqual(keys(zh.okr27[sec]).sort(), keys(en.okr27[sec]).sort(), sec)
    }
    assert.equal(zh.okr27.value.missing, '该项目缺少费率/预算')
    assert.match(zh.okr27.value.confirm_text, /^切换口径会重算 \{p0\} 年未结算月份的价值数字/)
    assert.equal(zh.okr27.value.col, '交付价值')
    assert.equal(zh.okr27.tpl.applied, '已追加 {p0} 条')
    assert.equal(zh.okr27.tpl.apply_btn, '套用模板')
  })
})
