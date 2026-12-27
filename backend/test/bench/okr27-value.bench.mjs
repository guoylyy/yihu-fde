// 0.8.16 性能: OKR-23「切换口径后 1 分钟内重算完成」+ 团队页价值列(50 人)。
// 不是 node --test 用例(造 500 人太重), 手动跑: cd backend && node --env-file=.env test/bench/okr27-value.bench.mjs [人数=500] [团队=50]
// 造数(年份 2896, 跑完全部删掉): N 个工程师(日费率 600–1500, 每 10 人一个没有费率), 每人 = 年 O + 季 O + 3 个月 O(AUTO_HOURS 关联功能),
//   全年 60 条工时分在 3 个项目上(甲 / 乙有预算, 丙没有), 每人 3 个功能验收。逐个口径 A / B / C 跑 recomputeYear, 再测 50 人团队列。
import prisma from '../../src/lib/prisma.js'
import { deleteKeyResultsById } from '../../src/lib/okrKrDelete.js'
import { generatePeriods } from '../../src/services/okr27Periods.js'
import { addDays, dbDateKey, keyToDate } from '../../src/services/okr27Rules.js'
import { recomputeYear, teamValue, periodByKey } from '../../src/services/okr27Value.js'

const N = Number(process.argv[2] || 500)
const TEAM = Number(process.argv[3] || 50)
const Y = 2896
const TAG = `bench-b0816-${process.pid}`
const created = { users: [], projects: [] }

async function cleanup() {
  const pids = (await prisma.okr27Period.findMany({ where: { year: Y }, select: { id: true } })).map(p => p.id)
  const uids = created.users.map(BigInt)
  if (pids.length) {
    const oids = (await prisma.okrObjective.findMany({ where: { periodId: { in: pids } }, select: { id: true } })).map(o => o.id)
    await deleteKeyResultsById(prisma, (await prisma.okrKeyResult.findMany({ where: { objectiveId: { in: oids } }, select: { id: true } })).map(k => k.id))
    await prisma.okrObjective.deleteMany({ where: { id: { in: oids } } })
    await prisma.okr27Period.deleteMany({ where: { id: { in: pids } } })
  }
  if (uids.length) {
    await prisma.okr27KrLink.deleteMany({ where: { ownerId: { in: uids } } })
    const engs = (await prisma.engineer.findMany({ where: { userId: { in: uids } }, select: { id: true } })).map(e => e.id)
    await prisma.timesheet.deleteMany({ where: { engineerId: { in: engs } } })
    for (const p of created.projects) await prisma.task.deleteMany({ where: { projectId: p } })
    await prisma.engineer.deleteMany({ where: { id: { in: engs } } })
  }
  for (const p of created.projects) await prisma.project.delete({ where: { id: p } }).catch(() => {})
  if (uids.length) await prisma.user.deleteMany({ where: { id: { in: uids } } })
}

