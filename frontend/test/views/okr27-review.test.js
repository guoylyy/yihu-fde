// 0.8.14 OKR 2.0(P1-a)前端: 复核 / 自评备注(OKR-17)、规划修改留痕(OKR-18)、周结算卡(OKR-19)
//   ① 纯函数: okr27Review.js(百分比 / 复核标 / 表单校验 / diff / 修改记录一行 / 修改按钮 / 结算卡三块)
//   ② 渲染: 树的 KR 行(已复核 · 主管名 / 写备注 / 复核)、复核弹窗、diff 原因弹窗、修改记录时间线、结算卡、我的本周置灰按钮、团队页「上周结算」
//   ③ 接线: 接口 / 文案中英齐全
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { compileView, renderView } from '../helpers/sfc-render.js'
import { formulaText, calcBadge, goalLink } from '../../src/views/okr/okr27Tree.js'
import { fmtH, fmtDiff, formFromView } from '../../src/views/okr/okr27Week.js'
import {
  pctOf, reviewedLabel, reviewTip, reviewFormErrors, toProgress, reviewDefaults, reviewOkText, noteState, krNameMap, planDiff,
  changeReasonError, auditLine, editButtonState, cardBlocks, hoursKrRows, hoursProjectRows, docEventKeys, showCard, ACCEPTANCE_TONE
} from '../../src/views/okr/okr27Review.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')
const tz = (k, a = {}) => {
  let s = k.split('.').reduce((o, x) => o?.[x], zh)
  for (const [n, v] of Object.entries(a)) s = s.replace(`{${n}}`, v)
  return s
}

const REVIEWED = () => ({ progress: 0.9, systemProgress: 0.62, source: 'MANUAL', formula: { kind: 'NUMBER', value: 6.2, target: 10 }, review: { id: '1', progress: 0.9, systemProgress: 0.62, reason: '客户现场验收已通过，系统还没计入', reviewer: { id: '9', name: '张主管' }, at: '2027-02-10T02:00:00Z', count: 1 } })

const VIEW = () => ({
  week: '2027-W06', status: 'SUBMITTED', phase: 'FUTURE', owner: { id: '7' },
  plan: { availableHours: 40, availableReasonType: null, availableReason: null, note: null },
  krOptions: { month: { krs: [{ id: '10', title: '本月投入 20h', objectiveTitle: '2 月交付' }, { id: '11', title: '验收 4 个', objectiveTitle: '2 月交付' }] }, quarter: { krs: [] } },
  items: [
    { id: '100', kind: 'TASK', taskId: '1', label: '功能 A', plannedHours: 8, krId: '10', kr: { id: '10', title: '本月投入 20h', objectiveTitle: '2 月交付' }, status: 'TODO', statusSource: 'AUTO', expectedOutput: null },
    { id: '101', kind: 'CHORE', workCategory: 'MEETING', label: '会议沟通', plannedHours: 2, krId: null, unassignedReason: '会议沟通', status: 'TODO', statusSource: 'AUTO' }
  ],
  can: { edit: true, submit: false, changeNeedsReason: true, settled: false, audit: true }
})

const CARD = () => ({
  week: '2027-W10', settled: true, settledAt: '2027-03-15T18:00:00Z', source: 'SNAPSHOT', unsubmitted: false,
  plan: { status: 'SETTLED' },
  features: {
    count: 4, accepted: 2, pending: 1, rejected: 1,
    items: [
      { id: '1', title: 'T1 导出', project: { name: '甲项目' }, acceptance: 'PENDING' },
      { id: '2', title: 'T2 登录', project: { name: '甲项目' }, acceptance: 'ACCEPTED' },
      { id: '3', title: 'T3 报表', project: { name: '甲项目' }, acceptance: 'REJECTED' },
      { id: '4', title: 'T4 签回', project: { name: '甲项目' }, acceptance: 'ACCEPTED' }
    ]
  },
  docs: { count: 2, items: [{ id: '8', docNo: 'RD-0008', title: '一期', events: ['ACCEPTED'] }, { id: '9', docNo: 'RD-0009', title: '二期', events: ['LAUNCHED'] }] },
  hours: {
    total: 12.5, plannedHours: 12, plannedActualHours: 10.5, unplannedHours: 2,
    byProject: [{ projectId: '5', name: '甲项目', hours: 11 }, { projectId: '6', name: '乙项目', hours: 1.5 }],
    byKr: [{ krId: '10', title: '3 月交付', objectiveTitle: 'O 3 月', hours: 6 }, { krId: null, title: null, hours: 3 }, { krId: '11', title: 'Q1 会议', objectiveTitle: 'O Q1', hours: 1.5 }]
  },
  items: [{ itemId: '1', label: 'T1 导出', kr: { title: '3 月交付' }, plannedHours: 8, actualHours: 6, diff: -2 }],
  note: { content: 'T3 被打回是字段口径变了' },
  can: { note: true }
})

