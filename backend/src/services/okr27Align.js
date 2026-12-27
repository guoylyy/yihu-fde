// OKR 2.0(okr27)0.8.15 OKR-21 对齐视图(公司 / 部门 O)。路由 routes/okr27.js。
//
// 公司 / 部门 O 复用 okr_objectives: level = COMPANY / DEPT, 挂当年的 YEAR 周期, ownerId = 创建人, DEPT 另记 teamId(部门 = 团队);
// 它们不带 KR、不进任何人的个人目标(个人目标的查询都按 level = PERSONAL 过滤)。
//   建公司 O: 只有 ADMIN;  建部门 O: ADMIN 或该团队负责人(teams.leader_id), 可挂一个当年的公司 O
//   改 / 删: ADMIN, 或部门 O 的创建人 / 该团队负责人; 下面还挂着 O 时不能删(409 ALIGN_IN_USE)
// 对齐关系 okr27_alignments(objective_id 唯一 → 一个 O 最多对齐一个上级):
//   个人年度 O → 当年的公司 O 或部门 O; 部门 O → 当年的公司 O。指向别的年份 / 个人 O / 季月 O / 不存在 → 422 ALIGN_INVALID
//   个人 O 的对齐: 本人, 或能代管 / 管理他目标的人(同年度目标的代管口径)、ADMIN; parentObjectiveId = null 取消对齐
// 对齐树 GET /align?year=: 公司 O → 部门 O → 个人 O(没挂公司 O 的部门 O 也作为根)。不对齐的个人 O 不出现。
//   个人节点: 达成 % = 这个年度 O 的进度(和「我的 OKR 树」同源 computeOwnerYear); 投入 h = 挂在这个 O(含下面季 / 月 KR)上的工时
//     (okr27Calc.hoursAttribution: 本人、SUBMITTED + APPROVED, 一条工时只归一条 KR);
//   部门 / 公司节点: 投入 h = 子节点之和(按分累加, 误差 0); 达成 % = 子节点达成的简单平均(没有子节点 → 空)。
//   看不了某人(本人 / ADMIN / 主管评分范围 / 代管之外)→ 节点只显示「1 人」, 不给姓名、O 标题、跳转链接(数字照样计入上级合计)。
import prisma from '../lib/prisma.js'
import { getDataScope } from '../lib/auth.js'
import { shanghaiDateKey } from './okrRules.js'
import { Okr27Error } from './okr27Rules.js'
import { managerScoreScope, scopeCovers, canManageOkrOf } from './okrAccess.js'
import { computeOwnerYear, hoursAttribution, workdayConfigOf } from './okr27Calc.js'
import { hoursOf } from './okr27CalcRules.js'

export const ALIGN_LEVELS = ['COMPANY', 'DEPT']
export const TITLE_RANGE = [2, 200]
export const DESC_MAX = 2000
const USER_SELECT = { id: true, name: true, username: true, avatarUrl: true, role: true }
const brief = u => (u ? { id: String(u.id), name: u.name || u.username, username: u.username, avatarUrl: u.avatarUrl ?? null, role: u.role } : null)
const isAdmin = u => getDataScope(u?.role) === 'ALL'
const isDigits = v => /^\d+$/.test(String(v ?? ''))
const sid = v => (v == null ? null : String(v))
const r4 = n => (n == null ? null : Math.round(n * 10000) / 10000)

/** 达成 % 的简单平均(空值不计; 全空 → null) */
export function avgProgress(list) {
  const xs = list.filter(v => v != null && Number.isFinite(Number(v))).map(Number)
  return xs.length ? r4(xs.reduce((s, v) => s + v, 0) / xs.length) : null
}

