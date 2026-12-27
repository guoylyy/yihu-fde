// 0.8.17 慢网首屏: element-plus 分包规则 + index.html 首屏预加载脚本(build/vitePerf.js)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isEpBase, firstScreenPreload, FIRST_SCREEN_ROUTES } from '../../build/vitePerf.js'

const NM = '/x/frontend/node_modules/'

test('isEpBase: 底座组件 / 公共 hooks 进 vendor-ep; 重组件、桶文件、lodash 不点名', () => {
  assert.equal(isEpBase(`${NM}element-plus/es/components/menu/src/menu.mjs`), true)
  assert.equal(isEpBase(`${NM}element-plus/es/components/button/index.mjs`), true)
  assert.equal(isEpBase(`${NM}element-plus/es/hooks/use-locale/index.mjs`), true)
  assert.equal(isEpBase(`${NM}element-plus/es/utils/dom/style.mjs`), true)
  assert.equal(isEpBase(`${NM}@element-plus/icons-vue/dist/index.js`), true)
  // 表格 / 日期 / 表单(async-validator)跟页面走
  assert.equal(isEpBase(`${NM}element-plus/es/components/table/src/table.mjs`), false)
  assert.equal(isEpBase(`${NM}element-plus/es/components/date-picker-panel/index.mjs`), false)
  assert.equal(isEpBase(`${NM}element-plus/es/components/form/src/form.mjs`), false)
  // 桶文件归进来会把整个 element-plus 拖进首屏
  assert.equal(isEpBase(`${NM}element-plus/es/index.mjs`), false)
  assert.equal(isEpBase(`${NM}lodash-es/isEqual.js`), false)
  assert.equal(isEpBase(`${NM}async-validator/dist-web/index.js`), false)
})

/** 假的打包结果: 入口 / 两个语言包 / 主布局(依赖 shared)/ 我的本周(依赖 shared + page-dep) */
function fakeBundle() {
  const chunk = (fileName, facadeModuleId, imports = [], css = []) => ({ type: 'chunk', fileName, facadeModuleId, imports, viteMetadata: { importedCss: new Set(css) } })
  const list = [
    chunk('assets/index-E.js', '/f/src/main.js', ['assets/vendor-vue-V.js']),
    chunk('assets/vendor-vue-V.js', null),
    chunk('assets/zh-CN-Z.js', '/f/src/locales/zh-CN.json'),
    chunk('assets/en-N.js', '/f/src/locales/en.json'),
    chunk('assets/AdminLayout-L.js', '/f/src/views/admin/AdminLayout.vue', ['assets/shared-S.js', 'assets/vendor-vue-V.js'], ['assets/AdminLayout-L.css']),
    chunk('assets/shared-S.js', null),
    chunk('assets/MyWeek-W.js', '/f/src/views/okr/MyWeek.vue', ['assets/shared-S.js', 'assets/page-dep-P.js'], ['assets/MyWeek-W.css']),
    chunk('assets/page-dep-P.js', null)
  ]
  return Object.fromEntries(list.map(c => [c.fileName, c]))
}
const HTML = '<html><head><script type="module" src="./assets/index-E.js"></script><link rel="modulepreload" href="./assets/vendor-vue-V.js"></head><body></body></html>'

function runScript(html, { locale = null, lang = 'zh-CN', token = 't', path = '/admin/okr/week', base = '/' } = {}) {
  const code = html.match(/<script>(\(function\(m\)[\s\S]*?)<\/script>/)[1]
  const links = []
  const document = {
    head: { appendChild: e => links.push(e) },
    createElement: () => ({}),
    querySelector: sel => (sel === 'base' ? { getAttribute: () => base } : null)
  }
  const store = { fde_locale: locale, fde_internal_token: token }
  const localStorage = { getItem: k => store[k] ?? null }
  new Function('document', 'localStorage', 'location', 'navigator', code)(document, localStorage, { pathname: path }, { languages: [lang], language: lang })
  return links.map(l => `${l.rel}${l.as ? `:${l.as}` : ''} ${l.href}`)
}

test('firstScreenPreload: 按语言 + 地址给出 modulepreload(语言包、主布局闭包、落地页闭包, 去掉 index.html 已有的)', () => {
  const plugin = firstScreenPreload()
  const html = plugin.transformIndexHtml.handler(HTML, { bundle: fakeBundle() })
  assert.match(html, /<script>\(function\(m\)/)
  const week = runScript(html)
  assert.deepEqual(week, [
    'modulepreload ./assets/zh-CN-Z.js',
    'modulepreload ./assets/AdminLayout-L.js', 'modulepreload ./assets/shared-S.js', 'preload:style ./assets/AdminLayout-L.css',
    'modulepreload ./assets/MyWeek-W.js', 'modulepreload ./assets/page-dep-P.js', 'preload:style ./assets/MyWeek-W.css'
  ])
  assert.ok(!week.some(l => l.includes('vendor-vue')), 'index.html 里已有的不重复')
  // 英文浏览器 / 手选英文
  assert.equal(runScript(html, { lang: 'en-US' })[0], 'modulepreload ./assets/en-N.js')
  assert.equal(runScript(html, { locale: 'en', lang: 'zh-CN' })[0], 'modulepreload ./assets/en-N.js')
  // 没登录(登录页): 只预加载语言包
  assert.deepEqual(runScript(html, { token: null }), ['modulepreload ./assets/zh-CN-Z.js'])
  // 其他后台页: 主布局, 不带页面; 装在以虎 One 下(/apps/fde/ 前缀)
  const other = runScript(html, { path: '/apps/fde/admin/projects', base: '/apps/fde/' })
  assert.equal(other.length, 4)
  assert.ok(runScript(html, { path: '/apps/fde/admin/okr/week/', base: '/apps/fde/' }).includes('modulepreload ./assets/MyWeek-W.js'))
})

test('firstScreenPreload: 开发模式 / 找不到语言包时原样返回', () => {
  const plugin = firstScreenPreload()
  assert.equal(plugin.apply, 'build')
  assert.equal(plugin.transformIndexHtml.handler(HTML, {}), HTML)
  const b = fakeBundle()
  delete b['assets/zh-CN-Z.js']
  assert.equal(plugin.transformIndexHtml.handler(HTML, { bundle: b }), HTML)
  assert.deepEqual(FIRST_SCREEN_ROUTES.map(r => r[0]), ['/admin/workbench', '/admin/okr/week', '/admin/okr/tree', '/admin/okr/team-week'])
})
