import { fde, warmUp } from '../api/index.js'
import { validWeekKey, defaultWeekKey, START_DATE } from '../views/okr/okr27Week.js'
import { filtersFromQuery, teamParams } from '../views/okr/okr27Team.js'
// 0.8.17 首屏路由预取: 启动时(等 edition 的同时)就把当前地址命中的布局 / 页面的懒加载 chunk 拉下来,
// 挂载后 vue-router 再要同一个 import() 时直接命中模块缓存。失败无所谓(真正导航时会再拉一次并走正常报错)。
export function routeLoaders(router, location = router.options.history.location) {
  let matched = []
  try { matched = router.resolve(location).matched } catch { return [] }
  const out = []
  for (const r of matched) {
    for (const c of Object.values(r.components || {})) {
      // 懒加载组件 = 返回 import() 的函数; 已经是组件对象的(有 render / setup / template)跳过
      if (typeof c === 'function' && !c.render && !c.setup && !('__vccOpts' in c)) out.push(c)
    }
  }
  return out
}

export function prefetchRoute(router, location) {
  return Promise.all(routeLoaders(router, location).map(load => Promise.resolve().then(load).catch(() => null)))
}

// ---------------------------------------------------------------- 0.8.17 首屏接口预热
// 高频落地页(我的本周 / 我的 OKR 树 / 团队)在启动时就把页面挂载后一定会发的 GET 先发出去, 跟页面 chunk 并行下载;
// 页面里同一个调用(同一个地址)会直接接住结果(api/index.js warmUp)。这里的取参规则必须和页面一致, 对不上只是白发一次, 不影响结果。

const meId = (storage = globalThis.localStorage) => {
  try { return String(JSON.parse(storage?.getItem('fde_internal_user') || '{}')?.id || '') } catch { return '' }
}
const shYear = (now = Date.now()) => Number(new Date(now + 8 * 3600e3).toISOString().slice(0, 4))

/** 路由 → 预热调用(对 api 对象调用, 便于测试) */
export const ROUTE_WARMERS = {
  // views/okr/MyWeek.vue load() + Okr27RiskBar(本人)
  AdminOkrWeek(q, api, me) {
    if (q.projectId) return
    const week = validWeekKey(q.week) ? String(q.week) : defaultWeekKey()
    const uid = String(q.userId || '')
    const mine = !uid || uid === me
    const who = mine ? undefined : uid
    api.okr27.timePlan(week, who)
    api.okr27.actuals(week, who)
    if (mine) api.okr27.risk(q.asOf || undefined)
  },
  // views/okr/OkrTree.vue load() + loadValue()
  AdminOkrTree(q, api, me) {
    const y = Number(q.year)
    const year = Number.isInteger(y) && y >= 2000 && y <= 2999 ? y : Math.max(shYear(), Number(START_DATE.slice(0, 4)))
    const uid = String(q.userId || '')
    const who = !uid || uid === me ? undefined : uid
    api.okr27.value({ year, userId: who })
    api.okr27.tree(year, who)
  },
  // views/okr/TeamWeek.vue load()
  AdminOkrTeamWeek(q, api) {
    const week = validWeekKey(q.week) ? String(q.week) : defaultWeekKey()
    api.okr27.teamWeek(teamParams(week, filtersFromQuery(q)))
  }
}

export function warmRouteData(router, location = router.options.history.location, api = fde, storage = globalThis.localStorage) {
  let r
  try { r = router.resolve(location) } catch { return false }
  const fn = ROUTE_WARMERS[r?.name]
  if (!fn) return false
  try { if (!storage?.getItem('fde_internal_token')) return false } catch { return false }
  warmUp(() => fn(r.query || {}, api, meId(storage)))
  return true
}
