import { withBase } from '../utils/base.js'
import { $t } from '../i18n/index.js'
import { ElMessage } from 'element-plus'
// FDE 平台 API helper
// 自动从 localStorage 读取 token 加 Authorization 头

function getInternalToken() {
  return localStorage.getItem('fde_internal_token') || ''
}

// 0.8.17 首屏预热: 启动时(页面 chunk 还在下载)就用页面自己会发的同一个调用先把 GET 发出去(router/prefetch.js warmRouteData),
// 页面挂载后再发同一个地址时直接接住这次的结果(只接一次, 15 秒内有效)。只对不带任何选项的普通 GET 生效。
// 预热阶段只存「状态码 + 返回体」, 报错文案等页面真正要的时候再生成(那时语言包已经到了)。
const WARM_TTL = 15000
const warmed = new Map()
let warming = false
export function warmUp(fn) {
  warming = true
  try { fn() } catch { /* 预热失败无所谓 */ } finally { warming = false }
}
/** 测试用: 清空预热缓存 */
export function clearWarm() { warmed.clear() }
const isPlainGet = options => !Object.keys(options).length

async function request(url, options = {}) {
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData
  const headers = {
    ...(isForm ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers || {})
  }
  if (getInternalToken() && !headers.Authorization) {
    headers.Authorization = 'Bearer ' + getInternalToken()
  }
  if (warming) {
    if (!isPlainGet(options) || !headers.Authorization) return null
    const p = fetch(url, { headers }).then(r => r.json().catch(() => ({})).then(data => ({ status: r.status, data })))
    p.catch(() => {})
    warmed.set(url, { at: Date.now(), p })
    return null
  }
  const w = isPlainGet(options) ? warmed.get(url) : null
  if (w) {
    warmed.delete(url)
    if (Date.now() - w.at <= WARM_TTL) {
      const hit = await w.p.catch(() => null)
      if (hit) return finish(hit.status, hit.data, options)
    }
  }
  const timeout = options.timeout || 20000
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  // 调用方自己的取消信号(如「生成中」点了取消): 和超时共用同一个 controller
  const outer = options.signal
  if (outer) {
    if (outer.aborted) controller.abort()
    else outer.addEventListener('abort', () => controller.abort(), { once: true })
  }
  let res
  try {
    res = await fetch(url, { ...options, headers, signal: controller.signal })
  } catch (e) {
    clearTimeout(timer)
    if (e.name === 'AbortError' && outer?.aborted) {
      const err = new Error($t('common.cancelled'))
      err.code = 'ABORTED'
      throw err
    }
    // 2026-07-07 P2-2: fetch 失败（断网/CORS/超时）友好提示
    if (e.name === 'AbortError') {
      const err = new Error($t('common.request_timed_out_s_please_try', { p0: timeout / 1000 }))
      err.code = 'TIMEOUT'
      err.original = e
      throw err
    }
    const err = new Error($t('common.network_error_check_your_connection_try'))
    err.code = 'NETWORK'
    err.original = e
    throw err
  }
  clearTimeout(timer)
  const data = await res.json().catch(() => ({}))
  return finish(res.status, data, options)
}

/** 返回体 → 业务数据 / 抛出带友好文案的错误 */
function finish(status, data, options) {
  if (data.code !== 0) {
    // 2026-07-07 P2-2: 错误码映射为人类可读提示
    // v1.4.x bugfix: 各路由业务 code 与鉴权错误码撞号(如 1001='无工程师档案'),
    // 无条件按 code 映射会把真实错误吞成「未登录」。改为后端 message 优先,
    // 仅 HTTP 401/403(真鉴权失败)时用鉴权类文案兜底
    const friendly = {
      1001: $t('common.not_signed_in_please_sign_in'),
      1002: $t('common.session_expired_please_sign_in_again'),
      1003: $t('common.no_access_this_data_contact_administrator'),
      9001: $t('common.internal_server_error_please_try_again'),
      9002: $t('common.invalid_request_parameters'),
      9003: $t('common.you_dont_have_permission_for_this'),
      9004: $t('common.resource_doesnt_exist_or_was_deleted')
    }[data.code]
    // 401 是登录态问题, 用统一文案; 403 后端会说清楚缺什么权限、该找谁, 优先用后端的话
    const message = status === 401
      ? (friendly || data.message || $t('index.session_expired_please_sign_in_again'))
      : status === 403 ? (data.message || friendly) : (data.message || friendly || `HTTP ${status}`)
    const err = new Error(message)
    err.code = data.code
    err.data = data
    throw err
  }
  // 操作成功但有需要知道的事(如关闭里程碑时还有任务没做完)
  if (data._warn) ElMessage.warning({ message: data._warn, duration: 6000 })
  // full: 连同 meta 一起要(如团队接口的统计周、阈值), 返回 { data, meta }
  return options.full ? { data: data.data, meta: data.meta || {} } : data.data
}

/** 去掉空参数, 免得拼出 week=&ownerId= */
function clean(params) {
  return Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''))
}

/** OKR 代操作: 有 targetUserId 才带上, 其余字段原样(null 也照发, 不像 clean 那样过滤) */
function withTarget(body, targetUserId) {
  return targetUserId ? { ...body, targetUserId: String(targetUserId) } : body
}

