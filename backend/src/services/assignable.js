// 0.7.9 快速指派的候选人: 项目成员 + 本部门工程师, 按姓名 / 工号(username)搜索; 停用 / 已删 / 无功能查看权限的人不列。
// 「本部门」= 操作人所在 / 带领的团队(团队由以虎 One 通讯录按部门同步); 操作人不在任何团队时(小团队没建部门)退到全部在职工程师
import prisma from '../lib/prisma.js'
import { hasPermission } from '../lib/auth.js'

export const ENGINEER_ROLES = ['FDE_ENGINEER', 'TEAM_LEAD']
const MAX = 200

/** 纯函数: 姓名 / 工号模糊匹配(不分大小写, 去空白) */
export function matchPerson(p, q) {
  const s = String(q || '').replace(/\s+/g, '').toLowerCase()
  if (!s) return true
  return [p.name, p.username].some(v => String(v || '').replace(/\s+/g, '').toLowerCase().includes(s))
}

/** 纯函数: 合并成员与部门候选(同一人只留一条, 成员优先), 成员在前、各自按姓名排 */
export function mergeCandidates(members, dept) {
  const out = new Map()
  for (const p of members) out.set(String(p.userId), { ...p, source: 'member' })
  for (const p of dept) if (!out.has(String(p.userId))) out.set(String(p.userId), { ...p, source: 'dept' })
  const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN')
  const list = [...out.values()]
  return [...list.filter(p => p.source === 'member').sort(byName), ...list.filter(p => p.source === 'dept').sort(byName)]
}

const USER_SELECT = { id: true, name: true, username: true, role: true, avatarUrl: true, status: true, deletedAt: true, platformDisabled: true, engineer: { select: { id: true, deletedAt: true } } }
const usable = u => u && !u.deletedAt && u.status === 1 && !u.platformDisabled && hasPermission({ role: u.role }, 'task.view')
const view = u => ({
  userId: String(u.id), engineerId: u.engineer && !u.engineer.deletedAt ? String(u.engineer.id) : null,
  name: u.name, username: u.username, role: u.role, avatarUrl: u.avatarUrl || null
})

/**
 * projectIds: 一个或多个项目(批量指派跨项目时取并集); viewer: req.user; q: 搜索词
 * 返回 [{userId, engineerId, name, username, role, avatarUrl, source: 'member'|'dept'}]
 */
export async function assignableUsers({ projectIds = [], viewer, q = '' }) {
  const ids = [...new Set(projectIds.map(String))].filter(v => /^\d{1,19}$/.test(v)).map(BigInt)
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const rows = ids.length
    ? await prisma.projectMember.findMany({
        where: { projectId: { in: ids }, OR: [{ leaveDate: null }, { leaveDate: { gte: today } }] },
        select: { user: { select: USER_SELECT }, engineer: { select: { user: { select: USER_SELECT } } } }
      })
    : []
  const members = rows.map(r => r.user || r.engineer?.user).filter(usable).map(view)

  const me = viewer ? BigInt(viewer.userId ?? viewer.id) : null
  let dept = []
  if (me != null) {
    const teams = await prisma.team.findMany({
      where: { deletedAt: null, status: 1, OR: [{ leaderId: me }, { members: { some: { userId: me } } }] },
      select: { leaderId: true, members: { select: { user: { select: USER_SELECT } } }, leader: { select: USER_SELECT } }
    })
    if (teams.length) {
      dept = teams.flatMap(t => [t.leader, ...t.members.map(m => m.user)])
    } else {
      dept = await prisma.user.findMany({ where: { deletedAt: null, status: 1, role: { in: ENGINEER_ROLES } }, select: USER_SELECT, orderBy: { id: 'asc' }, take: 2000 })
    }
    dept = dept.filter(usable).map(view)
  }
  return mergeCandidates(members, dept).filter(p => matchPerson(p, q)).slice(0, MAX)
}
