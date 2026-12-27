// 0.8.13 OKR 2.0(P0-b2)前端: 复制上周未完成项 / 下周建议 + 团队向下看
//   ① 纯函数: okr27Week.js 的带入 / 合计 / 建议去重; okr27Team.js 的状态 / 百分比 / 跳转 / 筛选 / 催交
//   ② 渲染: 团队页(表格 / 375 卡片 / 403)、复制上周弹窗(全选、公式、请重新挂 KR、已跳过、上周没有规划)
//   ③ 接线: 路由 / 接口 / 文案中英齐全
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { compileView, renderView } from '../helpers/sfc-render.js'
import {
  fmtH, itemSub, krOptionLabel, formTargets, itemFromCarry, addCarried, carryTotal, copyLastState, candidateFromSuggestRow, visibleSuggestions, UNASSIGNED
} from '../../src/views/okr/okr27Week.js'
import {
  SUBMISSION_TONE, pct, unplannedHigh, teamParams, filtersFromQuery, personWeekLink, personOkrLink, proxyYearLink, rowCells, isForbidden, remindState
} from '../../src/views/okr/okr27Team.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')

const FORM = () => ({
  items: [
    { kind: 'TASK', taskId: '101', label: '登录页' },
    { kind: 'REQ_DOC', requirementDocId: '9', label: 'RD-0009' },
    { kind: 'CHORE', workCategory: 'MEETING', label: '会议' }
  ]
})

const CARRY = [
  { carriedFromItemId: '11', kind: 'TASK', taskId: '201', label: '导出', plannedHours: 5, lastPlannedHours: 8, lastActualHours: 3, krId: null, needsKr: true, lastKrId: '501', project: { name: '甲项目' } },
  { carriedFromItemId: '12', kind: 'TASK', taskId: '101', label: '登录页(本周已有)', plannedHours: 2, krId: '601' },
  { carriedFromItemId: '13', kind: 'CHORE', workCategory: 'TRAINING', plannedHours: 1, krId: null }
]

describe('① 纯函数 · 复制上周 / 下周建议', () => {
  test('formTargets: 只带功能 / 文档(事务类不参与去重)', () => {
    assert.deepEqual(formTargets(FORM()), [{ kind: 'TASK', taskId: '101' }, { kind: 'REQ_DOC', requirementDocId: '9' }])
    assert.deepEqual(formTargets(null), [])
  })

  test('itemFromCarry: 工时按后端公式带好; 跨月 KR 清空 → needsKr; 事务类默认未归属; 记住 carriedFromItemId', () => {
    const a = itemFromCarry(CARRY[0])
    assert.deepEqual([a.kind, a.taskId, a.plannedHours, a.krChoice, a.needsKr, a.carriedFromItemId, a.status], ['TASK', '201', 5, '', true, '11', 'TODO'])
    const c = itemFromCarry(CARRY[2], k => `T(${k})`)
    assert.deepEqual([c.krChoice, c.label, c.unassignedReason, c.needsKr], [UNASSIGNED, 'T(okr27.week.category.TRAINING)', 'T(okr27.week.category.TRAINING)', false])
    assert.equal(itemFromCarry(CARRY[1]).krChoice, '601')
  })

  test('addCarried: 表单里已有的同一功能跳过 → { added, skipped }', () => {
    const f = FORM()
    assert.deepEqual(addCarried(f, CARRY, k => k), { added: 2, skipped: 1 })
    assert.equal(f.items.length, 5)
    assert.deepEqual(f.items.slice(3).map(x => x.carriedFromItemId), ['11', '13'])
  })

  test('carryTotal 只算勾选的; copyLastState: 上周没有规划 → 置灰', () => {
    assert.equal(carryTotal(CARRY, new Set(['11', '12', '13'])), 8)
    assert.equal(carryTotal(CARRY, new Set(['11'])), 5)
    assert.equal(carryTotal([], new Set()), 0)
    assert.deepEqual(copyLastState({ copyLast: { fromWeek: '2027-W01', hasPlan: false } }), { disabled: true, fromWeek: '2027-W01' })
    assert.deepEqual(copyLastState({ copyLast: { fromWeek: '2027-W01', hasPlan: true } }), { disabled: false, fromWeek: '2027-W01' })
    assert.equal(copyLastState(null).disabled, true, '看别人 / 没有 copyLast → 置灰')
  })

  test('下周建议: 行 → 候选(不可加的返回 null); 已在表单里的不再显示', () => {
    assert.deepEqual(candidateFromSuggestRow({ kind: 'TASK', taskId: 7, title: '导入', addable: true, suggestedKrId: '501' }),
      { kind: 'TASK', taskId: '7', title: '导入', project: null, doc: null, docItemNo: null, suggestedKrId: '501' })
    assert.equal(candidateFromSuggestRow({ kind: 'TASK', taskId: 7, addable: false }), null)
    assert.deepEqual(candidateFromSuggestRow({ kind: 'CHORE', workCategory: 'MEETING' }), { kind: 'CHORE', workCategory: 'MEETING' })
    assert.equal(candidateFromSuggestRow(null), null)
    const rows = [{ kind: 'TASK', taskId: '101' }, { kind: 'TASK', taskId: '102' }, { kind: 'CHORE', workCategory: 'MEETING' }, { kind: 'CHORE', workCategory: 'TRAINING' }]
    assert.deepEqual(visibleSuggestions(rows, FORM()).map(r => r.taskId || r.workCategory), ['102', 'TRAINING'])
  })
})

