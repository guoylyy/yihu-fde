// 0.8.3 Word(.docx) 里的图片: 转换收图 / Markdown 输出 / 落盘幂等 / 老文档补图合并 / 不影响功能解析
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import { makeDocx, TINY_PNG, TINY_JPG } from '../helpers/reqdoc-fixtures.js'

// storage.js 在 import 时读 UPLOAD_DIR: 先指到临时目录再动态 import, 不往仓库 uploads/ 里写
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fde083-'))
process.env.UPLOAD_DIR = TMP
const { convertDocx, saveDocxImages, mergeDocxImages, htmlToMarkdown, stripImages, imageExt, docxImageDir } = await import('../../src/services/docxMarkdown.js')
const { parseFunctions } = await import('../../src/services/requirementDocs.js')
after(() => fs.rmSync(TMP, { recursive: true, force: true }))

const sha256 = b => crypto.createHash('sha256').update(b).digest('hex')
const FN_TABLE = [
  ['编号', '功能名称', '说明', '交互要求', '验收标准', '优先级'],
  ['F1', '登录', '账号登录', '点登录按钮, 成功进首页', '能登录', 'P0'],
  ['F2', '退出', '退出登录', '点退出, 回登录页', '能退出', 'P1'],
  ['F3', '改密', '改密码', '填旧密码新密码, 点保存', '能改', 'P1']
]
const sample = () => makeDocx([
  { h1: 'B083 图片测试' }, { p: '背景说明' }, { img: { data: TINY_PNG, ext: 'png', alt: '流程图 | 一' } },
  { h2: '四、功能清单' }, { table: FN_TABLE },
  { img: { data: TINY_JPG, ext: 'jpg' } }, { p: '结尾' }
])
const IMG_LINE = /^!\[[^\]]*\]\(([^)]+)\)$/gm

test('convertDocx: png + jpg(表格后) → 正文 2 个 ![](/uploads/fde/docx/<sha1 前 12 位>/img-n.ext), 无 data URI; 图片字节原样', async () => {
  const buf = await sample()
  const { markdown, images } = await convertDocx(buf)
  const srcs = [...markdown.matchAll(IMG_LINE)].map(m => m[1])
  const dir = docxImageDir(buf)
  assert.match(dir, /^fde\/docx\/[0-9a-f]{12}$/)
  assert.deepEqual(srcs, [`/uploads/${dir}/img-1.png`, `/uploads/${dir}/img-2.jpg`])
  assert.ok(!markdown.includes('data:'), '不返回 data URI')
  assert.match(markdown, /^!\[流程图 一\]\(/m, 'alt 用 alt 属性(去掉 | 等会破坏 Markdown 的字符)')
  assert.match(markdown, /^!\[\]\(.*img-2\.jpg\)$/m, '没有 alt 就空')
  // 图片单独成段, 紧跟在表格之后
  assert.match(markdown, /\| F3 \|[^\n]*\n\n!\[\]\([^)]*img-2\.jpg\)\n\n结尾/)
  assert.deepEqual(images.map(i => [i.key, i.contentType]), [[`${dir}/img-1.png`, 'image/png'], [`${dir}/img-2.jpg`, 'image/jpeg']])
  assert.equal(sha256(images[0].buffer), sha256(TINY_PNG))
  assert.equal(sha256(images[1].buffer), sha256(TINY_JPG))
  // 同一份 docx 再转一次: 完全一样(幂等)
  const again = await convertDocx(buf)
  assert.equal(again.markdown, markdown)
})

test('同一张图用两次: 只存一份文件, 正文引用两次; 编号按首次出现顺序', async () => {
  const buf = await makeDocx([{ p: 'a' }, { img: { data: TINY_JPG, ext: 'jpg' } }, { p: 'b' }, { img: { data: TINY_PNG, ext: 'png' } }, { img: { data: TINY_JPG, ext: 'jpg' } }])
  const { markdown, images } = await convertDocx(buf)
  assert.deepEqual(images.map(i => path.basename(i.key)), ['img-1.jpg', 'img-2.png'])
  assert.equal([...markdown.matchAll(IMG_LINE)].length, 3)
})

test('saveDocxImages: 落到 UPLOAD_DIR 同路径, 重复保存不重写、不多文件', async () => {
  const { images } = await convertDocx(await sample())
  const first = await saveDocxImages(images)
  assert.deepEqual(first, { written: 2, reused: 0 })
  const dir = path.join(TMP, path.dirname(images[0].key))
  assert.deepEqual(fs.readdirSync(dir).sort(), ['img-1.png', 'img-2.jpg'])
  assert.equal(sha256(fs.readFileSync(path.join(TMP, images[1].key))), sha256(TINY_JPG))
  const mtime = fs.statSync(path.join(TMP, images[0].key)).mtimeMs
  const second = await saveDocxImages(images)
  assert.deepEqual(second, { written: 0, reused: 2 })
  assert.equal(fs.statSync(path.join(TMP, images[0].key)).mtimeMs, mtime)
  assert.equal(fs.readdirSync(dir).length, 2)
})

