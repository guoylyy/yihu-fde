import { readFileSync, existsSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parse } from '@vue/compiler-sfc'
import { buildNav, activeMenuPath, DEFAULT_OPENEDS, NAV_GROUPS, OKR_GUIDE_PATH } from '../../src/views/admin/navMenu.js'
import { RETIRED_MODULES, HIDDEN_ENTRIES, wantsLegacy, NOTIFICATIONS_FULL_LIST } from '../../src/views/admin/retired/retiredModules.js'

// 0.7.0 P2-b 导航最终形态(需求第八节, docs/UI-MAP.md); 0.7.1 工时放回(功能之后); 0.8.0 加「文档中心 · 需求文档规范」;
// 0.8.19 OKR 相关项整体挪进一级「目标管理」, 文档中心加「OKR 使用说明」:
//   我的工作台 / 目标管理(我的本周 · 我的 OKR · 目标 · 团队 · 对齐 · 历史周 OKR · 使用说明)
//   / 项目交付(创意中心 · 需求文档 · 项目管理 · 功能 · 工时 · 工时审批 · 客户 · 知识库 · 开发上手) / 文档中心 / 设置
const allow = () => true
const paths = (g) => g.items.map(i => i.path)
const byKey = (groups) => Object.fromEntries(groups.map(g => [g.key, g]))
const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))

const FINAL_GOALS = ['/admin/okr/week', '/admin/okr/tree', '/admin/okr/goals', '/admin/okr/team-week', '/admin/okr/align', '/admin/okr/weekly', '/admin/docs/okr-guide']
const FINAL_DELIVERY = ['/admin/ideas', '/admin/requirement-docs', '/admin/projects', '/admin/tasks', '/admin/timesheets', '/admin/timesheet-approvals', '/admin/customers', '/admin/knowledge', '/admin/onboarding']
const FINAL_DOCS = ['/admin/docs/reqdoc-spec', '/admin/docs/okr-guide']
const FINAL_CONFIG = ['/admin/engineers', '/admin/engineer-profiles', '/admin/users', '/admin/roles', '/admin/teams', '/admin/role-permissions', '/admin/settings']
// 下线 / 不在最终形态里的入口: 菜单里一个都不能有
const RETIRED_PATHS = ['/admin/assets', '/admin/skills', '/admin/dispatch', '/admin/notifications']
const NOT_IN_FINAL = ['/admin/team/members', '/admin/team/skills', '/admin/delivery', '/admin/experience', '/admin/conversations']

test('菜单项集合(最终形态): 我的工作台 / 0.8.19 目标管理 7 项 / 项目交付 9 项(顺序固定, 0.7.1 工时回到功能之后, 0.8.5 工时审批在工时下面) / 文档中心 2 项 / 设置 —— ADMIN 全权限', () => {
  const groups = buildNav({ can: allow, role: 'ADMIN' })
  assert.deepEqual(groups.map(g => g.key), ['today', 'goals', 'delivery', 'docs', 'config'])
  assert.deepEqual(groups.map(g => g.title), ['nav.today', 'nav.goals', 'nav.delivery', 'nav.docs_center', 'nav.settings'])
  const g = byKey(groups)
  assert.deepEqual(paths(g.today), ['/admin/workbench'])
  assert.equal(g.today.index, null, '我的工作台是一级菜单项, 不是分组')
  // 0.8.19 目标管理: 我的本周 → 我的 OKR → 目标 → 团队 → 对齐 → 历史周 OKR → 使用说明; 图标沿用原来的
  assert.equal(g.goals.index, 'goals')
  assert.deepEqual(paths(g.goals), FINAL_GOALS)
  assert.deepEqual(g.goals.items.map(i => [i.title, i.icon]), [
    ['okr27.week.menu', 'Calendar'], ['okr27.tree.menu', 'DataAnalysis'], ['nav.okr_goals', 'Flag'], ['okr27.team.menu', 'UserFilled'],
    ['okr27.align.menu', 'Connection'], ['okr27.week.legacy_menu', 'Aim'], ['nav.okr_guide', 'Memo']
  ])
  assert.deepEqual(paths(g.delivery), FINAL_DELIVERY)
  assert.deepEqual(g.delivery.items.map(i => i.title), ['common.ideas', 'nav.requirement_docs', 'common.projects', 'nav.functions', 'common.hours', 'nav.timesheet_approvals', 'common.customers', 'common.knowledge_base', 'common.developer_onboarding'])
  assert.ok(!paths(g.delivery).some(p => p.startsWith('/admin/okr')), '项目交付里不再有任何 OKR 项')
  assert.equal(g.delivery.items.find(i => i.path === '/admin/timesheets').icon, 'Timer')
  assert.equal(g.delivery.items.find(i => i.path === '/admin/timesheet-approvals').icon, 'Stamp')
  assert.deepEqual(paths(g.config), FINAL_CONFIG)
  assert.deepEqual(paths(g.docs), FINAL_DOCS)
  assert.deepEqual(g.docs.items.map(i => [i.title, i.icon]), [['nav.reqdoc_spec', 'Notebook'], ['nav.okr_guide_doc', 'Memo']])
  assert.equal(OKR_GUIDE_PATH, '/admin/docs/okr-guide', '两处使用说明指同一页')
  const all = new Set(groups.flatMap(paths))
  assert.deepEqual([...all].sort(), [...new Set(['/admin/workbench', ...FINAL_GOALS, ...FINAL_DELIVERY, ...FINAL_DOCS, ...FINAL_CONFIG])].sort(), '菜单项集合恰好是最终形态')
})

