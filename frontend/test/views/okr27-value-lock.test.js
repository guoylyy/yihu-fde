// 0.8.17 交付价值月结快照(前端): 已结算月带锁 +「按 B 口径 · 02-05 快照」、拼段公式、设置页「已结算月」列表 + ADMIN 重算(写审计)
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { h } from 'vue'
import { compileView, renderView } from '../helpers/sfc-render.js'
import { valueCell, valueFormula, valueLock } from '../../src/views/okr/okr27P2.js'
import { i18n } from '../../src/i18n/index.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')
const zt = (k, a = {}) => k.split('.').reduce((o, x) => o?.[x], zh).replace(/\{(\w+)\}/g, (_, n) => String(a[n]))
const t = (k, a) => i18n.global.t(k, a)

// 1 月已结算(B, 上海 2027-02-05 02:00 快照)
const JAN = { method: 'B', hours: 6, projects: 1, features: 1, amount: 60000, missing: null, partial: false, missingProjects: [], formula: { method: 'B', parts: [] }, locked: { key: '2027-01', method: 'B', settledAt: '2027-02-04T18:00:00.000Z', source: 'SETTLE' } }
// 全年 = 1 月快照(B)+ 其余实时(A)
const YEAR = {
  method: 'A', hours: 8, projects: 1, features: 1, amount: 60200, missing: null, partial: false, missingProjects: [],
  formula: { method: 'A', composed: true, parts: [
    { key: '2027-01', method: 'B', locked: true, settledAt: '2027-02-04T18:00:00.000Z', hours: 6, amount: 60000 },
    { key: 'LIVE', method: 'A', locked: false, settledAt: null, hours: 2, amount: 200 }
  ] },
  lockedParts: [{ key: '2027-01', method: 'B', settledAt: '2027-02-04T18:00:00.000Z', source: 'SETTLE' }]
}

describe('0.8.17 价值月结快照 · 纯函数', () => {
  test('已结算月: 锁 +「按 B 口径 · 02-05 快照」(上海日期); 重算过的写「重算」', () => {
    assert.deepEqual(valueLock(JAN, zt), { part: false, text: '按 B 口径 · 02-05 快照' })
    assert.equal(valueLock({ ...JAN, locked: { ...JAN.locked, source: 'RECALC' } }, zt).text, '按 B 口径 · 02-05 重算')
    assert.equal(valueLock(JAN, t).text, 'Method B · snapshot 02-05')
  })

  test('含已结算月的合计: 淡色锁 + 列出读快照的月; 没有锁 → null', () => {
    assert.deepEqual(valueLock(YEAR, zt), { part: true, text: '含已结算月（读快照，不随补报变化）：2027-01（B）' })
    assert.equal(valueLock({ method: 'A', amount: 1 }, zt), null)
    assert.equal(valueLock(null, zt), null)
  })

  test('拼段公式: 每段写清是快照还是实时, 最后 ＝ 合计; 格子仍显示合计金额', () => {
    assert.equal(valueFormula(YEAR, zt), '2027-01（按 B 口径 · 02-05 快照）：¥60,000；未结算（实时）（口径 A）：¥200 ＝ ¥60,200')
    assert.equal(valueCell(YEAR, zt).text, '¥60,200')
    const c = { ...YEAR, method: 'C', amount: null, projects: 2, features: 3, formula: { ...YEAR.formula, method: 'C' } }
    assert.match(valueFormula(c, zt), /＝ 2 项目 · 3 功能 · 8h$/)
  })
})

