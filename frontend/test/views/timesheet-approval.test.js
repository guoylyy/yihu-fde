// 0.8.5 工时审批台(前端)
//   ① 纯函数: 键盘映射(A / Shift+A / R / Enter / ↑↓ / C, 输入框里不拦) / 焦点推进 / 卡片重算 / 驳回原因校验 / 文档位置 / query ↔ 参数
//   ② 接线: 路由 + 菜单权限 timesheet.approve; 页面调 approvalQueue / approvalSummary / reject / addComment; 375 下的样式
//   ③ 工时列表: 回复数徽标 + 详情抽屉(驳回原因 / 回复), 通知 ?detail= 直接打开
//   ④ 文案中英齐全
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  keyAction, pendingIndexes, firstFocus, nextPendingAfter, nextPendingCard, cardStatus, recomputeCard,
  rejectReasonError, docRefParams, filtersFromQuery, queueParams, shortTime, REJECT_MAX
} from '../../src/views/admin/timesheets/approvalUtils.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')
const ev = (key, extra = {}) => ({ key, target: { tagName: 'DIV' }, ...extra })
const E = (status, canDecide = status === 'SUBMITTED', hours = 1) => ({ status, canDecide, hours })

describe('① 纯函数', () => {
  test('keyAction: A 通过 / Shift+A 本卡全通过 / R 驳回 / Enter 下一张 / Shift+Enter 上一张 / ↑↓ JK / C 回复', () => {
    assert.equal(keyAction(ev('a')), 'approve')
    assert.equal(keyAction(ev('A', { shiftKey: true })), 'approveCard')
    assert.equal(keyAction(ev('r')), 'reject')
    assert.equal(keyAction(ev('R')), 'reject')
    assert.equal(keyAction(ev('Enter')), 'next')
    assert.equal(keyAction(ev('Enter', { shiftKey: true })), 'prev')
    assert.equal(keyAction(ev('ArrowRight')), 'next')
    assert.equal(keyAction(ev('ArrowLeft')), 'prev')
    assert.equal(keyAction(ev('ArrowDown')), 'down')
    assert.equal(keyAction(ev('j')), 'down')
    assert.equal(keyAction(ev('ArrowUp')), 'up')
    assert.equal(keyAction(ev('k')), 'up')
    assert.equal(keyAction(ev('c')), 'reply')
    assert.equal(keyAction(ev('x')), null)
  })
  test('keyAction: 输入框 / 文本框 / 可编辑区里不拦; 组合键 / 输入法合成中不拦; 按钮上的 Enter 不拦', () => {
    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) assert.equal(keyAction(ev('a', { target: { tagName } })), null, tagName)
    assert.equal(keyAction(ev('a', { target: { tagName: 'DIV', isContentEditable: true } })), null)
    assert.equal(keyAction(ev('a', { ctrlKey: true })), null)
    assert.equal(keyAction(ev('a', { metaKey: true })), null)
    assert.equal(keyAction(ev('r', { altKey: true })), null)
    assert.equal(keyAction(ev('a', { isComposing: true })), null)
    assert.equal(keyAction(ev('Enter', { target: { tagName: 'BUTTON' } })), null)
    assert.equal(keyAction(ev('a', { target: { tagName: 'BUTTON' } })), 'approve', '按钮上按 A 照样通过')
    assert.equal(keyAction(null), null)
  })
  test('焦点: 第一条待审; 审完往后找下一条待审, 没有就从头, 都审完 -1; 下一张有待审的卡', () => {
    const card = { entries: [E('APPROVED'), E('SUBMITTED'), E('REJECTED'), E('SUBMITTED')] }
    assert.deepEqual(pendingIndexes(card), [1, 3])
    assert.equal(firstFocus(card), 1)
    assert.equal(nextPendingAfter(card, 1), 3)
    assert.equal(nextPendingAfter(card, 3), 1)
    assert.equal(firstFocus({ entries: [E('APPROVED')] }), 0)
    assert.equal(nextPendingAfter({ entries: [E('APPROVED')] }, 0), -1)
    assert.deepEqual(pendingIndexes({ entries: [E('SUBMITTED', false)] }), [], 'canDecide=false 不算')
    const cards = [card, { entries: [E('APPROVED')] }, { entries: [E('SUBMITTED')] }]
    assert.equal(nextPendingCard(cards, 0), 2)
    assert.equal(nextPendingCard(cards, 2), -1)
  })
  test('cardStatus / recomputeCard: 本地审完后合计(驳回不算) / 计数 / 状态跟着变', () => {
    assert.equal(cardStatus([E('APPROVED'), E('SUBMITTED')]), 'PENDING')
    assert.equal(cardStatus([E('APPROVED'), E('REJECTED')]), 'REJECTED')
    assert.equal(cardStatus([E('APPROVED')]), 'APPROVED')
    const c = recomputeCard({ entries: [E('APPROVED', false, 2), E('REJECTED', false, 3), E('SUBMITTED', true, 1.5)] })
    assert.deepEqual(c.counts, { pending: 1, approved: 1, rejected: 1 })
    assert.equal(c.totalHours, 3.5)
    assert.equal(c.pendingHours, 1.5)
    assert.equal(c.status, 'PENDING')
  })
  test('rejectReasonError: 必填 / ≤500 字(按字符)', () => {
    assert.equal(rejectReasonError(''), 'tsApproval.reason_required')
    assert.equal(rejectReasonError('  '), 'tsApproval.reason_required')
    assert.equal(rejectReasonError('字'.repeat(REJECT_MAX)), null)
    assert.equal(rejectReasonError('字'.repeat(REJECT_MAX + 1)), 'tsApproval.reason_too_long')
  })
  test('docRefParams / filtersFromQuery / queueParams / shortTime', () => {
    assert.deepEqual(docRefParams({ docNo: 'RD-0001', index: 2 }), { docNo: 'RD-0001', index: 2 })
    assert.deepEqual(docRefParams({ docNo: 'RD-0001' }), { docNo: 'RD-0001', index: null })
    assert.equal(docRefParams(null), null)
    assert.deepEqual(filtersFromQuery({}), { date: '', status: 'PENDING', q: '' })
    assert.deepEqual(filtersFromQuery({ date: 'all', status: 'all', q: '张三' }), { date: 'all', status: 'ALL', q: '张三' })
    assert.deepEqual(filtersFromQuery({ date: '2026-12-22', status: 'bogus' }), { date: '2026-12-22', status: 'PENDING', q: '' })
    assert.equal(filtersFromQuery({ date: 'x' }).date, '')
    assert.deepEqual(queueParams({ date: '', status: 'PENDING', q: '  ' }), { status: 'PENDING' })
    assert.deepEqual(queueParams({ date: 'all', status: 'ALL', q: ' 李 ' }, '20'), { date: 'all', status: 'ALL', q: '李', cursor: '20' })
    const now = new Date(2026, 11, 23, 18, 0)
    assert.equal(shortTime(new Date(2026, 11, 23, 9, 5), now), '09:05')
    assert.equal(shortTime(new Date(2026, 11, 22, 21, 30), now), '12-22 21:30')
    assert.equal(shortTime(null), '')
  })
})