test('0.8.19 目标管理: 挪组前后可见性一条不变(按角色 × 权限 × okr 模块开关逐一对比 OKR 项)', () => {
  // 挪组前(0.8.18)各 OKR 项的可见条件, 原样抄过来做对照
  const before = ({ can, moduleEnabled = () => true, role }) => {
    const on = moduleEnabled('okr')
    const isAdmin = role === 'ADMIN'
    return [
      on && '/admin/okr/week', on && '/admin/okr/tree',
      on && (isAdmin || role === 'MANAGER' || role === 'TEAM_LEAD' || can('okr.score.manager')) && '/admin/okr/team-week',
      on && '/admin/okr/goals', on && '/admin/okr/align', isAdmin && on && '/admin/okr/weekly'
    ].filter(Boolean).sort()
  }
  const cans = [() => true, () => false, p => p === 'okr.score.manager', p => p !== 'okr.score.manager']
  const mods = [() => true, m => m !== 'okr']
  for (const role of ['ADMIN', 'MANAGER', 'TEAM_LEAD', 'FDE_ENGINEER', 'CUSTOMER', undefined]) {
    for (const can of cans) {
      for (const moduleEnabled of mods) {
        const ctx = { can, moduleEnabled, role }
        const okr = buildNav(ctx).flatMap(paths).filter(p => p.startsWith('/admin/okr/')).sort()
        assert.deepEqual(okr, before(ctx), `${role} ${can} ${moduleEnabled}`)
      }
    }
  }
})

test('0.8.19 目标管理: ADMIN 7 项; 工程师 5 项(无团队 / 历史周 OKR); okr 模块关了整组不出现、文档中心也不挂 OKR 使用说明', () => {
  assert.equal(byKey(buildNav({ can: allow, role: 'ADMIN' })).goals.items.length, 7)
  const engineerPerms = new Set(['projects', 'project.view', 'knowledge', 'idea.view', 'timesheet.view'])
  const eng = byKey(buildNav({ can: p => engineerPerms.has(p), role: 'FDE_ENGINEER' }))
  assert.deepEqual(paths(eng.goals), ['/admin/okr/week', '/admin/okr/tree', '/admin/okr/goals', '/admin/okr/align', '/admin/docs/okr-guide'])
  const mgr = byKey(buildNav({ can: allow, role: 'MANAGER' }))
  assert.deepEqual(paths(mgr.goals), ['/admin/okr/week', '/admin/okr/tree', '/admin/okr/goals', '/admin/okr/team-week', '/admin/okr/align', '/admin/docs/okr-guide'])
  const noOkr = byKey(buildNav({ can: allow, role: 'ADMIN', moduleEnabled: m => m !== 'okr' }))
  assert.equal(noOkr.goals, undefined, 'okr 模块关了「目标管理」整组不显示')
  assert.deepEqual(paths(noOkr.docs), ['/admin/docs/reqdoc-spec'])
  // 目标管理排在项目交付前面, 默认展开
  assert.deepEqual(buildNav({ can: allow, role: 'ADMIN' }).map(g => g.key).slice(0, 3), ['today', 'goals', 'delivery'])
  assert.ok(DEFAULT_OPENEDS.includes(NAV_GROUPS.goals))
})

