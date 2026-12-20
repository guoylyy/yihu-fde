// 0.8.3 Word(.docx) 需求文档里的图片(前端)
//   ① 纯函数: 「重新解析」按钮口径(docx + 原件在 + 未作废 + 未批准(0.8.4 已批准改走补图) + task.edit) / 结果提示 / 点图放大的列表与下标
//   ② 接线: 详情页顶部按钮调 POST /:id/reparse-docx, 成功后重拉详情; 正文图片点击 → el-image-viewer
//   ③ 渲染: Markdown 图片地址补部署前缀(withBase), 懒加载; 样式 max-width:100% + height:auto(375 不溢出)
//   ④ 文案中英齐全
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { canReparseDocx, reparseDocxMessage, imagePreview, docActions } from '../../src/views/admin/reqdocs/reqDocUtils.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')
const canAll = () => true
const canNone = () => false
const DOCX = { id: 1, docType: 'DOCX', originalUrl: '/uploads/fde/2026-12-20/a.docx', status: 'DRAFT', createdBy: 9 }

describe('① 纯函数', () => {
  test('canReparseDocx: docx + 原件在 + 未作废 + task.edit 才给; 已批准不给(0.8.4 走「重新解析（补图）」)', () => {
    for (const status of ['DRAFT', 'PENDING_REVIEW', 'REJECTED', 'LEGACY']) assert.equal(canReparseDocx({ ...DOCX, status }, canAll), true, status)
    assert.equal(canReparseDocx({ ...DOCX, status: 'APPROVED' }, canAll), false, '已批准')
    assert.equal(canReparseDocx({ ...DOCX, status: 'VOIDED' }, canAll), false, '已作废')
    assert.equal(canReparseDocx({ ...DOCX, voided: true }, canAll), false)
    assert.equal(canReparseDocx({ ...DOCX, docType: 'MD' }, canAll), false, 'md')
    assert.equal(canReparseDocx({ ...DOCX, docType: 'PDF' }, canAll), false, 'pdf')
    assert.equal(canReparseDocx({ ...DOCX, originalUrl: null }, canAll), false, '原件不在')
    assert.equal(canReparseDocx(DOCX, canNone), false, '没有 task.edit')
    assert.equal(canReparseDocx(DOCX, p => p === 'task.edit'), true)
    assert.equal(canReparseDocx(null, canAll), false)
  })

  test('docActions 带出 reparseDocx', () => {
    assert.equal(docActions(DOCX, { userId: 1, role: 'FDE_ENGINEER', can: canAll }).reparseDocx, true)
    assert.equal(docActions({ ...DOCX, docType: 'MD' }, { userId: 1, can: canAll }).reparseDocx, false)
  })

  test('reparseDocxMessage: 补了 n 张 / 没变化', () => {
    assert.deepEqual(reparseDocxMessage({ changed: true, added: 2 }), { key: 'reqdoc.reparse_docx_done', params: { n: 2 } })
    assert.deepEqual(reparseDocxMessage({ changed: false, added: 0 }), { key: 'reqdoc.reparse_docx_nochange', params: {} })
    assert.equal(reparseDocxMessage(null).key, 'reqdoc.reparse_docx_nochange')
  })

  test('imagePreview: 正文所有图片地址 + 被点那张的下标', () => {
    const a = { src: 'http://x/uploads/1.png' }
    const b = { src: 'http://x/uploads/2.jpg', currentSrc: 'http://x/uploads/2.jpg' }
    const root = { querySelectorAll: () => [a, b] }
    assert.deepEqual(imagePreview(root, b), { urls: ['http://x/uploads/1.png', 'http://x/uploads/2.jpg'], index: 1 })
    assert.deepEqual(imagePreview(root, { src: 'other' }).index, 0)
    assert.deepEqual(imagePreview(null, a), { urls: [], index: 0 })
  })
})

describe('② 接线', () => {
  const detail = read('views/admin/reqdocs/RequirementDocDetail.vue')
  test('详情页: 顶部「重新解析」按 acts.reparseDocx 显示, 调 reparseDocx, 有变化重拉详情', () => {
    assert.match(detail, /v-if="acts\.reparseDocx"/)
    assert.match(detail, /data-test="rdd-reparse-docx"/)
    assert.match(detail, /fde\.requirementDocs\.reparseDocx\(doc\.value\.id\)/)
    assert.match(detail, /if \(r\.changed\) await reload\(\)/)
  })
  test('正文图片点击放大: el-image-viewer + imagePreview', () => {
    assert.match(detail, /<el-image-viewer v-if="imgViewer" :url-list="imgViewer\.urls" :initial-index="imgViewer\.index"/)
    assert.match(detail, /e\.target\?\.tagName === 'IMG'/)
  })
  test('API: POST /api/fde/requirement-docs/:id/reparse-docx', () => {
    assert.match(read('api/index.js'), /reparseDocx: \(id\) => request\(`\/api\/fde\/requirement-docs\/\$\{id\}\/reparse-docx`, \{ method: 'POST'/)
  })
})

describe('③ 渲染', () => {
  test('safeMarkdown: <img> 地址走 withBase(装在 /apps/<code> 下也能显示) + loading=lazy', () => {
    const s = read('utils/safeMarkdown.js')
    assert.match(s, /import \{ withBase \} from '\.\/base\.js'/)
    assert.match(s, /img\.setAttribute\('src', withBase\(src\)\)/)
    assert.match(s, /img\.setAttribute\('loading', 'lazy'\)/)
  })
  test('样式: 图片 max-width:100% + height:auto; 详情页可点放大', () => {
    const css = read('views/admin/reqdocs/ReqDocEditorDialog.vue')
    assert.match(css, /\.rd-md img \{ max-width: 100%; height: auto;/)
    assert.match(css, /\.rdd-md img \{ cursor: zoom-in; \}/)
  })
})

describe('④ 文案', () => {
  test('中英都有', () => {
    for (const k of ['btn_reparse_docx', 'reparse_docx_tip', 'reparse_docx_done', 'reparse_docx_nochange']) {
      assert.ok(zh.reqdoc[k], `zh ${k}`)
      assert.ok(en.reqdoc[k], `en ${k}`)
    }
    assert.match(zh.reqdoc.reparse_docx_done, /\{n\}/)
    assert.match(en.reqdoc.reparse_docx_done, /\{n\}/)
  })
})