const ROW = (over = {}) => ({
  user: { id: '7', name: 'B0813 林晓' }, submission: 'LATE', plannedHours: 7, actualHours: 11, unplannedRatio: 0.3636, doneCount: 1, verifiedCount: 0,
  monthKrAvg: 0.45, pendingHours: 0, year: { period: '2027', status: 'SUBMITTED' }, remindedAt: null,
  can: { remind: false, confirmYear: true, proxyYear: true, viewOkr: true }, ...over
})

describe('① 纯函数 · 团队', () => {
  test('状态色 / 百分比 / 计划外超 30% / 一行的数字', () => {
    assert.deepEqual(SUBMISSION_TONE, { UNSUBMITTED: 'danger', LATE: 'info', SUBMITTED: 'success' })
    assert.deepEqual([pct(0.3636), pct(0), pct(null), pct('x')], ['36%', '0%', '—', '—'])
    assert.equal(unplannedHigh({ unplannedRatio: 0.3636 }), true)
    assert.equal(unplannedHigh({ unplannedRatio: 0.3 }), false, '正好 30% 不标')
    assert.deepEqual(rowCells(ROW()), { planned: '7h', actual: '11h', unplanned: '36%', done: '1', verified: '0', monthKr: '45%' })
    assert.equal(rowCells(ROW({ monthKrAvg: null })).monthKr, '—')
  })

  test('筛选 ↔ 地址栏 / 接口参数(空的不带)', () => {
    assert.deepEqual(teamParams('2027-W02', {}), { week: '2027-W02' })
    assert.deepEqual(teamParams('2027-W02', { team: 3, onlyUnsubmitted: true, unplannedOver: true }), { week: '2027-W02', team: '3', onlyUnsubmitted: '1', unplannedOver: '1' })
    assert.deepEqual(filtersFromQuery({ project: '5', onlyUnsubmitted: '1' }), { team: '', project: '5', onlyUnsubmitted: true, unplannedOver: false })
  })

  test('行的跳转: 我的本周(项目模式单项目带 projectId)/ 我的 OKR(项目负责人不给)/ 代填年度目标', () => {
    assert.deepEqual(personWeekLink(ROW(), { week: '2027-W02', mode: 'TEAM' }), { path: '/admin/okr/week', query: { week: '2027-W02', userId: '7' } })
    assert.deepEqual(personWeekLink(ROW(), { week: '2027-W02', mode: 'PROJECT', projectScope: ['5'] }).query, { week: '2027-W02', userId: '7', projectId: '5' })
    assert.equal(personWeekLink(ROW(), { week: '2027-W02', mode: 'PROJECT', projectScope: ['5', '6'] }).query.projectId, undefined)
    assert.deepEqual(personOkrLink(ROW(), { week: '2027-W02' }), { path: '/admin/okr/tree', query: { userId: '7', year: '2027' } })
    assert.equal(personOkrLink(ROW({ can: { viewOkr: false } }), {}), null)
    assert.deepEqual(proxyYearLink(ROW()), { path: '/admin/okr/goals', query: { level: 'YEAR', period: '2027', userId: '7', proxy: '1' } })
    assert.equal(proxyYearLink(ROW({ can: {} })), null)
  })

  test('403 判定 / 催交按钮(1 小时内置灰)', () => {
    assert.ok(isForbidden({ code: 8432 }) && isForbidden({ data: { code: 8432 } }) && !isForbidden({ code: 8425 }))
    const now = Date.parse('2027-01-12T10:00:00Z')
    assert.deepEqual(remindState(ROW(), now), { show: false, disabled: true })
    assert.deepEqual(remindState(ROW({ can: { remind: true } }), now), { show: true, disabled: false, recent: false })
    assert.deepEqual(remindState(ROW({ can: { remind: true }, remindedAt: '2027-01-12T09:30:00Z' }), now), { show: true, disabled: true, recent: true })
    assert.equal(remindState(ROW({ can: { remind: true }, remindedAt: '2027-01-12T08:59:00Z' }), now).disabled, false)
  })
})

