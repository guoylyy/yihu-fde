// 0.8.17 慢网首屏(OKR-25 尾巴): 语言包按需、element-plus 不整包、字体延后、首屏接口预热、编辑器 / 助手懒加载
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import en from '../../src/locales/en.json' with { type: 'json' }
import zhCN from '../../src/locales/zh-CN.json' with { type: 'json' }

const read = rel => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8')
const flat = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${p}${k}.`) : [`${p}${k}`]))

// api/index.js 在 import 时就要 localStorage / fetch
const store = { fde_internal_token: 'tk', fde_internal_user: JSON.stringify({ id: '7' }) }
globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v) }, removeItem: k => { delete store[k] } }
const realFetch = globalThis.fetch
let calls = []
let reply = () => ({ status: 200, body: { code: 0, data: { ok: true } } })
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url, init })
  const r = reply(url)
  return { status: r.status, json: async () => r.body }
}
after(() => { globalThis.fetch = realFetch })

const { fde, warmUp, clearWarm } = await import('../../src/api/index.js')
const { ROUTE_WARMERS, warmRouteData } = await import('../../src/router/prefetch.js')
const { defaultWeekKey } = await import('../../src/views/okr/okr27Week.js')
const { loadWebFonts, WEB_FONTS_HREF } = await import('../../src/utils/webFonts.js')

describe('语言包', () => {
  test('中英 key 完全一致(浏览器里只加载当前语言一份, 不再有英文兜底)', () => {
    const a = flat(en)
    const b = new Set(flat(zhCN))
    assert.ok(a.length > 4000)
    assert.deepEqual(a.filter(k => !b.has(k)), [])
    assert.equal(a.length, b.size)
  })
  test('入口不再静态打包语言 JSON; 启动时 loadLocaleMessages 异步加载', () => {
    const src = read('src/i18n/index.js')
    assert.doesNotMatch(src, /^import .* from '\.\.\/locales\//m)
    assert.match(src, /export async function loadLocaleMessages/)
    assert.match(src, /import\('\.\.\/locales\/zh-CN\.json'\)/)
    assert.match(read('src/main.js'), /loadLocaleMessages\(\)/)
  })
})

describe('element-plus / 字体 / edition', () => {
  test('main.js 不再整包注册 element-plus、不再整份 theme-chalk; 只装全局配置', () => {
    const src = read('src/main.js').replace(/^\s*\/\/.*$/gm, '')
    assert.doesNotMatch(src, /import ElementPlus from 'element-plus'/)
    assert.doesNotMatch(src, /app\.use\(ElementPlus/)
    assert.doesNotMatch(src, /element-plus\/dist\/index\.css/)
    assert.match(src, /provideGlobalConfig\(\{ locale: [^}]+\}, app, true\)/)
    assert.match(src, /element-plus\/theme-chalk\/el-message-box\.css/)
    assert.match(read('vite.config.js'), /ElementPlusResolver\(\{ importStyle: 'css' \}\)/)
  })
  test('主题覆盖都带 html 前缀(懒加载的 el 样式插在后面也盖不过)', () => {
    const css = '/* VI: 重要文字链虎橙' + read('src/assets/element-vi.css').split('/* VI: 重要文字链虎橙')[1]
    const sels = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+(?=\{)/g).flatMap(s => s.split(',')).map(s => s.trim()).filter(Boolean)
    assert.ok(sels.length >= 15)
    for (const s of sels) assert.match(s, /^html /, s)
  })
  test('index.html: Google 字体不再阻塞渲染; edition 接口提前发出', () => {
    const html = read('index.html')
    assert.doesNotMatch(html, /<link rel="stylesheet" href="https:\/\/fonts\.googleapis/)
    assert.match(html, /window\.__FDE_EDITION__ = fetch\('api\/public\/edition'/)
  })
  test('loadWebFonts: 延后插入一次, 重复调用不再插', async () => {
    const appended = []
    const doc = { head: { appendChild: e => appended.push(e) }, createElement: () => ({ dataset: {} }), querySelector: () => (appended.length ? appended[0] : null) }
    assert.equal(loadWebFonts(doc, {}, 0), true)
    assert.equal(appended.length, 0, '不是立刻插')
    await new Promise(r => setTimeout(r, 5))
    assert.equal(appended.length, 1)
    assert.equal(appended[0].href, WEB_FONTS_HREF)
    assert.equal(loadWebFonts(doc, {}, 0), false)
  })
})

describe('首屏接口预热', () => {
  before(() => { calls = []; clearWarm() })
  test('预热过的普通 GET: 页面再调同一个接口只发一次请求, 拿到同一份数据', async () => {
    calls = []
    warmUp(() => { fde.okr27.tree(2027) })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, '/api/okr/v27/tree?year=2027')
    assert.equal(calls[0].init.headers.Authorization, 'Bearer tk')
    const d = await fde.okr27.tree(2027)
    assert.deepEqual(d, { ok: true })
    assert.equal(calls.length, 1, '接住预热结果, 不再发')
    // 只接一次: 再调就重新取
    await fde.okr27.tree(2027)
    assert.equal(calls.length, 2)
  })
  test('预热拿到的业务错误: 页面调用时照常抛出(文案此时生成)', async () => {
    calls = []
    reply = () => ({ status: 403, body: { code: 8447, message: '只能看自己的价值' } })
    warmUp(() => { fde.okr27.value({ year: 2027, userId: '9' }) })
    await assert.rejects(fde.okr27.value({ year: 2027, userId: '9' }), /只能看自己的价值/)
    assert.equal(calls.length, 1)
    reply = () => ({ status: 200, body: { code: 0, data: { ok: true } } })
  })
  test('带选项的请求(POST / full 等)不预热; 没登录不预热', async () => {
    calls = []
    warmUp(() => { fde.okr27.teamValue('2027-W06', ['1']) })
    assert.equal(calls.length, 1)
    clearWarm()
    calls = []
    warmUp(() => { fde.okr27.remind('2027-W06', '1') })
    assert.equal(calls.length, 0, 'POST 不预热')
    const t = store.fde_internal_token
    delete store.fde_internal_token
    warmUp(() => { fde.okr27.tree(2027) })
    assert.equal(calls.length, 0)
    store.fde_internal_token = t
  })

  const recorder = () => {
    const log = []
    const api = { okr27: new Proxy({}, { get: (_, k) => (...a) => { log.push([k, ...a]) } }) }
    return { api, log }
  }
  test('我的本周: 与 MyWeek.load() + 风险条同参(本人 / 看别人 / 项目视角)', () => {
    let r = recorder()
    ROUTE_WARMERS.AdminOkrWeek({}, r.api, '7')
    const wk = defaultWeekKey()
    assert.deepEqual(r.log, [['timePlan', wk, undefined], ['actuals', wk, undefined], ['risk', undefined]])
    r = recorder()
    ROUTE_WARMERS.AdminOkrWeek({ week: '2027-W06', userId: '9' }, r.api, '7')
    assert.deepEqual(r.log, [['timePlan', '2027-W06', '9'], ['actuals', '2027-W06', '9']])
    r = recorder()
    ROUTE_WARMERS.AdminOkrWeek({ week: '2027-W06', userId: '7', asOf: '2027-02-10' }, r.api, '7')
    assert.deepEqual(r.log, [['timePlan', '2027-W06', undefined], ['actuals', '2027-W06', undefined], ['risk', '2027-02-10']])
    r = recorder()
    ROUTE_WARMERS.AdminOkrWeek({ week: '2027-W06', projectId: '3' }, r.api, '7')
    assert.deepEqual(r.log, [], '项目视角走 scoped 接口, 不预热')
    r = recorder()
    ROUTE_WARMERS.AdminOkrWeek({ week: 'bad' }, r.api, '7')
    assert.equal(r.log[0][1], wk)
  })
  test('OKR 树 / 团队: 与页面同参', () => {
    let r = recorder()
    ROUTE_WARMERS.AdminOkrTree({ year: '2027' }, r.api, '7')
    assert.deepEqual(r.log, [['value', { year: 2027, userId: undefined }], ['tree', 2027, undefined]])
    r = recorder()
    ROUTE_WARMERS.AdminOkrTree({ year: '1999', userId: '9' }, r.api, '7')
    assert.ok(r.log[1][1] >= 2027)
    assert.equal(r.log[1][2], '9')
    r = recorder()
    ROUTE_WARMERS.AdminOkrTeamWeek({ week: '2027-W06', team: '5', onlyUnsubmitted: '1' }, r.api)
    assert.deepEqual(r.log, [['teamWeek', { week: '2027-W06', team: '5', onlyUnsubmitted: '1' }]])
  })
  test('warmRouteData: 只对这三页、且已登录时生效', () => {
    const router = name => ({ resolve: () => ({ name, query: { week: '2027-W06' } }), options: { history: { location: '/x' } } })
    const r = recorder()
    assert.equal(warmRouteData(router('AdminProjects'), '/x', r.api, localStorage), false)
    assert.equal(warmRouteData(router('AdminOkrTeamWeek'), '/x', r.api, { getItem: () => null }), false)
    assert.equal(warmRouteData(router('AdminOkrTeamWeek'), '/x', r.api, localStorage), true)
    assert.deepEqual(r.log, [['teamWeek', { week: '2027-W06' }]])
  })
  test('页面侧的调用确实和预热同参(源码锚点)', () => {
    assert.match(read('src/views/okr/OkrTree.vue'), /fde\.okr27\.value\(\{ year: year\.value, userId: isMine\.value \? undefined : userId\.value \}\)/)
    assert.match(read('src/views/okr/OkrTree.vue'), /fde\.okr27\.tree\(year\.value, isMine\.value \? undefined : userId\.value\)/)
    assert.match(read('src/views/okr/MyWeek.vue'), /\[fde\.okr27\.timePlan\(weekKeyNow\.value, who\), fde\.okr27\.actuals\(weekKeyNow\.value, who\)\.catch/)
    assert.match(read('src/views/okr/TeamWeek.vue'), /fde\.okr27\.teamWeek\(teamParams\(weekKeyNow\.value, filters\.value\)\)/)
    assert.match(read('src/components/okr/Okr27RiskBar.vue'), /fde\.okr27\.risk\(route\.query\.asOf \|\| undefined\)/)
  })
})

describe('首屏用不到的组件懒加载', () => {
  test('我的本周: 编辑器 / 变更记录第一次打开才加载; 挂上时已打开要补 reset / load', () => {
    const page = read('src/views/okr/MyWeek.vue')
    assert.match(page, /const Okr27PlanEditor = defineAsyncComponent\(/)
    assert.match(page, /<Okr27PlanEditor v-if="view && \(editorOpen \|\| editorLoaded\)"/)
    assert.match(page, /<Okr27PlanAuditDrawer v-if="view\?\.plan && \(auditOpen \|\| auditLoaded\)"/)
    assert.match(read('src/components/okr/Okr27PlanEditor.vue'), /onMounted\(\(\) => \{ if \(props\.modelValue\) reset\(\) \}\)/)
    assert.match(read('src/components/okr/Okr27PlanAuditDrawer.vue'), /onMounted\(\(\) => \{ if \(props\.modelValue\) load\(\) \}\)/)
  })
  test('主布局: 助手抽屉打开时或页面稳定后才加载', () => {
    const lay = read('src/views/admin/AdminLayout.vue')
    assert.match(lay, /const AssistantDrawer = defineAsyncComponent\(\(\) => import\('@\/components\/assistant\/AssistantDrawer\.vue'\)\)/)
    assert.match(lay, /<AssistantDrawer v-if="moduleEnabled\('agent'\) && \(assistant\.open \|\| assistantIdle\)"/)
  })
})
