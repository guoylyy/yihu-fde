// 集成测试 - 0.8.15 OKR 2.0 P1-b: 导出(OKR-22)
//
// 测试年份: 2901–2909 里随机一年 Y。周期 generatePeriods 现建, O / KR / 规划 / 关联 / 工时由 prisma 建, 收尾 dropYear。
// 造数(工程师 E, 团队甲负责人 M; 同事 E2 在别的团队):
//   年 O「E 年度」← Q1 O ← 1 月 O: KR k1 手填 4/10(0.4)、KR k2 AUTO_HOURS 目标 10h 关联功能 T1(上级: 季 KR ← 年 KR)
//   W02(1 月)规划: T1 8h 挂 k2、会议 2h 未归属; 工时 T1 6h(APPROVED)、T2 3h(计划外)、会议 1h → 合计 10h, 计划外 3h(30%)
//   W06(2 月)规划: T1 1h 挂 k2(第二个月的条目, 拆表用)
// 三种范围各 1 个集成用例 + 抽查 20 格与页面接口(/tree、/time-plan、/time-plan/actuals)一致 + 权限(403「无权导出该成员」)+ 按月拆表。
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import prisma from '../../src/lib/prisma.js'
import { createTestUser, api, uniqName, BASE } from './helpers.js'
import { generatePeriods } from '../../src/services/okr27Periods.js'
import { keyToDate, addDays, dbDateKey } from '../../src/services/okr27Rules.js'
import { export27, personalYearData } from '../../src/services/okr27Export.js'
import { shanghaiDateKey } from '../../src/services/okrRules.js'

const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1))
const Y = rnd(2901, 2909)
const TAG = `unit-test-B0815e-${process.pid}`
const v27 = '/api/okr/v27'
const W02 = `${Y}-W02`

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

async function download(token, query) {
  const r = await fetch(`${BASE}${v27}/export?${new URLSearchParams(query)}`, { headers: { Authorization: `Bearer ${token}` } })
  const buf = Buffer.from(await r.arrayBuffer())
  const type = r.headers.get('content-type') || ''
  const json = type.includes('json') ? JSON.parse(buf.toString('utf8')) : null
  return { status: r.status, type, disposition: r.headers.get('content-disposition') || '', split: r.headers.get('x-okr-export-split'), buf, json }
}

async function sheets(buf) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buf)
  const out = {}
  wb.eachSheet((ws) => {
    const rows = []
    ws.eachRow({ includeEmpty: false }, r => rows.push(r.values.slice(1)))
    out[ws.name] = { head: rows[0], rows: rows.slice(1) }
  })
  return out
}

/** 按表头取一行的某列 */
const col = (sheet, row, name) => row[sheet.head.indexOf(name)]
const utf8Name = d => decodeURIComponent((/filename\*=UTF-8''([^;]+)/.exec(d) || [])[1] || '')

