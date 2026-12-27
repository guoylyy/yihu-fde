// 0.7.0 P1-b2 全站标签单一来源: 功能状态 TODO 显示「待开始」(不再是「收件箱」); 各页面不再自建状态映射表
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { i18n } from '../../src/i18n/index.js'
import { taskStatusLabel, TASK_STATUSES, TASK_STATUS_KEYS, TERM_KEYS } from '../../src/utils/labels.js'

const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const SRC = new URL('../../src/', import.meta.url).pathname
const walk = d => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p] })

test('功能状态: TODO = 待开始 / To do; 未知状态原样; 空值 —', () => {
  const zh = load('zh-CN.json')
  const en = load('en.json')
  assert.equal(zh.labels.task_status.TODO, '待开始')
  assert.equal(en.labels.task_status.TODO, 'To do')
  for (const s of Object.keys(TASK_STATUS_KEYS)) {
    assert.ok(zh.labels.task_status[s] && en.labels.task_status[s], `缺 ${s}`)
  }
  assert.deepEqual(TASK_STATUSES, ['TODO', 'QUEUED', 'IN_PROGRESS', 'DONE', 'VERIFIED'])
  assert.equal(taskStatusLabel('WHATEVER'), 'WHATEVER')
  assert.equal(taskStatusLabel(null), '—')
  const prev = i18n.global.locale.value
  i18n.global.locale.value = 'zh-CN'
  try {
    assert.equal(taskStatusLabel('TODO'), '待开始')
    assert.equal(taskStatusLabel('QUEUED'), '等候生产')
  } finally { i18n.global.locale.value = prev }
})

test('全站不再有「收件箱」状态文案, 页面不再自建 { TODO: ... } 状态映射', () => {
  assert.equal(load('zh-CN.json').common.inbox, undefined)
  for (const f of walk(SRC).filter(p => /\.(vue|js)$/.test(p))) {
    const src = readFileSync(f, 'utf8')
    assert.doesNotMatch(src, /common\.inbox/, f)
    assert.doesNotMatch(src, /TODO: \$t\(/, `${f} 自建了功能状态映射, 改用 utils/labels.js 的 taskStatusLabel`)
  }
})

test('术语 key 中英都有', () => {
  const zh = load('zh-CN.json')
  const en = load('en.json')
  for (const k of Object.values(TERM_KEYS)) {
    const [ns, name] = k.split('.')
    assert.ok(zh[ns][name] && en[ns][name], k)
  }
  assert.equal(zh.term.feature, '功能')
  assert.equal(zh.term.impl_detail, '实现细节')
  assert.equal(zh.term.reqdoc, '需求文档')
})

// ---------------- 术语清理: locales 里不再有字面「任务 / 子任务 / 里程碑」(task / milestone), 一律走 term.* ----------------
const flat = (o, pre = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${pre}${k}.`) : [[`${pre}${k}`, v]]))
// 允许: OKR 的「里程碑型 KR」是另一个概念(0.8.9 okr27 同一类型下拉); 「已并入需求文档」提示本身要提旧名字
const ALLOW = /^(okr\.|okr27\.|term\.|projectDetail\.ms_merged_)/

test('术语: zh 没有字面「任务 / 子任务 / 里程碑」, en 没有 task / subtask / milestone(okr 与并入提示除外)', () => {
  const zhLeft = flat(load('zh-CN.json')).filter(([k, v]) => !ALLOW.test(k) && /任务|里程碑/.test(v))
  assert.deepEqual(zhLeft, [])
  const enLeft = flat(load('en.json')).filter(([k, v]) => !ALLOW.test(k) && /\b(sub)?tasks?\b(?!\.js)|\bmilestones?\b/i.test(v))
  assert.deepEqual(enLeft, [])
})

test('术语: 链接消息全部能编译, 渲染结果是新叫法、不残留 @: / term.', () => {
  const zh = load('zh-CN.json')
  const prev = i18n.global.locale.value
  const params = { p0: 1, p1: 2, p2: 3, p3: 4, p4: 5, n: 1, name: 'x', v: 1, s: 'x', no: 'x', c: 1, u: 1, d: 1, time: 't' }
  try {
    for (const loc of ['zh-CN', 'en']) {
      i18n.global.locale.value = loc
      for (const [k] of flat(zh)) {
        const out = i18n.global.t(k, params)
        assert.doesNotMatch(out, /@:|term\./, `${loc} ${k} → ${out}`)
      }
    }
    i18n.global.locale.value = 'zh-CN'
    assert.equal(i18n.global.t('common.subtasks'), '实现细节')
    assert.equal(i18n.global.t('projectDetail.task_board_2'), '功能看板')
    assert.equal(i18n.global.t('common.milestone'), '所属需求文档')
    i18n.global.locale.value = 'en'
    assert.equal(i18n.global.t('common.tasks'), 'Features')
    assert.equal(i18n.global.t('common.subtasks'), 'Implementation details')
    assert.equal(i18n.global.t('common.no_milestones'), 'No requirement docs')
  } finally { i18n.global.locale.value = prev }
})
