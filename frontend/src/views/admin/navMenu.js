// 0.5.0 侧栏导航, 桌面侧栏与手机抽屉共用这一份。
// 纯函数: 传入权限判断, 返回过滤后的分组, 方便单测; 图标用名字, 由 AdminLayout 映射成组件。
//
// 0.7.0 P2-b 导航最终形态(需求第八节, 写进 docs/UI-MAP.md, nav-menu.test.js 断言菜单项集合):
//   我的工作台 / 目标管理(0.8.19: 我的本周 · 我的 OKR · 目标 · 团队 · 对齐 · 历史周 OKR · 使用说明)
//   / 项目交付(创意中心 · 需求文档 · 项目管理 · 功能 · 工时 · 工时审批(0.8.5) · 客户 · 知识库 · 开发上手)
//   / 文档中心(0.8.0 需求文档规范 · 0.8.19 OKR 使用说明) / 设置
// 只摘入口, 路由全部保留:
//   - 下线模块(资产 / 技能 / 派工 / 通知)直连落提示页「已并入 XX」, 见 retired/retiredModules.js
//   - 工时: 0.7.1 放回菜单(功能之后), 大家要在里面看自己的报工; 功能详情里的「实际工时」照旧, 两个入口并存
//   - 不在最终形态里的其余页面(成员卡片 / 能力矩阵 / 交付视图 / 经验库 / 会话)不再占菜单, 地址照常可用
//     (我的工作台、项目详情里仍有去会话 / 交付视图的链接)
// 可见性: 我的本周 / 我的 OKR / 目标 / 对齐 / 使用说明 okr 模块开着全员可见; 团队给 ADMIN / 经理 / 组长 / okr.score.manager; 历史周 OKR 只给 ADMIN 且 okr 模块开着; 其余按各自权限点; 没有可见项的分组不返回

/** 分组 index 单一来源: 模板 :index 与默认展开都用它 */
export const NAV_GROUPS = { goals: 'goals', delivery: 'biz', docs: 'docs-center', config: 'base-config' }
/** 0.8.19 OKR 使用说明: 文档中心与「目标管理」两处入口指同一页 */
export const OKR_GUIDE_PATH = '/admin/docs/okr-guide'
export const DEFAULT_OPENEDS = Object.values(NAV_GROUPS)

/**
 * @param {object} ctx
 * @param {(perm: string) => boolean} ctx.can            菜单 key 或权限点
 * @param {(mod: string) => boolean} [ctx.moduleEnabled]
 * @param {string} [ctx.role]
 * @returns {{ key: string, index: string|null, title: string, items: { path: string, title: string, icon: string }[] }[]}
 *   index=null 的分组(我的工作台)渲染成一级菜单项, 其余渲染成 el-sub-menu; 没有可见项的分组不返回
 */