describe('② 接线', () => {
  const page = read('views/admin/TimesheetApprovals.vue')
  const router = read('router/index.js')
  const nav = read('views/admin/navMenu.js')
  const api = read('api/index.js')
  test('路由 /admin/timesheet-approvals 要 timesheet.approve; 菜单在「工时」下面', () => {
    assert.match(router, /path: 'timesheet-approvals', name: 'AdminTimesheetApprovals', component: \(\) => import\('@\/views\/admin\/TimesheetApprovals\.vue'\),\s*meta: \{ requiredPerm: 'timesheet\.approve'/)
    assert.match(nav, /path: '\/admin\/timesheets'[^\n]*\n[^\n]*\n\s*\{ path: '\/admin\/timesheet-approvals', title: 'nav\.timesheet_approvals', icon: 'Stamp', show: can\('timesheet\.approve'\) \}/)
  })
  test('API: 队列 / 统计 / 驳回 / 回复 / 详情', () => {
    assert.match(api, /approvalQueue: \(params = \{\}\) => \{[\s\S]*?\/api\/fde\/timesheets\/approval-queue'/)
    assert.match(api, /approvalSummary: [\s\S]*?\/api\/fde\/timesheets\/approval-queue\/summary'/)
    assert.match(api, /reject: \(id, reason\) => request\(`\/api\/fde\/timesheets\/\$\{id\}\/reject`, \{ method: 'POST', body: JSON\.stringify\(\{ reason \}\) \}\)/)
    assert.match(api, /addComment: \(id, content\) => request\(`\/api\/fde\/timesheets\/\$\{id\}\/comments`, \{ method: 'POST'/)
    assert.match(api, /detail: \(id\) => request\(`\/api\/fde\/timesheets\/\$\{id\}`\)/)
  })
  test('页面: 工具条(日期 / 全部日期 / 状态 / 搜索) + 统计 + 队列 + 当前卡 + 每条通过 / 驳回 + 本卡全通过 + 回复', () => {
    for (const t of ['tsa-date', 'tsa-all-dates', 'tsa-status', 'tsa-search', 'tsa-stat-pending', 'tsa-stat-people', 'tsa-stat-reviewed', 'tsa-queue', 'tsa-card', 'tsa-approve-card', 'tsa-reply-input', 'tsa-reply-send', 'tsa-reject-reason', 'tsa-reject-confirm', 'tsa-entry-doc', 'tsa-entry-last-reject', 'tsa-entry-reject', 'tsa-entry-comments']) {
      assert.ok(page.includes(`data-test="${t}"`), t)
    }
    assert.match(page, /:data-test="'tsa-approve-' \+ i"/)
    assert.match(page, /:data-test="'tsa-reject-' \+ i"/)
    assert.match(page, /fde\.timesheets\.approvalQueue\(queueParams\(filters\)\)/)
    assert.match(page, /fde\.timesheets\.approvalSummary\(/)
    assert.match(page, /fde\.timesheets\.reject\(e\.id, reason\)/)
    assert.match(page, /fde\.timesheets\.addComment\(e\.id, content\)/)
    assert.match(page, /:maxlength="REJECT_MAX" show-word-limit/)
    assert.match(page, /const err = rejectReasonError\(rejectDlg\.reason\)/, '提交前校验原因')
  })
  test('键盘: window keydown → keyAction; 驳回弹窗开着时不抢键; 卸载时解绑', () => {
    assert.match(page, /window\.addEventListener\('keydown', onKey\)/)
    assert.match(page, /window\.removeEventListener\('keydown', onKey\)/)
    assert.match(page, /if \(rejectDlg\.visible \|\| !card\.value\) return/)
    for (const a of ['next', 'prev', 'down', 'up', 'approve', 'approveCard', 'reject', 'reply']) assert.ok(page.includes(`act === '${a}'`), a)
  })
  test('375: 手机下队列侧栏收起(改上一张 / 下一张), 回复区竖排, 按钮整行', () => {
    assert.match(page, /<aside v-if="!isMobile" class="tsa-queue"/)
    assert.match(page, /@media \(max-width: 768px\)[\s\S]*\.tsa-body \{ display: block; \}[\s\S]*\.reply-row \{ flex-direction: column;/)
  })
})

describe('③ 工时列表: 回复徽标 + 详情抽屉', () => {
  const ts = read('views/admin/Timesheets.vue')
  const drawer = read('components/admin/TimesheetDetailDrawer.vue')
  test('列表: 有回复显示条数, 驳回原因悬停可见; 下拉「详情 / 回复」; ?detail= 直接打开', () => {
    assert.match(ts, /v-if="row\.commentCount"[^>]*data-test="ts-row-comments"[^>]*>💬 \{\{ row\.commentCount \}\}/)
    assert.match(ts, /\$t\('tsDetail\.reject_reason_tip', \{ r: row\.rejectReason \}\)/)
    assert.match(ts, /<el-dropdown-item command="detail">/)
    assert.match(ts, /if \(route\.query\.detail\) openDetail\(\{ id: route\.query\.detail \}\)/)
    assert.match(ts, /<TimesheetDetailDrawer v-model="detail\.visible" :id="detail\.id" @commented="onCommented" \/>/)
  })
  test('抽屉: 驳回原因 / 上次驳回 / 回复列表 / 回复框; 手机全宽', () => {
    for (const t of ['ts-detail-reject', 'ts-detail-last-reject', 'ts-detail-comments', 'ts-detail-comment', 'ts-detail-reply', 'ts-detail-send']) assert.ok(drawer.includes(`data-test="${t}"`), t)
    assert.match(drawer, /fde\.timesheets\.detail\(props\.id\)/)
    assert.match(drawer, /fde\.timesheets\.addComment\(ts\.value\.id, content\)/)
    assert.match(drawer, /:size="isMobile \? '100%' : '480px'"/)
  })
})

describe('④ 文案', () => {
  test('tsApproval / tsDetail 中英 key 一致且非空; 菜单名', () => {
    for (const ns of ['tsApproval', 'tsDetail']) {
      assert.deepEqual(Object.keys(zh[ns]).sort(), Object.keys(en[ns]).sort(), ns)
      for (const [k, v] of Object.entries(zh[ns])) assert.ok(v && en[ns][k], `${ns}.${k}`)
    }
    assert.equal(zh.nav.timesheet_approvals, '工时审批')
    assert.equal(en.nav.timesheet_approvals, 'Timesheet approvals')
    assert.equal(zh.tsApproval.doc_ref, '{docNo} 第 {index} 条')
  })
  test('页面 / 抽屉里用到的 tsApproval.* / tsDetail.* key 都存在', () => {
    const src = read('views/admin/TimesheetApprovals.vue') + read('components/admin/TimesheetDetailDrawer.vue') + read('views/admin/Timesheets.vue') + read('views/admin/timesheets/approvalUtils.js')
    const used = new Set([...src.matchAll(/'(tsApproval|tsDetail)\.([a-z_]+[a-z])'/g)].map(m => `${m[1]}.${m[2]}`))
    // 状态按钮文案是拼出来的: 'tsApproval.status_' + s.toLowerCase()
    for (const s of ['pending', 'approved', 'rejected', 'all']) used.add(`tsApproval.status_${s}`)
    for (const k of used) {
      const [ns, key] = k.split('.')
      assert.ok(zh[ns]?.[key], `zh 缺 ${k}`)
      assert.ok(en[ns]?.[key], `en 缺 ${k}`)
    }
  })
})
