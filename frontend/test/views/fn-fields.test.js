// 0.7.9 功能带上文档里的说明与验收 + 行内快速指派与排期
//   ① 纯函数: 候选人搜索 / 分组、指派请求体、乐观更新回滚、日期快捷项、逾期、说明首句
//   ② 选人面板: 项目成员 / 本部门 两组, 姓名 + 工号, 当前负责人打勾, 没人时给空态
//   ③ 批量条: 「已选 N 条」+ 指派 / 完成时间 / 优先级 / 状态; 二次确认文案写「影响 N 条」
//   ④ 接入点: 列表行内 4 个字段、看板卡片(两处, 精简模式也在)、功能弹窗 3 个字段、规划页节点 / 列表 / 侧栏 / 分组卡、文档回填按钮
//   ⑤ 接口: PATCH /tasks/bulk、GET /tasks/assignable、POST /requirement-docs/:id/backfill-functions
//   ⑥ 文案中英齐全; 无验收提示与后端同一句
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import * as Vue from 'vue'
import { compileView, renderView, t } from '../helpers/sfc-render.js'
import {
  matchPerson, groupPeople, assigneePatch, isCurrentAssignee, applyOptimistic, assigneeLocal, dayOf,
  dateShortcuts, isOverdue, firstSentence, titleWithoutNo, QUICK_STATUSES, QUICK_PRIORITIES
} from '../../src/utils/quickEdit.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))

const PEOPLE = [
  { userId: '1', engineerId: '11', name: '王工', username: 'wang01', source: 'member' },
  { userId: '2', engineerId: null, name: '李经理', username: 'li', source: 'member' },
  { userId: '3', engineerId: '33', name: '赵工', username: 'zhao', source: 'dept' }
]