/** 对齐目标合法吗(纯规则): child / parent = { level, year, periodType }; 合法返回 null, 否则原因 */
export function alignError(child, parent) {
  if (!parent) return '上级 O 不存在'
  if (!ALIGN_LEVELS.includes(parent.level)) return '只能对齐到公司 O 或部门 O'
  if (parent.year !== child.year) return `只能对齐到 ${child.year} 年的公司 / 部门 O`
  if (child.level === 'PERSONAL' && child.periodType !== 'YEAR') return '只有年度 O 能对齐（季度 / 月度 O 跟着年度 O 走）'
  if (child.level === 'DEPT' && parent.level !== 'COMPANY') return '部门 O 只能挂公司 O'
  if (child.level === 'COMPANY') return '公司 O 不能再往上对齐'
  return null
}

async function yearPeriod(year) {
  if (!Number.isInteger(year) || year < 2000 || year > 2999) throw new Okr27Error('BAD_REQUEST', 'year 要是 2000–2999 的整数')
  const p = await prisma.okr27Period.findUnique({ where: { type_year_seq: { type: 'YEAR', year, seq: 1 } } })
  if (!p) throw new Okr27Error('PERIOD_NOT_FOUND', `${year} 年的 OKR 周期还没生成，请管理员在「OKR 设置 → 周期」里生成`)
  return p
}

/** 一个 O + 它的期 / 对齐; 不存在 null */
async function loadObjective(id) {
  if (!isDigits(id)) throw new Okr27Error('BAD_REQUEST', 'O 的 id 不合法')
  return prisma.okrObjective.findUnique({ where: { id: BigInt(id) }, include: { period: true } })
}

const objFacts = o => ({ level: o.level, year: o.period?.year ?? null, periodType: o.period?.type ?? null })

/** 我带的团队(teams.leader_id = 我; ADMIN 全部) */
async function ledTeams(viewer) {
  return prisma.team.findMany({
    where: { deletedAt: null, status: 1, ...(isAdmin(viewer) ? {} : { leaderId: BigInt(viewer.id) }) },
    select: { id: true, name: true, leaderId: true }, orderBy: { id: 'asc' }, take: 300
  })
}

/** 能不能改 / 删这个公司 / 部门 O */
async function canEditAlignGoal(viewer, o) {
  if (isAdmin(viewer)) return true
  if (o.level !== 'DEPT') return false
  if (String(o.ownerId) === String(viewer.id)) return true
  if (o.teamId == null) return false
  const t = await prisma.team.findFirst({ where: { id: o.teamId, deletedAt: null }, select: { leaderId: true } })
  return t?.leaderId != null && String(t.leaderId) === String(viewer.id)
}

function normText(body) {
  const title = String(body?.title ?? '').trim()
  if (title.length < TITLE_RANGE[0] || title.length > TITLE_RANGE[1]) throw new Okr27Error('ALIGN_GOAL_INVALID', `标题要 ${TITLE_RANGE[0]}–${TITLE_RANGE[1]} 个字`, { errors: [{ path: 'title' }] })
  const raw = body?.description
  const description = raw == null ? null : String(raw).trim() || null
  if (description && description.length > DESC_MAX) throw new Okr27Error('ALIGN_GOAL_INVALID', `说明最多 ${DESC_MAX} 字`, { errors: [{ path: 'description' }] })
  return { title, description }
}

/** 校验上级(部门 O 挂公司 O); 空 = 不挂 */
async function parentFor(child, parentId) {
  if (parentId == null || parentId === '') return null
  const p = await loadObjective(parentId)
  const why = alignError(child, p ? objFacts(p) : null)
  if (why) throw new Okr27Error('ALIGN_INVALID', why)
  return p
}

async function upsertAlignment(tx, objectiveId, parent, actorId) {
  if (!parent) {
    await tx.okr27Alignment.deleteMany({ where: { objectiveId: BigInt(objectiveId) } })
    return
  }
  await tx.okr27Alignment.upsert({
    where: { objectiveId: BigInt(objectiveId) },
    create: { objectiveId: BigInt(objectiveId), parentObjectiveId: parent.id, createdBy: BigInt(actorId) },
    update: { parentObjectiveId: parent.id, createdBy: BigInt(actorId) }
  })
}

