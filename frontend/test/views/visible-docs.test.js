// 0.7.8 需求文档在规划页 / 筛选里必须看得见(可见性 + 缓存 + 空态)
//   ① 左侧「全部功能」(原「全部需求文档」)的条数 = 各文档 count 之和 + 手工创建(2 份文档 3 + 2 → 5)
//   ② 0 份文档空态: 「本项目还没有需求文档」+ 上传按钮 + 「你名下可见的文档 N 份(其他项目)」, N>0 才给「查看全部需求文档」; 首次为空给「界面版本」
//   ③ ?debug=1 才显示 scope 诊断行; 接口的 otherProjectDocs / debug 经 useDocFilters 原样传到左侧
//   ④ 顶栏常显版本号(读 edition), 页面自带版本与服务端不一致时标旧; vite 构建写入页面版本
//   ⑤ 全局下拉: 自己提交、项目不在范围内的文档标「我提交的」
//   ⑥ 「+ 新建需求文档」吸顶常驻(无权限不显示); 文案中英齐全
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { compileView, renderView } from '../helpers/sfc-render.js'
import { railTotal, railDebugLine, sortRailDocs } from '../../src/utils/planByDoc.js'
import { isStaleUi, BUILD_VERSION } from '../../src/api/edition.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))

const TWO = [
  { id: '21', title: 'B077 仓储', docNo: 'RD-0021', status: 'APPROVED', count: 3, approvedAt: '2026-12-10T00:00:00Z' },
  { id: '22', title: 'B077 运输', docNo: 'RD-0022', status: 'APPROVED', count: 2, approvedAt: '2026-12-11T00:00:00Z' }
]
const DEBUG = { userRole: 'FDE_ENGINEER', scope: 'OWN_RECORDS', visibleProjects: 2, docsInScope: 2, docsByOwnership: 1 }
const badge = s => ({ key: `tasks.doc_badge.${{ APPROVED: 'approved', PENDING_REVIEW: 'pending', DRAFT: 'draft', LEGACY: 'legacy' }[s]}`, cls: `doc-badge--${s}` })

async function renderRail(state) {
  const render = compileView('components/admin/roadmap/RoadmapDocRail.vue')
  const docs = state.docs || []
  return renderView(render, {
    modelValue: '', manualCount: 0, loaded: true, canCreate: true, keyword: '', createOpen: false,
    visible: sortRailDocs(docs), total: railTotal(docs, state.manualCount || 0), project: null, projectId: '1', Search: 'i',
    otherProjectDocs: null, debug: null, showDebug: false, everHadDocs: false, uiVersion: '0.7.8', showVoided: false,
    pick() {}, onCreated() {}, shortDate: v => String(v).slice(5, 10), docLabel: d => `${d.docNo} ${d.title}`, docBadge: badge,
    debugLine: railDebugLine, rootEl: null,
    ...state
  }, { ReqDocEditorDialog: true })
}

describe('① 「全部功能」口径', () => {
  test('2 份文档 3 + 2 个功能、无手工创建 → 「全部功能」5', async () => {
    assert.equal(railTotal(TWO, 0), 5)
    const html = await renderRail({ docs: TWO })
    assert.match(html, /data-test="rm-docrail-all"[^>]*><div class="rdr-name">All features</)
    assert.match(html, /data-test="rm-docrail-all-count"[^>]*>5 features</)
    const sum = [...html.matchAll(/data-test="rm-docrail-count-\d+"[^>]*>(\d+) features</g)].reduce((s, m) => s + Number(m[1]), 0)
    assert.equal(sum, 5, '画出来的各文档条数之和 == 「全部功能」')
    assert.doesNotMatch(html, /rm-docrail-empty/)
  })
  test('中文: 「全部功能」不再叫「全部需求文档」', () => {
    assert.equal(load('zh-CN.json').roadmapDocRail.all, "全部@:{'term.feature'}")
    assert.equal(load('en.json').roadmapDocRail.all, "All @:{'term.features'}")
  })
})

describe('② 0 份文档空态', () => {
  test('N>0: 文案 + 上传 + 「你名下可见的文档 N 份」+ 跳全部需求文档 + 界面版本', async () => {
    const html = await renderRail({ docs: [], otherProjectDocs: 3 })
    assert.match(html, /data-test="rm-docrail-empty"/)
    assert.match(html, /No requirement doc in this project yet/)
    assert.match(html, /data-test="rm-docrail-empty-upload"[^>]*>Upload requirement doc</)
    assert.match(html, /data-test="rm-docrail-other"[^>]*>3 docs visible to you \(other projects\)</)
    assert.match(html, /to="\/admin\/requirement-docs"[^>]*data-test="rm-docrail-view-all"/)
    assert.match(html, /data-test="rm-docrail-ui-version"[^>]*>UI version v0\.7\.8</)
  })
  test('N=0: 没有跳转链接; 无权限: 没有上传按钮也没有「+ 新建」; 出现过文档后不再给界面版本', async () => {
    const html = await renderRail({ docs: [], otherProjectDocs: 0, canCreate: false, everHadDocs: true })
    assert.match(html, /data-test="rm-docrail-other"[^>]*>0 docs visible to you/)
    assert.doesNotMatch(html, /rm-docrail-view-all/)
    assert.doesNotMatch(html, /rm-docrail-empty-upload|rm-docrail-new/)
    assert.doesNotMatch(html, /rm-docrail-ui-version/)
  })
  test('中文文案', () => {
    const z = load('zh-CN.json').roadmapDocRail
    assert.equal(z.empty_title, "本项目还没有@:{'term.reqdoc'}")
    assert.equal(z.other_docs, '你名下可见的文档 {n} 份（其他项目）')
    assert.equal(z.view_all_docs, "查看全部@:{'term.reqdoc'}")
    assert.equal(z.ui_version, '界面版本 v{v}')
  })
})

