// 0.7.0 P2-b 模块下线(需求第八节): 只隐藏入口, 后端接口与数据全部保留(不删表、不删接口、不删页面文件)。
// 直连旧地址不 404, 落到 RetiredModule.vue 提示「本模块已并入 XX」并给去处;
// legacy=true 的模块在提示页上多一个「仍要查看历史数据」(?legacy=1 打开旧页面, 页顶带横幅)。
//
//   想法 Ideas      —— 导航最终形态里保留「创意中心」(/admin/ideas), 不在这里(见 docs/UI-MAP.md 的说明)
//   资产 Assets     → 知识库        /admin/assets、/admin/assets/:slug
//   技能 Skills     → 知识库        /admin/skills
//   派工 Dispatch   → 功能          /admin/dispatch(原先没有独立页, 入口在项目规划的「派工」「机器人」按钮, 一并摘掉)
//   通知 Notifications → 顶栏铃铛    /admin/notifications(铃铛保留, 站内通知照常; 铃铛里的「查看全部」带 ?legacy=1 打开完整列表)
//   工时 Timesheets —— 不走提示页: 菜单摘掉, /admin/timesheets 仍可直达, 页顶提示「工时已并入功能, 此处仅查看历史」

export const RETIRED_MODULES = {
  assets: { name: 'common.asset_library', into: 'common.knowledge_base', to: '/admin/knowledge', legacy: true },
  skills: { name: 'common.skills_2', into: 'common.knowledge_base', to: '/admin/knowledge', legacy: true },
  dispatch: { name: 'retired.dispatch', into: 'nav.functions', to: '/admin/tasks', legacy: false },
  notifications: { name: 'notifications.notifications', into: 'retired.bell', to: null, legacy: true }
}

/** 下线入口的总开关: 派工 / 机器人按钮、项目详情的资产栏目、功能详情里的「可能用得上的资产」 */
export const HIDDEN_ENTRIES = { dispatch: true, assets: true }

/** ?legacy=1 才打开旧页面 */
export const wantsLegacy = query => String(query?.legacy ?? '') === '1'

/** 铃铛「查看全部」的去处: 完整通知列表(旧页面), 不是提示页 */
export const NOTIFICATIONS_FULL_LIST = { path: '/admin/notifications', query: { legacy: '1' } }
