// 0.8.21 功能(task)的验收材料(老板 2026-12-27「需要上传验收材料, 单独分出来, 可以图片, 可以是视频, 需要能够保留验收的证据」)
// 纯逻辑: 类型白名单 / 内容嗅探 / 大小 / 数量上限 / 权限 / 存储 key / 返回视图 / Range 解析。路由在 routes/fde/task-acceptance.js
//
// 上传口径(整批原子): 一次请求里只要有一个文件不合格(类型 / 大小 / 重复 / 超数量), 整批都不入库,
// 返回 422(重复是 409), data.rejected 逐个列出 { fileName, error, message }。前端一次只传一个文件, 每个文件各自成功 / 失败。
import path from 'path'

export const IMAGE_MAX_BYTES = 10 * 1024 * 1024    // 图片单个 ≤ 10 MB
export const VIDEO_MAX_BYTES = 200 * 1024 * 1024   // 视频单个 ≤ 200 MB
export const PER_REQUEST_MAX = 10                  // 一次最多 10 个
export const PER_TASK_MAX = 30                     // 每个功能最多 30 个(已删的不算)

/** 扩展名 → { kind, mime }(Content-Type 按扩展名定, 不信客户端报的 mimetype) */
export const EVIDENCE_TYPES = {
  jpg: { kind: 'IMAGE', mime: 'image/jpeg' },
  jpeg: { kind: 'IMAGE', mime: 'image/jpeg' },
  png: { kind: 'IMAGE', mime: 'image/png' },
  webp: { kind: 'IMAGE', mime: 'image/webp' },
  gif: { kind: 'IMAGE', mime: 'image/gif' },
  mp4: { kind: 'VIDEO', mime: 'video/mp4' },
  mov: { kind: 'VIDEO', mime: 'video/quicktime' },
  webm: { kind: 'VIDEO', mime: 'video/webm' }
}
export const EVIDENCE_EXTS = Object.keys(EVIDENCE_TYPES)

export const extOf = name => path.extname(String(name || '')).slice(1).toLowerCase()
export const typeOf = name => EVIDENCE_TYPES[extOf(name)] || null
export const maxBytesOf = kind => (kind === 'VIDEO' ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES)

