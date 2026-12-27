// 后台定时任务
import { syncDirectory } from '../services/directorySync.js'
import { syncYihuOneModels } from './yihuOneLlm.js'
import { platformEnabled } from './yihuOne.js'
import { releaseStaleRuns } from '../services/devDispatch.js'   // v2.9.0(#1162)
import { syncAllRepositories } from '../services/repoSync.js'
import { computeAllActivityScores } from '../services/projectActivity.js'
import { runDailyDigest } from './notificationDigest.js'
import { okrTick, okrMondayReminder } from '../services/okr.js'
import { okrBlockerTick } from '../services/okrBlockers.js'
import { okrRiskReminder } from '../services/okrRisk.js'
import { okr27PeriodTick } from '../services/okr27Periods.js'
import { okr27PlanTick, okr27PlanSettleTick } from '../services/okr27Plan.js'
import { okr27KrSettleTick, okr27CalcTick } from '../services/okr27Calc.js'
import { weeklySwitchOf } from '../services/okr27Switch.js'
import { okr27YearLockTick } from '../services/okr27YearLock.js'
import { okr27RiskTick, riskTickDue } from '../services/okr27Risk.js'
import { isoWeekOf } from '../services/okrRules.js'

let started = false

export function startCronJobs() {
  if (started) return
  started = true
  console.log('[cron] 启动定时任务')

  // 以虎 One 通讯录: 启动 30s 后全量一次(含团队), 之后每小时增量、每天全量(凌晨 3 点后第一次)
  let lastFullDay = null
  const directoryTick = () => {
    const now = new Date()
    const full = lastFullDay === null || (now.getHours() >= 3 && lastFullDay !== now.toDateString())
    if (full) lastFullDay = now.toDateString()
    return syncDirectory({ full })
  }
  setTimeout(() => runWithCatch('directorySync', directoryTick), 30 * 1000)
  setInterval(() => runWithCatch('directorySync', directoryTick), 60 * 60 * 1000)

  // 以虎 One 模型清单: 启动 60s 后同步一次, 之后每天一次(平台上加减了模型这里跟着变)
  const modelSync = () => platformEnabled() ? syncYihuOneModels({}) : null
  setTimeout(() => runWithCatch('modelSync', modelSync), 60 * 1000)
  setInterval(() => runWithCatch('modelSync', modelSync), 24 * 60 * 60 * 1000)

  // v2.9.0(#1162) 派工: 机器人失联释放 —— 每 10 分钟扫一次, 心跳超 2 小时的运行退回队列供其他机器人接手
  setTimeout(() => runWithCatch('devRunRelease', () => releaseStaleRuns()), 45 * 1000)
  setInterval(() => runWithCatch('devRunRelease', () => releaseStaleRuns()), 10 * 60 * 1000)

  // v2.5.5(#912) 通知每日摘要: 噪音档通知先入队, 每小时检查一次, 8 点后把「昨天及更早」的合并成每人一条(幂等: 已合并的带 digested_at)
  setTimeout(() => runWithCatch('notificationDigest', () => runDailyDigest()), 75 * 1000)
  setInterval(() => runWithCatch('notificationDigest', () => runDailyDigest()), 60 * 60 * 1000)

  // 周 OKR: 每小时一次 —— 保证本周周期存在(下周一自动生成新周期), 把过完的周归档(主管重开的不动)。幂等
  // 紧接着跑周一提醒: 自己判断「上海周一 10:00 后 + 本周 PLANNING」, 按通知表去重, 一周每人最多一条
  // 0.8.10 OKR-16: 周 OKR 已归档 / 停用的周(2027-W01 起; 2026-W53 跨年周照旧提醒, 0.8.10a)不再发「周 OKR 未提交」提醒
  const okrHourly = () => okrTick().then(async (t) => {
    const sw = await weeklySwitchOf(isoWeekOf())
    if (sw.state) return { ...t, remind: { skipped: `weekly-okr-${sw.state.toLowerCase()}` } }
    return okrMondayReminder().then(r => ({ ...t, remind: r }))
  })
  setTimeout(() => runWithCatch('okrTick', okrHourly), 20 * 1000)
  setInterval(() => runWithCatch('okrTick', okrHourly), 60 * 60 * 1000)

  // 0.8.9 OKR 2.0 周期: 每小时一次, 当年缺了补上、12 月起生成下一年(唯一键幂等, 已生成的 0 新增)
  setTimeout(() => runWithCatch('okr27PeriodTick', () => okr27PeriodTick()), 25 * 1000)
  setInterval(() => runWithCatch('okr27PeriodTick', () => okr27PeriodTick()), 60 * 60 * 1000)
  // 0.8.10 周时间规划: 每小时把「已提交且这周已开始(周一 00:00 起)」的规划推成进行中(误差 ≤ 1 小时)
  setTimeout(() => runWithCatch('okr27PlanTick', () => okr27PlanTick()), 30 * 1000)
  setInterval(() => runWithCatch('okr27PlanTick', () => okr27PlanTick()), 60 * 60 * 1000)
  // 0.8.11 结算(每小时补跑, 到点才动, 幂等): 周 = 下周一 02:00 存计划 vs 实际快照 → SETTLED; 月 / 季 / 年 = 次月 5 日 02:00 给每条 KR 存快照;
  // 随后把当年自动类型 KR 的系统值写回 okr_key_results(页面以实时计算为准)
  const okr27Settle = () => okr27PlanSettleTick().then(async w => ({ week: w, kr: await okr27KrSettleTick(), calc: await okr27CalcTick() }))
  setTimeout(() => runWithCatch('okr27Settle', okr27Settle), 35 * 1000)
  setInterval(() => runWithCatch('okr27Settle', okr27Settle), 60 * 60 * 1000)

  // 0.8.13 年度目标自动锁定(5.1): 每天 02:00(上海)—— 每小时检查一次, 02:00 后当天第一次才跑(幂等, 重启后当天会再跑一次也无妨)。
  // 锁定日 okr27.yearLockDate(默认 01-15)24:00 后或主管确认满 7 天 → LOCKED; 到期前 3 天提醒本人 + 主管一次
  let lastYearLockDay = null
  const yearLock = () => {
    const sh = new Date(Date.now() + 8 * 3600e3)
    const day = sh.toISOString().slice(0, 10)
    if (sh.getUTCHours() < 2 || lastYearLockDay === day) return null
    lastYearLockDay = day
    return okr27YearLockTick().then(({ locked, reminded, ...r }) => ({ ...r, locked: locked.length, reminded: reminded.length }))
  }
  setTimeout(() => runWithCatch('okr27YearLock', yearLock), 40 * 1000)
  setInterval(() => runWithCatch('okr27YearLock', yearLock), 60 * 60 * 1000)

  // 0.8.15 OKR-20 风险提醒: 每天 09:00(上海)扫一次 —— 每 10 分钟检查, 09:00 后当天第一次才跑。
  // 命中推本人(每条规则一条)、汇总推主管; 同一人同一规则同一天只推 1 次(okr27_risk_pushes 唯一键), 重启后当天再跑也不重发
  let lastRiskDay = null
  const riskTick = () => {
    const { due, day } = riskTickDue(new Date(), lastRiskDay)
    if (!due) return null
    lastRiskDay = day
    return okr27RiskTick()
  }
  setTimeout(() => runWithCatch('okr27Risk', riskTick), 45 * 1000)
  setInterval(() => runWithCatch('okr27Risk', riskTick), 10 * 60 * 1000)

  // OKR 6.0 卡点到期提醒: 启动 10 分钟后一次, 之后每 24 小时。扫依赖截止日 ≤ 今天且 O 未完成的, 通知负责人与卡点人;
  // 按通知表去重(同一 O 同一天每人最多一条), 重启不重发。顺带把阶段逾期的阶段型 KR 推成 AT_RISK
  // OKR 10.0: 同一个每日任务里接着跑连续未达成提醒(WARN → 负责人; CRITICAL → 负责人 + 直属主管), 同一 O 同一周同一档每人最多一条
  const blockerTick = () => okrBlockerTick().then(({ items, ...r }) =>
    okrRiskReminder().then(({ items: _, ...streak }) => ({ ...r, streak })))
  setTimeout(() => runWithCatch('okrBlockerTick', blockerTick), 10 * 60 * 1000)
  setInterval(() => runWithCatch('okrBlockerTick', blockerTick), 24 * 60 * 60 * 1000)

  // v1.4.x 项目活跃度评分: 启动 45s 后算一次, 之后每小时重算(基于已同步提交数据)
  setTimeout(() => runWithCatch('activityScore', () => computeAllActivityScores()), 45 * 1000)
  setInterval(() => runWithCatch('activityScore', () => computeAllActivityScores()), 60 * 60 * 1000)

  // 仓库提交同步: 启动 30s 后跑一次, 之后每 20 分钟增量拉取已配置仓库的提交
  // (同步完顺手重算活跃度, 提交动态与评分同频)。配了任一平台令牌即开启; 只同步公开仓库可设 REPO_SYNC_ENABLED=true
  const { GITHUB_TOKEN, GITEE_ACCESS_TOKEN, GITLAB_TOKEN, REPO_SYNC_ENABLED } = process.env
  if (GITHUB_TOKEN || GITEE_ACCESS_TOKEN || GITLAB_TOKEN || REPO_SYNC_ENABLED === 'true') {
    const syncThenScore = () => syncAllRepositories().then(r => computeAllActivityScores().then(() => r))
    setTimeout(() => runWithCatch('repoSync', syncThenScore), 30 * 1000)
    const repoSyncInterval = 20 * 60 * 1000
    setInterval(() => runWithCatch('repoSync', syncThenScore), repoSyncInterval)
  } else {
    console.log('[cron] 未配置代码平台令牌(GITHUB_TOKEN / GITEE_ACCESS_TOKEN / GITLAB_TOKEN), 跳过仓库提交同步')
  }
}

async function runWithCatch(name, fn) {
  try {
    const result = await fn()
    console.log(`[cron.${name}] OK`, result != null && typeof result === 'object' ? JSON.stringify(result) : '')
  } catch (e) {
    console.error(`[cron.${name}] 失败:`, e.message)
  }
}