describe('① 纯函数', () => {
  test('候选人: 姓名 / 工号模糊搜(忽略大小写空格); 分两组, 空组不出', () => {
    assert.ok(matchPerson(PEOPLE[0], 'WANG'))
    assert.ok(matchPerson(PEOPLE[0], '王'))
    assert.ok(!matchPerson(PEOPLE[0], '赵'))
    assert.deepEqual(groupPeople(PEOPLE).map(g => [g.key, g.items.map(p => p.userId)]), [['member', ['1', '2']], ['dept', ['3']]])
    assert.deepEqual(groupPeople(PEOPLE, 'zhao').map(g => g.key), ['dept'])
    assert.deepEqual(groupPeople(PEOPLE, '没有这个人'), [])
    assert.deepEqual(groupPeople(null), [])
  })

  test('指派请求体: 有工程师档案传 assigneeId, 没有传 assigneeUserId, null = 取消', () => {
    assert.deepEqual(assigneePatch(PEOPLE[0]), { assigneeId: '11' })
    assert.deepEqual(assigneePatch(PEOPLE[1]), { assigneeUserId: '2' })
    assert.deepEqual(assigneePatch(null), { assigneeId: null })
  })

  test('当前负责人判断: engineerId 或 userId 对上; 未指派时「取消」算当前', () => {
    assert.ok(isCurrentAssignee({ assigneeId: '11' }, PEOPLE[0]))
    assert.ok(isCurrentAssignee({ assigneeId: null, assignee: { userId: '2' } }, PEOPLE[1]))
    assert.ok(!isCurrentAssignee({ assigneeId: '11' }, PEOPLE[2]))
    assert.ok(isCurrentAssignee({ assigneeId: null }, null))
    assert.ok(!isCurrentAssignee({ assigneeId: '11' }, null))
  })

  test('乐观更新: 先改本地, 回滚恢复原值(只动改过的字段)', () => {
    const row = { id: '5', assigneeId: '11', assignee: { id: '11', name: '王工' }, dueDate: null, title: 'x' }
    const rollback = applyOptimistic(row, assigneeLocal(PEOPLE[2]))
    assert.equal(row.assignee.name, '赵工')
    assert.equal(row.assigneeId, '33')
    rollback()
    assert.deepEqual(row, { id: '5', assigneeId: '11', assignee: { id: '11', name: '王工' }, dueDate: null, title: 'x' })
    assert.deepEqual(assigneeLocal(null), { assigneeId: null, assignee: null })
    assert.deepEqual(assigneeLocal(PEOPLE[1], '99'), { assigneeId: '99', assignee: { id: '99', name: '李经理', userId: '2' } })
  })

  test('日期: 只取日历日; 快捷项(周三 → 本周五 = +2, 下周一 = +5; 周六 → 下周五); 逾期只算没做完的', () => {
    assert.equal(dayOf('2026-12-31T00:00:00.000Z'), '2026-12-31')
    assert.equal(dayOf(''), null)
    const wed = dateShortcuts(new Date(2026, 11, 16))
    assert.deepEqual(wed.map(s => [s.key, s.date]), [['today', '2026-12-16'], ['tomorrow', '2026-12-17'], ['friday', '2026-12-18'], ['next_monday', '2026-12-21']])
    const sat = dateShortcuts(new Date(2026, 11, 19))
    assert.equal(sat.find(s => s.key === 'friday').date, '2026-12-25')
    assert.equal(sat.find(s => s.key === 'next_monday').date, '2026-12-21')
    const now = new Date(2026, 11, 13)
    assert.ok(isOverdue('2026-12-12', 'TODO', now))
    assert.ok(!isOverdue('2026-12-13', 'TODO', now))
    assert.ok(!isOverdue('2026-12-01', 'DONE', now))
    assert.ok(!isOverdue(null, 'TODO', now))
  })

  test('说明首句: 去 Markdown 记号, 到第一个句号为止, 过长截断', () => {
    assert.equal(firstSentence('- 维护工作中心清单：名称、顺序、负责人。\n- 第二条'), '维护工作中心清单：名称、顺序、负责人。')
    assert.equal(firstSentence('\n\n**交互需求**\n\n- 入口在系统设置'), '交互需求')
    assert.equal(firstSentence('| 看板 | 使用者 |\n|---|---|\n| 订单总览 | 计划 |\n\n- 电脑和手机都能查看。'), '电脑和手机都能查看。', '跳过表格')
    assert.equal(firstSentence('| 只有表格 |\n|---|'), '')
    assert.equal(firstSentence('☐ 拖动后顺序保存'), '拖动后顺序保存')
    assert.equal(firstSentence('按日期区间汇总'), '按日期区间汇总')
    assert.equal(firstSentence('a'.repeat(80), 60), 'a'.repeat(60) + '…')
    assert.equal(firstSentence(null), '')
  })

  test('列表标题: 老数据标题自带编号时去掉重复(只影响显示)', () => {
    assert.equal(titleWithoutNo('F1 工作中心与标准周期', 'F1'), '工作中心与标准周期')
    assert.equal(titleWithoutNo('F-02、装箱节点', 'F-02'), '装箱节点')
    assert.equal(titleWithoutNo('F10 统计', 'F1'), 'F10 统计', '前缀要整段对上')
    assert.equal(titleWithoutNo('装箱日报汇总', 'F-01'), '装箱日报汇总')
    assert.equal(titleWithoutNo('F1', 'F1'), 'F1', '只有编号时不删成空')
    assert.equal(titleWithoutNo('巡检', null), '巡检')
  })

  test('快选项: 状态 6 种(不含归档), 优先级 4 档从高到低', () => {
    assert.deepEqual(QUICK_STATUSES, ['TODO', 'QUEUED', 'IN_PROGRESS', 'DONE', 'VERIFIED', 'BLOCKED'])
    assert.deepEqual(QUICK_PRIORITIES, ['URGENT', 'HIGH', 'MEDIUM', 'LOW'])
  })
})

describe('② 选人面板', () => {
  const render = compileView('components/admin/quick/PersonPanel.vue')
  const base = { q: '', inputRef: null, loading: false, error: '', allowClear: true, pickFirst() {}, isCurrent: p => p.userId === '1' }
  test('两组 + 姓名工号 + 当前打勾 + 取消指派', async () => {
    const html = await renderView(render, { ...base, groups: groupPeople(PEOPLE) })
    assert.ok(html.includes(t('quick.group_member')) && html.includes(t('quick.group_dept')))
    assert.ok(html.indexOf('王工') < html.indexOf('赵工'), '成员在前')
    assert.ok(html.includes('wang01'))
    assert.equal((html.match(/data-test="person-option"/g) || []).length, 3)
    assert.equal((html.match(/pp-check/g) || []).length, 1)
    assert.ok(html.includes('data-test="person-clear"'))
  })
  test('没人: 空态; 出错: 显示错误', async () => {
    assert.ok((await renderView(render, { ...base, groups: [] })).includes(t('quick.no_person')))
    assert.ok((await renderView(render, { ...base, groups: [], error: '403 无权' })).includes('403 无权'))
  })
})

