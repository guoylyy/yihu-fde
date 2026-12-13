// 0.7.0 P1-b2 全站标签的单一来源: 术语(任务→功能 / 子任务→实现细节 / 里程碑→需求文档)与功能(task)状态文案。
//
// 术语: 词本身只在 locales 的 `term.*` 里写一次, 其余文案用 vue-i18n 链接消息引用, 例如
//   "edit_task": "编辑@:{'term.feature'}"
// 中文紧跟汉字时必须用 @:{'key'} 花括号写法(裸 @:key 会把后面的汉字吞进 key)。
// 改叫法只改 term.*, 不用全文搜。脚本里要单独显示一个词时用 termLabel('feature')。
//
// 功能状态: TODO 是新建功能的初始状态, 显示「待开始」(以前叫「收件箱」)。各页面一律走 taskStatusLabel,
// 不要再在页面里自建 { TODO: ..., QUEUED: ... } 映射表。
import { $t } from '../i18n/index.js'

/** 术语 key(值见 locales term.*); en 区分单复数 / 首字母大小写, zh 同一个词 */
export const TERM_KEYS = {
  feature: 'term.feature',
  features: 'term.features',
  Feature: 'term.Feature',
  Features: 'term.Features',
  impl_detail: 'term.impl_detail',
  impl_details: 'term.impl_details',
  Impl_detail: 'term.Impl_detail',
  Impl_details: 'term.Impl_details',
  reqdoc: 'term.reqdoc',
  reqdocs: 'term.reqdocs',
  Reqdoc: 'term.Reqdoc',
  Reqdocs: 'term.Reqdocs'
}
export const termLabel = name => (TERM_KEYS[name] ? $t(TERM_KEYS[name]) : name)

/** 功能(task)状态主线 + 旧状态; 下拉 / 看板泳道用 TASK_STATUSES */
export const TASK_STATUSES = ['TODO', 'QUEUED', 'IN_PROGRESS', 'DONE', 'VERIFIED']
export const TASK_STATUS_KEYS = {
  TODO: 'labels.task_status.TODO',
  QUEUED: 'labels.task_status.QUEUED',
  IN_PROGRESS: 'labels.task_status.IN_PROGRESS',
  DONE: 'labels.task_status.DONE',
  VERIFIED: 'labels.task_status.VERIFIED',
  REWORK: 'labels.task_status.REWORK',
  BLOCKED: 'labels.task_status.BLOCKED',
  CANCELLED: 'labels.task_status.CANCELLED'
}
/** 状态 → 文案; 未知状态原样返回, 空值给 — */
export function taskStatusLabel(s) {
  if (!s) return '—'
  return TASK_STATUS_KEYS[s] ? $t(TASK_STATUS_KEYS[s]) : s
}

/** 0.7.0 P1-c 看板泳道: 阻塞(BLOCKED)不单开一列, 放「进行中」并在卡片上标红; 其余按自身状态 */
export const boardLaneOf = s => (s === 'BLOCKED' ? 'IN_PROGRESS' : s)
