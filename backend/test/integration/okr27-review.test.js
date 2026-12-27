// 集成测试 - 0.8.14 OKR 2.0 P1-a: 自评备注 + 主管复核(OKR-17)、计划变更留痕(OKR-18)、周结算卡(OKR-19)
//
// 测试年份: 2931–2939 里随机一年(远期周: 规划能提交; 周结算用注入时间 + years / userIds 过滤, 只碰自己的人)。
// 周期 generatePeriods 现建, O / KR 由 prisma 建, 收尾 dropYear 一并删(规划、条目、关联、快照、备注、复核、结算说明、修改记录、O / KR、周期)。
// 人物: 工程师 E(复核 / 留痕)、E3(结算卡)、E4(草稿不交)、同事 E2(看不了别人) / 主管 M(团队甲负责人 + 项目经理) / 管理员 A。
// 复核造数(E): 年 KR Y1 ← Q1 KR q1 ← { 1 月 mJan 手填 4/10 = 0.4, 2 月 mFeb 手填 6/10 = 0.6 }(拆解权重各 50)
//   → q1 = 0.5、Y1 = 0.5;2 月 O = 0.6。主管把 mFeb 复核为 0.9 → q1 = Y1 = (0.4 + 0.9) ÷ 2 = 0.65, 2 月 O / 期 = 0.9, 系统值 0.6 保留
// 结算卡造数(E3, W10 = 3 月 / Q1): 规划 3 条 —— 功能 T1 8h(挂 3 月 KR)、功能 T2 2h(未归属)、会议 2h(挂 Q1 KR);
//   工时 T1 6h(APPROVED)、T2 3h(SUBMITTED)、计划外 T5 2h(项目 P)、会议 1.5h(项目 P2)、草稿 4h(不计) → 合计 12.5h
//   按项目 P 11 + P2 1.5; 按 KR 3 月 6 + Q1 1.5 + 未归属 3 + 计划外 2 = 12.5
//   功能 4 个: T1 本周完成待验收、T2 本周验收(上周完成)、T3 本周完成后又打回、T4 文档签回(已验收); 不算: T5 上周完成 / T6 别人的 / T7 已删
//   文档 2 份: D1 本周签回、D2 本周上线; 不算: D3 上周签回 / D4 别人负责 / D5 已删
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { createTestUser, api, uniqName, TIMELINE } from './helpers.js'
import { generatePeriods } from '../../src/services/okr27Periods.js'
import { addDays, dbDateKey, keyToDate } from '../../src/services/okr27Rules.js'
import { okr27PlanSettleTick, resolveWeekPeriod } from '../../src/services/okr27Plan.js'
import { okr27KrSettleTick } from '../../src/services/okr27Calc.js'
import { weekSettlement, saveWeeklyNote } from '../../src/services/okr27Settlement.js'

const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1))
const Y = rnd(2931, 2939)
const TAG = `unit-test-B0814-${process.pid}`
const W06 = `${Y}-W06`
const W08 = `${Y}-W08`
const W10 = `${Y}-W10`
const near = (a, b, eps = 0.0001) => Math.abs(Number(a) - Number(b)) <= eps
const v27 = '/api/okr/v27'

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
  await prisma.okr27KrNote.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27KrReview.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27WeeklyNote.deleteMany({ where: { periodId: { in: pids } } })
  const oids = (await prisma.okrObjective.findMany({ where: { periodId: { in: pids } }, select: { id: true } })).map(o => o.id)
  await prisma.okrKeyResult.deleteMany({ where: { objectiveId: { in: oids } } })
  await prisma.okrObjective.deleteMany({ where: { id: { in: oids } } })
  await prisma.okrPlanAudit.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27GoalState.deleteMany({ where: { periodId: { in: pids } } })
  await prisma.okr27Period.deleteMany({ where: { id: { in: pids } } })
}