describe('③ 批量条', () => {
  const render = compileView('components/admin/quick/BulkBar.vue')
  // el-popover 的按钮在 #reference 插槽里, 两个插槽都画出来
  const popover = { setup: (_, { slots }) => () => Vue.h('div', [slots.reference?.(), slots.default?.()]) }
  const dropdown = { setup: (_, { slots }) => () => Vue.h('div', [slots.default?.(), slots.dropdown?.()]) }
  const state = rows => ({
    rows, can: () => true, busy: '', assignOpen: false, dateOpen: false, shortcuts: [], people: [], peopleLoading: false, peopleError: '',
    QUICK_PRIORITIES, QUICK_STATUSES, priorityText: p => p, taskStatusLabel: s => s,
    onAssign() {}, onDue() {}, onStatus() {}, onPriority() {}
  })
  test('勾 3 条: 「已选 3 条」+ 四个批量按钮 + 取消选择; 没勾不显示', async () => {
    const html = await renderView(render, state([{ id: 1 }, { id: 2 }, { id: 3 }]), { 'el-popover': popover, 'el-dropdown': dropdown, 'el-dropdown-menu': true, 'el-dropdown-item': true, 'el-date-picker-panel': true, PersonPanel: true })
    assert.ok(html.includes(t('quick.bulk_selected', { n: 3 })))
    for (const k of ['bulk-assign', 'bulk-due', 'bulk-priority', 'bulk-status', 'bulk-clear-sel']) assert.ok(html.includes(`data-test="${k}"`), k)
    const none = await renderView(render, state([]), { 'el-popover': popover, 'el-dropdown': dropdown, PersonPanel: true })
    assert.ok(!none.includes('bulk-bar'))
  })
  test('二次确认文案带「影响 N 条」(中文)', () => {
    const zh = load('zh-CN.json').quick
    assert.equal(zh.bulk_confirm_title, '批量修改 · 影响 {n} 条')
    for (const k of ['bulk_confirm_assign', 'bulk_confirm_unassign', 'bulk_confirm_due', 'bulk_confirm_due_clear', 'bulk_confirm_status', 'bulk_confirm_priority']) {
      assert.ok(zh[k].includes('影响 {n} 条'), k)
    }
    assert.equal(zh.assigned_to, '已指派给 {name}')
  })
})

