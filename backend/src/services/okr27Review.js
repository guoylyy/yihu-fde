// OKR 2.0(okr27) P1-a(0.8.14)OKR-17: 员工自评备注 + 主管复核修正。路由 routes/okr27.js; 计算口径见 okr27Calc.js(put / review)。
//
//   备注 POST /krs/:id/note { periodId?, content }: 只能 KR 所属人本人写(≤500 字, 空 = 清掉); 每条 KR 每期一条, 可改; 不动任何数字
//   复核 POST /krs/:id/review { periodId?, reviewedProgress(0–1), reason(10–500) }:
//     谁能复核 = 主管评分范围覆盖 KR 所属人(managerScoreScope, 与年度目标确认同口径; MANAGER 动不了 ADMIN 的)且不是自己的(ADMIN 除外);
//     其余 403。复核记录只增不改(最新一条生效), auto_progress 存复核那一刻的系统值; 往上(季 / 年 KR、O、个人某期)按复核值重算
//   复核历史 GET /krs/:id/reviews: 看得到这条 KR 的人(同 KR 明细)
// periodId 可省(= KR 所在期); 传了要和 KR 所在期一致, 否则 422(一条 KR 只属于一期)
import prisma from '../lib/prisma.js'
import { managerScoreScope, scopeCovers } from './okrAccess.js'
import { Okr27Error, periodKey } from './okr27Rules.js'
import { computeOwnerYear, calcView } from './okr27Calc.js'

export const NOTE_MAX = 500
export const REVIEW_REASON_RANGE = [10, 500]
const USER_SELECT = { id: true, name: true, username: true, avatarUrl: true, role: true }
const brief = u => (u ? { id: String(u.id), name: u.name || u.username, username: u.username, avatarUrl: u.avatarUrl ?? null, role: u.role } : null)
const r4 = n => (n == null ? null : Math.round(n * 10000) / 10000)
const len = s => [...String(s ?? '')].length

/** 纯函数: 复核入参校验 → { progress, reason } 或抛 422(REVIEW_INVALID, errors 带 path) */
export function checkReviewInput({ reviewedProgress, reason }) {
  const errors = []
  const raw = reviewedProgress
  const p = raw === '' || raw == null ? NaN : Number(raw)
  if (!Number.isFinite(p) || p < 0 || p > 1) errors.push({ path: 'reviewedProgress', message: '修正后的达成率要是 0–1 之间的数(如 0.8 = 80%)' })
  const text = String(reason ?? '').trim()
  const [min, max] = REVIEW_REASON_RANGE
  if (len(text) < min || len(text) > max) errors.push({ path: 'reason', message: `复核原因必填，${min}–${max} 字` })
  if (errors.length) throw new Okr27Error('REVIEW_INVALID', errors.map(e => e.message).join('；'), { errors })
  return { progress: Math.round(p * 10000) / 10000, reason: text }
}

/** 纯函数: 备注内容校验 → 去掉首尾空白的字符串(空串 = 清掉) */
export function checkNoteInput(content) {
  if (content != null && typeof content !== 'string') throw new Okr27Error('NOTE_INVALID', '备注要是文字', { errors: [{ path: 'content' }] })
  const text = String(content ?? '').trim()
  if (len(text) > NOTE_MAX) throw new Okr27Error('NOTE_INVALID', `备注最多 ${NOTE_MAX} 字`, { errors: [{ path: 'content' }] })
  return text
}

/** KR + 所在期 + 所属人; 不是年 / 季 / 月目标的 KR → 400; periodId 和 KR 所在期不一致 → 422 */
export async function loadKr(krId, periodId) {
  if (!/^\d+$/.test(String(krId ?? ''))) throw new Okr27Error('BAD_REQUEST', 'KR id 不合法')
  const kr = await prisma.okrKeyResult.findUnique({ where: { id: BigInt(krId) }, include: { objective: { include: { period: true } } } })
  if (!kr || !kr.objective?.period) throw new Okr27Error('BAD_REQUEST', 'KR 不存在或不是年 / 季 / 月目标的 KR')
  if (periodId != null && periodId !== '' && String(periodId) !== String(kr.objective.periodId)) {
    throw new Okr27Error('REVIEW_INVALID', `这条 KR 属于 ${periodKey(kr.objective.period)}，periodId 对不上`, { errors: [{ path: 'periodId' }] })
  }
  return { kr, period: kr.objective.period, ownerId: String(kr.objective.ownerId) }
}

/** 能不能复核某人的 KR: 主管评分范围覆盖且不是自己(ADMIN 可以复核自己) */
export async function canReview(viewer, ownerId, { viaAssistant = false, scope } = {}) {
  if (viaAssistant || !viewer) return false
  const s = scope !== undefined ? scope : await managerScoreScope(viewer)
  if (!scopeCovers(s, ownerId)) return false
  return String(ownerId) !== String(viewer.id) || viewer.role === 'ADMIN'
}

