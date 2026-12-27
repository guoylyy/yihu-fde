// 0.8.8 需求文档执行状态 + 提交人 / 批准人 / 负责人(前端)
//   ① 纯函数: 执行状态小标 / 已上线绿标 / 提交人回落 / 按钮显隐 / 日期不可选未来 / 逾期新口径(已上线不逾期、未批准不逾期) / chips 筛选 + URL
//   ② 渲染: 详情信息行(提交人 · 批准人 + 日期 · 负责人 · 执行状态 + 按钮 / 已验收提示); 列表(提交人小字 + 已上线绿标, 已上线不出已逾期)
//   ③ 接线: 详情挂信息行、API 三个方法、chips 进 URL
//   ④ 文案中英齐全
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import * as Vue from 'vue'
import { compileView, renderView } from '../helpers/sfc-render.js'
import {
  EXEC_STATUSES, EXEC_FILTERS, execOf, execBadge, launchedTag, proposerName, execUi, defaultLaunchDay, isFutureDay, disableFuture, matchExec
} from '../../src/views/admin/reqdocs/reqDocExec.js'
import { phaseBadge, timelineOf } from '../../src/views/admin/reqdocs/reqDocTimeline.js'
import { filterDocs, toListQuery, fromListQuery } from '../../src/views/admin/reqdocs/reqDocUtils.js'
import { EXEC_STATUSES as BACKEND_EXEC } from '../../../backend/src/services/reqdocExec.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')
const NOW = new Date('2026-12-26T04:00:00Z')   // 北京时间 2026-12-26 12:00

