## 0.8.22

### 功能验收材料改为可选；需求文档标「已上线」前必须已上传验收材料
- **起因**：老板 12-27「功能不需要强制上传验收材料才能标记验收，但是需求文档需要上传了验收材料，才能标记上线」。
- **功能（取消 0.8.21 的硬拦）**：功能转「已验收」不再看验收材料数。详情按钮、看板卡片、列表状态下拉、批量改状态、批量验收，0 份材料也能直接验收。前端也不再先拦。功能详情「验收材料」区的空态改成「可选：上传截图或视频留作验收证据」。列表里「生产完成」功能的灰字「待上传验收证据」去掉了，已验收功能的「历史验收」黄条也去掉了。MCP `verify_task` 的说明改成「验收材料可选（截图或视频）」。上传、查看、播放、删除、类型和大小限制、权限、列表「证据 N」、看板 📷 都照旧。错误码 8394 不再抛出，码保留不复用。
- **需求文档（新校验）**：把「进行中」标成「已上线」时，文档必须至少有 1 份验收材料，也就是验收区上传的签字件（kind=ACCEPTANCE，未删）。辅助附件不算。没有就返回 422 `DOC_ACCEPTANCE_FILE_REQUIRED`（错误码 8396，8395 已被 0.8.21 占用），提示「请先上传验收材料（验收清单签字件）再标记上线」，details 带 `{ accepted, hasAcceptanceFile: false, hint }`。撤回上线不校验。已经是「已上线」的老文档不受影响，改上线日期也不校验。已上线的文档不能删掉最后一份验收材料，要删先「撤回上线」，跟「已验收」同一套规则。查材料和改状态在同一个行锁事务里，跟删签字件互斥。文档详情接口和写接口的返回多带 `acceptanceFileCount`。
- **验收区收视频**：签字件白名单加 mp4 / mov / webm，单个不超过 200MB，按文件头校验，改了后缀的不收。pdf / docx / xlsx / jpg / png 不变，仍是 20MB。视频只能登录后下载（Bearer 或 30 分钟短票），点开在新窗口直接播放。下载接口 `/api/fde/attachments/:aid/download` 支持单段 Range（206 / 越界 416），拖进度条不用整段重下。辅助附件区不收视频。
- **前端**：没有验收材料时点「标记已上线」，不弹日期窗，在按钮下方出黄色引导条「还没有验收材料，请先在下方验收区上传签字件」，带「去上传」和关闭；页面同时滚到「验收」区并高亮 2.4 秒。传上材料后引导条自动收起，再点就照旧弹日期窗。如果后端 422 兜底（比如别人刚删了签字件），也走同样的引导。「验收」区空态改成「把签好字的验收清单（或验收截图/视频）传上来，作为这份需求文档的验收材料，上传后才能标记上线」，手机上也显示。
- **文档**：需求文档规范页（/admin/docs/reqdoc-spec）「一句话结论」下面加了一行「标上线前需已上传验收材料…」；docs/需求-OKR-2027-v2.md 的需求文档说明同步。
- **测试**：后端 1521 条（1513 通过，8 条跳过），新增 7 条（reqdoc-launch-acceptance 集成 5 条 + 纯逻辑 2 条）。task-acceptance ④ 改成「0 材料也能 VERIFIED → 200」，四条路径都覆盖。0.8.21 给 3 个老用例补的验收材料已撤掉，回到 0 材料直接验收。reqdoc-exec 标上线前先补一份签字件。前端 927 条，新增 11 条。

## 0.8.21

### 功能验收材料：截图 / 录屏作为验收证据，标「已验收」前必须有 1 份
- **起因**：老板 12-27「FDE 的需求文档功能，需要上传验收材料，单独分出来，可以图片，可以是视频，需要能够保留验收的证据」。之前需求文档有验收清单和签字件（0.8.7），功能这一级没有任何证据，标已验收时留不下图和视频。
- **功能详情「验收材料」区**（紧跟验收标准，单独一块）：标题带数量，旁边是「上传」，可以一次选多个（相册 / 相机 / 录屏都能选）。图片显示缩略图，点开看大图，可以左右切换；视频显示带 ▶ 的封面卡，下面是大小和时长，点开播放，能拖进度条。每张右上角「×」删除，删除前会二次确认「删除后不可恢复」。上传有进度条，传不上去的逐条写明原因（类型不对 / 太大 / 已经传过 / 满了）。
- **规则**：图片收 jpg / jpeg / png / webp / gif，单个不超过 10MB；视频收 mp4 / mov / webm，单个不超过 200MB。扩展名和文件内容要对得上，改了后缀的 exe 传不进来。一次最多 10 个，每个功能最多 30 个。同一个文件（内容完全相同）不能重复传。功能负责人、项目负责人、经理、管理员能上传，其他成员只能看；删除只限上传人、项目负责人、管理员。
- **验收硬校验**：把功能改成「已验收」时（详情按钮、看板卡片、列表状态下拉、批量改状态、批量验收都算），必须至少有 1 份验收材料，否则提示「请先上传验收材料（截图或视频）再标记验收通过」。已经是「已验收」的老功能不受影响，详情里显示黄条「这条功能是历史验收，没有留存验收材料」。已验收的功能不能删掉最后一份材料（要删先退回「生产完成」）。
- **列表 / 看板**：有材料的功能显示「证据 N」；生产完成但还没传的显示灰字「待上传验收证据」。看板卡片上有材料的显示 📷 和数量。
- **证据保留**：材料存在私有目录，只能登录后查看，不能通过公开地址直接打开。删除是软删，库里记录谁删的，文件保留，同时写审计日志。
- **测试**：后端 1514 条（1506 通过，8 条跳过），新增 16 条；走接口验收的 3 个老用例补了一份验收材料。另外修了 okr-backfill：12-28 进入 2026-W53 过渡周后，它会误跑已归档的周。前端 916 条，新增 18 条。

## 0.8.20

### 手机点按区补齐 + 验收清单打印页手机排版
- **起因**：老板 12-05「以后做这种依托平台的项目，最好都默认做 H5 适配，不然的话我在手机上没法用啊」；0.8.8 手机自查留下的不达标项（顶栏、0.7.x 功能清单、二次确认框、打印页）这次一并收掉。
- **点按区**（只在 ≤767px 生效，桌面 1440 截图逐像素不变，不改配色和文案）：
  - 全局顶栏：菜单、铃铛两个按钮命中区高 32 → 44（文字按钮没有底色，看着不变；顶栏仍是 60px）。
  - 确认框按钮（含「标记验收通过」的二次确认）：32 → 44 高，手机上所有确认框都跟着变。
  - 文档详情「评论本节」：22×22 → 44×44，标题行高不变；两个标题紧挨着时（如「二、目标」下面直接是「2.1」），手机上标题间距拉到 30px，保证两个命中区之间留 8px。
  - 功能清单：↑ / ↓ 26 → 44 高、间距 4 → 8；名称列在手机上放宽到 132px，功能名称单独一行，「评论 / 打开功能 →」在第二行，每个都是 44 高；「计划」胶囊和「补齐缺失的描述与验收」也改成 44 高。
  - 390×844 实测：顶栏 2 → 0、列表 2 → 0、详情 46 → 0（6 个功能的样本）、二次确认 2 → 0。命中区间距不足 8px 的按钮从 24 对降到 0。
- **验收清单打印页**：手机屏幕上（≤767px）8 列表格放进横向滚动框，表格按 900px 排版，「功能编号」等不再一个字一行，页面本身不横向溢出；打印（A4 横向）样式没动，仍是整张 8 列表格。0 功能文档照旧显示「（本需求文档尚未拆出功能）」。工具栏按钮在手机上不再被挤成两行。
- **没做（等老板定）**：已验收但还没标记上线的文档，详情里仍显示「已逾期 1 天」，口径没改。
- **测试**：后端 1498 条（1490 通过，8 条跳过），条数不变，打印页单测里补了滚动框和手机媒体查询的断言；前端 898 条，条数不变。

## 0.8.19

### 菜单收成一级「目标管理」+ 文档中心加「OKR 使用说明」
- **一级菜单「目标管理」**（老板 12-27）：原来挂在「项目交付」里的 6 个 OKR 项整体挪进新的一级分组，顺序为 我的本周 / 我的 OKR / 目标（原「OKR 目标」，组内简称）/ 团队 / 对齐 / 历史周 OKR / 使用说明。分组排在「我的工作台」之后、「项目交付」之前，默认展开；手机抽屉用同一份数据，自动跟着变。
  - 项目交付只剩 创意中心 / 需求文档 / 项目管理 / 功能 / 工时 / 工时审批 / 客户 / 知识库 / 开发上手，不再有任何 OKR 项。
  - **可见性一条没变**：我的本周 / 我的 OKR / 目标 / 对齐 okr 模块开着全员可见；团队给 ADMIN / MANAGER / TEAM_LEAD / 有 okr.score.manager 的人；历史周 OKR 仅 ADMIN。新单测把挪组前的可见条件原样抄下来，按 6 种角色 × 4 种权限 × okr 模块开关逐一对比。okr 模块关掉时整组不显示。
  - 图标沿用原来的；「使用说明」用新图标 Memo。旧地址（/admin/okr、/admin/okr/week、/tree、/goals、/team-week、/align、/weekly）全部照旧能开，高亮落到新分组里对应的项。
  - 「OKR 设置」（周期 / 价值口径）是系统设置里的「OKR」标签页（`/admin/settings?tab=okr`，仅 ADMIN），没有独立路由，所以没进菜单；使用说明的「我该去哪」里指路「设置 → 系统设置 → OKR」，管理员可以直接点过去。
- **OKR 使用说明**：新页面 `/admin/docs/okr-guide`，「文档中心 → OKR 使用说明」和「目标管理 → 使用说明」都指向它（okr 模块开着才显示）。
  - 写法仿需求文档规范：正文单独放在 `okrGuideContent.js`，页面只负责渲染。内容写给同事看，不写接口、错误码或组件名。
  - 页面顶部是一屏看完的「我该去哪」，下面六章：这是什么 / 员工每周做什么 / 主管做什么 / 时间点一张表（7 个时间点）/ 口径（常问）/ 常见问题（7 条）。
  - 顶部有「最后更新：2026-12-27 · 适用于 0.8.19+」和「打印 / 存 PDF」按钮（window.print；打印时隐藏侧栏、顶栏和目录）。375 宽度下时间点表改成卡片，不撑破页面。
  - 仓库副本 `docs/OKR-使用说明.md` 由 `okrGuideMarkdown()` 生成（`frontend/scripts/gen-okr-guide.mjs`），单测断言两者一致。时间点和字数口径也有单测，和后端规则常量对照。
- **测试**：前端 898 条（新增 okr-guide 9 条，nav-menu 10 → 12 条）；后端 1498 条（1490 通过，8 条跳过），未改动。
- **文档**：`docs/UI-MAP.md` 已更新导航最终形态。

## 0.8.18

### 收尾：修掉后端全量测试里 okr-v5 的偶发 500；需求文档补「交付记录」
- **现象**：后端全量测试并行跑时，okr-v5 的 `POST /krs/:id/complete`（旧周 OKR）偶发返回 500（code 9001），连带同文件后面两条失败；单跑这个文件 10/10 都过。0.8.16、0.8.17 各出现过一次。本版修完第一处后连跑时，又抓到 okr-v5 保存计划（`POST /plan`）的 500。
- **根因：两处 MySQL 死锁（REPEATABLE READ 的间隙锁），不是连接池或超时**。两处都在 InnoDB `LATEST DETECTED DEADLOCK` 里抓到了现场，也都能用两个连接固定时序稳定复现。
- **① KR 完成（completeKr）**：
  - 别的测试文件清理数据时执行 `DELETE FROM okr_key_results WHERE objective_id IN (...)`。表小或要删的行占比高时，MySQL 走全表扫描，REPEATABLE READ 下给扫到的每一行 KR 加 X 锁，包括 okr-v5 正在完成的那条。
  - 同一条 DELETE 删 KR 时还要做外键检查（`okr_updates.kr_id` ON DELETE SET NULL），会在 `okr_updates.kr_id` 索引尾部挂一个 S 间隙锁。
  - completeKr 的事务先 X 锁住自己的 KR，再往 `okr_updates` 插一条进展，插入正好落在那个间隙里。两边互等，InnoDB 回滚了 completeKr（Prisma P2034），接口返回 500。
  - 用两个连接固定时序可以稳定复现。改成 `deleteMany({ id: { in } })` 也同样死锁（60/90 行时照样全表扫描）；读已提交（READ COMMITTED）也不行。只有按主键逐条删才稳。
- **① 的修复**：新增 `src/lib/okrKrDelete.js` 的 `deleteKeyResultsById(db, ids)`，按主键逐条删 KR。主键等值删除只锁要删的那一行，不碰别人的 KR，等待环就不存在了。
  - 生产代码：周计划保存删 O（`okr.js` writePlan）、年 / 季 / 月目标保存删 KR（`okr27Goals.js` writeGoalSet）都改用它。线上表大时一般走索引、风险低，但新部署时表小，同样可能撞上「有人在删 O，同时另一人在点完成」。
  - 测试：`helpers.js` 新增 `deleteKrsOfObjectives(oids)`。32 个 OKR 集成测试文件和 2 个 bench 的清理都改用它，src / test 里不再有按 `objectiveId` 批量删 KR 的写法。
- **② 保存周计划（writePlan → replaceObjectiveProjects）**：
  - O 挂项目的关联是「先 `DELETE okr_objective_projects WHERE objective_id = ?`，再 INSERT」。新建的 O 还没有关联，又总在唯一索引尾部，REPEATABLE READ 下这条删除会在 supremum 上加 X 间隙锁。间隙锁彼此兼容，两个人同时保存就各持一把，随后各自往这个间隙插入，互等后其中一个被回滚（P2034），接口返回 500。周一大家集中交计划时线上同样可能撞上。
  - 修复：`writePlan` 的三个入口（`savePlan`、变更申请预演 `previewPlan`、批准套用 `approveChange`）的事务统一用 `PLAN_TX = { timeout: 20000, isolationLevel: 'ReadCommitted' }`。READ COMMITTED 下普通删除不加间隙锁。同一个 O 的并发保存仍由先更新 O 行拿到的行锁串行（后者的 DELETE 是当前读，最终只留后提交的那份），okr-v5「并发保存同一 O」用例照常通过。代码里已有同样理由的先例（d0ba86b 把变更申请的事务改成 READ COMMITTED）。
- **回归用例**：`okr-lock-regress.test.js`（测试年份 2998 W07）把两处现场时序都固定下来。删 KR 换回单条 `deleteMany IN`、或者 PLAN_TX 换回 REPEATABLE READ，对应用例都必挂 P2034；改后通过。两处都没有加重试。
- **顺手修的两个测试串扰**（只改断言，不涉及功能）：
  - visible-docs ⑤ 失败过一次（200 !== 199）。原因是 ADMIN 可见项目数拿去和接口返回之后才数的全库项目数硬比，中间别的测试文件建 / 删了项目。改成调用前后各数一次，接口值落在两次之间即可。
  - okr27-risk「免提交名单」数的是 E12 的全部通知，别的文件群发的提醒也会算进去（0.8.17、0.8.18 各失败过一次）。改成只数风险提醒自己的两种通知（OKR27_RISK / OKR27_RISK_SUMMARY）。
- **文档**：`docs/需求-OKR-2027-v2.md` 加「十一、交付记录」，包括 0.8.9 – 0.8.17 与 OKR-01～25 的版本映射、三条按设计保留的口径，以及尚未做的（无）。

## 0.8.17

### OKR 2.0 收尾：手机慢网首屏 ≤ 3 s + 价值口径月结快照
- **起因**：OKR-25 剩下的尾巴：0.8.16 慢 4G 首屏 5.0–6.5 s，主要耗在 element-plus 公共包（949 KB）。另外价值口径 B 的分母是项目累计工时，过去月份的价值会随之后补报的工时漂移。新增 migration `20270104000000_okr27_value_snapshots`：`okr27_periods` 加 `value_settled_at`，新表 `okr27_value_snapshots`，`(period_id, user_id)` 唯一，随期级联删除。
- **首屏分包（A）**：
  - element-plus 不再整包 `app.use`，改成 unplugin-vue-components 按需引入（样式也按需）。首屏用到的核心组件和 hooks / utils 归进 `vendor-ep`（`frontend/build/vitePerf.js` 里的 `isEpBase` 清单），其余跟着各页面分包。图标按名引入。
  - ElMessage / ElMessageBox 的语言改用 `provideGlobalConfig`。按需样式比 VI 覆盖晚加载，所以 `element-vi.css` 里的覆盖规则都加了 `html ` 前缀，保证仍然生效（表头 #faf9f7 等不变）。
  - 语言包改成按需动态加载（只拉当前语言）。index.html 里提前请求 `public/edition`，并由构建插件注入 modulepreload（当前语言 + AdminLayout + 首屏路由的依赖）。
  - 首屏三页的数据请求和页面代码并行预取（`router/prefetch.js`，接口层 15 s 内复用，每个接口只请求一次）。
  - Google Fonts 推迟到页面可用后 5 s 再加载；助手抽屉、周规划编辑 / 审计抽屉改成异步组件。
  - index.html 首屏引用的文件：
    - 改前：1849.9 KB，gzip 551.9 KB。其中 index 404.4 / 144.6、vendor-element 927.2 / 299.3、vendor-element.css 351.7 / 46.9。
    - 改后：677.0 KB，gzip 198.6 KB。其中 index 101.9 / 28.0、vendor-ep 273.8 / 91.5、vendor-ep.css 126.5 / 16.7、vendor-vue 161.2 / 59.3。
    - 全部 JS：改前 3812 KB / gzip 1266 KB，改后 3559 KB / gzip 1194 KB。
  - 实测：375 宽、冷缓存、3 次取中位数，「可用」= 页面关键元素出现，单位 ms：

    | 页面 | 慢 4G + CPU 4×：改前 → 改后 | Fast 4G：改前 → 改后 |
    | --- | --- | --- |
    | 我的本周 | 5286 → 2281 | 1381 → 632 |
    | OKR 树 | 6083 → 2369 | 1342 → 678 |
    | 团队 | 5295 → 2424 | 1389 → 704 |

    传输量从约 768 KB 降到 317–349 KB，控制台 0 报错。
  - 全站 375 走查：47 个路由 × ADMIN / 工程师两个身份，加上英文和暗色（系统深色偏好）各 7 页，共 108 次。没有白屏，没有横向溢出，也没有新的控制台报错（工程师打开团队页的 403 是原有的权限提示）。
