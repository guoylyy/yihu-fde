// 集成测试 - 0.8.10 OKR 2.0(okr27) P0-a2: 周时间规划(OKR-06 / 07 / 08 / 09)+ 我的本周已用工时(OKR-13)
//
// 测试年份: 2981–2989 里随机一年(远期: 周都是「未来周」, 能编辑; 周一不早于 okr27.startDate)。周期由 generatePeriods 现建,
// 年 / 季 / 月 O、KR 由 prisma 直接建在这一年的周期上, 收尾 dropYear 一并删(规划、条目、KR 关联、O / KR、周期)。
// 不碰任何真实周(2027 的规划只在 e2e 造数 B0810 里走)。「过去周只读」「迟交」「进行中」用服务层注入时间验证。
// 人物: 工程师 E(项目成员, 团队甲) / 工程师 E2(同项目, 别人的功能 + 别人的 KR) / 主管 M(团队甲负责人, 能看 E 的规划)。
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { createTestUser, api, uniqName, TIMELINE } from './helpers.js'
import { generatePeriods } from '../../src/services/okr27Periods.js'
import { addDays, dbDateKey, keyToDate, quarterOfMonth } from '../../src/services/okr27Rules.js'
import { resolveWeekPeriod, savePlan, okr27PlanTick } from '../../src/services/okr27Plan.js'
import { weekRange } from '../../src/services/okrRules.js'

const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1))
const Y = rnd(2981, 2989)
const WEEK = `${Y}-W06`
const TAG = `unit-test-B0810-${process.pid}`

async function dropYear(year, userIds) {
  const pids = (await prisma.okr27Period.findMany({ where: { year }, select: { id: true } })).map(p => p.id)
  const plans = pids.length ? (await prisma.okr27TimePlan.findMany({ where: { periodId: { in: pids } }, select: { id: true } })).map(p => p.id) : []
  if (plans.length) {
    await prisma.okr27KrLink.deleteMany({ where: { planId: { in: plans } } })
    await prisma.okr27TimePlanItem.deleteMany({ where: { planId: { in: plans } } })
    await prisma.okr27TimePlan.deleteMany({ where: { id: { in: plans } } })
  }
  if (userIds.length) await prisma.okr27KrLink.deleteMany({ where: { ownerId: { in: userIds.map(BigInt) } } })
  if (!pids.length) return
  const oids = (await prisma.okrObjective.findMany({ where: { periodId: { in: pids } }, select: { id: true } })).map(o => o.id)
  await prisma.okrKeyResult.deleteMany({ where: { objectiveId: { in: oids } } })
  await prisma.okrObjective.deleteMany({ where: { id: { in: oids } } })
  await prisma.okrPlanAudit.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27GoalState.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27Period.deleteMany({ where: { id: { in: pids } } })
}