/** POST /align-goals { level, year, title, description?, teamId?(DEPT), parentObjectiveId?(DEPT → 公司 O) } */
export async function createAlignGoal({ viewer, body }) {
  const level = String(body?.level || '').toUpperCase()
  if (!ALIGN_LEVELS.includes(level)) throw new Okr27Error('ALIGN_GOAL_INVALID', 'level 只能是 COMPANY / DEPT', { errors: [{ path: 'level' }] })
  const year = Number(body?.year)
  const yp = await yearPeriod(year)
  const { title, description } = normText(body)
  let teamId = null
  if (level === 'COMPANY') {
    if (!isAdmin(viewer)) throw new Okr27Error('ALIGN_FORBIDDEN', '只有管理员能建公司 O')
  } else {
    if (!isDigits(body?.teamId)) throw new Okr27Error('ALIGN_GOAL_INVALID', '部门 O 要选部门（团队）', { errors: [{ path: 'teamId' }] })
    const t = await prisma.team.findFirst({ where: { id: BigInt(body.teamId), deletedAt: null }, select: { id: true, leaderId: true } })
    if (!t) throw new Okr27Error('ALIGN_GOAL_INVALID', '部门（团队）不存在', { errors: [{ path: 'teamId' }] })
    if (!isAdmin(viewer) && String(t.leaderId ?? '') !== String(viewer.id)) throw new Okr27Error('ALIGN_FORBIDDEN', '只有管理员或该部门负责人能建部门 O')
    teamId = t.id
  }
  const parent = level === 'DEPT' ? await parentFor({ level, year, periodType: 'YEAR' }, body?.parentObjectiveId) : null
  if (level === 'COMPANY' && body?.parentObjectiveId != null && body.parentObjectiveId !== '') throw new Okr27Error('ALIGN_INVALID', '公司 O 不能再往上对齐')
  return prisma.$transaction(async (tx) => {
    const n = await tx.okrObjective.count({ where: { periodId: yp.id, level } })
    const o = await tx.okrObjective.create({
      data: { periodId: yp.id, ownerId: BigInt(viewer.id), level, teamId, title, description, weight: 100, seq: n + 1, submittedAt: new Date() }
    })
    await upsertAlignment(tx, o.id, parent, viewer.id)
    return { id: String(o.id), level, year, title, description, teamId: sid(teamId), parentObjectiveId: parent ? String(parent.id) : null }
  })
}

/** PUT /align-goals/:id { title?, description?, parentObjectiveId? } */
export async function updateAlignGoal({ viewer, id, body }) {
  const o = await loadObjective(id)
  if (!o || !ALIGN_LEVELS.includes(o.level)) throw new Okr27Error('ALIGN_GOAL_INVALID', '公司 / 部门 O 不存在')
  if (!(await canEditAlignGoal(viewer, o))) throw new Okr27Error('ALIGN_FORBIDDEN', '只有管理员或部门负责人能改')
  const { title, description } = normText({ title: body?.title ?? o.title, description: body?.description !== undefined ? body.description : o.description })
  const hasParent = body && Object.prototype.hasOwnProperty.call(body, 'parentObjectiveId')
  const parent = hasParent ? await parentFor(objFacts(o), body.parentObjectiveId) : undefined
  await prisma.$transaction(async (tx) => {
    await tx.okrObjective.update({ where: { id: o.id }, data: { title, description } })
    if (parent !== undefined) await upsertAlignment(tx, o.id, parent, viewer.id)
  })
  return { id: String(o.id), title, description }
}

