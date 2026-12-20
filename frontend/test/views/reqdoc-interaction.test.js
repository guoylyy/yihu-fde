// 0.8.1 需求文档每个功能必须包含「交互要求」(前端)
//   ① 纯函数: 422 INTERACTION_REQUIRED → {message, missing}; 草稿缺交互的条目(1 起, 与后端「第 N 条」同口径); 列表「交互待补」判定
//   ② 规范页: 新节「交互要求怎么写」(七要素各一条示例 + 正例 + 反例「点击按钮保存」); 骨架 / Skill / 模板都是六列且后端判 PASS
//   ③ 接线: 详情页草稿行补写 + 422 二次确认(去补写 / 仍然生成) + 已入库「交互待补」灰标; 功能弹窗交互要求区块; 列表 / 看板小标; confirm 带 waiveInteraction
//   ④ 文案中英齐全
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { compileView } from '../helpers/sfc-render.js'
import { interactionFailure, draftInteractionGaps, manualDraft } from '../../src/views/admin/reqdocs/reqDocUtils.js'
import { interactionMissing } from '../../src/utils/taskDocSource.js'
import { WARN_CODES } from '../../src/views/admin/reqdocs/reqDocCheck.js'
import { DOC_TEMPLATE } from '../../src/views/admin/reqdocs/reqDocTemplate.js'
import {
  SPEC_SKELETON, SPEC_SKILL, SPEC_COLUMNS, SPEC_INTERACTION, SPEC_SECTIONS, FALLBACK_RULES
} from '../../src/views/admin/docs/reqDocSpecContent.js'
import { RULES, WARN_CODES as BE_WARN_CODES, contentChecks, decide } from '../../../backend/src/services/reqdocValidation.js'
import { parseFunctions } from '../../../backend/src/services/requirementDocs.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')

describe('① 纯函数', () => {
  test('interactionFailure: 只认 422 INTERACTION_REQUIRED, 带 message + missing', () => {
    const err = Object.assign(new Error('x'), {
      data: { code: 8326, error: 'INTERACTION_REQUIRED', message: '本文档第 2 条功能「扫码录入」缺少交互要求；请补…', data: { missing: [{ index: 2, itemNo: 'F-02', name: '扫码录入' }] } }
    })
    assert.deepEqual(interactionFailure(err), { message: '本文档第 2 条功能「扫码录入」缺少交互要求；请补…', missing: [{ index: 2, itemNo: 'F-02', name: '扫码录入' }] })
    assert.deepEqual(interactionFailure(Object.assign(new Error('x'), { data: { error: 'INTERACTION_REQUIRED' } })), { message: '', missing: [] })
    assert.equal(interactionFailure(Object.assign(new Error('x'), { data: { error: 'DOC_NOT_EDITABLE' } })), null)
    assert.equal(interactionFailure(new Error('网络错误')), null)
  })

  test('draftInteractionGaps: 空白算缺, 序号 1 起; 手工添加的草稿带 interaction:null', () => {
    const drafts = [{ itemNo: 'F-01', name: 'a', interaction: '点开' }, { itemNo: 'F-02', name: 'b', interaction: '  ' }, manualDraft('c')]
    assert.deepEqual(draftInteractionGaps(drafts), [{ index: 2, itemNo: 'F-02', name: 'b' }, { index: 3, itemNo: null, name: 'c' }])
    assert.deepEqual(draftInteractionGaps([]), [])
    assert.equal(manualDraft('x').interaction, null)
  })

  test('interactionMissing: 只有挂了需求文档且没写交互的才提示', () => {
    assert.equal(interactionMissing({ requirementDocId: '5', interactionRequirement: null }), true)
    assert.equal(interactionMissing({ requirementDoc: { id: 5 }, interactionRequirement: ' ' }), true)
    assert.equal(interactionMissing({ requirementDocId: '5', interactionRequirement: '点开弹窗' }), false)
    assert.equal(interactionMissing({ requirementDocId: null, interactionRequirement: null }), false, '手工创建的不提示')
    assert.equal(interactionMissing(null), false)
  })
})