describe('0.8.15 OKR-22 导出', () => {
  let E, E2, M, A, team, team2, P
  let e, m
  const K = {}
  const T = {}
  const per = (type, seq) => prisma.okr27Period.findUnique({ where: { type_year_seq: { type, year: Y, seq } } })
  const spot = [] // [label, exportValue, pageValue]

  before(async () => {
    E = await createTestUser('FDE_ENGINEER', { name: `${TAG}-张三` })
    E2 = await createTestUser('FDE_ENGINEER', { name: `${TAG}-同事` })
    M = await createTestUser('MANAGER', { name: `${TAG}-主管` })
    A = await createTestUser('ADMIN', { name: `${TAG}-管理员` })
    e = api(E.token); m = api(M.token)
    team = await prisma.team.create({ data: { name: uniqName('b0815导出甲').slice(0, 50), status: 1, leaderId: BigInt(M.id) } })
    team2 = await prisma.team.create({ data: { name: uniqName('b0815导出乙').slice(0, 50), status: 1 } })
    await prisma.teamMembership.create({ data: { teamId: team.id, userId: BigInt(E.id) } })
    await prisma.teamMembership.create({ data: { teamId: team2.id, userId: BigInt(E2.id) } })
    await dropYear(Y, [E.id, E2.id])
    await generatePeriods(Y)
    const [yp, q1, jan] = await Promise.all([per('YEAR', 1), per('QUARTER', 1), per('MONTH', 1)])
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    P = await prisma.project.create({ data: { code: `B0815E-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('unit-test-B0815e 项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(M.id), createdBy: BigInt(M.id) } })
    const engE = (await prisma.engineer.findUnique({ where: { userId: BigInt(E.id) } })).id
    T.T1 = await prisma.task.create({ data: { projectId: P.id, title: `${TAG} T1 导出`, assigneeId: engE } })
    T.T2 = await prisma.task.create({ data: { projectId: P.id, title: `${TAG} T2 计划外`, assigneeId: engE } })
    const yo = await prisma.okrObjective.create({ data: { periodId: yp.id, ownerId: BigInt(E.id), title: `${TAG} E 年度`, weight: 100 } })
    K.y = await prisma.okrKeyResult.create({ data: { objectiveId: yo.id, seq: 1, title: '年度投入', metricType: 'AUTO_HOURS', targetValue: 100, weight: 100 } })
    const qo = await prisma.okrObjective.create({ data: { periodId: q1.id, ownerId: BigInt(E.id), title: `${TAG} E Q1`, weight: 100, parentObjectiveId: yo.id } })
    K.q = await prisma.okrKeyResult.create({ data: { objectiveId: qo.id, seq: 1, title: 'Q1 投入', metricType: 'AUTO_HOURS', targetValue: 30, weight: 100, parentKrId: K.y.id } })
    const mo = await prisma.okrObjective.create({ data: { periodId: jan.id, ownerId: BigInt(E.id), title: `${TAG} E 1 月`, weight: 100, parentObjectiveId: qo.id } })
    K.k1 = await prisma.okrKeyResult.create({ data: { objectiveId: mo.id, seq: 1, title: '1 月交付', metricType: 'NUMBER', targetValue: 10, currentValue: 4, weight: 50 } })
    K.k2 = await prisma.okrKeyResult.create({ data: { objectiveId: mo.id, seq: 2, title: '1 月投入', metricType: 'AUTO_HOURS', targetValue: 10, weight: 50, parentKrId: K.q.id } })
    const w2 = await per('WEEK', 2)
    const w6 = await per('WEEK', 6)
    const S = dbDateKey(w2.startDate)
    const plan2 = await prisma.okr27TimePlan.create({ data: { userId: BigInt(E.id), periodId: w2.id, availableHours: 40, status: 'SUBMITTED', submittedAt: new Date() } })
    await prisma.okr27TimePlanItem.create({ data: { planId: plan2.id, seq: 1, kind: 'TASK', taskId: T.T1.id, liveTaskId: T.T1.id, projectId: P.id, plannedHours: 8, krId: K.k2.id } })
    await prisma.okr27TimePlanItem.create({ data: { planId: plan2.id, seq: 2, kind: 'CHORE', workCategory: 'MEETING', projectId: P.id, plannedHours: 2, unassignedReason: '例会周会' } })
    const plan6 = await prisma.okr27TimePlan.create({ data: { userId: BigInt(E.id), periodId: w6.id, availableHours: 40, status: 'SUBMITTED', submittedAt: new Date() } })
    await prisma.okr27TimePlanItem.create({ data: { planId: plan6.id, seq: 1, kind: 'TASK', taskId: T.T1.id, liveTaskId: T.T1.id, projectId: P.id, plannedHours: 1, krId: K.k2.id } })
    await prisma.okr27KrLink.create({ data: { ownerId: BigInt(E.id), krId: K.k2.id, targetType: 'TASK', targetId: T.T1.id, source: 'PLAN', planId: plan2.id, validFrom: keyToDate(S), createdBy: BigInt(E.id) } })
    const ts = (day, hours, extra) => prisma.timesheet.create({ data: { projectId: P.id, engineerId: engE, workDate: keyToDate(addDays(S, day)), hours, status: 'APPROVED', workContent: `${TAG} 工时`, ...extra } })
    await ts(0, 6, { taskId: T.T1.id })
    await ts(1, 3, { taskId: T.T2.id })
    await ts(2, 1, { workCategory: 'MEETING' })
  })

  after(async () => {
    const users = [E, E2, M, A].filter(Boolean)
    await dropYear(Y, users.map(u => u.id)).catch(err => console.error(err))
    for (const u of users) {
      const eng = await prisma.engineer.findUnique({ where: { userId: BigInt(u.id) } }).catch(() => null)
      if (eng) await prisma.timesheet.deleteMany({ where: { engineerId: eng.id } }).catch(() => {})
    }
    if (P) {
      await prisma.task.deleteMany({ where: { projectId: P.id } }).catch(() => {})
      await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    }
    await prisma.auditLog.deleteMany({ where: { userId: { in: users.map(u => BigInt(u.id)) } } }).catch(() => {})
    for (const t of [team, team2].filter(Boolean)) {
      await prisma.teamMembership.deleteMany({ where: { teamId: t.id } }).catch(() => {})
      await prisma.team.delete({ where: { id: t.id } }).catch(() => {})
    }
    for (const u of users) await u.cleanup()
  })

  test('① personal-year: 年 → 季 → 月达成 + 目标 KR + 每周计划 vs 实际, 数字与「我的 OKR 树」一致', async () => {
    const r = await download(E.token, { scope: 'personal-year', format: 'xlsx', year: String(Y) })
    assert.equal(r.status, 200, r.json?.message)
    assert.match(r.type, /spreadsheetml/)
    const ymd = shanghaiDateKey().replace(/-/g, '')
    assert.equal(utf8Name(r.disposition), `OKR${Y}-${TAG}-张三-年度-${ymd}.xlsx`)
    const x = await sheets(r.buf)
    assert.deepEqual(Object.keys(x).slice(0, 4), ['年度达成', '目标与KR', '每周计划vs实际', '每周条目明细'])
    const tree = (await e.get(`${v27}/tree?year=${Y}`)).data.tree
    const q1 = tree.children[0]
    const jan = q1.children[0]
    const prow = key => x['年度达成'].rows.find(row => col(x['年度达成'], row, '期') === key)
    for (const n of [tree, q1, jan]) {
      spot.push([`${n.key} 达成`, col(x['年度达成'], prow(n.key), '达成率'), n.progress])
      spot.push([`${n.key} 时间进度`, col(x['年度达成'], prow(n.key), '时间进度'), n.timeProgress])
    }
    const krRow = title => x['目标与KR'].rows.find(row => col(x['目标与KR'], row, 'KR') === title)
    const janO = jan.objectives[0]
    for (const k of janO.keyResults) {
      spot.push([`${k.title} 达成`, col(x['目标与KR'], krRow(k.title), 'KR达成'), k.calc.progress])
      spot.push([`${k.title} 当前值`, col(x['目标与KR'], krRow(k.title), '当前值'), k.calc.value])
    }
    spot.push(['1 月 O 达成', col(x['目标与KR'], krRow('1 月交付'), 'O达成'), janO.progress])
    const w2 = jan.weeks.find(w => w.key === W02)
    const wrow = x['每周计划vs实际'].rows.find(row => col(x['每周计划vs实际'], row, '周') === W02)
    spot.push(['W02 计划h', col(x['每周计划vs实际'], wrow, '计划h'), w2.plannedHours])
    spot.push(['W02 实际h', col(x['每周计划vs实际'], wrow, '实际h'), w2.actualHours])
    assert.equal(w2.plannedHours, 10)
    assert.equal(w2.actualHours, 10)
    assert.equal(col(x['每周计划vs实际'], wrow, '偏差h'), 0)
    const items = x['每周条目明细'].rows.filter(row => col(x['每周条目明细'], row, '周') === W02)
    assert.equal(items.length, 2)
    assert.equal(col(x['每周条目明细'], items[0], '实际h'), 6)
    assert.equal(col(x['每周条目明细'], items[0], '偏差h'), -2)
    assert.equal(r.split, null)
    // Word
    const d = await download(E.token, { scope: 'personal-year', format: 'docx', year: String(Y) })
    assert.equal(d.status, 200)
    assert.match(d.type, /wordprocessingml/)
    const xml = await (await JSZip.loadAsync(d.buf)).file('word/document.xml').async('string')
    assert.ok(xml.includes(`${Y} 年 OKR`) && xml.includes('每周计划 vs 实际'))
  })

  test('② team-month: 人 × KR 达成 + 工时, 与各人树 / 本周页一致; 工程师 403', async () => {
    const r = await download(M.token, { scope: 'team-month', format: 'xlsx', month: `${Y}-01`, team: String(team.id) })
    assert.equal(r.status, 200, r.json?.message)
    assert.match(utf8Name(r.disposition), new RegExp(`^OKR${Y}-.*b0815导出甲.*-01月-\\d{8}\\.xlsx$`))
    const x = await sheets(r.buf)
    const ps = x['人员汇总']
    assert.equal(ps.rows.length, 1, '团队甲只有 E(主管看不到自己)')
    const row = ps.rows[0]
    const tree = (await m.get(`${v27}/tree?year=${Y}&userId=${E.id}`)).data.tree
    const jan = tree.children[0].children[0]
    spot.push(['E 1 月达成(团队)', col(ps, row, '月度达成'), jan.progress])
    spot.push(['E 1 月实际h', col(ps, row, '实际h'), 10])
    spot.push(['E 挂KR工时h', col(ps, row, '挂KR工时h'), 6])
    assert.equal(col(ps, row, '计划h'), 10)
    assert.equal(col(ps, row, '月度KR数'), 2)
    const kr = x['人×KR']
    const k2 = kr.rows.find(rw => col(kr, rw, 'KR') === '1 月投入')
    const tk2 = jan.objectives[0].keyResults.find(k => k.title === '1 月投入')
    spot.push(['k2 达成(团队)', col(kr, k2, '达成率'), tk2.calc.progress])
    spot.push(['k2 投入h', col(kr, k2, 'KR投入h'), 6])
    assert.equal((await download(E.token, { scope: 'team-month', format: 'xlsx', month: `${Y}-01` })).status, 403)
    const d = await download(M.token, { scope: 'team-month', format: 'docx', month: `${Y}-01`, team: String(team.id) })
    assert.equal(d.status, 200)
  })

  test('③ week-plan: 条目、计划、实际、偏差、计划外, 与「我的本周」一致', async () => {
    const r = await download(M.token, { scope: 'week-plan', format: 'xlsx', week: W02, userId: E.id })
    assert.equal(r.status, 200, r.json?.message)
    assert.equal(utf8Name(r.disposition), `OKR${Y}-${TAG}-张三-W02周规划-${shanghaiDateKey().replace(/-/g, '')}.xlsx`)
    const x = await sheets(r.buf)
    const plan = (await m.get(`${v27}/time-plan?week=${W02}&userId=${E.id}`)).data
    const act = (await m.get(`${v27}/time-plan/actuals?week=${W02}&userId=${E.id}`)).data
    const it = x['条目']
    assert.equal(it.rows.length, plan.items.length)
    const a0 = act.items.find(i => i.itemId === plan.items[0].id)
    spot.push(['条目1 计划h', col(it, it.rows[0], '计划h'), plan.items[0].plannedHours])
    spot.push(['条目1 实际h', col(it, it.rows[0], '实际h'), a0.actualHours])
    spot.push(['条目1 偏差h', col(it, it.rows[0], '偏差h'), a0.diff])
    const sum = Object.fromEntries(x['汇总'].rows.map(rw => [rw[0], rw[1]]))
    spot.push(['计划外h', sum['计划外h'], act.unplanned.hours])
    spot.push(['实际合计h', sum['实际合计h'], act.total])
    assert.equal(x['计划外'].rows.length, act.unplanned.rows.length)
    assert.equal(col(x['计划外'], x['计划外'].rows[0], '工时h'), 3)
  })

  test('④ 抽查 20 格: 导出 = 页面', () => {
    assert.ok(spot.length >= 20, `只抽了 ${spot.length} 格`)
    for (const [label, got, want] of spot) assert.equal(Number(got), Number(want), `${label}: 导出 ${got} ≠ 页面 ${want}`)
  })

  test('⑤ 权限与团队页一致: 无权导出别人 403「无权导出该成员」', async () => {
    const r = await download(E.token, { scope: 'personal-year', format: 'xlsx', year: String(Y), userId: E2.id })
    assert.equal(r.status, 403)
    assert.equal(r.json.code, 8445)
    assert.equal(r.json.message, '无权导出该成员')
    const w = await download(E2.token, { scope: 'week-plan', format: 'xlsx', week: W02, userId: E.id })
    assert.equal(w.status, 403)
    // 主管看不了 ADMIN(评分范围不含 ADMIN)
    assert.equal((await download(M.token, { scope: 'personal-year', format: 'xlsx', year: String(Y), userId: A.id })).status, 403)
    assert.equal((await download(A.token, { scope: 'personal-year', format: 'xlsx', year: String(Y), userId: E.id })).status, 200)
    assert.equal((await download(E.token, { scope: 'bogus', format: 'xlsx' })).status, 400)
  })

  test('⑥ 超过 5000 行按月拆成多个工作表(阈值注入)', async () => {
    const viewer = { id: E.id, role: 'FDE_ENGINEER' }
    const data = await personalYearData(viewer, { userId: E.id, year: Y, splitLimit: 1 })
    assert.equal(data.split, 'month')
    assert.deepEqual(data.itemSheets.map(s => s.name), ['每周条目明细-01月 (1)', '每周条目明细-01月 (2)', '每周条目明细-02月'])
    const r = await export27(viewer, { scope: 'personal-year', format: 'xlsx', year: String(Y) }, { splitLimit: 2 })
    assert.equal(r.split, 'month')
    const x = await sheets(r.buffer)
    assert.ok(x['每周条目明细-01月'] && x['每周条目明细-02月'], Object.keys(x).join(','))
    assert.equal(x['每周条目明细-01月'].rows.length + x['每周条目明细-02月'].rows.length, 3)
  })
})
