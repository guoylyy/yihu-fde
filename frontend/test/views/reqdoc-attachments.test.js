// 0.8.2 需求文档辅助附件(前端)
//   ① 纯函数: 白名单 / 大小预检、超数量、可否重试、顺序上传队列(成功 / 失败 / 断网)、打开附件(预览新窗口 / 下载)
//   ② 与后端同口径: 白名单 / 单文件上限 / 数量上限
//   ③ 渲染: 附件区块(空态文案 / 列表行 / 删除只给有权的 / 作废只读) + 上传队列逐条失败原因 + 重试按钮
//   ④ 接线: 详情页挂附件区块; 新建弹窗可先选附件, 建好文档再传, 失败停在附件一步可重试; API 三个方法
//   ⑤ 文案中英齐全
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { compileView, renderView } from '../helpers/sfc-render.js'
import {
  ATTACH_EXTS, ATTACH_MAX_BYTES, ATTACH_MAX_COUNT, precheck, queueFrom, retryable, runQueue, requeue, remaining,
  openAttachment, fmtSize, kindOf, badgeOf, extOf
} from '../../src/views/admin/reqdocs/reqDocAttach.js'
import { ATTACHMENT_EXTS, ATTACHMENT_MAX_BYTES, ATTACHMENT_MAX_COUNT } from '../../../backend/src/services/reqdocAttachments.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')
const file = (name, size = 10) => ({ name, size })

