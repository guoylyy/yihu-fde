// 0.7.0 P1-b1 需求文档前端: 纯逻辑(按钮权限 / 上传校验 / 筛选分页 / URL query / 目录) + 导航 / 路由 / 文案 / 模板编译
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  docActions, validateFile, validateCreateForm, titleFromFilename, fileExt, filterDocs, paginate,
  toListQuery, fromListQuery, tocFromHeadings, filenameFromDisposition, exportFilename, functionCountText,
  statusKey, statusTag, MAX_FILE_BYTES, titleFromMarkdown, defaultDocTitle
} from '../../src/views/admin/reqdocs/reqDocUtils.js'
import { DOC_TEMPLATE } from '../../src/views/admin/reqdocs/reqDocTemplate.js'
import { buildNav, activeMenuPath } from '../../src/views/admin/navMenu.js'
import { compileView } from '../helpers/sfc-render.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const allow = () => true

// ---------------- 按钮权限 ----------------
const ctx = (over = {}) => ({ userId: '10', role: 'FDE_ENGINEER', managerId: '20', can: allow, ...over })
const doc = (over = {}) => ({ status: 'DRAFT', createdBy: '10', submittedBy: null, originalUrl: null, ...over })

test('草稿: 创建人能编辑 / 提交; 别人不能; ADMIN 能编辑但不能替人提交', () => {
  const a = docActions(doc(), ctx())
  assert.equal(a.edit, true)
  assert.equal(a.submit, true)
  assert.equal(a.approve || a.reject || a.revoke, false)
  const other = docActions(doc(), ctx({ userId: '11' }))
  assert.equal(other.edit, false)
  assert.equal(other.submit, false)
  const admin = docActions(doc(), ctx({ userId: '1', role: 'ADMIN' }))
  assert.equal(admin.edit, true)
  assert.equal(admin.submit, false, '提交 = 创建人')
  assert.equal(docActions(doc({ status: 'REJECTED' }), ctx()).submit, true, '驳回后可再提交')
})

test('待评审: 项目负责人 / ADMIN 能批准驳回; 撤回只给提交人', () => {
  const pending = doc({ status: 'PENDING_REVIEW', submittedBy: '10' })
  const mgr = docActions(pending, ctx({ userId: '20', role: 'MANAGER' }))
  assert.equal(mgr.approve, true)
  assert.equal(mgr.reject, true)
  assert.equal(mgr.revoke, false)
  assert.equal(mgr.selfApprove, false, '批别人的不算自批')
  const admin = docActions(pending, ctx({ userId: '1', role: 'ADMIN' }))
  assert.equal(admin.approve, true)
  const engSelf = docActions(pending, ctx({ userId: '10', role: 'FDE_ENGINEER' }))
  assert.equal(engSelf.approve, false, '工程师提交人不能自批')
  assert.equal(engSelf.revoke, true)
  assert.equal(engSelf.waitingReview, true)
  assert.equal(engSelf.edit || engSelf.submit, false, '评审中不能改不能再提交')
  const otherMgr = docActions(pending, ctx({ userId: '21', role: 'MANAGER' }))
  assert.equal(otherMgr.approve, false, '不是本项目负责人的 MANAGER 不显示')
  const noPerm = docActions(pending, ctx({ userId: '20', role: 'FDE_ENGINEER', can: p => p !== 'milestone.manage' }))
  assert.equal(noPerm.approve, false, '负责人但没有 milestone.manage(后端会 403)也不显示')
})