async function main() {
  const t0 = Date.now()
  await generatePeriods(Y)
  const per = (type, seq) => prisma.okr27Period.findUnique({ where: { type_year_seq: { type, year: Y, seq } } })
  const [yp, q1, ...months] = await Promise.all([per('YEAR', 1), per('QUARTER', 1), per('MONTH', 1), per('MONTH', 2), per('MONTH', 3)])
  const mk = i => ({ username: `${TAG}-${i}`.slice(0, 40), name: `${TAG}-${i}`.slice(0, 50), role: 'FDE_ENGINEER', roleSource: 'MANUAL', status: 1, email: `${TAG}-${i}@bench.local` })
  await prisma.user.createMany({ data: Array.from({ length: N }, (_, i) => mk(i)) })
  const users = await prisma.user.findMany({ where: { username: { startsWith: TAG } }, select: { id: true }, orderBy: { id: 'asc' } })
  created.users = users.map(u => String(u.id))
  await prisma.engineer.createMany({ data: users.map((u, i) => ({ userId: u.id, available: 1, dailyRate: i % 10 === 9 ? null : 600 + (i % 10) * 100 })) })
  const engs = await prisma.engineer.findMany({ where: { userId: { in: users.map(u => u.id) } }, select: { id: true, userId: true }, orderBy: { id: 'asc' } })
  const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
  const projects = []
  for (const [k, budget] of [['甲', 3000000], ['乙', 1200000], ['丙', null]]) {
    const p = await prisma.project.create({ data: { code: `${TAG}-${k}`.slice(0, 50), name: `unit-test-${TAG}-${k}`, customerId: customer.id, status: 'IN_PROGRESS', budget, createdBy: users[0].id } })
    projects.push(p); created.projects.push(p.id)
  }
  // 每人 3 个功能(第一个验收于 2 月)
  await prisma.task.createMany({
    data: engs.flatMap((e, i) => [0, 1, 2].map(j => ({ projectId: projects[j].id, title: `${TAG} 功能 ${i}-${j}`, assigneeId: e.id, ...(j === 0 ? { status: 'VERIFIED', verifiedAt: new Date(`${Y}-02-1${i % 9}T04:00:00Z`) } : {}) })))
  })
  const tasks = await prisma.task.findMany({ where: { projectId: { in: projects.map(p => p.id) } }, select: { id: true, assigneeId: true, projectId: true }, orderBy: { id: 'asc' } })
  const taskOf = new Map()
  for (const x of tasks) { const k = String(x.assigneeId); if (!taskOf.has(k)) taskOf.set(k, []); taskOf.get(k).push(x) }
  // 目标: 年 → Q1 → 1–3 月, 月 KR 关联第一个功能
  const linkRows = []
  for (const [i, e] of engs.entries()) {
    const uid = e.userId
    const yo = await prisma.okrObjective.create({ data: { periodId: yp.id, ownerId: uid, title: `${TAG} 年`, weight: 100 } })
    const yk = await prisma.okrKeyResult.create({ data: { objectiveId: yo.id, seq: 1, title: '年投入', metricType: 'AUTO_HOURS', targetValue: 1000, weight: 100 } })
    const qo = await prisma.okrObjective.create({ data: { periodId: q1.id, ownerId: uid, title: `${TAG} Q1`, weight: 100, parentObjectiveId: yo.id } })
    const qk = await prisma.okrKeyResult.create({ data: { objectiveId: qo.id, seq: 1, title: 'Q1 投入', metricType: 'AUTO_HOURS', targetValue: 250, weight: 100, parentKrId: yk.id } })
    for (const m of months) {
      const mo = await prisma.okrObjective.create({ data: { periodId: m.id, ownerId: uid, title: `${TAG} 月`, weight: 100, parentObjectiveId: qo.id } })
      const mkr = await prisma.okrKeyResult.create({ data: { objectiveId: mo.id, seq: 1, title: '月投入', metricType: 'AUTO_HOURS', targetValue: 80, weight: 100, parentKrId: qk.id } })
      linkRows.push({ ownerId: uid, krId: mkr.id, targetType: 'TASK', targetId: taskOf.get(String(e.id))[0].id, source: 'MANUAL', validFrom: m.startDate, validTo: m.endDate, createdBy: uid })
    }
    if (i % 100 === 99) process.stdout.write(`goals ${i + 1}\r`)
  }
  await prisma.okr27KrLink.createMany({ data: linkRows })
  // 工时: 每人 60 条, 1–12 月, 3 个项目轮流
  const start = dbDateKey(yp.startDate)
  const rows = engs.flatMap((e, i) => Array.from({ length: 60 }, (_, k) => {
    const x = taskOf.get(String(e.id))[k % 3]
    return { projectId: x.projectId, engineerId: e.id, taskId: x.id, workDate: keyToDate(addDays(start, (k * 6 + i) % 360)), hours: 2 + (k % 4), status: k % 5 === 0 ? 'SUBMITTED' : 'APPROVED', workContent: `${TAG} 工时` }
  }))
  for (let i = 0; i < rows.length; i += 5000) await prisma.timesheet.createMany({ data: rows.slice(i, i + 5000) })
  console.log(`造数 ${N} 人 · 工时 ${rows.length} 条 · ${((Date.now() - t0) / 1000).toFixed(1)}s`)

  const out = {}
  for (const m of ['A', 'B', 'C']) {
    const r = await recomputeYear(Y, { method: m })
    out[m] = { people: r.people, errors: r.errors, seconds: (r.ms / 1000).toFixed(2), totals: r.totals }
    console.log(`口径 ${m}: 重算 ${r.people} 人, 失败 ${r.errors}, ${out[m].seconds}s`, r.totals)
  }
  const ids = created.users.slice(0, TEAM)
  for (const key of [`${Y}-W06`, `${Y}-02`]) {
    const t1 = Date.now()
    const v = await teamValue({ viewer: { id: '0', role: 'ADMIN' }, userIds: ids, period: await periodByKey(key), method: 'B' })
    console.log(`团队列 ${TEAM} 人 ${key}: ${Date.now() - t1}ms, rows=${Object.keys(v.rows).length}`)
  }
  return out
}

try {
  await main()
} finally {
  await cleanup().catch(e => console.error('cleanup', e))
  await prisma.$disconnect()
}