// ============== FDE 内部 API ==============
export const fde = {
  customers: {
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/customers' + (q ? '?' + q : ''))
    },
    detail: (id) => request(`/api/fde/customers/${id}`),
    stats: () => request('/api/fde/customers/_meta/stats'),
    create: (data) => request('/api/fde/customers', { method: 'POST', body: JSON.stringify(data) }),
    update: (id, data) => request(`/api/fde/customers/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    remove: (id) => request(`/api/fde/customers/${id}`, { method: 'DELETE' }),
    addContact: (id, data) => request(`/api/fde/customers/${id}/contacts`, { method: 'POST', body: JSON.stringify(data) }),
    updateContact: (customerId, contactId, data) => request(`/api/fde/customers/${customerId}/contacts/${contactId}`, { method: 'PUT', body: JSON.stringify(data) }),
    removeContact: (customerId, contactId) => request(`/api/fde/customers/${customerId}/contacts/${contactId}`, { method: 'DELETE' })
  },
  projects: {
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/projects' + (q ? '?' + q : ''))
    },
    detail: (id) => request(`/api/fde/projects/${id}`),
    // 0.7.0 P2-b 项目总结: 自动汇总 + 一句话结论(同一项目同一月一条, 覆盖保存)
    summary: (id, period) => request(`/api/fde/projects/${id}/summary` + (period ? `?period=${encodeURIComponent(period)}` : '')),
    saveSummary: (id, data) => request(`/api/fde/projects/${id}/summary`, { method: 'PUT', body: JSON.stringify(data) }),
    update: (id, data) => request(`/api/fde/projects/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    stats: (params = {}) => { const q = new URLSearchParams(params).toString(); return request('/api/fde/projects/_meta/stats' + (q ? '?' + q : '')) },   // v2.5.5(#914) 可按小组过滤
    create: (data) => request('/api/fde/projects', { method: 'POST', body: JSON.stringify(data) }),
    update: (id, data) => request(`/api/fde/projects/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    remove: (id) => request(`/api/fde/projects/${id}`, { method: 'DELETE' }),
    addMember: (id, data) => request(`/api/fde/projects/${id}/members`, { method: 'POST', body: JSON.stringify(data) }),
    updateMember: (projectId, memberId, data) => request(`/api/fde/projects/${projectId}/members/${memberId}`, { method: 'PUT', body: JSON.stringify(data) }),
    removeMember: (projectId, memberId) => request(`/api/fde/projects/${projectId}/members/${memberId}`, { method: 'DELETE' }),
    pin: (id) => request(`/api/fde/projects/${id}/pin`, { method: 'PUT' }),   // v2.0.8(#422): 置顶/取消置顶(本人维度)
    // v2.5.5(#915) 关闭归档 / 恢复
    close: (id, reason) => request(`/api/fde/projects/${id}/close`, { method: 'POST', body: JSON.stringify({ reason: reason || '' }) }),
    reopen: (id) => request(`/api/fde/projects/${id}/reopen`, { method: 'POST', body: '{}' }),
    availableUsers: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/projects/_meta/available-users' + (q ? '?' + q : ''))
    },
    // 2026-07-03: 里程碑 CRUD
    // v1.9.3: 里程碑列表(任务/工时页筛选下拉用, 此前只能从项目详情整包捞)
    milestones: (projectId, params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request(`/api/fde/projects/${projectId}/milestones` + (q ? '?' + q : ''))
    },
    createMilestone: (projectId, data) => request(`/api/fde/projects/${projectId}/milestones`, { method: 'POST', body: JSON.stringify(data) }),
    updateMilestone: (projectId, milestoneId, data) => request(`/api/fde/projects/${projectId}/milestones/${milestoneId}`, { method: 'PUT', body: JSON.stringify(data) }),
    removeMilestone: (projectId, milestoneId) => request(`/api/fde/projects/${projectId}/milestones/${milestoneId}`, { method: 'DELETE' }),
    // v2.8.0(#1143) 里程碑路径图聚合: params { milestoneId?: id | 'none' }
    roadmap: (projectId, params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request(`/api/fde/projects/${projectId}/roadmap` + (q ? '?' + q : ''))
    },
    // 2026-07-09: 问题 (Issue) CRUD
    createIssue: (projectId, data) => request(`/api/fde/projects/${projectId}/issues`, { method: 'POST', body: JSON.stringify(data) }),
    updateIssue: (projectId, issueId, data) => request(`/api/fde/projects/${projectId}/issues/${issueId}`, { method: 'PUT', body: JSON.stringify(data) }),
    removeIssue: (projectId, issueId) => request(`/api/fde/projects/${projectId}/issues/${issueId}`, { method: 'DELETE' }),
    // 2026-07-09: 风险 (Risk) CRUD
    createRisk: (projectId, data) => request(`/api/fde/projects/${projectId}/risks`, { method: 'POST', body: JSON.stringify(data) }),
    updateRisk: (projectId, riskId, data) => request(`/api/fde/projects/${projectId}/risks/${riskId}`, { method: 'PUT', body: JSON.stringify(data) }),
    removeRisk: (projectId, riskId) => request(`/api/fde/projects/${projectId}/risks/${riskId}`, { method: 'DELETE' }),
    // 2026-07-09: 代码仓库 (Repository) CRUD
    parseRepo: (url) => request('/api/fde/projects/_meta/parse-repo', { method: 'POST', body: JSON.stringify({ url }) }),
    createRepo: (projectId, data) => request(`/api/fde/projects/${projectId}/repositories`, { method: 'POST', body: JSON.stringify(data) }),
    updateRepo: (projectId, repoId, data) => request(`/api/fde/projects/${projectId}/repositories/${repoId}`, { method: 'PUT', body: JSON.stringify(data) }),
    removeRepo: (projectId, repoId) => request(`/api/fde/projects/${projectId}/repositories/${repoId}`, { method: 'DELETE' }),
    // 2026-07-20: 仓库提交动态
    // v2.0.5(#405): 进展驾驶舱聚合
    progressDashboard: (projectId, view) => request(`/api/fde/projects/${projectId}/progress-dashboard` + (view ? `?view=${view}` : '')),
    activities: (projectId, params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request(`/api/fde/projects/${projectId}/activities` + (q ? '?' + q : ''))
    },
    syncRepos: (projectId) => request(`/api/fde/projects/${projectId}/repositories/sync`, { method: 'POST' })
  },
  engineers: {
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/engineers' + (q ? '?' + q : ''))
    },
    detail: (id) => request(`/api/fde/engineers/${id}`),
    create: (data) => request('/api/fde/engineers', { method: 'POST', body: JSON.stringify(data) }),
    update: (id, data) => request(`/api/fde/engineers/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    remove: (id) => request(`/api/fde/engineers/${id}`, { method: 'DELETE' })
  },
  timesheets: {
    // v2.1.7(#495) 报工任务关联: 覆盖率观察与强制开关
    taskLinkConfig: () => request('/api/fde/timesheets/_meta/task-link-config'),
    setTaskLinkConfig: (requireTask) => request('/api/fde/timesheets/_meta/task-link-config', { method: 'PUT', body: JSON.stringify({ requireTask }) }),
    taskLinkCoverage: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/timesheets/_meta/task-link-coverage' + (q ? '?' + q : ''))
    },
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/timesheets' + (q ? '?' + q : ''))
    },
    // v1.9.4: 支持 projectId/groupBy(PROJECT|ENGINEER|DAY)/from/to/status 参数
    summary: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/timesheets/_meta/summary' + (q ? '?' + q : ''))
    },
    create: (data) => request('/api/fde/timesheets', { method: 'POST', body: JSON.stringify(data) }),
    update: (id, data) => request(`/api/fde/timesheets/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    remove: (id) => request(`/api/fde/timesheets/${id}`, { method: 'DELETE' }),
    approve: (id, approved = true) => request(`/api/fde/timesheets/${id}/approve`, { method: 'POST', body: JSON.stringify({ approved }) }),
    submit: (id) => request(`/api/fde/timesheets/${id}/submit`, { method: 'POST' }),
    // v2.6.0(#959) 工作台一键提交本周草稿; 不传 ids 则后端按本周范围取本人草稿
    submitBatch: (ids = []) => request('/api/fde/timesheets/submit-batch', { method: 'POST', body: JSON.stringify({ ids }) }),
    pending: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/timesheets/_meta/pending' + (q ? '?' + q : ''))
    },
    // 0.8.5 审批台: 按「人 + 日」聚合的队列 / 统计; 驳回(原因必填); 回复; 单条详情
    approvalQueue: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/timesheets/approval-queue' + (q ? '?' + q : ''))
    },
    approvalSummary: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/timesheets/approval-queue/summary' + (q ? '?' + q : ''))
    },
    reject: (id, reason) => request(`/api/fde/timesheets/${id}/reject`, { method: 'POST', body: JSON.stringify({ reason }) }),
    detail: (id) => request(`/api/fde/timesheets/${id}`),
    comments: (id) => request(`/api/fde/timesheets/${id}/comments`),
    addComment: (id, content) => request(`/api/fde/timesheets/${id}/comments`, { method: 'POST', body: JSON.stringify({ content }) })
  },








  // v1.3.2 动态角色
  roles: {
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/roles' + (q ? '?' + q : ''))
    },
    create: (data) => request('/api/fde/roles', { method: 'POST', body: JSON.stringify(data) }),
    update: (code, data) => request(`/api/fde/roles/${code}`, { method: 'PUT', body: JSON.stringify(data) }),
    remove: (code) => request(`/api/fde/roles/${code}`, { method: 'DELETE' })
  },
  // v1.5.6 团队管理 (一人可属多团队, 即时消息通知按团队定位)
  teams: {
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/teams' + (q ? '?' + q : ''))
    },
    detail: (id) => request(`/api/fde/teams/${id}`),
    update: (id, data) => request(`/api/fde/teams/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    remove: (id) => request(`/api/fde/teams/${id}`, { method: 'DELETE' })
  },
  // v1.4.x 项目记录(过程资料)
  projectRecords: {
    list: (projectId, params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request(`/api/fde/project-records/${projectId}/records` + (q ? '?' + q : ''))
    },
    create: (projectId, data) => request(`/api/fde/project-records/${projectId}/records`, { method: 'POST', body: JSON.stringify(data) }),
    // 2026-07-31 会议纪要文档导入: 上传 md/docx/pdf, 大模型抽取字段返回草稿(耗时长, 单独超时)
    extract: (projectId, formData) => fetch(`/api/fde/project-records/${projectId}/records/extract`, {
      method: 'POST',
      body: formData,
      headers: { 'Authorization': 'Bearer ' + getInternalToken() }
    }).then(async r => {
      const d = await r.json()
      if (d.code !== 0) throw new Error(d.message || $t('common.recognition_failed'))
      return d.data
    }),
    update: (id, data) => request(`/api/fde/project-records/records/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    remove: (id) => request(`/api/fde/project-records/records/${id}`, { method: 'DELETE' }),
    // v1.6.1 聊天记录导入: 粘贴文本(JSON)或上传导出文件(multipart), 规则解析成轮次预览
    parseChat: (projectId, text) => request(`/api/fde/project-records/${projectId}/records/parse-chat`, { method: 'POST', body: JSON.stringify({ text }) }),
    parseChatFile: (projectId, formData) => fetch(`/api/fde/project-records/${projectId}/records/parse-chat`, {
      method: 'POST',
      body: formData,
      headers: { 'Authorization': 'Bearer ' + getInternalToken() }
    }).then(async r => {
      const d = await r.json()
      if (d.code !== 0) throw new Error(d.message || $t('common.parse_failed'))
      return d.data
    }),
    // v1.9.8(#350) 会议纪要→需求梳理: LLM 从纪要正文提炼需求(耗时长, 单独超时) + 需求清单 + 确认/驳回/编辑
    workflow: (projectId) => request(`/api/fde/project-records/${projectId}/workflow`),
    // 从单条会议记录抽取需求（LLM，慢，单独超时）；后端 POST /project-records/:pid/records/:rid/requirements/extract
    extractRequirements: (projectId, recordId) =>
      request(`/api/fde/project-records/${projectId}/records/${recordId}/requirements/extract`,
        { method: 'POST', body: '{}', timeout: 180000 }),
    requirements: (projectId, params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request(`/api/fde/project-records/${projectId}/requirements` + (q ? '?' + q : ''))
    },
    updateRequirement: (projectId, id, data) => request(`/api/fde/project-records/${projectId}/requirements/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    // v1.9.9(#351) 已确认需求一键生成任务/里程碑
    reqToTask: (projectId, id, data = {}) => request(`/api/fde/project-records/${projectId}/requirements/${id}/to-task`, { method: 'POST', body: JSON.stringify(data) }),
    reqToMilestone: (projectId, id, data = {}) => request(`/api/fde/project-records/${projectId}/requirements/${id}/to-milestone`, { method: 'POST', body: JSON.stringify(data) }),
    // v1.6.1 客户轴聚合: 客户名下所有项目的交互史(对接/聊天/会议 + Agent 对话)
    customerInteractions: (customerId, params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request(`/api/fde/project-records/customer/${customerId}/interactions` + (q ? '?' + q : ''))
    }
  },
  uploads: {
    upload: (formData) => fetch('/api/fde/uploads', {
      method: 'POST',
      body: formData,
      headers: { 'Authorization': 'Bearer ' + getInternalToken() }
    }).then(r => r.json())
  },
  knowledge: {
    checklist: (id) => request(`/api/fde/knowledge/checklists/${id}`),
    setChecklistItem: (id, key, checked) => request(`/api/fde/knowledge/checklists/${id}/${key}`, { method: 'PUT', body: JSON.stringify({ checked }) }),
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/knowledge' + (q ? '?' + q : ''))
    },
    detail: (id) => request(`/api/fde/knowledge/${id}`),
    create: (data) => request('/api/fde/knowledge', { method: 'POST', body: JSON.stringify(data) }),
    update: (id, data) => request(`/api/fde/knowledge/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    remove: (id) => request(`/api/fde/knowledge/${id}`, { method: 'DELETE' }),
    view: (id) => request(`/api/fde/knowledge/${id}/view`, { method: 'POST', body: JSON.stringify({}) }),
    categories: () => request('/api/fde/knowledge/categories'),
    // v2.5.5(#913) 博客化: 作者/标签字典
    authors: () => request('/api/fde/knowledge/authors'),
    tags: () => request('/api/fde/knowledge/tags')
  },
  // v2.0.9(#428/#429): Skills 能力包(平台沉淀的 SKILL.md, Agent 经 MCP 共用)
  // v2.7(#1140) 项目资产库
  // v2.10.0(#1180) 创意中心: 话题 / 想法 / 讨论 / 转里程碑
  ideas: {
    topics: () => request('/api/fde/ideas/topics'),
    createTopic: (data) => request('/api/fde/ideas/topics', { method: 'POST', body: JSON.stringify(data) }),
    updateTopic: (id, data) => request(`/api/fde/ideas/topics/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    removeTopic: (id) => request(`/api/fde/ideas/topics/${id}`, { method: 'DELETE' }),
    list: (params = {}) => { const q = new URLSearchParams(params).toString(); return request('/api/fde/ideas' + (q ? '?' + q : '')) },
    detail: (id) => request(`/api/fde/ideas/${id}`),
    create: (data) => request('/api/fde/ideas', { method: 'POST', body: JSON.stringify(data) }),
    update: (id, data) => request(`/api/fde/ideas/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    remove: (id) => request(`/api/fde/ideas/${id}`, { method: 'DELETE' }),
    // v2.12.1(#1274) 归档/恢复: 发布人或管理员
    archive: (id) => request(`/api/fde/ideas/${id}/archive`, { method: 'POST', body: '{}' }),
    unarchive: (id) => request(`/api/fde/ideas/${id}/unarchive`, { method: 'POST', body: '{}' }),
    batchArchive: (ideaIds) => request('/api/fde/ideas/batch-archive', { method: 'POST', body: JSON.stringify({ ideaIds }) }),
    like: (id) => request(`/api/fde/ideas/${id}/like`, { method: 'POST', body: '{}' }),
    addComment: (id, data) => request(`/api/fde/ideas/${id}/comments`, { method: 'POST', body: JSON.stringify(data) }),
    removeComment: (id, commentId) => request(`/api/fde/ideas/${id}/comments/${commentId}`, { method: 'DELETE' }),
    aiSummary: (id) => request(`/api/fde/ideas/${id}/ai-summary`, { method: 'POST', body: '{}', timeout: 120000 }),
    aiMilestoneDraft: (id, data = {}) => request(`/api/fde/ideas/${id}/ai-milestone-draft`, { method: 'POST', body: JSON.stringify(data), timeout: 120000 }),
    convert: (id, data) => request(`/api/fde/ideas/${id}/convert`, { method: 'POST', body: JSON.stringify(data) })
  },
  assets: {
    list: (params = {}) => { const q = new URLSearchParams(params).toString(); return request('/api/fde/assets' + (q ? '?' + q : '')) },
    meta: () => request('/api/fde/assets/meta'),
    detail: (idOrSlug) => request(`/api/fde/assets/${encodeURIComponent(idOrSlug)}`),
    create: (data) => request('/api/fde/assets', { method: 'POST', body: JSON.stringify(data) }),
    update: (id, data) => request(`/api/fde/assets/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    publish: (id, force = false) => request(`/api/fde/assets/${id}/publish`, { method: 'POST', body: JSON.stringify({ force }) }),
    remove: (id) => request(`/api/fde/assets/${id}`, { method: 'DELETE' }),
    suggest: (params = {}) => { const q = new URLSearchParams(params).toString(); return request('/api/fde/assets/suggest' + (q ? '?' + q : '')) },
    addUsage: (id, data) => request(`/api/fde/assets/${id}/usages`, { method: 'POST', body: JSON.stringify(data) }),
    removeUsage: (id, usageId) => request(`/api/fde/assets/${id}/usages/${usageId}`, { method: 'DELETE' }),
    addLink: (id, data) => request(`/api/fde/assets/${id}/links`, { method: 'POST', body: JSON.stringify(data) }),
    removeLink: (id, linkId) => request(`/api/fde/assets/${id}/links/${linkId}`, { method: 'DELETE' }),
    addVersion: (id, data) => request(`/api/fde/assets/${id}/versions`, { method: 'POST', body: JSON.stringify(data) }),
    linkTargets: (params = {}) => { const q = new URLSearchParams(params).toString(); return request('/api/fde/assets/link-targets' + (q ? '?' + q : '')) },
    byProject: (projectId) => request(`/api/fde/assets/by-project/${projectId}`),
    draftFromProject: (projectId, data = {}) => request(`/api/fde/assets/draft-from-project/${projectId}`, { method: 'POST', body: JSON.stringify(data), timeout: 130000 })
  },
  // v2.0.9(#434): Agent 巡检状态(看板展示谁正在巡检)
  agentPresence: {
    active: () => request('/api/fde/agent-presence/active'),
    // v2.12.0(#1253) 只读列表(含 taskId/patrol), 可按项目过滤
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/agent-presence' + (q ? '?' + q : ''))
    }
  },
  users: {
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/users' + (q ? '?' + q : ''))
    },
    mentionable: () => request('/api/fde/users/mentionable'),
    detail: (id) => request(`/api/fde/users/${id}`),
    // 从以虎 One 通讯录选人提前开通: { platformUserId, role }
    create: (data) => request('/api/fde/users', { method: 'POST', body: JSON.stringify(data) }),
    platformDirectory: (keyword = '') => request('/api/fde/users/platform-directory?keyword=' + encodeURIComponent(keyword)),
    update: (id, data, query = {}) => {
      const q = new URLSearchParams(query).toString()
      return request(`/api/fde/users/${id}` + (q ? '?' + q : ''), { method: 'PUT', body: JSON.stringify(data) })
    },
    remove: (id) => request(`/api/fde/users/${id}`, { method: 'DELETE' })
  },
  // v2.0.0 开发上手中心 (#367)
  onboarding: {
    steps: () => request('/api/fde/onboarding/steps'),
    overview: () => request('/api/fde/onboarding/overview'),
    // 返回 zip blob, 前端触发下载 (签发新 Key, 旧配置包 Key 同时失效)
    downloadPackage: () => fetch('/api/fde/onboarding/package', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + getInternalToken() }
    }).then(async r => {
      if (!r.ok) {
        const d = await r.json().catch(() => ({}))
        throw new Error(d.message || $t('index.failed_generate_kit'))
      }
      return r.blob()
    })
  },
  me: () => request('/api/fde/me'),
  // v2.6.0(#959) 个人工作台: 首屏一把聚合 + 待办收件箱
  meWorkbench: () => request('/api/fde/me/workbench'),
  // 0.5.0 今日页「等我处理」: 待审批总数 + 最近几条
  meApprovals: (limit = 3) => request(`/api/fde/me/approvals?limit=${limit}`),
  // 0.5.0 团队: overview 是 R3 老接口(engineer.view, 带 userId); 其余是 R4 团队四屏(/api/team, team.view),
  // 返回 { data, meta }: meta.week 是统计周, meta.threshold 是负载口径
  team: {
    overview: () => request('/api/fde/team/overview'),
    members: () => request('/api/team/members', { full: true }),
    skills: () => request('/api/team/skills', { full: true }),
    setSkill: (engineerId, data) => request(`/api/team/skills/${engineerId}`, { method: 'POST', body: JSON.stringify(data) }),
    confirmSkill: (data) => request('/api/team/skills/confirm', { method: 'POST', body: JSON.stringify(data) })
  },
  // 0.5.0 开发会话 / 经验(后端挂在 /api 下, 不带 /fde 前缀)
  devConversations: {
    list: (params = {}) => request('/api/dev/conversations?' + new URLSearchParams(clean(params)).toString()),
    get: (id) => request(`/api/dev/conversations/${id}`),
    paste: (data) => request('/api/dev/conversations/paste', { method: 'POST', body: JSON.stringify(data), timeout: 75000 }),
    // 0.5.1 上传对话文件: FormData(files[] + stage/projectId); 前端一次传一个文件好显示逐个进度, 解析+摘要可能要等模型
    upload: (formData) => request('/api/devlog/upload', { method: 'POST', body: formData, timeout: 180000 }),
    summarize: (id) => request(`/api/dev/conversations/${id}/summarize`, { method: 'POST', body: '{}', timeout: 75000 }),
    link: (id, data) => request(`/api/dev/conversations/${id}/link`, { method: 'POST', body: JSON.stringify(data) })
  },
  experience: {
    list: (params = {}) => request('/api/experience?' + new URLSearchParams(clean(params)).toString()),
    get: (id) => request(`/api/experience/${id}`),
    update: (id, data) => request(`/api/experience/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    fromConversation: (data) => request('/api/experience/from-conversation', { method: 'POST', body: JSON.stringify(data), timeout: 75000 }),
    syncObsidian: (id) => request(`/api/experience/${id}/sync-obsidian`, { method: 'POST', body: '{}' })
  },
  meTodos: (params = {}) => {
    const q = new URLSearchParams(Object.fromEntries(Object.entries(params).filter(([_, v]) => v != null && v !== ''))).toString()
    return request('/api/fde/me/todos' + (q ? '?' + q : ''))
  },
  meWeeklyLeaderboard: () => request('/api/fde/me/weekly-leaderboard'),
  updateProfile: (data) => request('/api/fde/me/profile', { method: 'PUT', body: JSON.stringify(data) }),
  // FDE Training 培训模块 (v1.2.8)
  skills: {
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/skills' + (q ? '?' + q : ''))
    },
    create: (data) => request('/api/fde/skills', { method: 'POST', body: JSON.stringify(data) }),
    update: (id, data) => request(`/api/fde/skills/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    remove: (id) => request(`/api/fde/skills/${id}`, { method: 'DELETE' }),
    ofEngineer: (engineerId) => request(`/api/fde/skills/engineer/${engineerId}`),
    setEngineer: (engineerId, items) => request(`/api/fde/skills/engineer/${engineerId}`, { method: 'PUT', body: JSON.stringify({ items }) }),
    match: (skills) => request(`/api/fde/skills/match?skills=${encodeURIComponent(skills)}`)
  },
  engineerStats: (id, months = 6) => request(`/api/fde/engineer-stats/${id}?months=${months}`),
  engineerProfiles: {
    list: (params = {}) => { const q = new URLSearchParams(params).toString(); return request('/api/fde/engineer-profiles' + (q ? '?' + q : '')) },
    detail: (id) => request(`/api/fde/engineer-profiles/${id}`)
  },
  systemSettings: {
    get: () => request('/api/fde/system-settings'),
    update: (values) => request('/api/fde/system-settings', { method: 'PUT', body: JSON.stringify({ values }) })
  },
  llmConfigs: {
    list: () => request('/api/fde/llm-configs'),
    update: (id, data) => request(`/api/fde/llm-configs/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    setDefault: (id) => request(`/api/fde/llm-configs/${id}/set-default`, { method: 'POST' }),
    remove: (id) => request(`/api/fde/llm-configs/${id}`, { method: 'DELETE' }),
    syncYihuOne: () => request('/api/fde/llm-configs/yihu-one/sync', { method: 'POST' }),
    platformModels: () => request('/api/fde/llm-configs/yihu-one/models'),
    create: (data) => request('/api/fde/llm-configs', { method: 'POST', body: JSON.stringify(data) }),
    // 试连: { id } 已保存的配置 / { model } 平台上的某个模型 / {} 当前默认
    test: (data = {}) => request('/api/fde/llm-configs/test', { method: 'POST', body: JSON.stringify(data), timeout: 130000 })
  },
  // API Key（MCP/智能体对接凭证）
  apiKeys: {
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/api-keys' + (q ? '?' + q : ''))
    },
    update: (id, data) => request(`/api/fde/api-keys/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    revoke: (id) => request(`/api/fde/api-keys/${id}/revoke`, { method: 'POST' }),
    remove: (id) => request(`/api/fde/api-keys/${id}`, { method: 'DELETE' })
  },
  // 操作审计日志
  auditLogs: {
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/audit-logs' + (q ? '?' + q : ''))
    }
  },
  // 客户账单
  // 客户付款凭证审核
  // 客户 Portal 邀请码
  // 2026-07-20: 智能助手对话(历史落库); v1.6.0 会话可挂项目/客户, 第三方 Agent 回传 source=EXTERNAL
  // AI 助手: 只出草稿, 确认后由服务端代调正常业务接口落库
  assistant: {
    status: () => request('/api/fde/assistant/status'),
    // 一轮对话里模型可能连调多个工具, 给足时间
    chat: (data) => request('/api/fde/assistant/chat', { method: 'POST', body: JSON.stringify(data), timeout: 130000 }),
    conversations: () => request('/api/fde/assistant/conversations'),
    conversation: (id) => request(`/api/fde/assistant/conversations/${id}`),
    removeConversation: (id) => request(`/api/fde/assistant/conversations/${id}`, { method: 'DELETE' }),
    confirmDraft: (id, payload) => request(`/api/fde/assistant/drafts/${id}/confirm`, { method: 'POST', body: JSON.stringify(payload ? { payload } : {}), timeout: 40000 }),
    discardDraft: (id) => request(`/api/fde/assistant/drafts/${id}/discard`, { method: 'POST', body: '{}' })
  },
  agentConversations: {
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/agent-conversations' + (q ? '?' + q : ''))
    },
    create: (data = {}) => request('/api/fde/agent-conversations', { method: 'POST', body: JSON.stringify(data) }),
    detail: (id) => request(`/api/fde/agent-conversations/${id}`),
    messages: (id) => request(`/api/fde/agent-conversations/${id}/messages`),
    update: (id, data) => request(`/api/fde/agent-conversations/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    byProject: (projectId) => request(`/api/fde/agent-conversations/project/${projectId}`),
    remove: (id) => request(`/api/fde/agent-conversations/${id}`, { method: 'DELETE' })
  },
  // v1.6.0 Agent 协作: 员工注册自己的 Agent(一体一专属 Key), 沉淀归属与目录
  agentProfiles: {
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/agent-profiles' + (q ? '?' + q : ''))
    },
    create: (data) => request('/api/fde/agent-profiles', { method: 'POST', body: JSON.stringify(data) }),
    update: (id, data) => request(`/api/fde/agent-profiles/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    rotateKey: (id) => request(`/api/fde/agent-profiles/${id}/rotate-key`, { method: 'POST' }),
    activities: (id, params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request(`/api/fde/agent-profiles/${id}/activities` + (q ? '?' + q : ''))
    },
    remove: (id) => request(`/api/fde/agent-profiles/${id}`, { method: 'DELETE' }),
    // v2.13.0(#1281) 我的开发助手: 名下全部档案(含禁用/僵尸派生字段)
    mine: () => request('/api/fde/agent-profiles/mine'),
    // v2.13.0(#1282) 生命周期操作流
    disable: (id) => request(`/api/fde/agent-profiles/${id}/disable`, { method: 'POST', body: '{}' }),
    // v2.13.0(#1283) 管理端: 全量目录/审计/批量禁用
    all: (params = {}) => { const q = new URLSearchParams(params).toString(); return request('/api/fde/agent-profiles/all' + (q ? '?' + q : '')) },
    audits: (params = {}) => { const q = new URLSearchParams(params).toString(); return request('/api/fde/agent-profiles/audits' + (q ? '?' + q : '')) },
    batchDisable: (ids, reason) => request('/api/fde/agent-profiles/batch-disable', { method: 'POST', body: JSON.stringify({ agentProfileIds: ids, reason }) }),
    enable: (id) => request(`/api/fde/agent-profiles/${id}/enable`, { method: 'POST', body: '{}' }),
    deregister: (id, confirmName) => request(`/api/fde/agent-profiles/${id}/deregister`, { method: 'POST', body: JSON.stringify({ confirmName }) })
  },
  tasks: {
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/tasks' + (q ? '?' + q : ''))
    },
    get: (id) => request(`/api/fde/tasks/${id}`),
    // 0.7.4 筛选项: requirementDocs [{id, docNo, title, projectName, count}] + manualCount
    filters: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/tasks/filters' + (q ? '?' + q : ''))
    },
    create: (data) => request('/api/fde/tasks', { method: 'POST', body: JSON.stringify(data) }),
    update: (id, data) => request(`/api/fde/tasks/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    remove: (id) => request(`/api/fde/tasks/${id}`, { method: 'DELETE' }),
    // v1.9.7(#353): 转 QUEUED 可随 status 一起带 plannedStartAt/plannedEndAt(YYYY-MM-DD)
    changeStatus: (id, status, extra = {}) => request(`/api/fde/tasks/${id}/status`, { method: 'POST', body: JSON.stringify({ status, ...extra }) }),
    archiveVerified: (projectId) => request('/api/fde/tasks/archive-verified', { method: 'POST', body: JSON.stringify({ projectId: projectId || undefined }) }),
    // v2.12.1(#1275) 批量验收 DONE → VERIFIED
    batchVerify: (taskIds) => request('/api/fde/tasks/batch-verify', { method: 'POST', body: JSON.stringify({ taskIds }) }),
    unarchive: (id) => request(`/api/fde/tasks/${id}/unarchive`, { method: 'POST', body: '{}' }),
    // v1.4.x 任务附件
    addAttachment: (id, data) => request(`/api/fde/tasks/${id}/attachments`, { method: 'POST', body: JSON.stringify(data) }),
    removeAttachment: (attId) => request(`/api/fde/tasks/attachments/${attId}`, { method: 'DELETE' }),
    // 0.8.21 验收材料(图片 / 视频): 列表里每条 url 已带 30 分钟短票(<img> / <video> 直接用); 上传走 taskEvidence.js 的 XHR(要进度)
    acceptanceFiles: (id) => request(`/api/fde/tasks/${id}/acceptance-files`),
    removeAcceptanceFile: (aid) => request(`/api/fde/acceptance-files/${aid}`, { method: 'DELETE' }),
    // v2.12.0(#1261) 运行事件流（派工+巡检）
    runTimeline: (id) => request(`/api/fde/tasks/${id}/run-timeline`),
    // 0.7.9 快速指派候选人: 项目成员 + 本部门工程师(projectIds 可多个, 批量跨项目时取并集)
    assignable: (projectIds = [], q = '') => {
      const qs = new URLSearchParams({ projectId: [].concat(projectIds).filter(Boolean).join(','), ...(q ? { q } : {}) }).toString()
      return request('/api/fde/tasks/assignable?' + qs)
    },
    // 0.7.9 批量: set = {assigneeUserId | assigneeId(null 取消), dueDate, status, priority}; 一次事务
    bulk: (ids, set) => request('/api/fde/tasks/bulk', { method: 'PATCH', body: JSON.stringify({ ids: ids.map(String), set }) })
  },
  notifications: {
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/notifications' + (q ? '?' + q : ''))
    },
    unreadCount: () => request('/api/fde/notifications/unread-count'),
    markRead: (id) => request(`/api/fde/notifications/${id}/read`, { method: 'POST', body: '{}' }),
    readAll: () => request('/api/fde/notifications/read-all', { method: 'POST', body: '{}' }),
    remove: (id) => request(`/api/fde/notifications/${id}`, { method: 'DELETE' }),
    // v2.5.5(#912) 通知设置: 目录(分档/默认) + 我的按类型开关
    prefs: () => request('/api/fde/notifications/prefs'),
    savePrefs: (prefs) => request('/api/fde/notifications/prefs', { method: 'PUT', body: JSON.stringify({ prefs }) })
  },
  activities: {
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/activities' + (q ? '?' + q : ''))
    },
    recent: () => request('/api/fde/activities/recent'),
    // v2.12.0(#1261) 项目今日变化
    today: (projectId) => request(`/api/fde/activities/today?projectId=${projectId}`),
    remove: (id) => request(`/api/fde/activities/${id}`, { method: 'DELETE' })
  },
  comments: {
    list: (entity, entityId) => request(`/api/fde/comments?entity=${entity}&entityId=${entityId}`),
    create: (data) => request('/api/fde/comments', { method: 'POST', body: JSON.stringify(data) }),
    remove: (id) => request(`/api/fde/comments/${id}`, { method: 'DELETE' })
  },
  // v2.8.0(#1145) 路径图 AI 面板: 生成草案(带项目上下文) / 应用落库 / 补依赖建议 / 大白话解释
  decomposition: {
    generate: (data) => request('/api/fde/decomposition/generate', { method: 'POST', body: JSON.stringify(data), timeout: 180000 }),
    apply: (data) => request('/api/fde/decomposition/apply', { method: 'POST', body: JSON.stringify(data) }),
    suggestDependencies: (data) => request('/api/fde/decomposition/suggest-dependencies', { method: 'POST', body: JSON.stringify(data), timeout: 120000 }),
    explain: (data) => request('/api/fde/decomposition/explain', { method: 'POST', body: JSON.stringify(data), timeout: 120000 })
  },
  // v2.9.0(#1162) 看板派工: 派工单(人) + 运行(机器人)
  devDispatches: {
    list: (params = {}) => { const q = new URLSearchParams(params).toString(); return request('/api/fde/dev-dispatches' + (q ? '?' + q : '')) },
    robots: () => request('/api/fde/dev-dispatches/robots'),
    create: (data) => request('/api/fde/dev-dispatches', { method: 'POST', body: JSON.stringify(data) }),
    get: (id) => request(`/api/fde/dev-dispatches/${id}`),
    pause: (id) => request(`/api/fde/dev-dispatches/${id}/pause`, { method: 'POST', body: '{}' }),
    resume: (id) => request(`/api/fde/dev-dispatches/${id}/resume`, { method: 'POST', body: '{}' }),
    cancel: (id) => request(`/api/fde/dev-dispatches/${id}/cancel`, { method: 'POST', body: '{}' }),
    run: (runId, events = 50) => request(`/api/fde/dev-dispatches/runs/${runId}?events=${events}`),
    cancelRun: (runId) => request(`/api/fde/dev-dispatches/runs/${runId}/cancel`, { method: 'POST', body: '{}' }),
    redispatchRun: (runId) => request(`/api/fde/dev-dispatches/runs/${runId}/redispatch`, { method: 'POST', body: '{}' })
  },
  // v2.8.0(#1143) 任务依赖边(路径图): predecessor 前置 → successor 后继; type BLOCKS/FEEDBACK
  taskDependencies: {
    neighbors: (taskId) => request(`/api/fde/task-dependencies?taskId=${taskId}`),
    add: (data) => request('/api/fde/task-dependencies', { method: 'POST', body: JSON.stringify(data) }),
    update: (id, data) => request(`/api/fde/task-dependencies/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    remove: (id) => request(`/api/fde/task-dependencies/${id}`, { method: 'DELETE' })
  },
  subtasks: {
    list: (taskId) => request(`/api/fde/subtasks?taskId=${taskId}`),
    create: (data) => request('/api/fde/subtasks', { method: 'POST', body: JSON.stringify(data) }),
    update: (id, data) => request(`/api/fde/subtasks/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    remove: (id) => request(`/api/fde/subtasks/${id}`, { method: 'DELETE' })
  },
  // 周 OKR(公司管理级, 与项目/任务/工时无关)
  okr: {
    cycle: (params = {}) => request('/api/okr/cycle?' + new URLSearchParams(clean(params)).toString()),
    my: (params = {}) => request('/api/okr/my?' + new URLSearchParams(clean(params)).toString()),
    team: (week) => request('/api/okr/team?' + new URLSearchParams(clean({ week })).toString()),
    history: (params = {}) => request('/api/okr/history?' + new URLSearchParams(clean(params)).toString()),
    // OKR 2.0: 个人汇总 + 按周/按年统计(全员可看他人; 主管评分只给本人与 ADMIN, 后端直接不返回)
    personOverview: (userId) => request(`/api/okr/person/${encodeURIComponent(userId)}/overview`),
    stats: (params = {}) => request('/api/okr/stats?' + new URLSearchParams(clean(params)).toString()),
    // 写接口第三个参数 targetUserId: 主管代操作(缺省 = 自己); 后端校验代管权限并留 operatorId
    savePlan: (week, objectives, targetUserId) => request(`/api/okr/plan?week=${encodeURIComponent(week)}`, { method: 'POST', body: JSON.stringify(withTarget({ objectives }, targetUserId)) }),
    submitPlan: (week, objectives, targetUserId) => request(`/api/okr/plan/submit?week=${encodeURIComponent(week)}`, { method: 'POST', body: JSON.stringify(withTarget({ objectives }, targetUserId)) }),
    // 贴周报 → O/KR 草稿(只出草稿不落库); 走模型可能慢, 单独放宽超时(后端模型 60 秒封顶 + 规则兜底)
    draftFromReport: (text, { signal, targetUserId } = {}) => request('/api/okr/plan/draft-from-report', { method: 'POST', body: JSON.stringify(withTarget({ text }, targetUserId)), timeout: 75000, signal }),
    // 导入本周文档(.md/.txt/.docx ≤ 2MB) → 草稿, 返回结构同 draftFromReport 另带 fileName
    draftFromFile: (file, { signal, targetUserId } = {}) => {
      const fd = new FormData()
      fd.append('file', file)
      if (targetUserId) fd.append('targetUserId', String(targetUserId))
      return request('/api/okr/plan/draft-from-file', { method: 'POST', body: fd, timeout: 75000, signal })
    },
    addUpdate: (objectiveId, data, targetUserId) => request(`/api/okr/objectives/${objectiveId}/updates`, { method: 'POST', body: JSON.stringify(withTarget(data, targetUserId)) }),
    patchKr: (krId, data, targetUserId) => request(`/api/okr/krs/${krId}`, { method: 'PATCH', body: JSON.stringify(withTarget(data, targetUserId)) }),
    selfScore: (data, targetUserId) => request('/api/okr/self-score', { method: 'POST', body: JSON.stringify(withTarget(data, targetUserId)) }),
    managerScore: (data) => request('/api/okr/manager-score', { method: 'POST', body: JSON.stringify(data) }),
    miss: (objectiveId, data, targetUserId) => request(`/api/okr/objectives/${objectiveId}/miss`, { method: 'POST', body: JSON.stringify(withTarget(data, targetUserId)) }),
    // OKR 3.0: KR 完成开关 { done:true|false, note? } → { kr, objective, completion }
    completeKr: (krId, data, targetUserId) => request(`/api/okr/krs/${krId}/complete`, { method: 'POST', body: JSON.stringify(withTarget(data, targetUserId)) }),
    // 主管评分完成 → 归档这一周(已交自评未打分 400 + code 8116 + data.missing / data.pendingSelfScore)
    // 0.6.3: 返回带 pendingSelfScore(没交自评、按未评归档的人); allowUnscoredSelfScored 只在显式勾选时带 true
    closeByScore: (week, { allowUnscoredSelfScored = false } = {}) => request('/api/okr/cycle/close-by-score', {
      method: 'POST', body: JSON.stringify({ ...(week ? { week } : {}), ...(allowUnscoredSelfScored === true ? { allowUnscoredSelfScored: true } : {}) })
    }),
    exempt: () => request('/api/okr/settings/exempt'),
    saveExempt: (userIds) => request('/api/okr/settings/exempt', { method: 'PUT', body: JSON.stringify({ userIds }) }),
    // 0.6.5 O / KR 数量上限: 登录可读, PUT 仅 ADMIN(两项可只传一项)
    limits: () => request('/api/okr/settings/limits'),
    saveLimits: (patch) => request('/api/okr/settings/limits', { method: 'PUT', body: JSON.stringify(patch) }),
    close: (week) => request('/api/okr/cycle/close', { method: 'POST', body: JSON.stringify(week ? { week } : {}) }),
    reopen: (week, reason) => request('/api/okr/cycle/reopen', { method: 'POST', body: JSON.stringify({ week, reason }) }),
    // 精简第二轮: 本周项目整体计划(一周一份 Markdown, 全员可读, ADMIN / MANAGER 可写; 取代按项目拆分的项目周 OKR)
    weekPlan: (week) => request('/api/okr/week-plan?' + new URLSearchParams(clean({ week })).toString()),
    saveWeekPlan: (week, { title, contentMd }) => request(`/api/okr/week-plan?week=${encodeURIComponent(week)}`, { method: 'PUT', body: JSON.stringify({ title, contentMd }) }),
    // 上传 .md/.txt/.docx 只解析出正文(不落库), 前端填进文本框, 点保存才 PUT
    importWeekPlan: (file) => {
      const fd = new FormData()
      fd.append('file', file)
      return request('/api/okr/week-plan/import', { method: 'POST', body: fd, timeout: 60000 })
    },
    // OKR 4.0: 每日总结(autoItems 自动归并 + 人补一句)。精简第二轮起只在「我的今日」卡片里用(scope=me)
    daily: (date, scope) => request('/api/okr/daily?' + new URLSearchParams(clean({ date, scope })).toString()),
    saveDaily: (date, summaryMd) => request('/api/okr/daily', { method: 'PUT', body: JSON.stringify({ date, summaryMd }) }),
    // OKR 4.0: 周评分进度 + 催交(ADMIN/MANAGER)
    weekStatus: (week) => request('/api/okr/week/status?' + new URLSearchParams(clean({ week })).toString()),
    remindWeek: (week, userIds) => request('/api/okr/week/remind', { method: 'POST', body: JSON.stringify(userIds ? { week, userIds } : { week }) }),
    // OKR 7.0: 编计划提效(只写草稿, 不提交)
    copyFromWeek: ({ fromWeek, toWeek, objectiveIds }, targetUserId) => request('/api/okr/plan/copy-from-week', { method: 'POST', body: JSON.stringify(withTarget(clean({ fromWeek, toWeek, objectiveIds }), targetUserId)) }),
    bulkImport: ({ week, text, mode }, targetUserId) => request('/api/okr/plan/bulk-import', { method: 'POST', body: JSON.stringify(withTarget({ week, text, mode }, targetUserId)) }),
    templates: () => request('/api/okr/templates'),
    createTemplate: ({ name, contentMd }) => request('/api/okr/templates', { method: 'POST', body: JSON.stringify({ name, contentMd }) }),
    deleteTemplate: (id) => request(`/api/okr/templates/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    // OKR 10.0 连续未达成预警(范围后端裁: ADMIN 全部 / MANAGER 本团队 / 工程师自己)
    riskObjectives: (params = {}) => request('/api/okr/risk/objectives?' + new URLSearchParams(clean(params)).toString()),
    riskPeople: (params = {}) => request('/api/okr/risk/people?' + new URLSearchParams(clean(params)).toString()),
    // 0.6.2 二级确认 / 变更申请 / 修改记录(锁定后写计划回 8201)
    confirmOwner: (week, targetUserId) => request('/api/okr/plan/confirm-owner', { method: 'POST', body: JSON.stringify(withTarget({ week }, targetUserId)) }),
    confirmManager: (week, userId) => request('/api/okr/plan/confirm-manager', { method: 'POST', body: JSON.stringify({ week, userId: String(userId) }) }),
    confirmStatus: (week, userId) => request('/api/okr/plan/confirm-status?' + new URLSearchParams(clean({ week, userId })).toString()),
    requestChange: ({ week, reason, objectives }, targetUserId) => request('/api/okr/plan/changes', { method: 'POST', body: JSON.stringify(withTarget({ week, reason, objectives }, targetUserId)) }),
    changes: (params = {}) => request('/api/okr/plan/changes?' + new URLSearchParams(clean(params)).toString()),
    approveChange: (id, note) => request(`/api/okr/plan/changes/${encodeURIComponent(id)}/approve`, { method: 'POST', body: JSON.stringify(note ? { note } : {}) }),
    rejectChange: (id, note) => request(`/api/okr/plan/changes/${encodeURIComponent(id)}/reject`, { method: 'POST', body: JSON.stringify({ note }) }),
    cancelChange: (id) => request(`/api/okr/plan/changes/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: '{}' }),
    audit: (params = {}) => request('/api/okr/plan/audit?' + new URLSearchParams(clean(params)).toString())
  },
  // 0.8.9 OKR 2.0(2027): 周期 + 年 / 季 / 月目标(/api/okr/v27); 年度目标锁定后的变更申请走上面的 okr.requestChange 同一接口(带 period)
  okr27: {
    periods: (params = {}) => request('/api/okr/v27/periods?' + new URLSearchParams(clean(params)).toString()),
    generate: (year) => request('/api/okr/v27/periods/generate', { method: 'POST', body: JSON.stringify({ year }) }),
    goals: (params = {}) => request('/api/okr/v27/goals?' + new URLSearchParams(clean(params)).toString()),
    save: ({ level, period, objectives, reason }, targetUserId) => request('/api/okr/v27/goals', { method: 'POST', body: JSON.stringify(withTarget({ level, period, objectives, ...(reason ? { reason } : {}) }, targetUserId)) }),
    submit: ({ period, objectives }, targetUserId) => request('/api/okr/v27/goals/submit', { method: 'POST', body: JSON.stringify(withTarget({ period, objectives }, targetUserId)) }),
    confirm: (period, userId) => request('/api/okr/v27/goals/confirm', { method: 'POST', body: JSON.stringify({ period, userId: String(userId) }) }),
    lock: (period, userId) => request('/api/okr/v27/goals/lock', { method: 'POST', body: JSON.stringify({ period, userId: String(userId) }) }),
    team: (period) => request('/api/okr/v27/goals/team?' + new URLSearchParams(clean({ period })).toString()),
    audit: (params = {}) => request('/api/okr/v27/goals/audit?' + new URLSearchParams(clean(params)).toString()),
    requestChange: ({ period, reason, objectives }, targetUserId) => request('/api/okr/plan/changes', { method: 'POST', body: JSON.stringify(withTarget({ period, reason, objectives }, targetUserId)) }),
    changes: (period, status = 'PENDING') => request('/api/okr/plan/changes?' + new URLSearchParams(clean({ period, status })).toString()),
    // 0.8.10 周时间规划 + 我的本周
    timePlan: (week, userId) => request('/api/okr/v27/time-plan?' + new URLSearchParams(clean({ week, userId })).toString()),
    saveTimePlan: (week, body) => request('/api/okr/v27/time-plan?' + new URLSearchParams(clean({ week })).toString(), { method: 'PUT', body: JSON.stringify(body) }),
    submitTimePlan: (week, body = {}) => request('/api/okr/v27/time-plan/submit', { method: 'POST', body: JSON.stringify({ week, ...body }) }),
    candidates: (params = {}) => request('/api/okr/v27/time-plan/candidates?' + new URLSearchParams(clean(params)).toString()),
    actuals: (week, userId, live) => request('/api/okr/v27/time-plan/actuals?' + new URLSearchParams(clean({ week, userId, live: live ? '1' : undefined })).toString()),
    // 0.8.11 计划外「加入下周规划」(存成下周建议)/ 我的 OKR 树 / KR 明细抽屉
    addSuggestion: (week, timesheetId) => request('/api/okr/v27/time-plan/suggestions', { method: 'POST', body: JSON.stringify({ week, timesheetId: String(timesheetId) }) }),
    removeSuggestion: (id) => request(`/api/okr/v27/time-plan/suggestions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    tree: (year, userId) => request('/api/okr/v27/tree?' + new URLSearchParams(clean({ year, userId })).toString()),
    breakdown: (krId) => request(`/api/okr/v27/krs/${encodeURIComponent(krId)}/breakdown`),
    // 0.8.13 复制上周未完成项(只算不写; items = 页面上没保存的表单, 用来判重)/ 下周建议 / 团队向下看 / 催交 / 年度锁定日
    copyLast: (week, items) => request('/api/okr/v27/time-plan/copy-last', { method: 'POST', body: JSON.stringify({ week, ...(Array.isArray(items) ? { items } : {}) }) }),
    suggestions: (week) => request('/api/okr/v27/time-plan/suggestions?' + new URLSearchParams(clean({ week })).toString()),
    teamWeek: (params = {}) => request('/api/okr/v27/team/week?' + new URLSearchParams(clean(params)).toString()),
    remind: (week, userId) => request('/api/okr/v27/team/remind', { method: 'POST', body: JSON.stringify({ week, userId: String(userId) }) }),
    yearLock: (year) => request('/api/okr/v27/year-lock?' + new URLSearchParams(clean({ year })).toString()),
    // 项目负责人看别人: 只给挂在这个项目上的条目与工时
    timePlanScoped: (week, userId, projectId) => request('/api/okr/v27/time-plan?' + new URLSearchParams(clean({ week, userId, projectId })).toString()),
    actualsScoped: (week, userId, projectId) => request('/api/okr/v27/time-plan/actuals?' + new URLSearchParams(clean({ week, userId, projectId })).toString()),
    // 0.8.14 OKR-17 自评备注 / 主管复核(reviewedProgress 0–1, 原因 10–500 字)/ 复核记录
    krNote: (krId, content, periodId) => request(`/api/okr/v27/krs/${encodeURIComponent(krId)}/note`, { method: 'POST', body: JSON.stringify(clean({ content, periodId })) }),
    krReview: (krId, { reviewedProgress, reason, periodId }) => request(`/api/okr/v27/krs/${encodeURIComponent(krId)}/review`, { method: 'POST', body: JSON.stringify(clean({ reviewedProgress, reason, periodId })) }),
    krReviews: (krId) => request(`/api/okr/v27/krs/${encodeURIComponent(krId)}/reviews`),
    // 0.8.14 OKR-18 时间规划修改记录(本人 / 主管)
    planAudit: (week, userId) => request('/api/okr/v27/time-plan/audit?' + new URLSearchParams(clean({ week, userId })).toString()),
    // 0.8.14 OKR-19 周结算卡 + 补充说明
    weekSettlement: (week, userId) => request('/api/okr/v27/week-settlement?' + new URLSearchParams(clean({ week, userId })).toString()),
    saveSettlementNote: (week, content) => request('/api/okr/v27/week-settlement/note', { method: 'POST', body: JSON.stringify({ week, content }) }),
    // 0.8.15 P1-b: 风险提醒(OKR-20)、对齐视图(OKR-21); 导出(OKR-22)走 views/okr/okr27P1b.js 的 download27(要拿文件头)
    risk: (asOf) => request('/api/okr/v27/risk?' + new URLSearchParams(clean({ asOf })).toString()),
    teamRisk: (params = {}) => request('/api/okr/v27/team/risk?' + new URLSearchParams(clean(params)).toString()),
    alignGoals: (year, level) => request('/api/okr/v27/align-goals?' + new URLSearchParams(clean({ year, level })).toString()),
    createAlignGoal: (body) => request('/api/okr/v27/align-goals', { method: 'POST', body: JSON.stringify(body) }),
    updateAlignGoal: (id, body) => request(`/api/okr/v27/align-goals/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) }),
    deleteAlignGoal: (id) => request(`/api/okr/v27/align-goals/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    setAlignment: (objectiveId, parentObjectiveId) => request(`/api/okr/v27/goals/${encodeURIComponent(objectiveId)}/alignment`, { method: 'PUT', body: JSON.stringify({ parentObjectiveId: parentObjectiveId || null }) }),
    alignTree: (year) => request('/api/okr/v27/align?' + new URLSearchParams(clean({ year })).toString()),
    // 0.8.16 P2: 交付价值(OKR-23; 只对本人 / 主管 / ADMIN 返回)、价值口径(ADMIN 切换后全年重算)、目标 / 规划模板(OKR-24)
    value: (params = {}) => request('/api/okr/v27/value?' + new URLSearchParams(clean({ scope: 'person', ...params })).toString()),
    teamValue: (period, userIds) => request('/api/okr/v27/value?' + new URLSearchParams(clean({ scope: 'team', period, userIds: (userIds || []).join(',') })).toString()),
    valueSettings: (year) => request('/api/okr/v27/value-settings' + (year ? `?year=${encodeURIComponent(year)}` : '')),
    // 0.8.17: ADMIN 重算已结算月(按当前口径覆盖快照, 写审计)
    resettleValue: (period) => request('/api/okr/v27/value-settings/resettle', { method: 'POST', body: JSON.stringify({ period }), timeout: 90000 }),
    setValueMethod: (method, year) => request('/api/okr/v27/value-settings', { method: 'PUT', body: JSON.stringify(clean({ method, year })), timeout: 90000 }),
    templates: (kind) => request('/api/okr/v27/templates?' + new URLSearchParams(clean({ kind })).toString()),
    template: (id) => request(`/api/okr/v27/templates/${encodeURIComponent(id)}`),
    createTemplate: (body) => request('/api/okr/v27/templates', { method: 'POST', body: JSON.stringify(body) }),
    updateTemplate: (id, body) => request(`/api/okr/v27/templates/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) }),
    deleteTemplate: (id) => request(`/api/okr/v27/templates/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },
  reports: {
    projects: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return '/api/fde/reports/projects/export' + (q ? '?' + q : '')
    },
    timesheets: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return '/api/fde/reports/timesheets/export' + (q ? '?' + q : '')
    },
    customers: () => '/api/fde/reports/customers/export'
  },
  // 0.7.0 P1-b1 需求文档(一个交付节点, 取代里程碑): 上传 md/docx/pdf 或在线写 → 预览 → 解析功能清单 → 确认入库 → 提交 / 审批
  requirementDocs: {
    list: (params = {}) => {
      const q = new URLSearchParams(params).toString()
      return request('/api/fde/requirement-docs' + (q ? '?' + q : ''))
    },
    // FormData(file + projectId [+ title]) 上传; 或 JSON { projectId, title, contentMd, docType: 'MD' } 在线新建
    create: (data) => data instanceof FormData
      ? request('/api/fde/requirement-docs', { method: 'POST', body: data, timeout: 120000 })
      : request('/api/fde/requirement-docs', { method: 'POST', body: JSON.stringify(data) }),
    detail: (id) => request(`/api/fde/requirement-docs/${id}`),
    // 0.8.0 校验(服务端为准): 上传预检 FormData(file [+ projectId, title]) 或 JSON {contentMd, projectId, title}; 一律 200 + 结果
    validate: (data) => data instanceof FormData
      ? request('/api/fde/requirement-docs/validate', { method: 'POST', body: data, timeout: 120000 })
      : request('/api/fde/requirement-docs/validate', { method: 'POST', body: JSON.stringify(data) }),
    validation: (id) => request(`/api/fde/requirement-docs/${id}/validation`),
    validationRules: () => request('/api/fde/requirement-docs/validation-rules'),
    update: (id, data) => request(`/api/fde/requirement-docs/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    // 0.8.6 改时间 / 老文档补录 {proposedAt, startedAt, launchAt}(ADMIN / 项目负责人; 创建人只能改自己的草稿) → 详情 + {changed, fields}
    updateTimeline: (id, data) => request(`/api/fde/requirement-docs/${id}/timeline`, { method: 'PATCH', body: JSON.stringify(data) }),
    // 0.8.8 执行状态 {execStatus: 'IN_PROGRESS'|'LAUNCHED', launchedAt?} / 改派负责人 {ownerId}(ADMIN / 项目负责人) → 最新文档 + changed
    setExecStatus: (id, data) => request(`/api/fde/requirement-docs/${id}/exec-status`, { method: 'POST', body: JSON.stringify(data) }),
    setOwner: (id, ownerId) => request(`/api/fde/requirement-docs/${id}/owner`, { method: 'POST', body: JSON.stringify({ ownerId: ownerId ?? null }) }),
    // 0.8.8 列表筛选项 + 负责人下拉 {statuses, execStatuses, sorts, owners[{id, name}]}
    filters: (projectId) => request(`/api/fde/requirement-docs/filters?projectId=${encodeURIComponent(projectId)}`),
    submit: (id, comment) => request(`/api/fde/requirement-docs/${id}/submit`, { method: 'POST', body: JSON.stringify({ comment: comment || undefined }) }),
    approve: (id, comment) => request(`/api/fde/requirement-docs/${id}/approve`, { method: 'POST', body: JSON.stringify({ comment: comment || undefined }) }),
    reject: (id, comment) => request(`/api/fde/requirement-docs/${id}/reject`, { method: 'POST', body: JSON.stringify({ comment }) }),
    revoke: (id, comment) => request(`/api/fde/requirement-docs/${id}/revoke`, { method: 'POST', body: JSON.stringify({ comment: comment || undefined }) }),
    // 0.7.7 移除 / 作废: 草稿 / 已驳回直接软删(不审批), ADMIN 可恢复; 已批准只能申请作废(需审批)
    remove: (id) => request(`/api/fde/requirement-docs/${id}`, { method: 'DELETE' }),
    restore: (id) => request(`/api/fde/requirement-docs/${id}/restore`, { method: 'POST', body: '{}' }),
    requestVoid: (id, { reason, handleFunctions }) => request(`/api/fde/requirement-docs/${id}/void-requests`, { method: 'POST', body: JSON.stringify({ reason, handleFunctions }) }),
    approveVoid: (id, rid, comment) => request(`/api/fde/requirement-docs/${id}/void-requests/${rid}/approve`, { method: 'POST', body: JSON.stringify({ comment: comment || undefined }) }),
    rejectVoid: (id, rid, comment) => request(`/api/fde/requirement-docs/${id}/void-requests/${rid}/reject`, { method: 'POST', body: JSON.stringify({ comment }) }),
    extract: (id) => request(`/api/fde/requirement-docs/${id}/extract`, { method: 'POST', body: '{}' }),
    // 0.8.1 opts.waiveInteraction = 有功能没写交互要求时显式豁免(标「交互待补」)
    confirmFunctions: (id, items, opts = {}) => request(`/api/fde/requirement-docs/${id}/functions/confirm`, { method: 'POST', body: JSON.stringify({ items, ...(opts.waiveInteraction ? { waiveInteraction: true } : {}) }) }),
    functions: (id) => request(`/api/fde/requirement-docs/${id}/functions`),
    // 0.7.0 P2-a 功能清单排序(ids = 本文档全部功能按新顺序, 不多不少) / 粗排计划({planBucket} 或 {dueDate} 二选一, 都 null = 清空)
    // 0.7.9 历史功能回填(ADMIN, 只填空): {matched, filled, skipped, changes, unmatchedItems, unmatchedTasks}
    // 0.8.3 用 Word 原件重新解析, 把图片补进正文(只补图, 幂等): {changed, added, images, written, reused, contentMd}
    reparseDocx: (id) => request(`/api/fde/requirement-docs/${id}/reparse-docx`, { method: 'POST', body: '{}', timeout: 120000 }),
    reparseImages: (id) => request(`/api/fde/requirement-docs/${id}/reparse-images`, { method: 'POST', body: '{}', timeout: 120000 }),
    backfillFunctions: (id) => request(`/api/fde/requirement-docs/${id}/backfill-functions`, { method: 'POST', body: '{}' }),
    reorderFunctions: (id, ids) => request(`/api/fde/requirement-docs/${id}/functions/reorder`, { method: 'PATCH', body: JSON.stringify({ ids: ids.map(String) }) }),
    setFunctionPlan: (id, taskId, body) => request(`/api/fde/requirement-docs/${id}/functions/${taskId}/plan`, { method: 'PATCH', body: JSON.stringify(body) }),
    comments: (id) => request(`/api/fde/requirement-docs/${id}/comments`),
    addComment: (id, data) => request(`/api/fde/requirement-docs/${id}/comments`, { method: 'POST', body: JSON.stringify(data) }),
    // 0.7.0 P1-b2 行级评论: 已解决 ⇄ 重新打开(无删除); 能 @ 的人 = 本项目团队
    resolveComment: (commentId, resolved) => request(`/api/fde/requirement-docs/comments/${commentId}/resolve`, { method: 'POST', body: JSON.stringify({ resolved: !!resolved }) }),
    // 0.7.0 P2-b 标注(只标不评论): {quote, startOffset, endOffset, anchorRef}; 已解决不删
    annotations: (id) => request(`/api/fde/requirement-docs/${id}/annotations`),
    annotate: (id, data) => request(`/api/fde/requirement-docs/${id}/annotations`, { method: 'POST', body: JSON.stringify(data) }),
    resolveAnnotation: (annotationId, resolved) => request(`/api/fde/requirement-docs/annotations/${annotationId}/resolve`, { method: 'POST', body: JSON.stringify({ resolved: !!resolved }) }),
    mentionable: (id) => request(`/api/fde/requirement-docs/${id}/mentionable`),
    // 导出是 text/markdown 附件, 不走 JSON 的 request(): 带上登录头拿 Response, 由页面转 blob 下载
    exportFile: (id) => fetch(`/api/fde/requirement-docs/${id}/export`, { headers: { Authorization: 'Bearer ' + getInternalToken() } }),
    // 0.8.2 辅助附件: 上传走 reqDocAttach.js 的 XHR(要进度); 下载先换 2 分钟短票, 新窗口 / <a download> 打开
    attachments: (id) => request(`/api/fde/requirement-docs/${id}/attachments`),
    attachmentTicket: (aid) => request(`/api/fde/attachments/${aid}/ticket`, { method: 'POST', body: '{}' }),
    removeAttachment: (aid) => request(`/api/fde/attachments/${aid}`, { method: 'DELETE' }),
    // 0.8.7 验收: 清单(xlsx / 打印 html)先换 2 分钟短票再打开; 签字件上传走 reqDocAccept.js 的 XHR(字段 file); 标记 / 取消验收
    checklistTicket: (id) => request(`/api/fde/requirement-docs/${id}/acceptance-checklist/ticket`, { method: 'POST', body: '{}' }),
    accept: (id, accepted, note) => request(`/api/fde/requirement-docs/${id}/accept`, { method: 'POST', body: JSON.stringify({ accepted: !!accepted, ...(note ? { note } : {}) }) })
  },
  // 0.7.0 P1-c 交付三视图(完成只认 delivery_log 的 COMPLETED, 不回算) + 交付清单导出 + 历史任务迁移(ADMIN)
  delivery: {
    today: (params = {}) => request('/api/fde/delivery/today?' + new URLSearchParams(params)),
    week: (params = {}) => request('/api/fde/delivery/week?' + new URLSearchParams(params)),
    month: (params = {}) => request('/api/fde/delivery/month?' + new URLSearchParams(params)),
    // CSV / md 附件: 带登录头拿 Response, 页面转 blob 下载
    exportFile: (url) => fetch(url, { headers: { Authorization: 'Bearer ' + getInternalToken() } }),
    migrateLegacy: (data = {}) => request('/api/fde/delivery/migrate-legacy', { method: 'POST', body: JSON.stringify(data), timeout: 120000 })
  },
  // 角色权限配置 (2026-07-20)
  rolePermissions: {
    get: () => request('/api/fde/role-permissions'),
    mine: () => request('/api/fde/role-permissions/mine'),
    update: (changes) => request('/api/fde/role-permissions', { method: 'PUT', body: JSON.stringify({ changes }) }),
    reset: (permission) => request('/api/fde/role-permissions/reset', { method: 'POST', body: JSON.stringify(permission ? { permission } : {}) })
  },
}

// ============== 通用 ==============
export function logout() {
  localStorage.removeItem('fde_internal_token')
  localStorage.removeItem('fde_internal_user')
  if (location.pathname.startsWith(withBase('/admin'))) location.href = withBase('/admin/login')
}

export function formatMoney(v) {
  if (v === null || v === undefined) return '—'
  return '¥' + Number(v).toLocaleString('zh-CN')
}

export function formatDate(d) {
  if (!d) return '—'
  return new Date(d).toISOString().slice(0, 10)
}
