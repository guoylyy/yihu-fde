// 集成测试 - 0.8.9 OKR 2.0(2027, okr27) P0-a1: 周期生成 + 年 / 季 / 月目标录入与校验 + 两种自动 KR 类型
//
// 测试年份: okr27 周期用 2002–2009 里随机一年(已经过去的年份: 季 / 月编辑窗口都已开放、周期都已开始 → 改目标值要写原因),
// 另取 2990–2999 里一年由 prisma 现建周期验证「季度未到编辑时间」。只动 okr27_periods / okr27_goal_states 以及挂在这些周期上的
// O / KR / 修改记录 / 变更申请, 不碰任何周 OKR 的周期。2027 年的周期是真实要用的, 用例只验证「重复生成 0 新增」与 W13 的归属。
// 人物: 工程师 E(团队甲) / 工程师 E2(不在任何团队) / 主管 M(团队甲负责人) / 管理员 A(团队乙负责人, 成员 A / M)。
// 这样 managersOf(E) = M, 提交与变更申请的通知不会落到库里真实的 ADMIN 身上。
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { createTestUser, api, uniqName } from './helpers.js'
import { signToken } from '../../src/lib/auth.js'
import { buildYearPeriods, keyToDate } from '../../src/services/okr27Rules.js'
import { weeksInYear } from '../../src/services/okrRules.js'

const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1))
const YEAR = rnd(2002, 2009)
const FUT = rnd(2990, 2999)
const Q1 = `${YEAR}-Q1`
const JAN = `${YEAR}-01`

async function dropYear(year) {
  const periods = await prisma.okr27Period.findMany({ where: { year }, select: { id: true } })
  const pids = periods.map(p => p.id)
  if (!pids.length) return
  const oids = (await prisma.okrObjective.findMany({ where: { periodId: { in: pids } }, select: { id: true } })).map(o => o.id)
  await prisma.okrKeyResult.deleteMany({ where: { objectiveId: { in: oids } } })
  await prisma.okrObjective.deleteMany({ where: { id: { in: oids } } })
  await prisma.okrPlanAudit.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okrPlanChange.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27GoalState.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27Period.deleteMany({ where: { id: { in: pids } } })
}

const kr = (title, extra = {}) => ({ title, metricType: 'NUMBER', targetValue: 10, unit: '个', ...extra })
/** 合法的年度目标: 2 个 O(60 / 40), 每个 2 条 KR; 交付能力用两种自动类型 */
const validYear = () => [
  { title: '交付能力', weight: 60, keyResults: [
    kr('全年投入交付', { metricType: 'AUTO_HOURS', targetValue: 400, unit: 'h', weight: 50 }),
    kr('验收通过的功能', { metricType: 'AUTO_FEATURES', targetValue: 6, unit: '个', weight: 50 })
  ] },
  { title: '个人成长', weight: 40, keyResults: [kr('分享次数', { targetValue: 4, unit: '次', weight: 50 }), kr('拿到认证', { metricType: 'BINARY', weight: 50 })] }
]