test('菜单显示名: 我的工作台 / 项目交付 / 设置; 项目交付组里的名字(两种语言都有)', () => {
  const zh = load('zh-CN.json')
  const en = load('en.json')
  assert.equal(zh.nav.my_today, '我的工作台')
  assert.equal(zh.nav.delivery, '项目交付')
  assert.equal(zh.nav.settings, '设置')
  // 0.8.19 目标管理(中英都有)
  assert.deepEqual([zh.nav.goals, zh.nav.okr_goals, zh.nav.okr_guide, zh.nav.okr_guide_doc], ['目标管理', '目标', '使用说明', 'OKR 使用说明'])
  assert.deepEqual([en.nav.goals, en.nav.okr_goals, en.nav.okr_guide, en.nav.okr_guide_doc], ['Goals', 'Targets', 'User guide', 'OKR user guide'])
  assert.deepEqual([zh.common.ideas, zh.okr.menu, zh.nav.requirement_docs, zh.common.projects, zh.nav.functions, zh.common.hours, zh.common.customers, zh.common.knowledge_base, zh.common.developer_onboarding],
    ['创意中心', '周 OKR', '需求文档', '项目管理', '功能', '工时', '客户管理', '知识库', '开发上手'])
  assert.equal(en.nav.my_today, 'My workbench')
  assert.equal(en.nav.delivery, 'Project delivery')
})

test('下线项(资产 / 技能 / 派工 / 通知 + 想法另见 UI-MAP; 工时 0.7.1 已放回)与不在最终形态里的页面: 任何角色任何权限的菜单里都没有', () => {
  for (const role of ['ADMIN', 'MANAGER', 'FDE_ENGINEER', 'TEAM_LEAD']) {
    const all = buildNav({ can: allow, role }).flatMap(paths)
    for (const p of [...RETIRED_PATHS, ...NOT_IN_FINAL]) assert.ok(!all.includes(p), `${role} 菜单里不该有 ${p}`)
  }
})

test('可见性: 我的本周 / OKR 目标全员可见、历史周 OKR 只给 ADMIN, 都要 okr 模块开着; 工时按 timesheet.view; 没有设置类权限时设置组整组不出现; 工程师兜底能看到功能', () => {
  const mgr = buildNav({ can: allow, role: 'MANAGER' }).flatMap(paths)
  assert.ok(!mgr.includes('/admin/okr/weekly'), '0.8.10 历史周 OKR(原周 OKR)只给 ADMIN')
  assert.ok(mgr.includes('/admin/okr/week'), '0.8.10 我的本周全员可见')
  // 0.8.13 团队(向下看): ADMIN / 经理 / 组长 / 有主管评分权限; 普通工程师菜单里没有(负责项目的从「我的本周」进)
  assert.ok(mgr.includes('/admin/okr/team-week'))
  assert.ok(buildNav({ can: () => false, role: 'TEAM_LEAD' }).flatMap(paths).includes('/admin/okr/team-week'))
  assert.ok(!buildNav({ can: p => p !== 'okr.score.manager', role: 'FDE_ENGINEER' }).flatMap(paths).includes('/admin/okr/team-week'))
  assert.ok(buildNav({ can: p => p === 'okr.score.manager', role: 'FDE_ENGINEER' }).flatMap(paths).includes('/admin/okr/team-week'))
  const noOkr = buildNav({ can: allow, role: 'ADMIN', moduleEnabled: m => m !== 'okr' }).flatMap(paths)
  for (const p of ['/admin/okr/week', '/admin/okr/weekly', '/admin/okr/team-week']) assert.ok(!noOkr.includes(p), p)
  // 0.8.9 OKR 目标: okr 模块开着就全员可见(年度目标人人要填), 模块关了谁都看不到
  assert.ok(mgr.includes('/admin/okr/goals'))
  assert.ok(!noOkr.includes('/admin/okr/goals'))
  const engineerPerms = new Set(['projects', 'project.view', 'knowledge', 'idea.view', 'timesheet.view'])
  const eng = byKey(buildNav({ can: p => engineerPerms.has(p), role: 'FDE_ENGINEER' }))
  assert.deepEqual(Object.keys(eng), ['today', 'goals', 'delivery', 'docs'], '0.8.0 文档中心全员可见; 0.8.19 目标管理全员可见')
  assert.deepEqual(paths(eng.delivery), ['/admin/ideas', '/admin/requirement-docs', '/admin/projects', '/admin/tasks', '/admin/timesheets', '/admin/knowledge', '/admin/onboarding'])
  const noTs = buildNav({ can: p => p !== 'timesheet.view', role: 'ADMIN' }).flatMap(paths)
  assert.ok(!noTs.includes('/admin/timesheets'), '没有 timesheet.view 看不到工时')
  const noApprove = buildNav({ can: p => p !== 'timesheet.approve', role: 'MANAGER' }).flatMap(paths)
  assert.ok(!noApprove.includes('/admin/timesheet-approvals'), '0.8.5 没有 timesheet.approve 看不到工时审批')
  const bare = byKey(buildNav({ can: () => false, role: 'FDE_ENGINEER' }))
  assert.deepEqual(paths(bare.goals), ['/admin/okr/week', '/admin/okr/tree', '/admin/okr/goals', '/admin/okr/align', '/admin/docs/okr-guide'])
  assert.deepEqual(paths(bare.delivery), ['/admin/tasks', '/admin/onboarding'])
  assert.deepEqual(paths(bare.docs), FINAL_DOCS, '没有任何权限也能看需求文档规范 / OKR 使用说明')
})