test('htmlToMarkdown <img>: 段落里的图拎成单独一段; 标题里的图跟在标题后; 单元格里的图留在格内; data: / 无 src 丢弃', () => {
  assert.equal(htmlToMarkdown('<p>看图 <img src="/uploads/a.png" alt="示意"/> 如上</p>'), '看图 如上\n\n![示意](/uploads/a.png)\n')
  assert.equal(htmlToMarkdown('<h2>流程 <img src="/uploads/b.png"/></h2>'), '## 流程\n\n![](/uploads/b.png)\n')
  assert.equal(htmlToMarkdown('<p><img src="data:image/png;base64,xx"/></p><p><img alt="x"/></p><p>t</p>'), 't\n')
  assert.equal(
    htmlToMarkdown('<table><tr><td><p>编号</p></td><td><p>截图</p></td></tr><tr><td><p>1</p></td><td><p><img src="/uploads/c.png" alt="a|b"/></p></td></tr></table>'),
    '| 编号 | 截图 |\n|---|---|\n| 1 | ![a b](/uploads/c.png) |\n'
  )
  assert.equal(imageExt('image/jpeg'), 'jpg')
  assert.equal(imageExt('image/x-emf'), 'emf')
  assert.equal(imageExt('application/x-foo'), 'bin')
})

test('功能解析不受图片影响: 带图 / 去图 两份正文解析出的功能完全一样; 表格里的纯图片行、列表之间的图都不算功能', async () => {
  const { markdown } = await convertDocx(await sample())
  const withImg = parseFunctions(markdown)
  const noImg = parseFunctions(stripImages(markdown))
  assert.equal(withImg.items.length, 3)
  assert.deepEqual(withImg.items, noImg.items)
  assert.equal(withImg.strategy, 'S1')

  const table = [
    '## 功能清单', '',
    '| 编号 | 功能名称 | 说明 |', '|---|---|---|',
    '| F1 | 登录 ![](/uploads/x.png) | 说明 |',
    '| ![](/uploads/y.png) |  |  |',
    '| F2 | 退出 | ![图](/uploads/z.png) |'
  ].join('\n')
  const t = parseFunctions(table).items
  assert.deepEqual(t.map(i => [i.itemNo, i.name, i.description]), [['F1', '登录', '说明'], ['F2', '退出', null]])

  const list = ['## 功能', '', '- F1 登录：账号登录', '', '![](/uploads/p.png)', '', '- F2 退出：退出登录', '- F3 改密：改密码'].join('\n')
  assert.deepEqual(parseFunctions(list).items.map(i => i.itemNo), ['F1', 'F2', 'F3'], '图片行不打断功能列表')
})

test('mergeDocxImages: 老正文(图片当年被丢)补图后 = 新转换结果; 再合并一次不变(幂等)', async () => {
  const { markdown } = await convertDocx(await makeDocx([
    { h1: 'T' }, { p: '正文' }, { img: { data: TINY_PNG, ext: 'png' } },
    { h2: '四、功能清单' }, { table: FN_TABLE }, { img: { data: TINY_JPG, ext: 'jpg' } }, { img: { data: TINY_PNG, ext: 'png' } }, { p: '尾' }
  ]))
  const old = stripImages(markdown).replace(/\n{3,}/g, '\n\n')
  const m1 = mergeDocxImages(old, markdown)
  assert.equal(m1.added, 3)
  assert.equal(m1.markdown, markdown)
  const m2 = mergeDocxImages(m1.markdown, markdown)
  assert.deepEqual(m2, { markdown: m1.markdown, added: 0 })
})

test('mergeDocxImages: 在线改过的正文 —— 文字一个不动, 图插在对应段落之后; 对不上的跟在上一个对上的位置后', () => {
  const converted = '# T\n\n第一段\n\n![](/uploads/fde/docx/a/img-1.png)\n\n第二段\n\n![](/uploads/fde/docx/a/img-2.jpg)\n\n第三段\n'
  const edited = '# T\n\n第一段\n\n新加的一段\n\n第二段(改过)\n\n第三段\n'
  const m = mergeDocxImages(edited, converted)
  assert.equal(m.added, 2)
  assert.equal(m.markdown, '# T\n\n第一段\n\n![](/uploads/fde/docx/a/img-1.png)\n\n![](/uploads/fde/docx/a/img-2.jpg)\n\n新加的一段\n\n第二段(改过)\n\n第三段\n')
  const textLines = md => stripImages(md).split('\n').filter(l => l.trim())
  assert.deepEqual(textLines(m.markdown), textLines(edited), '文字行原样')
  assert.equal(mergeDocxImages(m.markdown, converted).added, 0)
  // 单元格里的图: 文字相同的那一行表格整块换成带图版本
  const tConv = '| 编号 | 截图 |\n|---|---|\n| 1 | ![](/uploads/c.png) |\n'
  const tOld = '| 编号 | 截图 |\n|---|---|\n| 1 |  |\n'
  const tm = mergeDocxImages(tOld, tConv)
  assert.equal(tm.added, 1)
  assert.equal(tm.markdown, tConv.trim())
  // 图在最前面(前面没有文字)
  assert.equal(mergeDocxImages('正文\n', '![](/uploads/z.png)\n\n正文\n').markdown, '![](/uploads/z.png)\n\n正文\n')
})