describe('① 纯函数', () => {
  test('复核标 / 悬停 / 成功提示: 「已复核 · 张主管」「原值 62% → 复核 90% · 原因：…」「已修正，原值 62% 已留痕」', () => {
    assert.equal(pctOf(0.625), '63%')
    assert.equal(pctOf(null), '—')
    assert.equal(reviewedLabel(REVIEWED(), tz), '已复核 · 张主管')
    assert.equal(reviewedLabel({ progress: 0.5 }, tz), null)
    assert.equal(reviewTip(REVIEWED(), tz), '原值 62% → 复核 90% · 原因：客户现场验收已通过，系统还没计入')
    assert.equal(reviewOkText({ review: { autoProgress: 0.62 } }, tz), '已修正，原值 62% 已留痕')
  })

  test('复核表单: 0–100%, 原因 10–500 字; 修正为 x% → 0–1; 默认 = 当前值', () => {
    assert.deepEqual(reviewFormErrors({ percent: 80, reason: '一二三四五六七八九十' }, tz), {})
    const e = reviewFormErrors({ percent: 120, reason: '太短' }, tz)
    assert.deepEqual(Object.keys(e).sort(), ['percent', 'reason'])
    assert.equal(e.reason, '原因要 10–500 字')
    assert.ok(reviewFormErrors({ percent: null, reason: '一二三四五六七八九十' }).percent)
    assert.equal(toProgress(87.5), 0.875)
    assert.deepEqual(reviewDefaults({ progress: 0.62 }), { percent: 62, reason: '' })
    assert.deepEqual(noteState(' 好 '), { count: 1, over: false })
    assert.equal(noteState('字'.repeat(501)).over, true)
  })

  test('规划 diff(弹窗列): 「功能 A 计划 8h → 12h」「新增 功能 B 4h」「可用工时 40h → 36h」; 只改状态 → 没有改动', () => {
    const v = VIEW()
    const f = formFromView(v)
    assert.deepEqual(planDiff(v, f, tz), [], '原样不算改动')
    f.items[0].status = 'DONE'; f.items[0].statusSource = 'MANUAL'
    f.items.reverse()
    assert.deepEqual(planDiff(v, f, tz), [], '状态 / 顺序不算')
    const g = formFromView(v)
    g.availableHours = 36
    g.items[0].plannedHours = 12
    g.items[0].krChoice = '11'
    g.items.splice(1, 1)
    g.items.push({ kind: 'TASK', taskId: '2', label: '功能 B', plannedHours: 4, krChoice: '10' })
    assert.deepEqual(planDiff(v, g, tz).map(d => d.text), [
      '可用工时 40h → 36h',
      '功能 A 计划 8h → 12h',
      '功能 A 改挂 KR：2 月交付 › 本月投入 20h → 2 月交付 › 验收 4 个',
      '新增 功能 B 4h',
      '删除 会议沟通 2h'
    ])
    assert.equal(krNameMap(v).get('11'), '2 月交付 › 验收 4 个')
  })

  test('修改原因 4–200 字; 修改记录一行; 修改按钮: 已结算置灰 / 能改 / 别人的不显示', () => {
    assert.equal(changeReasonError('客户追加', tz), '')
    assert.equal(changeReasonError('改了', tz), '修改原因要 4–200 字')
    assert.equal(auditLine({ action: 'TIME_ITEM_UPDATE', actionLabel: '修改条目', targetType: 'TIME_ITEM', targetRef: '功能 A', fieldLabel: '计划', before: '8h', after: '12h' }), '功能 A · 计划 8h → 12h')
    assert.equal(auditLine({ action: 'TIME_PLAN_UPDATE', targetType: 'TIME_PLAN', fieldLabel: '可用工时', before: '40h', after: '36h' }), '可用工时 40h → 36h')
    assert.equal(auditLine({ action: 'TIME_ITEM_ADD', actionLabel: '新增条目', after: '功能 B 4h · 未归属' }), '新增条目 功能 B 4h · 未归属')
    assert.equal(auditLine({ action: 'TIME_ITEM_REMOVE', actionLabel: '删除条目', before: '会议 2h · 未归属' }), '删除条目 会议 2h · 未归属')
    assert.deepEqual(editButtonState({ status: 'SETTLED', can: { edit: false } }), { show: true, disabled: true, settled: true })
    assert.deepEqual(editButtonState({ status: 'SETTLED', can: { edit: false } }, false), { show: false })
    assert.deepEqual(editButtonState(VIEW()), { show: true, disabled: false, settled: false })
    assert.deepEqual(editButtonState({ status: 'IN_PROGRESS', can: { edit: false } }), { show: false })
  })

  test('结算卡: 三块数字; 按 KR(含未归属 + 计划外)/ 按项目; 文档标签; 只在过去的周显示', () => {
    const b = cardBlocks(CARD())
    assert.deepEqual(b.map(x => [x.key, x.value]), [['features', 4], ['docs', 2], ['hours', '12.5h']])
    assert.deepEqual(b[0].parts, [['accepted', 2], ['pending', 1], ['rejected', 1]])
    assert.deepEqual(b[1].parts, [['accepted', 1], ['launched', 1]])
    assert.deepEqual(b[2].parts, [['planned', '10.5h'], ['unplanned', '2h']])
    const kr = hoursKrRows(CARD(), tz)
    assert.deepEqual(kr.map(r => [r.label, r.hours]), [['O 3 月 › 3 月交付', 6], ['未归属', 3], ['O Q1 › Q1 会议', 1.5], ['计划外', 2]])
    assert.equal(kr.reduce((s, r) => s + r.hours, 0), 12.5)
    assert.equal(hoursProjectRows(CARD()).reduce((s, r) => s + r.hours, 0), 12.5)
    assert.deepEqual(docEventKeys({ events: ['ACCEPTED', 'LAUNCHED'] }), ['okr27.card.doc_accepted', 'okr27.card.doc_launched'])
    assert.equal(showCard({ phase: 'PAST' }), true)
    assert.equal(showCard({ phase: 'CURRENT' }), false)
    assert.deepEqual(cardBlocks(null), [])
  })
})