export function buildNav({ can, moduleEnabled = () => true, role } = {}) {
  const isAdmin = role === 'ADMIN'
  const okrOn = moduleEnabled('okr')
  const groups = [
    {
      key: 'today', index: null, title: 'nav.today',
      items: [{ path: '/admin/workbench', title: 'nav.my_today', icon: 'brand', show: true }]
    },
    {
      // 0.8.19 老板 12-27: OKR 的规划 / 计划和「我的本周」这些跟个人和管理有关的, 收成一级「目标管理」(从项目交付整体挪出, 可见性一条不变)
      key: 'goals', index: NAV_GROUPS.goals, title: 'nav.goals',
      items: [
        // 0.8.10「我的本周」(周时间规划)是 OKR 默认页, 人人要交 → okr 模块开着就全员可见
        { path: '/admin/okr/week', title: 'okr27.week.menu', icon: 'Calendar', show: okrOn },
        // 0.8.11 我的 OKR(年 → 季 → 月 → 周 树, 达成率系统算): 人人都有
        { path: '/admin/okr/tree', title: 'okr27.tree.menu', icon: 'DataAnalysis', show: okrOn },
        // 0.8.9 年 / 季 / 月目标: 人人都要填年度目标(员工改自己的, 主管确认); 0.8.19 菜单名在本组里简称「目标」
        { path: '/admin/okr/goals', title: 'nav.okr_goals', icon: 'Flag', show: okrOn },
        // 0.8.13 团队向下看: ADMIN / 经理 / 组长 / 有主管评分权限的人; 只负责项目的工程师从「我的本周」的「团队 →」进(后端判范围, 没权限 403)
        { path: '/admin/okr/team-week', title: 'okr27.team.menu', icon: 'UserFilled', show: okrOn && (isAdmin || role === 'MANAGER' || role === 'TEAM_LEAD' || can('okr.score.manager')) },
        // 0.8.15 OKR-21 对齐视图(公司 → 部门 → 个人): 人人可看, 看不了的人只显示「1 人」(后端按团队权限)
        { path: '/admin/okr/align', title: 'okr27.align.menu', icon: 'Connection', show: okrOn },
        // 旧周 OKR 改名「历史周 OKR(2026 及以前)」只读归档, 仍只给 ADMIN 占菜单(员工从「我的本周」的链接进)
        { path: '/admin/okr/weekly', title: 'okr27.week.legacy_menu', icon: 'Aim', show: isAdmin && okrOn },
        // 0.8.19 OKR 使用说明(与文档中心同一页); OKR 设置(周期 / 价值口径)是系统设置里的标签页, 没有独立路由, 说明里指路「设置 → OKR」
        { path: OKR_GUIDE_PATH, title: 'nav.okr_guide', icon: 'Memo', show: okrOn }
      ]
    },
    {
      key: 'delivery', index: NAV_GROUPS.delivery, title: 'nav.delivery',
      items: [
        { path: '/admin/ideas', title: 'common.ideas', icon: 'Opportunity', show: can('idea.view') },
        // 0.7.0 P1-b1 需求文档接替里程碑做交付节点; 任务菜单显示名改「功能」(路由 / 权限键不动)
        { path: '/admin/requirement-docs', title: 'nav.requirement_docs', icon: 'Document', show: can('project.view') },
        { path: '/admin/projects', title: 'common.projects', icon: 'Document', show: can('projects') },
        { path: '/admin/tasks', title: 'nav.functions', icon: 'List', show: can('project.view') || role === 'FDE_ENGINEER' },
        // 0.7.1 工时放回菜单: 我的报工(按周看自己填的), 单条工时也可在功能详情里填「实际工时」
        { path: '/admin/timesheets', title: 'common.hours', icon: 'Timer', show: can('timesheet.view') },
        // 0.8.5 工时审批台: 按人按天逐条审(在「工时」下面, 只给有审批权的)
        { path: '/admin/timesheet-approvals', title: 'nav.timesheet_approvals', icon: 'Stamp', show: can('timesheet.approve') },
        { path: '/admin/customers', title: 'common.customers', icon: 'User', show: can('customers') },
        { path: '/admin/knowledge', title: 'common.knowledge_base', icon: 'Reading', show: can('knowledge') },
        { path: '/admin/onboarding', title: 'common.developer_onboarding', icon: 'Guide', show: true }
      ]
    },
    {
      // 0.8.0 文档中心: 需求文档规范(上传弹窗「看规范」指向这里); 全员可见
      key: 'docs', index: NAV_GROUPS.docs, title: 'nav.docs_center',
      items: [
        { path: '/admin/docs/reqdoc-spec', title: 'nav.reqdoc_spec', icon: 'Notebook', show: true },
        // 0.8.19 OKR 使用说明(okr 模块开着才有意义)
        { path: OKR_GUIDE_PATH, title: 'nav.okr_guide_doc', icon: 'Memo', show: okrOn }
      ]
    },
    {
      key: 'config', index: NAV_GROUPS.config, title: 'nav.settings',
      items: [
        { path: '/admin/engineers', title: 'layout.engineer_management', icon: 'Avatar', show: can('engineers') },
        { path: '/admin/engineer-profiles', title: 'layout.skill_matrix', icon: 'DataAnalysis', show: can('engineers') },
        { path: '/admin/users', title: 'common.users', icon: 'UserFilled', show: can('users') },
        { path: '/admin/roles', title: 'common.roles', icon: 'Checked', show: can('role.manage') },
        { path: '/admin/teams', title: 'common.team_management', icon: 'OfficeBuilding', show: can('team.manage') },
        { path: '/admin/role-permissions', title: 'common.role_permissions', icon: 'Key', show: can('rolePermission.manage') },
        { path: '/admin/settings', title: 'systemSettings.title', icon: 'Setting', show: can('system.manage') }
      ]
    }
  ]
  return groups
    .map(g => ({ ...g, items: g.items.filter(i => i.show).map(({ show, ...i }) => i) }))
    .filter(g => g.items.length)
}

/**
 * 当前路由该高亮哪个菜单项: 详情页/子页落到所属列表。
 * 不在菜单里的页面(含 0.7.0 P2-b 下线的资产 / 技能 / 通知)原样返回, 不高亮任何项
 */
export function activeMenuPath(path) {
  const p = String(path || '')
  const prefixes = ['/admin/projects', '/admin/requirement-docs', '/admin/knowledge', '/admin/okr', '/admin/ideas', '/admin/team/members', '/admin/conversations', '/admin/assets']
  // 0.8.9 OKR 目标 / 0.8.10 我的本周 / 0.8.11 我的 OKR / 历史周 OKR 是独立菜单项, 先于 /admin/okr 前缀匹配
  for (const own of ['/admin/okr/goals', '/admin/okr/week', '/admin/okr/weekly', '/admin/okr/tree', '/admin/okr/team-week', '/admin/okr/align']) {
    if (p === own || p.startsWith(own + '/')) return own
  }
  // /admin/okr 本身跳我的本周; 团队 / 历史 / 个人页属于旧周 OKR
  if (p === '/admin/okr') return '/admin/okr/week'
  if (p.startsWith('/admin/okr/')) return '/admin/okr/weekly'
  for (const pre of prefixes) {
    if (p.startsWith(pre + '/')) return pre
  }
  return p
}
