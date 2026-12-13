// 0.7.0 P1-b2 需求文档行级评论的纯逻辑(不碰 DOM, node --test 直接测)。
//
// 锚点存法(后端 doc_comment):
//   SECTION  anchorRef = 段落标题文字(选中的是标题本身, 或正文里找不到对应源文行时退到所在段落)
//   LINE     anchorRef = 源文 Markdown 的行号(1 起, 选中片段第一行所在行), anchorQuote = 选中的原文片段
//   FUNCTION anchorRef = 功能编号(itemNo; 没编号的功能用 #<taskId>)
//   DOC      不带锚点(文档级评论)
// 跳回: LINE 先按 anchorQuote 在渲染后的正文里找字, 找不到(正文改过)再按行号所在段落的标题; SECTION 按标题; FUNCTION 切到功能清单那一行

const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/
const HEADING_RE = /^\s{0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/

/** 压空白(换行 / 连续空格 → 一个空格)并去首尾 */
export const squash = s => String(s ?? '').replace(/\s+/g, ' ').trim()

/** 源文里的标题(跳过代码块): [{ level, text, line }], line 从 1 起 */
export function headingsOf(md) {
  const out = []
  let fence = null
  String(md || '').replace(/^﻿/, '').split(/\r?\n/).forEach((raw, i) => {
    const f = FENCE_RE.exec(raw)
    if (f) {
      if (!fence) fence = f[1][0]
      else if (f[1][0] === fence) fence = null
      return
    }
    if (fence) return
    const m = HEADING_RE.exec(raw)
    if (m && m[2].trim()) out.push({ level: m[1].length, text: plainOf(m[2]), line: i + 1 })
  })
  return out
}

/** 行号所在段落的标题(该行或其上方最近的一个标题); 没有返回 '' */
export function sectionOfLine(md, line) {
  let hit = ''
  for (const h of headingsOf(md)) {
    if (h.line > line) break
    hit = h.text
  }
  return hit
}

/** 一行 Markdown → 大致的可见文字: 去掉标题井号 / 列表符 / 引用 / 表格竖线 / 强调 / 行内代码 / 链接语法 */
export function plainOf(line) {
  return squash(String(line ?? '')
    .replace(/^\s{0,3}#{1,6}[ \t]+/, '')
    .replace(/^\s*>+\s?/, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`]+/g, '')
    .replace(/\|/g, ' ')
    .replace(/<[^>]+>/g, ''))
}

/**
 * 选中的片段 → 源文行号(1 起)。拿片段里第一段有字的内容(最多 40 字)去逐行比对可见文字;
 * 给了 section 时先在该段落范围里找(同样的字在别处也出现时更准), 找不到再全文找。找不到返回 0
 */
export function locateLine(md, quote, section = '') {
  const lines = String(md || '').replace(/^﻿/, '').split(/\r?\n/)
  const first = String(quote || '').split(/\n/).map(squash).find(Boolean) || ''
  if (!first) return 0
  const plain = lines.map(plainOf)
  const probes = [first.slice(0, 40), first.slice(0, 16), first.slice(0, 6)].filter((p, i, a) => p && a.indexOf(p) === i)
  let from = 0
  let to = lines.length
  if (section) {
    const hs = headingsOf(md)
    const idx = hs.findIndex(h => h.text === squash(section))
    if (idx >= 0) {
      from = hs[idx].line - 1
      const next = hs.slice(idx + 1).find(h => h.level <= hs[idx].level)
      to = next ? next.line - 1 : lines.length
    }
  }
  for (const probe of probes) {
    for (const [a, b] of [[from, to], [0, lines.length]]) {
      for (let i = a; i < b; i++) if (plain[i].includes(probe)) return i + 1
    }
  }
  return 0
}

/**
 * 正文里选中一段 → 要提交的锚点。
 * @param {object} p
 * @param {string} p.md          源文
 * @param {string} p.quote       选中的文字
 * @param {string} p.section     选区所在段落的标题文字(DOM 里往上找到的最近标题; 没有给 '')
 * @param {boolean} p.onHeading  选中的就是标题本身
 * @param {string} p.fallback    既没有标题也定位不到行时用的 SECTION 名(文档标题)
 */
export function anchorFromSelection({ md, quote, section = '', onHeading = false, fallback = '' }) {
  const q = squash(quote).slice(0, 500)
  const sec = squash(section)
  if (onHeading && sec) return { anchorType: 'SECTION', anchorRef: sec.slice(0, 255), anchorQuote: q }
  const line = locateLine(md, quote, sec)
  if (line) return { anchorType: 'LINE', anchorRef: String(line), anchorQuote: q }
  return { anchorType: 'SECTION', anchorRef: (sec || squash(fallback) || '—').slice(0, 255), anchorQuote: q }
}

/** 功能行 → 锚点: 编号优先, 没编号用 #taskId */
export function anchorFromFunction(fn) {
  const ref = squash(fn?.itemNo) || (fn?.id != null ? `#${fn.id}` : '')
  return { anchorType: 'FUNCTION', anchorRef: ref, anchorQuote: squash(fn?.name).slice(0, 500) }
}

/**
 * 评论锚点的展示: 返回 { key, params } 交给 $t。
 *   SECTION → 「§ 一、背景」; LINE → 「第 12 行 · 一、背景」; FUNCTION → 「功能 F-03」; DOC → 「整篇文档」
 */
export function anchorText(c, md = '') {
  switch (c?.anchorType) {
    case 'SECTION': return { key: 'reqdoc.anchor_section', params: { s: c.anchorRef || '' } }
    case 'LINE': {
      const s = sectionOfLine(md, Number(c.anchorRef) || 0)
      return s ? { key: 'reqdoc.anchor_line_in', params: { n: c.anchorRef, s } } : { key: 'reqdoc.anchor_line', params: { n: c.anchorRef } }
    }
    case 'FUNCTION': return { key: 'reqdoc.anchor_function', params: { no: c.anchorRef || '' } }
    default: return { key: 'reqdoc.anchor_doc', params: {} }
  }
}

/**
 * 正文里写了哪些 @姓名 → 对应 userId(只认团队名单里的人)。长名字先匹配并消掉, 「张三」不会误中「张三丰」
 * @param {string} text
 * @param {{userId: string, name: string}[]} team
 */
export function extractMentions(text, team = []) {
  let rest = String(text || '')
  const ids = []
  const people = [...(team || [])].filter(m => m?.name).sort((a, b) => b.name.length - a.name.length)
  for (const m of people) {
    const token = `@${m.name}`
    if (rest.includes(token)) {
      ids.push(String(m.userId))
      rest = rest.split(token).join(' ')
    }
  }
  return [...new Set(ids)]
}

/** 按时间正序(后端已排, 这里兜底: 时间相同按 id) */
export function sortComments(list) {
  return [...(list || [])].sort((a, b) => (new Date(a.createdAt) - new Date(b.createdAt)) || (Number(a.id) - Number(b.id)))
}
