// 0.7.0 P2-b 需求文档标注(需求 4.5): 选中正文 → 单色高亮, 只标不评论。
//
// 定位口径(后端 doc_annotation):
//   start/end_offset = 渲染后正文(.rdd-md)纯文字里的字符区间 [start, end), 与 Range.toString() / textContent 同一套计数;
//   quote = 选中的原文(原样)。重新渲染时先看偏移处的字是不是 quote, 是就用; 不是(正文改过 / 换了版本)就按 quote
//   在全文里找离原偏移最近的一处; 再找不到就算「原文已改动, 定位不到」, 不画, 在提示条里计数。
// 上半部分是纯逻辑(node --test 直接测), 下半部分是 DOM 小工具(只在浏览器里用)。

/**
 * 每条标注在当前正文里的位置: [{ ...a, start, end, moved }] + 定位不到的 unplaced
 * @param {string} text 当前正文纯文字
 * @param {{id, quote, startOffset, endOffset}[]} list
 */
export function placeAnnotations(text, list) {
  const placed = []
  const unplaced = []
  const t = String(text || '')
  for (const a of list || []) {
    const q = String(a?.quote || '')
    if (!q) { unplaced.push(a); continue }
    const s = Number(a.startOffset)
    if (Number.isInteger(s) && t.slice(s, s + q.length) === q) {
      placed.push({ ...a, start: s, end: s + q.length, moved: false })
      continue
    }
    // 偏移对不上: 找离原偏移最近的一处
    let best = -1
    for (let i = t.indexOf(q); i !== -1; i = t.indexOf(q, i + 1)) {
      if (best === -1 || Math.abs(i - s) < Math.abs(best - s)) best = i
    }
    if (best === -1) unplaced.push(a)
    else placed.push({ ...a, start: best, end: best + q.length, moved: true })
  }
  return { placed, unplaced }
}

/**
 * 有重叠的高亮切成互不重叠的段: [{ start, end, ids: [...] }], 按 start 升序。
 * 每段带覆盖它的全部标注 id, 点一段能列出所有人
 */
export function toSegments(placed) {
  const cuts = new Set()
  for (const p of placed || []) { cuts.add(p.start); cuts.add(p.end) }
  const xs = [...cuts].sort((a, b) => a - b)
  const out = []
  for (let i = 0; i < xs.length - 1; i++) {
    const [a, b] = [xs[i], xs[i + 1]]
    const ids = (placed || []).filter(p => p.start <= a && p.end >= b).map(p => String(p.id))
    if (!ids.length) continue
    const prev = out[out.length - 1]
    if (prev && prev.end === a && prev.ids.join() === ids.join()) prev.end = b
    else out.push({ start: a, end: b, ids })
  }
  return out
}

/** 要画哪些: 默认只画未解决的; 勾了「显示已解决」全画 */
export function visibleAnnotations(list, showResolved = false) {
  return (list || []).filter(a => showResolved || !a.resolved)
}

/** 提示条数字: 未解决 / 已解决 / 定位不到(只算会画的那些) */
export function annotationStats(list, unplaced = []) {
  const all = list || []
  return { open: all.filter(a => !a.resolved).length, resolved: all.filter(a => a.resolved).length, unplaced: (unplaced || []).length }
}

// ---------------- DOM(浏览器) ----------------

/** root 里的文字节点及其在纯文字里的区间 */
export function textNodes(root) {
  const out = []
  if (!root) return out
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */)
  let pos = 0
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const len = n.nodeValue.length
    out.push({ node: n, start: pos, end: pos + len })
    pos += len
  }
  return out
}

/** 选区 → 在 root 纯文字里的 {start, end, quote}; 选区不在 root 里返回 null */
export function rangeOffsets(root, range) {
  if (!root || !range || !root.contains(range.commonAncestorContainer)) return null
  const pre = root.ownerDocument.createRange()
  pre.selectNodeContents(root)
  pre.setEnd(range.startContainer, range.startOffset)
  const start = pre.toString().length
  const quote = range.toString()
  return { start, end: start + quote.length, quote }
}

/** 拆掉已画的高亮, 还原成纯文字节点 */
export function unwrapMarks(root) {
  if (!root) return
  for (const m of [...root.querySelectorAll('mark.rdd-hl')]) {
    const parent = m.parentNode
    while (m.firstChild) parent.insertBefore(m.firstChild, m)
    parent.removeChild(m)
    parent.normalize()
  }
}

/**
 * 按段画 <mark class="rdd-hl" data-ann="id id">; 一段跨多个文字节点时每个节点各包一层。
 * resolvedIds: 这些 id 全部已解决的段加 .resolved(显示已解决时变灰)
 */
export function applyMarks(root, segments, resolvedIds = new Set()) {
  if (!root) return
  const doc = root.ownerDocument
  // 从后往前包, 前面的偏移不受拆分影响
  for (const seg of [...segments].sort((a, b) => b.start - a.start)) {
    const pieces = textNodes(root).filter(t => t.end > seg.start && t.start < seg.end)
    for (const t of pieces.reverse()) {
      let node = t.node
      const from = Math.max(seg.start, t.start) - t.start
      const to = Math.min(seg.end, t.end) - t.start
      if (to <= from) continue
      if (to < node.nodeValue.length) node.splitText(to)
      if (from > 0) node = node.splitText(from)
      // 表格 / 列表之间的纯空白节点不包(包了会出现空的黄条)
      if (!node.nodeValue.trim()) continue
      const mark = doc.createElement('mark')
      mark.className = seg.ids.every(id => resolvedIds.has(id)) ? 'rdd-hl resolved' : 'rdd-hl'
      mark.dataset.ann = seg.ids.join(' ')
      node.parentNode.insertBefore(mark, node)
      mark.appendChild(node)
    }
  }
}