test('0.7.3 自批: ADMIN / 本项目负责人提交后自己能批(按钮标自批), 撤回照旧; 商务 / 工程师不能; 后端 canSelfApprove 优先', () => {
  const mine = over => doc({ status: 'PENDING_REVIEW', createdBy: over.userId, submittedBy: over.userId })
  const admin = docActions(mine({ userId: '1' }), ctx({ userId: '1', role: 'ADMIN' }))
  assert.equal(admin.approve, true)
  assert.equal(admin.reject, true)
  assert.equal(admin.selfApprove, true)
  assert.equal(admin.revoke, true, '撤回不受影响')
  assert.equal(admin.waitingReview, false, '能自批就不显示「等人评审」')
  const lead = docActions(mine({ userId: '20' }), ctx({ userId: '20', role: 'MANAGER' }))
  assert.equal(lead.selfApprove, true)
  const biz = docActions(mine({ userId: '21' }), ctx({ userId: '21', role: 'MANAGER' }))
  assert.equal(biz.approve, false, '非本项目负责人的 MANAGER(商务) 不能自批')
  assert.equal(biz.waitingReview, true)
  const gm = docActions(mine({ userId: '30' }), ctx({ userId: '30', role: 'GENERAL_MANAGER', canSelfApprove: true }))
  assert.equal(gm.approve && gm.selfApprove, true, '总经理: 以后端 viewerSelfApprove 为准')
  const denied = docActions(mine({ userId: '1' }), ctx({ userId: '1', role: 'ADMIN', canSelfApprove: false }))
  assert.equal(denied.approve, false, '后端说不行就不给')
  const noPerm = docActions(mine({ userId: '20' }), ctx({ userId: '20', role: 'MANAGER', can: p => p !== 'milestone.manage' }))
  assert.equal(noPerm.approve, false, '没有 milestone.manage 不显示')
})

test('已批准: 只读 —— 只剩下载 / 导出, 没有重新解析 / 确认入库; 原件有地址才给下载; LEGACY 不拆解', () => {
  const a = docActions(doc({ status: 'APPROVED', submittedBy: '10', originalUrl: '/uploads/x.pdf' }), ctx({ userId: '20', role: 'MANAGER' }))
  // P2-a: 已批准的功能清单仍可调顺序 / 粗排计划(arrange), 内容只读
  assert.deepEqual(Object.entries(a).filter(([, v]) => v).map(([k]) => k).sort(), ['arrange', 'download', 'export'])
  // 创建人 / ADMIN 仍看到「编辑」, 但走 editLocked(点了提示走新版本), 不是真编辑
  const creator = docActions(doc({ status: 'APPROVED', submittedBy: '10' }), ctx())
  assert.equal(creator.edit, false)
  assert.equal(creator.editLocked, true)
  assert.equal(creator.extract, false)
  assert.equal(docActions(doc({ status: 'APPROVED' }), ctx({ userId: '11' })).editLocked, false, '别人没有编辑资格, 也不给锁定按钮')
  // 重新解析 / 确认入库只在 DRAFT / REJECTED
  for (const st of ['DRAFT', 'REJECTED']) assert.equal(docActions(doc({ status: st }), ctx()).extract, true, st)
  for (const st of ['PENDING_REVIEW', 'APPROVED', 'LEGACY']) assert.equal(docActions(doc({ status: st }), ctx()).extract, false, st)
  assert.equal(docActions(doc({ status: 'APPROVED' }), ctx()).download, false)
  assert.equal(docActions(doc({ status: 'LEGACY' }), ctx()).extract, false)
  // 0.7.5 批准后还没拆解(functionCount === 0)可以首次拆解; 有功能 / 不知道功能数仍只读
  assert.equal(docActions(doc({ status: 'APPROVED', functionCount: 0 }), ctx()).extract, true)
  assert.equal(docActions(doc({ status: 'APPROVED', functionCount: 3 }), ctx()).extract, false)
  assert.equal(docActions(doc({ status: 'APPROVED', functionCount: 0 }), ctx({ can: () => false })).extract, false, '没有 task.create 不给')
  assert.equal(docActions(doc({ status: 'PENDING_REVIEW', functionCount: 0 }), ctx()).extract, false, '评审中仍冻结')
  assert.deepEqual(docActions(null, ctx()), {})
})

