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