describe('① 纯函数', () => {
  test('执行状态与后端同口径; 老数据没 execStatus → 待开始', () => {
    assert.deepEqual(EXEC_STATUSES, BACKEND_EXEC)
    assert.deepEqual(EXEC_FILTERS, ['', 'NOT_STARTED', 'IN_PROGRESS', 'LAUNCHED'])
    assert.equal(execOf({}), 'NOT_STARTED')
    assert.equal(execOf({ execStatus: 'BOGUS' }), 'NOT_STARTED')
  })

  test('execBadge / launchedTag: 已上线 · MM-DD(绿); 进行中(蓝); 待开始(灰); 只有已上线才出标题绿标', () => {
    assert.deepEqual(execBadge({ execStatus: 'LAUNCHED', launchedAt: '2026-12-26' }, NOW), { key: 'reqdocExec.launched_on', params: { d: '12-26' }, tone: 'success' })
    assert.deepEqual(execBadge({ execStatus: 'IN_PROGRESS' }, NOW), { key: 'reqdocExec.status.IN_PROGRESS', params: {}, tone: 'primary' })
    assert.equal(execBadge({}, NOW).tone, 'info')
    assert.equal(launchedTag({ execStatus: 'IN_PROGRESS' }, NOW), null)
    assert.equal(launchedTag({ execStatus: 'LAUNCHED', launchedAt: '2026-12-20' }, NOW).params.d, '12-20')
  })

  test('proposerName: 提交人优先, 草稿回落创建人', () => {
    assert.equal(proposerName({ submittedByName: '张三', createdByName: '李四' }), '张三')
    assert.equal(proposerName({ submittedByName: null, createdByName: '李四' }), '李四')
    assert.equal(proposerName({}), '')
  })

  test('execUi: 能改 + 未上线 → 标记; 已上线 → 撤回; 已验收未上线 → 提示; 工程师 / 作废 → 全无', () => {
    const can = { canManageExec: true, canEditOwner: true }
    assert.deepEqual(execUi({ execStatus: 'IN_PROGRESS', viewer: can }), { launched: false, canLaunch: true, canUnlaunch: false, acceptedHint: false, canEditOwner: true })
    assert.deepEqual(execUi({ execStatus: 'LAUNCHED', viewer: can }), { launched: true, canLaunch: false, canUnlaunch: true, acceptedHint: false, canEditOwner: true })
    assert.equal(execUi({ execStatus: 'IN_PROGRESS', accepted: true, viewer: can }).acceptedHint, true)
    assert.equal(execUi({ execStatus: 'LAUNCHED', accepted: true, viewer: can }).acceptedHint, false)
    const eng = execUi({ execStatus: 'IN_PROGRESS', accepted: true, viewer: {} })
    assert.deepEqual([eng.canLaunch, eng.canUnlaunch, eng.acceptedHint, eng.canEditOwner], [false, false, false, false])
    const v = execUi({ execStatus: 'LAUNCHED', voided: true, viewer: can })
    assert.deepEqual([v.canLaunch, v.canUnlaunch, v.canEditOwner], [false, false, false])
  })

  test('上线日期: 默认今天(北京时间); 未来日期不可选', () => {
    assert.equal(defaultLaunchDay(NOW), '2026-12-26')
    assert.equal(isFutureDay('2026-12-27', NOW), true)
    assert.equal(isFutureDay('2026-12-26', NOW), false)
    assert.equal(disableFuture(new Date(2026, 11, 27), NOW), true)
    assert.equal(disableFuture(new Date(2026, 11, 26), NOW), false)
  })

  test('逾期新口径: 已上线永不逾期; 未批准不逾期; 已批准未上线且过了上线时间 → 已逾期 N 天', () => {
    const late = { status: 'APPROVED', startedAt: '2026-12-01', launchAt: '2026-12-25' }
    assert.deepEqual(phaseBadge(late, NOW), { key: 'reqdocTime.overdue', params: { n: 1 }, tone: 'danger' })
    assert.equal(timelineOf({ ...late, execStatus: 'LAUNCHED' }, NOW).phase, 'LAUNCHED')
    assert.equal(phaseBadge({ ...late, execStatus: 'LAUNCHED' }, NOW), null)
    for (const status of ['DRAFT', 'PENDING_REVIEW', 'REJECTED', 'LEGACY']) assert.notEqual(phaseBadge({ ...late, status }, NOW)?.tone, 'danger', status)
    // 已验收但没标上线: 仍按逾期口径
    assert.equal(phaseBadge({ ...late, accepted: true }, NOW).tone, 'danger')
  })

  test('chips 筛选与评审状态叠加; ?exec= 往返, 非法丢弃', () => {
    const rows = [
      { id: 1, status: 'APPROVED', execStatus: 'LAUNCHED' },
      { id: 2, status: 'APPROVED', execStatus: 'IN_PROGRESS' },
      { id: 3, status: 'DRAFT', execStatus: 'NOT_STARTED' },
      { id: 4, status: 'DRAFT' }
    ]
    assert.deepEqual(filterDocs(rows, { exec: 'LAUNCHED' }).map(r => r.id), [1])
    assert.deepEqual(filterDocs(rows, { exec: 'NOT_STARTED' }).map(r => r.id), [3, 4])
    assert.deepEqual(filterDocs(rows, { exec: 'IN_PROGRESS', status: 'DRAFT' }).map(r => r.id), [])
    assert.deepEqual(filterDocs(rows, {}).map(r => r.id), [1, 2, 3, 4])
    assert.equal(matchExec(rows[0], ''), true)
    assert.deepEqual(toListQuery({ projectId: '7', exec: 'LAUNCHED', page: 1 }), { projectId: '7', exec: 'LAUNCHED' })
    assert.equal(fromListQuery({ exec: 'LAUNCHED' }).exec, 'LAUNCHED')
    assert.equal(fromListQuery({ exec: 'DONE' }).exec, '')
    assert.deepEqual(filterDocs([{ id: 9, status: 'APPROVED', ownerName: '王五' }], { keyword: '王五' }).map(r => r.id), [9], '关键字也搜负责人')
  })
})