/** DELETE /align-goals/:id: 下面还挂着 O → 409 */
export async function deleteAlignGoal({ viewer, id }) {
  const o = await loadObjective(id)
  if (!o || !ALIGN_LEVELS.includes(o.level)) throw new Okr27Error('ALIGN_GOAL_INVALID', '公司 / 部门 O 不存在')
  if (!(await canEditAlignGoal(viewer, o))) throw new Okr27Error('ALIGN_FORBIDDEN', '只有管理员或部门负责人能删')
  const n = await prisma.okr27Alignment.count({ where: { parentObjectiveId: o.id } })
  if (n) throw new Okr27Error('ALIGN_IN_USE', `下面还挂着 ${n} 个 O，先让他们改挂或取消对齐`, { children: n })
  await prisma.$transaction([
    prisma.okr27Alignment.deleteMany({ where: { objectiveId: o.id } }),
    prisma.okrObjective.delete({ where: { id: o.id } })
  ])
  return { id: String(o.id), deleted: true }
}

/** GET /align-goals?year=&level=: 当年的公司 / 部门 O(「对齐到」下拉 / 对齐页) */
export async function listAlignGoals({ viewer, year, level = null }) {
  const yp = await yearPeriod(year)
  const lv = level ? String(level).toUpperCase() : null
  if (lv && !ALIGN_LEVELS.includes(lv)) throw new Okr27Error('BAD_REQUEST', 'level 只能是 COMPANY / DEPT')
  const rows = await prisma.okrObjective.findMany({ where: { periodId: yp.id, level: lv ? lv : { in: ALIGN_LEVELS } }, orderBy: [{ level: 'asc' }, { seq: 'asc' }, { id: 'asc' }] })
  const ids = rows.map(r => r.id)
  const [links, kids, teams, owners] = await Promise.all([
    ids.length ? prisma.okr27Alignment.findMany({ where: { objectiveId: { in: ids } } }) : [],
    ids.length ? prisma.okr27Alignment.groupBy({ by: ['parentObjectiveId'], where: { parentObjectiveId: { in: ids } }, _count: { _all: true } }) : [],
    prisma.team.findMany({ where: { id: { in: rows.filter(r => r.teamId != null).map(r => r.teamId) } }, select: { id: true, name: true } }),
    prisma.user.findMany({ where: { id: { in: [...new Set(rows.map(r => r.ownerId))] } }, select: USER_SELECT })
  ])
  const parentOf = new Map(links.map(l => [String(l.objectiveId), String(l.parentObjectiveId)]))
  const kidCount = new Map(kids.map(k => [String(k.parentObjectiveId), k._count._all]))
  const teamMap = new Map(teams.map(t => [String(t.id), t.name]))
  const ownerMap = new Map(owners.map(u => [String(u.id), brief(u)]))
  const led = await ledTeams(viewer)
  const goals = []
  for (const r of rows) {
    goals.push({
      id: String(r.id), level: r.level, title: r.title, description: r.description, year,
      team: r.teamId != null ? { id: String(r.teamId), name: teamMap.get(String(r.teamId)) ?? null } : null,
      owner: ownerMap.get(String(r.ownerId)) ?? null,
      parentObjectiveId: parentOf.get(String(r.id)) ?? null,
      childCount: kidCount.get(String(r.id)) ?? 0,
      can: { edit: await canEditAlignGoal(viewer, r) }
    })
  }
  return {
    year, goals,
    can: { createCompany: isAdmin(viewer), createDept: led.length > 0 },
    teams: led.map(t => ({ id: String(t.id), name: t.name }))
  }
}

/** 能不能替这个人改个人 O 的对齐: 本人 / ADMIN / 代管 */
async function canAlignPersonal(viewer, o) {
  if (String(o.ownerId) === String(viewer.id) || isAdmin(viewer)) return true
  const owner = await prisma.user.findUnique({ where: { id: o.ownerId }, select: { role: true } })
  return canManageOkrOf(viewer, String(o.ownerId), { targetRole: owner?.role })
}