describe('② 渲染', () => {
  const page = compileView('views/okr/TeamWeek.vue')
  const DATA = () => ({
    week: '2027-W02', mode: 'TEAM', period: { startDate: '2027-01-11', endDate: '2027-01-17' },
    filters: { teams: [{ id: '1', name: 'B0813 交付组' }], projects: [] }, can: {},
    summary: { people: 3, unsubmitted: 1, late: 1, plannedHours: 25, actualHours: 34 },
    rows: [
      ROW({ user: { id: '1', name: 'A' }, submission: 'UNSUBMITTED', plannedHours: 0, actualHours: 3, unplannedRatio: 1, monthKrAvg: null, can: { remind: true } }),
      ROW({ user: { id: '2', name: 'B' } }),
      ROW({ user: { id: '3', name: 'C' }, submission: 'SUBMITTED', plannedHours: 16, actualHours: 20, unplannedRatio: 0, doneCount: 2, verifiedCount: 1 })
    ]
  })
  const state = (data, extra = {}) => ({
    SUBMISSION_TONE, fmtH, rowCells, unplannedHigh, initial: n => String(n).slice(0, 1),
    weekKeyNow: '2027-W02', prevDisabled: false, loading: false, loadError: '', forbidden: false, data, isMobile: false, busy: '',
    filters: { team: '', project: '', onlyUnsubmitted: false, unplannedOver: false },
    shift() {}, setFilter() {}, openPerson() {}, remind() {}, confirmYear() {}, ...extra
  })
  const SUBS = { TeamRowActions: true }

  test('桌面: 汇总 + 每人一行(状态 / 计划 / 实际 / 计划外 / 完成 / 验收 / 月度 KR); 计划外超 30% 标色', async () => {
    const html = await renderView(page, state(DATA()), SUBS)
    assert.match(html, /data-test="okr27-team-table"/)
    assert.match(html, /data-test="okr27-team-summary"/)
    assert.match(html, /data-test="okr27-team-sub-1"[^>]*>Not submitted</)
    assert.match(html, /data-test="okr27-team-sub-2"[^>]*>Late</)
    assert.match(html, /data-test="okr27-team-sub-3"[^>]*>Submitted</)
    assert.match(html, /data-test="okr27-team-planned-3"[^>]*>16h</)
    assert.match(html, /data-test="okr27-team-actual-2"[^>]*>11h/)
    assert.match(html, /class="num is-high" data-test="okr27-team-unplanned-2"[^>]*>36%</)
    assert.match(html, /data-test="okr27-team-kr-2"[^>]*>45%</)
    assert.match(html, /data-test="okr27-team-kr-1"[^>]*>—</)
    assert.ok(!html.includes('okr27-team-cards'))
    assert.ok(!html.includes('okr27-team-403'))
  })

  test('375: 卡片; 项目模式: 提示条 + 没有月度 KR 列', async () => {
    const d = DATA()
    d.mode = 'PROJECT'
    const html = await renderView(page, state(d, { isMobile: true }), SUBS)
    assert.match(html, /data-test="okr27-team-cards"/)
    assert.match(html, /data-test="okr27-team-card-3"/)
    assert.match(html, /data-test="okr27-team-project-bar"/)
    assert.ok(!html.includes('Monthly KR avg'))
    assert.ok(!html.includes('okr27-team-table'))
  })

  test('没权限 → 403 页面「你没有查看该团队的权限」; 筛选后没人 → 空提示', async () => {
    const html = await renderView(page, state(null, { forbidden: true }), SUBS)
    assert.match(html, /data-test="okr27-team-403"/)
    assert.match(html, /You don&#39;t have permission to view this team/)
    assert.ok(!html.includes('okr27-team-filters'))
    const d = DATA()
    d.rows = []
    assert.match(await renderView(page, state(d), SUBS), /data-test="okr27-team-empty"/)
  })

  const dialog = compileView('components/okr/Okr27CopyLastDialog.vue')
  const dstate = (data, selected) => ({
    modelValue: true, mobile: false, week: '2027-W02', loading: false, error: '', data, selected: new Set(selected),
    total: carryTotal(data?.items || [], new Set(selected)), allOn: data?.items?.length === selected.length, someOn: selected.length > 0 && data?.items?.length !== selected.length,
    fmtNum: n => String(n ?? 0), fmtH, itemSub, krOptionLabel, load() {}, toggle() {}, toggleAll() {}, apply() {}
  })

  test('复制上周弹窗: 全选 + 每条「上周计划 − 实际 → 本周」+ 请重新挂 KR + 已跳过 N 条重复 + 不带的说明', async () => {
    const data = { fromWeek: '2027-W01', hasPlan: true, skipped: 1, excluded: [{}, {}], items: [CARRY[0], { ...CARRY[2], label: 'Training', unassignedReason: '培训' }] }
    const html = await renderView(dialog, dstate(data, ['11', '13']), {})
    assert.match(html, /data-test="okr27-carry-row-0"/)
    assert.match(html, /data-test="okr27-carry-row-1"/)
    assert.match(html, /Last week planned 8h − actual 3h → 5h this week/)
    assert.match(html, /data-test="okr27-carry-needs-kr-0"/)
    assert.ok(!html.includes('okr27-carry-needs-kr-1'))
    assert.match(html, /data-test="okr27-carry-skipped"/)
    assert.match(html, /data-test="okr27-carry-excluded"[^>]*>2 more item/)
    assert.match(html, /Select all \(2\)/)
  })

  test('复制上周弹窗: 上周没有规划 / 没有未完成项', async () => {
    assert.match(await renderView(dialog, dstate({ fromWeek: '2027-W01', hasPlan: false, skipped: 0, items: [] }, []), {}), /data-test="okr27-carry-noplan"[^>]*>No time plan last week</)
    assert.match(await renderView(dialog, dstate({ fromWeek: '2027-W01', hasPlan: true, skipped: 0, items: [] }, []), {}), /data-test="okr27-carry-empty"/)
  })
})

describe('③ 接线 / 文案', () => {
  test('路由 / 接口', () => {
    assert.match(read('router/index.js'), /path: 'okr\/team-week'[\s\S]{0,120}TeamWeek\.vue/)
    const api = read('api/index.js')
    for (const s of ["/api/okr/v27/time-plan/copy-last'", "/api/okr/v27/time-plan/suggestions?'", "/api/okr/v27/team/week?'", "/api/okr/v27/team/remind'"]) assert.ok(api.includes(s), s)
  })

  test('文档原文: 复制上周未完成项 / 上周没有时间规划 / 下周建议 / 你没有查看该团队的权限 / 1 小时内已提醒过(后端)', () => {
    assert.equal(zh.okr27.carry.button, '复制上周未完成项')
    assert.equal(zh.okr27.carry.no_last, '上周没有时间规划')
    assert.match(JSON.stringify(zh.okr27.suggest), /下周建议/)
    assert.equal(zh.okr27.team.forbidden, '你没有查看该团队的权限')
    assert.equal(zh.okr27.team.submission.UNSUBMITTED, '未提交')
    assert.equal(zh.okr27.team.submission.LATE, '迟交')
    assert.equal(zh.okr27.team.submission.SUBMITTED, '已提交')
  })

  test('新文案中英键一致', () => {
    const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`]))
    for (const sec of ['carry', 'suggest', 'team']) assert.deepEqual(keys(en.okr27[sec]).sort(), keys(zh.okr27[sec]).sort(), sec)
    for (const k of ['autolock_bar', 'proxy_bar']) assert.ok(zh.okr27[k] && en.okr27[k], k)
  })
})