// ---------------- 上传校验 ----------------
test('上传: 只收 md/markdown/docx/pdf, ≤10MB(0.8.0), 非空; 标题默认取文件名', () => {
  assert.equal(validateFile({ name: 'a.md', size: 10 }), null)
  assert.equal(validateFile({ name: 'A.DOCX', size: 10 }), null)
  assert.equal(validateFile({ name: 'x.markdown', size: 10 }), null)
  assert.equal(validateFile({ name: 'x.pdf', size: MAX_FILE_BYTES }), null)
  assert.equal(validateFile({ name: 'x.pdf', size: MAX_FILE_BYTES + 1 }), 'size')
  assert.equal(validateFile({ name: 'x.doc', size: 10 }), 'type')
  assert.equal(validateFile({ name: 'x.txt', size: 10 }), 'type')
  assert.equal(validateFile({ name: 'noext', size: 10 }), 'type')
  assert.equal(validateFile({ name: 'x.md', size: 0 }), 'empty')
  assert.equal(validateFile(null), 'empty')
  assert.equal(fileExt('a.b.PDF'), 'pdf')
  assert.equal(titleFromFilename('客户门户 一期需求.docx'), '客户门户 一期需求')
})

test('P1-b2 标题优先取正文第一个「# 标题」, 取不到才用文件名', () => {
  assert.equal(titleFromMarkdown('# 装箱系统 需求文档 v1\n\n## 一、背景'), '装箱系统 需求文档 v1')
  assert.equal(titleFromMarkdown('\uFEFF前言\n\n#  客户门户 ##  \n正文'), '客户门户', 'BOM / 收尾 # / 多空格')
  assert.equal(titleFromMarkdown('```\n# 代码注释\n```\n# 真标题'), '真标题', '代码块里的 # 不算')
  assert.equal(titleFromMarkdown('## 只有二级\n#没空格不算'), '')
  assert.equal(titleFromMarkdown(''), '')
  assert.equal(defaultDocTitle({ contentMd: '# 文档标题', filename: 'rd.md' }), '文档标题')
  assert.equal(defaultDocTitle({ contentMd: '没有标题', filename: 'rd.md' }), 'rd')
  // 在线写: 标题空但正文有一级标题 → 通过(后端同口径取 H1)
  assert.deepEqual(validateCreateForm({ mode: 'write', projectId: '3', title: '', contentMd: '# 标题\n正文' }), {})
})

test('新建表单: 未选项目 / 标题空 / 文件不支持 → 对应字段的错误 key', () => {
  assert.deepEqual(validateCreateForm({ mode: 'upload', projectId: '', title: '', file: null }),
    { projectId: 'reqdoc.err_project', file: 'reqdoc.err_file_empty', title: 'reqdoc.err_title' })
  assert.deepEqual(validateCreateForm({ mode: 'upload', projectId: '3', title: '', file: { name: 'a.md', size: 3 } }), {}, '上传时标题可空(后端取文件名 / 一级标题)')
  assert.deepEqual(validateCreateForm({ mode: 'upload', projectId: '3', title: 't', file: { name: 'a.xlsx', size: 3 } }), { file: 'reqdoc.err_file_type' })
  assert.deepEqual(validateCreateForm({ mode: 'write', projectId: '3', title: '  ', contentMd: '' }), { title: 'reqdoc.err_title', contentMd: 'reqdoc.err_content' })
  assert.deepEqual(validateCreateForm({ mode: 'write', projectId: '3', title: 't', contentMd: '# x' }), {})
})

// ---------------- 列表 ----------------
const rows = [
  { id: 1, docNo: 'RD-0001', title: '客户门户', status: 'DRAFT', originalName: null, createdByName: '林晓' },
  { id: 2, docNo: 'RD-0002', title: '数据看板', status: 'APPROVED', originalName: 'board.docx', createdByName: '周舟' },
  { id: 3, docNo: 'RD-0003', title: '权限', status: 'APPROVED', originalName: null, createdByName: '林晓' }
]
test('列表: 状态 + 关键字(标题 / 编号 / 文件名 / 创建人)筛选, 前端分页', () => {
  assert.deepEqual(filterDocs(rows, { status: 'APPROVED' }).map(r => r.id), [2, 3])
  assert.deepEqual(filterDocs(rows, { keyword: 'rd-0001' }).map(r => r.id), [1])
  assert.deepEqual(filterDocs(rows, { keyword: 'BOARD' }).map(r => r.id), [2])
  assert.deepEqual(filterDocs(rows, { keyword: '林晓', status: 'APPROVED' }).map(r => r.id), [3])
  assert.deepEqual(paginate(rows, 2, 2).map(r => r.id), [3])
  assert.deepEqual(paginate(rows, 0, 2).map(r => r.id), [1, 2])
})

