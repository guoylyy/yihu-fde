// 0.7.5 新审批通过的需求文档必须出现在筛选里(哪怕还没有功能)
//   ① 纯函数: 状态徽标 / 0 条判定 / 选中的文档全是 0 条时的引导对象
//   ② 页面: 看板下拉(徽标 + 0 条置灰仍可选 + 顶部汇总)、空态引导 + 直达文档按钮、规划页同款筛选 + ?doc=、文档详情批准后可首次拆解
//   ③ 文案中英齐全
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { compileView } from '../helpers/sfc-render.js'
import { docBadge, isEmptyDoc, emptyDocGuide, docFilterOptions } from '../../src/utils/taskDocSource.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))

const DOCS = [
  { id: '901', status: 'APPROVED', count: 3, projectId: '1' },
  { id: '902', status: 'APPROVED', count: 0, projectId: '1' },
  { id: '903', status: 'PENDING_REVIEW', count: 0, projectId: '1' },
  { id: '904', status: 'DRAFT', count: 0, projectId: '2' },
  { id: '905', status: 'LEGACY', count: 0, projectId: '2' }
]

describe('① 纯函数', () => {
  test('徽标: 已批准 / 待审批 / 草稿 / 历史 / 已驳回 各一种样式, 未知状态按草稿', () => {
    assert.deepEqual(docBadge('APPROVED'), { key: 'tasks.doc_badge.approved', cls: 'doc-badge--approved' })
    assert.deepEqual(docBadge('PENDING_REVIEW'), { key: 'tasks.doc_badge.pending', cls: 'doc-badge--pending' })
    assert.deepEqual(docBadge('DRAFT'), { key: 'tasks.doc_badge.draft', cls: 'doc-badge--draft' })
    assert.deepEqual(docBadge('LEGACY'), { key: 'tasks.doc_badge.legacy', cls: 'doc-badge--legacy' })
    assert.deepEqual(docBadge('REJECTED'), { key: 'tasks.doc_badge.rejected', cls: 'doc-badge--rejected' })
    assert.equal(docBadge('WHAT').cls, 'doc-badge--draft')
    assert.equal(new Set(['APPROVED', 'PENDING_REVIEW', 'DRAFT'].map(s => docBadge(s).cls)).size, 3, '三种颜色区分')
  })
  test('0 条判定', () => {
    assert.equal(isEmptyDoc({ count: 0 }), true)
    assert.equal(isEmptyDoc({ count: 2 }), false)
    assert.equal(isEmptyDoc(null), false)
  })
  test('0 条的文档不被下拉过滤掉(修复点)', () => {
    assert.deepEqual(docFilterOptions(DOCS, {}).map(d => d.id), ['901', '902', '903', '904', '905'])
    assert.deepEqual(docFilterOptions(DOCS, { projectId: '2' }).map(d => d.id), ['904', '905'])
  })
  test('引导: 选中的文档全是 0 条 → 第一份; 有一份有功能 / 选了手工创建 / 没选 / 选项还没到 → null', () => {
    assert.equal(emptyDocGuide(['902'], DOCS).id, '902')
    assert.equal(emptyDocGuide(['903', '904'], DOCS).id, '903')
    assert.equal(emptyDocGuide(['902', '901'], DOCS), null)
    assert.equal(emptyDocGuide(['none'], DOCS), null)
    assert.equal(emptyDocGuide(['902', 'none'], DOCS), null)
    assert.equal(emptyDocGuide([], DOCS), null)
    assert.equal(emptyDocGuide(['902'], []), null)
  })
})