describe('① 纯函数', () => {
  test('precheck: 白名单内放行(大小写不敏感); exe / 无扩展名拒收; 超 20MB 拒收', () => {
    for (const n of ['a.pdf', 'b.HTML', 'c.xlsx', 'd.zip', 'e.md']) assert.equal(precheck(file(n)), null, n)
    const exe = precheck(file('安装包.exe'))
    assert.equal(exe.error, 'ATTACHMENT_TYPE')
    assert.equal(exe.key, 'reqdocAttach.err_type')
    assert.equal(exe.params.ext, ' .exe ')
    assert.equal(precheck(file('README')).error, 'ATTACHMENT_TYPE')
    assert.equal(precheck(file('a.pdf', ATTACH_MAX_BYTES)), null, '正好 20MB 可以')
    const big = precheck(file('大表.xlsx', 25 * 1024 * 1024))
    assert.equal(big.error, 'ATTACHMENT_TOO_LARGE')
    assert.deepEqual([big.params.size, big.params.max], ['25.0 MB', '20.0 MB'])
  })

  test('queueFrom: 预检不过的直接是失败态; 超出还能传的个数的标「超出上限」', () => {
    const q = queueFrom([file('a.pdf'), file('x.exe'), file('b.pdf'), file('c.pdf')], 2)
    assert.deepEqual(q.map(i => [i.status, i.errorCode]), [['pending', null], ['error', 'ATTACHMENT_TYPE'], ['pending', null], ['error', 'TOO_MANY_ATTACHMENTS']])
    assert.equal(remaining(19, 0), 1)
    assert.equal(remaining(18, 5), 0)
  })

  test('retryable: 类型 / 大小 / 重复 / 作废 / 无权 重试没用; 断网 / 500 可重试', () => {
    for (const c of ['ATTACHMENT_TYPE', 'ATTACHMENT_TOO_LARGE', 'ATTACHMENT_DUPLICATE', 'DOC_VOIDED', 'FORBIDDEN']) assert.equal(retryable({ status: 'error', errorCode: c }), false, c)
    assert.equal(retryable({ status: 'error', errorCode: 'NETWORK' }), true)
    assert.equal(retryable({ status: 'error', errorCode: null }), true)
    assert.equal(retryable({ status: 'done' }), false)
  })

  test('runQueue: 按顺序逐个传, 成功 / 409 重复 / 断网 各自落到对应状态; requeue 后可再传', async () => {
    const items = queueFrom([file('a.pdf'), file('b.pdf'), file('c.html')], 20)
    const order = []
    const upload = async (docId, f, { onProgress }) => {
      order.push(f.name)
      onProgress(50)
      if (f.name === 'b.pdf') throw Object.assign(new Error('「b.pdf」和已有附件「a.pdf」是同一个文件'), { error: 'ATTACHMENT_DUPLICATE', status: 409 })
      if (f.name === 'c.html') throw Object.assign(new Error('NETWORK'), { error: 'NETWORK' })
      return { list: [{ id: 1 }] }
    }
    const done = []
    const r = await runQueue('9', items, { upload, onDone: it => done.push(it.name) })
    assert.deepEqual(order, ['a.pdf', 'b.pdf', 'c.html'])
    assert.deepEqual(r, { ok: 1, failed: 2 })
    assert.deepEqual(done, ['a.pdf'])
    assert.deepEqual(items.map(i => i.status), ['done', 'error', 'error'])
    assert.match(items[1].errorText, /同一个文件/)
    assert.equal(retryable(items[1]), false)
    assert.equal(items[2].errorKey, 'reqdocAttach.err_network')
    assert.equal(retryable(items[2]), true)
    requeue(items[2])
    const r2 = await runQueue('9', items, { upload: async () => ({}) })
    assert.deepEqual(r2, { ok: 1, failed: 0 })
    assert.equal(items[2].status, 'done')
  })

  test('openAttachment: pdf / html 先同步开空窗口再跳短票地址; 其余用 <a download>; 换票失败关掉空窗口', async () => {
    const calls = []
    const w = { location: { href: '' }, closed: false, close() { this.closed = true } }
    const win = { open: (...a) => { calls.push(a); return w } }
    const url = await openAttachment({ id: 5, fileName: '原型.html' }, async id => ({ url: `/api/fde/attachments/${id}/download?ticket=t` }), { win, doc: null })
    assert.deepEqual(calls[0], ['', '_blank'])
    assert.equal(w.location.href, '/api/fde/attachments/5/download?ticket=t')
    assert.equal(url, w.location.href)

    const clicked = []
    const doc = { body: { appendChild() {} }, createElement: () => ({ click() { clicked.push({ href: this.href, download: this.download }) }, remove() {} }) }
    await openAttachment({ id: 6, fileName: '字段.xlsx' }, async id => ({ url: `/api/fde/attachments/${id}/download?ticket=u` }), { win: { open() { throw new Error('不该开窗口') } }, doc })
    assert.deepEqual(clicked, [{ href: '/api/fde/attachments/6/download?ticket=u', download: '字段.xlsx' }])

    const w2 = { location: { href: '' }, closed: false, close() { this.closed = true } }
    await assert.rejects(openAttachment({ id: 7, fileName: 'a.pdf' }, async () => { throw new Error('附件不存在或已删除') }, { win: { open: () => w2 }, doc: null }), /已删除/)
    assert.equal(w2.closed, true)
  })

  test('小工具: 大小 / 类型色块 / 扩展名', () => {
    assert.equal(fmtSize(512), '512 B')
    assert.equal(fmtSize(1536), '1.5 KB')
    assert.equal(fmtSize(3 * 1024 * 1024), '3.0 MB')
    assert.deepEqual(['a.pdf', 'b.htm', 'c.xlsx', 'd.csv', 'e.docx', 'f.png', 'g.zip', 'h.bin'].map(kindOf), ['pdf', 'html', 'excel', 'excel', 'word', 'image', 'zip', 'file'])
    assert.equal(badgeOf('a.jpeg'), 'JPEG')
    assert.equal(extOf('A.B.PDF'), 'pdf')
  })
})

describe('② 与后端同口径', () => {
  test('白名单 / 单文件上限 / 数量上限一致', () => {
    assert.deepEqual([...ATTACH_EXTS].sort(), [...ATTACHMENT_EXTS].sort())
    assert.equal(ATTACH_MAX_BYTES, ATTACHMENT_MAX_BYTES)
    assert.equal(ATTACH_MAX_COUNT, ATTACHMENT_MAX_COUNT)
  })
})