test('默认展开四个分组(0.8.0 加文档中心, 0.8.19 加目标管理); 详情 / 子页高亮所属菜单; 工时页高亮工时; 下线页不高亮任何菜单项', () => {
  assert.deepEqual(NAV_GROUPS, { goals: 'goals', delivery: 'biz', docs: 'docs-center', config: 'base-config' })
  assert.deepEqual(DEFAULT_OPENEDS, ['goals', 'biz', 'docs-center', 'base-config'])
  assert.equal(activeMenuPath('/admin/docs/reqdoc-spec'), '/admin/docs/reqdoc-spec')
  assert.equal(activeMenuPath('/admin/docs/okr-guide'), '/admin/docs/okr-guide')
  assert.equal(activeMenuPath('/admin/okr/tree'), '/admin/okr/tree')
  assert.equal(activeMenuPath('/admin/projects/3'), '/admin/projects')
  assert.equal(activeMenuPath('/admin/projects/3/summary'), '/admin/projects')
  assert.equal(activeMenuPath('/admin/requirement-docs/12'), '/admin/requirement-docs')
  // 0.8.10: 团队 / 个人 / 历史页属于旧周 OKR(历史周 OKR); /admin/okr 本身跳我的本周
  assert.equal(activeMenuPath('/admin/okr/team'), '/admin/okr/weekly')
  assert.equal(activeMenuPath('/admin/okr/person/3'), '/admin/okr/weekly')
  assert.equal(activeMenuPath('/admin/okr/week'), '/admin/okr/week')
  assert.equal(activeMenuPath('/admin/okr/weekly'), '/admin/okr/weekly')
  assert.equal(activeMenuPath('/admin/okr'), '/admin/okr/week')
  assert.equal(activeMenuPath('/admin/okr/goals'), '/admin/okr/goals', '0.8.9 OKR 目标高亮自己, 不落到周 OKR')
  assert.equal(activeMenuPath('/admin/okr/team-week'), '/admin/okr/team-week', '0.8.13 团队(向下看)高亮自己, 不落到旧周 OKR')
  assert.equal(activeMenuPath('/admin/knowledge/5'), '/admin/knowledge')
  assert.equal(activeMenuPath('/admin/timesheets'), '/admin/timesheets')
  for (const p of ['/admin/notifications', '/admin/skills', '/admin/dispatch']) assert.equal(activeMenuPath(p), p)
  const menuPaths = new Set(buildNav({ can: allow, role: 'ADMIN' }).flatMap(paths))
  assert.ok(!menuPaths.has(activeMenuPath('/admin/assets/some-slug')), '资产详情不再高亮经验库')
})

