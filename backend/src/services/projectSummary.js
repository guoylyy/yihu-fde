// 0.7.0 P2-b 项目总结(需求目标 2「每个项目有可读的总结」)的纯逻辑: 校验 / 分组 / 导出 Markdown。
// 不碰数据库, node --test 直接测; 取数在 routes/fde/project-summary.js。
//
// 口径与交付视图「本月」一致(routes/fde/delivery.js):
//   本期完成   = delivery_log 里 COMPLETED 事件落在该月的功能(去重), 按需求文档分组
//   本期计划   = 截止日期落在该月, 或粗排档(本周 / 下周 / 本月, 相对现在)落在该月的功能
//   未交付     = 本期计划里、该月没有完成事件、且现在也不是完成态的功能(带原因; 过了截止日的带延期天数)
//   当前阻塞   = 现在状态是 BLOCKED 的功能(不限期间), 带最近一次阻塞原因与起始时间
//   完成率     = 计划内且该月完成 / 计划数; 没有计划时为 null(不是 0%)

export const HEADLINE_MAX = 200
export const NOTE_MAX = 2000

export class SummaryError extends Error {
  constructor(message) { super(message); this.status = 400; this.code = 8330; this.error = 'VALIDATION' }
}

/** PUT 请求体 → {period, headline, note}; period 由调用方另行用 parseMonth 校验 */
export function parseSummaryBody(body) {
  const b = body && typeof body === 'object' ? body : {}
  if (b.headline != null && typeof b.headline !== 'string') throw new SummaryError('headline 必须是字符串')
  if (b.note != null && typeof b.note !== 'string') throw new SummaryError('note 必须是字符串')
  // 一句话: 压成一行
  const headline = String(b.headline ?? '').replace(/\s+/g, ' ').trim()
  const note = String(b.note ?? '').replace(/\r\n/g, '\n').trim()
  if (headline.length > HEADLINE_MAX) throw new SummaryError(`一句话总结最多 ${HEADLINE_MAX} 字`)
  if (note.length > NOTE_MAX) throw new SummaryError(`补充说明最多 ${NOTE_MAX} 字`)
  if (!b.period) throw new SummaryError('period 必填(YYYY-MM)')
  return { period: String(b.period), headline, note: note || null }
}

/**
 * 完成的功能按需求文档分组: [{docId, docNo, docTitle, functions:[{id, name, itemNo, completedAt, assigneeName}]}]
 * 文档按编号排, 没挂文档的排最后; 组内按完成时间先后
 */
export function groupDelivered(items) {
  const groups = new Map()
  for (const it of items || []) {
    const k = it.docId ? String(it.docId) : ''
    if (!groups.has(k)) groups.set(k, { docId: it.docId || null, docNo: it.docNo || null, docTitle: it.docTitle || null, functions: [] })
    groups.get(k).functions.push({
      id: it.id, name: it.name, itemNo: it.itemNo || null,
      completedAt: it.completedAt, assigneeName: it.assigneeName || null
    })
  }
  const list = [...groups.values()]
  for (const g of list) g.functions.sort((a, b) => new Date(a.completedAt) - new Date(b.completedAt))
  return list.sort((a, b) => {
    if (!a.docId !== !b.docId) return a.docId ? -1 : 1
    return (a.docNo || '~').localeCompare(b.docNo || '~')
  })
}

/** 东八区 MM-DD */
function mmdd(t) {
  if (!t) return ''
  return new Date(new Date(t).getTime() + 8 * 3600e3).toISOString().slice(5, 10)
}
const one = s => String(s ?? '').replace(/\s+/g, ' ').trim()

/**
 * 导出一段 Markdown, 直接粘群: 标题行 + 一句话 + 数字行 + 三块(交付了什么 / 没交付什么 / 卡在哪)。
 * 群聊多数不渲染 Markdown, 所以只用加粗 / 列表这类纯文本也能读的写法, 不用表格
 */
export function buildSummaryMarkdown({ project, period, delivered = [], notDelivered = [], blocked = [], stats = {}, summary = null }) {
  const name = project ? `${one(project.name)}${project.code ? `（${one(project.code)}）` : ''}` : ''
  // 「名称（编号）· 期间」: 全角括号后面不再补空格
  const out = [`**【项目总结】${name}${project?.code ? '' : ' '}· ${period}**`]
  if (summary?.headline) out.push(`一句话：${one(summary.headline)}`)
  const rate = stats.rate == null ? '—' : `${stats.rate}%`
  out.push(`本期完成 ${stats.completed ?? 0} 个 · 计划 ${stats.planned ?? 0} 个 · 完成率 ${rate} · 阻塞 ${stats.blockedCount ?? 0} 个`)

  out.push('', `**✅ 交付了什么（${stats.completed ?? 0}）**`)
  if (!delivered.length) out.push('- 本期没有完成的功能')
  for (const g of delivered) {
    const head = g.docId ? `${g.docNo ? `${g.docNo} ` : ''}${one(g.docTitle)}` : '未关联需求文档'
    out.push(`- ${head}：${g.functions.map(f => one(f.name)).join('、')}`)
  }

  out.push('', `**⏳ 没交付什么（${notDelivered.length}）**`)
  if (!notDelivered.length) out.push('- 本期计划都已完成')
  for (const f of notDelivered) {
    const bits = []
    if (f.plan) bits.push(`计划 ${f.plan}`)
    if (f.delayDays > 0) bits.push(`延期 ${f.delayDays} 天`)
    out.push(`- ${one(f.name)}${bits.length ? `（${bits.join('，')}）` : ''}：${one(f.reason)}`)
  }

  out.push('', `**⛔ 卡在哪（${blocked.length}）**`)
  if (!blocked.length) out.push('- 当前没有阻塞')
  for (const b of blocked) {
    out.push(`- ${one(b.name)}：${one(b.note) || '未写原因'}${b.since ? `（${mmdd(b.since)} 起）` : ''}`)
  }

  if (summary?.note) out.push('', `补充：${String(summary.note).trim()}`)
  return out.join('\n')
}