describe('0.8.14 OKR 2.0 P1-a 复核 / 备注 / 变更留痕 / 周结算卡', () => {
  let E, E2, E3, E4, M, A
  let e, e2, e3, m, a
  let engE, engE2, engE3, team, P, P2
  const K = {}
  const T = {}
  const D = {}
  let w10
  const per = (type, seq) => prisma.okr27Period.findUnique({ where: { type_year_seq: { type, year: Y, seq } } })

  before(async () => {
    E = await createTestUser('FDE_ENGINEER', { name: `${TAG}-工程师E` })
    E2 = await createTestUser('FDE_ENGINEER', { name: `${TAG}-同事E2` })
    E3 = await createTestUser('FDE_ENGINEER', { name: `${TAG}-工程师E3` })
    E4 = await createTestUser('FDE_ENGINEER', { name: `${TAG}-工程师E4` })
    M = await createTestUser('MANAGER', { name: `${TAG}-主管M` })
    A = await createTestUser('ADMIN', { name: `${TAG}-管理员A` })
    e = api(E.token); e2 = api(E2.token); e3 = api(E3.token); m = api(M.token); a = api(A.token)
    engE = await prisma.engineer.findUnique({ where: { userId: BigInt(E.id) } })
    engE2 = await prisma.engineer.findUnique({ where: { userId: BigInt(E2.id) } })
    engE3 = await prisma.engineer.findUnique({ where: { userId: BigInt(E3.id) } })
    team = await prisma.team.create({ data: { name: uniqName('b0814甲').slice(0, 50), status: 1, leaderId: BigInt(M.id) } })
    for (const u of [M, E, E3, E4, A]) await prisma.teamMembership.create({ data: { teamId: team.id, userId: BigInt(u.id) } })

    await dropYear(Y, [E.id, E3.id, E4.id])
    await generatePeriods(Y)
    const [yP, q1, jan, feb, mar] = await Promise.all([per('YEAR', 1), per('QUARTER', 1), per('MONTH', 1), per('MONTH', 2), per('MONTH', 3)])
    const obj = async (owner, periodId, title, krs, parentObjectiveId = null) => {
      const o = await prisma.okrObjective.create({ data: { periodId, ownerId: BigInt(owner.id), title: `${TAG} ${title}`, weight: 100, parentObjectiveId } })
      const out = []
      for (const [i, k] of krs.entries()) {
        out.push(await prisma.okrKeyResult.create({
          data: { objectiveId: o.id, seq: i + 1, title: k.title, metricType: k.metricType, targetValue: k.target, currentValue: k.current ?? 0, weight: k.weight ?? 100 / krs.length, parentKrId: k.parent?.id ?? null, rollupWeight: k.rw ?? null }
        }))
      }
      return { o, krs: out }
    }
    // E: 复核链
    const yo = await obj(E, yP.id, '年度', [{ title: '全年交付', metricType: 'NUMBER', target: 10, current: 0 }])
    ;[K.Y1] = yo.krs
    K.yo = yo.o
    const qo = await obj(E, q1.id, 'Q1', [{ title: 'Q1 交付', metricType: 'NUMBER', target: 10, parent: K.Y1 }], yo.o.id)
    ;[K.q1] = qo.krs
    K.qo = qo.o
    ;[K.mJan] = (await obj(E, jan.id, '1 月', [{ title: '1 月交付', metricType: 'NUMBER', target: 10, current: 4, parent: K.q1, rw: 50 }], qo.o.id)).krs
    const fo = await obj(E, feb.id, '2 月', [{ title: '2 月交付', metricType: 'NUMBER', target: 10, current: 6, parent: K.q1, rw: 50 }], qo.o.id)
    ;[K.mFeb] = fo.krs
    K.fo = fo.o
    // E 的周规划要挂的 2 月 KR(W06 归 2 月)已经有 mFeb
    // E3: 结算卡用的 3 月 / Q1 KR
    const yo3 = await obj(E3, yP.id, '年度', [{ title: 'E3 全年', metricType: 'NUMBER', target: 10 }])
    const qo3 = await obj(E3, q1.id, 'Q1', [{ title: 'E3 Q1 会议', metricType: 'NUMBER', target: 10, parent: yo3.krs[0] }], yo3.o.id)
    ;[K.q3] = qo3.krs
    ;[K.mar3] = (await obj(E3, mar.id, '3 月', [{ title: 'E3 3 月交付', metricType: 'NUMBER', target: 10, parent: K.q3 }], qo3.o.id)).krs

    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    const mkProject = (suffix) => prisma.project.create({ data: { code: `B0814-${suffix}-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName(`unit-test-B0814 项目${suffix}`), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(M.id), createdBy: BigInt(M.id) } })
    P = await mkProject('P')
    P2 = await mkProject('P2')
    for (const [u, eng] of [[E, engE], [E2, engE2], [E3, engE3]]) await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(u.id), engineerId: eng.id, roleInProject: 'DEV' } })

    w10 = await per('WEEK', 10)
    assert.equal(w10.monthOfWeek, 3)
  })

  after(async () => {
    const users = [E, E2, E3, E4, M, A].filter(Boolean)
    await dropYear(Y, users.map(u => u.id)).catch(err => console.error(err))
    for (const eng of [engE, engE2, engE3].filter(Boolean)) await prisma.timesheet.deleteMany({ where: { engineerId: eng.id } }).catch(() => {})
    for (const p of [P, P2].filter(Boolean)) {
      const tids = (await prisma.task.findMany({ where: { projectId: p.id }, select: { id: true } })).map(t => t.id)
      await prisma.deliveryLog.deleteMany({ where: { functionId: { in: tids } } }).catch(() => {})
      await prisma.activity.deleteMany({ where: { entity: 'task', entityId: { in: tids } } }).catch(() => {})
      await prisma.task.deleteMany({ where: { projectId: p.id } }).catch(() => {})
      await prisma.requirementDoc.deleteMany({ where: { projectId: p.id } }).catch(() => {})
      await prisma.projectMember.deleteMany({ where: { projectId: p.id } }).catch(() => {})
      await prisma.project.delete({ where: { id: p.id } }).catch(() => {})
    }
    await prisma.activity.deleteMany({ where: { actorId: { in: users.map(u => BigInt(u.id)) } } }).catch(() => {})
    await prisma.auditLog.deleteMany({ where: { userId: { in: users.map(u => BigInt(u.id)) } } }).catch(() => {})
    if (team) {
      await prisma.teamMembership.deleteMany({ where: { teamId: team.id } }).catch(() => {})
      await prisma.team.delete({ where: { id: team.id } }).catch(() => {})
    }
    for (const u of users) await u.cleanup()
  })

  // ------------------------------------------------------------ OKR-17

  test('17-① 自评备注: 本人写 / 改 / 清; >500 字 422; 主管 / 同事写别人的 403; 树上能看到; 数字不变', async () => {
    const url = `${v27}/krs/${K.mFeb.id}/note`
    const w = await e.post(url, { content: '  客户延期一周，本月交付受影响  ' })
    assert.equal(w.status, 200, w.message)
    assert.equal(w.data.note.content, '客户延期一周，本月交付受影响')
    const w2 = await e.post(url, { periodId: String((await per('MONTH', 2)).id), content: '已和客户确认，下周补齐' })
    assert.equal(w2.status, 200, w2.message)
    assert.equal(await prisma.okr27KrNote.count({ where: { krId: K.mFeb.id } }), 1, '每条 KR 每期一条, 再写是改')
    const long = await e.post(url, { content: '字'.repeat(501) })
    assert.equal(long.status, 422)
    assert.equal(long.code, 8437)
    const wrongPeriod = await e.post(url, { periodId: String((await per('MONTH', 1)).id), content: 'x' })
    assert.equal(wrongPeriod.status, 422, 'periodId 和 KR 所在期不一致')
    for (const who of [m, e2]) {
      const f = await who.post(url, { content: '代写' })
      assert.equal(f.status, 403)
      assert.equal(f.code, 8436)
    }
    const tree = await e.get(`${v27}/tree?year=${Y}`)
    assert.equal(tree.status, 200, tree.message)
    const feb = tree.data.tree.children[0].children[1]
    const kr = feb.objectives[0].keyResults[0]
    assert.equal(kr.note.content, '已和客户确认，下周补齐')
    assert.ok(near(kr.calc.progress, 0.6), '备注不改数字')
    assert.deepEqual(tree.data.can, { note: true, review: false })
    // 清掉再写回(后面的用例不依赖)
    const clr = await e.post(url, { content: '' })
    assert.equal(clr.data.note, null)
    assert.equal(await prisma.okr27KrNote.count({ where: { krId: K.mFeb.id } }), 0)
  })

  test('17-② 复核反例: 员工复核自己 / 同事 403;不写原因 / 原因 < 10 字 / 达成率越界 422;无效的不留记录', async () => {
    const url = `${v27}/krs/${K.mFeb.id}/review`
    const good = { reviewedProgress: 0.9, reason: '客户现场验收已通过，系统还没计入' }
    for (const who of [e, e2]) {
      const f = await who.post(url, good)
      assert.equal(f.status, 403, '员工不能复核')
      assert.equal(f.code, 8436)
    }
    const noReason = await m.post(url, { reviewedProgress: 0.9 })
    assert.equal(noReason.status, 422)
    assert.equal(noReason.code, 8435)
    assert.equal(noReason.raw.error, 'REVIEW_INVALID')
    assert.ok(noReason.raw.data.errors.some(x => x.path === 'reason'))
    const short = await m.post(url, { reviewedProgress: 0.9, reason: '一二三四五六七八九' }) // 9 字
    assert.equal(short.status, 422)
    const range = await m.post(url, { reviewedProgress: 1.5, reason: good.reason })
    assert.equal(range.status, 422)
    assert.ok(range.raw.data.errors.some(x => x.path === 'reviewedProgress'))
    assert.equal(await prisma.okr27KrReview.count({ where: { krId: K.mFeb.id } }), 0)
  })

  test('17-③ 主管复核 2 月 KR 0.6 → 0.9: 往上重算 Q1 / 年 0.5 → 0.65, 2 月 O / 期 0.6 → 0.9;系统值保留;写 audit + 通知本人', async () => {
    const r = await m.post(`${v27}/krs/${K.mFeb.id}/review`, { periodId: String((await per('MONTH', 2)).id), reviewedProgress: 0.9, reason: '客户现场验收已通过，系统还没计入' })
    assert.equal(r.status, 200, r.message)
    const d = r.data
    assert.ok(near(d.review.autoProgress, 0.6), '原值 60% 留痕')
    assert.ok(near(d.review.reviewedProgress, 0.9))
    // 复核前后的链: 2 月 KR → Q1 KR → 年 KR
    assert.deepEqual(d.previous.chain.map(x => [x.level, x.progress]), [['MONTH', 0.6], ['QUARTER', 0.5], ['YEAR', 0.5]])
    assert.deepEqual(d.current.chain.map(x => [x.level, x.progress]), [['MONTH', 0.9], ['QUARTER', 0.65], ['YEAR', 0.65]])
    assert.ok(near(d.current.chain[0].systemProgress, 0.6))
    assert.ok(near(d.current.objectives[String(K.fo.id)], 0.9))
    assert.ok(near(d.current.objectives[String(K.qo.id)], 0.65))
    assert.ok(near(d.current.objectives[String(K.yo.id)], 0.65))
    const pv = Object.values(d.current.periods).map(p => [p.key, p.progress]).sort()
    assert.deepEqual(pv, [[`${Y}`, 0.65], [`${Y}-02`, 0.9], [`${Y}-Q1`, 0.65]])
    const audit = await prisma.auditLog.findFirst({ where: { userId: BigInt(M.id), action: 'okr27.kr.review' } })
    assert.ok(audit, '复核写 audit_logs')
    const note = await prisma.notification.findFirst({ where: { userId: BigInt(E.id), type: 'OKR27_KR_REVIEWED' } })
    assert.ok(note && note.body.includes('60%') && note.body.includes('90%'), '通知本人(原值 / 新值)')
    // 树: 员工看到「已复核 · 主管名」, 系统值灰显
    const tree = await e.get(`${v27}/tree?year=${Y}`)
    const q = tree.data.tree.children[0]
    const kr = q.children[1].objectives[0].keyResults[0]
    assert.ok(near(kr.calc.progress, 0.9))
    assert.ok(near(kr.calc.systemProgress, 0.6))
    assert.equal(kr.calc.review.reviewer.name, M.name)
    assert.equal(kr.calc.review.reason, '客户现场验收已通过，系统还没计入')
    assert.ok(near(q.objectives[0].keyResults[0].calc.progress, 0.65))
    assert.ok(near(tree.data.tree.progress, 0.65))
    // 主管看: 有「复核」没有「写备注」
    const mt = await m.get(`${v27}/tree?year=${Y}&userId=${E.id}`)
    assert.deepEqual(mt.data.can, { note: false, review: true })
    const e2t = await e2.get(`${v27}/tree?year=${Y}&userId=${E.id}`)
    assert.equal(e2t.status, 403, '同事看不了别人的树')
  })

  test('17-④ 复核只增不改: 管理员再复核 0.8 → 2 条记录(原值 / 新值 / 原因 / 操作人 / 时间), 第一条原样;最新一条生效;复核占比', async () => {
    const first = await prisma.okr27KrReview.findFirst({ where: { krId: K.mFeb.id } })
    const r = await a.post(`${v27}/krs/${K.mFeb.id}/review`, { reviewedProgress: 0.8, reason: '复盘后按交付物重新核定为八成' })
    assert.equal(r.status, 200, r.message)
    assert.ok(near(r.data.review.autoProgress, 0.6), '原值仍是系统值 60%, 不是上一次复核值')
    const h = await m.get(`${v27}/krs/${K.mFeb.id}/reviews`)
    assert.equal(h.status, 200, h.message)
    assert.equal(h.data.items.length, 2)
    const [newest, oldest] = h.data.items
    assert.deepEqual([newest.autoProgress, newest.reviewedProgress, newest.reviewer.name], [0.6, 0.8, A.name])
    assert.deepEqual([oldest.autoProgress, oldest.reviewedProgress, oldest.reviewer.name, oldest.reason], [0.6, 0.9, M.name, '客户现场验收已通过，系统还没计入'])
    assert.ok(newest.createdAt && oldest.createdAt)
    assert.equal(h.data.can.review, true)
    const again = await prisma.okr27KrReview.findUnique({ where: { id: first.id } })
    assert.deepEqual([again.reviewedProgress, again.reason, String(again.reviewerId), again.createdAt.getTime()], [first.reviewedProgress, first.reason, String(first.reviewerId), first.createdAt.getTime()])
    const tree = await e.get(`${v27}/tree?year=${Y}`)
    const kr = tree.data.tree.children[0].children[1].objectives[0].keyResults[0]
    assert.ok(near(kr.calc.progress, 0.8))
    assert.equal(kr.calc.review.count, 2)
    assert.ok(near(tree.data.tree.progress, 0.6), '年 = (0.4 + 0.8) ÷ 2')
    const eh = await e2.get(`${v27}/krs/${K.mFeb.id}/reviews`)
    assert.equal(eh.status, 403)
  })

  test('17-⑤ 月结后: 快照存系统值 0.6, 读出来仍按复核值 0.8;复核过的上级汇总照样用复核值', async () => {
    const feb = await per('MONTH', 2)
    const jan = await per('MONTH', 1)
    try {
      const s = await okr27KrSettleTick(new Date(`${Y}-03-06T00:00:00Z`), { years: [Y] })
      assert.ok(s.settled.some(x => x.period === `${Y}-02`))
      const snap = await prisma.okr27KrSnapshot.findFirst({ where: { krId: K.mFeb.id, kind: 'SETTLED' } })
      assert.ok(near(snap.progress, 0.6), '快照存系统值')
      assert.ok(near(snap.detail.reviewed.progress, 0.8))
      const tree = await e.get(`${v27}/tree?year=${Y}`)
      const kr = tree.data.tree.children[0].children[1].objectives[0].keyResults[0]
      assert.equal(kr.calc.settled, true)
      assert.ok(near(kr.calc.progress, 0.8))
      assert.ok(near(kr.calc.systemProgress, 0.6))
      assert.ok(near(tree.data.tree.children[0].objectives[0].keyResults[0].calc.progress, 0.6))
    } finally {
      await prisma.okr27KrSnapshot.deleteMany({ where: { periodId: { in: [feb.id, jan.id] } } })
      await prisma.okr27Period.updateMany({ where: { year: Y, type: 'MONTH' }, data: { settledAt: null, status: 'UPCOMING' } })
    }
  })

  // ------------------------------------------------------------ OKR-18

  test('18-① 提交后的修改: 不写原因 422, 原因 < 4 字 422;写了原因 → 字段级 旧 → 新(功能 A 8h → 12h、新增 功能 B 4h、可用工时 40h → 36h)', async () => {
    T.a = await prisma.task.create({ data: { projectId: P.id, title: `${TAG} 功能A`, assigneeId: engE.id } })
    T.b = await prisma.task.create({ data: { projectId: P.id, title: `${TAG} 功能B`, assigneeId: engE.id } })
    const item = (t, h, kr, extra = {}) => ({ kind: 'TASK', taskId: String(t.id), plannedHours: h, krId: kr ? String(kr.id) : null, ...extra })
    // 草稿 / 首次提交不留痕
    const d = await e.put(`${v27}/time-plan?week=${W06}`, { items: [item(T.a, 8, K.mFeb)] })
    assert.equal(d.status, 200, d.message)
    const s = await e.post(`${v27}/time-plan/submit`, { week: W06, items: [item(T.a, 8, K.mFeb)] })
    assert.equal(s.status, 200, s.message)
    assert.equal(s.data.status, 'SUBMITTED')
    assert.equal(s.data.can.changeNeedsReason, true)
    const wk = await per('WEEK', 6)
    assert.equal(await prisma.okrPlanAudit.count({ where: { periodId: wk.id, ownerId: BigInt(E.id) } }), 0, '草稿 / 首次提交不写修改记录')
    const ia = s.data.items[0]
    const body = { availableHours: 36, availableReasonType: 'LEAVE', availableReason: '周五请半天假', items: [{ ...ia, plannedHours: 12 }, item(T.b, 4, K.mFeb)] }
    const noReason = await e.put(`${v27}/time-plan?week=${W06}`, body)
    assert.equal(noReason.status, 422)
    assert.equal(noReason.code, 8438)
    assert.equal(noReason.raw.error, 'CHANGE_REASON_REQUIRED')
    const short = await e.put(`${v27}/time-plan?week=${W06}`, { ...body, changeReason: '改了' })
    assert.equal(short.status, 422)
    assert.equal(await prisma.okrPlanAudit.count({ where: { periodId: wk.id } }), 0, '422 不留痕')
    const plan0 = await prisma.okr27TimePlanItem.findFirst({ where: { id: BigInt(ia.id) } })
    assert.equal(Number(plan0.plannedHours), 8, '422 不改数据')

    const ok = await e.put(`${v27}/time-plan?week=${W06}`, { ...body, changeReason: '客户追加导出需求' })
    assert.equal(ok.status, 200, ok.message)
    const lines = ok.data.saved.changes.map(c => c.line)
    assert.ok(lines.includes(`功能 ${TAG} 功能A 计划 8h → 12h`), lines.join(' | '))
    assert.ok(lines.includes(`新增 功能 ${TAG} 功能B 4h`), lines.join(' | '))
    assert.ok(lines.includes('可用工时 40h → 36h'), lines.join(' | '))
    const rows = await prisma.okrPlanAudit.findMany({ where: { periodId: wk.id, ownerId: BigInt(E.id) }, orderBy: { id: 'asc' } })
    assert.equal(rows.length, 4) // 可用工时 / 可用工时原因 / A 小时 / 新增 B
    const hours = rows.find(r => r.field === 'plannedHours')
    assert.deepEqual([hours.targetType, hours.action, hours.targetRef, hours.beforeText, hours.afterText, hours.reason], ['TIME_ITEM', 'TIME_ITEM_UPDATE', `功能 ${TAG} 功能A`, '8h', '12h', '客户追加导出需求'])
    const add = rows.find(r => r.action === 'TIME_ITEM_ADD')
    assert.equal(add.beforeText, null)
    assert.ok(add.afterText.startsWith(`功能 ${TAG} 功能B 4h`))
    const avail = rows.find(r => r.field === 'availableHours')
    assert.deepEqual([avail.targetType, avail.beforeText, avail.afterText], ['TIME_PLAN', '40h', '36h'])
    assert.ok(rows.every(r => String(r.actorId) === E.id))
  })

  test('18-② 换 KR / 删条目各留一条;只改条目状态(手动标完成)不要原因、不留痕', async () => {
    const wk = await per('WEEK', 6)
    const v = await e.get(`${v27}/time-plan?week=${W06}`)
    const [ia, ib] = v.data.items
    const swap = await e.put(`${v27}/time-plan?week=${W06}`, { availableHours: 36, availableReasonType: 'LEAVE', availableReason: '周五请半天假', items: [{ ...ia, krId: null, unassignedReason: '临时支援售前演示' }], changeReason: '功能 B 挪到下周' })
    assert.equal(swap.status, 200, swap.message)
    const rows = await prisma.okrPlanAudit.findMany({ where: { periodId: wk.id, reason: '功能 B 挪到下周' } })
    const kr = rows.find(r => r.field === 'krId')
    assert.deepEqual([kr.beforeText, kr.afterText], [`${TAG} 2 月 › 2 月交付`, '未归属'])
    const del = rows.find(r => r.action === 'TIME_ITEM_REMOVE')
    assert.ok(del && del.beforeText.startsWith(`功能 ${TAG} 功能B 4h`) && del.afterText === null)
    assert.ok(ib)
    const before = await prisma.okrPlanAudit.count({ where: { periodId: wk.id } })
    const cur = swap.data.items[0]
    const done = await e.put(`${v27}/time-plan?week=${W06}`, { availableHours: 36, availableReasonType: 'LEAVE', availableReason: '周五请半天假', items: [{ ...cur, status: 'DONE', statusSource: 'MANUAL' }] })
    assert.equal(done.status, 200, done.message)
    assert.equal(done.data.items[0].status, 'DONE')
    assert.equal(await prisma.okrPlanAudit.count({ where: { periodId: wk.id } }), before, '只改状态不算计划层改动')
  })

  test('18-③ 修改记录: 本人 / 主管 / 管理员能看(按保存分组), 同事 403;已结算的周 409 PLAN_SETTLED + 按钮置灰', async () => {
    const mine = await e.get(`${v27}/time-plan/audit?week=${W06}`)
    assert.equal(mine.status, 200, mine.message)
    assert.equal(mine.data.groups.length, 2)
    assert.deepEqual(mine.data.groups.map(g => g.reason), ['功能 B 挪到下周', '客户追加导出需求'])
    assert.equal(mine.data.groups[1].changes.length, 4)
    assert.ok(mine.data.items.every(i => i.actorName === E.name))
    const mg = await m.get(`${v27}/time-plan/audit?week=${W06}&userId=${E.id}`)
    assert.equal(mg.status, 200, mg.message)
    assert.equal(mg.data.items.length, mine.data.items.length)
    assert.equal((await a.get(`${v27}/time-plan/audit?week=${W06}&userId=${E.id}`)).status, 200)
    const no = await e2.get(`${v27}/time-plan/audit?week=${W06}&userId=${E.id}`)
    assert.equal(no.status, 403)
    assert.equal(no.code, 8439)
    const view = await e2.get(`${v27}/time-plan?week=${W06}&userId=${E.id}`)
    assert.equal(view.status, 403)

    // 已结算: 直接造一张 SETTLED 的规划
    const wk8 = await per('WEEK', 8)
    await prisma.okr27TimePlan.create({ data: { userId: BigInt(E.id), periodId: wk8.id, availableHours: 40, status: 'SETTLED', submittedAt: new Date(), settledAt: new Date(), settleSnapshot: { items: [], total: 0 } } })
    const put = await e.put(`${v27}/time-plan?week=${W08}`, { items: [], changeReason: '想改一下已结算的' })
    assert.equal(put.status, 409)
    assert.equal(put.code, 8413)
    assert.equal(put.raw.error, 'PLAN_SETTLED')
    const sub = await e.post(`${v27}/time-plan/submit`, { week: W08, items: [] })
    assert.equal(sub.status, 409)
    const v8 = await e.get(`${v27}/time-plan?week=${W08}`)
    assert.equal(v8.data.can.edit, false)
    assert.equal(v8.data.can.settled, true)
  })

  // ------------------------------------------------------------ OKR-19

  test('19-① 结算卡: 功能 4(已验收 2 / 待验收 1 / 打回 1)、文档 2、工时 12.5 = 按项目 11 + 1.5 = 按 KR 6 + 1.5 + 未归属 3 + 计划外 2', async () => {
    const start = dbDateKey(w10.startDate)
    const at = (off, hh = 4) => new Date(`${addDays(start, off)}T${String(hh).padStart(2, '0')}:00:00Z`) // +8 = 中午
    const lastWeek = at(-3)
    const doc = (title, extra) => prisma.requirementDoc.create({ data: { projectId: P.id, docNo: `RD-${rnd(1000, 9999)}${title.length}`, title: `${TAG} ${title}`, docType: 'MD', contentMd: '# x', createdBy: BigInt(M.id), proposedAt: keyToDate(TIMELINE.proposedAt), startedAt: keyToDate(TIMELINE.startedAt), launchAt: keyToDate(TIMELINE.launchAt), status: 'APPROVED', execStatus: 'IN_PROGRESS', ownerId: BigInt(E3.id), ...extra } })
    D.d1 = await doc('本周签回', { acceptedAt: at(2) })
    D.d2 = await doc('本周上线', { execStatus: 'LAUNCHED', launchedAt: keyToDate(addDays(start, 4)) })
    D.d3 = await doc('上周签回', { acceptedAt: lastWeek })
    D.d4 = await doc('别人负责', { acceptedAt: at(2), ownerId: BigInt(M.id) })
    D.d5 = await doc('已删', { acceptedAt: at(2), deletedAt: at(3) })
    const task = (title, extra = {}) => prisma.task.create({ data: { projectId: P.id, title: `${TAG} ${title}`, assigneeId: engE3.id, ...extra } })
    const log = (t, event, when) => prisma.deliveryLog.create({ data: { functionId: t.id, event, occurredAt: when } })
    T.t1 = await task('T1 本周完成', { status: 'DONE', completedAt: at(1) }); await log(T.t1, 'COMPLETED', at(1))
    T.t2 = await task('T2 本周验收', { status: 'VERIFIED', completedAt: lastWeek, verifiedAt: at(2) }); await log(T.t2, 'COMPLETED', lastWeek)
    T.t3 = await task('T3 完成后打回', { status: 'IN_PROGRESS' }); await log(T.t3, 'COMPLETED', at(0)); await log(T.t3, 'REOPENED', at(3))
    T.t4 = await task('T4 文档签回', { status: 'DONE', completedAt: at(1), requirementDocId: D.d1.id })
    T.t5 = await task('T5 上周完成', { status: 'DONE', completedAt: lastWeek }); await log(T.t5, 'COMPLETED', lastWeek)
    T.t6 = await task('T6 别人的', { status: 'DONE', completedAt: at(1), assigneeId: engE2.id }); await log(T.t6, 'COMPLETED', at(1))
    T.t7 = await task('T7 已删', { status: 'DONE', completedAt: at(1), deletedAt: at(2) }); await log(T.t7, 'COMPLETED', at(1))

    const sub = await e3.post(`${v27}/time-plan/submit`, {
      week: W10,
      items: [
        { kind: 'TASK', taskId: String(T.t1.id), plannedHours: 8, krId: String(K.mar3.id) },
        { kind: 'TASK', taskId: String(T.t2.id), plannedHours: 2, krId: null, unassignedReason: '协助联调接口' },
        { kind: 'CHORE', workCategory: 'MEETING', plannedHours: 2, krId: String(K.q3.id) }
      ]
    })
    assert.equal(sub.status, 200, sub.message)
    const ts = (off, hours, status, extra) => prisma.timesheet.create({ data: { projectId: P.id, engineerId: engE3.id, workDate: keyToDate(addDays(start, off)), hours, status, workContent: `${TAG} 工时`, ...extra } })
    await ts(0, 6, 'APPROVED', { taskId: T.t1.id })
    await ts(1, 3, 'SUBMITTED', { taskId: T.t2.id })
    await ts(2, 2, 'APPROVED', { taskId: T.t5.id })
    await ts(3, 1.5, 'APPROVED', { projectId: P2.id, workCategory: 'MEETING' })
    await ts(3, 4, 'DRAFT', { taskId: T.t1.id })

    const r = await e3.get(`${v27}/week-settlement?week=${W10}`)
    assert.equal(r.status, 200, r.message)
    const c = r.data
    assert.equal(c.source, 'LIVE')
    assert.deepEqual([c.features.count, c.features.accepted, c.features.pending, c.features.rejected], [4, 2, 1, 1])
    const st = Object.fromEntries(c.features.items.map(f => [f.title.replace(`${TAG} `, ''), f.acceptance]))
    assert.deepEqual(st, { 'T1 本周完成': 'PENDING', 'T2 本周验收': 'ACCEPTED', 'T3 完成后打回': 'REJECTED', 'T4 文档签回': 'ACCEPTED' })
    assert.equal(c.docs.count, 2)
    assert.deepEqual(c.docs.items.map(d => [d.title.replace(`${TAG} `, ''), d.events]), [['本周签回', ['ACCEPTED']], ['本周上线', ['LAUNCHED']]])
    assert.equal(c.hours.total, 12.5)
    assert.equal(c.hours.unplannedHours, 2)
    assert.deepEqual(c.hours.byProject.map(x => [x.projectId, x.hours]), [[String(P.id), 11], [String(P2.id), 1.5]])
    const byKr = Object.fromEntries(c.hours.byKr.map(x => [x.krId ?? 'none', x.hours]))
    assert.deepEqual(byKr, { [String(K.mar3.id)]: 6, none: 3, [String(K.q3.id)]: 1.5 })
    assert.deepEqual([c.hours.check.byProject, c.hours.check.byKrPlusUnplanned], [12.5, 12.5])
    // 和 OKR-11 的实际合计一致
    const act = await e3.get(`${v27}/time-plan/actuals?week=${W10}`)
    assert.equal(act.data.total, c.hours.total)
    assert.deepEqual(c.items.map(i => [i.plannedHours, i.actualHours]), [[8, 6], [2, 3], [2, 1.5]])
  })

  test('19-② 周一 02:00 结算: 已提交的人收到「上周时间规划已结算」并有快照卡(生成率 100%), 草稿不发;结算后补录工时卡不变', async () => {
    const wk = await resolveWeekPeriod(W10)
    // E4 只存草稿
    await prisma.okr27TimePlan.create({ data: { userId: BigInt(E4.id), periodId: w10.id, availableHours: 40, status: 'DRAFT' } })
    const sunday = dbDateKey(w10.endDate)
    const early = await okr27PlanSettleTick(new Date(`${sunday}T17:00:00Z`), { years: [Y], userIds: [E3.id, E4.id] }) // 周一 01:00(上海)还没到
    assert.equal(early.settled, 0)
    const r = await okr27PlanSettleTick(new Date(`${sunday}T18:30:00Z`), { years: [Y], userIds: [E3.id, E4.id] }) // 周一 02:30(上海)
    assert.equal(r.settled, 2)
    assert.equal(r.notified, 1)
    const n3 = await prisma.notification.findMany({ where: { userId: BigInt(E3.id), type: 'OKR27_PLAN_SETTLED' } })
    assert.equal(n3.length, 1)
    assert.equal(n3[0].title, `${W10} 时间规划已结算`)
    assert.ok(n3[0].link.includes(`week=${W10}`))
    assert.equal(await prisma.notification.count({ where: { userId: BigInt(E4.id), type: 'OKR27_PLAN_SETTLED' } }), 0)
    // 生成率: 本周已提交规划的(测试里的)人每人一张快照卡
    const submitted = await prisma.okr27TimePlan.findMany({ where: { periodId: w10.id, userId: { in: [E3.id, E4.id].map(BigInt) }, submittedAt: { not: null } } })
    assert.equal(submitted.length, 1)
    for (const p of submitted) {
      const card = await weekSettlement({ viewer: { id: String(p.userId), role: 'FDE_ENGINEER' }, ownerId: String(p.userId), wk })
      assert.equal(card.source, 'SNAPSHOT')
      assert.equal(card.settled, true)
    }
    // 补录 5h: 卡上的工时仍是快照 12.5(按项目也是快照里的)
    await prisma.timesheet.create({ data: { projectId: P.id, engineerId: engE3.id, workDate: keyToDate(dbDateKey(w10.startDate)), hours: 5, status: 'APPROVED', workContent: `${TAG} 补录`, taskId: T.t1.id } })
    const c = (await e3.get(`${v27}/week-settlement?week=${W10}`)).data
    assert.equal(c.source, 'SNAPSHOT')
    assert.equal(c.hours.total, 12.5)
    assert.equal(c.hours.byProjectSource, 'SNAPSHOT')
    assert.deepEqual(c.hours.byProject.map(x => x.hours), [11, 1.5])
    assert.equal(c.features.count, 4)
    const live = await e3.get(`${v27}/time-plan/actuals?week=${W10}&live=1`)
    assert.equal(live.data.total, 17.5, '实时口径把补录算进去了, 结算卡不变')
    const e4card = await weekSettlement({ viewer: { id: E4.id, role: 'FDE_ENGINEER' }, ownerId: E4.id, wk })
    assert.equal(e4card.unsubmitted, true)
  })

  test('19-③ 权限与补充说明: 主管 / 管理员能看(只读), 同事 403;未来周写说明 409, 超 500 字 422, 替别人写 403;本人写后卡上能看到', async () => {
    const mg = await m.get(`${v27}/week-settlement?week=${W10}&userId=${E3.id}`)
    assert.equal(mg.status, 200, mg.message)
    assert.equal(mg.data.can.note, false)
    assert.equal(mg.data.features.count, 4)
    assert.equal((await a.get(`${v27}/week-settlement?week=${W10}&userId=${E3.id}`)).status, 200)
    const no = await e2.get(`${v27}/week-settlement?week=${W10}&userId=${E3.id}`)
    assert.equal(no.status, 403)
    // 测试年份是远期: 走接口写 = 这周还没开始 → 409
    const fut = await e3.post(`${v27}/week-settlement/note`, { week: W10, content: '补充' })
    assert.equal(fut.status, 409)
    assert.equal(fut.code, 8440)
    const other = await m.post(`${v27}/week-settlement/note`, { week: W10, userId: E3.id, content: '替他写' })
    assert.equal(other.status, 403)
    // 注入「结算后的周一」写
    const wk = await resolveWeekPeriod(W10)
    const now = new Date(`${dbDateKey(w10.endDate)}T20:00:00Z`)
    await assert.rejects(() => saveWeeklyNote({ userId: E3.id, wk, content: '字'.repeat(501), now }), e => e.status === 422 && e.code === 8437)
    const s = await saveWeeklyNote({ userId: E3.id, wk, content: '  T3 被客户打回是因为字段口径变了，已和产品确认  ', now })
    assert.equal(s.note.content, 'T3 被客户打回是因为字段口径变了，已和产品确认')
    const c = await m.get(`${v27}/week-settlement?week=${W10}&userId=${E3.id}`)
    assert.equal(c.data.note.content, 'T3 被客户打回是因为字段口径变了，已和产品确认')
    assert.equal((await e3.get(`${v27}/week-settlement?week=${W10}`)).data.can.note, true)
  })
})
