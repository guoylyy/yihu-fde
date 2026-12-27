// 0.8.15 性能: OKR-20「扫描 500 人 ≤ 30 秒」、OKR-22「导出 50 人团队月度 ≤ 10 秒」。
// 不是 node --test 用例(造 500 人太重), 手动跑: cd backend && node --env-file=.env test/bench/okr27-p1b.bench.mjs [人数=500] [团队=50]
// 造数(年份 2897, 跑完全部删掉): N 个工程师, 每人 = 年 O + 3 月 O(2 条 KR: 手填 + AUTO_HOURS 关联功能)、
//   本周 / 上周规划各 3 条、1–3 月 40 条工时(上周 8 条, 一半计划外)。全部人在团队「bench 全员」(负责人 BM),
//   前 TEAM 个人另在团队「bench 50」(负责人 B50)。「现在」= 3 月第 3 周周一 19:00(四条规则都在生效)。
import prisma from '../../src/lib/prisma.js'
import { deleteKeyResultsById } from '../../src/lib/okrKrDelete.js'
import { generatePeriods } from '../../src/services/okr27Periods.js'
import { addDays, dbDateKey, keyToDate } from '../../src/services/okr27Rules.js'
import { shanghaiAt } from '../../src/services/okr27CalcRules.js'
import { okr27RiskTick, scanRisks } from '../../src/services/okr27Risk.js'
import { export27 } from '../../src/services/okr27Export.js'

const N = Number(process.argv[2] || 500)
const TEAM = Number(process.argv[3] || 50)
const Y = 2897
const TAG = `bench-b0815-${process.pid}`
const created = { users: [], teams: [], project: null }

async function cleanup() {
  const pids = (await prisma.okr27Period.findMany({ where: { year: Y }, select: { id: true } })).map(p => p.id)
  const uids = created.users.map(BigInt)
  if (pids.length) {
    const plans = (await prisma.okr27TimePlan.findMany({ where: { periodId: { in: pids } }, select: { id: true } })).map(p => p.id)
    await prisma.okr27TimePlanItem.deleteMany({ where: { planId: { in: plans } } })
    await prisma.okr27TimePlan.deleteMany({ where: { id: { in: plans } } })
    const oids = (await prisma.okrObjective.findMany({ where: { periodId: { in: pids } }, select: { id: true } })).map(o => o.id)
    await deleteKeyResultsById(prisma, (await prisma.okrKeyResult.findMany({ where: { objectiveId: { in: oids } }, select: { id: true } })).map(k => k.id))
    await prisma.okrObjective.deleteMany({ where: { id: { in: oids } } })
    await prisma.okr27GoalState.deleteMany({ where: { periodId: { in: pids } } })
    await prisma.okr27Period.deleteMany({ where: { id: { in: pids } } })
  }
  if (uids.length) {
    await prisma.okr27KrLink.deleteMany({ where: { ownerId: { in: uids } } })
    await prisma.okr27RiskPush.deleteMany({ where: { userId: { in: uids } } })
    await prisma.notification.deleteMany({ where: { userId: { in: uids } } })
    const engs = (await prisma.engineer.findMany({ where: { userId: { in: uids } }, select: { id: true } })).map(e => e.id)
    await prisma.timesheet.deleteMany({ where: { engineerId: { in: engs } } })
    await prisma.teamMembership.deleteMany({ where: { userId: { in: uids } } })
    await prisma.engineer.deleteMany({ where: { id: { in: engs } } })
  }
  for (const t of created.teams) await prisma.team.delete({ where: { id: t } }).catch(() => {})
  if (created.project) {
    await prisma.task.deleteMany({ where: { projectId: created.project } })
    await prisma.project.delete({ where: { id: created.project } })
  }
  if (uids.length) await prisma.user.deleteMany({ where: { id: { in: uids } } })
}