describe('0.8.9 OKR 2.0 周期 + 年 / 季 / 月目标 + 自动 KR', () => {
  let E, E2, M, A
  let e, e2, m, a
  let teamA, teamB
  const goals = (client, level, period, userId) => client.get(`/api/okr/v27/goals?level=${level}&period=${period}${userId ? `&userId=${userId}` : ''}`)
  const save = (client, level, period, objectives, extra = {}) => client.post('/api/okr/v27/goals', { level, period, objectives, ...extra })
  const submit = (client, objectives, extra = {}) => client.post('/api/okr/v27/goals/submit', { period: String(YEAR), objectives, ...extra })

  before(async () => {
    E = await createTestUser('FDE_ENGINEER', { name: 'unit-test-b089-工程师E' })
    E2 = await createTestUser('FDE_ENGINEER', { name: 'unit-test-b089-工程师E2' })
    M = await createTestUser('MANAGER', { name: 'unit-test-b089-主管M' })
    A = await createTestUser('ADMIN', { name: 'unit-test-b089-老板' })
    e = api(E.token); e2 = api(E2.token); m = api(M.token); a = api(A.token)
    teamA = await prisma.team.create({ data: { name: uniqName('b089甲').slice(0, 50), status: 1, leaderId: BigInt(M.id) } })
    teamB = await prisma.team.create({ data: { name: uniqName('b089乙').slice(0, 50), status: 1, leaderId: BigInt(A.id) } })
    for (const u of [M, E]) await prisma.teamMembership.create({ data: { teamId: teamA.id, userId: BigInt(u.id) } })
    for (const u of [A, M]) await prisma.teamMembership.create({ data: { teamId: teamB.id, userId: BigInt(u.id) } })
    await dropYear(YEAR)
    await dropYear(FUT)
  })

  after(async () => {
    await dropYear(YEAR).catch(e => console.error(e))
    await dropYear(FUT).catch(e => console.error(e))
    const users = [E, E2, M, A].filter(Boolean)
    await prisma.auditLog.deleteMany({ where: { userId: { in: users.map(u => BigInt(u.id)) } } }).catch(() => {})
    for (const t of [teamA, teamB].filter(Boolean)) {
      await prisma.teamMembership.deleteMany({ where: { teamId: t.id } }).catch(() => {})
      await prisma.team.delete({ where: { id: t.id } }).catch(() => {})
    }
    for (const u of users) await u.cleanup()
  })

  test('② 周期生成: 新一年 1+4+12+52|53 行, 重复生成 0 新增; 2027-W13 归 4 月 / Q2; 普通员工不能生成', async () => {
    const weeks = weeksInYear(YEAR)
    const g1 = await a.post('/api/okr/v27/periods/generate', { year: YEAR })
    assert.equal(g1.status, 200, g1.message)
    assert.deepEqual(g1.data.created, { YEAR: 1, QUARTER: 4, MONTH: 12, WEEK: weeks })
    assert.equal(g1.data.createdTotal, 17 + weeks)
    assert.ok(g1.data.ms < 3000, `生成用时 ${g1.data.ms}ms`)
    const g2 = await a.post('/api/okr/v27/periods/generate', { year: YEAR })
    assert.equal(g2.data.createdTotal, 0)
    assert.equal(g2.data.total, 17 + weeks)

    // 2027: 真实要用的周期, 只验证生成齐 + 再生成 0 新增 + W13 归属
    const g27 = await a.post('/api/okr/v27/periods/generate', { year: 2027 })
    assert.equal(g27.status, 200, g27.message)
    assert.equal(g27.data.total, 69)
    const again = await a.post('/api/okr/v27/periods/generate', { year: 2027 })
    assert.equal(again.data.createdTotal, 0)
    const list = await e.get('/api/okr/v27/periods?year=2027')
    assert.equal(list.status, 200)
    assert.deepEqual(list.data.counts, { YEAR: 1, QUARTER: 4, MONTH: 12, WEEK: 52 })
    const byId = new Map(list.data.periods.map(p => [p.id, p]))
    const w = list.data.periods.find(p => p.key === '2027-W13')
    assert.equal(w.startDate, '2027-03-29')
    assert.equal(w.endDate, '2027-04-04')
    assert.equal(w.monthOfWeek, 4)
    assert.equal(byId.get(w.parentId).key, '2027-04')
    assert.equal(byId.get(byId.get(w.parentId).parentId).key, '2027-Q2')
    const w1 = list.data.periods.find(p => p.key === '2027-W01')
    const w52 = list.data.periods.find(p => p.key === '2027-W52')
    assert.deepEqual([w1.startDate, w1.endDate, w52.startDate, w52.endDate], ['2027-01-04', '2027-01-10', '2027-12-27', '2028-01-02'])
    assert.equal(list.data.can.generate, false)

    const denied = await e.post('/api/okr/v27/periods/generate', { year: YEAR })
    assert.equal(denied.status, 403)
    assert.equal(denied.raw.error, 'GOAL_FORBIDDEN')
    const far = await a.post('/api/okr/v27/periods/generate', { year: 2999 })
    assert.equal(far.status, 422)
    assert.equal(far.raw.error, 'PERIOD_YEAR_INVALID')
  })

  test('③ 年度目标: O 数 / KR 数 / 权重不对 → 422 + 文档原文; 合法提交 → SUBMITTED; 主管确认 → CONFIRMED; 重复确认 409', async () => {
    const zero = await submit(e, [])
    assert.equal(zero.status, 422)
    assert.equal(zero.raw.error, 'GOAL_INVALID')
    assert.equal(zero.message, '年度 O 至少 1 个')

    const four = await submit(e, [1, 2, 3, 4].map(i => ({ title: `O${i}`, weight: 25, keyResults: [kr('a', { weight: 50 }), kr('b', { weight: 50 })] })))
    assert.equal(four.status, 422)
    assert.equal(four.message, '年度 O 最多 3 个')

    const oneKr = validYear()
    oneKr[0].keyResults = [kr('只有一条', { weight: 100 })]
    const r1 = await submit(e, oneKr)
    assert.equal(r1.status, 422)
    assert.equal(r1.message, '“交付能力”的 KR 需要 2–5 个，当前 1 个')
    assert.ok(r1.data.errors.some(x => x.path === 'o.0.krs'), '字段级错误带路径, 前端据此标红')

    const w90 = validYear()
    w90[1].weight = 30
    const r90 = await submit(e, w90)
    assert.equal(r90.status, 422)
    assert.equal(r90.message, 'O 权重合计 90，要等于 100')
    assert.equal(r90.data.errors[0].path, 'oWeights')

    // 草稿可以先不凑齐(1 个 KR 也能存), 状态还是 DRAFT
    const draft = await save(e, 'YEAR', String(YEAR), oneKr)
    assert.equal(draft.status, 200, draft.message)
    assert.equal(draft.data.state.status, 'DRAFT')

    const okr = await submit(e, validYear())
    assert.equal(okr.status, 200, okr.message)
    assert.equal(okr.data.state.status, 'SUBMITTED')
    assert.equal(okr.data.objectives.length, 2)
    // 提交通知发给主管 M
    const n = await prisma.notification.findMany({ where: { userId: BigInt(M.id), type: 'OKR27_GOAL_SUBMITTED' } })
    assert.ok(n.length >= 1)

    const c1 = await m.post('/api/okr/v27/goals/confirm', { period: String(YEAR), userId: E.id })
    assert.equal(c1.status, 200, c1.message)
    assert.equal(c1.data.state.status, 'CONFIRMED')
    assert.equal(c1.data.state.confirmedBy.id, M.id)
    const c2 = await m.post('/api/okr/v27/goals/confirm', { period: String(YEAR), userId: E.id })
    assert.equal(c2.status, 409)
    assert.equal(c2.raw.error, 'GOAL_STATE')

    // CONFIRMED 下改动 → 回到 SUBMITTED
    const cur = (await goals(e, 'YEAR', YEAR)).data
    const payload = cur.objectives.map(o => ({ id: o.id, title: o.title, weight: o.weight, keyResults: o.keyResults.map(k => ({ id: k.id, title: k.title, metricType: k.metricType, unit: k.unit, targetValue: k.targetValue, weight: k.weight })) }))
    payload[1].keyResults[0].targetValue = 5
    const back = await save(e, 'YEAR', String(YEAR), payload)
    assert.equal(back.status, 200, back.message)
    assert.equal(back.data.state.status, 'SUBMITTED')
    assert.equal(back.data.saved.reverted, true)
    const c3 = await m.post('/api/okr/v27/goals/confirm', { period: String(YEAR), userId: E.id })
    assert.equal(c3.data.state.status, 'CONFIRMED')
    const audit = await e.get(`/api/okr/v27/goals/audit?level=YEAR&period=${YEAR}`)
    const actions = audit.data.items.map(i => i.action)
    for (const x of ['GOAL_SUBMIT', 'MANAGER_CONFIRM', 'GOAL_UNCONFIRM', 'TARGET_EDIT']) assert.ok(actions.includes(x), `修改记录里有 ${x}`)
  })

  test('⑤ 自动 KR: AUTO_HOURS / AUTO_FEATURES 能存能读; 改 currentValue(接口 / 助手 / 保存目标)→ 400 AUTO_KR_READONLY; 目标值 ≤0 → 422', async () => {
    const view = (await goals(e, 'YEAR', YEAR)).data
    const [hours, feats] = view.objectives[0].keyResults
    assert.equal(hours.metricType, 'AUTO_HOURS')
    assert.equal(hours.auto, true)
    assert.equal(hours.targetValue, 400)
    assert.equal(feats.metricType, 'AUTO_FEATURES')
    assert.equal(feats.targetValue, 6)
    const row = await prisma.okrKeyResult.findUnique({ where: { id: BigInt(feats.id) } })
    assert.equal(row.metricType, 'AUTO_FEATURES')

    const p1 = await e.patch(`/api/okr/krs/${hours.id}`, { currentValue: 50 })
    assert.equal(p1.status, 400)
    assert.equal(p1.code, 8420)
    assert.equal(p1.raw.error, 'AUTO_KR_READONLY')
    assert.equal(p1.message, '自动类型 KR 的当前值由系统计算，不能手填')
    // 助手(MCP 签发的 via=mcp token)走同一个接口, 同样被拒
    const bot = api(signToken({ type: 'internal', userId: E.id, username: E.username, role: 'FDE_ENGINEER', via: 'mcp' }))
    const p2 = await bot.patch(`/api/okr/krs/${feats.id}`, { currentValue: 3 })
    assert.equal(p2.status, 400)
    assert.equal(p2.raw.error, 'AUTO_KR_READONLY')
    // 手填类的年度 KR 不走周 OKR 的进展接口
    const manual = view.objectives[1].keyResults[0]
    const p3 = await e.patch(`/api/okr/krs/${manual.id}`, { currentValue: 1 })
    assert.equal(p3.status, 409)
    assert.equal(p3.raw.error, 'GOAL_KR_NOT_WEEKLY')

    // 页面保存时带了自动 KR 的当前值 → 400(E2 的草稿, 不影响 E 的确认状态)
    const sneaky = validYear()
    sneaky[0].keyResults[0].currentValue = 99
    const s1 = await save(e2, 'YEAR', String(YEAR), sneaky)
    assert.equal(s1.status, 400)
    assert.equal(s1.raw.error, 'AUTO_KR_READONLY')
    const zeroT = validYear()
    zeroT[0].keyResults[1].targetValue = 0
    const s2 = await save(e2, 'YEAR', String(YEAR), zeroT)
    assert.equal(s2.status, 422)
    assert.equal(s2.message, '“验收通过的功能”的目标值要大于 0')
  })

  test('⑥ 权限: 工程师看别人的年度目标 403; 非主管确认 403; 主管看不到团队外的人', async () => {
    const r1 = await goals(e2, 'YEAR', YEAR, E.id)
    assert.equal(r1.status, 403)
    assert.equal(r1.raw.error, 'GOAL_FORBIDDEN')
    const r2 = await e2.post('/api/okr/v27/goals/confirm', { period: String(YEAR), userId: E.id })
    assert.equal(r2.status, 403)
    const r3 = await goals(m, 'YEAR', YEAR, E2.id)
    assert.equal(r3.status, 403)
    const r4 = await goals(m, 'YEAR', YEAR, E.id)
    assert.equal(r4.status, 200)
    assert.equal(r4.data.can.edit, true, '主管对本团队成员有代管(Q6 代填)权限')
    // 主管不能确认自己的
    const r5 = await m.post('/api/okr/v27/goals/confirm', { period: String(YEAR), userId: M.id })
    assert.equal(r5.status, 403)
    // 助手不能写
    const bot = api(signToken({ type: 'internal', userId: E.id, username: E.username, role: 'FDE_ENGINEER', via: 'mcp' }))
    const r6 = await bot.post('/api/okr/v27/goals', { level: 'YEAR', period: String(YEAR), objectives: validYear() })
    assert.equal(r6.status, 403)
    // 团队确认列表: M 只看到本团队的 E; 工程师是空列表
    const team = await m.get(`/api/okr/v27/goals/team?period=${YEAR}`)
    assert.deepEqual(team.data.rows.map(r => r.user.id), [E.id])
    assert.equal(team.data.rows[0].status, 'CONFIRMED')
    const none = await e.get(`/api/okr/v27/goals/team?period=${YEAR}`)
    assert.deepEqual(none.data.rows, [])
  })

  test('④ 季 / 月: 无年度 422 YEAR_REQUIRED; 无上级 422 PARENT_KR_REQUIRED; 目标值默认 ÷4 / ÷3; 挂别人的 KR 403; 无季度建月 422 QUARTER_REQUIRED', async () => {
    const year = (await goals(e, 'YEAR', YEAR)).data
    const hours = year.objectives[0].keyResults[0]
    const feats = year.objectives[0].keyResults[1]

    // E2 还没提交年度目标
    const noYear = await save(e2, 'QUARTER', Q1, [{ title: 'x', keyResults: [{ title: 'y', parentKrId: hours.id }] }])
    assert.equal(noYear.status, 422)
    assert.equal(noYear.code, 8401)
    assert.equal(noYear.raw.error, 'YEAR_REQUIRED')
    assert.equal(noYear.message, '没有年度目标，不能建季度目标')
    const v2 = await goals(e2, 'QUARTER', Q1)
    assert.equal(v2.data.requirement.ok, false)
    assert.equal(v2.data.requirement.hint, '请先提交年度目标')
    assert.equal(v2.data.can.edit, false)

    const noParent = await save(e, 'QUARTER', Q1, [{ title: '交付能力', keyResults: [{ title: '一季度投入', metricType: 'AUTO_HOURS', targetValue: 100 }] }])
    assert.equal(noParent.status, 422)
    assert.equal(noParent.code, 8403)
    assert.equal(noParent.raw.error, 'PARENT_KR_REQUIRED')

    // 只给上级, 标题 / 类型 / 目标值都从上级带: 400h ÷ 4 = 100, 6 个 ÷ 4 = 1.5
    const q = await save(e, 'QUARTER', Q1, [{ keyResults: [{ parentKrId: hours.id }, { parentKrId: feats.id }], title: '交付能力' }])
    assert.equal(q.status, 200, q.message)
    const qo = q.data.objectives[0]
    assert.equal(qo.parentObjectiveId, year.objectives[0].id)
    assert.equal(qo.keyResults[0].targetValue, 100)
    assert.equal(qo.keyResults[0].metricType, 'AUTO_HOURS')
    assert.equal(qo.keyResults[0].title, '全年投入交付')
    assert.equal(qo.keyResults[1].targetValue, 1.5)
    assert.equal(qo.keyResults[0].rollupWeightEffective, 100, '同一年度 KR 下只有 1 条季度 KR → 均分 = 100')
    assert.deepEqual([qo.keyResults[0].weight, qo.keyResults[1].weight], [50, 50])
    const opts = q.data.parentOptions.objectives[0].keyResults[0]
    assert.equal(opts.defaultTarget, 100)
    assert.equal(opts.children, 1)

    // 季度已开始(测试年份已过去): 改目标值要写原因
    const qp = q.data.objectives.map(o => ({ id: o.id, title: o.title, parentObjectiveId: o.parentObjectiveId, keyResults: o.keyResults.map(k => ({ id: k.id, title: k.title, metricType: k.metricType, unit: k.unit, targetValue: k.targetValue, weight: k.weight, parentKrId: k.parentKrId })) }))
    qp[0].keyResults[0].targetValue = 120
    const noWhy = await save(e, 'QUARTER', Q1, qp)
    assert.equal(noWhy.status, 422)
    assert.equal(noWhy.raw.error, 'REASON_REQUIRED')
    const withWhy = await save(e, 'QUARTER', Q1, qp, { reason: '一季度项目提前开工' })
    assert.equal(withWhy.status, 200, withWhy.message)
    const qa = await prisma.okrPlanAudit.findFirst({ where: { ownerId: BigInt(E.id), action: 'TARGET_EDIT', reason: '一季度项目提前开工' } })
    assert.ok(qa, '改目标值留痕(旧 → 新 + 原因)')

    // 年度 KR 下面拆了季度 KR → 不能删(E 的年度已 CONFIRMED, 删 KR 会被拦在 409)
    const yp = year.objectives.map(o => ({ id: o.id, title: o.title, weight: o.weight, keyResults: o.keyResults.map(k => ({ id: k.id, title: k.title, metricType: k.metricType, unit: k.unit, targetValue: k.targetValue, weight: k.weight })) }))
    yp[0].keyResults = [yp[0].keyResults[1], { title: '新 KR', metricType: 'NUMBER', targetValue: 3, weight: 0 }]
    yp[0].keyResults[0].weight = 100
    const inUse = await save(e, 'YEAR', String(YEAR), yp)
    assert.equal(inUse.status, 409)
    assert.equal(inUse.raw.error, 'GOAL_IN_USE')

    // E2 提交自己的年度目标后, 想挂 E 的年度 KR → 403; 没有季度目标就建月度 → 422 QUARTER_REQUIRED
    const s2 = await submit(e2, validYear())
    assert.equal(s2.status, 200, s2.message)
    const steal = await save(e2, 'QUARTER', Q1, [{ title: 'x', keyResults: [{ parentKrId: hours.id }] }])
    assert.equal(steal.status, 403)
    assert.equal(steal.raw.error, 'GOAL_FORBIDDEN')
    const noQ = await save(e2, 'MONTH', JAN, [{ title: 'x', keyResults: [{ title: 'y', parentKrId: hours.id }] }])
    assert.equal(noQ.status, 422)
    assert.equal(noQ.code, 8402)
    assert.equal(noQ.raw.error, 'QUARTER_REQUIRED')
    assert.equal(noQ.message, '没有季度目标，不能建月度目标')

    // E 的月度: 从季度 KR 拆, 默认 ÷3(120 ÷ 3 = 40); 挂年度 KR(跨层)→ 422 PARENT_KR_INVALID
    const qkr = withWhy.data.objectives[0].keyResults[0]
    const wrongLevel = await save(e, 'MONTH', JAN, [{ title: '交付能力', keyResults: [{ parentKrId: hours.id }] }])
    assert.equal(wrongLevel.status, 422)
    assert.equal(wrongLevel.raw.error, 'PARENT_KR_INVALID')
    const mo = await save(e, 'MONTH', JAN, [{ title: '交付能力', keyResults: [{ parentKrId: qkr.id }] }])
    assert.equal(mo.status, 200, mo.message)
    assert.equal(mo.data.objectives[0].keyResults[0].targetValue, 40)
    assert.equal(mo.data.objectives[0].parentObjectiveId, withWhy.data.objectives[0].id)
    // 四月属于 Q2, E 还没有 Q2 的季度目标 → 先被前置拦下(422 QUARTER_REQUIRED)
    const apr = await save(e, 'MONTH', `${YEAR}-04`, [{ title: '交付能力', keyResults: [{ parentKrId: qkr.id }] }])
    assert.equal(apr.status, 422)
    assert.equal(apr.raw.error, 'QUARTER_REQUIRED')
  })

  test('季度未到编辑时间 → 422 PERIOD_NOT_OPEN(开始前 7 天才开放)', async () => {
    const list = buildYearPeriods(FUT).filter(p => p.type === 'YEAR' || p.type === 'QUARTER')
    const yearRow = await prisma.okr27Period.create({ data: { type: 'YEAR', year: FUT, seq: 1, startDate: keyToDate(list[0].start), endDate: keyToDate(list[0].end) } })
    for (const p of list.slice(1)) await prisma.okr27Period.create({ data: { type: 'QUARTER', year: FUT, seq: p.seq, startDate: keyToDate(p.start), endDate: keyToDate(p.end), parentId: yearRow.id } })
    await prisma.okr27GoalState.create({ data: { periodId: yearRow.id, ownerId: BigInt(E.id), status: 'SUBMITTED', submittedAt: new Date() } })
    const o = await prisma.okrObjective.create({ data: { periodId: yearRow.id, ownerId: BigInt(E.id), title: 'unit-test-b089 未来年', weight: 100 } })
    const k = await prisma.okrKeyResult.create({ data: { objectiveId: o.id, title: 'unit-test-b089 未来 KR', metricType: 'NUMBER', targetValue: 8, weight: 100 } })
    const r = await save(e, 'QUARTER', `${FUT}-Q2`, [{ title: 'x', keyResults: [{ parentKrId: String(k.id) }] }])
    assert.equal(r.status, 422)
    assert.equal(r.raw.error, 'PERIOD_NOT_OPEN')
    assert.match(r.message, new RegExp(`${FUT}-Q2 要到 ${FUT}-03-25 才能编辑`))
  })

  test('锁定: ADMIN 锁定 → 直接保存 409; 走 /plan/changes(带 period)申请, 主管批准后生效并留痕', async () => {
    const lk = await a.post('/api/okr/v27/goals/lock', { period: String(YEAR), userId: E.id })
    assert.equal(lk.status, 200, lk.message)
    assert.equal(lk.data.state.status, 'LOCKED')
    const notAdmin = await m.post('/api/okr/v27/goals/lock', { period: String(YEAR), userId: E.id })
    assert.equal(notAdmin.status, 403)

    const cur = (await goals(e, 'YEAR', YEAR)).data
    assert.equal(cur.can.edit, false)
    assert.equal(cur.can.requestChange, true)
    const payload = cur.objectives.map(o => ({ id: o.id, title: o.title, weight: o.weight, keyResults: o.keyResults.map(k => ({ id: k.id, title: k.title, metricType: k.metricType, unit: k.unit, targetValue: k.targetValue, weight: k.weight })) }))
    payload[1].title = '个人成长(调整)'
    const blocked = await save(e, 'YEAR', String(YEAR), payload)
    assert.equal(blocked.status, 409)
    assert.equal(blocked.code, 8405)
    assert.equal(blocked.raw.error, 'GOAL_LOCKED')

    const req = await e.post('/api/okr/plan/changes', { period: String(YEAR), reason: '调整成长目标的名称', objectives: payload })
    assert.equal(req.status, 200, req.message)
    assert.equal(req.data.status, 'PENDING')
    assert.equal(req.data.period, String(YEAR))
    assert.ok(req.data.diffCount >= 1)
    const dup = await e.post('/api/okr/plan/changes', { period: String(YEAR), reason: '再来一条', objectives: payload })
    assert.equal(dup.code, 8203)
    const listed = await m.get(`/api/okr/plan/changes?period=${YEAR}&status=PENDING`)
    assert.ok(listed.data.some(c => c.id === req.data.id && c.diffs?.length))

    const ap = await m.post(`/api/okr/plan/changes/${req.data.id}/approve`, {})
    assert.equal(ap.status, 200, ap.message)
    assert.equal(ap.data.status, 'APPROVED')
    const after = (await goals(e, 'YEAR', YEAR)).data
    assert.equal(after.objectives[1].title, '个人成长(调整)')
    assert.equal(after.state.status, 'LOCKED', '批准套用后仍是锁定')
    const trail = await prisma.okrPlanAudit.findMany({ where: { ownerId: BigInt(E.id), source: 'CHANGE_APPLY' } })
    assert.ok(trail.some(t => t.action === 'OBJECTIVE_EDIT' && t.afterText === '个人成长(调整)' && t.reason === '调整成长目标的名称'))
    assert.ok(trail.some(t => t.action === 'CHANGE_APPROVE'))
  })
})