describe('③ 渲染', () => {
  const section = compileView('views/admin/reqdocs/ReqDocAttachments.vue')
  const picker = compileView('views/admin/reqdocs/ReqDocAttachPicker.vue')
  const base = {
    list: [], shown: [], max: 20, canUpload: true, voidedRO: false, queue: [], slots: 20, loadError: '', loading: false,
    busyId: '', expanded: false, FOLD_AT: 6, kindOf, badgeOf, fmtSize, fmtTime: v => (v ? '12-20 10:00' : '—'),
    onPick() {}, onRetry() {}, onRemoveQueued() {}, open() {}, remove() {}, load() {}, Delete: {}
  }

  test('空态: 显示「这个文档还没有附件」(en: has no attachments yet), 计数 0/20', async () => {
    const html = await renderView(section, base, { ReqDocAttachPicker: true })
    assert.match(html, /data-test="rda-empty"/)
    assert.match(html, new RegExp(en.reqdocAttach.empty))
    assert.match(html, /0\/20/)
    assert.equal(zh.reqdocAttach.empty, '这个文档还没有附件')
  })

  test('列表: 文件名 / 大小 / 上传人 / 时间; 删除按钮只给 canDelete 的行; 预览类带 ↗', async () => {
    const list = [
      { id: 1, fileName: '原型说明.pdf', sizeBytes: 2048, uploadedByName: '王工', uploadedAt: '2026-12-20T02:00:00Z', preview: true, canDelete: true },
      { id: 2, fileName: '字段清单.xlsx', sizeBytes: 3 * 1024 * 1024, uploadedByName: '李工', uploadedAt: '2026-12-20T02:00:00Z', preview: false, canDelete: false }
    ]
    const html = await renderView(section, { ...base, list, shown: list }, { ReqDocAttachPicker: true })
    assert.equal((html.match(/data-test="rda-item"/g) || []).length, 2)
    assert.match(html, /原型说明\.pdf<span class="rda-act">↗<\/span>/)
    assert.match(html, /字段清单\.xlsx<span class="rda-act">↓<\/span>/)
    assert.match(html, /2\.0 KB/)
    assert.match(html, /3\.0 MB/)
    assert.match(html, /王工/)
    assert.match(html, /12-20 10:00/)
    assert.equal((html.match(/data-test="rda-delete"/g) || []).length, 1)
    assert.match(html, /rda-badge k-pdf/)
    assert.match(html, /rda-badge k-excel/)
    assert.doesNotMatch(html, /rda-empty/)
  })

  test('已作废: 不显示上传区, 带只读提示', async () => {
    const html = await renderView(section, { ...base, canUpload: false, voidedRO: true }, { ReqDocAttachPicker: true })
    assert.match(html, /data-test="rda-readonly"/)
    assert.doesNotMatch(html, /ReqDocAttachPicker|rda-picker/)
  })

  test('上传队列: 进度条 / 逐条失败原因(类型 / 大小 / 重复) / 只有可重试的才有「重试」', async () => {
    const items = [
      { uid: 'a', name: 'up.pdf', size: 10, status: 'uploading', progress: 40 },
      { uid: 'b', name: 'x.exe', size: 10, status: 'error', errorCode: 'ATTACHMENT_TYPE', errorKey: 'reqdocAttach.err_type', errorParams: { name: 'x.exe', ext: ' .exe ', exts: 'pdf / zip' } },
      { uid: 'c', name: 'big.xlsx', size: 10, status: 'error', errorCode: 'ATTACHMENT_TOO_LARGE', errorKey: 'reqdocAttach.err_size', errorParams: { name: 'big.xlsx', size: '25.0 MB', max: '20.0 MB' } },
      { uid: 'd', name: 'dup.pdf', size: 10, status: 'error', errorCode: 'ATTACHMENT_DUPLICATE', errorText: '「dup.pdf」和已有附件「a.pdf」是同一个文件' },
      { uid: 'e', name: 'net.pdf', size: 10, status: 'error', errorCode: 'NETWORK', errorKey: 'reqdocAttach.err_network' }
    ]
    const state = {
      items, slots: 15, disabled: false, dragOver: false, inputRef: null, ATTACH_ACCEPT: '.pdf', ATTACH_MAX_COUNT: 20,
      fmtSize, kindOf, badgeOf, retryable, pickClick() {}, onPick() {}, onDrop() {}, emit() {}, Paperclip: {},
      errorOf: it => (it.errorKey ? `[${it.errorKey}]` : it.errorText)
    }
    const html = await renderView(picker, state)
    assert.match(html, /data-test="rda-progress"/)
    assert.match(html, /40%/)
    assert.equal((html.match(/data-test="rda-queue-error"/g) || []).length, 4)
    assert.match(html, /\[reqdocAttach\.err_type\]/)
    assert.match(html, /\[reqdocAttach\.err_size\]/)
    assert.match(html, /是同一个文件/)
    assert.equal((html.match(/data-test="rda-retry"/g) || []).length, 1, '只有断网那条能重试')
    assert.match(html, /multiple/)
  })
})