test('AdminLayout: 桌面与手机抽屉都从 navGroups 渲染; 不硬编码下线菜单; 铃铛保留, 「查看全部」去完整通知列表', () => {
  const src = read('views/admin/AdminLayout.vue')
  const layout = parse(src).descriptor
  const tpl = layout.template.content
  assert.equal((tpl.match(/v-for="g in navGroups"/g) || []).length, 2, '桌面侧栏 + 手机抽屉')
  assert.equal((tpl.match(/:unique-opened="false"/g) || []).length, 2)
  assert.equal((tpl.match(/:default-openeds="DEFAULT_OPENEDS"/g) || []).length, 2)
  for (const p of RETIRED_PATHS) assert.ok(!tpl.includes(`index="${p}"`), p)
  assert.match(tpl, /<Bell \/>/, '顶栏铃铛还在')
  assert.match(layout.scriptSetup.content, /buildNav\(\{ can, moduleEnabled, role: user\.value\?\.role \}\)/)
  assert.match(layout.scriptSetup.content, /router\.push\(NOTIFICATIONS_FULL_LIST\)/)
  assert.deepEqual(NOTIFICATIONS_FULL_LIST, { path: '/admin/notifications', query: { legacy: '1' } })
  assert.doesNotMatch(src, /\b(Collection|ChatLineSquare)\b/, '下线菜单的图标不再引入')
  assert.match(layout.scriptSetup.content, /const NAV_ICONS = \{[^}]*\bTimer\b[^}]*\}/, '0.7.1 工时菜单图标')
  assert.match(layout.scriptSetup.content, /const NAV_ICONS = \{[^}]*\bNotebook\b[^}]*\}/, '0.8.0 文档中心菜单图标')
  assert.match(layout.scriptSetup.content, /const NAV_ICONS = \{[^}]*\bMemo\b[^}]*\}/, '0.8.19 使用说明菜单图标')
  // 每个菜单项的图标都在映射里(不会渲染成空白)
  for (const it of buildNav({ can: allow, role: 'ADMIN' }).flatMap(g => g.items)) {
    if (it.icon !== 'brand') assert.match(layout.scriptSetup.content, new RegExp(`const NAV_ICONS = \\{[^}]*\\b${it.icon}\\b`), it.icon)
  }
})

test('下线模块直连: 路由保留, 落 RetiredModule 提示页「已并入 XX」, 不 404; 旧页面文件不删; ?legacy=1 才开旧页面', () => {
  const router = read('router/index.js')
  const route = p => router.split('\n').find(l => l.includes(`{ path: '${p}',`)) + router.split(`{ path: '${p}',`)[1]?.split('\n')[1]
  const cases = { assets: 'assets', 'assets/:slug': 'assets', skills: 'skills', dispatch: 'dispatch', notifications: 'notifications' }
  for (const [p, key] of Object.entries(cases)) {
    const r = route(p)
    assert.match(r, /retired\/RetiredModule\.vue/, `${p} 落提示页`)
    assert.match(r, new RegExp(`retired: '${key}'`), p)
    assert.ok(router.indexOf(`{ path: '${p}',`) < router.indexOf("path: ':pathMatch(.*)*'"), `${p} 在兜底前`)
  }
  for (const [p, file] of [['assets', 'Assets.vue'], ['assets/:slug', 'AssetDetail.vue'], ['skills', 'Skills.vue'], ['notifications', 'Notifications.vue']]) {
    assert.match(route(p), new RegExp(`legacy: \\(\\) => import\\('@/views/admin/${file.replace('.', '\\.')}'\\)`), p)
    assert.ok(existsSync(new URL(`../../src/views/admin/${file}`, import.meta.url)), `${file} 保留`)
  }
  assert.match(router, /from\.query\?\.legacy === '1' && from\.meta\?\.retired && to\.meta\?\.retired === from\.meta\.retired/, '旧页面里的站内跳转带上 legacy')
  // 工时: 不走提示页(0.7.1 放回菜单), 路由照旧直达
  assert.match(router, /path: 'timesheets', name: 'AdminTimesheets', component: \(\) => import\('@\/views\/admin\/Timesheets\.vue'\)/)
  // 想法 / 创意中心保留(导航最终形态里有)
  assert.match(router, /path: 'ideas', name: 'AdminIdeas', component: \(\) => import\('@\/views\/admin\/Ideas\.vue'\)/)

  assert.deepEqual(Object.keys(RETIRED_MODULES).sort(), ['assets', 'dispatch', 'notifications', 'skills'])
  assert.equal(RETIRED_MODULES.assets.to, '/admin/knowledge')
  assert.equal(RETIRED_MODULES.dispatch.to, '/admin/tasks')
  assert.equal(RETIRED_MODULES.dispatch.legacy, false, '派工没有旧页面')
  assert.equal(RETIRED_MODULES.notifications.to, null, '通知去处是铃铛, 不是一个页面')
  assert.ok(wantsLegacy({ legacy: '1' }) && !wantsLegacy({}) && !wantsLegacy({ legacy: 'true' }))
  const zh = load('zh-CN.json').retired
  const en = load('en.json').retired
  for (const k of Object.keys(zh)) assert.ok(en[k], `en 缺 retired.${k}`)
  assert.equal(zh.title, '「{name}」已并入{into}')
})

