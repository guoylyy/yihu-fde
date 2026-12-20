// 0.7.0 P1-a: docx → Markdown。
// mammoth.convertToMarkdown 会把表格拍平成一串段落(第四节功能清单表格就没了, 拆解无从谈起),
// 所以走 mammoth.convertToHtml, 再用这里的小转换器把 mammoth 产出的那几种标签转成 Markdown(表格保留成 GFM 表格)。
// 只认 mammoth 会产出的标签: h1-h6 / p / ul / ol / li / table / tr / td / th / strong / b / em / i / a / br / img / blockquote / sup / sub
// 0.8.3 图片: mammoth 默认把图片转成 data URI, 原先 <img> 一律丢掉 → Word 里的图全没了。
// 现在 convertImage 把图片收集起来(按内容去重), 正文里写 ![alt](/uploads/fde/docx/<docx sha1 前 12 位>/img-<n>.<ext>),
// 文件落 UPLOAD_DIR 同一路径(走 /uploads 静态托管); 同一份 docx 无论转几次, 路径与文件都一样(幂等)
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import mammoth from 'mammoth'
import { LOCAL_URL_PREFIX, storedFilePath } from '../lib/storage.js'

const VOID = new Set(['br', 'img', 'hr'])

function decodeEntities(s) {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&')
}

function attr(attrs, name) {
  const m = new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'i').exec(attrs || '')
  return m ? decodeEntities(m[1]) : ''
}

/** 极简 HTML → 树(mammoth 的输出结构规整, 不需要容错到浏览器级) */
export function parseHtml(html) {
  const root = { tag: '#root', children: [] }
  const stack = [root]
  const re = /<(\/?)([a-zA-Z0-9]+)([^>]*?)(\/?)>|([^<]+)/g
  let m
  while ((m = re.exec(html))) {
    const top = stack[stack.length - 1]
    if (m[5] !== undefined) { top.children.push({ tag: '#text', text: decodeEntities(m[5]) }); continue }
    const tag = m[2].toLowerCase()
    if (m[1]) { // 闭合: 弹到同名标签为止
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag) { stack.length = i; break }
      }
      continue
    }
    const node = { tag, attrs: m[3], children: [] }
    top.children.push(node)
    if (!VOID.has(tag) && !m[4]) stack.push(node)
  }
  return root
}

function inline(node, ctx = {}) {
  if (node.tag === '#text') {
    const t = node.text.replace(/\s+/g, ' ')
    return ctx.cell ? t.replace(/\|/g, '\\|') : t
  }
  const inner = () => node.children.map(c => inline(c, ctx)).join('')
  switch (node.tag) {
    case 'br': return ctx.cell ? '<br>' : '  \n'
    case 'img': return imageMd(node)
    case 'strong': case 'b': { const s = inner().trim(); return s ? `**${s}**` : '' }
    case 'em': case 'i': { const s = inner().trim(); return s ? `*${s}*` : '' }
    case 'a': {
      const s = inner(); const href = attr(node.attrs, 'href')
      return href && !href.startsWith('#') ? `[${s}](${href})` : s
    }
    case 'p': case 'li': case 'td': case 'th': case 'div':
      // 单元格里多段落用 <br> 分开
      return ctx.cell ? node.children.map(c => inline(c, ctx)).join('').trim() : inner()
    default: return inner()
  }
}

function cellText(td) {
  const paras = td.children.filter(c => c.tag !== '#text' || c.text.trim())
  return paras.map(p => inline(p, { cell: true }).trim()).filter(Boolean).join('<br>')
}

function renderTable(table) {
  const rows = []
  const walk = n => {
    for (const c of n.children) {
      if (c.tag === 'tr') rows.push(c.children.filter(x => x.tag === 'td' || x.tag === 'th').map(cellText))
      else if (c.tag !== '#text') walk(c)
    }
  }
  walk(table)
  if (!rows.length) return ''
  const width = Math.max(...rows.map(r => r.length))
  const pad = r => [...r, ...Array(width - r.length).fill('')]
  const line = r => `| ${pad(r).join(' | ')} |`
  // mammoth 不区分表头行, 约定第一行就是表头
  return [line(rows[0]), `|${Array(width).fill('---').join('|')}|`, ...rows.slice(1).map(line)].join('\n')
}

function renderList(list, depth) {
  const ordered = list.tag === 'ol'
  const out = []
  let i = 0
  for (const li of list.children) {
    if (li.tag !== 'li') continue
    i++
    const text = li.children.filter(c => c.tag !== 'ul' && c.tag !== 'ol').map(c => inline(c)).join('').trim()
    out.push(`${'  '.repeat(depth)}${ordered ? `${i}.` : '-'} ${text}`)
    for (const sub of li.children.filter(c => c.tag === 'ul' || c.tag === 'ol')) out.push(renderList(sub, depth + 1))
  }
  return out.join('\n')
}