- **价值月结快照（B）**：
  - 月结时（次月 5 日 02:00，`okr27KrSettleTick`）在标记期已结算之前，给这个月有工时的人和当年有个人目标的人每人落一行快照。三种口径（A / B / C）都算并存在 `detail.results` 里，同时冻结分子分母（日费率、项目预算、项目累计工时）。`method` 记结算时的口径，期上写 `value_settled_at`。快照失败只记日志，不挡 KR 结算。
  - 季 / 年只冻结 KR 价值，合计始终由各月拼出来。
  - 读取规则：
    - 已结算的整月直接读快照；当时没有数据的人记 0，同样锁定。
    - 已结算月里的一部分（比如跨月的周）按快照的口径和分母算，只计快照写入前录入的工时。
    - 未结算的月按当前口径实时算。
    - 年 / 季 / 跨月周的合计由这三部分拼成：工时相加，项目和功能去重，带 `lockedParts`。已结算期的 KR 也读快照。
  - 切换口径只影响未结算的月。设置页的二次确认文案改成「重算未结算月份的价值数字（已结算的月份保持快照不变）」。
  - 页面：已结算月的价值旁边有锁，悬停显示「按 B 口径 · 02-05 快照」。含已结算月的合计显示淡色锁，悬停列出读快照的月。悬停公式按段列出，每段注明快照还是实时。
  - 设置页「价值口径」下新增「已结算月（价值已冻结）」列表，每行显示期、口径、人数、快照日。
  - ADMIN 可以对某个月「重算（写审计）」：`POST /value-settings/resettle { period }` 按当前口径和当前工时覆盖快照（`source = RECALC`，记 `recalc_by`），写审计 `okr27.value.resettle`，记录前后合计。只能重算已结算的期，否则返回 409。
  - `GET /value-settings?year=` 多返回 `locks`。
- 新错误码：8450 VALUE_NOT_SETTLED（409）。8400–8449 已用完，从 8450 起顺延。
- 测试：
  - 后端：
    - 集成测试 okr27-value-settle（4）：2 人 1 项目、B 口径下 1 月结算。补报工时后 1 月不变、2 月从 20000 变成 13333.33；切到 A 后 1 月仍是 B 60000，2 月按 A 算成 200；快照表始终 2 行；重算后改按 A 口径，同时写审计。
    - lib okr27-value 加 5 条（切月、拼段）。
  - 前端：okr27-value-lock（6）、first-screen（15）、vite-perf（3）。

## 0.8.16

### OKR 2.0（P2）：价值折算 + 目标 / 规划模板 + 移动端打磨
- **起因**：`docs/需求-OKR-2027-v2.md` 的 OKR-23、OKR-24、OKR-25。本版之后 OKR 2.0（P0 + P1 + P2）全部交付。价值口径老板已定：默认 C（不出金额），A / B 可在设置里切换。新增 migration `20270103000000_okr27_value_templates`：`okr_templates` 加 `kind`（WEEKLY_OKR / YEAR_GOAL / WEEK_PLAN，默认 WEEKLY_OKR）、`is_public`、`role_tag`、`content_json`、`updated_at`，并加索引 `(kind, is_public)`。旧的周 OKR 模板不受影响，旧接口只查 `kind = WEEKLY_OKR`。
- **价值折算（OKR-23）**：
  - 三种口径：
    - A 工时成本 = 工时 × 工程师日费率 ÷ 8；
    - B 项目预算按功能工时分摊 = 预算 × 本人在这个项目的工时 ÷ 项目总工时；
    - C 不折算金额，只出项目数 + 验收功能数 + 工时（默认）。
  - 只统计已提交 / 已通过的工时。KR 归属沿用 OKR-12 的规则。
  - 口径存在 app_settings `okr27.valueMethod`，不存价值结果，每次请求实时算。
  - `GET /value-settings`、`PUT /value-settings { method }`：只有 ADMIN 能改。切换后马上对当年全员重算一遍校验，记录人数和用时（`okr27.valueRecalc`），并写审计 `okr27.value.method`。
  - `GET /value?scope=person&userId=&year=`：返回合计、12 个月、按项目、按 KR（季 / 年 KR 取子 KR 的并集）。`GET /value?scope=team&userIds=&week=|month=|period=`：一次最多 300 人。
  - 只有本人、主管（评分范围）和 ADMIN 能看。单人查别人返回 403（8447）；团队查询里看不了的人不返回价值字段，只计入 `hidden`。
  - 没有日费率（A）或预算（B）时金额为空，标出缺什么（`missing`）。B 口径下部分项目缺预算时，只算有预算的部分，并标记 `partial`。
  - 页面：
    - 「系统设置 → OKR 周期」卡片里加「价值口径」A / B / C 单选。保存前二次确认「切换口径会重算 2027 年全部价值数字」，完成后提示「重算完成：N 人 · 用时 x 秒」。
    - OKR 树顶部显示年度 / 本月交付价值，每条 KR 行有价值；团队页加「交付价值」列（手机卡片里也有）。
    - 悬停显示折算公式。缺费率 / 预算显示「—」，提示「该项目缺少费率/预算」。
  - 性能：500 人重算 A 7.04 s / B 7.00 s / C 6.90 s，0 错误；50 人团队列 29–30 ms。
- **目标 / 规划模板（OKR-24）**：
  - 接口：`GET/POST /templates?kind=YEAR_GOAL|WEEK_PLAN`、`GET/PUT/DELETE /templates/:id`。
  - 模板来源：
    - 内置：FDE / 产品 / 销售三套年度目标，加一套周规划固定事务（周例会 2h、写周报 1h）；
    - 公共：ADMIN 维护；
    - 我的：本人维护。
  - 权限：
    - 员工建公共模板、改 / 删别人或公共模板、改内置模板，都返回 403（8448）；
    - 看别人的私有模板返回 404（8449）；
    - 内容不合法返回 422（8449）。
  - 页面：「OKR 目标 → 年度」抽屉和周规划编辑器里有「套用模板」：先预览，点「套用」后追加到草稿，不覆盖已有内容，提示「已追加 N 条」。
    - 年度模板会替换掉空白的占位 O；超过 3 个 O 时提示，提交时照常校验。
    - 周模板跳过分类和产出都相同的重复条目。
    - 也可以「存为模板」（ADMIN 可勾「公共」），可以重命名 / 删除。
- **移动端 375–430px（OKR-25）**：
  - 周规划编辑器在手机上改成卡片列表，点卡片从底部弹出面板：快捷工时 1 / 2 / 4 / 8h、挂 KR、未归属原因、状态、产出、上移 / 下移 / 删除。
  - 「我的本周」的提交 / 修改按钮固定在底部，底部显示可用工时上限。
  - 「我的本周」、OKR 树、团队页在 375 宽度下没有横向滚动。
  - 实测 375 完整流程：复制上周 → 改 3 条（工时 + 挂 KR）→ 套用模板 → 提交。每一步 `scrollWidth` 都没超出屏幕宽度，没有控制台报错。
  - 首屏（生产包，gzip，375，冷缓存，3 次取中位数）：
    - Fast 4G（60 ms / 9 Mbps）：我的本周 FCP 1.32 s / 可交互 1.88 s；树 1.25 / 1.36 s；团队 1.31 / 1.88 s。
    - 慢 4G + CPU 4×（150 ms / 1.6 Mbps）：5.0–6.5 s，主要耗在 element-plus 公共包（949 KB，压缩前）。
- 新错误码：8447 VALUE_FORBIDDEN、8448 TEMPLATE_FORBIDDEN、8449 TEMPLATE_INVALID（422）/ TEMPLATE_NOT_FOUND（404）。
- 测试：
  - 后端：
    - 集成测试 okr27-value（4）、okr27-templates（4）；
    - lib okr27-value（5）；
    - 性能脚本 `test/bench/okr27-value.bench.mjs`（手动跑）。
  - 前端：okr27-p2（21）。

## 0.8.15

### OKR 2.0（P1-b）：风险提醒 + 对齐视图 + 导出
- **起因**：`docs/需求-OKR-2027-v2.md` 的 OKR-20、OKR-21、OKR-22。OKR-23~25 不在本版（0.8.16 / P2）。新增 migration `20270102000000_okr27_risk_align`：`okr_objectives` 加 `level`（PERSONAL / DEPT / COMPANY，默认 PERSONAL）和 `team_id`，新表 `okr27_alignments`、`okr27_risk_pushes`。
- **风险提醒（OKR-20）**：
  - 每天 09:00 扫描（cron 每 10 分钟看一次，当天 09:00 后第一次跑）。4 条规则：
    ① 月度 KR 落后：当月第 2 周起，KR 达成 < 时间进度 − 20 个百分点（红）；
    ② 本周时间规划未提交：周一 18:00 起（红）；
    ③ 上周计划外工时 > 实际工时 30%（黄；已结算取快照）；
    ④ 当月没有月度 KR：每月 1 日起（黄）。
  - 命中推本人（`OKR27_RISK`），并给主管推一条汇总（`OKR27_RISK_SUMMARY`）；同一人同一规则每天最多一次（`okr27_risk_pushes` 唯一键）。处理掉后下次扫描不再出现。免提交名单的人不扫不推。
  - `GET /risk?asOf=` 我的风险；`GET /team/risk?team=&asOf=` 团队风险，按规则分组（主管 = 评分范围，ADMIN 全部）；`POST /admin/risk-tick` 手动扫一次（ADMIN）。
  - 页面：「我的本周」顶部红 / 黄条 +「去处理」（跳 OKR 树 / 对应周 / 月度目标）；「团队」页周选择器旁「风险 N」，点开抽屉按规则分组，点人进他的本周；主管汇总通知链接带 `?risk=1` 自动打开。
  - 性能：500 人扫描 0.48 s；扫描 + 推送 3.21 s（推 592 条 + 汇总 2 条）；同日重跑 1.06 s、推 0 条。
- **对齐视图（OKR-21）**：
  - ADMIN 建公司 O，部门负责人（teams.leaderId）建部门 O（可挂到公司 O）：`GET/POST /align-goals`、`PUT/DELETE /align-goals/:id`（有下级对齐时删除返回 409）。
  - 员工在「OKR 目标 → 年度」每个 O 卡片里选「对齐到」，没选时提示「不对齐的 O 不出现在对齐视图里」：`PUT /goals/:id/alignment`，只能指向当年的公司 / 部门 O，否则 422（8441）。
  - `GET /align?year=`：公司 → 部门 → 个人树，每个节点达成 % 和投入工时。个人 = 他这个年度 O 的系统达成 + 挂在这个 O（含季 / 月 KR）上的工时（每条工时只算一次）；部门 / 公司工时 = 子节点之和，达成 = 子节点简单平均。看不了的人（0.8.13 团队权限）只显示「1 人」，不能点，但数字仍计入上级。
  - 新页面「OKR → 对齐」（菜单 + 我的本周 / 树 / 团队页链接）。
- **导出（OKR-22）**：
  - `GET /export?scope=personal-year|team-month|week-plan&format=xlsx|docx`，权限同团队页；文件名如「OKR2027-张三-年度-20270131.xlsx」。
  - 个人年度：年度达成 / 目标与 KR / 每周计划 vs 实际 / 每周条目明细；超过 5000 行按月拆成多个工作表（响应头 `X-Okr-Export-Split`，页面提示）。团队月度：人员汇总 / 人 × 月度 KR。周规划明细：汇总 / 条目 / 计划外。
  - 没权限导出别人返回 403「无权导出该成员」（8445）。
  - 页面：「我的本周」（周规划明细 / 个人年度）、「我的 OKR」（个人年度）、「团队」（团队月度）右上「导出」。
  - 性能：50 人团队月度导出 xlsx 0.09 s、docx 0.06 s。
- **修复**：项目编号生成按字符串取最大序号，同一年过 9999 后一直生成已存在的 `PRJ-年-10000`，建项目报 1004「项目编号已存在」。改为按数字取最大。
- 新错误码：8441 ALIGN_INVALID、8442 ALIGN_FORBIDDEN、8443 ALIGN_GOAL_INVALID、8444 ALIGN_IN_USE、8445 EXPORT_FORBIDDEN、8446 EXPORT_INVALID。新通知类型（必看）：OKR27_RISK / OKR27_RISK_SUMMARY。
- 测试：
  - 后端：集成测试 okr27-risk（7）、okr27-align（5）、okr27-export（6）；lib okr27-p1b（12）、project-code（2）；性能脚本 `test/bench/okr27-p1b.bench.mjs`（手动跑）。
  - 前端：okr27-p1b（21），nav-menu +1。

## 0.8.14

### OKR 2.0（P1-a）：KR 备注 / 主管复核 + 规划修改留痕 + 周结算卡
- **起因**：`docs/需求-OKR-2027-v2.md` 的 OKR-17、OKR-18、OKR-19。OKR-20~25 不在本版。新增 migration `20270101000000_okr27_review_notes`（三张新表，不改旧表）。
- **KR 备注 / 主管复核（OKR-17）**：
  - 新表 `okr27_kr_notes`（每人每 KR 每周期一条，≤500 字，清空即删除）和 `okr27_kr_reviews`（只增不改，存系统值 `auto_progress`、复核值 `reviewed_progress`、原因、复核人）。
  - `POST /krs/:id/note { periodId, content }` 只有 KR 负责人能写，别人 403（8436）。
  - `POST /krs/:id/review { periodId, reviewedProgress, reason }`：`reviewedProgress` 取 0–1，原因 10–500 字，否则 422（8435）；权限 = managerScoreScope 覆盖 KR 负责人（ADMIN 全部，含自己），员工 403。
  - 复核后 KR 达成率取最新复核值，系统值保留（`systemProgress`）；月 → 季 → 年、O、周期按复核值重算。结算快照仍存系统值，`detail.reviewed` 标记。
  - 复核写审计 `okr27.kr.review`，并给 KR 负责人发必看通知 `OKR27_KR_REVIEWED`。`GET /krs/:id/reviews` 查复核记录。
  - 页面：OKR 树的 KR 行有「写备注」（提示「已保存备注」）和「复核」按钮，按权限显示；复核过的 KR 显示「已复核 · 主管名」标签，悬停看原值和原因，系统值划线显示。复核弹窗显示系统值和计算明细，填「修正为 x%」和原因，提示「已修正，原值 62% 已留痕」。
- **规划修改留痕（OKR-18）**：
  - 已提交的规划仍可修改。每次保存逐字段对比（可用工时及原因、条目的计划工时 / 挂 KR / 预期产出 / 未归属原因、新增 / 删除条目），写入 `okr_plan_audit`（TIME_PLAN / TIME_ITEM，旧值 → 新值）。
  - 有改动时必须带修改原因 `changeReason`（4–200 字），否则 422（8438）。只改状态或顺序不算改动，不要求原因、也不留痕。
  - 已结算的周保存返回 409 PLAN_SETTLED。
  - `GET /time-plan/audit?week=&userId=` 修改记录：本人和主管能看，别人 403（8439）。
  - 页面：「修改」先弹窗列出本次改动（例如「功能 X 计划 8h → 12h」）并填原因；「修改记录」抽屉按时间线显示；已结算的周按钮置灰，写「本周已结算，不能修改」。
- **周结算卡（OKR-19）**：
  - `GET /week-settlement?week=&userId=`：功能（本周完成 / 验收，按已验收 / 待验收 / 验收打回分组）、需求文档（本周验收签回 / 上线）、工时（按项目、按 KR、未归属、计划外）。已结算的周取结算快照，之后补录或审批的工时不改这一周；工时合计和 OKR-11 实际工时一致。
  - `POST /week-settlement/note { week, content }` 补充说明 ≤500 字，存新表 `okr27_weekly_notes`；周还没开始返回 409（8440），只能写自己的。
  - 每周一 02:00 结算后，给提交过规划的人发通知「上周时间规划已结算」（`OKR27_PLAN_SETTLED`），未提交的不发。
  - 页面：「我的本周」看过去的周时顶部显示结算卡；「团队」页每行有「上周结算」，弹窗只读。