describe('④ 接线', () => {
  test('详情页: 右栏功能清单上方挂附件区块, 作废时传 voided', () => {
    const src = read('views/admin/reqdocs/RequirementDocDetail.vue')
    assert.match(src, /import ReqDocAttachments from '\.\/ReqDocAttachments\.vue'/)
    const i = src.indexOf('<ReqDocAttachments')
    assert.ok(i > 0 && i < src.indexOf('<el-tabs v-model="sideTab"'), '附件区块在功能清单 tabs 之前')
    assert.match(src, /<ReqDocAttachments :doc-id="String\(doc\.id\)" :voided="!!doc\.voided" \/>/)
  })

  test('新建弹窗: 可先选附件; 建好文档再传; 有失败停在附件一步(重试 / 先去详情), 关弹窗也算建成', () => {
    const src = read('views/admin/reqdocs/ReqDocEditorDialog.vue')
    assert.match(src, /<ReqDocAttachPicker :items="attachQueue"/)
    assert.match(src, /afterCreate\(await fde\.requirementDocs\.create\(fd\)\)/)
    assert.match(src, /data-test="rd-att-retry-all"/)
    assert.match(src, /data-test="rd-att-skip"/)
    assert.match(src, /if \(!v && createdDoc\.value\) return finishCreated\(\)/)
    compileView('views/admin/reqdocs/ReqDocEditorDialog.vue')
    compileView('views/admin/reqdocs/RequirementDocDetail.vue')
  })

  test('API: 列表 / 换票 / 删除; 上传走 XHR(带进度) 字段名 files', () => {
    const api = read('api/index.js')
    assert.match(api, /attachments: \(id\) => request\(`\/api\/fde\/requirement-docs\/\$\{id\}\/attachments`\)/)
    assert.match(api, /attachmentTicket: \(aid\) => request\(`\/api\/fde\/attachments\/\$\{aid\}\/ticket`, \{ method: 'POST'/)
    assert.match(api, /removeAttachment: \(aid\) => request\(`\/api\/fde\/attachments\/\$\{aid\}`, \{ method: 'DELETE' \}\)/)
    const util = read('views/admin/reqdocs/reqDocAttach.js')
    assert.match(util, /xhr\.upload\.onprogress/)
    // 0.8.7 字段名参数化(签字件用 file), 辅助附件默认仍是 files
    assert.match(util, /field = 'files'/)
    assert.match(util, /fd\.append\(field, file, file\.name\)/)
  })
})

describe('⑤ 文案', () => {
  test('reqdocAttach 中英键一致、无空串; 无会让 vue-i18n 编译失败的裸 @ / |', () => {
    assert.deepEqual(Object.keys(zh.reqdocAttach).sort(), Object.keys(en.reqdocAttach).sort())
    for (const [k, v] of [...Object.entries(zh.reqdocAttach), ...Object.entries(en.reqdocAttach)]) {
      assert.ok(v && v.trim(), k)
      assert.doesNotMatch(v, /[@|]/, k)
    }
  })
})
