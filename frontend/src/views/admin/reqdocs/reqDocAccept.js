// 0.8.7 需求文档验收(前端纯逻辑 + 打开清单 / 上传签字件): 与后端 services/reqdocAcceptance.js 同口径(后端为准)
import { withBase } from '../../../utils/base.js'
import { extOf, fmtSize, uploadAttachment, VIDEO_EXTS } from './reqDocAttach.js'

export const ACCEPT_DOC_EXTS = ['pdf', 'jpg', 'jpeg', 'png', 'docx', 'xlsx']
export const ACCEPT_VIDEO_EXTS = VIDEO_EXTS   // 0.8.22 验收截图之外也收视频(录屏 / 现场)
export const ACCEPT_EXTS = [...ACCEPT_DOC_EXTS, ...ACCEPT_VIDEO_EXTS]
export const ACCEPT_MAX_BYTES = 20 * 1024 * 1024
export const ACCEPT_VIDEO_MAX_BYTES = 200 * 1024 * 1024
export const ACCEPT_INPUT = ACCEPT_EXTS.map(e => `.${e}`).join(',')
export const acceptMaxBytes = name => (ACCEPT_VIDEO_EXTS.includes(extOf(name)) ? ACCEPT_VIDEO_MAX_BYTES : ACCEPT_MAX_BYTES)

/** 本地预检: 合格 null, 否则 { error, key, params }; 视频 ≤200MB, 其余 ≤20MB */
export function precheckAcceptance(file) {
  const ext = extOf(file?.name)
  if (!ACCEPT_EXTS.includes(ext)) return { error: 'ATTACHMENT_TYPE', key: 'reqdocAccept.err_type', params: { name: file?.name || '', exts: ACCEPT_EXTS.join(' / ') } }
  const max = acceptMaxBytes(file.name)
  if ((file.size || 0) > max) return { error: 'ATTACHMENT_TOO_LARGE', key: 'reqdocAccept.err_size', params: { name: file.name, size: fmtSize(file.size), max: fmtSize(max) } }
  return null
}

/** 附件列表 → 签字件(kind=ACCEPTANCE) / 辅助附件(其余, 老数据没 kind 也算辅助附件) */
export const acceptanceFiles = list => (list || []).filter(a => a.kind === 'ACCEPTANCE')
export const plainFiles = list => (list || []).filter(a => a.kind !== 'ACCEPTANCE')

/**
 * 验收区该显示什么:
 *   readonly   已作废(或已删) → 只读, 不给生成 / 上传 / 标记
 *   canUpload  能传签字件; canMark 未验收 + 有签字件 + 能标记 → 「标记验收通过」主按钮; canUnaccept 已验收 + 能标记 → 「取消验收」
 */
export function acceptanceUi(doc = {}, files = []) {
  const readonly = !!doc.voided || !!doc.deleted
  const v = doc.viewer || {}
  const accepted = !!doc.accepted
  return {
    accepted, readonly,
    canDownload: !readonly,
    canUpload: !readonly && !!v.canUploadAcceptance,
    canMark: !readonly && !accepted && !!v.canAccept && files.length > 0,
    needFileHint: !readonly && !accepted && !!v.canAccept && files.length === 0,
    canUnaccept: !readonly && accepted && !!v.canAccept
  }
}

/** 签字件上传(单文件, 字段名 file) */
export const uploadAcceptanceFile = (docId, file, opts = {}) =>
  uploadAttachment(docId, file, { ...opts, url: `/api/fde/requirement-docs/${docId}/acceptance-file`, field: 'file' })

/**
 * 打开验收清单: html → 新窗口打印视图(先同步开空窗口, 不被拦截); xlsx → <a download> 触发下载
 * getTicket = docId => Promise<{xlsxUrl, htmlUrl}>
 */
export async function openChecklist(docId, format, getTicket, { win = typeof window !== 'undefined' ? window : null, doc = typeof document !== 'undefined' ? document : null } = {}) {
  const w = format === 'html' && win ? win.open('', '_blank') : null
  try {
    const t = await getTicket(docId)
    const url = withBase(format === 'html' ? t.htmlUrl : t.xlsxUrl)
    if (format === 'html') {
      if (w) { try { w.opener = null } catch { /* ignore */ } w.location.href = url } else win?.open(url, '_blank', 'noopener')
    } else if (doc) {
      const a = doc.createElement('a')
      a.href = url
      a.download = ''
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