describe('② 渲染', () => {
  test('树的 KR 行: 已复核 · 主管名 + 系统值; 本人「写备注」, 主管「复核」; 备注显示在 KR 下', async () => {
    const view = compileView('components/okr/Okr27TreeObjectives.vue')
    const node = { key: '2027-02', type: 'MONTH', timeProgress: 0.5, objectives: [{ id: 'o1', title: '2 月交付', weight: 100, progress: 0.9, keyResults: [{ id: 'k1', title: '本月交付', calc: REVIEWED(), note: { content: '客户延期一周' } }, { id: 'k2', title: '没复核', calc: { progress: 0.3, source: 'AUTO' }, note: null }] }] }
    const st = can => ({ node, ownerQuery: '', can, badgeOf: k => calcBadge(k.calc, x => x), settledText: '', formulaText, goalLink, pctOf, reviewedLabel, reviewTip })
    const mine = await renderView(view, st({ note: true, review: false }), { Okr27TreeBar: true })
    assert.match(mine, /data-test="okr27-tree-reviewed-k1"[^>]*>Reviewed · 张主管</)
    assert.match(mine, /data-test="okr27-tree-sys-k1"[^>]*>System value 62%</)
    assert.match(mine, /data-test="okr27-tree-note-k1"[^>]*>Edit note</)
    assert.match(mine, /data-test="okr27-tree-note-k2"[^>]*>Add note</)
    assert.match(mine, /data-test="okr27-tree-notetext-k1"/)
    assert.ok(!mine.includes('okr27-tree-review-k1'), '员工看不到复核')
    assert.ok(!mine.includes('okr27-tree-reviewed-k2'))
    const mgr = await renderView(view, st({ note: false, review: true }), { Okr27TreeBar: true })
    assert.match(mgr, /data-test="okr27-tree-review-k1"[^>]*>Review</)
    assert.ok(!mgr.includes('okr27-tree-note-k1'), '主管不写别人的备注')
  })

  test('复核弹窗: 系统值 + 计算明细 + 修正为 x% + 原因 + 复核记录(原值 → 新值 · 操作人)', async () => {
    const dlg = compileView('components/okr/Okr27KrReviewDialog.vue')
    const kr = { id: 'k1', title: '本月交付', calc: REVIEWED() }
    const html = await renderView(dlg, {
      modelValue: true, mobile: false, kr, form: { percent: 90, reason: '' }, errs: { reason: '原因要 10–500 字' }, error: '', busy: false,
      history: [{ id: '1', autoProgress: 0.62, reviewedProgress: 0.9, reason: '客户现场验收已通过', reviewer: { name: '张主管' }, createdAt: '2027-02-10T02:00:00Z' }],
      pctOf, formulaText, reviewedLabel, fmtTime: () => '2027/2/10 10:00', submit() {}, reset() {}
    }, { 'el-input-number': true })
    assert.match(html, /data-test="okr27-review-system"[^>]*><b>62%</)
    assert.match(html, /data-test="okr27-review-formula"[^>]*>Current 6.2 ÷ target 10 \(manual\)</)
    assert.match(html, /data-test="okr27-review-current"[^>]*>90% · Reviewed · 张主管</)
    assert.match(html, /data-test="okr27-review-reason-err"/)
    assert.match(html, /data-test="okr27-review-row-1"[\s\S]*62% → 90%[\s\S]*张主管/)
  })

  test('修改原因弹窗: 列本次 diff(+ 新增 / − 删除)+ 原因输入; 原因不合格红字', async () => {
    const dlg = compileView('components/okr/Okr27ChangeReasonDialog.vue')
    const diff = [{ type: 'hours', text: '功能 A 计划 8h → 12h' }, { type: 'add', text: '新增 功能 B 4h' }]
    const html = await renderView(dlg, { modelValue: true, mobile: true, diff, busy: false, reason: '', err: 'Reason must be 4–200 chars', confirm() {}, reset() {} })
    assert.match(html, /data-test="okr27-change-diff-0"[^>]*>功能 A 计划 8h → 12h</)
    assert.match(html, /class="cr-row is-add" data-test="okr27-change-diff-1"[^>]*>新增 功能 B 4h</)
    assert.match(html, /data-test="okr27-change-reason-err"/)
    const none = await renderView(dlg, { modelValue: true, mobile: false, diff: [], busy: false, reason: '', err: '', confirm() {}, reset() {} })
    assert.match(none, /data-test="okr27-change-none"/)
  })

  test('修改记录时间线: 每次保存一组(时间 · 操作人 · 原因 + 逐条旧 → 新); 没有 → 空提示', async () => {
    const drawer = compileView('components/okr/Okr27PlanAuditDrawer.vue')
    const groups = [{ at: '2027-02-08T02:00:00Z', actorName: '小王', reason: '客户追加导出需求', changes: [{ id: '1', action: 'TIME_ITEM_UPDATE', targetType: 'TIME_ITEM', targetRef: '功能 A', fieldLabel: '计划', before: '8h', after: '12h' }] }]
    const html = await renderView(drawer, { modelValue: true, week: '2027-W06', mobile: false, loading: false, error: '', groups, auditLine, fmtTime: () => '2027/2/8 10:00' }, { 'el-drawer': true })
    assert.match(html, /data-test="okr27-plan-audit-g-0"[\s\S]*小王[\s\S]*Reason: 客户追加导出需求/)
    assert.match(html, /data-test="okr27-plan-audit-row-1"[^>]*>功能 A · 计划 8h → 12h</)
    const empty = await renderView(drawer, { modelValue: true, week: '2027-W06', mobile: false, loading: false, error: '', groups: [], auditLine, fmtTime: () => '' }, { 'el-drawer': true })
    assert.match(empty, /data-test="okr27-plan-audit-empty"/)
  })

  test('结算卡: 三块(功能 4 / 文档 2 / 工时 12.5h)+ 验收状态 + 按项目 / 按 KR + 计划 vs 实际 + 补充说明(本人可写, 只读时显示文字)', async () => {
    const card = compileView('components/okr/Okr27SettlementCard.vue')
    const c = CARD()
    const st = (extra = {}) => ({
      card: c, loading: false, error: '', blocks: cardBlocks(c), krRows: hoursKrRows(c, x => x), projectRows: hoursProjectRows(c), editable: true, noteText: c.note.content, saving: false,
      readonly: false, showItems: true, fmtTime: () => '2027/3/16 02:00', fmtH, fmtDiff, ACCEPTANCE_TONE, docEventKeys, saveNote() {}, ...extra
    })
    const html = await renderView(card, st())
    assert.match(html, /data-test="okr27-card-features-n"[^>]*>4</)
    assert.match(html, /data-test="okr27-card-docs-n"[^>]*>2</)
    assert.match(html, /data-test="okr27-card-hours-n"[^>]*>12.5h</)
    assert.match(html, /data-test="okr27-card-feature-3"[\s\S]*?Sent back/)
    assert.match(html, /data-test="okr27-card-doc-9"[\s\S]*?Marked launched/)
    assert.match(html, /data-test="okr27-card-proj-5"[\s\S]*?11h/)
    assert.match(html, /data-test="okr27-card-kr-unplanned"[\s\S]*?2h/)
    assert.match(html, /data-test="okr27-card-items"/)
    assert.match(html, /data-test="okr27-card-note-input"/)
    assert.match(html, /data-test="okr27-card-settled"/)
    const ro = await renderView(card, st({ editable: false, readonly: true, showItems: false }))
    assert.match(ro, /data-test="okr27-card-note-text"[^>]*>T3 被打回是字段口径变了</)
    assert.ok(!ro.includes('okr27-card-items'))
    assert.ok(!ro.includes('okr27-card-note-input'))
  })

  test('团队页: 每人「上周结算」按钮(看得到 OKR 的才有, 项目模式没有)', async () => {
    const team = read('views/okr/TeamWeek.vue')
    assert.match(team, /okr27-team-card-\$\{r\.user\.id\}-btn/)
    assert.match(team, /r\.can\?\.viewOkr && p\.data\?\.mode !== 'PROJECT'/)
    assert.match(team, /<Okr27SettlementCard v-if="cardOpen && cardRow" :week="cardWeek"[^>]*readonly show-items/)
  })
})