- 新错误码：8435 REVIEW_INVALID、8436 KR_FORBIDDEN、8437 NOTE_INVALID、8438 CHANGE_REASON_REQUIRED、8439 PLAN_AUDIT_FORBIDDEN、8440 WEEK_NOT_STARTED。新通知类型（必看）：OKR27_PLAN_SETTLED / OKR27_KR_REVIEWED。
- 测试：
  - 后端：集成测试 okr27-review（11），lib okr27-review（8）；okr27-timeplan 的 `can` 断言加上 `settled` / `changeNeedsReason` / `audit`，已提交后再保存带上修改原因。
  - 前端：okr27-review（14）。

## 0.8.13

### OKR 2.0（P0-b2）：复制上周未完成项 / 下周建议 + 团队向下看 + 年度自动锁定
- **起因**：`docs/需求-OKR-2027-v2.md` 的 OKR-10、OKR-15 和 §5.1 年度自动锁定。原计划叫 0.8.12，因 0.8.12 已被 W53 热修占用，顺延为 0.8.13。P1（OKR-17~22）不在本版。无 migration。
- **复制上周未完成项（OKR-10）**：
  - `POST /time-plan/copy-last { week, items? }` 只计算、不写库。带入条件：上周条目状态不是「已完成」，且功能不是 DONE / VERIFIED（也没删除）；不挂功能的条目按状态判断。
  - 计划工时 = max(1, 上周计划 − 上周实际)，按 0.5h 取整，最多 40h；上周已结算的取结算快照。
  - 原 KR 不覆盖本周（跨月）时清空 krId，标 `needsKr`，行上提示「请重新挂 KR」。
  - 本周已有的同一功能 / 文档跳过，返回 `skipped`，提示「已跳过 N 条重复」。去重对照请求里的表单条目，没传时对照已保存的规划。
  - 上周没有规划时，按钮置灰并提示「上周没有时间规划」。
  - 带入的条目记 `carriedFromItemId`（存在条目上），保存时一起写入。
  - 页面：编辑抽屉里的「复制上周未完成项」按钮打开弹窗，默认全选、可取消勾选，每条显示「上周计划 − 实际 → 本周」，底部合计小时，点「带入」。「我的本周」空状态也有同一个按钮。
- **下周建议**：
  - `GET /time-plan/suggestions?week=` 有四个来源：① 上周计划外工时对应的功能；② 我负责的、两周内到期的功能（planned_end_at ≤ 本周日 + 14）；③ 我负责的需求文档（已批准、未上线）里，本周还没人规划的功能；④ 已存的「加入下周规划」建议。
  - 已在我本周规划里的不再出现。
  - 编辑抽屉里新增「下周建议」栏，每行一个「+」。
- **团队向下看（OKR-15）**：
  - `GET /team/week?week=&team=&project=&onlyUnsubmitted=&unplannedOver=` 每人一行：规划状态（未提交 / 已提交 / 迟交）· 计划 h · 实际 h · 计划外占比 · 完成 · 验收 · 月度 KR 平均达成。
  - 数字和个人页「我的本周」用同一套函数计算，测试里逐项比对。
  - 权限：ADMIN 看全部；MANAGER 看本团队（managerScoreScope），选别的团队返回 403；项目负责人只看自己项目上的条目和工时（PROJECT 模式），点进个人页也只给这些项目的数据；其他人 403（8432），页面显示「你没有查看该团队的权限」。
  - `POST /team/remind { week, userId }` 催交：发必看通知 `OKR27_PLAN_REMIND`。同一人 1 小时内只能催一次，按审计流水判断，对方关了通知也算数；第二次返回 429（8433）「1 小时内已提醒过」。对方已提交返回 409（8434），过去的周返回 409。
  - 页面「OKR → 团队」（`/admin/okr/team-week`）：
    - 周选择器、筛选（团队 / 项目 / 只看未提交 / 计划外超 30%）、汇总数字，桌面表格，手机卡片。
    - 点行进这个人的「我的本周」（只读），「我的 OKR」链接进 OKR 树（只读）。
    - 「确认年度目标」「代填年度目标」「催交」按权限显示。
    - 菜单只对 ADMIN / MANAGER / TEAM_LEAD / 有主管评分权限的人显示；「我的本周」右上角对有权限的人显示「团队 →」。
- **年度自动锁定（§5.1）**：
  - 每天 02:00（上海）cron 扫描 SUBMITTED / CONFIRMED 的年度目标。过了 `okr27.yearLockDate`（app_settings，默认 01-15，24:00 起算），或主管确认满 7 天，就置为 LOCKED。
  - 锁定时写修改记录「已锁定(系统：…)」和审计 `okr27.goals.autolock`，并通知本人。锁定前 3 天给本人和主管各发一次提醒。
  - 锁定后保存返回 409（8405），改动走 `/plan/changes`。
  - `yearLockDate` 填 1–6 月表示当年，7–12 月表示提前锁下一年（例如 2026-12-26 = 提前锁 2027 年）。
  - `GET /year-lock?year=` 查看规则，`POST /admin/year-lock-tick`（仅 ADMIN）手动跑一次。
  - OKR 目标页的年度视图显示「将于 … 自动锁定」提示条。
- **主管代填（Q6）**：主管可以替本团队员工新建并提交年度目标，操作人 = 主管（submitted_by / operator / 修改记录），员工收到「代填了你的年度目标」通知 `OKR27_GOAL_PROXY`。目标页看别人时，新建按钮显示「代填年度目标」并带提示条。
- 新错误码：8432 TEAM_FORBIDDEN、8433 REMIND_TOO_SOON、8434 REMIND_NOT_NEEDED。新通知类型（必看）：OKR27_GOAL_PROXY / OKR27_GOAL_LOCK_SOON / OKR27_GOAL_LOCKED / OKR27_PLAN_REMIND。
- 测试：
  - 后端：集成测试 okr27-carry（5）、okr27-team（4）、okr27-yearlock（5），lib okr27-carry-lock-rules（6）；okr27-timeplan ① 的 `can` 断言加上 `teamView`。
  - 前端：okr27-team（17）；nav-menu 加上团队菜单。

## 0.8.12

### 热修（原计划叫 0.8.10a）：2026-W53（12-28 ~ 01-03）恢复按旧的周 OKR 可写
- **起因**：0.8.10 上线后对照需求 §5.5 发现的漏洞。§5.5 规定 2026-W53 属于 2026 年，按旧的周 OKR 处理。0.8.10 却把这一周一起归档了：旧周 OKR 写接口返回 409，新体系的时间规划又返回 422（2026 年没有 WEEK 周期），员工 12-28 这周无处可交。
- **切换改成三态**（`okr27PlanRules.weeklySwitchState`）：
  - 整周都在 `okr27.startDate` 之前（周日早于起始日，如 2026-W52）→ `ARCHIVED`，写接口 409，文案不变「2026 年及以前的周 OKR 已归档，只读」。
  - 周一不早于起始日（2027-W01 起）→ `RETIRED`，写接口 410，不变。
  - 跨过起始日的那一周（2026-W53）→ 不拦截。`/plan`、`/plan/submit`、KR 进展、自评、主管评分、按分结周都照旧规则可用，迟交仍按周一 24:00 算；页面没有灰条；周一的「周 OKR 未提交」提醒照常发。
- **新体系时间规划**：2026-W53 仍返回 422 `PLAN_NOT_AVAILABLE`。文案改为「2026-W53 属于 2026 年，仍按旧的周 OKR 填写和提交」，不再说「已归档只读」，并带上 `data.bridge=true`。「我的本周」错误条里的「历史周 OKR」链接现在带上这一周（`?week=`）。
- 工时归属不变：01-01 至 01-03 的工时按 work_date 计入 2027 年 1 月的 KR。
- 需求文档 OKR-16 一行按 §5.5 同步修正。
- 原定 0.8.12 的内容（复制上周 / 下周建议、团队向下看、OKR-17~22）顺延到 0.8.13。
- 测试：lib `okr27-plan-rules` 的切换用例改为三态（含起始日正好落在周日 / 周一的边界）；集成 `okr27-switch` 新增 ⑤（W53 保存 / 提交 / 评分 / 按分结周）和 ⑥（时间规划 W53 422、W52 已归档、2027-W01 200），② 改测 W50 / W52。

## 0.8.11

### OKR 2.0（P0-b1）：工时自动匹配 + 自动达成计算与月结 + 我的 OKR 树
- **起因**：`docs/需求-OKR-2027-v2.md` 的 OKR-11 / 12 / 14。复制上周 / 下周建议（OKR-10）、团队向下看（OKR-15）、OKR-17~22 留给 0.8.12。
- **数据**：migration `20261231000000_okr27_actuals_settle`
  - `tasks.verified_at`（加索引）：进入 VERIFIED 时写当前时间，离开时清空（批量改状态 / PUT / 批量验收 / 改状态接口 4 处）；存量 VERIFIED 按最近一次 verified 动态回填，没有动态的用 updated_at。
  - `okr27_kr_snapshots`：月 / 季 / 年结算快照，唯一键 (kr_id, period_id, kind)，存 value / target / progress 和 detail（参与计算的工时 id、功能 id、公式、子 KR）。
  - `okr27_plan_suggestions`：计划外工时「加入下周规划」的建议，唯一键 (user_id, period_id, target_key)。
- **工时匹配（OKR-11）**：
  - 统计范围：本人、work_date 落在本周、SUBMITTED / APPROVED、未删除；草稿和驳回不计。
  - 匹配顺序：① 工时的 task_id = 功能条目；② 工时所属功能的需求文档 = 文档条目（该功能没被别的条目单独认领）；③ 事务类按 work_category。每条工时只匹配一次，剩下的算计划外。
  - 每条给出 计划 h / 实际 h / 偏差 / 执行率 / 状态（自动状态的条目有工时就变「进行中」）。
  - `GET /time-plan/actuals` 返回 `{ items, unplanned:{hours, rows}, total, check }`，按整数分求和，计划内 + 计划外 = 合计，误差 0。
  - `POST /time-plan/suggestions`、`DELETE /time-plan/suggestions/:id`：计划外工时存为下周建议（幂等），下周的编辑抽屉里可一键加入。
  - 周结：每小时 cron，周一 02:00（上海）后给上周规划写 settle_snapshot 并置 SETTLED，之后补录的工时不改快照；没提交的草稿规划也结算，标「未提交」，工时全算计划外。
- **自动计算（OKR-12）**：
  - AUTO_HOURS = min(1, 关联工时 ÷ 目标)；结算时只算 APPROVED，结算前显示「含待审 xh」。
  - AUTO_FEATURES = min(1, 期内验收通过 ÷ 目标)：VERIFIED 且 verified_at 落在期内，或所属需求文档 accepted_at 落在期内；只算负责人是本人的功能。
  - MILESTONE / BINARY / PERCENT / NUMBER 沿用 krProgress。
  - 上卷：季 = Σ 月度子 KR × 拆解权重，年 = Σ 季度子 KR × 拆解权重；O = Σ KR × 权重，个人 = Σ O × 权重。
  - 时间进度 = 已过工作日 ÷ 总工作日（`okr27.workdays` 配置）；达成 ≥ 时间进度绿，落后 0–20 个百分点黄，> 20 红。
  - 月结：次月 5 日 02:00 给月 / 季 / 年周期每条 KR 写快照并置 SETTLED，结算后数字固定，界面显示锁标「1 月已结算」。
  - `GET /krs/:id/breakdown`：功能、工时（按周）、关联的周规划条目。
- **我的 OKR 树（OKR-14）**：
  - 菜单「项目交付 → 我的 OKR」（`/admin/okr/tree`）：年 → 季 → 月 → 周四层，默认展开当年 / 当季 / 当月。每层 O / KR 有进度条和「时间已过 x%」，落后时变黄 / 红。
  - KR「明细」抽屉分 3 个页签：功能 / 工时 / 周规划，每行可点进对应页面。
  - 年度目标未确认时显示黄条「年度目标待主管确认」。
  - `GET /tree?year=&userId=`：本人或有权查看的主管可用。
- **我的本周**：新增实际 h / 偏差列，偏差超 +30% 橙色，过了周三还没有工时的显示灰色「未开工」；新增「计划外工时 xh」行，可展开明细并「加入下周规划」；右上角显示「工时更新于 HH:mm」。顶部「完成 / 验收」改用真实数字。
- **定时任务**：每小时一次 `okr27Settle`：周结 → KR 结算 → 写回 KR 自动值。

## 0.8.10

### OKR 2.0（P0-a2）：周时间规划 + 我的本周 + 新旧切换
- **起因**：`docs/需求-OKR-2027-v2.md` P0-a 的后一半，含 OKR-06 / 07 / 08 / 09 / 13 / 16。2027 年起不再写周 OKR，改为每周交一张时间规划：时间花在哪些功能 / 需求文档上、各挂哪条月度或季度 KR。复制上周（OKR-10）、工时完整匹配（OKR-11）、自动计算与月结（OKR-12）、OKR 树（OKR-14）、团队向下看（OKR-15）留给 0.8.11（P0-b）。
- **老板口径**：Q2 **提交即生效，不要主管确认**；Q3 未归属**只提示，不拦截**（要写 4–100 字说明，提交前二次确认）。
- **数据**：migration `20261230000000_okr27_time_plans`，新建三张表：
  - `okr27_time_plans`：唯一键 (user_id, period_id)。字段有可用工时、可用工时原因（类型 + 文字）、状态 DRAFT / SUBMITTED / IN_PROGRESS / SETTLED、submitted_at、late_submit。
  - `okr27_time_plan_items`：kind 为 TASK / REQ_DOC / CHORE，加计划工时、kr_id、未归属说明、预期产出、状态（AUTO / MANUAL）、排序。同一张规划里同一功能只能出现一次，靠 `live_task_id` 唯一约束保证，软删时清空。
  - `okr27_kr_links`：提交时写入。同一周期改挂另一条 KR 时，旧记录写 valid_to 关闭。
- **规则**：
  - 默认可用工时 = 工作日 × 8h，节假日 / 调休可在 app_settings `okr27.workdays` 里配。
  - 改可用工时要选原因：请假 / 出差 / 培训 / 其他，选「其他」要写文字。
  - 计划工时 0.5–40h，步长 0.5。
  - 超出可用工时时提交返回 422 `PLAN_OVER_CAPACITY`，提示「计划 46h 超过本周可用 40h，请减 6h 或调整可用工时」，data 带三个数字。
  - 功能 / 文档条目必须指向一个功能或一份文档（事务类除外）。
  - 未挂 KR 的条目要写说明（4–100 字），否则返回 422 `UNASSIGNED_REASON_REQUIRED`。事务类条目默认用分类名作说明。
  - 同一功能加两次返回 409 `ITEM_DUPLICATED`。
  - 周一 24:00 后提交记为迟交；2027-W01 不算迟交。
  - 每小时 cron 把已开始周里 SUBMITTED 的规划改为 IN_PROGRESS。
- **接口**（`/api/okr/v27`）：
  - `GET /time-plan?week=`
  - `PUT /time-plan`：整单替换。
  - `POST /time-plan/submit`：不带 items 时提交已存的那一版。
  - `GET /time-plan/candidates?tab=tasks|pool|projects|chores|krs`：返回 inPlan 和 suggestedKrId（该功能 / 文档上次挂的 KR）。
  - `GET /time-plan/actuals`：本周 SUBMITTED + APPROVED 工时，按功能汇总。
  - 新错误码：8410–8413、8417–8419、8423–8427。
  - 只能本人写，助手（MCP）写返回 403 `PLAN_FORBIDDEN`。
- **新旧切换（OKR-16）**：以 app_settings `okr27.startDate=2027-01-01` 为界：
  - 2027-W01 起，旧周 OKR 的写接口返回 410 `WEEKLY_OKR_RETIRED`（data.redirect=/admin/okr/week）。
  - 2026 年及以前的周（含 2026-W53）返回 409 `ARCHIVED`。
  - 读、历史、导出不受影响；周一提醒 cron 跳过已切换的周。
  - 回滚：把 `okr27.startDate` 设为 `off`。
- **界面**：
  - 菜单「项目交付」下新增「我的本周」（`/admin/okr/week`，全员可见）。`/okr`、`/admin/okr` 都跳到这里；2026 年里默认看 2027-W01。原周 OKR 页挪到 `/admin/okr/weekly`，改名「历史周 OKR（2026 及以前）」（仅 ADMIN 菜单）。
  - 我的本周：顶部 4 个数（计划 h / 已用 h（含待审）/ 完成 / 验收先显示「—」）、周切换、已提交 / 迟交标签。表格列为：条目 | 计划 h | 挂的 KR | 预期产出 | 状态 | 实际 h。375 宽度下变卡片，信息不丢。过去的周只读。
  - 编辑抽屉：
    - 顶部「可用 · 已排 · 剩」，超出时直接显示红字，不弹框。
    - 「+ 添加条目」：5 个页签 + 搜索 + 多选，已在规划里的置灰「已在规划中」。
    - 每行：计划 h、KR 下拉（按月度 / 季度分组，「O › KR · %」，可选「未归属」）、状态、预期产出、拖动 / ↑↓ 排序、删除。
    - 未归属行出说明框和红字「未归属工时不计入任何 KR」。有未归属时提交先确认「有 N 条共 Xh 未归属（占 Y%），确定提交？返回修改 / 仍然提交」。
  - 旧周 OKR 页 / 历史页：2026 的周显示灰条「2026 年周 OKR 已归档，只读」；打开 2027 的周会跳到我的本周，并提示「2027 年起每周提交时间规划」。
