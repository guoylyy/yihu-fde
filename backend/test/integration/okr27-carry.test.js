// 集成测试 - 0.8.13 OKR 2.0(okr27) OKR-10: 复制上周未完成项 + 下周建议
//
// 测试年份: 2961–2969 里随机一年(远期: 周都是「未来周」, 能编辑)。周期由 generatePeriods 现建, O / KR / 规划 / 条目由 prisma 直接建,
// 收尾 dropYear 一并删(规划、条目、KR 关联、建议、O / KR、周期)。造数前缀 unit-test-B0813C。
// 人物: 工程师 E(项目成员, 团队甲) / 工程师 E2(同项目) / 主管 M(团队甲负责人 + 项目经理)。
// 周: A = 1 月最后一周(按周四归 1 月), B = A 的下一周(归 2 月, 跨月: 1 月 KR 覆盖不到 B), C → C+1 = 3 月里连续两周(同月)。
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { createTestUser, api, uniqName, TIMELINE } from './helpers.js'
import { generatePeriods } from '../../src/services/okr27Periods.js'
import { addDays, dbDateKey, keyToDate } from '../../src/services/okr27Rules.js'

const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1))
const Y = rnd(2961, 2969)
const TAG = `unit-test-B0813C-${process.pid}`
const wkKey = p => `${p.year}-W${String(p.seq).padStart(2, '0')}`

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
  await prisma.okr27KrSnapshot.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27PlanSuggestion.deleteMany({ where: { periodId: { in: pids } } })
  const oids = (await prisma.okrObjective.findMany({ where: { periodId: { in: pids } }, select: { id: true } })).map(o => o.id)
  await prisma.okrKeyResult.deleteMany({ where: { objectiveId: { in: oids } } })
  await prisma.okrObjective.deleteMany({ where: { id: { in: oids } } })
  await prisma.okrPlanAudit.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27GoalState.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27Period.deleteMany({ where: { id: { in: pids } } })
}

