# UI 地图（0.7.0 P2-b 起；0.7.1 工时放回菜单；0.8.0 加文档中心；0.8.10 OKR 切到我的本周；0.8.19 OKR 收成一级「目标管理」）

后台导航的最终形态，以及下线模块的去处。菜单数据只有一份：`frontend/src/views/admin/navMenu.js`。桌面侧栏和手机抽屉都从它渲染。
菜单项集合由 `frontend/test/views/nav-menu.test.js` 断言，改菜单要同时改那里和本文。

## 导航最终形态

```
我的工作台                       /admin/workbench
目标管理（0.8.19，从项目交付整体挪出，可见性不变；okr 模块关了整组不显示）
  ├ 我的本周（0.8.10）           /admin/okr/week           okr 模块开着就全员可见（周时间规划；/okr、/admin/okr 都落到这里；0.8.11 加实际 h / 偏差、计划外工时）
  ├ 我的 OKR（0.8.11）           /admin/okr/tree           okr 模块开着就全员可见（年 → 季 → 月 → 周树，达成率系统算；KR「明细」抽屉：功能 · 工时 · 周规划）
  ├ 目标（0.8.9，原「OKR 目标」） /admin/okr/goals         okr 模块开着就全员可见（年 / 季 / 月目标 + 团队确认）
  ├ 团队（0.8.13）               /admin/okr/team-week      ADMIN / MANAGER / TEAM_LEAD / okr.score.manager（只负责项目的工程师从「我的本周」进）
  ├ 对齐（0.8.15）               /admin/okr/align          okr 模块开着就全员可见
  ├ 历史周 OKR（2026 及以前）   /admin/okr/weekly         仅 ADMIN，且 okr 模块开着（原「周 OKR」；2026 年及以前只读，2027 起的周跳我的本周）
  └ 使用说明（0.8.19）           /admin/docs/okr-guide     okr 模块开着就全员可见（与文档中心「OKR 使用说明」同一页）
项目交付
  ├ 创意中心                     /admin/ideas              idea.view
  ├ 需求文档                     /admin/requirement-docs   project.view
  ├ 项目管理                     /admin/projects           project.view
  ├ 功能                         /admin/tasks              project.view（工程师兜底可见）
  ├ 工时                         /admin/timesheets         timesheet.view（0.7.1 放回）
  ├ 工时审批（0.8.5）            /admin/timesheet-approvals timesheet.approve
  ├ 客户                         /admin/customers          customer.view
  ├ 知识库                       /admin/knowledge          knowledge.view
  └ 开发上手                     /admin/onboarding         全员
文档中心（0.8.0）
  ├ 需求文档规范                 /admin/docs/reqdoc-spec   全员（上传需求文档弹窗顶部也链到这里；0.8.1 起含「交互要求怎么写」）
  └ OKR 使用说明（0.8.19）       /admin/docs/okr-guide     okr 模块开着就全员可见（正文 okrGuideContent.js，仓库副本 docs/OKR-使用说明.md）
设置
  ├ 工程师管理 / 能力矩阵        /admin/engineers、/admin/engineer-profiles   engineer.view
  ├ 用户管理                     /admin/users              user.view
  ├ 角色管理                     /admin/roles              role.manage
  ├ 团队管理                     /admin/teams              team.manage
  ├ 角色权限                     /admin/role-permissions   rolePermission.manage
  └ 系统设置                     /admin/settings           system.manage
```

没有可见项的分组整组不显示。例如没有设置类权限的工程师看到「我的工作台」「目标管理」「项目交付」「文档中心」。

「OKR 设置」（周期 / 价值口径 / 计划上限 / 免提交名单）是系统设置里的「OKR」标签页（`/admin/settings?tab=okr`，仅 ADMIN），没有独立路由，所以不进「目标管理」菜单；使用说明「我该去哪」里指路到 设置 → 系统设置 → OKR，管理员可直接点过去。

## 下线模块（需求第八节）

下线只隐藏入口：后端接口和数据全部保留，没有删表、删接口或删页面文件。直连旧地址不会 404，会落到提示页 `views/admin/retired/RetiredModule.vue`。
配置在 `views/admin/retired/retiredModules.js`。

| 模块 | 旧地址 | 直连看到 | 去处 | 一并摘掉的入口 |
|---|---|---|---|---|
| 资产 Assets | `/admin/assets`、`/admin/assets/:slug` | 「资产库」已并入知识库 | 知识库 | 项目详情「资产」栏目、功能详情「可能用得上的资产」、经验页的资产库切换 |
| 技能 Skills | `/admin/skills` | 「技能库」已并入知识库 | 知识库 | （原本就不在菜单） |
| 派工 Dispatch | `/admin/dispatch` | 「派工」已并入功能 | 功能 | 项目规划的「机器人」「派工」按钮、运行记录上的「重新派工」 |
| 通知 Notifications | `/admin/notifications` | 「通知中心」已并入顶栏铃铛 | 顶栏铃铛 | 菜单项（顶栏铃铛保留，站内通知照常推送） |

- 有旧页面的模块（资产、技能、通知），提示页上多一个「仍要查看历史数据」，即 `?legacy=1`，打开旧页面并在页顶加横幅。在旧页面里跳同一模块的其他页时会自动带上 `legacy=1`（见 `router/index.js` 的 beforeEach）。
- 铃铛里的「查看全部」直接去完整通知列表（`/admin/notifications?legacy=1`）。
- 想法 Ideas：最终形态里保留了「创意中心」（`/admin/ideas`），所以这一轮没有隐藏它。要下线的话，在 `navMenu.js` 里删掉这一项，再在 `retiredModules.js` 加一条即可。

## 工时：两个入口并存（0.7.1）

- 0.7.0 按需求 6.4 把菜单「工时」摘掉了。0.7.1 放回到「项目交付」组的「功能」之后，因为大家要在里面看自己的报工。
- 工时页 `/admin/timesheets` 页顶是一句中性说明：「我的报工：按周查看自己填报的工时；单条工时也可以在功能详情里填」。页面功能完整，「报工」按钮按 `timesheet.create` 显示；看他人的工时、筛选、导出和审批都按原权限。
- 功能详情里的「实际工时」保留不动（`TaskDetailDialog`，写 `tasks.actual_hours`），列表页可勾选显示「实际工时」列。

## 不在菜单里、地址照常可用的页面

| 页面 | 地址 | 从哪进 |
|---|---|---|
| 项目总结（P2-b） | `/admin/projects/:id/summary?period=YYYY-MM` | 项目详情左栏「项目总结」 |
| 交付视图 | `/admin/delivery` | 项目详情「交付」栏目（同一组件） |
| 成员卡片 / 能力矩阵 | `/admin/team/members`、`/admin/team/skills` | 直达 |
| 经验库 / 会话 | `/admin/experience`、`/admin/conversations` | 我的工作台「全部会话」 |
| 个人中心、Agent、API Key、审计日志 | `/admin/profile` 等 | 右上角头像菜单 |