- **注意**：上线后切换立即生效。当前的 2026-W52 等周 OKR 全部只读，包括主管打分和按分结周；需要放开时设 `okr27.startDate=off`。
- **测试**：
  - 后端：integration `okr27-timeplan`（9，测试年份 2981–2989）、`okr27-switch`（4），lib `okr27-plan-rules`（11）。
  - 测试后端用 `OKR27_SWITCH_BYPASS_YEARS` 放开老周 OKR 用例用到的远期年份；`okr-backfill` 的 8 条接口用例因本年已归档而跳过。
  - 前端：`okr27-week`（16）；nav-menu / okr27-goals 同步更新。

## 0.8.9

### OKR 2.0（P0-a1）：2027 周期 + 年 / 季 / 月目标录入与校验 + 两种自动 KR 类型
- **起因**：老板 12-26 已评审通过 `docs/需求-OKR-2027-v2.md`。本版做 P0-a 的前一半，包括 OKR-01 周期生成、OKR-02 年度目标、OKR-03 季度目标、OKR-04 月度目标、OKR-05 自动 KR 类型。周时间规划、我的本周、自动计算 / 结算、树视图、新旧切换留给 0.8.10。**现有周 OKR 页面和接口不变。**
- **老板已拍板的口径**（已写进代码注释）：Q2 周规划提交即生效（本版不涉及）。**年度目标仍需主管确认**。Q6 年度目标到截止日还没提交时，主管可以代填，记录操作人（走现有代管口径）。Q3 未归属只提示、不拦截。Q4 验收功能数只算负责人（本版只存类型，计算在 P0-b）。
- **数据**：migration `20261229000000_okr27_periods_goals`：
  - 新表 `okr27_periods`：type 为 YEAR / QUARTER / MONTH / WEEK，另有 year、seq、start_date、end_date、parent_id、month_of_week、status、settled_at，唯一键 `(type, year, seq)`。
  - 新表 `okr27_goal_states`：每人每个年度一行，status 为 DRAFT / SUBMITTED / CONFIRMED / LOCKED，记录提交、确认、锁定的人和时间，以及代填时的 operator_id。
  - `okr_objectives` 加 `period_id`、`parent_objective_id`，`cycle_id` 改为可空。
  - `okr_key_results.metric_type` 改为 VARCHAR(20)，并加 `parent_kr_id`、`rollup_weight`、`auto_value`、`auto_progress`、`auto_computed_at`。
  - `okr_plan_changes` / `okr_plan_audits` 加 `period_id`（`cycle_id` 可空）。
  - `app_settings` 写入 `okr27.startDate=2027-01-01`。
- **周期（OKR-01）**：每年生成 1 个年、4 个季、12 个月、52 或 53 个 ISO 周。2027-W01 是 01-04 至 01-10，W52 是 12-27 至 2028-01-02。跨月的周按周四所在的月归属，例如 W13（03-29 至 04-04）归 4 月 / Q2。重复生成不会多出行（`createMany skipDuplicates`）。cron 每小时检查一次：今年一定生成，12 月起同时生成下一年。「生成下一年」的下一年 = max(今年, 起始年) + 1，所以现在是 2028。ADMIN 在「系统设置 → OKR → 周期」看年 / 季 / 月 / 周四个页签；点「生成 2028 周期」会弹二次确认「将生成 1/4/12/52 个周期，确定？」，生成齐后按钮置灰。普通员工看不到这一页，调接口返回 403。
- **年度目标（OKR-02）**：1–3 个 O，每个 O 2–5 条 KR。O 权重合计 100，每个 O 的 KR 权重合计 100。KR 必须量化，目标值 > 0。提交时逐字段校验，错误原文标在对应字段下（如「O 权重合计 90，要等于 100」「“交付”的 KR 需要 2–5 个，当前 1 个」）。合法提交后状态为 SUBMITTED，并通知主管。主管在「团队确认」里点确认后变为 CONFIRMED，重复确认返回 409。CONFIRMED 之后再改，状态回到 SUBMITTED。LOCKED 状态下保存返回 409，只能走 `/plan/changes` 变更申请（带 `period`，审批 / 驳回 / 撤回沿用现有接口）。本版没有 01-15 自动锁定，只有 ADMIN 手动锁定（`POST /goals/lock`），自动锁定在 P0-b。
- **季度 / 月度（OKR-03 / 04）**：从上级 KR 拆解，每条 KR 必须挂 `parentKrId`，挂的必须是自己上级周期的 KR，挂别人的返回 403。拆解时目标值默认 = 年目标 ÷ 4 或季目标 ÷ 3，可以改。百分比类型保留上级值，是否类型为 1，阶段类型四舍五入。拆解权重默认均分。没有年度目标时，「从年度拆解」按钮置灰并提示「请先提交年度目标」，接口返回 422 `YEAR_REQUIRED`。没有季度目标时返回 422 `QUARTER_REQUIRED`。编辑窗口：季度从季初前 7 天开放，月度从上月倒数第 5 个工作日开放，未到时间返回 422 `PERIOD_NOT_OPEN`。本期开始后修改目标值或上级要写原因（4–200 字）。每月最后 5 个工作日，月度页提示「下月还没有月度 KR，周规划将无法挂目标」（只在页面提示，不推送）。
- **自动 KR（OKR-05）**：类型下拉新增两项：「按工时自动算（h）」`AUTO_HOURS` 和「按验收功能数自动算（个）」`AUTO_FEATURES`。选中后「当前值」只读，旁边小字「系统按工时/验收自动计算」，目标值必填且 > 0。在页面上或通过 MCP 用 `PATCH /krs/:id` 手改当前值，返回 400 `AUTO_KR_READONLY`（8420）；完成 KR、带 krId 的进展记录同理。
- **接口**：`/api/okr/v27`，包括 `GET /periods`、`POST /periods/generate`（ADMIN）、`GET/POST /goals`、`POST /goals/submit`、`POST /goals/confirm`、`POST /goals/lock`、`GET /goals/team`、`GET /goals/audit`。错误码区间 8400–8449：8401 YEAR_REQUIRED、8402 QUARTER_REQUIRED、8403 PARENT_KR_REQUIRED、8404 GOAL_INVALID（data.errors 带字段 path）、8405 GOAL_LOCKED、8406 GOAL_FORBIDDEN、8407 GOAL_STATE、8408 PERIOD_NOT_FOUND、8409 PARENT_KR_INVALID、8414 PERIOD_NOT_OPEN、8415 REASON_REQUIRED、8416 GOAL_IN_USE、8420 AUTO_KR_READONLY、8421 GOAL_KR_NOT_WEEKLY（周 OKR 接口不能改新体系的 KR）、8422 PERIOD_YEAR_INVALID。
- **权限**（在服务层校验，不只是隐藏按钮）：员工只能看、改自己的目标。主管看本团队、确认下属，范围与 managerScoreScope 一致；非 ADMIN 不能确认自己的目标。ADMIN 可以看全部，可以锁定。工程师看别人的目标返回 403，非主管确认返回 403。
- **界面**：菜单「项目交付」下新增「OKR 目标」（`/admin/okr/goals`，okr 模块开着就全员可见），有年度 / 季度 / 月度 / 团队确认四个页签，可左右切换周期。编辑抽屉在 375 宽度下全屏，错误红字标在对应字段下。拆解弹窗左边勾选上级 KR，右边是带默认值的草稿；点下一步进入编辑抽屉，确认后保存。周 OKR 页面不变。
- **测试**：后端 integration 7（`okr27-goals`，测试年份 2002–2009 / 2990–2999）+ lib 14（`okr27-rules`）；前端 19（`okr27-goals`），nav-menu 加 OKR 目标。周 OKR 回归 354 条全过。

## 0.8.8

### 需求文档：执行状态管起来（待开始 / 进行中 / 已上线）+ 提交人 / 批准人 / 负责人
- **起因**：老板 12-26：需求文档原来只管评审状态，执行状态没人管。文档一多就很难筛，已经上线的还会显示「已逾期」。列表里也要看得到是谁提的。谁提的、谁批的、谁来执行，都要记下来。
- **数据**：migration `20261228000000_reqdoc_exec_status`：`requirement_doc` 加 `exec_status VARCHAR(20) DEFAULT 'NOT_STARTED'`（`NOT_STARTED` 待开始 / `IN_PROGRESS` 进行中 / `LAUNCHED` 已上线）、`launched_at DATE`（实际上线日期）、`owner_id BIGINT`（执行负责人），索引 `(project_id, exec_status)`。存量数据：已批准的文档改为进行中，负责人取项目负责人。
- **状态机**：
  - 审批通过时，待开始的文档自动变为进行中；负责人为空时取项目负责人，项目没有负责人就留空。
  - 「标记已上线」→ `LAUNCHED` + `launchedAt`（默认今天，不能晚于今天）。「撤回上线」→ 回到 `IN_PROGRESS`，`launchedAt` 清空。
  - 只有已批准的文档和历史（LEGACY）文档能改执行状态，其他状态返回 409 `EXEC_NOT_ALLOWED`（8380）。已作废返回 409 `DOC_VOIDED`，已删除返回 409 `DOC_DELETED`。
- **逾期口径**：只有「已批准 且 未上线 且 上线时间早于今天」才算逾期。已上线的永远不算逾期（`timeline.phase=LAUNCHED`）；草稿、待评审、已驳回过了上线时间也不标逾期。已验收但没标上线的仍按这个口径算，界面只提示「已验收，可标记上线」。
- **接口**：
  - `POST /requirement-docs/:id/exec-status {execStatus: 'IN_PROGRESS'|'LAUNCHED', launchedAt?}`，ADMIN / 项目负责人可调，其他人 403。写审计 `REQDOC_EXEC_STATUS`，返回最新文档和 `changed`。
  - `POST /requirement-docs/:id/owner {ownerId}`，`null` 表示清空。负责人必须是项目负责人或在册成员，否则 422 `OWNER_INVALID`（8381）。权限同上，写审计 `REQDOC_OWNER`。
  - `GET /requirement-docs?execStatus=IN_PROGRESS,LAUNCHED`：支持单个或多个值，可与 `status` 叠加。每条带 `execStatus / launchedAt / ownerId / ownerName / submittedByName / createdByName / approvedBy / approvedByName / approvedAt / isOverdue`。批准人取该文档最近一条 `action=APPROVE` 的记录。
  - `GET /requirement-docs/filters?projectId=`：返回评审状态、执行状态、排序选项，以及 `owners`（项目成员，给负责人下拉用）。
  - `viewer` 加 `canManageExec / canEditOwner`；任务筛选项里的文档也带 `execStatus / launchedAt`。
- **界面**：
  - 文档列表：筛选区加「执行」chips（全部 / 待开始 / 进行中 / 已上线，带条数），可与评审状态叠加，写进 URL `?exec=`，刷新保留。每行显示「提交人 XX」（草稿显示创建人）。已上线的文档标题旁出绿标「已上线 · 12-26」，不再出红色「已逾期」。关键字也能搜提交人和负责人。
  - 文档详情：头部加一行信息「提交人 · 批准人（日期）· 负责人 · 执行状态」。ADMIN / 项目负责人可以点负责人，从项目成员下拉里改派。未上线的文档有「标记已上线」（弹小窗选实际上线日期，默认今天，未来日期不能选）；已上线的文档有「撤回上线」（二次确认）。已验收但没上线时提示「已验收，可标记上线」。创建人和提交人是同一个人时不再重复显示。
- **测试**：后端 integration 5（`reqdoc-exec`，B088）+ lib 6；前端 14（`reqdoc-exec`）。0.8.6 时间跨度测试按新的逾期口径调整：草稿不算逾期，已批准的才算。

## 0.8.7

### 需求文档：自动生成「验收清单」→ 下载签字 → 回传归档（验收材料）
- **起因**：老板 12-25：每份 FDE 需求文档都要能自动生成一张公司的验收清单，给客户和负责人签字，再传回来，作为这份需求文档结束的验收材料。
- **数据**：migration `20261226000000_reqdoc_acceptance`：`requirement_doc` 加 `accepted_at / accepted_by`（验收通过时间与人）；`requirement_doc_attachment` 加 `kind VARCHAR(20) DEFAULT 'FILE'`（`FILE` 辅助附件 / `ACCEPTANCE` 签字件）和索引 `(doc_id, kind)`。存量附件全部是 `FILE`。
- **验收清单**：`GET /api/fde/requirement-docs/:id/acceptance-checklist?format=xlsx|html`（默认 xlsx）。
  - 内容：抬头「{客户名} · {项目名} 需求验收清单」（拿不到客户名就留横线）；信息行（文档编号 / 标题 / 版本 / 提出 / 开始 / 上线（跨度 N 天）/ 功能总数 / 生成日期 / 导出人）；明细表「序号 | 功能编号 | 功能名称 | 说明 | 交互要求 | 验收标准 | 验收结果 | 备注」（挂在该文档下、未删除的功能，按功能编号自然序；验收结果列放「□通过 □不通过」，备注留空手填）；验收结论（□ 验收通过 □ 有条件通过 □ 不通过）+ 遗留问题框；甲方（客户）/ 乙方（项目负责人）签字与日期 +（乙方盖章）。0 个功能也照常生成，明细一行「（本需求文档尚未拆出功能）」。
  - xlsx：标题合并居中加粗，表头加底色，说明 / 交互 / 验收标准列宽并自动换行（行高按内容估算），A4 横向，缩放到 1 页宽，打印时每页重复表头行，页脚「第 x 页 共 y 页」。
  - html：独立打印页（无侧栏），`@page size: A4 landscape; margin: 12mm`，顶部「打印 / 存为 PDF」按钮（打印时隐藏）；CSP 只放行带 nonce 的那一小段脚本。
  - 权限：能看到这份文档的人都能下（项目不在数据范围 → 403）；已作废 → 409 `DOC_VOIDED`；已删 → 404。每次生成写审计 `REQDOC_CHECKLIST_EXPORT`。
  - 浏览器新窗口带不了登录头：`POST /:id/acceptance-checklist/ticket` 换 2 分钟短票（只对这一份文档有效），返回 `xlsxUrl / htmlUrl`。
- **签字件**：`POST /:id/acceptance-file`（multipart 单文件，字段 `file`；pdf / jpg / png / docx / xlsx，≤20MB；每份文档最多 10 份；同内容重复 → 409）→ 存 `requirement_doc_attachment`，`kind=ACCEPTANCE`，文件放私有目录。谁能传：ADMIN / 项目负责人 / 有文档审批权（`milestone.manage`）的项目经理；工程师 403。列表、下载、删除复用 0.8.2 附件接口；`GET /:id/attachments` 每条带 `kind`，另返回 `fileCount / acceptanceCount` 和 `acceptance {canUpload, canAccept, …}`。辅助附件的 20 个上限和去重只算 `FILE`。
- **标记验收**：`POST /:id/accept {accepted: true|false, note?}`，只有 ADMIN 和本项目负责人可调（其他人 403）。
  - `true` → `acceptedAt=now, acceptedBy=me`（已验收再标记不改时间和人）；`false` → 清空。
  - 没有签字件就标记 → 409 `ACCEPTANCE_FILE_REQUIRED`（8370）；已验收时删最后一份签字件也返回这个 409，要先取消验收。
  - 写审计 `REQDOC_ACCEPT / REQDOC_UNACCEPT`（带 note 和签字件清单）。
  - 列表 / 详情返回 `accepted / acceptedAt / acceptedBy / acceptedByName`，`viewer` 加 `canAccept / canUploadAcceptance`。
- **界面**：
  - 详情页「附件」下面新增「验收」区：状态行（未验收灰；已验收绿 · 日期 · 人，可「取消验收」，二次确认）；「下载验收清单（Excel）」「打印 / 存 PDF」（新窗口）。
  - 签字件列表沿用附件列表样式（文件名 / 大小 / 上传人 / 时间 / 下载 / 删除）。空态文案「把签好字的验收清单传上来，作为这份需求文档的验收材料」，旁边是「上传签字件」按钮。未验收且有签字件时出「标记验收通过」主按钮（二次确认）。
  - 附件区只列辅助附件。
  - 已作废文档：验收区只读，签字件仍可下载。
  - 文档列表：已验收的在标题旁出「已验收」小绿标（表格和 375 卡片都有），未验收不显示。
- **测试**：后端 integration 5（`reqdoc-acceptance`，B087）+ lib 7；前端 13（`reqdoc-acceptance`）。0.8.2 附件前端测试的 XHR 字段名断言改成参数化写法（默认仍是 `files`）。
- **测试稳定性**：修掉 0.8.6 起偶发的 `timesheet-approval` 失败。`timesheets.test.js` 会「借」项目列表里第一个不带 `unit-test` 前缀的项目记工时；有时借到的正是审批台测试刚建的项目，审批队列按项目名搜索时就多出卡片。审批台测试的项目名改为带 `unit-test-` 前缀。