// ---- 0.8.3 图片 ----
/** alt 里去掉会破坏 Markdown / 表格的字符 */
const altText = s => String(s || '').replace(/[\[\]|\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
/** src 只认站内路径或 http(s)(data: 之类一律不要: 体积大且不入库) */
const okSrc = src => /^(\/(?!\/)|https?:\/\/)\S+$/i.test(src)
function imageMd(node) {
  const src = attr(node.attrs, 'src')
  if (!okSrc(src)) return ''
  return `![${altText(attr(node.attrs, 'alt'))}](${src})`
}
/** 段落 / 标题里的图片拎出来: 文字一段, 每张图单独一段(紧跟其后) */
function takeImages(node) {
  const imgs = []
  const walk = n => {
    n.children = n.children.filter(c => {
      if (c.tag === 'img') { const md = imageMd(c); if (md) imgs.push(md); return false }
      if (c.children) walk(c)
      return true
    })
  }
  walk(node)
  return imgs
}

/** 拎走图片后, 图片两边的空格并成一个(行尾的「两个空格 + 换行」硬换行不动) */
const squeeze = (t, imgs) => (imgs.length ? t.replace(/(\S) {2,}(?=\S)/g, '$1 ') : t).trim()

function renderBlocks(node) {
  const blocks = []
  for (const c of node.children) {
    if (c.tag === '#text') { if (c.text.trim()) blocks.push(c.text.trim()); continue }
    const h = /^h([1-6])$/.exec(c.tag)
    if (h) { const imgs = takeImages(c); const t = squeeze(inline(c), imgs); if (t) blocks.push(`${'#'.repeat(Number(h[1]))} ${t}`); blocks.push(...imgs); continue }
    if (c.tag === 'p') { const imgs = takeImages(c); const t = squeeze(inline(c), imgs); if (t) blocks.push(t); blocks.push(...imgs); continue }
    if (c.tag === 'img') { const md = imageMd(c); if (md) blocks.push(md); continue }
    if (c.tag === 'ul' || c.tag === 'ol') { blocks.push(renderList(c, 0)); continue }
    if (c.tag === 'table') { const t = renderTable(c); if (t) blocks.push(t); continue }
    if (c.tag === 'blockquote') { blocks.push(renderBlocks(c).split('\n').map(l => `> ${l}`).join('\n')); continue }
    if (c.tag === 'hr') { blocks.push('---'); continue }
    const nested = renderBlocks(c)
    if (nested) blocks.push(nested)
  }
  return blocks.filter(Boolean).join('\n\n')
}

export function htmlToMarkdown(html) {
  return renderBlocks(parseHtml(html || '')).trim() + '\n'
}

const IMAGE_EXTS = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/pjpeg': 'jpg', 'image/gif': 'gif', 'image/bmp': 'bmp',
  'image/webp': 'webp', 'image/tiff': 'tif', 'image/svg+xml': 'svg', 'image/x-emf': 'emf', 'image/emf': 'emf',
  'image/x-wmf': 'wmf', 'image/wmf': 'wmf', 'image/x-icon': 'ico'
}
export const imageExt = contentType => IMAGE_EXTS[String(contentType || '').toLowerCase().split(';')[0].trim()] || 'bin'
const sha1 = b => crypto.createHash('sha1').update(b).digest('hex')
/** 这份 docx 的图片目录 key(UPLOAD_DIR 下相对路径) */
export const docxImageDir = buffer => `fde/docx/${sha1(buffer).slice(0, 12)}`

/**
 * docx Buffer → { markdown, images: [{ key, url, buffer, contentType }] } —— 只转换, 不落盘(调用方校验通过后再 saveDocxImages)。
 * 编号 n 按图片在正文里第一次出现的顺序(先用占位符, 转完再按 HTML 里的顺序编号; 不依赖 mammoth 回调的先后), 同一张图(内容相同)只存一份
 */
export async function convertDocx(buffer) {
  const byHash = new Map()   // 图片内容 sha1 → { buffer, contentType }
  const r = await mammoth.convertToHtml({ buffer }, {   // 注意: convertImage 是第二个参数(options), 放进 input 里会被忽略
    convertImage: mammoth.images.imgElement(async (image) => {
      let buf
      try { buf = await image.read() } catch (e) {
        console.warn('[docx] 读图片失败, 跳过:', e.message)
        return {}   // 没有 src → imageMd 丢弃
      }
      const h = sha1(buf)
      if (!byHash.has(h)) byHash.set(h, { buffer: Buffer.from(buf), contentType: image.contentType })
      return { src: `fdeimg:${h}` }
    })
  })
  const dir = docxImageDir(buffer)
  const assigned = new Map()  // sha1 → image
  const html = String(r.value || '').replace(/fdeimg:([0-9a-f]{40})/g, (_, h) => {
    if (!assigned.has(h)) {
      const img = byHash.get(h)
      const key = `${dir}/img-${assigned.size + 1}.${imageExt(img.contentType)}`
      assigned.set(h, { key, url: `${LOCAL_URL_PREFIX}/${key}`, buffer: img.buffer, contentType: img.contentType })
    }
    return assigned.get(h).url
  })
  return { markdown: htmlToMarkdown(html), images: [...assigned.values()] }
}

/** 图片落盘(幂等): 同路径已有同样内容就跳过; 返回 { written, reused } */
export async function saveDocxImages(images = []) {
  let written = 0
  let reused = 0
  for (const img of images) {
    const dest = storedFilePath(img.key)
    const cur = await fs.promises.readFile(dest).catch(() => null)
    if (cur && cur.equals(img.buffer)) { reused++; continue }
    await fs.promises.mkdir(path.dirname(dest), { recursive: true })
    await fs.promises.writeFile(dest, img.buffer)
    written++
  }
  return { written, reused }
}

/** docx Buffer → Markdown 文本(图片同时落盘) */
export async function docxToMarkdown(buffer) {
  const { markdown, images } = await convertDocx(buffer)
  await saveDocxImages(images)
  return markdown
}

// ---------------- 0.8.3 老文档「重新解析图片」: 把新转换出的图片补进现有正文(不动文字, 幂等) ----------------
const IMG_RE = /!\[[^\]]*\]\(([^)\s]+)\)/g
const IMG_ONLY_RE = /^\s*(?:!\[[^\]]*\]\([^)\s]+\)\s*)+$/
export const stripImages = s => String(s || '').replace(IMG_RE, '')
const imageSrcs = s => [...String(s || '').matchAll(IMG_RE)].map(m => m[1])
const norm = s => stripImages(s).replace(/<br\s*\/?>/gi, '').replace(/[\s|:-]+/g, '')

