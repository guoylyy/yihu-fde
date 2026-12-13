// 0.7.7 需求文档「移除 / 作废」前端
//   ① 纯函数: 行操作按状态选按钮 / 作废表单校验 / 影响条数文案 / 列表筛选(已作废默认隐藏、已删除单独筛) / 功能侧「来源文档已作废」
//   ② 页面接线: 列表行操作 + 二次确认 + 作废弹窗; 详情红条 / 黄条 / 审批按钮 / 作废后只读; 功能卡片与详情灰标; 规划页「显示已作废」
//   ③ 文案中英齐全, reqdoc 段不用 @ 链接
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { compileView, t } from '../helpers/sfc-render.js'
import {
  rowAction, validateVoidForm, voidImpact, filterDocs, docActions, statusKey, statusTag, ACTION_DOT, LIST_STATUS_OPTIONS, VOID_HANDLES
} from '../../src/views/admin/reqdocs/reqDocUtils.js'
import { voidedSource, docBadge } from '../../src/utils/taskDocSource.js'
import { sortRailDocs } from '../../src/utils/planByDoc.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))

describe('① 纯函数', () => {
  test('rowAction: 草稿/已驳回=删除, 审批中=撤回(仅提交人), 已批准=申请作废 / 作废审批中, 已删除=恢复(仅能恢复的人)', () => {
    const v = (o = {}) => ({ canDelete: false, canRequestVoid: false, canRestore: false, ...o })
    assert.equal(rowAction({ status: 'DRAFT', viewer: v({ canDelete: true }) }), 'delete')
    assert.equal(rowAction({ status: 'REJECTED', viewer: v({ canDelete: true }) }), 'delete')
    assert.equal(rowAction({ status: 'DRAFT', viewer: v() }), null, '别人的草稿不给删')
    assert.equal(rowAction({ status: 'PENDING_REVIEW', submittedBy: '5', viewer: v() }, { userId: 5 }), 'revoke')
    assert.equal(rowAction({ status: 'PENDING_REVIEW', submittedBy: '5', viewer: v() }, { userId: 6 }), null)
    assert.equal(rowAction({ status: 'APPROVED', viewer: v({ canRequestVoid: true }) }), 'void')
    assert.equal(rowAction({ status: 'APPROVED', viewer: v() }), null, '工程师看不到申请作废')
    assert.equal(rowAction({ status: 'APPROVED', voidRequest: { id: 1 }, viewer: v({ canRequestVoid: true }) }), 'void_pending')
    assert.equal(rowAction({ status: 'DRAFT', deleted: true, viewer: v({ canRestore: true }) }), 'restore')
    assert.equal(rowAction({ status: 'DRAFT', deleted: true, viewer: v() }), null)
    assert.equal(rowAction({ status: 'VOIDED', viewer: v() }), null)
    assert.equal(rowAction({ status: 'LEGACY', viewer: v({ canDelete: true }) }), null)
    assert.equal(rowAction(null), null)
  })

  test('validateVoidForm: 原因 ≥5 字(去空格), 处理方式二选一', () => {
    assert.deepEqual(validateVoidForm({ reason: '客户取消了', handleFunctions: 'DETACH' }), {})
    assert.deepEqual(validateVoidForm({ reason: '  不要了  ', handleFunctions: 'ARCHIVE' }), { reason: 'reqdoc.void_err_reason' })
    assert.deepEqual(validateVoidForm({ reason: '客户取消了', handleFunctions: '' }), { handleFunctions: 'reqdoc.void_err_handle' })
    assert.deepEqual(Object.keys(validateVoidForm({})).sort(), ['handleFunctions', 'reason'])
    assert.deepEqual(VOID_HANDLES, ['DETACH', 'ARCHIVE'])
  })

  test('voidImpact: 「该文档下 3 个功能将被解除绑定 / 一并归档」; 0 个说明不影响', () => {
    assert.deepEqual(voidImpact('DETACH', 3), { key: 'reqdoc.void_impact_detach', params: { n: 3 } })
    assert.deepEqual(voidImpact('ARCHIVE', 2), { key: 'reqdoc.void_impact_archive', params: { n: 2 } })
    assert.equal(voidImpact('DETACH', 0).key, 'reqdoc.void_impact_none')
    const zh = load('zh-CN.json').reqdoc
    assert.equal(zh.void_impact_detach.replace('{n}', 3), '该文档下 3 个功能将被解除绑定')
    assert.equal(zh.void_impact_archive.replace('{n}', 2), '该文档下 2 个功能将一并归档')
    assert.equal(t('reqdoc.void_impact_detach', { n: 3 }), '3 item(s) under this document will be unlinked', '插值能编译')
  })

  test('filterDocs: 已作废默认隐藏(开关 / 选 VOIDED 才出现); 已删除只在「已删除」里', () => {
    const rows = [
      { id: 1, status: 'DRAFT', title: 'a' },
      { id: 2, status: 'VOIDED', title: 'b' },
      { id: 3, status: 'DRAFT', title: 'c', deleted: true },
      { id: 4, status: 'APPROVED', title: 'd' }
    ]
    const ids = f => filterDocs(rows, f).map(r => r.id)
    assert.deepEqual(ids({}), [1, 4])
    assert.deepEqual(ids({ showVoided: true }), [1, 2, 4])
    assert.deepEqual(ids({ status: 'VOIDED' }), [2])
    assert.deepEqual(ids({ status: 'DELETED' }), [3])
    assert.deepEqual(ids({ status: 'DRAFT' }), [1], '草稿筛选不含已删除的草稿')
    assert.ok(LIST_STATUS_OPTIONS.includes('VOIDED') && LIST_STATUS_OPTIONS.includes('DELETED'))
  })

  test('状态 / 轨迹: VOIDED 红色徽标, VOID_* 轨迹圆点; 已作废的文档没有编辑 / 拆解 / 排序入口', () => {
    assert.equal(statusKey('VOIDED'), 'reqdoc.status.VOIDED')
    assert.equal(statusTag('VOIDED'), 'danger')
    assert.equal(ACTION_DOT.VOID_SUBMIT, 'warning')
    assert.equal(ACTION_DOT.VOID_APPROVE, 'danger')
    assert.equal(ACTION_DOT.VOID_REJECT, 'info')
    const a = docActions({ status: 'VOIDED', createdBy: 1, submittedBy: 1, functionCount: 0 }, { userId: 1, role: 'ADMIN', can: () => true })
    for (const k of ['edit', 'submit', 'approve', 'reject', 'revoke', 'extract', 'editLocked', 'arrange']) assert.equal(a[k], false, k)
    assert.deepEqual(docBadge('VOIDED'), { key: 'tasks.doc_badge.voided', cls: 'doc-badge--voided' })
    const sorted = sortRailDocs([{ id: '1', status: 'VOIDED' }, { id: '2', status: 'DRAFT' }, { id: '3', status: 'APPROVED' }]).map(d => d.id)
    assert.deepEqual(sorted, ['3', '2', '1'], '规划左侧已作废垫底')
  })

  test('voidedSource: 只有解除绑定且来源已作废的功能才有灰标, 带原文档号', () => {
    assert.deepEqual(voidedSource({ fromVoidedDoc: true, requirementDoc: null, detachedDoc: { id: '9', docNo: 'RD-0003', title: '一期' } }), { docId: '9', docNo: 'RD-0003', title: '一期' })
    assert.deepEqual(voidedSource({ fromVoidedDoc: true }), { docId: null, docNo: null, title: null })
    assert.equal(voidedSource({ fromVoidedDoc: false, detachedDoc: { id: '9' } }), null, '删除草稿解绑的不算作废')
    assert.equal(voidedSource({ fromVoidedDoc: true, requirementDoc: { id: '1' } }), null)
    assert.equal(voidedSource(null), null)
  })
})

