// 0.8.21 功能验收材料(前端纯逻辑): 白名单 / 大小预检、队列、上传地址、列表行标签、时长格式、灯箱切换
// 规则与后端 services/taskAcceptance.js 同口径(后端为准: 预检只是让明显不行的文件不白传一遍)
import { uploadAttachment, runQueue as runAttachQueue, fmtSize } from '../../views/admin/reqdocs/reqDocAttach.js'

export { fmtSize }

export const IMAGE_MAX_BYTES = 10 * 1024 * 1024
export const VIDEO_MAX_BYTES = 200 * 1024 * 1024
export const PER_TASK_MAX = 30
export const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif']
export const VIDEO_EXTS = ['mp4', 'mov', 'webm']
export const EVIDENCE_EXTS = [...IMAGE_EXTS, ...VIDEO_EXTS]
/** 文件选择框: 系统相册 / 相机能直接选(手机上 image/* 会给「拍照」入口) */
export const EVIDENCE_ACCEPT = 'image/*,video/*'

export const extOf = name => {
  const m = /\.([^./\\]+)$/.exec(String(name || ''))
  return m ? m[1].toLowerCase() : ''
}
export function kindOfName(name) {
  const e = extOf(name)
  if (IMAGE_EXTS.includes(e)) return 'IMAGE'
  if (VIDEO_EXTS.includes(e)) return 'VIDEO'
  return null
}

/** 本地预检: 类型 / 大小; 合格 null, 否则 { error, key, params }(key 是 i18n 键) */
export function precheck(file) {
  const name = file?.name || ''
  const kind = kindOfName(name)
  if (!kind) {
    const ext = extOf(name)
    return { error: 'ACCEPTANCE_FILE_TYPE', key: 'taskEvidence.err_type', params: { name, ext: ext ? ` .${ext} ` : ' ' } }
  }
  const max = kind === 'VIDEO' ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES
  if ((file.size || 0) > max) {
    return { error: 'ACCEPTANCE_FILE_TOO_LARGE', key: kind === 'VIDEO' ? 'taskEvidence.err_size_video' : 'taskEvidence.err_size_image', params: { name, size: fmtSize(file.size), max: fmtSize(max) } }
  }
  return null
}

export const remaining = (total, queued = 0) => Math.max(0, PER_TASK_MAX - (Number(total) || 0) - (Number(queued) || 0))

/** 类型 / 大小 / 重复 / 满了 / 无权 是文件或权限本身的问题, 重试没用 */
export const RETRY_USELESS = ['ACCEPTANCE_FILE_TYPE', 'ACCEPTANCE_FILE_TOO_LARGE', 'ACCEPTANCE_FILE_DUPLICATE', 'TOO_MANY_FILES', 'FORBIDDEN']
export const retryable = item => item?.status === 'error' && !RETRY_USELESS.includes(item.errorCode)

let seq = 0
/** 一次选的文件 → 队列项; 预检不过的直接是失败态, 超出还能传的个数的标「满了」(不发请求) */
export function queueFrom(files, slots) {
  let left = Math.max(0, Number(slots) || 0)
  return Array.from(files || []).map(file => {
    const bad = precheck(file)
    const it = {
      uid: `ev${Date.now()}-${++seq}`, file, name: file.name, size: file.size, kind: kindOfName(file.name),
      status: bad ? 'error' : 'pending', progress: 0,
      errorCode: bad?.error || null, errorKey: bad?.key || null, errorParams: bad?.params || null, errorText: ''
    }
    if (it.status === 'pending') {
      if (left > 0) left--
      else Object.assign(it, { status: 'error', errorCode: 'TOO_MANY_FILES', errorKey: 'taskEvidence.err_count', errorParams: { max: PER_TASK_MAX } })
    }
    return it
  })
}

export const uploadUrl = taskId => `/api/fde/tasks/${taskId}/acceptance-files`

/** 一个文件一个请求(每个文件各自的进度 / 成败); 后端整批原子, 这里一次只送一个 */
export function uploadEvidence(taskId, file, opts = {}) {
  return uploadAttachment(taskId, file, { ...opts, url: uploadUrl(taskId), field: 'files' })
}

/** 顺序上传队列(数量 / 去重判断才稳定); 返回 { ok, failed } */
export function runQueue(taskId, items, { upload = uploadEvidence, onDone } = {}) {
  return runAttachQueue(taskId, items, { upload, onDone })
}

/** 秒 → m:ss / h:mm:ss; 拿不到(NaN / Infinity / 0)返回 '' */
export function fmtDuration(sec) {
  const s = Math.round(Number(sec))
  if (!Number.isFinite(s) || s <= 0) return ''
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`
}

/**
 * 任务列表 / 看板一行的证据标签:
 *   有材料 → { type: 'count', n }(「证据 N」); DONE 且 0 材料 → { type: 'pending' }(灰字「待上传验收证据」); 其余 null
 */
export function evidenceBadge(task) {
  const n = Number(task?.acceptanceFileCount) || 0
  if (n > 0) return { type: 'count', n }
  if (task?.status === 'DONE') return { type: 'pending' }
  return null
}

/** 存量: 已 VERIFIED 但 0 份材料 → 黄条「历史验收, 没有留存验收材料」 */
export const isLegacyVerified = (status, total) => status === 'VERIFIED' && !(Number(total) > 0)

/** 灯箱左右切换(首尾循环) */
export function stepIndex(i, n, dir) {
  if (!n) return 0
  return (((Number(i) || 0) + dir) % n + n) % n
}
