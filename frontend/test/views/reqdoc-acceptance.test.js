// 0.8.7 需求文档验收(前端)
//   ① 纯函数: 签字件白名单 / 大小预检(与后端同口径)、附件分区、验收区按钮显隐、打开清单(打印新窗口 / Excel 下载)、上传走 /acceptance-file 字段 file
//   ② 渲染: 未验收(灰) / 已验收 · 日期 · 人(绿) + 取消验收; 空态文案; 有签字件才出「标记验收通过」; 作废只读
//   ③ 接线: 详情页「附件」下挂验收区; 附件区不再列签字件; 列表已验收小绿标(未验收不出); API 两个方法
//   ④ 文案中英齐全
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { compileView, renderView } from '../helpers/sfc-render.js'
import {
  ACCEPT_EXTS, ACCEPT_MAX_BYTES, precheckAcceptance, acceptanceFiles, plainFiles, acceptanceUi, openChecklist, uploadAcceptanceFile
} from '../../src/views/admin/reqdocs/reqDocAccept.js'
import { ACCEPTANCE_EXTS, ACCEPTANCE_MAX_BYTES } from '../../../backend/src/services/reqdocAcceptance.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

describe('① 纯函数', () => {
  test('与后端同口径: 白名单 / 上限; precheck 放行 pdf/jpg/png/docx/xlsx, 拒 html / 超 20MB', () => {
    assert.deepEqual(ACCEPT_EXTS, ACCEPTANCE_EXTS)
    assert.equal(ACCEPT_MAX_BYTES, ACCEPTANCE_MAX_BYTES)
    for (const n of ['a.pdf', 'b.JPG', 'c.png', 'd.docx', 'e.xlsx']) assert.equal(precheckAcceptance({ name: n, size: 1 }), null, n)
    assert.equal(precheckAcceptance({ name: 'x.html', size: 1 }).key, 'reqdocAccept.err_type')
    assert.equal(precheckAcceptance({ name: 'x.pdf', size: ACCEPT_MAX_BYTES + 1 }).key, 'reqdocAccept.err_size')
  })

  test('附件分区: kind=ACCEPTANCE 进验收区, 其余(含老数据没 kind)留在附件区', () => {
    const list = [{ id: 1, kind: 'FILE' }, { id: 2, kind: 'ACCEPTANCE' }, { id: 3 }]
    assert.deepEqual(acceptanceFiles(list).map(a => a.id), [2])
    assert.deepEqual(plainFiles(list).map(a => a.id), [1, 3])
  })

  test('acceptanceUi: 有签字件 + 能标记 → 标记按钮; 没签字件 → 提示; 已验收 → 取消; 作废 → 全只读', () => {
    const can = { canAccept: true, canUploadAcceptance: true }
    assert.deepEqual(acceptanceUi({ viewer: can }, []), { accepted: false, readonly: false, canDownload: true, canUpload: true, canMark: false, needFileHint: true, canUnaccept: false })
    assert.equal(acceptanceUi({ viewer: can }, [{}]).canMark, true)
    assert.equal(acceptanceUi({ viewer: { canUploadAcceptance: true } }, [{}]).canMark, false, '能传不能标(PM)')
    const acc = acceptanceUi({ viewer: can, accepted: true }, [{}])
    assert.deepEqual([acc.canMark, acc.canUnaccept], [false, true])
    const voided = acceptanceUi({ viewer: can, voided: true, accepted: true }, [{}])
    assert.deepEqual([voided.readonly, voided.canDownload, voided.canUpload, voided.canMark, voided.canUnaccept], [true, false, false, false, false])
    const eng = acceptanceUi({ viewer: {} }, [])
    assert.deepEqual([eng.canDownload, eng.canUpload, eng.canMark, eng.needFileHint], [true, false, false, false])
  })

  test('openChecklist: html 先开空窗口再跳打印视图; xlsx 用 <a> 下载; 换票失败关掉空窗口', async () => {
    const opened = []
    const w = { location: { href: '' }, close() { this.closed = true } }
    const win = { open: (...a) => { opened.push(a); return w } }
    const clicks = []
    const doc = { body: { appendChild() {} }, createElement: () => ({ click() { clicks.push(this.href) }, remove() {} }) }
    const getTicket = async id => ({ xlsxUrl: `/x/${id}.xlsx`, htmlUrl: `/x/${id}.html` })
    assert.equal(await openChecklist(7, 'html', getTicket, { win, doc }), '/x/7.html')
    assert.equal(w.location.href, '/x/7.html')
    assert.equal(opened.length, 1)
    await openChecklist(7, 'xlsx', getTicket, { win, doc })
    assert.deepEqual(clicks, ['/x/7.xlsx'])
    assert.equal(opened.length, 1, 'xlsx 不开窗口')
    const w2 = { location: {}, close() { this.closed = true } }
    await assert.rejects(openChecklist(7, 'html', async () => { throw new Error('作废') }, { win: { open: () => w2 }, doc }), /作废/)
    assert.equal(w2.closed, true)
  })

  test('uploadAcceptanceFile: POST /acceptance-file, 字段名 file', async () => {
    const sent = {}
    globalThis.XMLHttpRequest = class {
      constructor() { this.upload = {} }
      open(m, u) { sent.method = m; sent.url = u }
      setRequestHeader() {}
      send(fd) { sent.fields = [...fd.keys()]; this.status = 200; this.responseText = JSON.stringify({ code: 0, data: { id: 1, kind: 'ACCEPTANCE' } }); this.onload() }
    }
    const d = await uploadAcceptanceFile(9, new Blob(['x']), { token: 't' })
    delete globalThis.XMLHttpRequest
    assert.equal(d.kind, 'ACCEPTANCE')
    assert.deepEqual([sent.method, sent.url, sent.fields], ['POST', '/api/fde/requirement-docs/9/acceptance-file', ['file']])
  })
})