describe('③ 诊断行 + 数据透传', () => {
  test('只有 showDebug(?debug=1)时显示 scope 行', async () => {
    const off = await renderRail({ docs: TWO, debug: DEBUG })
    assert.doesNotMatch(off, /rm-docrail-debug/)
    const on = await renderRail({ docs: TWO, debug: DEBUG, showDebug: true })
    assert.match(on, /data-test="rm-docrail-debug"[^>]*>debug · role=FDE_ENGINEER · scope=OWN_RECORDS · projects=2 · docsInScope=2 · docsByOwnership=1</)
    assert.equal(railDebugLine(null), '')
  })
  test('useDocFilters 收下 otherProjectDocs / debug; 规划页传给左侧, ?debug=1 判定', () => {
    const c = read('composables/useDocFilters.js')
    assert.match(c, /otherProjectDocs\.value = r\.otherProjectDocs \?\? null/)
    assert.match(c, /debug\.value = r\.debug \|\| null/)
    const v = read('components/admin/roadmap/RoadmapView.vue')
    assert.match(v, /:other-project-docs="otherProjectDocs" :debug="docDebug" :show-debug="showDebug"/)
    assert.match(v, /const showDebug = computed\(\(\) => String\(route\?\.query\?\.debug \?\? ''\) === '1'\)/)
    assert.equal(typeof compileView('components/admin/roadmap/RoadmapView.vue'), 'function')
  })
})

describe('④ 顶栏版本号', () => {
  test('顶栏常显 v{版本}; 页面版本与服务端不一致 → 标旧, 点击重新加载', () => {
    const src = read('views/admin/AdminLayout.vue')
    assert.match(src, /<span class="app-ver" :class="\{ 'is-stale': staleUi \}" data-test="app-version" @click="onVersionClick">v\{\{ appVersion \}\}<\/span>/)
    assert.match(src, /const staleUi = computed\(\(\) => isStaleUi\(appVersion\.value\)\)/)
    assert.match(src, /if \(staleUi\.value\) window\.location\.reload\(\)/)
    assert.match(src, /document\.addEventListener\('visibilitychange', recheckVersion\)/, '标签页切回来再问一次服务端版本')
    assert.match(src, /if \(e\?\.version\) appVersion\.value = e\.version/)
    assert.doesNotMatch(src.match(/@media \(max-width: 767px\) \{[^}]*\}/)[0], /app-ver[^{]*\{[^}]*display: none/, '手机不藏')
    assert.equal(typeof compileView('views/admin/AdminLayout.vue'), 'function')
  })
  test('isStaleUi: 两边都有且不同才算旧', () => {
    assert.equal(isStaleUi('0.7.8', '0.7.8'), false)
    assert.equal(isStaleUi('0.7.8', '0.7.6'), true)
    assert.equal(isStaleUi('', '0.7.6'), false)
    assert.equal(isStaleUi('0.7.8', ''), false)
    assert.equal(BUILD_VERSION, '', '单测环境没有构建版本')
  })
  test('vite 构建写入页面版本(package.json)', () => {
    const cfg = readFileSync(new URL('../../vite.config.js', import.meta.url), 'utf8')
    assert.match(cfg, /define: \{ __FDE_BUILD_VERSION__: JSON\.stringify\(BUILD_VERSION\) \}/)
  })
})

describe('⑤⑥ 下拉标记 / 新建常驻 / 文案', () => {
  test('全局下拉: byOwnership 的文档标「我提交的」', () => {
    const src = read('components/admin/DocFilterSelect.vue')
    assert.match(src, /<span v-if="d\.byOwnership" class="doc-opt-proj" :data-test="`\$\{testId\}-mine`">\{\{ \$t\('tasks\.filter_reqdoc_mine'\) \}\}<\/span>/)
  })
  test('「+ 新建需求文档」在吸顶的顶部, 有权限常驻(不随文档数变化)', async () => {
    const rail = read('components/admin/roadmap/RoadmapDocRail.vue')
    assert.match(rail, /\.rdr-head \{[^}]*position: sticky;/)
    for (const docs of [[], TWO]) {
      const html = await renderRail({ docs })
      assert.match(html, /data-test="rm-docrail-head"[\s\S]*?data-test="rm-docrail-new"/)
    }
  })
  test('新增文案中英都有', () => {
    const z = load('zh-CN.json'), e = load('en.json')
    for (const [ns, k] of [['roadmapDocRail', 'empty_title'], ['roadmapDocRail', 'upload'], ['roadmapDocRail', 'other_docs'], ['roadmapDocRail', 'view_all_docs'],
      ['roadmapDocRail', 'ui_version'], ['layout', 'version_tip'], ['layout', 'version_stale'], ['tasks', 'filter_reqdoc_mine']]) {
      assert.ok(z[ns][k], `zh ${ns}.${k}`)
      assert.ok(e[ns][k], `en ${ns}.${k}`)
    }
  })
})
