// 0.7.2 需求文档解析来源 + 0 条时的三条路: 纯逻辑(来源文案 / 422 识别 / 手工草稿) + 页面接线 + 文案
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractSourceText, extractFailure, manualDraft, EXTRACT_STRATEGIES } from '../../src/views/admin/reqdocs/reqDocUtils.js'
import { compileView } from '../helpers/sfc-render.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(read(`locales/${f}`))
const fill = (tpl, p) => tpl.replace(/\{(\w+)\}/g, (_, k) => String(p[k]))

test('来源文案: 「从「## 三、功能需求」解析出 12 条（按表格）」; 没有章节就说「从正文」; 不认识的策略不显示', () => {
  const zh = load('zh-CN.json').reqdoc
  const s = extractSourceText({ strategy: 'S2', sectionTitle: '## 三、功能需求', total: 12 })
  assert.equal(s.key, 'reqdoc.extract_src')
  assert.equal(fill(zh.extract_src, { ...s.params, how: zh.extract_how.S2 }), '从「## 三、功能需求」解析出 12 条（按表格）')
  const s4 = extractSourceText({ strategy: 'S4', sectionTitle: '## 本期交付', items: [1, 2, 3, 4, 5] })
  assert.equal(fill(zh.extract_src, { ...s4.params, how: zh.extract_how.S4 }), '从「## 本期交付」解析出 5 条（按列表）')
  const s3 = extractSourceText({ strategy: 'S3', sectionTitle: null, total: 4 })
  assert.equal(s3.key, 'reqdoc.extract_src_nosec')
  assert.equal(fill(zh.extract_src_nosec, { ...s3.params, how: zh.extract_how.S3 }), '从正文解析出 4 条（全文找表）')
  assert.equal(extractSourceText(null), null)
  assert.equal(extractSourceText({ strategy: 'S9' }), null)
  assert.deepEqual(EXTRACT_STRATEGIES, ['S1', 'S2', 'S3', 'S4', 'SP'])  // 0.8.0 SP = PDF 文字行
})

test('422 NO_FUNCTION_TABLE → 取 details(标题 / 跳过原因 / 建议); 别的错误返回 null', () => {
  const err = Object.assign(new Error('x'), {
    data: { code: 8305, error: 'NO_FUNCTION_TABLE', details: { headings: ['# a'], skippedHeadings: [{ title: '# a', line: 1, reason: 'DOC_TITLE' }], suggestion: '建议' } }
  })
  assert.deepEqual(extractFailure(err), { headings: ['# a'], skippedHeadings: [{ title: '# a', line: 1, reason: 'DOC_TITLE' }], suggestion: '建议' })
  assert.deepEqual(extractFailure(Object.assign(new Error('x'), { data: { error: 'NO_FUNCTION_TABLE' } })), { headings: [], skippedHeadings: [], suggestion: '' })
  assert.equal(extractFailure(Object.assign(new Error('x'), { data: { error: 'DOC_NOT_EDITABLE' } })), null)
  assert.equal(extractFailure(new Error('网络错误')), null)
})

test('手工添加: 名称去空格、空名不加; 形状和解析出来的草稿一致(确认入库直接能用)', () => {
  assert.deepEqual(manualDraft('  装箱日报  ', 0), { itemNo: null, name: '装箱日报', description: null, interaction: null, acceptanceCriteria: null, priority: 'MEDIUM', priorityRaw: null, line: 0, manual: 1 })
  assert.equal(manualDraft('   '), null)
  assert.equal(manualDraft(null), null)
  assert.equal(manualDraft('x'.repeat(300)).name.length, 200)
})

test('详情页接线: 来源条 / 0 条三条路(改标题 · 四列表格 · 手工添加) / 422 不再只弹错; 模板能编译', () => {
  const src = read('views/admin/reqdocs/RequirementDocDetail.vue')
  assert.match(src, /data-test="rdd-extract-src"/)
  assert.match(src, /data-test="rdd-extract-zero"/)
  for (const t of ['rdd-zero-way-heading', 'rdd-zero-way-table', 'rdd-zero-way-manual', 'rdd-add-manual', 'rdd-zero-headings', 'rdd-add-manual-more']) {
    assert.match(src, new RegExp(`data-test="${t}"`), t)
  }
  const fn = src.slice(src.indexOf('async function doExtract'), src.indexOf('async function addManual'))
  assert.match(fn, /extractFailure\(e\)/)
  assert.match(fn, /drafts\.value = \[\]/, '422 时进入空草稿, 显示三条路')
  assert.match(fn, /if \(!fail\) \{ ElMessage\.error/, '只有别的错误才弹错')
  assert.equal(typeof compileView('views/admin/reqdocs/RequirementDocDetail.vue'), 'function')
})

test('文案: 中英都有, 三条路说清楚; 理由四种都有', () => {
  const zh = load('zh-CN.json').reqdoc
  const en = load('en.json').reqdoc
  for (const k of ['extract_src', 'extract_src_nosec', 'extract_draft_tip', 'extract_skipped', 'extract_zero_title', 'extract_way_heading', 'extract_way_table', 'extract_way_manual', 'extract_add_manual', 'extract_headings']) {
    assert.ok(zh[k] && en[k], k)
  }
  assert.match(zh.extract_way_heading, /含「功能」二字/)
  assert.match(zh.extract_way_table, /编号 \/ 名称 \/ 说明 \/ 交互要求 \/ 验收标准/)
  assert.deepEqual(Object.keys(zh.extract_reason).sort(), ['DOC_TITLE', 'EXCLUDED', 'NOT_MATCHED', 'NO_TABLE'])
  assert.deepEqual(Object.keys(en.extract_how), ['S1', 'S2', 'S3', 'S4', 'SP'])
})
