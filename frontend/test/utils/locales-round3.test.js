import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

// 0.5.0 R3 新增文案中英两份 key 必须一致, 免得切到英文冒出 key 名
const load = (f) => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')
const keys = (o, pre = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${pre}${k}.`) : [`${pre}${k}`])).sort()

for (const section of ['nav', 'today', 'team', 'experience', 'conversations']) {
  test(`locale 段 ${section} 中英 key 一致`, () => {
    assert.ok(zh[section] && en[section], section)
    assert.deepEqual(keys(zh[section]), keys(en[section]))
  })
}

test('任务实际工时 / 工时页提示文案两种语言都有', () => {
  for (const k of ['tasks.actual_hours', 'tasks.show_actual_hours', 'taskDetailDialog.timesheet_history', 'timesheets.intro']) {
    const [a, b] = k.split('.')
    assert.ok(zh[a][b] && en[a][b], k)
  }
  // 0.7.1 工时放回菜单: 页顶是中性说明「我的报工…」, 不再说「此处仅查看历史」(0.7.0 的 legacy_banner 已删)
  assert.equal(zh.timesheets.intro, "我的报工：按周查看自己填报的工时；单条工时也可以在@:{'term.feature'}详情里填")
  assert.match(en.timesheets.intro, /^My hours: .*@:\{'term\.feature'\} details\.$/)
  assert.equal(zh.timesheets.legacy_banner, undefined)
  assert.equal(en.timesheets.legacy_banner, undefined)
})
