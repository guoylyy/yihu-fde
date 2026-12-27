// 用真实 SFC 模板 + 手给的 setup 状态做 SSR 渲染(不跑 <script setup>, 不发请求)。
// Element Plus 组件换成透传 div, 只看模板把数据画成了什么字。
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import * as Vue from 'vue'
import { renderToString } from '@vue/server-renderer'
import { parse, compileTemplate } from '@vue/compiler-sfc'
import { i18n } from '../../src/i18n/index.js'
import { selfCell } from '../../src/views/okr/okrClose.js'
import { editButtonState, showCard } from '../../src/views/okr/okr27Review.js'
import { PAGE_SCOPES, defaultMonth } from '../../src/views/okr/okr27P1b.js'
import { yearTemplateContent, weekTemplateContent, mobileCard, sheetKrOptions, QUICK_HOURS } from '../../src/views/okr/okr27P2.js'

export function compileView(relPath) {
  const file = new URL(`../../src/${relPath}`, import.meta.url)
  const { descriptor } = parse(readFileSync(file, 'utf8'))
  const result = compileTemplate({ source: descriptor.template.content, filename: relPath, id: 'test-' + relPath.replace(/\W/g, '') })
  assert.deepEqual(result.errors, [])
  const code = result.code.replace(/import \{([^}]+)\} from "vue"/g, (_, imports) =>
    `const {${imports.replace(/\s+as\s+/g, ':')}} = Vue`)
    .replace('export function render', 'return function render')
  return new Function('Vue', code)(Vue)
}

const passthrough = { setup: (_, { slots }) => () => Vue.h('div', slots.default?.()) }
const STUBS = ['el-input', 'el-button', 'el-tag', 'el-progress', 'el-avatar', 'el-skeleton', 'el-empty', 'el-tooltip',
  'el-dialog', 'el-radio-group', 'el-radio-button', 'el-select', 'el-option', 'el-form', 'el-form-item', 'el-icon',
  'LoadError', 'router-link', 'TaskDetailDialog', 'el-date-picker', 'el-checkbox', 'el-switch', 'Okr27CopyLastDialog', 'Okr27SuggestPanel',
  'Okr27SettlementCard', 'Okr27PlanAuditDrawer', 'Okr27KrNoteDialog', 'Okr27KrReviewDialog', 'Okr27ChangeReasonDialog',
  // 0.8.15 P1-b
  'el-drawer', 'el-radio', 'Okr27RiskBar', 'Okr27ExportButton', 'Okr27TeamRisk', 'Okr27AlignSelect', 'Okr27AlignGoalDialog',
  // 0.8.16 P2
  'Okr27TemplateDialog', 'el-input-number']

// OKR 前端第五批(导出 / 连续未达成)在 MyOkr / TeamOkr / O 卡里加的 setup 名字: 给「什么都没有」的缺省值,
// 老用例手给的 state 不用逐个补; 新用例自己传值覆盖(决策 / 团队风险面板 / 项目导出已在精简第二轮下线)
export const FE5_DEFAULTS = {
  exportMenu: [], riskBars: [], riskMap: new Map(), streakOf: () => null, flashId: '', lookRisk() {}
}

// 0.6.2 二级确认 / 变更申请 / 修改记录在 MyOkr / TeamOkr 里加的 setup 名字: 缺省「没有确认区、没锁、没有待批」
export const CONFIRM_DEFAULTS = {
  cfBar: null, changeMode: false, locked: false, showChangeBtn: false, showAuditBtn: false, auditOpen: false,
  confirmOwner() {}, confirmManager() {}, cancelChange() {}, startChange() {}, cancelEdit() {}, onEditorSubmit() {},
  counts: { toConfirm: [], pending: [] }, cellOf: () => ({ kind: 'none' }), cfBusy: '', toConfirmOpen: false, changesOpen: false,
  confirmRow() {}, onDecided() {},
  // 0.6.6 管理员待审批入口: 团队页点周次; 我的 OKR 蓝条 / 弹窗。缺省「不是管理员、没有待批」
  gotoWeek() {}, isAdmin: false, adminPending: [], adminChangesOpen: false, onAdminDecided() {}, adminGotoWeek() {}
}

// 0.6.3 完成本周弹窗 / 未交自评 / 归档提示条在面板与团队页里加的 setup 名字: 缺省「弹窗没开、没人没交自评、没有提示条」
export const CLOSE_DEFAULTS = {
  closeDlg: { open: false, phase: 'confirm', missing: [], pendingSelf: [], unscored: 0 }, openClose() {},
  closedNotice: '', hideNotice() {}, pendingSelf: [], pendingSelfOpen: false, wst: null, wstRef: null, selfCell
}