describe('② 渲染', () => {
  const row = compileView('views/admin/reqdocs/ReqDocExecRow.vue')
  const extra = { 'el-dropdown': true, 'el-dropdown-menu': true, 'el-dropdown-item': true, ArrowDown: true }
  const base = {
    busy: '', owners: null, launchDlg: { open: false, day: '' }, fmtTime: () => '2026-12-26 10:00', disableFuture: () => false,
    loadOwners() {}, pickOwner() {}, openLaunch() {}, launch() {}, unlaunch() {}, selfApproved: false
  }
  const state = (doc, more = {}) => ({
    ...base, doc, ui: execUi(doc), badge: execBadge(doc, NOW), submitter: proposerName(doc), approvedDay: doc.approvedAt ? '12-26' : '', ...more
  })

  test('信息行: 提交人 · 批准人 + 日期 · 负责人(可改派) · 进行中 + 「标记已上线」', async () => {
    const doc = { id: 1, submittedByName: '张三', approvedByName: '李四', approvedAt: '2026-12-26T02:00:00Z', ownerName: '王五', ownerId: 5, execStatus: 'IN_PROGRESS', viewer: { canManageExec: true, canEditOwner: true } }
    const html = await renderView(row, state(doc), extra)
    assert.match(html, /data-test="rdx-submitter"[^>]*><i>Submitted by<\/i><b>张三<\/b>/)
    assert.match(html, /<b>李四<\/b><span class="rdx-day">12-26<\/span>/)
    assert.match(html, /data-test="rdx-owner-btn"/)
    assert.match(html, /王五/)
    assert.match(html, /data-test="rdx-exec-badge">In progress</)
    assert.match(html, /data-test="rdx-launch"/)
    assert.doesNotMatch(html, /data-test="rdx-unlaunch"|data-test="rdx-accepted-hint"/)
  })

  test('已上线 · 日期(绿) + 撤回上线; 已验收未上线 → 提示; 工程师只读(无按钮、负责人不可点); 没批准显示「未批准」', async () => {
    const can = { canManageExec: true, canEditOwner: true }
    const launched = await renderView(row, state({ id: 1, execStatus: 'LAUNCHED', launchedAt: '2026-12-26', viewer: can }), extra)
    assert.match(launched, /class="rdx-exec tone-success" data-test="rdx-exec-badge">Launched · 12-26</)
    assert.match(launched, /data-test="rdx-unlaunch"/)
    assert.doesNotMatch(launched, /data-test="rdx-launch"/)
    const hint = await renderView(row, state({ id: 1, execStatus: 'IN_PROGRESS', accepted: true, viewer: can }), extra)
    assert.match(hint, /data-test="rdx-accepted-hint">Accepted\. You can mark it as launched\.</)
    const eng = await renderView(row, state({ id: 1, createdByName: '赵六', execStatus: 'NOT_STARTED', viewer: {} }), extra)
    assert.doesNotMatch(eng, /data-test="rdx-launch"|data-test="rdx-unlaunch"|data-test="rdx-owner-btn"/)
    assert.match(eng, /<b>赵六<\/b>/, '草稿: 提交人回落创建人')
    assert.match(eng, /Not approved/)
    assert.match(eng, /Unassigned/)
  })

  test('列表: 提交人小字 + 已上线绿标; 已上线的不出已逾期; chips 4 个 + 条数', async () => {
    const view = compileView('views/admin/reqdocs/RequirementDocs.vue')
    const now = NOW
    const docs = [
      { id: 1, docNo: 'RD-0001', title: '已上线的', status: 'APPROVED', execStatus: 'LAUNCHED', launchedAt: '2026-12-26', startedAt: '2026-12-01', launchAt: '2026-12-25', submittedByName: '张三', version: 1, docType: 'MD', viewer: {} },
      { id: 2, docNo: 'RD-0002', title: '逾期的', status: 'APPROVED', execStatus: 'IN_PROGRESS', startedAt: '2026-12-01', launchAt: '2026-12-25', submittedByName: '李四', version: 1, docType: 'MD', viewer: {} }
    ]
    const st = {
      projects: [{ id: 7, code: 'P7', name: 'x' }], projectsLoading: false, loading: false, loaded: true, docs, filtered: docs, pageRows: docs,
      filters: { projectId: '7', status: '', exec: '', keyword: '', page: 1, showVoided: false, sort: 'launchAt_asc' },
      isMobile: false, canCreate: false, voidedCount: 0, createOpen: false, createMode: 'upload', voidDlg: { open: false, row: null },
      LIST_STATUS_OPTIONS: [], LIST_SORTS: [], EXEC_FILTERS, execCounts: { ALL: 2, NOT_STARTED: 0, IN_PROGRESS: 1, LAUNCHED: 1 },
      statusKey: s => `reqdoc.status.${s}`, statusTag: () => 'success', actionKey: a => `reqdoc.action.${a}`, fmtTime: () => '',
      functionCountText: () => '0', actionOf: () => null, proposerName,
      launchedOf: r => launchedTag(r, now),
      overdueOf: r => { const b = phaseBadge(r, now); return b?.tone === 'danger' ? b : null },
      PAGE_SIZE: 10, Plus: {}, Search: {}, Document: {}, Upload: {},
      setExec() {}, search() {}, onProjectChange() {}, open() {}, openCreate() {}, changePage() {}, doDelete() {}, doRevoke() {}, doRestore() {}, openVoid() {}, onVoidSubmitted() {}, onCreated() {}, onDialogToggle() {}
    }
    const html = await renderView(view, st, { 'el-card': true, 'el-pagination': true, VoidRequestDialog: true, ReqDocEditorDialog: true })
    assert.equal((html.match(/data-test="rd-exec-(ALL|NOT_STARTED|IN_PROGRESS|LAUNCHED)"/g) || []).length, 4)
    assert.match(html, /data-test="rd-exec-LAUNCHED"[^>]*>Launched<span class="rd-exec-n">1<\/span>/)
    assert.match(html, /data-test="rd-proposer">Submitted by 张三</)
    assert.match(html, /data-test="rd-proposer">Submitted by 李四</)
    assert.equal((html.match(/data-test="rd-launched"/g) || []).length, 1)
    assert.match(html, /data-test="rd-launched">Launched · 12-26</)
    assert.equal((html.match(/data-test="rd-overdue"/g) || []).length, 1, '只有未上线的那条出已逾期')
  })
})