## 0.8.6

### 需求文档：必须填时间跨度（提出时间 / 开始时间 / 上线时间）+ 按时间排序
- **起因**：老板 12-24：需求文档里没有提出时间、开始时间和上线时间，文档一多就没法排优先级，管理上已经出了问题。上传需求文档时要把时间跨度填上，而且必须填。
- **数据**：migration `20261224000000_requirement_doc_timeline` 给 `requirement_doc` 加 `proposed_at / started_at / launch_at`（DATE，只存日历日）和索引 `(project_id, launch_at)`。三列都可空，兼容老文档。
- **新建必填**（上传和在线写两条路都一样）：`POST /api/fde/requirement-docs` 必须带 `proposedAt / startedAt / launchAt`（`YYYY-MM-DD`）。
  - 缺任一个 → 422 `TIMELINE_REQUIRED`（8360），`details.missing` 列出缺的字段，message 是「请填写上线时间」这类。
  - 上线时间早于开始时间 → 422 `TIMELINE_INVALID`（8361，`details.reason=LAUNCH_BEFORE_START`）；日期不合法 → 422 `TIMELINE_INVALID`（`reason=FORMAT`）。
  - 在解析文件之前先校验。被拦的请求不建文档，原件也不落存储。
  - ⚠️ 调用这个接口的脚本 / 集成要补上这三个字段，否则会被 422 拦下。
- **上传 / 新建弹窗**：项目、标题下面加三个必填日期（红星）。提出、开始默认今天，上线留空；实时显示「跨度 N 天」，上线早于开始当场红字。提交时缺字段，红字显示在对应日期下方；弹窗不关，已填的内容和已选的文件都保留。
- **列表**：
  - 新增「时间跨度」列，显示「开始 → 上线 · N 天」（统一按开始→上线算；离今天 300 天内写 MM-DD，更远写全年份）。老文档显示灰色「未填」。
  - 今天晚于上线时间、且文档没有作废时，显示「已逾期 N 天」小红标。375 卡片也显示同样内容。
  - 新增排序：上线时间 最近→最远（默认）/ 最远→最近 / 开始时间 最新优先 / 最近更新。排序写进 URL `?sort=`（默认值不写）；没填时间的文档总排在最后。后端 `GET /requirement-docs?sort=` 用同一套排序，非法值返回 400。
- **详情页头部**：「提出 X · 开始 Y · 上线 Z（跨度 N 天 · 进行中 / 未开始 / 已逾期 N 天）」。老文档显示「时间跨度未填」。
- **改时间 / 补录**：`PATCH /api/fde/requirement-docs/:id/timeline {proposedAt, startedAt, launchAt}` 只改这三个日期，正文、状态、版本、审批记录都不动。
  - ADMIN 和本项目负责人可以改任何未作废的文档（含已批准、LEGACY）。创建人只能改自己的草稿 / 已驳回文档。其他人返回 403；已作废返回 409。
  - 有变化时写审计 `REQDOC_TIME_EDIT`（before / after；补录时 `backfill=true`），没变化不写。
  - 详情页按 `viewer.canEditTimeline` 显示「改时间」或「补录时间」入口。
- **其它出口**：列表和详情返回三个日期以及 `timeline {filled, spanDays, phase, overdueDays}`；`/tasks/filters` 的文档归集带日期和 timeline；规划页 `requirementDoc` 带开始 / 上线时间；交付三视图按文档聚合时带三个日期；交付清单 CSV / md 在「需求文档标题」后加「文档开始时间」「文档上线时间」两列；需求文档导出 md 顶部加一行时间跨度。
- **测试**：后端 integration 6（`reqdoc-timeline`，B086）+ lib 5；前端 14（`reqdoc-timeline`）。已有 15 个会新建文档的后端测试改为带 `TIMELINE`（helpers.js）；交付导出列断言、`reqdoc` 的 URL query 断言、SSR 缺省值相应调整。

## 0.8.5

### 工时：审批模式（按人按天逐条审，能看全信息、能回复）
- **起因**：老板 12-23 希望工时有审批模式：审批时要看这个人当天的全部报工（关联了什么项目、做什么功能），要有一条条审批的界面，每天审完还能回复。
- **新页面「工时审批」** `/admin/timesheet-approvals`：菜单在「工时」下面，需要 `timesheet.approve` 权限（ADMIN / MANAGER）。
  - 一张卡是「一个人 · 一天」。卡里列出这个人当天的全部报工：项目、功能（有来源需求文档的显示「RD-xxxx 第 N 条」）、工时、工作内容、分类、地点；还有当天合计和提交时间。之前被驳回过的条目显示上次驳回原因和驳回人。
  - 每条可以单独通过或驳回（驳回原因必填，最多 500 字），也可以「本卡全通过」。底部回复框把说明发给这个人当前选中的那条工时。
  - 工具条：日期（默认是最近一个有待审条目的日子，可选任意一天或「全部日期」）、状态（待审 / 已通过 / 已驳回 / 全部）、搜索（人 / 项目 / 功能 / 内容）。统计显示「N 条待审 · N 人 · M 条已审（通过 x · 驳回 y）」，与队列同一口径。
  - 键盘：A 通过当前条、Shift+A 本卡全通过、R 驳回、Enter 或 → 下一张、Shift+Enter 或 ← 上一张、↑ ↓ 切换条目、C 写回复。在输入框里打字时快捷键不生效。审完一条后自动跳到下一条待审，整张卡审完后自动翻到下一张。
  - 375 宽度下左侧队列收起，改用上一张 / 下一张，按钮占满一行，没有横向溢出。
- **接口**：
  - `GET /api/fde/timesheets/approval-queue?date=&status=&q=&cursor=&limit=`：按「人 + 日」聚合，每张卡带当天全部条目明细（含回复）与合计。`date` 可以是 `YYYY-MM-DD`、`all` 或不传（取最近有待审的一天）。
  - `GET /api/fde/timesheets/approval-queue/summary?date=&q=`：待审条目数 / 待审人数 / 待审工时 / 已通过 / 已驳回 / 已审。
  - `POST /api/fde/timesheets/:id/reject {reason}`：新增，原因必填，最多 500 字。老的 `approve {approved:false}` 保持兼容。
  - `GET|POST /api/fde/timesheets/:id/comments`：回复。审批人（有审批权且项目在范围内）和报工人本人都能看、能回；其他人返回 404。每条回复写审计 `TIMESHEET_COMMENT`。
  - `GET /api/fde/timesheets/:id`：单条详情，带驳回人和回复。
  - 范围：只看审批人项目范围内的工时；非 ADMIN 看不到自己的工时（自己的本来就不能审）；草稿不进审批台。
  - 审批改成条件更新：两个审批人同时点同一条时，后到的返回 400「已被审批，请刷新」。
- **数据**：migration `20261222000000_timesheet_approval` 新建 `timesheet_comment` 表（id, timesheet_id, author_id, content, created_at, deleted_at），`timesheets` 加 `last_reject_reason / last_rejected_by / last_rejected_at`（改完重新提交后仍保留，审批人能看到「上次驳回」）和 `submitted_at`。
- **通知**：驳回通知带原因，点开直接打开那条工时的详情。回复用新类型 `TIMESHEET_COMMENT`（必看）：审批人回复通知报工人；报工人回复通知之前参与过的审批人。「有工时待你审批」通知和工作台待办改为直接打开审批台。
- **工程师侧**：「工时」列表的状态列显示回复数（💬 N），驳回原因悬停可见；更多菜单里新增「详情 / 回复」抽屉，可以看驳回原因、上次驳回和全部回复，也能直接回复。
- **测试**：后端 integration 6（`timesheet-approval`：3 人 × 2 天 7 条待审 → 3 张卡，统计 7 / 3 人，通过 / 驳回 / 留痕 / 回复 / 范围）+ lib 5；前端 15（`timesheet-approval`）。`nav-menu` 按新菜单调整。

## 0.8.4

### 需求文档：已上传的 Word 文档「重新解析（补图）」
- **起因**：0.8.3 之后新上传的 docx 能显示图片，但平台上已经批准、已经拆出功能的老文档（如 RD-0001 华丰健康生产需求文档 V1.1，原件里有 9 张图），正文里仍然没有图。
- **新接口** `POST /api/fde/requirement-docs/:id/reparse-images`：
  - 用 Word 原件按 0.8.3 的新逻辑重新转换（图片落盘），只把图片补进正文。只更新 `contentMd` 里的图片引用；文档状态、版本、审批记录、已生成的功能、评论和标注都不动。文字一个字不改。
  - 任何状态都可以，包括「已批准、已有功能」。
  - 权限：只有 ADMIN 或本项目负责人（`project.managerId`）。其他人返回 403 `FORBIDDEN`；看不到这个项目的人返回 404。
  - 已删除：409 `DOC_DELETED`（新增，8351）。已作废：409 `DOC_VOIDED`。不是 docx，或原件不在：409 `DOCX_SOURCE_MISSING`。
  - 幂等：再调一次 `changed=false`，不写新图片文件，正文不变，也不写审计。有变化时写审计 `REQDOC_REPARSE_IMAGES`（带补图前后的图片引用数）。
  - 返回 `{changed, added, images, written, reused, imageRefsBefore, imageRefs, contentMd}`。
- **收紧 0.8.3 的 `reparse-docx`**：已批准的文档不再走这个口子（以前只要有 `task.edit` 就能改已批准文档的正文），返回 409 `DOC_NOT_EDITABLE`，提示改用「重新解析（补图）」。草稿、评审中、已驳回和 LEGACY 不受影响。
- **界面**：已批准的 Word 文档，ADMIN 或本项目负责人在详情页顶部能看到「重新解析（补图）」按钮。点击后先二次确认，写明「只把图片补进正文，不改文字、状态、审批记录、功能、评论和标注」。确认后提示「已补回 n 张图片」或「图片已齐全，正文没有变化」。原来的「重新解析」只在未批准的文档上出现。
- **测试**：后端 integration 4（`reqdoc-reparse-images`：8 功能已批准文档补图前后对比、幂等、越权、边界），前端 8（`reqdoc-reparse-images`）。0.8.3 的前端用例按新口径调整。

## 0.8.3

### 需求文档：Word（.docx）里的图片能显示了
- **起因**：老板 12-20 反馈，上传的 Word 需求文档里的图片完全不见了。原因是 docx 转 Markdown 时，mammoth 把图片转成 data URI，而转换器遇到 `<img>` 一律丢弃，所以图片整段消失。
- **转换**：
  - docx 里的图片现在会落到 `UPLOAD_DIR/fde/docx/<docx 的 sha1 前 12 位>/img-<n>.<扩展名>`，扩展名按图片类型定（png / jpg / gif / bmp / webp / tif / svg / emf / wmf）。正文里写成 `![alt](/uploads/fde/docx/…/img-<n>.<ext>)`，走现有的 `/uploads` 静态托管。不返回 data URI。
  - 图片单独成段，紧跟在原来的段落、标题或表格后面。表格单元格里的图片留在单元格里。alt 用 Word 里的替代文字，没有就留空。
  - 同一张图（内容相同）只存一份；编号按图片在正文里第一次出现的顺序。同一份 docx 转几次，路径和文件都一样。
  - 上传预检（`POST /validate`）不落图片；校验没过的上传（422）也不落图片；校验通过、原件存好后才写图片。
- **重新解析（老文档补图）**：
  - 新接口 `POST /api/fde/requirement-docs/:id/reparse-docx`：用 Word 原件按新逻辑重新转换，把图片补进现有正文。只补图片，文字一个字不动（在线改过的内容也保留），不改状态和版本，已批准的文档也能补。
  - 独占一段的图片插在它前面那段文字之后；对不上的，跟在上一个对上的位置后面。单元格或段落里的图片，整块换成带图的版本。
  - 幂等：按图片出现的次数比对，已经有的不再插；文件内容相同就不重写。重复点，正文和文件都不变。
  - 权限：需要 `task.edit` 和项目数据范围（看不到的项目返回 404）。不是 docx，或原件已经不在：409 `DOCX_SOURCE_MISSING`（8350）。已作废：409 `DOC_VOIDED`。正文有变化时写审计 `REQDOC_REPARSE_DOCX`。
  - 界面：详情页顶部新增「重新解析」按钮（docx、原件还在、未作废、有 `task.edit` 时显示）。点了提示「已补回 n 张图片」或「图片已齐全，正文没有变化」。
- **显示**：
  - Markdown 渲染时，图片地址补上部署前缀（装在以虎 One 上是 `/apps/<code>`），并懒加载。
  - 图片 `max-width: 100%`、高度自适应，375 下不溢出。详情页点正文里的图片可以放大查看（可左右切换）。
- **功能解析**：图片不参与功能解析。图片行当空行处理（行号不变），表格单元格里的图片也会先去掉，所以功能条数和以前一样。
- **测试**：后端 integration 5 + unit 7，前端 10。

## 0.8.2

### 需求文档：可以上传辅助附件（html / pdf / excel 等）
- **起因**：老板 12-20 提出，每个需求文档还可能要带一些辅助附件，比如 html 原型、pdf、excel，需要支持。
- **能传什么**：pdf、doc、docx、xls、xlsx、ppt、pptx、csv、html、htm、md、txt、png、jpg、jpeg、gif、webp、zip。单个不超过 20 MB，每个文档最多 20 个（已删除的不算）。类型只看扩展名，存库和下载用的 Content-Type 也按扩展名定，不信浏览器报的类型。
- **接口**：
  - `POST /api/fde/requirement-docs/:id/attachments`：multipart，字段名 `files`，一次可以传多个。整批全部合格才入库，有一个不合格就整批拒绝，`data.rejected` 逐个写明原因。
  - `GET /api/fde/requirement-docs/:id/attachments`：返回列表（文件名、类型、大小、sha256、上传人、上传时间、能否删除），已删除的不列。另外带上上限、白名单和当前用户能否上传。
  - `GET /api/fde/attachments/:aid/download`：鉴权后下载。pdf / html / htm 以 `inline` 返回（新窗口预览），其余以 `attachment` 返回；中文文件名按 RFC 5987 编码。
  - `POST /api/fde/attachments/:aid/ticket`：换一个 2 分钟有效、只对这一个附件有用的下载地址。浏览器新开窗口时带不了登录头，所以页面先换票再打开。
  - `DELETE /api/fde/attachments/:aid`：软删除。上传人、ADMIN、项目负责人可以删，其他人 403。
- **错误码**：
  - 类型不支持：422 `ATTACHMENT_TYPE`（8340）
  - 超过 20 MB：422 `ATTACHMENT_TOO_LARGE`（8341）
  - 超过 20 个：422 `TOO_MANY_ATTACHMENTS`（8342），文案写明还能传几个
  - 和本文档已有附件内容相同（sha256 一样，同一批里重复也算）：409 `ATTACHMENT_DUPLICATE`（8343），文案写出和哪个附件重复
  - 看不到这份文档所在的项目：403；附件或文档不存在、已删除：404
  - 已作废的文档：仍然可以看、可以下载；上传和删除返回 409 `DOC_VOIDED`
- **存储与安全**：
  - 文件存在 `UPLOAD_DIR/private/reqdoc-attachments/<文档id>/` 下。`/uploads` 静态托管对 `private/` 一律返回 404（解码、大小写、`./` 绕过都拦住），附件只能通过下载接口拿到。
  - 下载响应都带 `Content-Security-Policy: sandbox …`（不含 allow-same-origin）、`nosniff` 和 `no-store`。html 原型里的脚本照常能跑，但运行在不透明源里，读不到本站的登录态。
  - 数量和去重的判断在同一个事务里，事务开始时锁住文档行，并发上传也不会超限。上传和删除都写审计：`REQDOC_ATTACHMENT_UPLOAD` / `REQDOC_ATTACHMENT_DELETE`。
- **界面**：
  - **需求文档详情**：右栏功能清单上方新增「附件」区块，标题旁显示「n/20」。
    - 上传支持多选和拖拽，逐个上传，每个文件有进度条。失败的逐条写明原因（类型、大小、重复、超数量）。断网或服务出错的可以点「重试」；文件本身的问题不给重试。
    - 列表每行有：类型色块、文件名、大小、上传人、时间、删除。点文件名时，pdf / html 新窗口预览，其余直接下载。
    - 没有附件时显示「这个文档还没有附件」。超过 6 个时折叠，可以展开全部。已作废的文档只能看和下载，不显示上传和删除。
  - **新建弹窗**（上传或在线写）：可以先选好附件，随文档一起提交。先建文档，再逐个传附件。有附件没传上去时，弹窗停在附件这一步，提示「文档 RD-xxxx 已经建好」，可以逐个或一键重试，也可以「先去文档详情」再传。这时关掉弹窗也算文档已建成，会跳到详情页。