describe('③ 接线', () => {
  test('接口: note / review / reviews / time-plan/audit / week-settlement(+note)', () => {
    const api = read('api/index.js')
    for (const p of ['/krs/${encodeURIComponent(krId)}/note', '/krs/${encodeURIComponent(krId)}/review', '/krs/${encodeURIComponent(krId)}/reviews', '/api/okr/v27/time-plan/audit?', '/api/okr/v27/week-settlement?', '/api/okr/v27/week-settlement/note']) {
      assert.ok(api.includes(p), p)
    }
    const editor = read('components/okr/Okr27PlanEditor.vue')
    assert.match(editor, /changeReason/)
    assert.match(editor, /CHANGE_REASON_REQUIRED/)
    const week = read('views/okr/MyWeek.vue')
    assert.match(week, /okr27-week-edit-settled/)
    assert.match(week, /okr27-week-audit/)
  })

  test('文档原文: 已保存备注 / 已修正，原值 62% 已留痕 / 本周已结算，不能修改 / 已修改，已留痕 / 修改记录 / 结算卡 / 上周结算', () => {
    assert.equal(zh.okr27.review.note_saved, '已保存备注')
    assert.equal(tz('okr27.review.ok', { p0: '62%' }), '已修正，原值 62% 已留痕')
    assert.equal(zh.okr27.change.settled_disabled, '本周已结算，不能修改')
    assert.equal(zh.okr27.change.saved_ok, '已修改，已留痕')
    assert.equal(zh.okr27.change.audit, '修改记录')
    assert.equal(zh.okr27.card.title, '结算卡')
    assert.equal(zh.okr27.card.team_btn, '上周结算')
    assert.equal(zh.okr27.card.note, '补充说明')
  })

  test('新文案中英键一致', () => {
    const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`]))
    for (const sec of ['review', 'change', 'card']) assert.deepEqual(keys(zh.okr27[sec]).sort(), keys(en.okr27[sec]).sort(), sec)
  })
})