describe('0.8.10 OKR 2.0 周时间规划', () => {
  let E, E2, M
  let e, e2, m
  let engE, engE2, team, P, P2
  let weekP, start
  const T = {}
  const D = {}
  const K = {}
  const url = (p, qs = {}) => `/api/okr/v27${p}?${new URLSearchParams({ week: WEEK, ...qs })}`
  const put = (c, body) => c.put(url('/time-plan'), body)
  const submit = (c, body) => c.post('/api/okr/v27/time-plan/submit', { week: WEEK, ...body })
  const item = (task, h, kr, extra = {}) => ({ kind: 'TASK', taskId: task.id.toString(), plannedHours: h, krId: kr ? kr.id.toString() : null, ...extra })
  const meeting = (h, extra = {}) => ({ kind: 'CHORE', workCategory: 'MEETING', plannedHours: h, ...extra })

  before(async () => {
    E = await createTestUser('FDE_ENGINEER', { name: `${TAG}-工程师E` })
    E2 = await createTestUser('FDE_ENGINEER', { name: `${TAG}-工程师E2` })
    M = await createTestUser('MANAGER', { name: `${TAG}-主管M` })
    e = api(E.token); e2 = api(E2.token); m = api(M.token)
    engE = await prisma.engineer.findUnique({ where: { userId: BigInt(E.id) } })
    engE2 = await prisma.engineer.findUnique({ where: { userId: BigInt(E2.id) } })
    team = await prisma.team.create({ data: { name: uniqName('b0810甲').slice(0, 50), status: 1, leaderId: BigInt(M.id) } })
    for (const u of [M, E]) await prisma.teamMembership.create({ data: { teamId: team.id, userId: BigInt(u.id) } })

    await dropYear(Y, [E.id, E2.id])
    await generatePeriods(Y)
    weekP = await prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'WEEK', year: Y, seq: 6 } } })
    start = dbDateKey(weekP.startDate)
    const month = weekP.monthOfWeek
    const per = (type, seq) => prisma.okr27Period.findUnique({ where: { type_year_seq: { type, year: Y, seq } } })
    const [yP, qP, mP, mOther] = await Promise.all([per('YEAR', 1), per('QUARTER', quarterOfMonth(month)), per('MONTH', month), per('MONTH', month + 3)])
    const obj = async (periodId, ownerId, title, krs) => {
      const o = await prisma.okrObjective.create({ data: { periodId, ownerId: BigInt(ownerId), title, weight: 100 } })
      const out = []
      for (const [i, k] of krs.entries()) out.push(await prisma.okrKeyResult.create({ data: { objectiveId: o.id, seq: i + 1, title: k.title, metricType: k.metricType || 'AUTO_HOURS', targetValue: k.target ?? 40, weight: 100 / krs.length, parentKrId: k.parentKrId ?? null } }))
      return out
    }
    ;[K.year] = await obj(yP.id, E.id, '年度交付', [{ title: '全年投入 1600h', target: 1600 }])
    ;[K.q] = await obj(qP.id, E.id, '季度交付', [{ title: '本季投入 400h', target: 400, parentKrId: K.year.id }])
    ;[K.m1, K.m2] = await obj(mP.id, E.id, '月度交付', [
      { title: '本月投入 130h', target: 130, parentKrId: K.q.id },
      { title: '验收 3 个功能', metricType: 'AUTO_FEATURES', target: 3, parentKrId: K.q.id }
    ])
    ;[K.other] = await obj(mOther.id, E.id, '三个月后的月度', [{ title: '不覆盖本周', target: 10 }])
    ;[K.e2] = await obj(mP.id, E2.id, 'E2 的月度', [{ title: 'E2 的 KR', target: 10 }])

    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    const mkProject = name => prisma.project.create({ data: { code: `B0810-${process.pid}-${Date.now()}-${name.length}`.slice(0, 50), name: uniqName(`unit-test-B0810 ${name}`), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(M.id), createdBy: BigInt(M.id) } })
    P = await mkProject('项目')
    P2 = await mkProject('别人的项目')
    for (const [u, eng] of [[E, engE], [E2, engE2]]) await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(u.id), engineerId: eng.id, roleInProject: 'DEV' } })
    await prisma.projectMember.create({ data: { projectId: P2.id, userId: BigInt(E2.id), engineerId: engE2.id, roleInProject: 'DEV' } })
    const doc = (title, extra) => prisma.requirementDoc.create({ data: { projectId: P.id, docNo: `RD-${String(rnd(1000, 9999))}${title.length}`, title: `${TAG} ${title}`, docType: 'MD', contentMd: '# x', createdBy: BigInt(M.id), proposedAt: keyToDate(TIMELINE.proposedAt), startedAt: keyToDate(TIMELINE.startedAt), launchAt: keyToDate(TIMELINE.launchAt), ...extra } })
    D.pool = await doc('需求池文档', { status: 'APPROVED', execStatus: 'IN_PROGRESS' })
    D.launched = await doc('已上线文档', { status: 'APPROVED', execStatus: 'LAUNCHED' })
    D.draft = await doc('草稿文档x', { status: 'DRAFT' })
    const task = (title, extra = {}) => prisma.task.create({ data: { projectId: P.id, title: `${TAG} ${title}`, ...extra } })
    T.a = await task('功能A', { assigneeId: engE.id, requirementDocId: D.pool.id, plannedEndAt: keyToDate(addDays(start, 4)) })
    T.b = await task('功能B', { assigneeId: engE.id, status: 'IN_PROGRESS' })
    T.c = await task('功能C', { assigneeId: engE.id })
    T.other = await task('别人的功能', { assigneeId: engE2.id, requirementDocId: D.pool.id })
    T.verified = await task('已验收功能', { assigneeId: engE.id, status: 'VERIFIED' })
    T.deleted = await task('已删除功能', { assigneeId: engE.id, deletedAt: new Date() })
    T.open = await task('未分配功能')
    T.launchedOpen = await task('已上线文档里没人领的', { requirementDocId: D.launched.id })
    T.p2 = await prisma.task.create({ data: { projectId: P2.id, title: `${TAG} 别的项目未分配`, } })

    const ts = (dayOffset, hours, status, extra = {}) => prisma.timesheet.create({ data: { projectId: P.id, engineerId: engE.id, workDate: keyToDate(addDays(start, dayOffset)), hours, status, workContent: `${TAG} 工时`, ...extra } })
    await ts(0, 3, 'SUBMITTED', { taskId: T.a.id })
    await ts(1, 2, 'APPROVED', { taskId: T.a.id })
    await ts(2, 1, 'APPROVED', { workCategory: 'MEETING' })
    await ts(2, 4, 'DRAFT', { taskId: T.b.id })
    await ts(3, 2, 'REJECTED', { taskId: T.b.id })
    await ts(7, 5, 'APPROVED', { taskId: T.b.id }) // 下周一: 不在本周
  })

  after(async () => {
    const users = [E, E2, M].filter(Boolean)
    await dropYear(Y, users.map(u => u.id)).catch(err => console.error(err))
    if (engE) await prisma.timesheet.deleteMany({ where: { engineerId: engE.id } }).catch(() => {})
    for (const p of [P, P2].filter(Boolean)) {
      await prisma.task.deleteMany({ where: { projectId: p.id } }).catch(() => {})
      await prisma.requirementDoc.deleteMany({ where: { projectId: p.id } }).catch(() => {})
      await prisma.projectMember.deleteMany({ where: { projectId: p.id } }).catch(() => {})
      await prisma.project.delete({ where: { id: p.id } }).catch(() => {})
    }
    await prisma.auditLog.deleteMany({ where: { userId: { in: users.map(u => BigInt(u.id)) } } }).catch(() => {})
    if (team) {
      await prisma.teamMembership.deleteMany({ where: { teamId: team.id } }).catch(() => {})
      await prisma.team.delete({ where: { id: team.id } }).catch(() => {})
    }
    for (const u of users) await u.cleanup()
  })

  test('① 空的一周: 默认可用 40h(5 个工作日), 能挂的 KR = 本周归属月的 2 条月度 + 归属季度 1 条; 可编辑可提交', async () => {
    const r = await e.get(url('/time-plan'))
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.plan, null)
    assert.equal(r.data.status, 'NONE')
    assert.equal(r.data.defaultAvailableHours, 40)
    assert.equal(r.data.workdays, 5)
    assert.equal(r.data.phase, 'FUTURE')
    assert.equal(r.data.belongs.month, weekP.monthOfWeek)
    assert.deepEqual(r.data.krOptions.month.krs.map(k => k.title), ['本月投入 130h', '验收 3 个功能'])
    assert.deepEqual(r.data.krOptions.quarter.krs.map(k => k.title), ['本季投入 400h'])
    assert.equal(r.data.krOptions.month.krs[0].objectiveTitle, '月度交付')
    assert.deepEqual(r.data.can, { edit: true, submit: true, teamView: false, settled: false, changeNeedsReason: false, audit: true }, '0.8.13 起带 teamView(普通工程师没有团队页入口); 0.8.14 带 settled / changeNeedsReason / audit')
  })

  test('② 草稿: 2 功能 + 1 事务 8+8+4=20h; 可用改 32 不写原因 → 422; 写原因(请假)保存成功', async () => {
    const items = [item(T.a, 8, K.m1, { expectedOutput: '登录页联调完' }), item(T.b, 8, K.m2), meeting(4)]
    const r = await put(e, { items })
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.status, 'DRAFT')
    assert.equal(r.data.summary.plannedHours, 20)
    assert.equal(r.data.summary.availableHours, 40)
    assert.equal(r.data.items.length, 3)
    assert.equal(r.data.items[2].unassignedReason, '会议沟通', '事务类默认未归属, 说明 = 分类名')
    assert.equal(r.data.items[1].status, 'DOING', '功能 B 进行中 → 条目自动进行中')
    assert.equal(r.data.items[0].kr.title, '本月投入 130h')

    const noReason = await put(e, { availableHours: 32, items })
    assert.equal(noReason.status, 422)
    assert.equal(noReason.code, 8418)
    assert.equal(noReason.raw.error, 'AVAILABLE_REASON_REQUIRED')
    assert.match(noReason.message, /可用工时改成了 32h（默认 40h），要选原因/)

    const ok = await put(e, { availableHours: 32, availableReasonType: 'LEAVE', availableReason: '周五请假 1 天', items: r.data.items.map(i => ({ ...i })) })
    assert.equal(ok.status, 200, ok.message)
    assert.equal(ok.data.plan.availableHours, 32)
    assert.equal(ok.data.plan.availableReasonLabel, '请假')
    assert.equal(ok.data.summary.remainingHours, 12)
    // 草稿不写关联
    assert.equal(await prisma.okr27KrLink.count({ where: { ownerId: BigInt(E.id) } }), 0)
  })

  test('③ 条目校验: 0.5 步长; 年度 KR / 别人的 KR / 不覆盖本周的 KR → 422; 别人的功能 → 422; 同一功能两次 → 409', async () => {
    const step = await put(e, { items: [item(T.a, 7.3, K.m1)] })
    assert.equal(step.status, 422)
    assert.equal(step.raw.error, 'PLAN_INVALID')
    assert.equal(step.raw.data.errors[0].path, 'items.0.plannedHours')
    for (const [kr, re] of [[K.year, /不能直接挂年度 KR/], [K.e2, /只能挂自己的 KR/], [K.other, /只能挂覆盖本周的月度或季度 KR/]]) {
      const r = await put(e, { items: [item(T.a, 4, kr)] })
      assert.equal(r.status, 422, kr.title)
      assert.equal(r.code, 8423)
      assert.match(r.message, re)
    }
    const other = await put(e, { items: [item(T.other, 4, K.m1)] })
    assert.equal(other.status, 422)
    assert.equal(other.raw.error, 'ITEM_INVALID')
    assert.match(other.message, /不是你的功能/)
    const dup = await put(e, { items: [item(T.a, 4, K.m1), item(T.a, 2, K.m2)] })
    assert.equal(dup.status, 409)
    assert.equal(dup.code, 8412)
    assert.equal(dup.raw.error, 'ITEM_DUPLICATED')
    assert.match(dup.message, /功能A」已在规划中/)
    // 失败的保存不改已有草稿
    const keep = await e.get(url('/time-plan'))
    assert.equal(keep.data.items.length, 3)
    assert.equal(keep.data.plan.availableHours, 32)
  })

  test('④ 提交校验: 合计 46h > 可用 40h → 422 带数字与原文; 未归属没说明 → 422; 功能条目没挂功能 → 422', async () => {
    const over = await submit(e, { items: [item(T.a, 20, K.m1), item(T.b, 20, K.m2), meeting(6)] })
    assert.equal(over.status, 422)
    assert.equal(over.code, 8410)
    assert.equal(over.raw.error, 'PLAN_OVER_CAPACITY')
    assert.equal(over.message, '计划 46h 超过本周可用 40h，请减 6h 或调整可用工时')
    assert.deepEqual([over.raw.data.plannedHours, over.raw.data.availableHours, over.raw.data.overHours], [46, 40, 6])

    const unassigned = await submit(e, { items: [item(T.a, 8, null), meeting(4)] })
    assert.equal(unassigned.status, 422)
    assert.equal(unassigned.code, 8411)
    assert.equal(unassigned.raw.error, 'UNASSIGNED_REASON_REQUIRED')
    assert.equal(unassigned.raw.data.errors[0].path, 'items.0.unassignedReason')

    const noTarget = await submit(e, { items: [{ kind: 'TASK', plannedHours: 4, krId: K.m1.id.toString() }] })
    assert.equal(noTarget.status, 422)
    assert.equal(noTarget.raw.error, 'ITEM_TARGET_REQUIRED')
    const st = await e.get(url('/time-plan'))
    assert.equal(st.data.status, 'DRAFT', '没通过的提交不改状态')
  })

  test('⑤ 提交: 有说明的未归属照样能交; SUBMITTED、不迟交、kr_links 写 2 行; 再加同一功能 409; 换挂 KR 后仍 2 行', async () => {
    const items = [item(T.a, 8, K.m1), item(T.b, 8, K.m2), meeting(4), item(T.c, 4, null, { unassignedReason: '临时支援售前' })]
    const r = await submit(e, { availableHours: 32, availableReasonType: 'LEAVE', availableReason: '周五请假 1 天', items })
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.status, 'SUBMITTED')
    assert.equal(r.data.plan.lateSubmit, false)
    assert.equal(r.data.saved.submitted, true)
    assert.equal(r.data.summary.unassignedCount, 2)
    assert.equal(r.data.summary.unassignedHours, 8)
    assert.deepEqual(r.data.can, { edit: true, submit: false, settled: false, changeNeedsReason: true, audit: true }, '0.8.14: 已提交的再保存要写原因')
    const links = await prisma.okr27KrLink.findMany({ where: { ownerId: BigInt(E.id), validTo: null }, orderBy: { id: 'asc' } })
    assert.equal(links.length, 2)
    assert.deepEqual(links.map(l => [l.targetType, String(l.targetId), String(l.krId)]), [['TASK', String(T.a.id), String(K.m1.id)], ['TASK', String(T.b.id), String(K.m2.id)]])
    assert.equal(dbDateKey(links[0].validFrom), start)
    const audit = await prisma.auditLog.findFirst({ where: { userId: BigInt(E.id), action: 'okr27.timeplan.submit' } })
    assert.ok(audit, '提交写 audit_logs')

    const again = await put(e, { availableHours: 32, availableReasonType: 'LEAVE', availableReason: '周五请假 1 天', items: [...r.data.items, item(T.a, 2, K.m1)] })
    assert.equal(again.status, 409)
    assert.equal(again.code, 8412)

    // 已提交后的保存按提交口径: 超了照样 422
    const over = await put(e, { availableHours: 32, availableReasonType: 'LEAVE', availableReason: '周五请假 1 天', items: [...r.data.items, item(T.open, 10, K.q)] })
    assert.equal(over.status, 422)
    assert.equal(over.code, 8410)

    // 功能 A 换挂 m2: 本规划先前写的 A→m1 删掉, 新写 A→m2; 有效关联仍是 2 行, 状态仍 SUBMITTED
    const swap = r.data.items.map(i => (i.taskId === String(T.a.id) ? { ...i, krId: String(K.m2.id) } : i))
    const s2 = await put(e, { availableHours: 32, availableReasonType: 'LEAVE', availableReason: '周五请假 1 天', items: swap, changeReason: '功能 A 改算本月验收' })
    assert.equal(s2.status, 200, s2.message)
    assert.equal(s2.data.status, 'SUBMITTED')
    assert.equal(s2.data.saved.resaved, true)
    const after = await prisma.okr27KrLink.findMany({ where: { ownerId: BigInt(E.id), validTo: null } })
    assert.equal(after.length, 2)
    assert.ok(after.every(l => String(l.krId) === String(K.m2.id)))
  })

  test('⑥ 取数 5 个页签都有数据; 别人的功能 / 已验收 / 已删除 / 已上线或草稿文档不出现; 已在规划的标 inPlan, 带出上次挂的 KR', async () => {
    const tab = t => e.get(url('/time-plan/candidates', { tab: t }))
    const tasks = await tab('tasks')
    assert.equal(tasks.status, 200, tasks.message)
    const titles = tasks.data.rows.map(r => r.title)
    assert.deepEqual(titles.filter(x => x.startsWith(TAG)).sort(), [`${TAG} 功能A`, `${TAG} 功能B`, `${TAG} 功能C`].sort())
    const a = tasks.data.rows.find(r => r.taskId === String(T.a.id))
    assert.equal(a.inPlan, true)
    assert.equal(a.suggestedKrId, String(K.m2.id))
    assert.equal(a.doc.docNo, D.pool.docNo)
    assert.equal(a.project.id, String(P.id))
    assert.equal(a.plannedEndAt, addDays(start, 4))
    const search = await e.get(url('/time-plan/candidates', { tab: 'tasks', q: '功能B' }))
    assert.deepEqual(search.data.rows.map(r => r.taskId), [String(T.b.id)])
    const byDoc = await e.get(url('/time-plan/candidates', { tab: 'tasks', q: D.pool.docNo }))
    assert.deepEqual(byDoc.data.rows.map(r => r.taskId), [String(T.a.id)])

    const pool = await tab('pool')
    const docs = pool.data.rows.filter(r => r.title.startsWith(TAG))
    assert.deepEqual(docs.map(d => d.requirementDocId), [String(D.pool.id)], '已上线 / 草稿文档不出现')
    assert.deepEqual(docs[0].tasks.map(t => t.taskId), [String(T.a.id)], '展开只列我的 / 未分配的功能')

    const projects = await tab('projects')
    const mine = projects.data.rows.find(r => r.project.id === String(P.id))
    assert.ok(mine)
    assert.ok(!projects.data.rows.some(r => r.project.id === String(P2.id)), '不在的项目不出现')
    assert.deepEqual(mine.tasks.map(t => t.taskId).sort(), [T.a, T.b, T.c, T.open].map(t => String(t.id)).sort(), '已上线文档下没人领的功能不出现')

    const chores = await tab('chores')
    assert.deepEqual(chores.data.rows.map(r => r.workCategory), ['MEETING', 'ROUTINE', 'OPS_SUPPORT', 'TRAINING'])

    const krs = await tab('krs')
    assert.equal(krs.data.rows.length, 3)
    const m2 = krs.data.rows.find(r => r.kr.id === String(K.m2.id))
    assert.deepEqual(m2.tasks.map(t => t.taskId).sort(), [String(T.a.id), String(T.b.id)].sort())

    const bad = await e.get(url('/time-plan/candidates', { tab: 'nope' }))
    assert.equal(bad.status, 400)
  })

  test('⑦ 已用工时: 本周 SUBMITTED + APPROVED = 6h(草稿 / 驳回 / 下周的不算), 按功能 / 分类汇总', async () => {
    const r = await e.get(url('/time-plan/actuals'))
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.totalHours, 6)
    assert.equal(r.data.approvedHours, 3)
    assert.equal(r.data.pendingHours, 3)
    assert.equal(r.data.count, 3)
    assert.deepEqual(r.data.byTask.map(x => [x.taskId, x.hours]), [[String(T.a.id), 5]])
    assert.deepEqual(r.data.byCategory.map(x => [x.workCategory, x.hours]), [['MEETING', 1]])
  })

  test('⑧ 权限: 同事看不了(403); 主管能看不能改; 旧体系的周 422; 助手不能写', async () => {
    const peer = await e2.get(url('/time-plan', { userId: E.id }))
    assert.equal(peer.status, 403)
    const peerActual = await e2.get(url('/time-plan/actuals', { userId: E.id }))
    assert.equal(peerActual.status, 403)
    const mgr = await m.get(url('/time-plan', { userId: E.id }))
    assert.equal(mgr.status, 200, mgr.message)
    assert.equal(mgr.data.items.length, 4)
    assert.deepEqual(mgr.data.can, { edit: false, submit: false, settled: false, changeNeedsReason: false, audit: true }, '0.8.14: 主管能看修改记录')
    const forOther = await m.put(url('/time-plan'), { userId: E.id, items: [] })
    assert.equal(forOther.status, 403)
    const old = await e.get('/api/okr/v27/time-plan?week=2026-W50')
    assert.equal(old.status, 422)
    assert.equal(old.code, 8426)
    assert.match(old.message, /历史周 OKR/)
  })

  test('⑨ 服务层注入时间: 过去的周 409 只读; 周二提交记迟交; 周一 00:00 起 tick 推成进行中', async () => {
    const wk = await resolveWeekPeriod(WEEK)
    const mon = weekRange(Y, 6).start
    const afterWeek = new Date(mon.getTime() + 8 * 86400e3)
    await assert.rejects(savePlan({ userId: E2.id, wk, body: { items: [] }, now: afterWeek }), e => e.errName === 'PLAN_WEEK_CLOSED' && e.status === 409)
    const tue = new Date(mon.getTime() + 30 * 3600e3)
    const r = await savePlan({ userId: E2.id, wk, body: { items: [{ kind: 'CHORE', workCategory: 'ROUTINE', plannedHours: 8 }] }, submit: true, now: tue })
    assert.equal(r.status, 'SUBMITTED')
    assert.equal(r.lateSubmit, true)
    const before = await okr27PlanTick(new Date(mon.getTime() - 3600e3), { userIds: [E.id, E2.id] })
    assert.equal(before.inProgress, 0)
    const t = await okr27PlanTick(tue, { userIds: [E.id, E2.id] })
    assert.equal(t.inProgress, 2)
    const plans = await prisma.okr27TimePlan.findMany({ where: { periodId: wk.period.id, userId: { in: [BigInt(E.id), BigInt(E2.id)] } } })
    assert.ok(plans.every(p => p.status === 'IN_PROGRESS'))
  })
})