/** PUT /goals/:id/alignment { parentObjectiveId | null } */
export async function setAlignment({ viewer, objectiveId, parentObjectiveId }) {
  const o = await loadObjective(objectiveId)
  if (!o || o.periodId == null) throw new Okr27Error('ALIGN_INVALID', 'O 不存在或不是年度目标')
  if (o.level === 'PERSONAL') {
    if (!(await canAlignPersonal(viewer, o))) throw new Okr27Error('ALIGN_FORBIDDEN', '只能改自己的 O 的对齐')
  } else if (!(await canEditAlignGoal(viewer, o))) throw new Okr27Error('ALIGN_FORBIDDEN', '只有管理员或部门负责人能改')
  const facts = objFacts(o)
  if (facts.level === 'PERSONAL' && facts.periodType !== 'YEAR') throw new Okr27Error('ALIGN_INVALID', '只有年度 O 能对齐（季度 / 月度 O 跟着年度 O 走）')
  const parent = await parentFor(facts, parentObjectiveId)
  if (parentObjectiveId != null && parentObjectiveId !== '' && !parent) throw new Okr27Error('ALIGN_INVALID', '上级 O 不存在')
  await prisma.$transaction(tx => upsertAlignment(tx, o.id, parent, viewer.id))
  return {
    objectiveId: String(o.id),
    parent: parent ? { id: String(parent.id), level: parent.level, title: parent.title } : null
  }
}

/** 一批个人年度 O 的对齐(目标页 / 树用): Map<oId, { id, level, title }> */
export async function alignmentsOf(objectiveIds) {
  const ids = objectiveIds.filter(isDigits).map(BigInt)
  if (!ids.length) return new Map()
  const links = await prisma.okr27Alignment.findMany({ where: { objectiveId: { in: ids } } })
  const parents = links.length ? await prisma.okrObjective.findMany({ where: { id: { in: links.map(l => l.parentObjectiveId) } }, select: { id: true, level: true, title: true } }) : []
  const pm = new Map(parents.map(p => [String(p.id), p]))
  const out = new Map()
  for (const l of links) {
    const p = pm.get(String(l.parentObjectiveId))
    if (p) out.set(String(l.objectiveId), { id: String(p.id), level: p.level, title: p.title })
  }
  return out
}

// ---------------------------------------------------------------- 对齐树

/** 并发跑, 每批 n 个 */
async function mapLimit(list, n, fn) {
  const out = new Array(list.length)
  let i = 0
  const worker = async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k], k) } }
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, worker))
  return out
}

/** 看得到这个人吗(本人 / ADMIN / 主管评分范围 / 代管), 一次请求里缓存 */
function visibility(viewer) {
  const cache = new Map()
  let scopeP = null
  return async (owner) => {
    const id = String(owner.id)
    if (cache.has(id)) return cache.get(id)
    let ok = id === String(viewer.id) || isAdmin(viewer)
    if (!ok) {
      scopeP = scopeP || managerScoreScope(viewer)
      ok = scopeCovers(await scopeP, id) || await canManageOkrOf(viewer, id, { targetRole: owner.role })
    }
    cache.set(id, ok)
    return ok
  }
}

/**
 * GET /align?year=: 对齐树。返回 { year, roots:[node], summary, can }
 * node: { type: COMPANY|DEPT|PERSON, id, title, progress, hours, hoursCents?, people, children }
 */