export function formatBytes(n) {
  const v = Number(n) || 0
  if (v < 1024) return `${v} B`
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`
  return `${(v / 1024 / 1024).toFixed(1)} MB`
}

const issue = (fileName, error, message) => ({ fileName, error, message })

/** 单个文件的类型 / 大小检查(只看文件名 + 大小); 合格返回 null, 否则 { fileName, error, message } */
export function checkEvidenceMeta({ name, size = 0 }) {
  const t = typeOf(name)
  if (!t) {
    const ext = extOf(name)
    return issue(name, 'ACCEPTANCE_FILE_TYPE', `「${name}」的类型${ext ? ` .${ext} ` : ' '}不能作为验收材料。图片只收 jpg / jpeg / png / webp / gif，视频只收 mp4 / mov / webm`)
  }
  const max = maxBytesOf(t.kind)
  if (Number(size) > max) {
    return issue(name, 'ACCEPTANCE_FILE_TOO_LARGE', `「${name}」有 ${formatBytes(size)}，超过${t.kind === 'VIDEO' ? '视频' : '图片'}单个上限 ${formatBytes(max)}`)
  }
  return null
}

/**
 * 内容嗅探: 文件头要和扩展名对得上(改了后缀的 exe / 文本不收)。head = 文件开头 ≥ 16 字节的 Buffer
 * 返回 true / false
 */
export function sniffMatches(ext, head) {
  const b = Buffer.isBuffer(head) ? head : Buffer.from(head || [])
  const at = (off, bytes) => bytes.every((v, i) => b[off + i] === v)
  const ascii = (off, s) => b.length >= off + s.length && b.toString('latin1', off, off + s.length) === s
  switch (String(ext).toLowerCase()) {
    case 'png': return at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    case 'jpg': case 'jpeg': return at(0, [0xff, 0xd8, 0xff])
    case 'gif': return ascii(0, 'GIF87a') || ascii(0, 'GIF89a')
    case 'webp': return ascii(0, 'RIFF') && ascii(8, 'WEBP')
    case 'webm': return at(0, [0x1a, 0x45, 0xdf, 0xa3])
    case 'mp4': case 'mov':
      // ISO-BMFF / QuickTime: 第 4~8 字节是 atom 类型(ftyp 最常见; 老 mov 可能以 moov / mdat / wide / free / skip 开头)
      return ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].some(t => ascii(4, t))
    default: return false
  }
}

export function sniffIssue(name, head) {
  if (sniffMatches(extOf(name), head)) return null
  return issue(name, 'ACCEPTANCE_FILE_TYPE', `「${name}」的内容不是真正的${typeOf(name)?.kind === 'VIDEO' ? '视频' : '图片'}（扩展名和文件内容对不上），不能作为验收材料`)
}

/** 数量上限: 已有 existing 个, 这次再传 adding 个; 超了返回文案, 否则 null */
export function countIssue(existing, adding) {
  if (existing + adding <= PER_TASK_MAX) return null
  const left = Math.max(0, PER_TASK_MAX - existing)
  return left
    ? `每个功能最多 ${PER_TASK_MAX} 个验收材料：已有 ${existing} 个，这次最多还能传 ${left} 个（本次选了 ${adding} 个）`
    : `每个功能最多 ${PER_TASK_MAX} 个验收材料，已经满了；先删掉不用的再传`
}

/**
 * 同一功能内按 sha256 去重: incoming = [{ fileName, sha256 }], existing = 未删材料 [{ id, fileName, sha256 }]
 * 返回 [{ fileName, error, message, existingId }](本次内部重复也算, existingId 为 null)
 */
export function duplicateIssues(incoming, existing) {
  const seen = new Map(existing.map(a => [a.sha256, a]))
  const out = []
  for (const f of incoming) {
    const hit = seen.get(f.sha256)
    if (hit) {
      out.push({ ...issue(f.fileName, 'ACCEPTANCE_FILE_DUPLICATE', `「${f.fileName}」和已有验收材料「${hit.fileName}」是同一个文件（内容完全相同），不用重复上传`), existingId: hit.id ?? null })
    } else {
      seen.set(f.sha256, { fileName: f.fileName, id: null })
    }
  }
  return out
}

const same = (a, b) => a != null && b != null && String(a) === String(b)

/**
 * 能不能上传: ADMIN / 经理(MANAGER, 能验收的人) / 项目负责人 / 任务负责人(assigneeUserId = 负责工程师的 userId)
 * viewer = { userId, role, managerId, assigneeUserId }
 */
export function canUploadEvidence({ userId, role, managerId, assigneeUserId } = {}) {
  if (userId == null) return false
  if (role === 'ADMIN' || role === 'MANAGER') return true
  return same(userId, managerId) || same(userId, assigneeUserId)
}

/** 能不能删: 上传人本人 / 项目负责人 / ADMIN */
export function canDeleteEvidence(file, { userId, role, managerId } = {}) {
  if (userId == null) return false
  if (role === 'ADMIN') return true
  return same(userId, managerId) || same(userId, file?.uploadedBy)
}

/** 存储 key: private/task-acceptance/<taskId>/<sha256 前 16 位>.<ext>; 同功能同内容同一个 key(去重后不会并存两条未删记录) */
export function evidenceKey(taskId, sha256, ext) {
  return `private/task-acceptance/${taskId}/${String(sha256).slice(0, 16)}.${String(ext).toLowerCase()}`
}

/** 列表 / 上传返回的一条; ticket 有值时 url 带上短票(<img> / <video> 带不了 Authorization 头) */
export function evidenceView(f, { names = new Map(), viewer = null, ticket = null } = {}) {
  const base = `/api/fde/acceptance-files/${f.id}`
  return {
    id: f.id, taskId: f.taskId, kind: f.kind, fileName: f.fileName, ext: extOf(f.fileName), mime: f.mime,
    sizeBytes: Number(f.sizeBytes), sha256: f.sha256,
    uploadedBy: f.uploadedBy, uploadedByName: names.get(String(f.uploadedBy)) || null, uploadedAt: f.uploadedAt,
    url: ticket ? `${base}?ticket=${encodeURIComponent(ticket)}` : base,
    ...(viewer ? { canDelete: canDeleteEvidence(f, viewer) } : {})
  }
}

/** 进入 VERIFIED 被拦时的统一文案 */
export const EVIDENCE_REQUIRED_MESSAGE = '请先上传验收材料（截图或视频）再标记验收通过'

/** RFC 5987 Content-Disposition(inline + 中文文件名) */
export function inlineDisposition(name) {
  const ascii = String(name).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

/**
 * 解析单段 Range 头(bytes=a-b / bytes=a- / bytes=-n); size = 文件大小
 * 返回 null(没有 / 不认识的 Range → 整个文件 200) | { start, end }(206) | 'UNSATISFIABLE'(416)
 * 多段 Range(逗号)不支持, 按整个文件返回
 */
export function parseRange(header, size) {
  if (!header || typeof header !== 'string') return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m) return null
  const [, a, b] = m
  if (a === '' && b === '') return null
  let start
  let end
  if (a === '') {
    const n = Number(b)
    if (!n) return 'UNSATISFIABLE'
    start = Math.max(0, size - n)
    end = size - 1
  } else {
    start = Number(a)
    end = b === '' ? size - 1 : Math.min(Number(b), size - 1)
  }
  if (start >= size || start > end) return 'UNSATISFIABLE'
  return { start, end }
}