test('下线入口: 项目规划的「机器人」「派工」、重新派工、项目详情资产栏、功能详情的资产推荐、经验页资产切换都摘掉; 工时页与功能详情实际工时并存', () => {
  assert.deepEqual(HIDDEN_ENTRIES, { dispatch: true, assets: true })
  const rv = read('components/admin/roadmap/RoadmapView.vue')
  assert.match(rv, /<el-badge v-if="!HIDDEN_ENTRIES\.dispatch"[^>]*>\s*<el-button[^>]*robotsVisible = true/)
  assert.match(rv, /<el-button v-if="canEdit && !HIDDEN_ENTRIES\.dispatch"[^>]*dispatchVisible = true/)
  assert.match(read('components/admin/roadmap/RoadmapSidebar.vue'), /v-if="!HIDDEN_ENTRIES\.dispatch && \['FAILED', 'CANCELLED'\]/)
  assert.match(read('views/admin/AdminProjectDetail.vue'), /can\('asset\.view'\) && !HIDDEN_ENTRIES\.assets \? \[\{ name: 'assets'/)
  assert.match(read('components/admin/TaskDetailDialog.vue'), /v-if="!HIDDEN_ENTRIES\.assets && task\.suggestedAssets\?\.length"/)
  assert.match(read('components/devlog/ExperienceTabs.vue'), /v-if="can\('asset\.view'\) && !HIDDEN_ENTRIES\.assets"/)
  const ts = read('views/admin/Timesheets.vue')
  // 0.7.1 工时页: 中性说明「我的报工」, 不再是「仅查看历史」; 报工按钮按原权限
  assert.match(ts, /data-test="timesheets-intro"[\s\S]*?\$t\('timesheets\.intro'\)/)
  assert.doesNotMatch(ts, /timesheets-legacy|legacy_banner|TIMESHEETS_READONLY/)
  assert.match(ts, /<el-button v-if="can\('timesheet\.create'\)" type="primary" @click="openCreate">/)
  // 功能详情仍能改实际工时(写 actualHours)
  const td = read('components/admin/TaskDetailDialog.vue')
  assert.match(td, /data-test="detail-actual-hours"/)
  assert.match(td, /fde\.tasks\.update\(task\.value\.id, \{ actualHours: next \}\)/)
})

test('精简第二轮下线的页面仍是删掉的(项目 OKR / 每日总结 / 决策记录 / 负载 / 承诺 vs 交付)', () => {
  const router = read('router/index.js')
  for (const p of ['okr/projects', 'okr/daily', 'okr/decisions', 'team/load', 'team/promise']) {
    assert.ok(!router.includes(`path: '${p}'`), `路由 ${p} 已删`)
  }
  for (const f of ['views/okr/ProjectOkr.vue', 'views/okr/DailySummary.vue', 'views/okr/OkrDecisions.vue', 'views/admin/team/TeamLoad.vue', 'views/admin/team/TeamPromise.vue']) {
    assert.ok(!existsSync(new URL(`../../src/${f}`, import.meta.url)), `${f} 已删`)
  }
})

test('0.8.15 对齐视图: okr 模块开着全员可见, 图标 Connection, 子路由高亮自己', () => {
  const eng = buildNav({ can: () => false, role: 'FDE_ENGINEER' })
  const item = eng.flatMap(g => g.items).find(i => i.path === '/admin/okr/align')
  assert.ok(item)
  assert.equal(item.icon, 'Connection')
  assert.equal(activeMenuPath('/admin/okr/align'), '/admin/okr/align')
})