describe('② 渲染验收区', () => {
  const view = compileView('views/admin/reqdocs/ReqDocAcceptance.vue')
  const base = {
    doc: { id: 1, accepted: false, viewer: {} }, files: [], loading: false, loadError: '', busy: '', progress: 0, picker: null,
    ui: acceptanceUi({ viewer: {} }, []), acceptedDay: '', ACCEPT_INPUT: '.pdf',
    fmtSize: n => `${n} B`, fmtTime: () => '2026-12-26 10:00', kindOf: () => 'pdf', badgeOf: () => 'PDF',
    openSheet() {}, onPick() {}, open() {}, remove() {}, accept() {}, unaccept() {}, load() {}
  }
  const files = [{ id: 5, kind: 'ACCEPTANCE', fileName: '验收清单-已签字.pdf', sizeBytes: 1024, uploadedByName: '张三', uploadedAt: 'x', preview: true, canDelete: true }]

  test('未验收(灰) + 空态 + 两个生成按钮; 工程师视角没有上传 / 标记', async () => {
    const html = await renderView(view, base)
    assert.match(html, /class="rdac-state" data-test="rdac-state"><b>Not accepted<\/b>/)
    assert.match(html, new RegExp(esc(en.reqdocAccept.empty.replace(/'/g, '&#39;'))))
    assert.match(html, /data-test="rdac-xlsx"/)
    assert.match(html, /data-test="rdac-print"/)
    assert.doesNotMatch(html, /data-test="rdac-upload"|data-test="rdac-accept"|data-test="rdac-unaccept"/)
  })

  test('负责人: 没签字件 → 上传 + 提示; 有签字件 → 「标记验收通过」+ 列表行', async () => {
    const doc = { id: 1, accepted: false, viewer: { canAccept: true, canUploadAcceptance: true } }
    const a = await renderView(view, { ...base, doc, ui: acceptanceUi(doc, []) })
    assert.match(a, /data-test="rdac-upload"/)
    assert.match(a, /data-test="rdac-need-file"/)
    assert.doesNotMatch(a, /data-test="rdac-accept"/)
    const b = await renderView(view, { ...base, doc, files, ui: acceptanceUi(doc, files) })
    assert.match(b, /data-test="rdac-accept"/)
    assert.match(b, /Mark as accepted/)
    assert.equal((b.match(/data-test="rdac-item"/g) || []).length, 1)
    assert.match(b, /验收清单-已签字\.pdf/)
    assert.match(b, /data-test="rdac-delete"/)
  })

  test('已验收 · 日期 · 人(绿) + 取消验收; 作废只读: 无生成 / 上传 / 删除', async () => {
    const doc = { id: 1, accepted: true, acceptedAt: 'x', acceptedByName: '张三', viewer: { canAccept: true, canUploadAcceptance: true } }
    const html = await renderView(view, { ...base, doc, files, ui: acceptanceUi(doc, files), acceptedDay: '2026-12-26' })
    assert.match(html, /class="rdac-state ok"/)
    assert.match(html, /<b>Accepted<\/b><span>· 2026-12-26<\/span><span>· 张三<\/span>/)
    assert.match(html, /data-test="rdac-unaccept"/)
    assert.doesNotMatch(html, /data-test="rdac-accept"/)
    const vdoc = { ...doc, voided: true }
    const ro = await renderView(view, { ...base, doc: vdoc, files, ui: acceptanceUi(vdoc, files), acceptedDay: '2026-12-26' })
    assert.match(ro, /data-test="rdac-readonly"/)
    assert.doesNotMatch(ro, /data-test="rdac-xlsx"|data-test="rdac-upload"|data-test="rdac-delete"|data-test="rdac-unaccept"/)
    assert.match(ro, /data-test="rdac-open"/, '签字件仍可下载')
  })
})

describe('③ 接线', () => {
  test('详情页: 附件区下面挂验收区, changed → reload', () => {
    const src = read('views/admin/reqdocs/RequirementDocDetail.vue')
    const a = src.indexOf('<ReqDocAttachments')
    const b = src.indexOf('<ReqDocAcceptance ref="acceptanceRef" :doc="doc" @changed="reload" />')
    assert.ok(a > 0 && b > a, '验收区紧跟附件区')
    compileView('views/admin/reqdocs/RequirementDocDetail.vue')
  })

  test('附件区只列辅助附件(plainFiles)', () => {
    assert.match(read('views/admin/reqdocs/ReqDocAttachments.vue'), /list\.value = plainFiles\(d\.list\)/)
  })

  test('列表: 已验收小绿标(表格 + 卡片), 未验收不出', async () => {
    const src = read('views/admin/reqdocs/RequirementDocs.vue')
    assert.equal((src.match(/v-if="row\.accepted" class="rd-accepted" data-test="rd-accepted"/g) || []).length, 2)
    compileView('views/admin/reqdocs/RequirementDocs.vue')
  })

  test('API: checklistTicket / accept', () => {
    const api = read('api/index.js')
    assert.match(api, /checklistTicket: \(id\) => request\(`\/api\/fde\/requirement-docs\/\$\{id\}\/acceptance-checklist\/ticket`/)
    assert.match(api, /accept: \(id, accepted, note\) => request\(`\/api\/fde\/requirement-docs\/\$\{id\}\/accept`/)
  })
})

describe('④ 文案', () => {
  test('reqdocAccept 中英键一致且非空; 中文关键文案对上需求', () => {
    assert.deepEqual(Object.keys(zh.reqdocAccept).sort(), Object.keys(en.reqdocAccept).sort())
    for (const [k, v] of Object.entries(en.reqdocAccept)) assert.ok(v && zh.reqdocAccept[k], k)
    assert.equal(zh.reqdocAccept.empty, '把签好字的验收清单（或验收截图/视频）传上来，作为这份需求文档的验收材料，上传后才能标记上线')   // 0.8.22
    assert.equal(zh.reqdocAccept.btn_xlsx, '下载验收清单（Excel）')
    assert.equal(zh.reqdocAccept.btn_print, '打印 / 存 PDF')
    assert.equal(zh.reqdocAccept.btn_accept, '标记验收通过')
    assert.match(zh.reqdocAccept.accept_confirm, /验收后该文档标记为「已验收」/)
  })
})