- **迁移** `20261221000000_requirement_doc_attachment`：新表 `requirement_doc_attachment`（doc_id 外键指向 requirement_doc，ON DELETE CASCADE；file_name / mime / size_bytes / sha256 / storage_key / uploaded_by / uploaded_at / deleted_at / deleted_by），并建 `(doc_id)` 索引。文档软删除时附件保留，接口按「文档已删除」返回 404，文档恢复后附件也跟着回来；文档硬删除时附件行级联删除。

## 0.8.1

### 需求文档：每个功能必须写「交互要求」
- **起因**：老板 12-20 指出，需求文档没有要求写交互需求，要求「需求文档每个功能必须包含交互需求」。之前的模板和解析只认编号、名称、说明、验收标准、优先级五列，功能上也没有存交互的字段。
- **模板与规范**：
  - 下载模板 `reqdoc-template.md`、在线新建模板、规范页骨架、Skill 提示词都改成六列：`| 编号 | 功能名称 | 说明 | 交互要求 | 验收标准 | 优先级 |`。四个示例功能都写了完整的交互要求，模板本身仍能通过校验。
  - 规范页（`/admin/docs/reqdoc-spec`）在「必备结构」后面新增一节 ③「交互要求怎么写」：列出七个要素，每个要素配一条示例（入口/触发、页面或弹窗形态、字段与校验、状态与反馈、异常与空态、权限与可见范围、桌面/手机）；另附一个正例，和一个只写「点击按钮保存」的反例。列要求表里「交互要求」标为「必须」。
  - Skill 提示词加了一条：每个功能都必须写交互要求，不能空着，也不能只写「点击按钮保存」。
- **解析**：
  - 交互列的表头认这些写法：交互要求、交互说明、交互、操作流程、页面交互、交互设计、交互逻辑、交互需求。这一列在列映射里排在名称列和说明列之前，所以「交互说明」不会被当成说明列。
  - 每个功能自己的小节（`### F1 …`）里，以下几种写法都会抓进交互要求，不再混进说明：「交互：…」「**交互要求**：…」、单独一行的「交互要求：」标签下面那一块、标题含「交互」的子标题下面那一块。
  - `extract` 返回的每条功能都带 `interaction` 字段。
- **校验**：
  - 新增提示 `W_NO_INTERACTION`。整列都没有时提示「N 个功能都没写交互要求」；只有个别功能没写时，列出是第几条、叫什么。严格模式下这条提示同样拦截。
  - 确认入库时只要有一条功能没写交互要求，就返回 **422 `INTERACTION_REQUIRED`**（code 8326）。文案形如「本文档第 N 条功能「xxx」缺少交互要求（共 M 条缺：第 …条）；请补「谁点哪、出现什么、怎么校验、成功/失败提示」」，`data.missing` 列出所有缺的功能。按编号更新的功能如果库里已经有交互要求，不算缺，原值也不会被清空。
  - 调用时传 `waiveInteraction: true` 表示显式豁免：照常入库，缺交互的功能记 `interaction_waived = true`（界面显示「交互待补」），并写一条审计 `REQDOC_INTERACTION_WAIVE`，内容包括第几条、名称和功能 id。
- **界面**：
  - **文档详情的草稿行**：有交互要求的显示首句预览，点一下可以改；没有的显示红字「缺交互要求 · 补写」。
  - **确认入库被 422 拦下时**：弹框写明缺的是哪几条，给两个按钮。「去补写」直接打开第一条缺失功能的补写框；「仍然生成（标交互待补）」按豁免入库。
  - **已入库的功能清单**：缺交互要求的显示灰标「交互待补」。
  - **功能详情弹窗**：新增「交互要求」区块。有内容就显示原文；没有内容但来自需求文档的，显示「交互待补」，并区分是入库时豁免的还是老数据。有编辑权限的人可以直接补写；补写走 `PUT /tasks/:id` 的 `interactionRequirement` 字段，保存后自动清掉待补标记。
  - **功能列表和看板卡片**：缺交互要求的功能在「来源文档」旁显示小标「✎ 交互待补」，精简卡片模式下也显示。
- **导出与回填**：
  - 交付清单 CSV / Markdown 导出在「验收标准」前加了「交互要求」列。
  - 需求文档的 Markdown 导出，功能表也加了「交互要求」列；豁免的功能写「（交互待补）」。
  - `backfill-functions` 现在也回填交互要求，同样只填空着的，补上后清掉待补标记。
- **老数据**：0.8.1 之前入库的功能（如 RD-0001 的 8 条）交互要求为空，也没有豁免标记。读取、导出、详情都照常，界面显示「交互待补」。
- **迁移** `20261220000000_task_interaction`：给 `tasks` 表加 `interaction_requirement TEXT NULL` 和 `interaction_waived BOOLEAN NOT NULL DEFAULT false`。

## 0.8.0

### 文档中心：需求文档规范、示例和 Skill；上传时引导，不合格的文档明确拒绝
- **起因**：老板要求「文档中心里要加上需求文档的要求和示例，以及 skill 描述，并且在上传需求文档的时候要有 link 到文档中心的对应 link，给工作人员参考；对于不符合要求的需求文档，要加以提示，甚至拒绝，并且给比较明确的反馈。」
- **《需求文档规范》页** `/admin/docs/reqdoc-spec`：侧栏新增「文档中心」分组（全员可见），帮助中心首页也有一张卡片入口。页面共七节：
  1. 一句话结论。
  2. 必备结构，附可复制的 Markdown 骨架（编号 / 功能名称 / 说明 / 验收标准 / 优先级五列）。
  3. 系统也认的等价写法。
  4. 四个不合格示例及各自的原因：只有图片；表格缺名称列；整段散文；功能写在「非功能需求」下面。
  5. 可复制的 Skill 描述，以及「用 AI 写需求文档」按钮（把这段文字填进右侧助手的输入框）。
  6. 模板下载：`GET /docs/templates/reqdoc-template.md`，以附件形式下载，内容是一份能直接通过校验的示例。
  7. 校验规则表，逐条注明是「拒绝」还是「提示」，并说明当前是否开了严格模式。
- **上传弹窗**：
  - 顶部加一行「不知道怎么写？看《需求文档规范》↗」，在新窗口打开。
  - 选好文件立即校验（先在本地查类型和大小，再请求服务端 `POST /api/fde/requirement-docs/validate`），结果分三档显示在弹窗里：
    - 绿：「已识别 N 个功能，来自「…」」。
    - 黄：逐条列出提示，仍可提交。
    - 红：写明原因，给三条可以照做的建议，附「查看规范」和「下载模板」，「创建」按钮置灰。
  - 识别不出功能时，反馈里会列出文档中出现过的全部标题、每个标题被跳过的原因、每张表格没被采用的原因（被排除的章节 / 没有名称列 / 没有数据行），以及三条建议。
  - 同名文档已存在时，直接给出那份文档的链接。
- **服务端为准**：校验只有一个函数（`services/reqdocValidation.js`），用在五处：上传、`/validate`、拆解（`extract` 返回 `validation.blocking[]` / `warnings[]`）、`GET /:id/validation`，以及提交评审时的二次校验。前端只负责展示。
  - **拒绝**（422）：`REQDOC_FILE_TYPE`（只收 .md / .docx / .pdf）、`REQDOC_FILE_TOO_LARGE`（> 10 MB；上传上限从 20 MB 降到 10 MB，与规范一致）、`REQDOC_EMPTY`（只有标题和图片）、`REQDOC_NO_FUNCTIONS`（0 个功能）、`REQDOC_DUPLICATE_TITLE`（同项目、同名、同版本，已删除 / 已作废的不算）。被拒的文件不会存储。
  - **提示**：`W_NO_ACCEPTANCE`（没有验收标准）、`W_NO_ITEM_NO`（没有编号）、`W_FEW_ITEMS`（少于 3 个功能）、`W_DUP_NAMES`（功能名称重复）。
  - 规则清单由 `GET /api/fde/requirement-docs/validation-rules` 返回，规范页直接读这个接口。
- **提交前二次校验**：草稿或被驳回的文档在详情页打开时会再校验一次；不通过时显示红条，「提交评审」按钮置灰。正文在上传后改坏了，提交接口同样返回 422。在线编写的草稿创建时只查重名，内容规则在提交评审时才卡。
- **严格模式**：系统设置 →「需求文档」页签 →「严格校验」（仅管理员，默认关）。打开后，提示也会拦截提交（错误码 `REQDOC_STRICT`）；关掉即恢复。
- **PDF**：没有表格和列表的 PDF 纯文本，如果有两行以上用相同字母前缀开头（如 F-01、F-02），按功能识别（拆解方式显示「纯文本编号行」）。
- 无数据库迁移。

## 0.7.9

### 功能带上描述和验收；指派人、完成时间、状态、优先级可以就地改和批量改
- **起因**：老板反馈「整理了功能过后，没有把功能的描述和要求同步到功能描述里，也没有快速指派执行人和完成时间的操作」。查平台库 RD-0001：8 个功能的描述、验收标准、编号、负责人、完成时间全为空。原因有两个。一是文档的功能表只有「功能 / 落在哪里 / 现有基础」三列，编号写在名称里（「F1 工作中心与标准周期」），真正的说明写在后面的「### F1 …」小节里，旧解析器读不到。二是指派和改日期都要打开编辑表单。
- **解析入库**：
  - 名称 → 标题；说明 / 描述 → 描述（只有两列时第二列就是描述）；验收标准 → 验收标准；P0 / P1 / P2 或 高 / 中 / 低 → 优先级；编号列 → 编号；表格行序 → 排序。
  - 新增三种情况：没有编号列时，从名称拆出编号（「F1 xxx」「F-02、xxx」）。正文里有这条功能自己的小节时（先按编号找，再按名称找；跳过同名的业务规则小节），小节正文并进描述，小节里的「验收」块补进验收标准。没有说明列时，认不出的列以「- 列名：值」并进描述。
  - 整份文档一条验收都没有时，不报错，拆解预览和确认后提示「本文档没有验收标准列，建议补充」。
  - 拆解预览每行显示描述首句，悬停可看取自哪个小节。功能详情里「第 N 节 第 M 条」的定位，老数据没存编号时也会从标题里拆出编号来找。
- **回填已有功能**：新增 `POST /api/fde/requirement-docs/:id/backfill-functions`，仅管理员可用。
  - 按当前正文重新解析，先按编号、再按标题配对。只给空字段补值：描述、验收标准、编号；排序只在该文档的功能从未排过序时补；优先级只在功能还是默认「中」、文档又明确写了别的时补。手工改过的内容一律不覆盖。
  - 返回 `{matched, filled, skipped, unmatchedItems, unmatchedTasks, changes, warnings}`，写审计 `REQDOC_FUNCTIONS_BACKFILL`。可重复执行，第二次 `filled=0`。
  - 文档详情「功能清单」页签多一个「补齐缺失的描述与验收」按钮，二次确认写明只填空。
- **就地修改**：点单元格直接变成下拉或日历，不用打开表单。
  - 功能列表：负责人、完成时间、状态、优先级；标题前显示编号，下面显示描述首句。
  - 看板卡片（功能页和项目看板）：右下角头像点开换人，日期点开改日期（今天 / 明天 / 本周五 / 下周一快捷键），点它们不会打开功能弹窗。
  - 规划页：右侧节点、左侧和按文档分组里的功能，以及规划页列表视图。
  - 功能弹窗：负责人、优先级、完成时间。
  - 改完立即保存并提示（如「已指派给 王工」）；失败回滚原值并提示原因。手机上点击区不小于 32px。
  - 候选人：本项目成员在前，再是本部门工程师（操作人不在任何部门时为全部在职工程师），可按姓名或工号搜索。没有查看功能权限的人不出现。新增 `GET /api/fde/projects/:id/members?q=&dept=` 和 `GET /api/fde/tasks/assignable?projectId=&q=`。
- **批量修改**：列表勾选后顶部出现操作条：批量指派、批量完成时间、批量优先级、批量状态。确认框写明「影响 N 条」。
  - 走新接口 `PATCH /api/fde/tasks/bulk {ids, set}`，一次事务，一次最多 200 条。有任何一条不在你的范围内返回 404；改成「已验收」时有任何一条不满足验收条件返回 403，整批不改。
  - 只改真正变了的，每条写审计 `TASK_BULK_UPDATE`（含改前 / 改后），并照常发指派通知、写动态。
- **审计**：`PUT /api/fde/tasks/:id` 改了负责人、完成时间、状态或优先级时写 `TASK_UPDATE`（含改前 / 改后、来自就地修改还是表单）；指派给不可指派的人返回 400。
- 看板此前没有拖拽改状态，本版也没有加。
- 无数据库迁移。

## 0.7.8

### 需求文档在规划页和筛选里一定看得见；顶栏显示版本号
- **起因**：老板两次反馈「上传了需求文档，审批也通过了，规划页左侧和下拉框里还是没有它」。查平台库：文档 RD-0001「华丰健康生产需求文档V1.1」已批准，挂着 8 个功能，在项目 2「德驰汽车 MES 二期实施」。创建、拆解、提交、批准都由管理员账号在 30 秒内完成，管理员能看全部项目，所以不是权限问题。规划页左侧和项目看板的下拉只列**当前项目**的文档，在别的项目页面里自然看不到它。另外，一直开着的标签页还在跑旧版页面，也会造成同样的现象。
- **自己提交的文档永远可见**：`GET /api/fde/tasks/filters` 在项目范围之外，额外列出自己创建或提交的文档（比如之后被移出了项目成员），带项目名，全局下拉里标「我提交的」。已删除的文档、已删除项目里的文档不列。其余可见规则不变。
- **缓存**：后端托管的页面壳（index.html）改为 `Cache-Control: no-store`；带 hash 的静态资源照常缓存。顶栏右侧常显版本号 `v0.7.8`（取自 edition 接口，手机上也显示）。标签页切回前台时（最多一分钟一次）会重新查一次服务端版本；与页面自带的版本不一致时，版本号标橙，点一下重新加载。
- **规划页左侧**：原「全部需求文档」一行改名为「全部功能」，含义不变：它是按文档分组的全部功能，计数 = 各文档功能数之和 + 手工创建。顶部和「+ 新建需求文档」按钮固定在顶部，有权限就一直显示。项目里一份文档都没有时，显示「本项目还没有需求文档」、上传按钮，以及「你名下可见的文档 N 份（其他项目）」；N > 0 时另给「查看全部需求文档」链接。页面首次加载就是空的，会多一行小字「界面版本 v0.7.8」。
- **诊断**：`/tasks/filters` 新增 `debug: { userRole, scope (ALL / OWN_PROJECTS / OWN_RECORDS), visibleProjects, docsInScope, docsByOwnership }` 和 `otherProjectDocs`（带 projectId 时返回）；地址带 `?debug=1` 时，规划页左侧底部显示这一行。
- **手机顶栏**：加了版本号后标题不再被挤成一字一行，改为一行显示、超出省略；头像保持圆形。
- 无数据库迁移。

## 0.7.7

### 需求文档可以删除和作废；已批准的作废要走审批
- **起因**：老板要求「需求文档需要有移除或者作废的功能，同样也要审批，如果是草稿的就不要审批了」。
- **草稿 / 已驳回：直接删除，不审批**。提交人本人、创建人、管理员、项目负责人可以删，其他人返回 403。删除是软删，文档从列表消失，在状态筛选「已删除」里能找到，管理员可以恢复。文档下已经拆解的功能不删除，改为手工创建；恢复文档时这些功能会挂回来。删除前的确认框写明「文档与已拆解的功能都不会被删除，功能会转为手工创建」，并显示受影响的功能数。
- **审批中：先撤回再删**。直接删除返回 409，提示先撤回。
- **已批准：只能申请作废，必须审批**。申请时填原因（至少 5 个字），再选已拆解功能的处理方式：「保留功能，解除绑定」或「功能一并归档」。弹窗里显示影响条数，例如「该文档下 3 个功能将被解除绑定」。审批人是管理员、总经理或本项目负责人；申请人本人在这些人里的，可以自己批（审批轨迹标「自批」，与 0.7.3 规则一致）。工程师不能申请作废。同一份文档已有作废申请在审批中时，再次申请返回 409。
- **作废通过**：文档状态变为「已作废」，并且只读，不能再评论、标注、改内容、拆解或排计划。详情页顶部显示红条：已作废、原因、时间、批准人、功能怎么处理的。选「解除绑定」的，功能保留在看板上，卡片、列表和功能弹窗显示灰标「来源文档已作废 · RD-xxxx」，点开仍能看到并打开原文档；文档详情的功能清单只读列出当时解绑的功能。选「一并归档」的，功能状态改为已归档，看板默认不显示，在归档里能找到。
- **作废驳回**：文档保持已批准，驳回需要填写意见，审批轨迹记「申请作废」和「驳回作废」两条，申请人可以再次申请。
- **审批中的展示**：详情页显示黄条「作废审批中」，包括申请人、时间、原因和处理方式；有审批权限的人在黄条上直接批准或驳回。
- **筛选**：文档列表和规划页左侧默认不显示已作废的文档，各有一个「显示已作废」开关。功能看板和项目看板的需求文档筛选里不再出现已作废的文档。文档列表的状态筛选新增「已作废」「已删除」。
- **修复**：需求文档详情在同一页面里从「已批准」变为其他状态后，功能清单的「编号」列会整列空白（表格列增减时没有重建），已修复。
- **接口**：新增 `DELETE /api/fde/requirement-docs/:id`、`POST /:id/restore`、`POST /:id/void-requests`、`POST /:id/void-requests/:rid/approve`、`POST /:id/void-requests/:rid/reject`。列表支持 `status`（含 `VOIDED` / `DELETED`）、`includeVoided`、`includeDeleted`。列表和详情多返回删除 / 作废信息、`voidRequest` 和当前用户可做的操作 `viewer`；详情另返回 `voidRequests` 和 `detachedFunctions`。`GET /api/fde/tasks/filters` 默认不含已作废的文档，`includeVoided=1` 才列出。功能列表和详情多返回 `fromVoidedDoc` 和 `detachedDoc`。审批轨迹新增 `VOID_SUBMIT`、`VOID_APPROVE`、`VOID_REJECT`。新错误码：8311 `VOID_PENDING`、8312 `DELETE_NOT_ALLOWED`、8313 `DOC_VOIDED`。
- **数据库**：迁移 `20261219000000_doc_void`。`requirement_doc` 加 `deleted_by`、`voided_at`、`voided_by`、`void_reason`、`void_handle_functions`；`tasks` 加 `detached_doc_id`、`from_voided_doc`；新表 `doc_void_request`。

