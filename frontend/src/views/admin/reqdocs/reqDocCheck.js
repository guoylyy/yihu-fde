// 0.8.0 需求文档校验结果的前端口径(服务端为准, 这里只负责展示与本地快拦):
//   后端 POST /requirement-docs/validate(上传预检)、POST /(新建二次校验)、POST /:id/submit、GET /:id/validation
//   都返回同一个形状 { verdict, blocked, blocking[], warnings[], summary, parse, strict, specUrl, templateUrl }
//   拒绝时接口是 422, 错误体 details = 上面的结果
// 本地快拦只做「类型 / 大小」(免得把 11MB 的文件先传上去再被拒), code 与服务端一致

export const SPEC_PATH = '/admin/docs/reqdoc-spec'
export const TEMPLATE_URL = '/docs/templates/reqdoc-template.md'
export const MAX_MB = 10
export const MAX_BYTES = MAX_MB * 1024 * 1024
export const EXTS = ['md', 'markdown', 'docx', 'pdf']
export const BLOCK_CODES = ['REQDOC_FILE_TYPE', 'REQDOC_FILE_TOO_LARGE', 'REQDOC_EMPTY', 'REQDOC_NO_FUNCTIONS', 'REQDOC_DUPLICATE_TITLE']
export const WARN_CODES = ['W_NO_INTERACTION', 'W_NO_ACCEPTANCE', 'W_NO_ITEM_NO', 'W_FEW_ITEMS', 'W_DUP_NAMES']   // 0.8.1 + W_NO_INTERACTION

const ext = name => (/\.([^./\\]+)$/.exec(String(name || ''))?.[1] || '').toLowerCase()

/**
 * 本地快拦: 类型 / 大小不对 → 一份与服务端同形的 REJECT 结果(文案走 i18n: messageKey + params); 通过返回 null
 */
export function localFileCheck(file) {
  if (!file) return null
  const e = ext(file.name)
  let item = null
  if (!EXTS.includes(e)) {
    item = { code: 'REQDOC_FILE_TYPE', messageKey: 'reqdocCheck.local.REQDOC_FILE_TYPE', params: { name: file.name, ext: e ? `.${e}` : '—' } }
  } else if (file.size > MAX_BYTES) {
    item = { code: 'REQDOC_FILE_TOO_LARGE', messageKey: 'reqdocCheck.local.REQDOC_FILE_TOO_LARGE', params: { mb: (file.size / 1024 / 1024).toFixed(1), max: MAX_MB } }
  }
  if (!item) return null
  const blocking = [{ ...item, level: 'BLOCK', suggestionKeys: [1, 2, 3].map(i => `reqdocCheck.suggest.${item.code}.${i}`) }]
  return { verdict: 'REJECT', blocked: true, strict: false, blocking, warnings: [], parse: null, summary: null, local: true, specUrl: SPEC_PATH, templateUrl: TEMPLATE_URL }
}

/** 接口错误 → 校验结果(422 且带 details.verdict); 不是校验拒绝的错误返回 null(照常弹错) */
export function checkFromError(err) {
  const body = err?.data
  const d = body?.details
  if (!d || typeof d !== 'object' || !d.verdict || !Array.isArray(d.blocking)) return null
  return { ...d, error: body.error || null, errorCode: body.code ?? null }
}

/** 结果 → 显示档位: pass(绿) / warn(黄) / reject(红); 没结果 null */
export function checkTone(r) {
  if (!r) return null
  if (r.verdict === 'REJECT' || r.blocked) return 'reject'
  if (r.verdict === 'WARN') return 'warn'
  return 'pass'
}

/** 红条第一行显示的 code: 第一条拒绝的 code; 严格模式拦建议时是 REQDOC_STRICT */
export function rejectCode(r) {
  if (checkTone(r) !== 'reject') return null
  return r.blocking?.[0]?.code || 'REQDOC_STRICT'
}

/**
 * 上传弹窗的提交按钮该不该禁用: 上传方式 = 红就禁; 在线写的是草稿, 正文问题到提交评审再拦, 只有「同名」会被新建接口拒
 */
export function blocksCreate(r, mode = 'upload') {
  if (checkTone(r) !== 'reject') return false
  if (mode === 'upload') return true
  return (r.blocking || []).some(b => b.code === 'REQDOC_DUPLICATE_TITLE')
}

/** 通过 / 有建议时那句话的 i18n: 「已识别 12 个功能，来自「## 四、功能清单」」(没有章节时不提章节) */
export function passText(r) {
  const n = r?.parse?.total ?? 0
  return r?.parse?.sectionTitle
    ? { key: 'reqdocCheck.pass_from', params: { n, section: r.parse.sectionTitle } }
    : { key: 'reqdocCheck.pass_n', params: { n } }
}

/** 某条 issue 的建议(服务端给的中文原文优先, 本地快拦用 i18n key) */
export function suggestionsOf(item, t = k => k) {
  if (Array.isArray(item?.suggestions) && item.suggestions.length) return item.suggestions
  if (Array.isArray(item?.suggestionKeys)) return item.suggestionKeys.map(k => t(k))
  return []
}

/** 某条 issue 的正文(服务端 message 优先, 本地快拦走 i18n) */
export function messageOf(item, t = k => k) {
  if (item?.message) return item.message
  if (item?.messageKey) return t(item.messageKey, item.params || {})
  return item?.code || ''
}
