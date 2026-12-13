// 0.7.6 规划页彻底改成「按需求文档」, 功能弹窗, 筛选口径统一
//   ① 纯函数: 左侧排序 / 搜索 / 合计, 清单编号自然序, 右侧按文档分组, ?doc= 解析
//   ② 规划页: 左侧文档列表(GET /tasks/filters?projectId=) + 新建上传弹窗 + 分组视图 + 0 功能空态「去拆解功能」; 里程碑组件与事件全部退场
//   ③ 筛选口径统一: 全局看板 / 项目看板 / 规划页 / 项目进展 只走 useDocFilters → GET /tasks/filters; 项目看板 ?docs=1,2
//   ④ 功能弹窗: 文档详情点功能标题 → TaskDetailDialog(不跳页); 弹窗里有验收标准, 没编辑表单的页面不显示「编辑」
//   ⑤ 里程碑字样: 菜单 / 规划页 / 项目详情各栏目用到的中文文案里没有「里程碑」
//   ⑥ 文案中英齐全
import { readFileSync, existsSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { compileView, renderView } from '../helpers/sfc-render.js'
import { sortRailDocs, filterRailDocs, railTotal, compareDocItem, orderDocNodes, groupNodesByDoc, parsePlanDoc, docFunctionsLink } from '../../src/utils/planByDoc.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))

const DOCS = [
  { id: '11', title: 'B076 草稿', docNo: 'RD-0011', status: 'DRAFT', count: 0, approvedAt: null },
  { id: '12', title: 'B076 早批', docNo: 'RD-0012', status: 'APPROVED', count: 2, approvedAt: '2026-12-01T00:00:00Z' },
  { id: '13', title: 'B076 新批空文档', docNo: 'RD-0013', status: 'APPROVED', count: 0, approvedAt: '2026-12-12T00:00:00Z' },
  { id: '14', title: 'B076 待审批', docNo: 'RD-0014', status: 'PENDING_REVIEW', count: 0, approvedAt: null },
  { id: '15', title: '历史迁移', docNo: 'RD-0015', status: 'LEGACY', count: 1, approvedAt: null }
]
const node = (id, doc, extra = {}) => ({ id: String(id), title: `功能${id}`, status: 'TODO', requirementDocId: doc, docItemNo: null, sortOrder: 0, external: false, ...extra })

describe('① 纯函数', () => {
  test('左侧排序: 已批准在前 → 批准日期倒序 → 待审批 → 历史 → 草稿垫底', () => {
    assert.deepEqual(sortRailDocs(DOCS).map(d => d.id), ['13', '12', '14', '15', '11'])
    assert.deepEqual(sortRailDocs([]), [])
    assert.deepEqual(DOCS.map(d => d.id), ['11', '12', '13', '14', '15'], '不改原数组')
  })
  test('左侧搜索: 标题 / 编号, 不区分大小写, 空关键词原样', () => {
    assert.deepEqual(filterRailDocs(DOCS, ' 空文档 ').map(d => d.id), ['13'])
    assert.deepEqual(filterRailDocs(DOCS, 'rd-0015').map(d => d.id), ['15'])
    assert.equal(filterRailDocs(DOCS, '').length, 5)
    assert.equal(filterRailDocs(DOCS, '不存在').length, 0)
  })
  test('「全部」= 各文档 count 之和 + 手工创建', () => {
    assert.equal(railTotal(DOCS, 4), 7)
    assert.equal(railTotal([], 0), 0)
  })
  test('清单编号自然序: F-2 < F-10; 有编号在前, 无编号按 sort_order', () => {
    const list = [
      node(1, '12', { docItemNo: 'F-10' }), node(2, '12', { docItemNo: 'F-2' }), node(3, '12', { sortOrder: 2 }),
      node(4, '12', { sortOrder: 1 }), node(5, '12', { docItemNo: '4.1' }), node(6, '12', { external: true, docItemNo: 'A-1' })
    ]
    assert.deepEqual(orderDocNodes(list).map(n => n.id), ['5', '2', '1', '4', '3', '6'], 'external 跨文档前置垫底')
    assert.ok(compareDocItem({ docItemNo: '4.2' }, { docItemNo: '4.10' }) < 0)
  })
  test('按文档分组: 组顺序同左侧, 只出有功能的组, 手工创建垫底, 文档已删除的归「其他」', () => {
    const nodes = [
      node(1, '12', { docItemNo: 'F-02', status: 'DONE' }), node(2, '12', { docItemNo: 'F-01' }), node(3, '15'),
      node(4, null), node(5, '99'), node(6, '12', { external: true })
    ]
    const g = groupNodesByDoc(nodes, DOCS)
    assert.deepEqual(g.map(x => x.key), ['12', '15', 'orphan', 'none'])
    assert.deepEqual(g[0].nodes.map(n => n.id), ['2', '1'], '组内按清单编号')
    assert.equal(g[0].total, 2)
    assert.equal(g[0].done, 1)
    assert.equal(g[0].doc.title, 'B076 早批')
    assert.equal(g[3].kind, 'manual')
    assert.equal(g.reduce((s, x) => s + x.total, 0), 5, 'external 不算')
    assert.deepEqual(groupNodesByDoc([], DOCS), [])
  })
  test('?doc= 只认数字 id 或 none; 「去拆解功能」直达文档功能清单', () => {
    assert.equal(parsePlanDoc('527'), '527')
    assert.equal(parsePlanDoc('none'), 'none')
    assert.equal(parsePlanDoc(['12', '13']), '12')
    for (const bad of ['', 'abc', '1,2', null, undefined]) assert.equal(parsePlanDoc(bad), '')
    assert.deepEqual(docFunctionsLink('13'), { path: '/admin/requirement-docs/13', query: { tab: 'functions' } })
  })
})

describe('② 规划页', () => {
  test('左侧 = 本项目需求文档(GET /tasks/filters?projectId=), 里程碑轨 / 终点节点组件删除', () => {
    assert.equal(existsSync(new URL('../../src/components/admin/roadmap/MilestoneRail.vue', import.meta.url)), false)
    assert.equal(existsSync(new URL('../../src/components/admin/roadmap/MilestoneNode.vue', import.meta.url)), false)
    const src = read('components/admin/roadmap/RoadmapView.vue')
    assert.match(src, /<RoadmapDocRail\s+v-model="docId" :docs="docs" :manual-count="manualCount"/)
    // 0.7.7 多带 includeVoided(「显示已作废」开关), 数据源仍是同一个 GET /tasks/filters
    assert.match(src, /const loadDocs = \(\) => loadDocFilters\(\{ projectId: props\.projectId, includeVoided: showVoided\.value \}\)/)
    assert.match(src, /<RoadmapDocGroups v-else-if="!docId" :groups="groups"/)
    assert.match(src, /groupNodesByDoc\(data\.value\.nodes, docs\.value\)/)
    assert.match(src, /let nodes = orderDocNodes\(data\.value\.nodes\)/, '选中文档按清单编号排')
    assert.doesNotMatch(src, /milestone/i, '规划页里不再有里程碑')
    assert.equal(typeof compileView('components/admin/roadmap/RoadmapView.vue'), 'function')
    for (const f of ['RoadmapCanvas.vue', 'RoadmapSidebar.vue', 'RoadmapAiPanel.vue', 'roadmapUtils.js', 'RoadmapDocRail.vue', 'RoadmapDocGroups.vue']) {
      assert.doesNotMatch(read(`components/admin/roadmap/${f}`), /Milestone(Rail|Node)|edit-milestone|create-milestone|kind: 'milestone'|MS_STATUS/, f)
    }
  })
  test('0 功能文档: 空态「这份文档还没有拆解功能」+「去拆解功能」直达文档功能清单', () => {
    const src = read('components/admin/roadmap/RoadmapView.vue')
    assert.match(src, /<div v-if="emptyDoc" class="rm-doc-guide" data-test="rm-doc-empty-guide">/)
    assert.match(src, /\$t\('roadmapView\.doc_no_functions'\)/)
    assert.match(src, /:to="docFunctionsLink\(selectedDoc\.id\)" data-test="rm-doc-empty-go"/)
    assert.match(src, /return !selectedDoc\.value\.count && !\(data\.value\?\.stats\?\.total\)/)
  })
  test('新建: 左侧「+ 新建需求文档」就地弹上传框(不跳页), 成功后刷新列表并自动选中新文档', () => {
    const rail = read('components/admin/roadmap/RoadmapDocRail.vue')
    assert.match(rail, /data-test="rm-docrail-new" @click="createOpen = true"/)
    assert.match(rail, /<ReqDocEditorDialog\s+v-if="canCreate" v-model="createOpen"[^>]*:default-project-id="String\(projectId\)"/)
    assert.doesNotMatch(rail, /router\.push|requirement-docs\/new/)
    const view = read('components/admin/roadmap/RoadmapView.vue')
    assert.match(view, /async function onDocCreated\(doc\) \{\n  await loadDocs\(\)\n  docId\.value = String\(doc\.id\)/)
    assert.match(view, /document\.addEventListener\('visibilitychange', onVisible\)/, '从文档详情批准回来自动刷新')
  })
  test('左侧渲染: 状态徽标 + 「N 个功能」+ 批准日期, 0 功能置灰仍可点, 手工创建一行, 「全部」= 合计', async () => {
    const render = compileView('components/admin/roadmap/RoadmapDocRail.vue')
    const sorted = sortRailDocs(DOCS)
    const html = await renderView(render, {
      modelValue: '13', docs: DOCS, manualCount: 4, loaded: true, canCreate: true, keyword: '', createOpen: false,
      visible: sorted, total: railTotal(DOCS, 4), project: null, projectId: '1', Search: 'i',
      pick() {}, onCreated() {}, shortDate: v => String(v).slice(5, 10), docLabel: d => `${d.docNo} ${d.title}`,
      docBadge: s => ({ key: `tasks.doc_badge.${{ APPROVED: 'approved', PENDING_REVIEW: 'pending', DRAFT: 'draft', LEGACY: 'legacy' }[s]}`, cls: `doc-badge--${s}` })
    }, { ReqDocEditorDialog: true })
    assert.match(html, /data-test="rm-docrail-total"[^>]*>5</)
    assert.match(html, /data-test="rm-docrail-all-count"[^>]*>7 features</)
    assert.match(html, /class="rdr-item active is-empty" title="RD-0013 B076 新批空文档" data-test="rm-docrail-13"/)
    assert.match(html, /data-test="rm-docrail-count-13"[^>]*>0 features</)
    assert.match(html, /data-test="rm-docrail-count-12"[^>]*>2 features</)
    assert.match(html, /data-test="rm-docrail-count-none"[^>]*>4 features</)
    assert.match(html, /approved 12-12/)
    const order = [...html.matchAll(/data-test="rm-docrail-(\d+)"/g)].map(m => m[1])
    assert.deepEqual(order, ['13', '12', '14', '15', '11'])
  })
  test('分组视图: 每段标题 = 文档名 + 「N 个功能」+ 完成数 +「只看这份」; 点卡片开弹窗', () => {
    const src = read('components/admin/roadmap/RoadmapDocGroups.vue')
    assert.match(src, /<el-collapse v-if="groups\.length" v-model="open"/)
    assert.match(src, /:data-test="`rm-group-count-\$\{g\.key\}`"/)
    assert.match(src, /@click\.stop="\$emit\('pick', g\.key\)"/)
    assert.match(src, /data-test="rm-card" :data-id="n\.id" @click="\$emit\('open-task', n\.id\)"/)
    assert.equal(typeof compileView('components/admin/roadmap/RoadmapDocGroups.vue'), 'function')
  })
  test('右侧点功能 → 弹窗(项目页 openTaskDetail → TaskDetailDialog), 不跳页', () => {
    const pd = read('views/admin/AdminProjectDetail.vue')
    assert.match(pd, /@open-task="id => openTaskDetail\(\{ id \}\)"/)
    assert.match(pd, /<TaskDetailDialog v-model="taskDetail\.visible"/)
    assert.doesNotMatch(pd, /initial-milestone-id|@edit-milestone|@create-milestone/)
  })
  test('AI 助手: 不再按里程碑生成草案, 只补依赖 / 解释路径, 范围 = 当前文档', () => {
    const src = read('components/admin/roadmap/RoadmapAiPanel.vue')
    assert.doesNotMatch(src, /name="generate"|decomposition\.apply|decomposition\.generate/)
    assert.match(src, /const scope = \(\) => \(props\.docId \? \{ requirementDocId: props\.docId \} : \{\}\)/)
  })
})

describe('③ 筛选口径统一', () => {
  test('四处都走 useDocFilters → GET /tasks/filters, 参数一致(projectId / archived)', () => {
    const comp = read('composables/useDocFilters.js')
    assert.match(comp, /if \(projectId\) params\.projectId = String\(projectId\)/)
    assert.match(comp, /const r = await fde\.tasks\.filters\(params\)/)
    assert.match(read('views/admin/Tasks.vue'), /loadDocFilters\(\{ projectId: filterProjectId\.value \|\| '', archived: viewArchived\.value \}\)/)
    assert.match(read('views/admin/AdminProjectDetail.vue'), /boardDocs\.load\(\{ projectId: pid\(\), archived: boardArchived\.value \}\)/)
    assert.match(read('components/admin/roadmap/RoadmapView.vue'), /useDocFilters\(\)/)
    assert.match(read('components/admin/ProgressDashboard.vue'), /docFilters\.load\(\{ projectId: props\.projectId \}\)/)
    for (const f of ['views/admin/Tasks.vue', 'views/admin/AdminProjectDetail.vue', 'components/admin/roadmap/RoadmapView.vue']) {
      assert.doesNotMatch(read(f), /fde\.tasks\.filters\(/, `${f} 不再自己调接口`)
    }
  })
  test('项目看板: 需求文档多选替代里程碑下拉, 传 requirementDocId, 进 URL ?docs=1,2(带 tab=board), 显示筛出条数', () => {
    const pd = read('views/admin/AdminProjectDetail.vue')
    assert.match(pd, /<DocFilterSelect\s+v-model="boardDocIds"/)
    assert.match(pd, /const boardDocIds = ref\(parseDocQuery\(route\.query\.docs \|\| ''\)\)/)
    assert.match(pd, /if \(v\) \{ q\.docs = v; q\.tab = 'board' \} else delete q\.docs/)
    assert.match(pd, /if \(boardDocIds\.value\.length\) params\.requirementDocId = docQueryValue\(boardDocIds\.value\)/)
    assert.match(pd, /data-test="pd-board-count"/)
    assert.doesNotMatch(pd, /boardMilestoneId|params\.milestone_id/)
    assert.match(pd, /function goBoardFromRoadmap\(docId\) \{\n  boardDocIds\.value = docId \? \[String\(docId\)\] : \[\]/)
  })
  test('全局看板: 里程碑筛选下线, 选了项目时文档下拉带 projectId', () => {
    const src = read('views/admin/Tasks.vue')
    assert.doesNotMatch(src, /filterMilestone|milestone_id|loadFilterMilestones/)
  })
  test('项目进展: 「需求文档」泳道换成真正的需求文档(doneCount / count)', () => {
    const src = read('components/admin/ProgressDashboard.vue')
    assert.doesNotMatch(src, /\bd\.milestones|screen\.d\.milestones/)
    assert.match(src, /x\.count && x\.doneCount >= x\.count \? 'COMPLETED'/)
  })
})

describe('④ 功能弹窗', () => {
  test('文档详情: 点功能标题 / 「打开功能」→ TaskDetailDialog, URL 不变, 关掉回原位置', () => {
    const src = read('views/admin/reqdocs/RequirementDocDetail.vue')
    assert.match(src, /data-test="rdd-fn-title" @click="openFunction\(row\)"/)
    assert.match(src, /data-test="rdd-fn-open"\n\s+@click="openFunction\(row\)"/)
    assert.match(src, /function openFunction\(row\) \{ fnDialog\.id = String\(row\.id\); fnDialog\.open = true \}/)
    // 只看 openFunction / onFunctionChanged 这一段(0.7.7 删除文档后回列表的跳转在别处)
    assert.doesNotMatch(src.slice(src.indexOf('function openFunction'), src.indexOf('function setDoc')), /^\s*router\./m)
    assert.match(src, /const y = window\.scrollY[\s\S]*?window\.scrollTo\(\{ top: y \}\)/, '刷新清单后滚动位置不丢')
  })
  test('弹窗: 验收标准、手机全屏、宿主没有编辑表单时不显示「编辑」、不再显示里程碑', () => {
    const src = read('components/admin/TaskDetailDialog.vue')
    assert.match(src, /data-test="task-ac"/)
    assert.match(src, /:fullscreen="isMobile"/)
    assert.match(src, /const hasEditForm = !!getCurrentInstance\(\)\?\.vnode\?\.props\?\.onEdit/)
    assert.match(src, /v-if="can\('task\.edit'\) && hasEditForm"/)
    assert.doesNotMatch(src, /task\.milestone|t\.milestone/)
  })
})

describe('⑤ 「里程碑」字样', () => {
  test('菜单 / 规划页 / 项目详情各栏目 / 看板 / 功能弹窗用到的中文文案里没有「里程碑」', () => {
    const zh = load('zh-CN.json')
    const files = [
      'components/admin/roadmap/RoadmapView.vue', 'components/admin/roadmap/RoadmapDocRail.vue', 'components/admin/roadmap/RoadmapDocGroups.vue',
      'components/admin/roadmap/RoadmapCanvas.vue', 'components/admin/roadmap/RoadmapSidebar.vue', 'components/admin/roadmap/TaskNode.vue',
      'components/admin/roadmap/RoadmapAiPanel.vue', 'components/admin/DocFilterSelect.vue', 'components/admin/TaskDetailDialog.vue',
      'components/admin/ProgressDashboard.vue', 'views/admin/Tasks.vue', 'views/admin/AdminLayout.vue'
    ]
    const flat = {}
    const walk = (o, p) => { for (const [k, v] of Object.entries(o)) typeof v === 'object' ? walk(v, `${p}${k}.`) : (flat[`${p}${k}`] = v) }
    walk(zh, '')
    for (const f of files) {
      const src = read(f)
      assert.doesNotMatch(src.replace(/<!--[\s\S]*?-->|\/\/.*|\/\*[\s\S]*?\*\//g, ''), /里程碑/, `${f} 里有写死的「里程碑」`)
      for (const [, key] of src.matchAll(/\$t\('([\w.]+)'/g)) {
        if (flat[key] != null) assert.doesNotMatch(flat[key], /里程碑/, `${f} 用到的 ${key}`)
      }
    }
  })
})

describe('⑥ 文案', () => {
  test('中英齐全', () => {
    const zh = load('zh-CN.json'), en = load('en.json')
    const keys = {
      roadmapDocRail: ['title', 'new', 'search_ph', 'all', 'n_functions', 'grouped', 'approved_on', 'empty_title', 'no_match'], // 0.7.8 empty → empty_title(空态拆成标题 + 上传 + 其他项目计数),
      roadmapDocGroups: ['summary', 'collapse_all', 'expand_all', 'done', 'only_this', 'orphan', 'empty'],
      roadmapView: ['pick_doc_hint', 'open_doc', 'doc_no_functions', 'doc_no_functions_hint', 'doc_no_functions_draft', 'doc_no_functions_pending', 'go_decompose', 'doc_not_found'],
      roadmapCanvas: ['nothing_to_show'], roadmapSidebar: ['prerequisite_from_another_doc_read_only'], taskNode: ['cross_doc_prerequisite', 'cross_doc_short'],
      roadmapAiPanel: ['scope_hint'], projectDetail: ['board_doc_count'], taskDetailDialog: ['acceptance', 'source_doc_line'], progressDashboard: ['doc_functions_done']
    }
    for (const [sec, ks] of Object.entries(keys)) for (const k of ks) {
      assert.ok(zh[sec]?.[k], `zh ${sec}.${k}`)
      assert.ok(en[sec]?.[k], `en ${sec}.${k}`)
    }
    assert.equal(zh.roadmapView.doc_no_functions, "这份文档还没有拆解@:{'term.feature'}")
    assert.equal(zh.roadmapView.go_decompose, "去拆解@:{'term.feature'}")
    assert.equal(zh.roadmapDocRail.new, "+ 新建@:{'term.reqdoc'}")
    assert.equal(zh.milestoneRail, undefined, '里程碑轨文案整段删除')
  })
})

describe('⑦ 浏览器验收里发现的三处', () => {
  test('规划页「看板」→ 项目看板: 先写 ?docs=&tab=board 再切栏目(否则 tab 同步 watcher 用旧 query 把 docs 覆盖掉)', () => {
    const src = read('views/admin/AdminProjectDetail.vue')
    const at = src.indexOf('async function goBoardFromRoadmap')
    const fn = at < 0 ? '' : src.slice(at, src.indexOf('\n}\n', at))
    assert.ok(fn, 'goBoardFromRoadmap 是 async')
    assert.ok(fn.indexOf('await router.replace') > -1 && fn.indexOf('await router.replace') < fn.indexOf("activeTab.value = 'board'"), '先等 URL 写好再切栏目')
    assert.match(fn, /q\.docs = v/)
  })
  test('左侧文档列表: 选中项(刚上传的草稿排在末尾)滚进列表可视区, 只滚列表容器不滚整页', () => {
    const src = read('components/admin/roadmap/RoadmapDocRail.vue')
    assert.match(src, /ref="rootEl"/)
    assert.match(src, /function revealActive\(\)/)
    assert.match(src, /sc === document\.body \|\| sc === document\.documentElement\) return/)
    assert.match(src, /watch\(\(\) => \[props\.modelValue, visible\.value\.length\], revealActive, \{ flush: 'post' \}\)/)
  })
  test('中等宽度(1440 项目页规划区约 840px)文档列表仍在左侧, 只有 ≤720 才叠到上方', () => {
    const src = read('components/admin/roadmap/RoadmapView.vue')
    const mid = src.slice(src.indexOf('@container (max-width: 1040px)'), src.indexOf('@container (max-width: 720px)'))
    assert.match(mid, /grid-template-columns: 210px minmax\(0, 1fr\)/)
    assert.doesNotMatch(mid, /\.rm-rail-col \{ grid-column: 1 \/ -1/)
  })
})