describe('② 页面接线', () => {
  test('列表: 状态筛选含「已作废 / 已删除」+ 显示已作废开关; 一次取全; 行操作四种按钮 + 作废弹窗', () => {
    const src = read('views/admin/reqdocs/RequirementDocs.vue')
    assert.match(src, /v-for="s in LIST_STATUS_OPTIONS"/)
    assert.match(src, /data-test="rd-show-voided"/)
    assert.match(src, /fde\.requirementDocs\.list\(\{ projectId: pid, includeVoided: '1', includeDeleted: '1' \}\)/)
    for (const k of ['rd-row-delete', 'rd-row-revoke', 'rd-row-void', 'rd-row-restore']) assert.equal(src.split(`data-test="${k}"`).length - 1, 2, `${k} 桌面 + 手机各一个`)
    assert.match(src, /<VoidRequestDialog v-model="voidDlg\.open" :doc="voidDlg\.row" :function-count="voidDlg\.row\?\.functionCount \|\| 0"/)
    assert.match(src, /if \(!\(await confirmDeleteDoc\(row\)\)\) return/)
    assert.equal(typeof compileView('views/admin/reqdocs/RequirementDocs.vue'), 'function')
  })

  test('删除二次确认写清「文档与已拆解的功能都不会被删除，功能会转为手工创建」', () => {
    assert.match(read('views/admin/reqdocs/reqDocRemove.js'), /reqdoc\.delete_confirm_keep/)
    assert.equal(load('zh-CN.json').reqdoc.delete_confirm_keep, '文档与已拆解的功能都不会被删除，功能会转为手工创建。')
  })

  test('作废弹窗: 原因 + 处理方式单选 + 影响条数, 手机全屏', () => {
    const src = read('views/admin/reqdocs/VoidRequestDialog.vue')
    assert.match(src, /data-test="rd-void-reason"/)
    assert.match(src, /v-for="h in VOID_HANDLES"/)
    assert.match(src, /data-test="rd-void-impact"/)
    assert.match(src, /:fullscreen="isMobile"/)
    assert.match(src, /fde\.requirementDocs\.requestVoid\(props\.doc\.id, \{ reason: form\.reason\.trim\(\), handleFunctions: form\.handleFunctions \}\)/)
    assert.equal(typeof compileView('views/admin/reqdocs/VoidRequestDialog.vue'), 'function')
  })

  test('详情: 已作废红条 / 作废审批黄条 + 批 / 驳; 删除与申请作废按钮按后端 viewer; 作废后不能评论', () => {
    const src = read('views/admin/reqdocs/RequirementDocDetail.vue')
    assert.match(src, /v-if="doc\.voided" class="rdd-void-bar"/)
    assert.match(src, /v-else-if="doc\.voidRequest" class="rdd-voidreq-bar"/)
    assert.match(src, /v-if="doc\.viewer\?\.canDecideVoid"/)
    assert.match(src, /doc\.viewer\.selfDecideVoid \? \$t\('reqdoc\.btn_void_approve_self'\)/)
    assert.match(src, /v-if="doc\.viewer\?\.canDelete"/)
    assert.match(src, /v-if="doc\.viewer\?\.canRequestVoid"/)
    assert.match(src, /v-if="doc\.voided" class="rdd-empty-tab" data-test="rdd-comment-voided"/)
    assert.match(src, /if \(doc\.value\?\.voided\) \{ selBtn\.value = null; return \}/)
    assert.match(src, /fde\.requirementDocs\.approveVoid\(doc\.value\.id, vr\.id, comment\.trim\(\)\)/)
    assert.match(src, /fde\.requirementDocs\.rejectVoid\(doc\.value\.id, vr\.id, comment\.trim\(\)\)/)
    assert.equal(typeof compileView('views/admin/reqdocs/RequirementDocDetail.vue'), 'function')
  })

  test('功能侧: 看板卡片 / 列表 / 项目看板 / 功能详情 都有「来源文档已作废」灰标', () => {
    const tasks = read('views/admin/Tasks.vue')
    assert.equal(tasks.split('data-test="row-voided-src"').length - 1, 2)
    assert.match(tasks, /data-test="card-voided-src"/)
    assert.match(read('views/admin/AdminProjectDetail.vue'), /data-test="pd-card-voided-src"/)
    const dlg = read('components/admin/TaskDetailDialog.vue')
    assert.match(dlg, /data-test="task-voided-src"/)
    assert.match(dlg, /data-test="task-voided-docno"/)
    for (const f of ['views/admin/Tasks.vue', 'components/admin/TaskDetailDialog.vue']) assert.equal(typeof compileView(f), 'function', f)
  })

  test('规划页: 左侧默认不列已作废, 「显示已作废」开关 → includeVoided', () => {
    const view = read('components/admin/roadmap/RoadmapView.vue')
    assert.match(view, /v-model:show-voided="showVoided"/)
    assert.match(view, /loadDocFilters\(\{ projectId: props\.projectId, includeVoided: showVoided\.value \}\)/)
    assert.match(read('components/admin/roadmap/RoadmapDocRail.vue'), /data-test="rm-docrail-show-voided"/)
    assert.match(read('composables/useDocFilters.js'), /if \(includeVoided\) params\.includeVoided = '1'/)
    assert.match(read('api/index.js'), /remove: \(id\) => request\(`\/api\/fde\/requirement-docs\/\$\{id\}`, \{ method: 'DELETE' \}\)/)
  })
})