describe('④ 接入点', () => {
  test('功能列表: 负责人 / 状态 / 优先级 / 完成时间 都是行内快改; 任何行可勾; 批量条; 编号 + 说明首句', () => {
    const src = read('views/admin/Tasks.vue')
    for (const c of ['<QuickAssignee :task="row" />', '<QuickStatus :task="row" />', '<QuickPriority :task="row" />', '<QuickDate :task="row" />']) assert.ok(src.includes(c), c)
    assert.ok(src.includes('<BulkBar v-if="viewMode === \'list\'" :rows="selectedRows"'))
    assert.ok(!src.includes(':selectable="row => row.status === \'DONE\'"'), '不再只能勾生产完成的')
    assert.ok(src.includes('firstSentence(row.description)') && src.includes('titleWithoutNo(row.title, row.docItemNo)'))
  })
  test('看板卡片(全局 + 项目): 头像 / 日期快改在精简模式也显示', () => {
    for (const f of ['views/admin/Tasks.vue', 'views/admin/AdminProjectDetail.vue']) {
      const src = read(f)
      const foot = src.slice(src.indexOf('class="task-foot"') - 20, src.indexOf('class="task-foot"') + 400)
      assert.ok(foot.includes('QuickAssignee') && foot.includes('<QuickDate :task="t" short />'), f)
      assert.ok(!foot.includes('v-if="!boardCompact" class="task-foot"'), `${f} 卡片底栏不再藏在非精简模式里`)
    }
  })
  test('功能弹窗: 负责人 / 完成时间 / 优先级 直接改, 改完通知宿主刷新', () => {
    const src = read('components/admin/TaskDetailDialog.vue')
    for (const c of ['<QuickAssignee :task="task" @changed="onQuickChanged" />', '<QuickPriority :task="task" @changed="onQuickChanged" />', '<QuickDate :task="task"']) assert.ok(src.includes(c), c)
    assert.ok(src.includes("function onQuickChanged() { emit('changed') }"))
  })
  test('规划页: 节点卡 / 列表 / 侧栏 / 分组卡 都能点头像选人、点日期改时间; 跨文档前置只读', () => {
    const node = read('components/admin/roadmap/TaskNode.vue')
    assert.ok(node.includes('<QuickAssignee v-if="quick && !data.external"') && node.includes('<QuickDate v-if="quick && !data.external"'))
    assert.ok(read('components/admin/roadmap/RoadmapView.vue').includes("provide('rmQuick'"))
    assert.ok(read('components/admin/roadmap/RoadmapSidebar.vue').includes('<QuickAssignee v-if="quick && !t.external"'))
    assert.ok(read('components/admin/roadmap/RoadmapDocGroups.vue').includes('<QuickDate :task="n" short'))
    for (const f of ['QuickAssignee.vue', 'QuickDate.vue', 'QuickStatus.vue', 'QuickPriority.vue']) {
      const src = read(`components/admin/quick/${f}`)
      assert.ok(src.includes('nodrag nopan'), `${f}: 路径图里不触发拖动`)
      assert.ok(src.includes('@click.stop'), `${f}: 不冒泡打开卡片 / 行`)
      assert.ok(/@media \(pointer: coarse\)[^}]*min-height: 32px/.test(src), `${f}: 手机上点击区 ≥ 32px`)
    }
  })
  test('文档详情: ADMIN 才有「补齐缺失的描述与验收」, 有二次确认; 草稿显示说明首句与无验收提示', () => {
    const src = read('views/admin/reqdocs/RequirementDocDetail.vue')
    assert.ok(src.includes("me?.role === 'ADMIN'") && src.includes('data-test="rdd-backfill"'))
    assert.ok(src.includes("ElMessageBox.confirm($t('reqdoc.backfill_confirm')"))
    assert.ok(src.includes('data-test="rdd-extract-warning"') && src.includes('data-test="rdd-draft-desc"'))
  })
})

describe('⑤ 接口', () => {
  test('bulk / assignable / backfill 路径与方法', () => {
    const api = read('api/index.js')
    assert.ok(api.includes("bulk: (ids, set) => request('/api/fde/tasks/bulk', { method: 'PATCH'"))
    assert.ok(api.includes("request('/api/fde/tasks/assignable?' + qs)"))
    assert.ok(api.includes("`/api/fde/requirement-docs/${id}/backfill-functions`, { method: 'POST'"))
    const q = read('composables/useQuickEdit.js')
    assert.ok(q.includes("via: 'quick'"), '行内保存带 via=quick(后端审计区分来源)')
  })
})

describe('⑥ 文案', () => {
  test('quick.* 中英键一致; 回填 / 提示文案齐全; 无验收提示与后端同一句', () => {
    const zh = load('zh-CN.json')
    const en = load('en.json')
    assert.deepEqual(Object.keys(zh.quick).sort(), Object.keys(en.quick).sort())
    for (const k of ['backfill_btn', 'backfill_confirm', 'backfill_done', 'backfill_unmatched', 'warn_NO_ACCEPTANCE', 'draft_detail_from']) {
      assert.ok(zh.reqdoc[k] && en.reqdoc[k], k)
    }
    assert.equal(zh.reqdoc.warn_NO_ACCEPTANCE, '本文档没有验收标准列，建议补充')
    assert.equal(zh.reqdoc.backfill_btn, '补齐缺失的描述与验收')
    assert.ok(zh.reqdoc.backfill_confirm.includes('不覆盖'))
    assert.equal(t('quick.assigned_to', { name: 'Wang' }), 'Assigned to Wang')
  })
})