## 0.7.6

### 规划页按需求文档组织，功能在弹窗里看，各处文档筛选数字一致
- **起因**：老板反馈四件事：① 从需求文档点开功能会跳到功能页，应该弹窗；② 上传或批准后的需求文档在规划页看不到，也没法在规划页新建；③ 规划页左边的筛选和右边对不上，项目看板没有需求文档筛选；④ 界面上还有「里程碑」。根因是规划页左侧、项目看板筛选、功能弹窗等几处名字写着「需求文档」，数据却还是里程碑。
- **规划页左侧**：改成本项目的需求文档列表，和看板筛选用同一个接口 `GET /tasks/filters?projectId=`。每份文档显示状态徽标、「N 个功能」和批准日期。排序是已批准在前，再按批准日期从新到旧，草稿排最后。文档多于 3 份时出现标题搜索。顶部「全部需求文档」显示合计，底部「手工创建」显示没挂文档的功能数。选中的文档（比如刚上传、排在最后的草稿）会自动滚进列表可视区。
- **就地新建需求文档**：左侧「+ 新建需求文档」直接弹出上传框，不离开规划页。上传成功后列表刷新并自动选中新文档，地址写成 `?doc=<id>`。
- **规划页右侧**：选中文档时只显示该文档的功能，按清单编号自然排序（W-01、W-02、W-03、W-10），没编号的再按原顺序。路径图节点上显示「S-01 · #123」，跨文档的前置节点标「来自其他文档」且不计数。没选文档时按文档分组列出全部功能，每组可折叠，组头有功能数、完成数和「只看这份 →」，最后是「手工创建」组。点卡片弹出功能详情。
- **0 个功能的文档**：选中后显示「这份文档还没有拆解功能」和「去拆解功能」按钮，点了打开该文档的功能清单。
- **数字一致**：同一份文档在规划页左侧、右侧、功能看板下拉、项目看板筛选结果里的功能数相同，都来自 `/tasks/filters` 的同一口径（不含归档和已删除）。新增 `doneCount`（已完成 / 已验收），和规划页统计的「完成」一致。
- **项目看板**：原来的里程碑下拉换成需求文档多选，带状态徽标和功能数，选多份时显示合计，筛选写进地址 `?docs=1,2`，刷新和分享都保持。规划页「看板」按钮会把当前文档带过去。项目详情的栏目也写进地址 `?tab=`。
- **功能弹窗**：需求文档详情的功能清单里，点功能标题或「打开功能 →」都弹出功能详情，不跳页，关掉后停在原位置。弹窗里能看状态、负责人、工时、验收标准、来源文档那一条原文，有权限可以直接改状态。手机上弹窗全屏。功能列表页的行为不变。
- **里程碑退出界面**：规划页的里程碑轨和里程碑节点删除；项目看板、功能看板、功能新建/编辑框、「已确认需求生成功能」弹窗、功能详情、项目进展的里程碑选项或字段去掉。项目进展的「交付节点」泳道改按需求文档统计。规划页 AI 助手的「生成」页签（按里程碑生成草案）删除，「建议依赖」和「解读」按当前文档范围工作。帮助文档「规划」重写，其他文档里指向它的链接同步改名。里程碑数据表和接口保留（只读历史），`/admin/milestones` 仍是「已并入需求文档」提示页。工时页和创意中心「转为里程碑」暂未改动。
- **接口**：`GET /api/fde/tasks/filters` 每份文档多返回 `doneCount`。`GET /api/fde/projects/:id/roadmap` 的节点多返回 `requirementDocId`、`docItemNo`、`sortOrder`。`POST /api/fde/decomposition/suggest-dependencies` 和 `POST /api/fde/decomposition/explain` 的请求体支持 `requirementDocId`。

## 0.7.5

### 刚批准、还没拆解功能的需求文档也能在筛选里选到
- **起因**：老板实测，上传需求文档并审批通过后，「功能看板」的需求文档筛选里找不到这份文档，没法按它分类。原因是 0.7.4 的筛选接口只列出已经挂了功能的文档，而刚批准、还没拆解的文档功能数是 0，被漏掉了。
- **筛选下拉**：现在会列出你能看到的项目下所有「已批准 / 待审批 / 草稿 / 历史」需求文档，功能数为 0 的也在，名字后面标「0 条」并置灰，但仍可选。每项前面有状态徽标，已批准绿、待审批黄、草稿灰，历史为浅灰。排序是已批准在前，再按功能数从多到少，最后按批准时间从新到旧。下拉顶部显示「已批准 N · 待审批 N · 空文档 N」。已驳回的文档只在还挂着功能时列出。手机上文档名过长会截断，右侧条数不换行。
- **选中 0 条的文档**：看板不再显示一排空列，改为提示「「<文档名>」还没有拆解功能，去文档详情 → 功能清单 → 从文档生成功能」，并带「打开这份文档」按钮直达该文档。选中状态照旧写进地址 `?doc=`，刷新和分享都保持。
- **批准后可以首次拆解**：以前文档一旦批准就不能再解析和确认入库，所以「批准后再去生成功能」这条路走不通。现在已批准且还没有任何功能的文档可以做一次拆解，生成功能后恢复只读，再改仍走新版本。
- **项目规划页**：工具栏加了同样的「需求文档」筛选，只列本项目的文档，选中后路径图和列表只显示该文档的功能。选中 0 条的文档时同样显示引导，选中状态写进地址 `?doc=`。
- **小修**：从项目详情点「新建需求文档」上传后，现在会直接打开新文档，以前会落回需求文档列表。
- **接口**：`GET /api/fde/tasks/filters` 的 `requirementDocs` 每项多了 `legacy` 和 `approvedAt`，并新增 `approvedCount`、`pendingCount`、`emptyCount`（另有 `draftCount`、`legacyCount`）。`GET /api/fde/tasks?requirementDocId=<还没有功能的文档>` 返回 200 和空列表。规划视图走 `GET /api/fde/projects/:id/roadmap`（没有单独的 `/plan` 接口），现在支持 `requirementDocId=<id>|none`，可与 `milestoneId` 同时用（取交集），响应多返回 `requirementDoc`。文档不属于该项目或已删除时返回 404，参数不合法返回 400。

## 0.7.4

### 功能和需求文档互相看得见，功能看板能按需求文档筛
- **起因**：老板反馈「从需求文档生成的功能没和文档绑定」「文档批准后，功能看板的筛选里没有需求文档」。实际上数据一直是绑定的（功能上存着来源文档和文档里的编号），缺的是页面上显示和筛选。
- **功能列表**：新增「来源文档」列，显示「RD-0002 装箱系统 需求文档 v1」，点了进文档并高亮这一条。没挂文档的功能灰字显示「手工创建」。标题过长时最多显示两行，悬停看全名。看板卡片标题下面也加了一行来源文档，单行截断。
- **功能详情**：顶部改成「来源文档：<标题> · 第 4 节 第 3 条」，下面一行是文档里这一条的原文（表格行或列表项）。点了回到文档，并高亮清单和正文里的这一条。章节号优先用标题自己写的编号（「四、功能清单」就是第 4 节，作者跳号也不改口），没写编号时按顺序数。正文改过、对不上的，只显示文档标题。手工创建的功能显示「来源文档：手工创建」。
- **功能看板筛选**：新增「需求文档」多选下拉，每项显示文档名、所属项目和功能数，另有「手工创建」一项。选了项目时只列该项目的文档。筛选状态写进地址 `?doc=408,527`，刷新不丢；点「重置」恢复全部。手机上下拉宽度跟输入框一致，折叠的筛选按钮会显示「已筛 N 项」。
- **需求文档详情**：功能清单每行加「打开功能 →」，直接弹出功能详情。负责人姓名改由后端给，负责人离开项目后也能显示。
- **接口**：`GET /api/fde/tasks` 支持 `requirementDocId`（逗号多值；`none` 表示手工创建），每条多返回 `requirementDoc: {id, docNo, title, itemNo, status, deleted} | null`。新增 `GET /api/fde/tasks/filters`，返回 `requirementDocs: [{id, docNo, title, status, projectId, projectCode, projectName, count}]`（只列有功能的文档，按 count 降序）和 `manualCount`。`GET /api/fde/tasks/:id` 的 `requirementDoc` 多了 `itemNo`、`deleted` 和 `excerpt: {sectionTitle, sectionNo, index, line, text}`。`GET /api/fde/requirement-docs/:id` 的 `functions[]` 多了 `taskStatus` 和 `assigneeName`。看板一直用的是 `GET /tasks`，没有单独的 `/tasks/board` 接口。

## 0.7.3

### 管理员与项目负责人可以批准自己提交的需求文档
- **口径变更**：按老板 2026-12-13 口径，**覆盖**需求文档 v1.3 §4.6「同一个人不能既提交又批准」。管理员（ADMIN）、本项目负责人（项目的负责人字段指向本人）、总经理（角色码 `GENERAL_MANAGER` 或后台角色名「总经理」；FDE 目前没有内置这个角色）三者满足其一，就能批准自己提交的需求文档。
- **其余角色不变**：MANAGER 角色但不是本项目负责人的（如商务），提交后自己批准仍是 403 `SELF_APPROVAL_FORBIDDEN`（8302）。工程师本来就没有审批权限点，仍是 403（1003）。撤回与驳回规则不变。
- **留痕**：自批那条审批记录 `doc_approval.selfApproved = true`（新列，迁移 `20261218000000_doc_approval_self_approved`，存量默认 false）。审计 `REQDOC_APPROVE` 的 details 写 `selfApproved`、`selfApproveBasis` 和 summary「自批（ADMIN）」/「自批（项目负责人）」。导出的审批轨迹写「批准（自批）」。
- **接口**：详情多返回 `viewerSelfApprove: { allowed, basis }`；`approvals[]`、列表的 `lastDecision`、approve 响应的 `approval` 都带 `selfApproved`。
- **页面**：能自批的人在自己提交的文档上看到「批准（自批）」按钮。悬停和标题下方的小字说明：「你是管理员或本项目负责人，批准会记入审批轨迹并标记为自批」。审批轨迹里自批那条带「自批」标签，头部写「批准：某某 · 时间（自批）」。不能自批的人仍然只看到「已提交，等项目负责人或管理员评审」。

## 0.7.2

### 需求文档「功能清单」解析兼容真实写法
- **不再只认「## 四、功能清单」**：按顺序尝试，命中即停。① 标题含「功能清单」取其下第一张表；② 同义标题（功能 / 需求 / 范围 / 交付内容 / 本期交付 / 系统功能 / 业务功能 / 功能点 / 功能项 / 需求项，含「功能」的优先）；③ 全文找一张认得出名称列、行数最多的表；④ 没有表格时，按「- F1 xxx」「1) xxx」「【P0】xxx」「「名称」xxx」这类列表逐项生成，编号取前缀，名称取首句。
- **排除误伤**：标题含「非功能」「不在范围」「背景」「术语」「修订记录」的章节（含子章节）里的表和列表不用；文档标题（唯一的一级标题）不当作功能章节。
- **列名更宽容**：名称 / 功能名称 / 功能 / 需求 / 需求名称（没有名称列时，「描述」当名称）；说明 / 描述 / 备注 / 内容；验收标准 / 验收 / 完成标准 / 判定标准；优先级 / 优先 / 级别；编号 / 序号 / 编号/ID / No.。其余列忽略，缺列不报错，只有缺名称列时这张表才不算。
- **接口**：`POST /requirement-docs/{id}/extract` 多返回 `strategy`（S1–S4）、`sectionTitle`、`tableHeader`、`skippedHeadings`。都找不到时仍是 422 `NO_FUNCTION_TABLE`，`details` 里带文档全部标题（及跳过原因）和建议文案。
- **页面**：解析结果顶部显示来源，如「从「## 三、功能需求」解析出 12 条（按表格）」，并列出跳过的章节。一条都没解析出来时不再只弹错，给三条路：① 把标题改成含「功能」② 做成四列表格 ③ 手工逐条添加（之后照常「确认入库」）。LEGACY 文档仍只读。

## 0.7.1

### 「工时」菜单放回
- **菜单**：项目交付组重新有「工时」，排在「功能」之后。顺序为：创意中心 · 周 OKR · 需求文档 · 项目管理 · 功能 · 工时 · 客户管理 · 知识库 · 开发上手。有 `timesheet.view` 就能看到，管理员、经理和工程师默认都有。
- **工时页**：去掉「工时已并入功能，此处仅查看历史」，换成中性说明「我的报工：按周查看自己填报的工时；单条工时也可以在功能详情里填」。「报工」按钮恢复，按原权限显示。看他人的工时、审批和导出也按原权限。
- **两个入口并存**：功能详情里的「实际工时」保留不变。

## 0.7.0

### 定位重构：从「报工时台账」改为「以需求文档为节点的交付管理」
- **要求文档 v1.3 落地**：里程碑被需求文档取代，任务改称「功能」，子任务改称「实现细节」。菜单最终形态＝我的工作台 / 项目交付（创意中心 · 周 OKR · 需求文档 · 项目管理 · 功能 · 客户管理 · 知识库 · 开发上手）/ 设置。
- **需求文档**：支持 Markdown / Word / PDF 上传与在线阅读，原件一律保留；在线写 Markdown 左写右预览；文档级与行级评论（不可删除，只能标记已解决，可 @ 人）；审批状态机（草稿 → 待评审 → 已批准 / 已驳回，提交人不能自己批），审批轨迹不可改并随导出带出。
- **功能拆解**：解析「## 四、功能清单」表格生成草稿，人工确认后落成功能；文档详情可跳回原文对应行；功能支持拖拽排序、键盘与触屏上下移动、计划粗排（本周 / 下周 / 本月或具体日期）。
- **交付三视图**：今日（完成 / 推进中 / 阻塞）、本周（完成数 / 计划数 / 按人分布 / 未完成原因）、本月（完成率 / 按需求文档归集 / 延期清单），数据源统一为 delivery_log 流水，不回算。可导出交付清单 CSV/MD（十列中文表头，可直接发客户）。
- **项目总结**：四个数 + 完成率，交付了什么 / 没交付什么 / 卡在哪，一句话总结可保存并导出 Markdown。
- **历史数据**：已完成任务批量 ARCHIVED；每个项目一份 LEGACY《历史需求文档》，历史任务全部挂入，迁移幂等（第二次跑 0 变更），孤儿 0。
- **模块下线**：想法 / 资产 / 技能 / 派工 / 通知 / 工时入口下线（接口与数据保留，直连显示「已并入 XX」提示页），工时并入功能「实际工时」字段。
- **文档标注**：正文选中即可高亮（只标不评论），可查看与标记已解决。

## 0.6.7

### OKR 进展录不进去（复盘周被连带锁死 / 没有计划时无提示）
- **复盘周（REVIEW）能录进展了**：原来「加进展」的输入框绑在「计划可编辑」上，计划一锁（二级确认或复盘周）进展框就消失，只剩只读。现在进展单独按「可写进展」判断：本人 + 已提交 + 未归档即可录。
- **本周没有计划时给明确提示**：不再是空白页，显示「本周（Wxx）还没写 OKR」+「写本周 OKR」按钮；看别人时显示「TA 本周还没提交 OKR」。
- 后端补断言：复盘周本人写进展 200，归档周写进展明确报错。

## 0.6.6

### 管理员能看见、能审批所有人的 OKR 变更申请
- **审批范围**：管理员可以批准/驳回任何人的变更申请，包括自己计划上的、自己提的那条（原来会被「不能审批自己」挡住）。审批记录里标 `selfDecide`。
- **看得见**：团队周 OKR 页顶部「变更待批」不再依赖团队数据是否加载、不再只看当前周——所有周的待批申请都在里面，每条显示周次与「谁提的 → 谁的计划」。
- **我的 OKR 页**给管理员一条蓝色入口：「有 N 条变更申请待你审批 · 查看」。
- 主管规则不变（仍不能审批自己提的申请）。

## 0.6.5