describe('③ 文案', () => {
  test('中英齐全, reqdoc 段不用 @ 链接', () => {
    const zh = load('zh-CN.json')
    const en = load('en.json')
    const keys = ['status_deleted', 'show_voided', 'btn_delete', 'btn_void', 'btn_restore', 'void_title', 'void_reason', 'void_impact_detach', 'void_impact_archive', 'voided_label', 'void_pending_label', 'delete_confirm_keep']
    for (const k of keys) {
      for (const [n, l] of [['zh', zh], ['en', en]]) {
        assert.ok(typeof l.reqdoc[k] === 'string' && l.reqdoc[k].length, `${n} reqdoc.${k}`)
        assert.doesNotMatch(l.reqdoc[k], /@/, `${n} reqdoc.${k}`)
      }
    }
    for (const l of [zh, en]) {
      assert.ok(l.reqdoc.status.VOIDED)
      for (const a of ['VOID_SUBMIT', 'VOID_APPROVE', 'VOID_REJECT']) assert.ok(l.reqdoc.action[a], a)
      for (const h of ['DETACH', 'ARCHIVE']) assert.ok(l.reqdoc.void_handle_opt[h] && l.reqdoc.void_handle_desc[h] && l.reqdoc.voided_handle[h], h)
      assert.ok(l.tasks.voided_source)
      assert.ok(l.roadmapDocRail.show_voided)
    }
    assert.equal(zh.reqdoc.status.VOIDED, '已作废')
    assert.equal(zh.tasks.voided_source, '来源文档已作废')
  })
})
