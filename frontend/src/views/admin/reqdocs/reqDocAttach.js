// 0.8.2 需求文档辅助附件(前端纯逻辑 + 上传 / 打开): 白名单 / 大小预检、类型图标、错误文案、带进度上传、短票打开
// 规则与后端 services/reqdocAttachments.js 同口径(后端为准: 预检只是让明显不行的文件不白传一遍)
import { withBase } from '../../../utils/base.js'

export const ATTACH_MAX_BYTES = 20 * 1024 * 1024
export const ATTACH_MAX_COUNT = 20
export const ATTACH_EXTS = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'html', 'htm', 'md', 'txt', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'zip']
export const ATTACH_ACCEPT = ATTACH_EXTS.map(e => `.${e}`).join(',')
// 0.8.22 视频(只出现在验收区)也是新窗口直接播放, 不下载
export const VIDEO_EXTS = ['mp4', 'mov', 'webm']
export const PREVIEW_EXTS = ['pdf', 'html', 'htm', ...VIDEO_EXTS]

export const extOf = name => {
  const m = /\.([^./\\]+)$/.exec(String(name || ''))
  return m ? m[1].toLowerCase() : ''
}

export function fmtSize(n) {
  const v = Number(n) || 0
  if (v < 1024) return `${v} B`
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`
  return `${(v / 1024 / 1024).toFixed(1)} MB`
}

/** 类型 → 图标分组(列表里一个色块 + 缩写) */
const KIND = {
  pdf: 'pdf', html: 'html', htm: 'html', doc: 'word', docx: 'word', xls: 'excel', xlsx: 'excel', csv: 'excel',
  ppt: 'ppt', pptx: 'ppt', md: 'text', txt: 'text', png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', zip: 'zip',
  mp4: 'video', mov: 'video', webm: 'video'
}
export const kindOf = name => KIND[extOf(name)] || 'file'
export const badgeOf = name => (extOf(name) || 'file').slice(0, 4).toUpperCase()

/**
 * 本地预检: 类型 / 大小。合格返回 null, 否则 { error, key, params }(key 是 i18n 键, 页面 $t(key, params))
 */
export function precheck(file) {
  const ext = extOf(file?.name)
  if (!ATTACH_EXTS.includes(ext)) return { error: 'ATTACHMENT_TYPE', key: 'reqdocAttach.err_type', params: { name: file?.name || '', ext: ext ? ` .${ext} ` : ' ', exts: ATTACH_EXTS.join(' / ') } }
  if ((file.size || 0) > ATTACH_MAX_BYTES) return { error: 'ATTACHMENT_TOO_LARGE', key: 'reqdocAttach.err_size', params: { name: file.name, size: fmtSize(file.size), max: fmtSize(ATTACH_MAX_BYTES) } }
  return null
}

/** 还能再传几个(已有 total 个 + 正在排队 queued 个) */
export const remaining = (total, queued = 0) => Math.max(0, ATTACH_MAX_COUNT - (Number(total) || 0) - (Number(queued) || 0))

/** 类型 / 大小 / 重复 是文件本身的问题, 重试没用; 网络 / 500 等可以重试 */
export const RETRY_USELESS = ['ATTACHMENT_TYPE', 'ATTACHMENT_TOO_LARGE', 'ATTACHMENT_DUPLICATE', 'DOC_VOIDED', 'FORBIDDEN']
export const retryable = item => item?.status === 'error' && !RETRY_USELESS.includes(item.errorCode)

let seq = 0
/** 选中的文件 → 队列项; 预检不过的直接是 error 态(带文案键) */
export function toQueueItem(file) {
  const bad = precheck(file)
  return {
    uid: `q${Date.now()}-${++seq}`, file, name: file.name, size: file.size,
    status: bad ? 'error' : 'pending', progress: 0,
    errorCode: bad?.error || null, errorKey: bad?.key || null, errorParams: bad?.params || null, errorText: ''
  }
}

/**
 * XHR 上传一个文件(fetch 拿不到上传进度); 成功 resolve 后端 data, 失败 reject Error{status, error, message}
 * 0.8.7 url / field 可换: 签字件走 /acceptance-file, 字段名 file
 */
export function uploadAttachment(docId, file, { onProgress, token = localStorage.getItem('fde_internal_token') || '', url = `/api/fde/requirement-docs/${docId}/attachments`, field = 'files' } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', withBase(url))
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.upload.onprogress = e => { if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100)) }
    xhr.onload = () => {
      let body = {}
      try { body = JSON.parse(xhr.responseText || '{}') } catch { /* 非 JSON(网关报错页) */ }
      if (xhr.status >= 200 && xhr.status < 300 && body.code === 0) return resolve(body.data)
      const err = new Error(body.message || `HTTP ${xhr.status}`)
      err.status = xhr.status
      err.error = body.error || (xhr.status === 413 ? 'ATTACHMENT_TOO_LARGE' : null)
      err.data = body.data
      reject(err)
    }
    xhr.onerror = () => { const err = new Error('NETWORK'); err.error = 'NETWORK'; reject(err) }
    const fd = new FormData()
    fd.append(field, file, file.name)
    xhr.send(fd)
  })
}

/**
 * 按顺序上传队列里 pending 的项(数量 / 去重判断才稳定); 每项就地改 status / progress / 错误
 * 返回 { ok, failed } 计数
 */
export async function runQueue(docId, items, { upload = uploadAttachment, onDone } = {}) {
  let ok = 0
  let failed = 0
  for (const it of items) {
    if (it.status !== 'pending') continue
    it.status = 'uploading'
    it.progress = 0
    try {
      const data = await upload(docId, it.file, { onProgress: p => { it.progress = p } })
      it.status = 'done'
      it.progress = 100
      ok++
      onDone?.(it, data)
    } catch (e) {
      it.status = 'error'
      it.errorCode = e.error || null
      it.errorKey = e.error === 'NETWORK' ? 'reqdocAttach.err_network' : null
      it.errorParams = null
      it.errorText = e.error === 'NETWORK' ? '' : e.message
      failed++
    }
  }
  return { ok, failed }
}

/** 失败项重新排队 */
export function requeue(item) {
  Object.assign(item, { status: 'pending', progress: 0, errorCode: null, errorKey: null, errorParams: null, errorText: '' })
}

/**
 * 打开附件: 先同步开一个空窗口(不被拦截弹窗), 换到短票地址后再跳; 预览类(pdf / html)新窗口看, 其余触发下载
 * getTicket = id => Promise<{url, preview}>
 */
export async function openAttachment(att, getTicket, { win = typeof window !== 'undefined' ? window : null, doc = typeof document !== 'undefined' ? document : null } = {}) {
  const preview = PREVIEW_EXTS.includes(extOf(att.fileName))
  const w = preview && win ? win.open('', '_blank') : null
  try {
    const t = await getTicket(att.id)
    const url = withBase(t.url)
    if (preview) {
      if (w) { try { w.opener = null } catch { /* ignore */ } w.location.href = url } else win?.open(url, '_blank', 'noopener')
    } else if (doc) {
      const a = doc.createElement('a')
      a.href = url
      a.download = att.fileName || ''
      a.rel = 'noopener'
      doc.body.appendChild(a)
      a.click()
      a.remove()
    }
    return url
  } catch (e) {
    w?.close()
    throw e
  }
}

/**
 * 一次选的文件 → 队列项; 超出还能传的个数的那些直接标「超出上限」(不发请求), 其余照常预检
 * slots = 还能传几个(remaining(total, 排队中))
 */
export function queueFrom(files, slots) {
  let left = Math.max(0, Number(slots) || 0)
  return Array.from(files || []).map(f => {
    const it = toQueueItem(f)
    if (it.status === 'pending') {
      if (left > 0) left--
      else Object.assign(it, { status: 'error', errorCode: 'TOO_MANY_ATTACHMENTS', errorKey: 'reqdocAttach.err_count', errorParams: { max: ATTACH_MAX_COUNT } })
    }
    return it
  })
}
