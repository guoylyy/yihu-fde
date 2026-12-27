// 0.8.2 需求文档辅助附件(老板 2026-12-20「每个需求文档还可能要上传一些辅助的附件, 比如 html、pdf、excel 之类的」)
// 纯逻辑: 类型白名单 / 大小 / 数量上限 / 下载方式 / 删除权限 / 返回视图。路由在 routes/fde/reqdoc-attachments.js
import path from 'path'

export const ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024 // 单文件 20 MB
export const ATTACHMENT_MAX_COUNT = 20               // 每个文档最多 20 个(已删的不算)

/** 扩展名 → 存库 / 下载用的 Content-Type(不信客户端报的 mimetype) */
export const ATTACHMENT_TYPES = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv; charset=utf-8',
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  zip: 'application/zip'
}
export const ATTACHMENT_EXTS = Object.keys(ATTACHMENT_TYPES)

/** 0.8.22 视频: 只给验收区(kind=ACCEPTANCE)用, 不进辅助附件白名单; 下载时 inline 播放 + 支持 Range */
export const VIDEO_TYPES = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' }
export const VIDEO_EXTS = Object.keys(VIDEO_TYPES)
export const isVideoName = name => VIDEO_EXTS.includes(extOf(name))

/** 浏览器里直接预览(新窗口 inline)的类型; 其余一律以附件下载(0.8.22 视频也是新窗口直接播) */
export const INLINE_EXTS = ['pdf', 'html', 'htm', ...VIDEO_EXTS]

export const extOf = name => path.extname(String(name || '')).slice(1).toLowerCase()

export const mimeOf = name => ATTACHMENT_TYPES[extOf(name)] || VIDEO_TYPES[extOf(name)] || 'application/octet-stream'

export const dispositionOf = name => (INLINE_EXTS.includes(extOf(name)) ? 'inline' : 'attachment')

export function formatBytes(n) {
  const v = Number(n) || 0
  if (v < 1024) return `${v} B`
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`
  return `${(v / 1024 / 1024).toFixed(1)} MB`
}

/** 单个文件的类型 / 大小检查; 合格返回 null, 否则 { fileName, error, message } */
export function checkAttachmentMeta({ name, size = 0 }) {
  const ext = extOf(name)
  if (!ext || !ATTACHMENT_TYPES[ext]) {
    return {
      fileName: name, error: 'ATTACHMENT_TYPE',
      message: `「${name}」的类型${ext ? ` .${ext} ` : ' '}不支持。附件只收 ${ATTACHMENT_EXTS.join(' / ')}`
    }
  }
  if (size > ATTACHMENT_MAX_BYTES) {
    return {
      fileName: name, error: 'ATTACHMENT_TOO_LARGE',
      message: `「${name}」有 ${formatBytes(size)}，超过单个附件上限 ${formatBytes(ATTACHMENT_MAX_BYTES)}`
    }
  }
  return null
}

/** 数量上限: 已有 existing 个, 这次再传 adding 个; 超了返回提示文案, 否则 null */
export function countIssue(existing, adding) {
  if (existing + adding <= ATTACHMENT_MAX_COUNT) return null
  const left = Math.max(0, ATTACHMENT_MAX_COUNT - existing)
  return left
    ? `每个需求文档最多 ${ATTACHMENT_MAX_COUNT} 个附件：已有 ${existing} 个，这次最多还能传 ${left} 个（本次选了 ${adding} 个）`
    : `每个需求文档最多 ${ATTACHMENT_MAX_COUNT} 个附件，已经满了；先删掉不用的再传`
}

/**
 * 同一文档内按 sha256 去重: incoming = [{ fileName, sha256 }], existing = 已有(未删)附件 [{ fileName, sha256 }]
 * 返回冲突列表 [{ fileName, sameAs, message }](本次内部重复也算)
 */
export function duplicateIssues(incoming, existing) {
  const seen = new Map(existing.map(a => [a.sha256, a.fileName]))
  const out = []
  for (const f of incoming) {
    if (seen.has(f.sha256)) {
      const same = seen.get(f.sha256)
      out.push({ fileName: f.fileName, sameAs: same, error: 'ATTACHMENT_DUPLICATE', message: `「${f.fileName}」和已有附件「${same}」是同一个文件（内容完全相同），不用重复上传` })
    } else {
      seen.set(f.sha256, f.fileName)
    }
  }
  return out
}

/** 删除权限: 上传人 / ADMIN / 项目负责人 */
export function canDeleteAttachment(att, { userId, role, managerId } = {}) {
  const me = userId == null ? null : String(userId)
  if (!me) return false
  if (role === 'ADMIN') return true
  if (managerId != null && String(managerId) === me) return true
  return String(att.uploadedBy) === me
}

/** 已作废文档仍可看 / 下载附件, 但不能上传、删除 */
export const attachmentsWritable = doc => !doc.deletedAt && doc.status !== 'VOIDED'

/**
 * 存储 key: private/reqdoc-attachments/<docId>/<时间戳>_<sha256 前 8 位>_<安全文件名>
 * private/ 不经静态托管, 只能走鉴权下载
 */
export function attachmentKey(docId, sha256, safeName, now = Date.now()) {
  return `private/reqdoc-attachments/${docId}/${now}_${String(sha256).slice(0, 8)}_${safeName}`
}

/** RFC 5987 Content-Disposition(中文文件名) */
export function contentDisposition(name, disposition = dispositionOf(name)) {
  const ascii = String(name).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

export function attachmentView(a, { names = new Map(), viewer = null } = {}) {
  return {
    id: a.id, docId: a.docId, kind: a.kind || 'FILE', fileName: a.fileName, ext: extOf(a.fileName), mime: a.mime,
    sizeBytes: a.sizeBytes, sha256: a.sha256,
    preview: dispositionOf(a.fileName) === 'inline',
    uploadedBy: a.uploadedBy, uploadedByName: names.get(String(a.uploadedBy)) || null, uploadedAt: a.uploadedAt,
    downloadUrl: `/api/fde/attachments/${a.id}/download`,
    ...(viewer ? { canDelete: canDeleteAttachment(a, viewer) } : {})
  }
}