test('列表筛选进 URL query, 往返一致; 非法值丢弃; 第 1 页不写 page', () => {
  const f = { projectId: '7', status: 'PENDING_REVIEW', exec: '', keyword: '门户', page: 3, showVoided: false, sort: 'launchAt_asc' }
  assert.deepEqual(toListQuery(f), { projectId: '7', status: 'PENDING_REVIEW', keyword: '门户', page: '3' })
  assert.deepEqual(fromListQuery(toListQuery(f)), f)
  assert.deepEqual(toListQuery({ projectId: '7', status: '', keyword: '', page: 1 }), { projectId: '7' })
  assert.deepEqual(fromListQuery({ status: 'BOGUS', page: '-2' }), { projectId: '', status: '', exec: '', keyword: '', page: 1, showVoided: false, sort: 'launchAt_asc' })
  // 0.7.7 「显示已作废」进 ?voided=1; 「已删除」是合法的状态筛选
  const g = { projectId: '7', status: '', exec: '', keyword: '', page: 1, showVoided: true, sort: 'launchAt_asc' }
  assert.deepEqual(toListQuery(g), { projectId: '7', voided: '1' })
  assert.deepEqual(fromListQuery(toListQuery(g)), g)
  assert.equal(fromListQuery({ status: 'DELETED' }).status, 'DELETED')
  assert.equal(fromListQuery({ status: 'VOIDED' }).status, 'VOIDED')
})

test('功能数: 有完成数显示 done/total, 老后端没有就只显示总数', () => {
  assert.equal(functionCountText({ functionCount: 3, doneCount: 1 }), '1/3')
  assert.equal(functionCountText({ functionCount: 3 }), '3')
  assert.equal(functionCountText({}), '0')
})

test('状态徽标与文案 key', () => {
  assert.equal(statusTag('APPROVED'), 'success')
  assert.equal(statusTag('REJECTED'), 'danger')
  assert.equal(statusTag('PENDING_REVIEW'), 'warning')
  assert.equal(statusKey('PENDING_REVIEW'), 'reqdoc.status.PENDING_REVIEW')
})

// ---------------- 目录 / 导出 ----------------
test('目录: 只收 h1–h3, 按最小级归一缩进, 空标题丢掉', () => {
  const toc = tocFromHeadings([
    { tag: 'H2', text: '一、背景', id: 'a' }, { tag: 'H3', text: '1.1 现状', id: 'b' },
    { tag: 'H4', text: '细节', id: 'c' }, { tag: 'H2', text: '  ', id: 'd' }, { tag: 'H2', text: '四、功能清单', id: 'e' }
  ])
  assert.deepEqual(toc.map(h => [h.id, h.depth]), [['a', 0], ['b', 1], ['e', 0]])
  assert.deepEqual(tocFromHeadings([]), [])
})

test('导出文件名: 优先 Content-Disposition 的 UTF-8 名, 否则 docNo-v版本-标题.md', () => {
  const name = 'RD-0001-v1-客户门户.md'
  assert.equal(filenameFromDisposition(`attachment; filename="${encodeURIComponent(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`), name)
  assert.equal(filenameFromDisposition(''), '')
  assert.equal(exportFilename({ docNo: 'RD-0002', version: 2, title: 'a/b c' }), 'RD-0002-v2-a_b_c.md')
})

test('在线新建模板: 第四节功能清单表格能被后端解析器认出', async () => {
  const { extractFunctions } = await import('../../../backend/src/services/requirementDocs.js')
  const items = extractFunctions(DOC_TEMPLATE)
  assert.equal(items.length, 1)
  assert.equal(items[0].itemNo, 'F-01')
})