// 0.6.5 数量上限: MyOkr 读一次传给编辑器 / 弹窗; 编辑器的 props 与「O 满了」。缺省 = 回退值 3 / 10、没满
export const LIMIT_DEFAULTS = {
  limits: { maxObjectives: 3, maxKrsPerObjective: 10, defaults: { maxObjectives: 3, maxKrsPerObjective: 10 }, ranges: { maxObjectives: [1, 10], maxKrsPerObjective: [1, 20] } },
  maxObjectives: 3, maxKrs: 10, objectivesFull: false
}

// 0.7.6 需求文档详情的功能弹窗: 缺省「没打开」
export const FN_DIALOG_DEFAULTS = { fnDialog: { open: false, id: null }, openFunction() {}, onFunctionChanged() {} }

// 0.8.6 需求文档时间跨度: 详情头部一行 + 改时间弹窗; 列表「时间跨度」一格。缺省「未填、没打开」
export const TIMELINE_DEFAULTS = {
  tl: { proposedAt: null, startedAt: null, launchAt: null, filled: false, spanDays: null, phase: 'UNSET', overdueDays: 0 },
  tlBadge: null, timelineOpen: false,
  spanOf: () => ({ filled: false, key: 'reqdocTime.unset', params: {} }), overdueOf: () => null, spanTitle: () => ''
}

// 0.8.13 复制上周 / 下周建议 / 团队入口在「我的本周」与编辑抽屉里加的 setup 名字: 缺省「上周没有规划、弹窗没开、没从团队页来」
export const OKR27_B2_DEFAULTS = {
  route: { query: {} }, autoCopy: false, openEditor() {}, copyState: { disabled: true, fromWeek: null }, copyOpen: false, onCarry() {}, formTargets: () => []
}

// 0.8.14 P1-a 复核 / 备注 / 修改记录 / 结算卡在「我的本周」、树、团队页、编辑抽屉里加的 setup 名字: 缺省「弹窗都没开」
export const OKR27_P1A_DEFAULTS = {
  editButtonState, showCard, auditOpen: false,
  noteOpen: false, reviewOpen: false, actKr: null, openNote() {}, openReview() {},
  cardOpen: false, cardRow: null, cardWeek: '', openCard() {},
  changeOpen: false, changeDiff: [], changeBusy: false, onChangeConfirm() {}
}

// 0.8.15 P1-b 风险条 / 导出 / 对齐在「我的本周」、团队页、树里加的 setup 名字
export const OKR27_P1B_DEFAULTS = { riskKey: 0, PAGE_SCOPES, defaultMonth }

// 0.8.16 P2 价值列 / 模板 / 手机卡片在树、团队页、编辑抽屉、目标抽屉里加的 setup 名字: 缺省「没有价值、弹窗没开」
export const OKR27_P2_DEFAULTS = {
  valueData: null, valueSum: null, valueRows: {}, showValue: false, tplOpen: false, onTemplate() {},
  yearTemplateContent, weekTemplateContent, mobileCard, sheetKrOptions, QUICK_HOURS,
  sheetOpen: false, sheetIndex: -1, sheetItem: null, openSheet() {}, setHours() {}, setKr() {}, sheetMove() {}, sheetRemove() {}
}

/** 渲染; el-table 把 data 逐行喂给列的默认插槽, 列头插槽也渲染(看 tooltip 文案) */
export async function renderView(render, state, extra = {}) {
  const app = Vue.createSSRApp({ render, setup: () => ({ ...FE5_DEFAULTS, ...CONFIRM_DEFAULTS, ...CLOSE_DEFAULTS, ...LIMIT_DEFAULTS, ...FN_DIALOG_DEFAULTS, ...TIMELINE_DEFAULTS, ...OKR27_B2_DEFAULTS, ...OKR27_P1A_DEFAULTS, ...OKR27_P1B_DEFAULTS, ...OKR27_P2_DEFAULTS, ...state }) })
  app.use(i18n) // 测试环境语言为 en(Node 没有中文浏览器语言)
  for (const name of STUBS) app.component(name, passthrough)
  // extra: { 组件名: 组件 | true(透传 div) }, 给页面里自带的子组件(如 OkrWeekBar)用
  for (const [name, comp] of Object.entries(extra)) app.component(name, comp === true ? passthrough : comp)
  app.component('el-table', { props: ['data'], setup(props, { slots }) { Vue.provide('rows', props.data); return () => Vue.h('div', slots.default?.()) } })
  app.component('el-table-column', {
    props: ['label', 'prop'],
    setup(props, { slots }) {
      const rows = Vue.inject('rows')
      return () => Vue.h('div', [slots.header ? slots.header() : props.label,
        ...rows.map(row => slots.default ? slots.default({ row }) : String(row[props.prop] ?? ''))])
    }
  })
  app.directive('loading', { getSSRProps: () => ({}) })
  return renderToString(app)
}

export const t = (key, args) => i18n.global.t(key, args)
