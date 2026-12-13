// 0.7.0 P1-a: docx → Markdown。
// mammoth.convertToMarkdown 会把表格拍平成一串段落(第四节功能清单表格就没了, 拆解无从谈起),
// 所以走 mammoth.convertToHtml, 再用这里的小转换器把 mammoth 产出的那几种标签转成 Markdown(表格保留成 GFM 表格)。
// 只认 mammoth 会产出的标签: h1-h6 / p / ul / ol / li / table / tr / td / th / strong / b / em / i / a / br / img / blockquote / sup / sub
import mammoth from 'mammoth'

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
    case 'img': return ''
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

function renderBlocks(node) {
  const blocks = []
  for (const c of node.children) {
    if (c.tag === '#text') { if (c.text.trim()) blocks.push(c.text.trim()); continue }
    const h = /^h([1-6])$/.exec(c.tag)
    if (h) { const t = inline(c).trim(); if (t) blocks.push(`${'#'.repeat(Number(h[1]))} ${t}`); continue }
    if (c.tag === 'p') { const t = inline(c).trim(); if (t) blocks.push(t); continue }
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

/** docx Buffer → Markdown 文本 */
export async function docxToMarkdown(buffer) {
  const r = await mammoth.convertToHtml({ buffer })
  return htmlToMarkdown(r.value || '')
}