// ---------------- 导航 / 路由 / 项目详情 ----------------
test('导航: 项目交付组「需求文档」(Document 图标)排在「项目管理」前(0.7.0 P2-b 最终形态), 任务显示名改「功能」, 路由不动', () => {
  const delivery = buildNav({ can: allow, role: 'ADMIN' }).find(g => g.key === 'delivery')
  const i = delivery.items.findIndex(x => x.path === '/admin/projects')
  assert.deepEqual(delivery.items[i - 1], { path: '/admin/requirement-docs', title: 'nav.requirement_docs', icon: 'Document' })
  const tasks = delivery.items.find(x => x.path === '/admin/tasks')
  assert.equal(tasks.title, 'nav.functions')
  const noView = buildNav({ can: p => p !== 'project.view', role: 'MANAGER' }).flatMap(g => g.items.map(x => x.path))
  assert.ok(!noView.includes('/admin/requirement-docs'), '没有 project.view 不显示')
  assert.equal(activeMenuPath('/admin/requirement-docs/12'), '/admin/requirement-docs')
  assert.equal(activeMenuPath('/admin/requirement-docs/new'), '/admin/requirement-docs')
})

test('路由: 列表 / new / :id 三条, 都在兜底之前; 详情只认数字 id', () => {
  const router = read('router/index.js')
  for (const p of ["path: 'requirement-docs'", "path: 'requirement-docs/new'", "path: 'requirement-docs/:id(\\\\d+)'"]) {
    assert.ok(router.includes(p), p)
    assert.ok(router.indexOf(p) < router.indexOf("path: ':pathMatch(.*)*'"), `${p} 在兜底前`)
  }
  assert.match(router, /path: 'tasks', name: 'AdminTasks'/, '任务路由不动')
  const layout = read('views/admin/AdminLayout.vue')
  assert.match(layout, /'\/admin\/requirement-docs': \$t\('nav\.requirement_docs'\)/)
  assert.match(layout, /'\/admin\/tasks': \$t\('nav\.functions'\)/)
})

test('项目详情: 里程碑入口全部下线(左栏 / 统计卡 / 总览条 / 需求记录标签 / 生成里程碑); ?tab=milestones 只读 + 并入提示', () => {
  const src = read('views/admin/AdminProjectDetail.vue')
  const nav = src.slice(src.indexOf('const pdNavItems'), src.indexOf('])', src.indexOf('const pdNavItems')))
  assert.doesNotMatch(nav, /name: 'milestones'/)
  assert.match(src, /<el-tab-pane name="milestones">/)
  assert.match(src, /const PD_TABS = \[[^\]]*'milestones'/)
  assert.match(src, /PD_TABS\.includes\(route\.query\.tab\)/)
  // P1-b2: 除 ?tab= 直达外没有任何地方再切到里程碑栏目
  assert.doesNotMatch(src, /activeTab(\.value)? = 'milestones'/)
  assert.doesNotMatch(src, /milestones: 'milestones'/)
  assert.doesNotMatch(src, /openReqGen\(q, 'milestone'\)/)
  const pane = src.slice(src.indexOf('<el-tab-pane name="milestones">'), src.indexOf('</el-tab-pane>', src.indexOf('<el-tab-pane name="milestones">')))
  assert.match(pane, /data-test="pd-ms-merged"/)
  assert.match(pane, /ms_merged_title/)
  assert.doesNotMatch(pane, /can\('milestone\.manage'\)/, '栏目里不再有写操作')
  assert.match(src, /const msEditable = false/)
  // 0.7.6 规划页的新建需求文档在左侧文档列表里就地弹上传框, 不再经由项目页跳转
  assert.doesNotMatch(src, /@create-milestone=|@edit-milestone=/)
  assert.match(src, /:can-create-doc="can\('task\.create'\)"/)
  const bar = read('components/admin/ProjectOverviewBar.vue')
  assert.doesNotMatch(bar, /'milestones'/)
  assert.match(bar, /'reqdocs'/)
  assert.equal(typeof compileView('views/admin/AdminProjectDetail.vue'), 'function')
})