### 计划上限可配 + 管理员自确认
- **计划上限进系统设置**（系统设置 → OKR → 计划上限）：每人每周最多几个 O（1–10，默认 3）、每个 O 最多几条 KR（1–20，默认 10）。改完立即生效，已提交的周不受影响；编辑器与批量导入的上限提示跟着变。
- **管理员可以确认任何人的 OKR，包括自己那份**：管理员的计划不再卡在「等主管确认」；自确认在修改记录里标记为管理员确认。
- 能力矩阵权限（0.6.4 内容一并发布）：所有人可见、工程师只看自己，只有管理员能改。

## 0.6.4

### 能力矩阵：人人能看自己，只有管理员能改
- 侧栏「团队 → 能力矩阵」对所有人可见。工程师只看得到自己那一张卡（只读），组长/主管能看本团队但同样不能改，管理员照旧可以点格子改等级、确认候选。
- 后端同步收紧：读接口登录即可访问（工程师只返回自己那条），两个写接口只认 ADMIN。
- 只读态去掉点击改等级的交互与「确认候选」按钮，页面顶部写明「能力矩阵由管理员维护」。

## 0.6.3

### 完成本周不再被一个人卡住
- **主管可以直接给没交自评的人打分**（不再要求"员工先交自评"），评的是这周做到几分。
- **「完成本周」只卡"已交自评但还没打主管分"的人**；压根没交自评的人不再阻塞归档，改为在归档结果里点名（`pendingSelfScore`），界面上提示「张三、李四 未交自评，本周按未评归档」。
- **ADMIN 可选强制归档**：二次确认弹窗里可勾「仍然归档（跳过已自评未打分的 O）」，默认不勾；勾了才带 `allowUnscoredSelfScored=true`，并记 audit `OKR_CLOSE_WITH_UNSCORED`。
- 团队页周进度补「未交自评 N」（点开是名单），自评列未交显示灰字「未交」。

## 0.6.2

### OKR 二级确认与修改记录
- **二级确认**：员工先「确认」本周 OKR，组长/管理员再「确认」，两级都点过这周计划才锁定。
- **锁定后不能直接改**：本人与主管都不能直接改计划，只能提「变更申请」（必须写原因），主管批准后才生效；同一周同一人只能有一条待批申请。
- **修改记录**：计划层的每一次调整都留痕——谁、什么时候、改了哪一条（O2.KR3）、原来是什么、改成什么、为什么；确认、变更审批也各记一条，可随时在「修改记录」里查。
- 进展、完成、自评、主管评分不算「改计划」，照常可写，不锁。

## 0.6.1

### 精简（按老板 11-22 意见）
- **去掉四个模块**：负载、按子项目一份的项目 OKR、独立每日总结页、决策记录。侧栏二级菜单 25 → 21 项。
- **本周项目计划**：周 OKR 顶部一份整体计划（一周一份，不再按项目拆分），可粘贴/上传 .md/.docx，经理可改、全员可读。
- **每日总结并入看板**：在「我的今日」写一句，系统自动把当天 KR 进展归并到上面。
- **去掉子项目维度**：O 不再挂项目，团队页只按人看，导出只保留 明细/汇报/团队 三项。

## 0.6.0

### OKR P1 三项
- **导出**：按周期导出 Excel（明细 + 汇总两个 sheet）与 Word 汇报；支持按人 / 按团队 / 按项目；免提交名单不进团队导出；工程师只能导自己。
- **决策记录**：「交付 → 决策记录」，决策挂到 O 与项目上，可搜、可按时间范围看、可被新决策取代、撤销必须写原因；O 卡片能看到这 O 上的决策。
- **连续未达成预警**：O 连续 2 周未达成标黄、3 周标红并置顶；逾期卡点会升档；每天提醒一次（WARN 通知本人，CRITICAL 通知本人 + 直属主管），同一 O 同一周不重复发。

## 0.5.9

### OKR 4.0–7.0（团队反馈的四组能力）
- **项目周 OKR 文档**：一周一项目一份 Markdown，全员可读；经理/项目成员可编辑；支持上传 .md/.docx 自动抽正文。
- **每日进展总结**：自动把当天 KR 进展归并成摘要，人补一句即可；主管能看到"今天谁有 OKR 没写总结"并提醒。
- **周状态与催交**：团队页一条进度（已提交/已自评/已打分 x/N），展开是每人一行；一键催交只发给未完成的人，免提交名单跳过，同人同周只催一次。
- **O 结构化挂项目**：一个 O 可挂多个项目；团队页支持按人/按项目切换；项目详情可看本项目本周全部 O。
- **阶段型 KR（MILESTONE）**：阶段名 + 计划日期 + 勾选，逾期自动标红并置 AT_RISK。
- **卡点与风险**：O/KR 可填卡点、卡在谁、依赖截止日、风险等级；填了卡点必须写清卡在谁与何时；到期未解除每天提醒责任人与卡点人。
- **编计划提效**：从上周复制（保留结构/目标值，清空进度）、粘贴 Markdown 批量建 O/KR（可预览）、个人模板。

## 0.5.8

### OKR 主管评分开放
- **部门主管（MANAGER）可以打主管分**：只能给自己团队的成员打分，跨团队 403；老板（ADMIN）不受团队限制。
- **归档仍只给老板**：「保存并完成本周」只有 ADMIN 可用；主管只有「保存评分」，界面提示归档由老板完成。
- `TEAM_LEAD` 不开放打分；主管评分字段仍只对本人、本团队主管与老板可见。

## 0.5.7

### OKR 操作与口径优化
- **每条 KR 直接的完成/未完成按钮**：不用再在「记进展」里勾。未完成会写 `MISSED` 并保留已填进度，完成会把值推到目标。
- **自评不限时间**：计划已提交且本周未归档，任何时候都能提交自评；提交前要求每条 KR 都有明确状态（完成或未完成+进度），缺哪条会点名提示。
- **主管评分不限时间**：员工交自评后即可评；新增「保存并完成本周」，只有全部 O 都打过主管分才允许归档；归档后计划/进展/自评/评分全部只读。取消按时间自动归档。
- **OKR 免提交名单**：系统设置 → OKR，从用户列表勾选不需要提交周 OKR 的人；名单内不计迟交、不进团队列表与统计。

## 0.5.6

### OKR 补录
- **任意周都能新建/补录自己的 OKR**：可建范围从「本周/下周」放开到「本年第 1 周 ~ 下周」；超过下周仍拒绝，防止造出远期周期。
- **补录已过完的周**：新建时按「重开」处理（`reopenedAt` 留痕），不会被时间瞬间推成已归档；提交记 `LATE`，视图给 `backfilled`。
- **空态不再是死路**：本周/下周显示「新建本周 OKR」，过去周显示「补录这一周」（顶部提示原截止已过、记为迟交）；看他人时显示「<姓名> 这一周没有提交 OKR」，有代管权限时显示「代 <姓名> 补录」。
- **周切换器边界**：只能翻到「本年第 1 周 ~ 下周」，越界箭头置灰。
- 修复周切换行在 1440 宽被拉满整屏、待提交角标位置偏移。

## 0.5.5

### OKR 2.0
- **主管代操作**：ADMIN / MANAGER / TEAM_LEAD 可代员工新建与修改计划、写进展、改自评；每条记录留 `operatorId`，界面常驻提示「正在编辑 <姓名> 的 OKR · 由 <我> 代填」，提交按钮变「代 <姓名> 提交」并二次确认。**评分仍只给 ADMIN。**
- **帮员工导入本周文档**：`POST /api/okr/plan/draft-from-file`，支持 `.md/.txt/.docx`（≤2MB），解析成该员工的 O/KR 草稿，永不自动提交。
- **全员可见他人 OKR**：工程师也能看团队与他人的 O/KR/进展/自评；**主管评分字段只对本人与 ADMIN 返回**。
- **顶部头像筛选人**：选择某人即切到其视图，`?userId=` 保持；手机下拉 160px、44px 点击区。
- **团队列表点进详情**：新增 `/admin/okr/person/:userId` 个人页。
- **按周/按年统计**：个人页头部五项指标 + 年度汇总 + 周度折线 + 每周完成情况；条形口径统一为 KR 条数比（与「完成 2/5」一致），加权完成度单独标注。
- 修复：代编辑页同一人名重复显示；未提交的周不显示并给出说明。

## 0.5.4

### 新增
- 任务状态流转加抢单互斥：`POST /tasks/:id/status` 改为先读后条件更新，两人同时开工只有一个成功，抢输方拿到 `409 / code 9010`（带当前状态与负责人），不再是静默覆盖；未指派任务置「生产中」会自动把负责人落成本人。

### 开发包（fde-dev-kit）
- 补任务取舍排序（URGENT/HIGH 优先、逾期先救、一次一个主任务）；抢单 409 换任务；返工/退回接续（禁止重建同标题任务）；留痕最低标准（开工一行、收工 3-5 句、会话摘要可贴正文不贴）。
- 补数据红线：禁连客户生产库/真实库，客户数据不进提交/日志/截图/会话；README 补 Key 90 天轮换与工时口径。
- 自动调度（原巡检模式）降级为**默认不启用**，日常由管理者统一调度；移除单轮预算硬指标，保留「连续 3 轮无产出就停」。
- 修正读任务说明：`get_task` 不含子任务与评论，须配合 `list_subtasks` / `list_task_comments`。

## 0.5.3

### 修复
- 项目详情「会议记录 → 梳理需求」点不动：前端 API 封装里缺 `projectRecords.extractRequirements`，点击抛 `is not a function`。补上封装（POST `/api/fde/project-records/:pid/records/:rid/requirements/extract`，超时 180 秒，LLM 抽取慢），并补 2 条前端单测。

# 更新日志

## 0.5.2

### 修复
- **工时放回侧栏**（团队组第五项）：`/admin/timesheets` 一直可用、历史数据都在，只是 0.5.0 把菜单摘了
- 工时页顶部提示改成 info 口吻：「任务详情里的『实际工时』更轻，适合随手记；这里适合按周汇总、报工与审批、导出月报」

## 0.5.1

主题：**上传对话文件**（Claude Code / Codex / 通用），以及配套的格式容错。

### 新增
- `POST /api/devlog/upload`：multipart 多文件上传，单文件 50MB、一次最多 20 个；按 uid 幂等（同一文件重复上传只更新不新增）
- 支持格式：Claude Code `*.jsonl`（含 `sessionId`）、无 `sessionId` 的 CC 风格 jsonl（按通用对话解析，uid=`upload:<hash>`）、Codex `rollout-*.jsonl` / `*.log`、带「用户:/助手:」的 `.md/.txt`、通用 `[{role,content}]` JSON
- 支持压缩：`.zst` / `.gz`，也按魔数识别没带扩展名的压缩内容（116MB 会话压到 23MB 即可上传）
- 上传后自动出摘要（模型优先、规则兜底），写 `createdBy` = 当前用户；ADMIN 可指派给某工程师
- 会话页「上传对话」弹窗：拖拽 + 多选、阶段/项目可选、逐文件结果（来源/阶段/轮数/摘要首句）、失败单列原因

### 修复
- 没有 `sessionId` 的 JSONL 不再被丢弃
- 识别失败时给出可诊断文案（缺什么字段、首行长什么样）

### 测试
后端 756 → **767**；前端 142 → **145**

## 0.5.0

主题：**开发团队操作台 + 全生命周期会话回流**。菜单从 20+ 项收到 5 组；新增团队四屏；需求/方案/编码/测试/复盘五个阶段的 AI 会话都能进平台，并沉淀成经验、单向同步到 Obsidian。

### 会话回流（新）
- 数据模型 `dev_conversations` / `dev_conversation_events` / `dev_experiences`；**正文入库**并在入库前脱敏（sk-/Bearer/password=/私钥块/mysql 连接串），命中记 `body_redacted`
- `POST /api/devlog/conversations`：按 uid 幂等，批量上报，单条失败不影响其它条
- 查询：列表默认不带 body，`withBody=1` 才返回；按项目/人/阶段/来源/关键词过滤
- `POST /api/dev/conversations/:id/link` 关联项目/任务/阶段；`GET /api/projects/:id/timeline` 一个需求的一生（五阶段分组）
- 平台助手每轮对话自动 upsert 成 `PLATFORM_ASSISTANT` 会话
- `POST /api/dev/conversations/paste`：粘一段对话即可入库（同文本幂等）

### 经验与同步（新）
- AI 摘要（模型优先、**规则兜底**，返回 `mode`）；抽决策/坑/产出/标签，只有阶段为空时才回填建议阶段
- 经验条目：从会话一键生成，可改；`PATCH /api/experience/:id`
- **Obsidian 单向同步**：写 `07.FDE经验/<项目|未归类>/<日期>-<标题>.md`（frontmatter 全字段），重复同步覆盖同一文件，改名时清理旧文件；系统设置里可改 vault 路径；只写不读

### 团队管理（新）
- 组长层：内置角色 `TEAM_LEAD`（dataScope=TEAM）；`team.view` / `team.view.all` 两个权限点；**评分权仍只给 ADMIN**（组长能看不能评）
- 四屏：成员卡片 / 负载看板（负载 = 进行中任务 ÷ 5，≥100% 黄、≥150% 红）/ 承诺 vs 交付（只在嘴上 / 可能在别处干 / 方向漂移，**不排名不打分**）/ 能力矩阵（人工 1–5 + 会话派生候选 + 单点风险）

### 导航与今日页
- 菜单五组：我的今日 / 团队 / 交付 / 经验 / 设置（一级 5 组、二级 ≤12 项）
- 我的今日：我的任务 / 等我处理 / 本周承诺 / 最近会话 + 快捷入口（新建任务、记一笔会话、AI 助手）
- 工时降级成 `Task.actualHours`；工时页面从菜单移除、路由保留并提示已并入任务

### 采集器（新）
- `scripts/devlog`：`yh-devlog hook | import <path> | sync --days N`；解析 Claude Code jsonl 与 Codex 日志；客户端脱敏 + 熔断队列；`Stop` hook 一行接入
- 实测：116MB / 23868 行的真实会话导入成功（截断到 200 条消息），重复导入只更新不新增

### AI 助手
- 新增五个工具：`capture_conversation` / `link_conversation` / `search_experience` / `project_timeline` / `today`；写操作仍先出草稿卡片、人确认后走正常接口

### 测试
后端 683 → **756**；前端 108 → **142**；助手集成测试在无 `FDE_LLM_STUB` 的环境下改为 skip（原来会 fail）

## 0.4.4
- AI 助手入口从侧栏挪到顶栏右上角（带文字的按钮，主色描边；手机为 44×44 图标），右下角悬浮药丸去掉，只保留一个入口
- 创意中心、周 OKR 从一级菜单并入「项目交付」，分别排第一、第二
- 二级菜单默认展开（default-openeds 全量、unique-opened 关闭）；手动收起后在页面间跳转保持收起
- 侧栏顶层简化成「我的工作台 + 项目交付 + 基础配置」

## 0.4.3
- OKR 快速录入：每个 O 里「批量粘贴」KR，一行一条，自动去序号、可预览可调序，插入后仍可手改
- 贴周报生成：整段粘周报 → 出 1–3 个 O / 每 O 1–4 个 KR 的草稿，按 KR 条数分权重合计 100，人改完自己提交
- 模型优先、规则兜底：没配模型或调用失败时按「目标 ｜ 完成标准」结构解析，界面明示「规则解析，准确性有限」
- 边界：内容过短 / 识别不出 O / 超上限截断 / 模型超时都有明确提示；永不自动提交
- 实测：王牡丹 47 周计划解析出 3 个 O（马尔默财务模块 50 / 郭老板清单 25 / 扬宇答疑 25），权重和 100

## 0.4.2
- 助手入口：侧栏加「AI 助手」菜单项；右下角药丸文案改为「AI 助手」，首次进入有小圆点提示
- 未配置模型时直接禁用输入并说明原因，不再等发送后报错
- 新增 assistant-ui 判断逻辑与 7 条单测（前端 90 条全过，后端 648 条全过）

## 0.4.1
- 修 iPhone 安全区：viewport 加 viewport-fit=cover，AI 助手抽屉与底部固定栏留出 safe-area
- yh-app.json 声明 ui.responsive

## 0.4.0

### 周 OKR（公司管理级，与项目管理无关）
- 每人每周一份 OKR：1–3 个 O，每个 O 1–4 个 KR；O 必须至少一个 KR，权重合计 100
- 周一提交、周中追加进展、周五自评 + 老板评分；下周一自动归档，重开留审计
- 过程数据只增不改：每次进展记录改前改后的值，周五核对能看到一周怎么走过来的
- 团队视图与评分只给老板（ADMIN）；主管与工程师看不到他人的 OKR
- 助手只能写进展/数值/自评，不能代提交计划、不能代写评分

### AI 助手
- 模型从以虎 One 平台同步，管理员在「系统设置 → 大模型」选默认；未接入时可手填 OpenAI 兼容接口（仅管理员）
- 全局助手抽屉：查项目/任务/工时、全局搜索、周报与项目健康度总结
- 写操作一律先出草稿卡片，人改完点确认才落库，走的是正常业务接口
- 每次工具调用写审计与使用数据（via=ai）
