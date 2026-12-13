// 0.7.4 功能 ↔ 需求文档 双向可见 + 功能看板按需求文档筛选
//   ① 纯函数: ?doc= 解析 / 拼接、文档显示名、下拉选项(选项目收窄, 已选保留)、跳转地址、原文摘录排版
//   ② 页面: 功能列表「来源文档」列 + 卡片来源行、看板「需求文档」多选进 URL、功能详情来源行、文档功能清单「打开功能」+ ?fn= 高亮
//   ③ 文案中英齐全, 没有 vue-i18n 特殊字符
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { compileView } from '../helpers/sfc-render.js'
import {
  parseDocQuery, docQueryValue, docLabel, docFilterOptions, docLinkOf, excerptText, activeFilterCount
} from '../../src/utils/taskDocSource.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))

describe('① taskDocSource 纯函数', () => {
  test('?doc= 解析: 逗号多值、去重、只认数字和 none; 拼回去', () => {
    assert.deepEqual(parseDocQuery('408,527, 408'), ['408', '527'])
    assert.deepEqual(parseDocQuery('none,abc,12'), ['none', '12'])
    assert.deepEqual(parseDocQuery(['408', '528']), ['408', '528'])
    assert.deepEqual(parseDocQuery(undefined), [])
    assert.equal(docQueryValue(['408', '527']), '408,527')
    assert.equal(docQueryValue([]), '')
  })
  test('文档显示名 = 编号 + 标题; 没编号只给标题', () => {
    assert.equal(docLabel({ docNo: 'RD-0002', title: '装箱系统 需求文档 v1' }), 'RD-0002 装箱系统 需求文档 v1')
    assert.equal(docLabel({ docNo: null, title: '只有标题' }), '只有标题')
    assert.equal(docLabel(null), '')
  })
  test('下拉选项: 选了项目只列该项目文档, 已选中的始终保留, 顺序不变', () => {
    const docs = [{ id: '528', projectId: '11714', count: 8 }, { id: '527', projectId: '1090', count: 5 }, { id: '408', projectId: '11336', count: 3 }]
    assert.deepEqual(docFilterOptions(docs, {}).map(d => d.id), ['528', '527', '408'])
    assert.deepEqual(docFilterOptions(docs, { projectId: '11336' }).map(d => d.id), ['408'])
    assert.deepEqual(docFilterOptions(docs, { projectId: '11336', selected: ['528'] }).map(d => d.id), ['528', '408'])
  })
  test('跳转地址: 文档详情 + ?fn=功能 id(高亮这条)', () => {
    assert.deepEqual(docLinkOf('408', '14009'), { path: '/admin/requirement-docs/408', query: { fn: '14009' } })
    assert.deepEqual(docLinkOf(408), { path: '/admin/requirement-docs/408', query: {} })
  })
  test('原文摘录: 表格行去首尾竖线; 转义竖线 / <br> 还原; 列表项去符号', () => {
    assert.equal(excerptText('| P1 | F-03 | 箱号扫码录入 | 能扫 |'), 'P1 | F-03 | 箱号扫码录入 | 能扫')
    assert.equal(excerptText('| F-1 | a\\|b | x<br>y |'), 'F-1 | a|b | x y')
    assert.equal(excerptText('- F2 退出：一键'), 'F2 退出：一键')
    assert.equal(excerptText('1) 登录'), '登录')
    assert.equal(excerptText(''), '')
  })
  test('生效的筛选数: 空串 / 空数组不算', () => {
    assert.equal(activeFilterCount(['', [], 'x', ['408'], null]), 2)
  })
})