test('功能详情: 顶部「来源文档：标题 · 第 N 节 第 M 条」(0.7.4 起), 点了回跳文档并高亮这条', () => {
  const src = read('components/admin/TaskDetailDialog.vue')
  assert.match(src, /v-if="task\.requirementDoc && !task\.requirementDoc\.deleted" :to="docLinkOf\(task\.requirementDoc\.id, task\.id\)"/)
  assert.match(src, /data-test="task-reqdoc"/)
  assert.match(src, /\{\{ task\.requirementDoc\.title \}\}/)
  assert.equal(typeof compileView('components/admin/TaskDetailDialog.vue'), 'function')
  assert.equal(load('zh-CN.json').taskDetailDialog.belongs_reqdoc, '来源文档：')
})

// ---------------- 文案 / 模板 ----------------
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const keys = (o, pre = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${pre}${k}.`) : [`${pre}${k}`])).sort()
const vals = o => Object.values(o).flatMap(v => (v && typeof v === 'object' ? vals(v) : [v]))

test('文案: reqdoc 段中英 key 一致, 没有 vue-i18n 特殊字符(| @); 菜单「需求文档」「功能」', () => {
  const zh = load('zh-CN.json')
  const en = load('en.json')
  assert.deepEqual(keys(zh.reqdoc), keys(en.reqdoc))
  // @ 只允许以字面量 {'@'} 出现(P1-b2 @ 提及提示)
  for (const v of [...vals(zh.reqdoc), ...vals(en.reqdoc)]) assert.doesNotMatch(v.replaceAll("{'@'}", ''), /[|@]/, v)
  assert.equal(zh.nav.requirement_docs, '需求文档')
  assert.equal(zh.nav.functions, '功能')
  // 页面里用到的 reqdoc.* key 都有
  const used = ['views/admin/reqdocs/RequirementDocs.vue', 'views/admin/reqdocs/RequirementDocDetail.vue', 'views/admin/reqdocs/ReqDocEditorDialog.vue', 'views/admin/reqdocs/reqDocUtils.js', 'views/admin/reqdocs/ReqDocCommentBox.vue', 'views/admin/reqdocs/reqDocComments.js']
    .flatMap(f => [...read(f).matchAll(/'(reqdoc\.[a-z_]+(?:\.[A-Z_]+)?)'/g)].map(m => m[1]))
  const flat = new Set(keys(zh))
  for (const k of new Set(used)) {
    if (/reqdoc\.(status|action|doc_type)$/.test(k) || k.endsWith('.')) continue
    assert.ok(flat.has(k), `缺文案 ${k}`)
  }
})

test('三个页面模板能编译', () => {
  for (const f of ['views/admin/reqdocs/RequirementDocs.vue', 'views/admin/reqdocs/RequirementDocDetail.vue', 'views/admin/reqdocs/ReqDocEditorDialog.vue', 'views/admin/reqdocs/ReqDocCommentBox.vue']) {
    assert.equal(typeof compileView(f), 'function', f)
  }
})

test('0.7.3 详情页接线: 自批按钮 / 说明 / 轨迹「自批」标记, 文案对得上', () => {
  const src = read('views/admin/reqdocs/RequirementDocDetail.vue')
  assert.match(src, /acts\.approve && acts\.selfApprove/)
  assert.match(src, /reqdoc\.btn_approve_self/)
  assert.match(src, /data-test="rdd-self-hint"/)
  assert.match(src, /a\.selfApproved/)
  assert.match(src, /viewerSelfApprove/)
  const zh = load('zh-CN.json').reqdoc
  assert.equal(zh.btn_approve_self, '批准（自批）')
  assert.equal(zh.self_approve_hint, '你是管理员或本项目负责人，批准会记入审批轨迹并标记为自批')
  assert.equal(zh.self_approved_tag, '自批')
})