/**
 * 把 converted(新逻辑转出的整篇 Markdown, 带图)里的图片补进 current(库里现有正文):
 *   - 独占一段的图: 插在它前面那段文字(在 current 里按文字比对找到的位置)之后; 找不到就跟在上一个找到的位置后面
 *   - 嵌在段落 / 表格 / 列表里的图: current 里文字相同(忽略图片)的那段整段换成带图版本
 *   - 按出现次数比: current 里某地址已出现的次数 ≥ converted 里到这里为止的次数就不再补(重复执行不会重复插; 同一张图用两次也能补齐)
 * 返回 { markdown, added }(added = 新补进的图片数)
 */
export function mergeDocxImages(current, converted) {
  const cur = String(current || '')
  const parts = cur.split(/(\n{2,})/)          // [块, 分隔, 块, 分隔, ...] —— 只插入 / 替换块, 原有空白不动
  const have = new Map()                       // 地址 → current 里(含已补的)出现次数
  const seen = new Map()                       // 地址 → converted 里到当前块为止的出现次数
  for (const s of imageSrcs(cur)) have.set(s, (have.get(s) || 0) + 1)
  const blockIdx = () => parts.map((p, i) => (i % 2 === 0 ? i : -1)).filter(i => i >= 0)
  const find = (n, from) => {
    const idx = blockIdx()
    return idx.find(i => i > from && norm(parts[i]) === n) ?? idx.find(i => norm(parts[i]) === n) ?? -1
  }
  /** 第 k 次出现 src 的块下标 */
  const nthBlockWith = (src, k) => {
    let c = 0
    for (const i of blockIdx()) {
      c += imageSrcs(parts[i]).filter(x => x === src).length
      if (c >= k) return i
    }
    return -1
  }
  /** 记下这块的图片出现次数, 返回 current 里还缺的那些 */
  const missingOf = srcs => srcs.filter(s => {
    seen.set(s, (seen.get(s) || 0) + 1)
    return seen.get(s) > (have.get(s) || 0)
  })
  const markHave = srcs => srcs.forEach(s => have.set(s, (have.get(s) || 0) + 1))
  let cursor = -1    // 上一个对上的块在 parts 里的下标
  let added = 0
  for (const b of String(converted || '').split(/\n{2,}/)) {
    const srcs = imageSrcs(b)
    if (IMG_ONLY_RE.test(b)) {
      const missing = missingOf(srcs)
      if (!missing.length) {   // 已经有了: 光标挪到它那里
        const at = nthBlockWith(srcs[0], seen.get(srcs[0]))
        if (at >= 0) cursor = at
        continue
      }
      const block = b.trim()
      if (cursor < 0) {
        if (!cur.trim()) { parts.length = 0; parts.push(block) } else parts.unshift(block, '\n\n')
        cursor = 0
      } else {
        parts.splice(cursor + 1, 0, '\n\n', block)
        cursor += 2
      }
      markHave(missing)
      added += missing.length
      continue
    }
    const n = norm(b)
    if (!n) continue
    const at = find(n, cursor)
    const missing = missingOf(srcs)
    if (at < 0) continue
    cursor = at
    if (missing.length) {
      parts[at] = b.trim()
      markHave(missing)
      added += missing.length
    }
  }
  return { markdown: parts.join(''), added }
}