describe('② 页面接线', () => {
  test('看板下拉: 徽标 + 0 条置灰仍可选 + 顶部汇总; 下拉样式共用', () => {
    // 0.7.6 下拉抽成 DocFilterSelect(全局 + 项目看板共用), 汇总走 useDocFilters
    const src = read('components/admin/DocFilterSelect.vue')
    assert.match(src, /class="doc-badge" :class="docBadge\(d\.status\)\.cls"/)
    assert.match(src, /:class="\{ 'is-empty': isEmptyDoc\(d\) \}"/)
    assert.doesNotMatch(src, /<el-option v-for="d in docs"[^>]*:disabled/, '0 条的不禁用')
    assert.match(src, /:data-test="`\$\{testId\}-summary`"/)
    assert.match(src, /tasks\.filter_reqdoc_summary', summary/)
    assert.match(read('views/admin/Tasks.vue'), /:summary="docSummary"/)
    assert.match(read('composables/useDocFilters.js'), /approvedCount: r\.approvedCount/)
    const css = read('assets/doc-filter-popper.css')
    for (const k of ['approved', 'pending', 'draft', 'legacy']) assert.match(css, new RegExp(`\\.doc-badge--${k} \\{`))
    assert.match(css, /\.doc-opt\.is-empty \.doc-opt-name/)
    assert.match(css, /\.doc-opt-count \{[^}]*white-space: nowrap/, '右侧条数不换行')
    assert.match(css, /\.doc-opt-name \{[^}]*text-overflow: ellipsis/, '文档名过长截断')
  })
  test('空态: 选中 0 条文档 → 引导文案 + 直达文档按钮, 不显示空看板 / 空列表', () => {
    const src = read('views/admin/Tasks.vue')
    assert.match(src, /data-test="doc-empty-guide"/)
    assert.match(src, /tasks\.doc_empty_guide', \{ name: docLabel\(guideDoc\) \}/)
    assert.match(src, /:to="docLinkOf\(guideDoc\.id\)" data-test="doc-empty-guide-go"/)
    assert.match(src, /v-if="!viewArchived && !guideDoc" class="kanban"/)
    assert.match(src, /const guideDoc = computed\(\(\) => \(loading\.value \|\| list\.value\.length \? null : emptyDocGuide\(filterDocIds\.value, allDocOptions\.value\)\)\)/)
    assert.equal(typeof compileView('views/admin/Tasks.vue'), 'function')
  })
  test('规划页: 左侧文档列表(项目内, 0.7.6 替代下拉) → roadmap?requirementDocId=, 0 条引导, 选中进 URL ?doc=', () => {
    const src = read('components/admin/roadmap/RoadmapView.vue')
    assert.match(src, /<RoadmapDocRail/)
    assert.match(src, /loadDocFilters\(\{ projectId: props\.projectId, includeVoided: showVoided\.value \}\)/)
    assert.match(src, /\{ requirementDocId: docId\.value \}/)
    assert.match(src, /data-test="rm-doc-empty-guide"/)
    assert.match(src, /emit\('doc-change', v \|\| ''\)/)
    assert.match(src, /import '@\/assets\/doc-filter-popper\.css'/)
    assert.equal(typeof compileView('components/admin/roadmap/RoadmapView.vue'), 'function')
    const pd = read('views/admin/AdminProjectDetail.vue')
    assert.match(pd, /:initial-doc-id="String\(route\.query\.doc \|\| ''\)" @doc-change="onRoadmapDocChange"/)
    assert.match(pd, /function onRoadmapDocChange\(docId\)/)
  })
  test('从 /requirement-docs/new 上传后去新文档详情, 不被关弹窗时的「回列表」覆盖', () => {
    const src = read('views/admin/reqdocs/RequirementDocs.vue')
    assert.match(src, /if \(!v && isNewRoute\(\) && !justCreated\) router\.replace/)
    assert.match(src, /function onCreated\(data\) \{\n  justCreated = true/)
  })
  test('文档详情: 批准后还没功能可以首次拆解(按钮条件与后端一致)', () => {
    assert.match(read('views/admin/reqdocs/reqDocUtils.js'), /extract: \(editable \|\| \(doc\.status === 'APPROVED' && doc\.functionCount === 0\)\) && can\('task\.create'\)/)
  })
})

describe('③ 文案', () => {
  test('中英齐全; 空态文案按老板给的口径', () => {
    for (const f of ['zh-CN.json', 'en.json']) {
      const t = load(f).tasks
      for (const k of ['filter_reqdoc_summary', 'doc_empty_guide', 'doc_empty_guide_pending', 'doc_empty_guide_go', 'filter_reqdoc_empty']) {
        assert.ok(typeof t[k] === 'string' && t[k].length, `${f} tasks.${k}`)
        assert.doesNotMatch(t[k], /[|@]/, `${f} tasks.${k}`)
      }
      for (const k of ['approved', 'pending', 'draft', 'legacy', 'rejected']) assert.ok(t.doc_badge?.[k], `${f} tasks.doc_badge.${k}`)
      assert.match(t.doc_empty_guide, /\{name\}/)
    }
    const zh = load('zh-CN.json').tasks
    assert.equal(zh.doc_empty_guide, '「{name}」还没有拆解功能，去文档详情 → 功能清单 → 从文档生成功能')
    assert.deepEqual(zh.doc_badge, { approved: '已批准', pending: '待审批', draft: '草稿', legacy: '历史', rejected: '已驳回', voided: '已作废' })
    assert.equal(zh.filter_reqdoc_count, '{n} 条')
  })
})