describe('③ 接线', () => {
  test('详情页头部挂信息行(changed → reload); 提交人 / 批准人不再在 rdd-people 里重复', () => {
    const src = read('views/admin/reqdocs/RequirementDocDetail.vue')
    assert.match(src, /<ReqDocExecRow :doc="doc" @changed="reload" @need-acceptance="focusAcceptance" \/>/)
    assert.doesNotMatch(src, /reqdoc\.submitted_by/)
    compileView('views/admin/reqdocs/RequirementDocDetail.vue')
  })

  test('API: setExecStatus / setOwner / filters', () => {
    const api = read('api/index.js')
    assert.match(api, /setExecStatus: \(id, data\) => request\(`\/api\/fde\/requirement-docs\/\$\{id\}\/exec-status`, \{ method: 'POST'/)
    assert.match(api, /setOwner: \(id, ownerId\) => request\(`\/api\/fde\/requirement-docs\/\$\{id\}\/owner`, \{ method: 'POST'/)
    assert.match(api, /filters: \(projectId\) => request\(`\/api\/fde\/requirement-docs\/filters\?projectId=/)
  })

  test('列表: chips 点了进 URL(search → pushQuery), filters 带 exec', () => {
    const src = read('views/admin/reqdocs/RequirementDocs.vue')
    assert.match(src, /function setExec\(x\) \{ if \(filters\.exec === x\) return; filters\.exec = x; search\(\) \}/)
    assert.match(src, /reactive\(\{ projectId: '', status: '', exec: ''/)
  })
})

describe('④ 文案', () => {
  test('reqdocExec 中英键一致且非空; 中文关键文案对上需求', () => {
    const flat = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v]]))
    const z = Object.fromEntries(flat(zh.reqdocExec))
    const e = Object.fromEntries(flat(en.reqdocExec))
    assert.deepEqual(Object.keys(z).sort(), Object.keys(e).sort())
    for (const [k, v] of Object.entries(e)) assert.ok(v && z[k], k)
    assert.deepEqual(zh.reqdocExec.status, { NOT_STARTED: '待开始', IN_PROGRESS: '进行中', LAUNCHED: '已上线' })
    assert.equal(zh.reqdocExec.btn_launch, '标记已上线')
    assert.equal(zh.reqdocExec.btn_unlaunch, '撤回上线')
    assert.equal(zh.reqdocExec.accepted_hint, '已验收，可标记上线')
    assert.equal(zh.reqdocExec.proposer, '提交人 {name}')
    for (const v of Object.values(z)) assert.doesNotMatch(v, /[@|]/, 'vue-i18n 里 @ / | 有特殊含义')
  })
})

void Vue