describe('0.8.13 OKR-10 复制上周未完成项 + 下周建议', () => {
  let E, E2, M, e, engE, engE2, team, P
  let wA, wB, wC, wC1
  const T = {}
  const K = {}
  const D = {}
  const I = {}

  async function plan(userId, period, items) {
    const p = await prisma.okr27TimePlan.create({ data: { userId: BigInt(userId), periodId: period.id, availableHours: 40, status: 'SUBMITTED', submittedAt: new Date() } })
    const out = []
    for (const [i, it] of items.entries()) {
      out.push(await prisma.okr27TimePlanItem.create({
        data: {
          planId: p.id, seq: i + 1, kind: it.kind, taskId: it.task?.id ?? null, liveTaskId: it.task?.id ?? null, requirementDocId: it.doc?.id ?? null,
          projectId: it.task || it.doc ? P.id : null, workCategory: it.workCategory ?? null, krId: it.kr?.id ?? null, plannedHours: it.hours,
          status: it.status ?? 'TODO', statusSource: it.manual ? 'MANUAL' : 'AUTO', unassignedReason: it.reason ?? null, expectedOutput: it.output ?? null
        }
      }))
    }
    return { plan: p, items: out }
  }
  const ts = (period, day, hours, task) => prisma.timesheet.create({
    data: { projectId: P.id, engineerId: engE.id, workDate: keyToDate(addDays(dbDateKey(period.startDate), day)), hours, status: 'APPROVED', workContent: `${TAG} 工时`, taskId: task.id }
  })

  before(async () => {
    E = await createTestUser('FDE_ENGINEER', { name: `${TAG}-工程师E` })
    E2 = await createTestUser('FDE_ENGINEER', { name: `${TAG}-工程师E2` })
    M = await createTestUser('MANAGER', { name: `${TAG}-主管M` })
    e = api(E.token)
    engE = await prisma.engineer.findUnique({ where: { userId: BigInt(E.id) } })
    engE2 = await prisma.engineer.findUnique({ where: { userId: BigInt(E2.id) } })
    team = await prisma.team.create({ data: { name: uniqName('b0813c甲').slice(0, 50), status: 1, leaderId: BigInt(M.id) } })
    for (const u of [M, E]) await prisma.teamMembership.create({ data: { teamId: team.id, userId: BigInt(u.id) } })

    await dropYear(Y, [E.id, E2.id])
    await generatePeriods(Y)
    const weeks = await prisma.okr27Period.findMany({ where: { type: 'WEEK', year: Y }, orderBy: { seq: 'asc' } })
    const iA = weeks.findIndex((w, i) => w.monthOfWeek === 1 && weeks[i + 1]?.monthOfWeek === 2)
    wA = weeks[iA]; wB = weeks[iA + 1]
    const iC = weeks.findIndex((w, i) => w.monthOfWeek === 3 && weeks[i + 1]?.monthOfWeek === 3)
    wC = weeks[iC]; wC1 = weeks[iC + 1]
    const per = (type, seq) => prisma.okr27Period.findUnique({ where: { type_year_seq: { type, year: Y, seq } } })
    const [q1, jan, mar] = await Promise.all([per('QUARTER', 1), per('MONTH', 1), per('MONTH', 3)])
    const obj = async (periodId, title, krTitle) => {
      const o = await prisma.okrObjective.create({ data: { periodId, ownerId: BigInt(E.id), title: `${TAG} ${title}`, weight: 100 } })
      return prisma.okrKeyResult.create({ data: { objectiveId: o.id, seq: 1, title: krTitle, metricType: 'NUMBER', targetValue: 10, currentValue: 0, weight: 100 } })
    }
    K.q1 = await obj(q1.id, 'Q1', 'Q1 交付')
    K.jan = await obj(jan.id, '1 月', '1 月交付')
    K.mar = await obj(mar.id, '3 月', '3 月交付')

    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    P = await prisma.project.create({ data: { code: `B0813C-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('unit-test-B0813C 项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(M.id), createdBy: BigInt(M.id) } })
    for (const [u, eng] of [[E, engE], [E2, engE2]]) await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(u.id), engineerId: eng.id, roleInProject: 'DEV' } })
    const doc = (title, extra = {}) => prisma.requirementDoc.create({ data: { projectId: P.id, docNo: `RD-${rnd(1000, 9999)}${title.length}`, title: `${TAG} ${title}`, docType: 'MD', contentMd: '# x', createdBy: BigInt(M.id), proposedAt: keyToDate(TIMELINE.proposedAt), startedAt: keyToDate(TIMELINE.startedAt), launchAt: keyToDate(TIMELINE.launchAt), status: 'APPROVED', execStatus: 'IN_PROGRESS', ...extra } })
    D.d = await doc('文档D')
    D.mine = await doc('我负责的文档', { ownerId: BigInt(E.id) })
    const task = (title, extra = {}) => prisma.task.create({ data: { projectId: P.id, title: `${TAG} ${title}`, assigneeId: engE.id, ...extra } })
    const endB = dbDateKey(wB.endDate)
    T.done = await task('已完成功能', { status: 'DONE' })
    T.open = await task('进行中功能', { status: 'IN_PROGRESS', plannedEndAt: keyToDate(addDays(endB, 3)) })
    T.done2 = await task('手标进行中但功能已完成', { status: 'DONE' })
    T.t1 = await task('3月功能1', { status: 'IN_PROGRESS' })
    T.t2 = await task('3月功能2', { status: 'TODO' })
    T.unp1 = await task('计划外1', { status: 'IN_PROGRESS' })
    T.unp2 = await task('计划外2', { status: 'TODO' })
    T.due = await task('两周内到期', { status: 'TODO', plannedEndAt: keyToDate(addDays(endB, 10)) })
    T.dueEdge = await task('恰好第14天到期', { status: 'TODO', plannedEndAt: keyToDate(addDays(endB, 14)) })
    T.far = await task('三周后到期', { status: 'TODO', plannedEndAt: keyToDate(addDays(endB, 20)) })
    T.dueDone = await task('到期但已完成', { status: 'DONE', plannedEndAt: keyToDate(addDays(endB, 5)) })
    T.o1 = await task('我负责文档里没人排的', { requirementDocId: D.mine.id, assigneeId: null })
    T.o2 = await task('我负责文档里别人的功能', { requirementDocId: D.mine.id, assigneeId: engE2.id })
    T.o3 = await task('我负责文档里E2已排的', { requirementDocId: D.mine.id, assigneeId: null })

    // 上周(A)4 条: 2 条完成(功能 DONE / 事务类手标完成), 2 条未完成(其中 1 条功能已 DONE → 也排除)
    const a = await plan(E.id, wA, [
      { kind: 'TASK', task: T.done, hours: 4, kr: K.jan },
      { kind: 'CHORE', workCategory: 'MEETING', hours: 2, status: 'DONE', manual: true, reason: '周会' },
      { kind: 'TASK', task: T.open, hours: 8, kr: K.jan, output: '联调完成' },
      { kind: 'TASK', task: T.done2, hours: 3, status: 'DOING', manual: true, kr: K.q1 }
    ])
    ;[I.done, I.meeting, I.open, I.done2] = a.items
    await ts(wA, 1, 3, T.open)
    await ts(wA, 2, 2, T.unp1) // 计划外
    await ts(wA, 3, 1.5, T.unp2) // 计划外
    // 3 月 C 周 4 条, 公式抽查
    const c = await plan(E.id, wC, [
      { kind: 'TASK', task: T.t1, hours: 6, kr: K.mar },
      { kind: 'REQ_DOC', doc: D.d, hours: 4, kr: K.q1 },
      { kind: 'TASK', task: T.t2, hours: 2, kr: K.mar },
      { kind: 'CHORE', workCategory: 'TRAINING', hours: 3, reason: '新人培训带教' }
    ])
    ;[I.t1, I.doc, I.t2, I.training] = c.items
    await ts(wC, 0, 2.5, T.t1)
    await ts(wC, 1, 1.5, T.t2)
    // E2 本周(B)已把 o3 排进规划 → 不算「还没排进规划」
    await plan(E2.id, wB, [{ kind: 'TASK', task: T.o3, hours: 2 }])
  })

  after(async () => {
    const users = [E, E2, M].filter(Boolean)
    await dropYear(Y, users.map(u => u.id)).catch(err => console.error(err))
    for (const eng of [engE, engE2].filter(Boolean)) await prisma.timesheet.deleteMany({ where: { engineerId: eng.id } }).catch(() => {})
    if (P) {
      const tids = (await prisma.task.findMany({ where: { projectId: P.id }, select: { id: true } })).map(t => t.id)
      await prisma.activity.deleteMany({ where: { entity: 'task', entityId: { in: tids } } }).catch(() => {})
      await prisma.task.deleteMany({ where: { projectId: P.id } }).catch(() => {})
      await prisma.requirementDoc.deleteMany({ where: { projectId: P.id } }).catch(() => {})
      await prisma.projectMember.deleteMany({ where: { projectId: P.id } }).catch(() => {})
      await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    }
    await prisma.auditLog.deleteMany({ where: { userId: { in: users.map(u => BigInt(u.id)) } } }).catch(() => {})
    if (team) {
      await prisma.teamMembership.deleteMany({ where: { teamId: team.id } }).catch(() => {})
      await prisma.team.delete({ where: { id: team.id } }).catch(() => {})
    }
    for (const u of users) await u.cleanup()
  })

  test('② 上周 4 条中 2 条未完成(1 条功能已 DONE 排除)→ 返回 1 条; 计划工时 = 8 − 3 = 5h; 跨月 1 月 KR 清空且 needsKr', async () => {
    assert.equal(wA.monthOfWeek, 1)
    assert.equal(wB.monthOfWeek, 2)
    const r = await e.post('/api/okr/v27/time-plan/copy-last', { week: wkKey(wB) })
    assert.equal(r.status, 200, r.message)
    const d = r.data
    assert.equal(d.hasPlan, true)
    assert.equal(d.fromWeek, wkKey(wA))
    assert.equal(d.items.length, 1)
    const [it] = d.items
    assert.equal(it.taskId, String(T.open.id))
    assert.equal(it.carriedFromItemId, String(I.open.id))
    assert.deepEqual([it.lastPlannedHours, it.lastActualHours, it.plannedHours], [8, 3, 5])
    assert.equal(it.krId, null)
    assert.equal(it.needsKr, true)
    assert.equal(it.lastKrId, String(K.jan.id))
    assert.equal(it.expectedOutput, '联调完成')
    assert.equal(it.label, `${TAG} 进行中功能`)
    assert.equal(d.totalHours, 5)
    assert.equal(d.skipped, 0)
    const ex = Object.fromEntries(d.excluded.map(x => [x.carriedFromItemId, x.reason]))
    assert.deepEqual(ex, { [I.done.id]: 'TASK_DONE', [I.meeting.id]: 'ITEM_DONE', [I.done2.id]: 'TASK_DONE' })
    // 规划页: 「复制上周」按钮可用
    const v = await e.get(`/api/okr/v27/time-plan?week=${wkKey(wB)}`)
    assert.deepEqual(v.data.copyLast, { fromWeek: wkKey(wA), hasPlan: true })
  })

  test('② 本周已有同一功能 → skipped=1(按已存规划); 页面传未保存的表单则按表单判重; 带入的条目记 carriedFromItemId', async () => {
    const put = await e.put(`/api/okr/v27/time-plan?week=${wkKey(wB)}`, {
      items: [{ kind: 'TASK', taskId: String(T.open.id), plannedHours: 5, carriedFromItemId: String(I.open.id), unassignedReason: '请重新挂 KR' }]
    })
    assert.equal(put.status, 200, put.message)
    const saved = await prisma.okr27TimePlanItem.findFirst({ where: { taskId: T.open.id, deletedAt: null, plan: { periodId: wB.id, userId: BigInt(E.id) } } })
    assert.equal(String(saved.carriedFromItemId), String(I.open.id))
    assert.equal(put.data.items[0].carriedFromItemId, String(I.open.id))
    const r = await e.post('/api/okr/v27/time-plan/copy-last', { week: wkKey(wB) })
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.items.length, 0)
    assert.equal(r.data.skipped, 1)
    assert.deepEqual(r.data.skippedItems.map(x => x.carriedFromItemId), [String(I.open.id)])
    const viaForm = await e.post('/api/okr/v27/time-plan/copy-last', { week: wkKey(wB), items: [] })
    assert.equal(viaForm.data.items.length, 1)
    assert.equal(viaForm.data.skipped, 0)
  })

  test('计划工时公式抽查(同月 KR 保留): 6−2.5=3.5h / 4−0=4h / max(1, 2−1.5)=1h / 事务类 3h 未归属说明照带', async () => {
    const r = await e.post('/api/okr/v27/time-plan/copy-last', { week: wkKey(wC1) })
    assert.equal(r.status, 200, r.message)
    const byFrom = Object.fromEntries(r.data.items.map(x => [x.carriedFromItemId, x]))
    assert.equal(r.data.items.length, 4)
    assert.deepEqual([byFrom[I.t1.id].plannedHours, byFrom[I.doc.id].plannedHours, byFrom[I.t2.id].plannedHours, byFrom[I.training.id].plannedHours], [3.5, 4, 1, 3])
    assert.deepEqual([byFrom[I.t1.id].lastActualHours, byFrom[I.t2.id].lastActualHours], [2.5, 1.5])
    assert.equal(byFrom[I.t1.id].krId, String(K.mar.id))
    assert.equal(byFrom[I.t1.id].needsKr, false)
    assert.equal(byFrom[I.doc.id].krId, String(K.q1.id)) // 季度 KR 覆盖下一周
    assert.equal(byFrom[I.doc.id].kind, 'REQ_DOC')
    assert.equal(byFrom[I.training.id].unassignedReason, '新人培训带教')
    assert.equal(byFrom[I.training.id].workCategory, 'TRAINING')
    assert.equal(r.data.totalHours, 11.5)
  })

  test('上周没有规划 → hasPlan=false(按钮置灰「上周没有时间规划」); 别人代调 403', async () => {
    const r = await e.post('/api/okr/v27/time-plan/copy-last', { week: wkKey(wA) })
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.hasPlan, false)
    assert.equal(r.data.message, '上周没有时间规划')
    assert.equal(r.data.items.length, 0)
    const v = await e.get(`/api/okr/v27/time-plan?week=${wkKey(wA)}`)
    assert.equal(v.data.copyLast.hasPlan, false)
    const other = await e.post('/api/okr/v27/time-plan/copy-last', { week: wkKey(wB), userId: M.id })
    assert.equal(other.status, 403)
    assert.equal(other.code, 8425)
  })

  test('③ 下周建议: 上周计划外功能 100% 出现; 两周内到期(含第 14 天)出现、三周后 / 已完成不出现; 我负责文档里没人排的出现; 已排进规划的不出现', async () => {
    const r = await e.get(`/api/okr/v27/time-plan/suggestions?week=${wkKey(wB)}`)
    assert.equal(r.status, 200, r.message)
    const by = Object.fromEntries(r.data.rows.filter(x => x.taskId).map(x => [x.taskId, x]))
    // ① 计划外: 两条都在, 带小时数
    for (const [t, h] of [[T.unp1, 2], [T.unp2, 1.5]]) {
      assert.ok(by[t.id], `计划外 ${t.title} 应出现`)
      assert.ok(by[t.id].sources.includes('UNPLANNED'))
      assert.equal(by[t.id].hours, h)
    }
    // ② 两周内到期
    assert.ok(by[T.due.id]?.sources.includes('DUE_SOON'))
    assert.ok(by[T.dueEdge.id]?.sources.includes('DUE_SOON'))
    assert.equal(by[T.far.id], undefined)
    assert.equal(by[T.dueDone.id], undefined)
    // ③ 我负责的文档: 没人排的出现; 别人的不出现; E2 已排的不出现
    assert.ok(by[T.o1.id]?.sources.includes('DOC_OWNER'))
    assert.equal(by[T.o1.id].addable, true)
    assert.equal(by[T.o2.id], undefined)
    assert.equal(by[T.o3.id], undefined)
    // 已在我本周规划里的(进行中功能, 也是两周内到期)不出现
    assert.equal(by[T.open.id], undefined)
    assert.equal(r.data.dueBy, addDays(dbDateKey(wB.endDate), 14))
    // 计划外排在最前
    assert.ok(r.data.rows[0].sources.includes('UNPLANNED'))
    assert.ok(r.data.counts.UNPLANNED >= 2)

    // 把两周内到期的排进规划 → 不再出现
    const put = await e.put(`/api/okr/v27/time-plan?week=${wkKey(wB)}`, {
      items: [
        { kind: 'TASK', taskId: String(T.open.id), plannedHours: 5, unassignedReason: '请重新挂 KR' },
        { kind: 'TASK', taskId: String(T.due.id), plannedHours: 2 }
      ]
    })
    assert.equal(put.status, 200, put.message)
    const r2 = await e.get(`/api/okr/v27/time-plan/suggestions?week=${wkKey(wB)}`)
    assert.equal(r2.data.rows.some(x => x.taskId === String(T.due.id)), false)
    assert.equal(r2.data.rows.some(x => x.taskId === String(T.unp1.id)), true)
  })
})