export async function alignTree({ viewer, year, now = new Date() }) {
  const yp = await yearPeriod(year)
  const orgs = await prisma.okrObjective.findMany({ where: { periodId: yp.id, level: { in: ALIGN_LEVELS } }, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })
  const orgIds = orgs.map(o => o.id)
  const links = orgIds.length ? await prisma.okr27Alignment.findMany({ where: { parentObjectiveId: { in: orgIds } } }) : []
  const childIds = links.map(l => l.objectiveId)
  const personals = childIds.length
    ? await prisma.okrObjective.findMany({ where: { id: { in: childIds }, level: 'PERSONAL', periodId: yp.id }, select: { id: true, ownerId: true, title: true, status: true } })
    : []
  const owners = personals.length ? await prisma.user.findMany({ where: { id: { in: [...new Set(personals.map(p => p.ownerId))] } }, select: USER_SELECT }) : []
  const ownerMap = new Map(owners.map(u => [String(u.id), u]))
  const teams = await prisma.team.findMany({ where: { id: { in: orgs.filter(o => o.teamId != null).map(o => o.teamId) } }, select: { id: true, name: true } })
  const teamMap = new Map(teams.map(t => [String(t.id), t.name]))
  // 每个人算一次(进度 + 工时归属)
  const config = await workdayConfigOf()
  const ownerIds = [...new Set(personals.map(p => String(p.ownerId)))]
  const calc = new Map()
  await mapLimit(ownerIds, 6, async (uid) => {
    try {
      const c = await computeOwnerYear(uid, year, { now, config })
      calc.set(uid, { c, att: hoursAttribution(c) })
    } catch (e) {
      console.error('[okr27Align] compute', uid, e.message)
      calc.set(uid, null)
    }
  })
  const canSee = visibility(viewer)
  const personNode = async (p) => {
    const uid = String(p.ownerId)
    const u = ownerMap.get(uid)
    const x = calc.get(uid)
    const visible = u ? await canSee(u) : false
    const progress = x?.c.objectives.get(String(p.id))?.progress ?? null
    const hc = x?.att.byYearObjective.get(String(p.id)) ?? 0
    return {
      type: 'PERSON', id: String(p.id), visible,
      title: visible ? p.title : null,
      user: visible ? brief(u) : null,
      label: visible ? (u?.name || u?.username) : '1 人',
      progress, hours: hoursOf(hc), hoursCents: hc, people: 1, dropped: p.status === 'DROPPED',
      link: visible ? `/admin/okr/tree?year=${year}&userId=${uid}` : null,
      children: []
    }
  }
  const parentOf = new Map(links.map(l => [String(l.objectiveId), String(l.parentObjectiveId)]))
  const personBy = new Map()
  for (const p of personals) {
    const par = parentOf.get(String(p.id))
    if (!personBy.has(par)) personBy.set(par, [])
    personBy.get(par).push(await personNode(p))
  }
  for (const list of personBy.values()) list.sort((a, b) => Number(b.visible) - Number(a.visible) || String(a.label).localeCompare(String(b.label), 'zh'))
  const orgNode = (o, children) => {
    const hc = children.reduce((s, ch) => s + ch.hoursCents, 0)
    return {
      type: o.level, id: String(o.id), visible: true, title: o.title, description: o.description,
      team: o.teamId != null ? { id: String(o.teamId), name: teamMap.get(String(o.teamId)) ?? null } : null,
      progress: avgProgress(children.map(ch => ch.progress)), hours: hoursOf(hc), hoursCents: hc,
      people: children.reduce((s, ch) => s + ch.people, 0),
      children
    }
  }
  const depts = orgs.filter(o => o.level === 'DEPT')
  const deptNode = new Map(depts.map(o => [String(o.id), orgNode(o, personBy.get(String(o.id)) || [])]))
  const companies = orgs.filter(o => o.level === 'COMPANY').map((o) => {
    const myDepts = depts.filter(d => parentOf.get(String(d.id)) === String(o.id)).map(d => deptNode.get(String(d.id)))
    return orgNode(o, [...myDepts, ...(personBy.get(String(o.id)) || [])])
  })
  const companyIds = new Set(orgs.filter(o => o.level === 'COMPANY').map(o => String(o.id)))
  const looseDepts = depts.filter(d => !companyIds.has(parentOf.get(String(d.id)) ?? '')).map(d => deptNode.get(String(d.id)))
  const roots = [...companies, ...looseDepts]
  const led = await ledTeams(viewer)
  return {
    year, today: shanghaiDateKey(now), roots,
    summary: {
      companies: companies.length, depts: depts.length, people: new Set(personals.map(p => String(p.ownerId))).size, objectives: personals.length,
      hours: hoursOf(roots.reduce((s, r) => s + r.hoursCents, 0))
    },
    can: { createCompany: isAdmin(viewer), createDept: led.length > 0 },
    teams: led.map(t => ({ id: String(t.id), name: t.name }))
  }
}