describe('② 规范页 / 模板 / Skill', () => {
  test('新节「交互要求怎么写」在必备结构后; 七要素各一条示例; 1 正例 + 1 反例(只写「点击按钮保存」)', () => {
    assert.equal(SPEC_SECTIONS[2], 'interaction')
    assert.deepEqual(SPEC_INTERACTION.elements.map(e => e.el), ['入口 / 触发', '页面或弹窗形态', '字段与校验', '状态与反馈', '异常与空态', '权限与可见范围', '端（桌面 / 手机）'])
    assert.ok(SPEC_INTERACTION.elements.every(e => e.example.length > 10))
    assert.equal(SPEC_INTERACTION.bad.text, '点击按钮保存。')
    assert.ok(SPEC_INTERACTION.bad.why)
    for (const w of ['点「异常上报」', '必选', '置灰', '成功', '失败', '只有本工段']) assert.ok(SPEC_INTERACTION.good.text.includes(w), w)
  })

  test('骨架 / 在线模板 / 下载模板都是六列, 后端解析出 interaction 且判 PASS(下载模板每行都写了交互)', () => {
    assert.match(SPEC_SKELETON, /\| 编号 \| 功能名称 \| 说明 \| 交互要求 \| 验收标准 \| 优先级 \|/)
    assert.ok(parseFunctions(SPEC_SKELETON).items[0].interaction)
    assert.match(DOC_TEMPLATE, /\| 编号 \| 功能名称 \| 说明 \| 交互要求 \| 验收标准 \| 优先级 \|/)
    const tpl = readFileSync(new URL('../../../backend/public/templates/reqdoc-template.md', import.meta.url), 'utf8')
    assert.match(tpl, /\| 编号 \| 功能名称 \| 说明 \| 交互要求 \| 验收标准 \| 优先级 \|/)
    const r = parseFunctions(tpl)
    assert.equal(r.items.length, 4)
    assert.ok(r.items.every(i => i.interaction && i.interaction.length > 30), '示例的交互要求写得具体')
    assert.equal(decide(contentChecks(tpl)).verdict, 'PASS')
    assert.match(tpl, /谁、在哪点、弹出什么、怎么校验、成功\/失败怎么提示/)
  })

  test('列要求里「交互要求」是必须; Skill 要求每个功能带交互; 兜底规则与后端一致(含 W_NO_INTERACTION)', () => {
    assert.equal(SPEC_COLUMNS.find(c => c.col === '交互要求').need, '必须')
    assert.match(SPEC_SKILL, /交互要求每个功能都必须写/)
    assert.match(SPEC_SKILL, /点击按钮保存/)
    assert.deepEqual(FALLBACK_RULES, RULES)
    assert.deepEqual(WARN_CODES, BE_WARN_CODES)
    assert.ok(WARN_CODES.includes('W_NO_INTERACTION'))
  })
})

describe('③ 接线', () => {
  test('详情页: 草稿行补写 / 缺失红字, 已入库灰标, 422 → 二次确认 → waiveInteraction 重试; 模板能编译', () => {
    const src = read('views/admin/reqdocs/RequirementDocDetail.vue')
    for (const t of ['rdd-draft-ix', 'rdd-draft-ix-missing', 'rdd-fn-ix-pending']) assert.match(src, new RegExp(`data-test="${t}"`), t)
    assert.match(src, /\{ itemNo, name, description, interaction, acceptanceCriteria, priority \}/, 'confirm 带上 interaction')
    assert.match(src, /interactionFailure\(e\)/)
    assert.match(src, /confirmFunctions\(doc\.value\.id, items, \{ waiveInteraction: true \}\)/)
    assert.match(src, /distinguishCancelAndClose: true/)
    compileView('views/admin/reqdocs/RequirementDocDetail.vue')
  })

  test('功能弹窗: 交互要求区块(原文 / 交互待补 + 补写); 列表与看板来源文档旁的小标; 规范页新节', () => {
    const dlg = read('components/admin/TaskDetailDialog.vue')
    for (const t of ['task-interaction', 'task-interaction-text', 'task-interaction-pending', 'task-interaction-edit']) assert.match(dlg, new RegExp(`data-test="${t}"`), t)
    assert.match(dlg, /fde\.tasks\.update\(task\.value\.id, \{ interactionRequirement: value \}\)/)
    compileView('components/admin/TaskDetailDialog.vue')
    const list = read('views/admin/Tasks.vue')
    assert.equal((list.match(/data-test="row-ix-missing"/g) || []).length, 2, '两张表都有')
    assert.match(list, /data-test="card-ix-missing"/)
    compileView('views/admin/Tasks.vue')
    const spec = read('views/admin/docs/ReqDocSpec.vue')
    for (const t of ['spec-section-interaction', 'spec-ix-elements', 'spec-ix-good', 'spec-ix-bad']) assert.match(spec, new RegExp(`data-test="${t}"`), t)
    compileView('views/admin/docs/ReqDocSpec.vue')
    const api = read('api/index.js')
    assert.match(api, /confirmFunctions: \(id, items, opts = \{\}\)/)
  })
})

describe('④ 文案', () => {
  test('中英都有; 关键中文与后端口径一致', () => {
    const keys = {
      taskDetailDialog: ['interaction', 'interaction_fill', 'interaction_waived_hint', 'interaction_legacy_hint', 'interaction_prompt', 'interaction_ph', 'interaction_required', 'interaction_saved'],
      tasks: ['interaction_pending', 'interaction_pending_waived', 'interaction_pending_hint'],
      reqdoc: ['warn_NO_INTERACTION', 'ix_short', 'ix_missing_fill', 'ix_title', 'ix_prompt', 'ix_ph', 'ix_required_input', 'ix_required_title', 'ix_missing_item', 'ix_missing_more', 'ix_waive_explain', 'ix_waive_btn', 'ix_go_fill', 'ix_waived_done'],
      reqdocSpec: ['interaction_lead', 'ix_element', 'ix_example', 'ix_good', 'ix_bad', 'ix_bad_why']
    }
    for (const [sec, ks] of Object.entries(keys)) for (const k of ks) assert.ok(zh[sec]?.[k] && en[sec]?.[k], `${sec}.${k}`)
    assert.ok(zh.reqdocSpec.sec.interaction && en.reqdocSpec.sec.interaction)
    assert.equal(zh.tasks.interaction_pending, '交互待补')
    assert.equal(zh.reqdoc.ix_waive_btn, '仍然生成（标交互待补）')
    // vue-i18n: 不能有裸 @ / | (会被当成链接 / 复数)
    for (const [sec, ks] of Object.entries(keys)) for (const k of ks) assert.ok(!/[@|]/.test(zh[sec][k] + en[sec][k]), `${sec}.${k}`)
  })
})