async function main() {
  const t0 = Date.now()
  await generatePeriods(Y)
  const per = (type, seq) => prisma.okr27Period.findUnique({ where: { type_year_seq: { type, year: Y, seq } } })
  const [yp, mar] = await Promise.all([per('YEAR', 1), per('MONTH', 3)])
  const MW = await prisma.okr27Period.findMany({ where: { type: 'WEEK', year: Y, monthOfWeek: 3 }, orderBy: { seq: 'asc' } })
  const cur = MW[2]
  const prev = MW[1]
  const NOW = shanghaiAt(dbDateKey(cur.startDate), 19)

  // 人
  const mk = (i, role = 'FDE_ENGINEER') => ({ username: `${TAG}-${i}`.slice(0, 40), name: `${TAG}-${i}`.slice(0, 50), role, roleSource: 'MANUAL', status: 1, email: `${TAG}-${i}@bench.local` })
  await prisma.user.createMany({ data: [...Array.from({ length: N }, (_, i) => mk(i)), mk('BM', 'MANAGER'), mk('B50', 'MANAGER')] })
  const users = await prisma.user.findMany({ where: { username: { startsWith: TAG } }, select: { id: true, username: true }, orderBy: { id: 'asc' } })
  created.users = users.map(u => String(u.id))
  const bm = users.find(u => u.username.endsWith('-BM'))
  const b50 = users.find(u => u.username.endsWith('-B50'))
  const workers = users.filter(u => u !== bm && u !== b50)
  await prisma.engineer.createMany({ data: workers.map(u => ({ userId: u.id, available: 1 })) })
  const engs = new Map((await prisma.engineer.findMany({ where: { userId: { in: workers.map(u => u.id) } }, select: { id: true, userId: true } })).map(e => [String(e.userId), e.id]))
  const tAll = await prisma.team.create({ data: { name: `${TAG}-全员`.slice(0, 50), status: 1, leaderId: bm.id } })
  const t50 = await prisma.team.create({ data: { name: `${TAG}-50`.slice(0, 50), status: 1, leaderId: b50.id } })
  created.teams = [tAll.id, t50.id]
  await prisma.teamMembership.createMany({ data: [...workers.map(u => ({ teamId: tAll.id, userId: u.id })), ...workers.slice(0, TEAM).map(u => ({ teamId: t50.id, userId: u.id }))] })

  // 项目 / 功能
  const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
  const project = await prisma.project.create({ data: { code: `${TAG}`.slice(0, 50), name: `unit-test-${TAG}`, customerId: customer.id, status: 'IN_PROGRESS', managerId: bm.id, createdBy: bm.id } })
  created.project = project.id
  await prisma.task.createMany({ data: Array.from({ length: 50 }, (_, i) => ({ projectId: project.id, title: `${TAG} 功能 ${i}` })) })
  const tasks = (await prisma.task.findMany({ where: { projectId: project.id }, select: { id: true }, orderBy: { id: 'asc' } })).map(t => t.id)

  // 目标 / KR / 关联 / 规划 / 工时
  const prevStart = dbDateKey(prev.startDate)
  const tsRows = []
  for (const [i, u] of workers.entries()) {
    const task = tasks[i % tasks.length]
    const other = tasks[(i + 7) % tasks.length]
    const yo = await prisma.okrObjective.create({ data: { periodId: yp.id, ownerId: u.id, title: `${TAG} 年度`, weight: 100 } })
    const ykr = await prisma.okrKeyResult.create({ data: { objectiveId: yo.id, seq: 1, title: '年度', metricType: 'AUTO_HOURS', targetValue: 1000, weight: 100 } })
    const mo = await prisma.okrObjective.create({ data: { periodId: mar.id, ownerId: u.id, title: `${TAG} 3 月`, weight: 100, parentObjectiveId: yo.id } })
    await prisma.okrKeyResult.create({ data: { objectiveId: mo.id, seq: 1, title: '3 月交付', metricType: 'NUMBER', targetValue: 10, currentValue: i % 10, weight: 50 } })
    const mkr = await prisma.okrKeyResult.create({ data: { objectiveId: mo.id, seq: 2, title: '3 月投入', metricType: 'AUTO_HOURS', targetValue: 80, weight: 50, parentKrId: ykr.id } })
    await prisma.okr27KrLink.create({ data: { ownerId: u.id, krId: mkr.id, targetType: 'TASK', targetId: task, source: 'PLAN', validFrom: keyToDate(`${Y}-01-01`), createdBy: u.id } })
    for (const w of [prev, ...(i % 4 ? [cur] : [])]) {
      const p = await prisma.okr27TimePlan.create({ data: { userId: u.id, periodId: w.id, availableHours: 40, status: 'SUBMITTED', submittedAt: new Date() } })
      await prisma.okr27TimePlanItem.createMany({
        data: [
          { planId: p.id, seq: 1, kind: 'TASK', taskId: task, liveTaskId: task, projectId: project.id, plannedHours: 16, krId: mkr.id },
          { planId: p.id, seq: 2, kind: 'CHORE', workCategory: 'MEETING', projectId: project.id, plannedHours: 4, unassignedReason: '例会' },
          { planId: p.id, seq: 3, kind: 'CHORE', workCategory: 'ROUTINE', projectId: project.id, plannedHours: 4, unassignedReason: '日常' }
        ]
      })
    }
    const eng = engs.get(String(u.id))
    for (let d = 0; d < 32; d++) tsRows.push({ projectId: project.id, engineerId: eng, workDate: keyToDate(addDays(`${Y}-01-04`, d * 2)), hours: 4, status: 'APPROVED', taskId: task, workContent: TAG })
    for (let d = 0; d < 8; d++) tsRows.push({ projectId: project.id, engineerId: eng, workDate: keyToDate(addDays(prevStart, d % 5)), hours: 3, status: d % 2 ? 'APPROVED' : 'SUBMITTED', taskId: d % 2 || i % 3 ? task : other, workContent: TAG })
  }
  for (let i = 0; i < tsRows.length; i += 2000) await prisma.timesheet.createMany({ data: tsRows.slice(i, i + 2000) })
  console.log(`造数: ${workers.length} 人, ${tsRows.length} 条工时, 用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`)

  const ids = workers.map(u => String(u.id))
  const s0 = Date.now()
  const scan = await scanRisks({ now: NOW, userIds: ids })
  const scanMs = Date.now() - s0
  const counts = {}
  for (const v of scan.byUser.values()) for (const it of v.items) counts[it.rule] = (counts[it.rule] || 0) + 1
  console.log(`OKR-20 扫描 ${scan.users.length} 人: ${(scanMs / 1000).toFixed(2)}s, 命中 ${JSON.stringify(counts)}`)
  const tick = await okr27RiskTick(NOW, { userIds: ids })
  console.log(`OKR-20 扫描 + 推送(一次完整的 09:00 任务): ${(tick.ms / 1000).toFixed(2)}s, scanned=${tick.scanned} hits=${tick.hits} pushed=${tick.pushed} summaries=${tick.summaries}`)
  const tick2 = await okr27RiskTick(new Date(NOW.getTime() + 60e3), { userIds: ids })
  console.log(`同一天重跑: ${(tick2.ms / 1000).toFixed(2)}s, pushed=${tick2.pushed} skipped=${tick2.skipped}`)

  const e0 = Date.now()
  const ex = await export27({ id: String(b50.id), role: 'MANAGER' }, { scope: 'team-month', format: 'xlsx', month: `${Y}-03`, team: String(t50.id) }, { now: NOW })
  const exMs = Date.now() - e0
  console.log(`OKR-22 导出 ${ex.data.people.length} 人团队月度 xlsx: ${(exMs / 1000).toFixed(2)}s, ${ex.buffer.length} bytes, KR 行 ${ex.data.krCount}`)
  const d0 = Date.now()
  const exd = await export27({ id: String(b50.id), role: 'MANAGER' }, { scope: 'team-month', format: 'docx', month: `${Y}-03`, team: String(t50.id) }, { now: NOW })
  console.log(`OKR-22 导出 ${exd.data.people.length} 人团队月度 docx: ${((Date.now() - d0) / 1000).toFixed(2)}s`)
  return { scanMs, tickMs: tick.ms, exMs }
}

main()
  .then(r => console.log('结果', JSON.stringify(r)))
  .catch((e) => { console.error(e); process.exitCode = 1 })
  .finally(async () => {
    await cleanup().catch(e => console.error('清理失败', e))
    console.log('已清理')
    await prisma.$disconnect()
  })