describe('② 页面接线', () => {
  test('功能页: 来源文档列(点进文档 / 手工创建灰字) + 卡片来源行, 都截断并悬浮全名', () => {
    const src = read('views/admin/Tasks.vue')
    assert.match(src, /:label="\$t\('tasks\.source_doc'\)"/)
    assert.match(src, /data-test="row-reqdoc"/)
    assert.match(src, /data-test="row-manual"/)
    assert.match(src, /data-test="card-reqdoc"/)
    assert.match(src, /:to="docLinkOf\(row\.requirementDoc\.id, row\.id\)"/)
    assert.match(src, /:title="docLabel\(t\.requirementDoc\)"/)
    assert.match(src, /@click\.stop/, '点来源文档不触发行 / 卡片的打开详情')
    assert.match(src, /\.task-doc-name \{[^}]*text-overflow: ellipsis/)
    assert.match(src, /\.src-doc \{[^}]*-webkit-line-clamp: 2/)
    assert.equal(typeof compileView('views/admin/Tasks.vue'), 'function')
  })
  test('看板筛选: 需求文档多选(文档名 + 功能数), 传 requirementDocId, 进 URL ?doc=, 重置清空', () => {
    const src = read('views/admin/Tasks.vue')
    // 0.7.6 下拉抽成 DocFilterSelect(项目看板同款), data-test 不变
    assert.match(src, /<DocFilterSelect v-model="filterDocIds"[^>]*test-id="filter-reqdoc"/)
    const sel = read('components/admin/DocFilterSelect.vue')
    assert.match(sel, /:model-value="modelValue" multiple/)
    assert.match(sel, /tasks\.filter_reqdoc_count', \{ n: d\.count \}/)
    assert.match(sel, /:fit-input-width="true"/, '下拉宽度跟输入框走, 375 下不撑破')
    assert.match(src, /params\.requirementDocId = docQueryValue\(filterDocIds\.value\)/)
    assert.match(src, /q\.doc = docQueryValue\(filterDocIds\.value\)/)
    assert.match(src, /filterDocIds\.value = parseDocQuery\(q\.doc \|\| q\.docs\)/, '0.7.6 ?docs= 也认')
    assert.match(src, /filterDocIds\.value = \[\]/)
    assert.match(src, /useDocFilters\(\)/)
    assert.match(read('composables/useDocFilters.js'), /fde\.tasks\.filters\(params\)/)
    // 0.7.5 下拉样式挪到共用的 assets/doc-filter-popper.css(规划页也用)
    assert.match(src, /import '@\/assets\/doc-filter-popper\.css'/)
    assert.match(readFileSync(new URL('../../src/assets/doc-filter-popper.css', import.meta.url), 'utf8'), /\.task-doc-popper \{ max-width: calc\(100vw - 16px\); \}/)
    assert.match(read('api/index.js'), /filters: \(params = \{\}\) => \{[\s\S]*?\/api\/fde\/tasks\/filters/)
  })
  test('功能详情: 来源文档 · 第几节第几条 + 原文; 没挂文档显示手工创建', () => {
    const src = read('components/admin/TaskDetailDialog.vue')
    assert.match(src, /data-test="task-reqdoc-pos"/)
    assert.match(src, /data-test="task-reqdoc-quote"/)
    assert.match(src, /data-test="task-reqdoc-manual"/)
    assert.match(src, /taskDetailDialog\.source_pos', \{ s: ex\.sectionNo, i: ex\.index \}/)
  })
  test('需求文档详情: 清单每行「打开功能」→ 就地弹功能详情(0.7.6, 不再跳 /admin/tasks); ?fn= 进来高亮这条; 负责人用后端 assigneeName', () => {
    const src = read('views/admin/reqdocs/RequirementDocDetail.vue')
    assert.match(src, /data-test="rdd-fn-open"/)
    assert.doesNotMatch(src, /path: '\/admin\/tasks', query: \{ open:/)
    assert.match(src, /<TaskDetailDialog v-model="fnDialog\.open" :task-id="fnDialog\.id"/)
    assert.match(src, /async function focusFunctionFromQuery\(\)/)
    assert.match(src, /route\.query\.fn/)
    assert.match(src, /row\.assigneeName \|\| assigneeName\(row\.assigneeId\)/)
    assert.equal(typeof compileView('views/admin/reqdocs/RequirementDocDetail.vue'), 'function')
  })
})

describe('③ 文案', () => {
  const NEW = {
    tasks: ['source_doc', 'manual_created', 'manual_created_hint', 'filter_reqdoc', 'filter_reqdoc_ph', 'filter_reqdoc_count', 'filter_reqdoc_empty', 'filters_active', 'open_source_doc'],
    taskDetailDialog: ['belongs_reqdoc', 'source_pos', 'source_item', 'source_quote', 'source_manual', 'source_doc_deleted', 'source_go_hint'],
    reqdoc: ['open_function', 'open_function_hint', 'fn_located', 'fn_not_found']
  }
  test('中英齐全, 没有 | @ 特殊字符', () => {
    for (const f of ['zh-CN.json', 'en.json']) {
      const d = load(f)
      for (const [sec, ks] of Object.entries(NEW)) {
        for (const k of ks) {
          const v = d[sec][k]
          assert.ok(typeof v === 'string' && v.length, `${f} ${sec}.${k}`)
          assert.doesNotMatch(v, /[|@]/, `${f} ${sec}.${k}`)
        }
      }
    }
    const zh = load('zh-CN.json')
    assert.equal(zh.tasks.source_doc, '来源文档')
    assert.equal(zh.tasks.manual_created, '手工创建')
    assert.equal(zh.taskDetailDialog.source_pos, '第 {s} 节 第 {i} 条')
  })
})