describe('0.8.17 价值月结快照 · 渲染 / 接线', () => {
  const Tip = { props: ['content'], setup: (p, { slots }) => () => h('span', { 'data-tip': p.content }, slots.default?.()) }

  test('价值格子: 已结算月带锁 + 悬停提示; 合计带淡色锁; 实时的没有锁', async () => {
    const render = compileView('components/okr/Okr27ValueCell.vue')
    const html = await renderView(render, { cell: valueCell(JAN, t), formula: '', lock: valueLock(JAN, t), testId: 'x', block: false }, { 'el-tooltip': Tip })
    assert.match(html, /data-test="x-lock"/)
    assert.match(html, /data-tip="Method B · snapshot 02-05"/)
    assert.doesNotMatch(html, /vc-lock is-part/)
    const part = await renderView(render, { cell: valueCell(YEAR, t), formula: '', lock: valueLock(YEAR, t), testId: 'y', block: false }, { 'el-tooltip': Tip })
    assert.match(part, /vc-lock is-part/)
    const live = await renderView(render, { cell: valueCell({ method: 'A', amount: 200, hours: 2 }, t), formula: '', lock: null, testId: 'z', block: false })
    assert.doesNotMatch(live, /z-lock/)
  })

  test('设置页: 列出已结算月(口径 / 人数 / 快照日), 说明切换口径只影响未结算月; 管理员每行有「重算(写审计)」', async () => {
    const render = compileView('components/okr/Okr27ValueSettings.vue')
    const base = { VALUE_METHODS: ['A', 'B', 'C'], DEFAULT_VALUE_METHOD: 'C', methodDesc: m => m, loading: false, busy: false, method: 'B', saved: 'B', save() {}, recalcText: '', year: 2027, resettling: '', resettle() {} }
    const locks = [{ key: '2027-01', type: 'MONTH', settledAt: '2027-02-04T18:00:00.000Z', people: 12, methods: { B: 12 }, source: 'SETTLE' }, { key: '2027-02', type: 'MONTH', settledAt: '2027-03-04T18:00:00.000Z', people: 3, methods: { A: 3 }, source: 'RECALC' }]
    const lockText = l => `${l.key}|${l.people}`
    const html = await renderView(render, { ...base, can: { edit: true, resettle: true }, locks, lockText })
    assert.match(html, /Settled months \(value frozen\)/)
    assert.match(html, /switching the method only affects unsettled months/)
    assert.match(html, /data-test="okr27-value-lock-2027-01"/)
    assert.match(html, />2027-01\|12</)
    assert.match(html, /data-test="okr27-value-resettle-2027-02"/)
    assert.match(html, />Recalculated</)
    const ro = await renderView(render, { ...base, can: { edit: false }, locks, lockText })
    assert.doesNotMatch(ro, /okr27-value-resettle-/)
    const none = await renderView(render, { ...base, can: { edit: true, resettle: true }, locks: [], lockText })
    assert.match(none, /No settled months in 2027 yet/)
  })

  test('接线: 接口 resettleValue / valueSettings(year); 设置页按年取; 文案中英一致、中文与需求一致', () => {
    const api = read('api/index.js')
    assert.match(api, /resettleValue: \(period\) => request\('\/api\/okr\/v27\/value-settings\/resettle', \{ method: 'POST'/)
    assert.match(api, /valueSettings: \(year\) =>/)
    const vs = read('components/okr/Okr27ValueSettings.vue')
    assert.match(vs, /fde\.okr27\.valueSettings\(year\.value\)/)
    assert.match(vs, /fde\.okr27\.resettleValue\(l\.key\)/)
    assert.match(read('components/okr/Okr27ValueCell.vue'), /valueLock\(props\.value, \$t\)/)
    const keys = ['locked_tip', 'locked_tip_recalc', 'locked_parts', 'part_live', 'formula_part', 'locks_title', 'locks_note', 'locks_none', 'lock_row', 'lock_recalc_tag', 'resettle', 'resettle_title', 'resettle_text', 'resettle_ok', 'resettled']
    for (const k of keys) {
      assert.ok(zh.okr27.value[k], `zh ${k}`)
      assert.ok(en.okr27.value[k], `en ${k}`)
      assert.deepEqual(zh.okr27.value[k].match(/\{p\d\}/g)?.sort(), en.okr27.value[k].match(/\{p\d\}/g)?.sort(), `占位符 ${k}`)
    }
    assert.equal(zh.okr27.value.locked_tip, '按 {p0} 口径 · {p1} 快照')
  })
})