/** 写 / 改 / 清备注(本人) */
export async function saveNote({ viewer, krId, periodId, content, now = new Date() }) {
  const { kr, period, ownerId } = await loadKr(krId, periodId)
  if (ownerId !== String(viewer.id)) throw new Okr27Error('KR_FORBIDDEN', '只能给自己的 KR 写自评备注')
  const text = checkNoteInput(content)
  const key = { krId: kr.id, periodId: period.id, userId: BigInt(ownerId) }
  if (!text) {
    const r = await prisma.okr27KrNote.deleteMany({ where: key })
    return { krId: String(kr.id), period: periodKey(period), note: null, cleared: r.count > 0 }
  }
  const row = await prisma.okr27KrNote.upsert({
    where: { krId_periodId_userId: key },
    create: { ...key, content: text },
    update: { content: text, updatedAt: now }
  })
  return { krId: String(kr.id), period: periodKey(period), note: { content: row.content, updatedAt: row.updatedAt }, cleared: false }
}

/**
 * 主管复核: 先按现在的数据算出系统值(auto_progress 存它), 再追加一条复核, 返回复核后这条 KR / 上级 / O / 期的数字(给页面和测试对数)
 */
export async function reviewKr({ viewer, viaAssistant = false, krId, periodId, reviewedProgress, reason, now = new Date() }) {
  const { kr, period, ownerId } = await loadKr(krId, periodId)
  if (!(await canReview(viewer, ownerId, { viaAssistant }))) {
    throw new Okr27Error('KR_FORBIDDEN', '只有管理员或本团队主管能复核 KR(主管不能复核自己的)')
  }
  const input = checkReviewInput({ reviewedProgress, reason })
  const before = await computeOwnerYear(ownerId, period.year, { now })
  const cur = before.krs.get(String(kr.id))
  const autoProgress = cur ? (cur.systemProgress ?? cur.progress) : null
  const row = await prisma.okr27KrReview.create({
    data: { krId: kr.id, periodId: period.id, ownerId: BigInt(ownerId), autoProgress, reviewedProgress: input.progress, reason: input.reason, reviewerId: BigInt(viewer.id), createdAt: now }
  })
  const after = await computeOwnerYear(ownerId, period.year, { now })
  return {
    review: { id: String(row.id), krId: String(kr.id), period: periodKey(period), autoProgress: r4(autoProgress), reviewedProgress: input.progress, reason: input.reason, createdAt: row.createdAt },
    previous: summarize(before, kr),
    current: summarize(after, kr)
  }
}

/** 这条 KR 及它往上的 KR 链、所在 O、所在期在某次计算里的数字 */
function summarize(c, kr) {
  const chain = []
  let id = String(kr.id)
  const seen = new Set()
  const krRows = c.data.objs.flatMap(o => o.keyResults)
  while (id && !seen.has(id)) {
    seen.add(id)
    const r = c.krs.get(id)
    if (!r) break
    chain.push({ id, level: r.level, progress: r.progress, systemProgress: r.systemProgress ?? r.progress, reviewed: !!r.review })
    const row = krRows.find(k => String(k.id) === id)
    id = row?.parentKrId != null ? String(row.parentKrId) : null
  }
  const objectives = {}
  const periods = {}
  for (const k of chain) {
    const r = c.krs.get(k.id)
    if (!r) continue
    objectives[r.objectiveId] = c.objectives.get(r.objectiveId)?.progress ?? null
    periods[r.periodId] = { key: c.periods.get(r.periodId)?.key ?? null, progress: c.periods.get(r.periodId)?.progress ?? null }
  }
  return { kr: calcView(c.krs.get(String(kr.id))), chain, objectives, periods }
}

/** 复核历史(只增不改): 原值 / 新值 / 原因 / 操作人 / 时间, 新的在前 */
export async function reviewHistory(krId) {
  const { kr, period } = await loadKr(krId)
  const rows = await prisma.okr27KrReview.findMany({ where: { krId: kr.id, periodId: period.id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  const users = rows.length ? await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map(r => r.reviewerId))] } }, select: USER_SELECT }) : []
  const um = new Map(users.map(u => [String(u.id), brief(u)]))
  return {
    kr: { id: String(kr.id), title: kr.title, metricType: kr.metricType, objectiveTitle: kr.objective.title },
    period: { id: String(period.id), key: periodKey(period), type: period.type },
    items: rows.map(r => ({
      id: String(r.id), autoProgress: r4(r.autoProgress), reviewedProgress: r4(r.reviewedProgress), reason: r.reason,
      reviewer: um.get(String(r.reviewerId)) ?? { id: String(r.reviewerId), name: null }, createdAt: r.createdAt
    }))
  }
}

/**
 * 复核占比(可选展示): 某人某年的 KR 里被复核过的条数 / 总条数
 */
export async function reviewShare(ownerId, year) {
  const pids = (await prisma.okr27Period.findMany({ where: { year, type: { in: ['YEAR', 'QUARTER', 'MONTH'] } }, select: { id: true } })).map(p => p.id)
  if (!pids.length) return { total: 0, reviewed: 0, ratio: 0 }
  const krs = await prisma.okrKeyResult.findMany({ where: { objective: { ownerId: BigInt(ownerId), level: 'PERSONAL', periodId: { in: pids } } }, select: { id: true } })
  if (!krs.length) return { total: 0, reviewed: 0, ratio: 0 }
  const reviewed = await prisma.okr27KrReview.findMany({ where: { krId: { in: krs.map(k => k.id) } }, select: { krId: true }, distinct: ['krId'] })
  return { total: krs.length, reviewed: reviewed.length, ratio: r4(reviewed.length / krs.length) }
}
