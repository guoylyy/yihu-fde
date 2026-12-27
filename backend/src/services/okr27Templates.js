// OKR 2.0(okr27) 0.8.16 OKR-24 目标与规划模板 —— 沿用 okr_templates, 用 kind 区分:
//   YEAR_GOAL: 年度目标(按岗位: FDE 工程师 / 项目经理 / 销售 …), content = { objectives: [{ title, weight, keyResults: [{ title, metricType, targetValue, unit, weight }] }] }
//   WEEK_PLAN: 周时间规划的固定事务, content = { items: [{ workCategory, plannedHours, expectedOutput }] }(例会 2h、周报 1h)
// 公共模板(is_public)只有 ADMIN 能建 / 改 / 删; 其余模板只归本人, 改 / 删别人的 403(TEMPLATE_FORBIDDEN)。
// 另有几份内置模板(代码里, id = builtin-*), 全员可见可套用, 不能改(要改就「另存为」)。
// 套用在页面上做: 把模板内容追加进草稿(不覆盖已有内容), 保存 / 提交时照常走目标 / 规划的校验 —— 这里只管存取与格式。
import prisma from '../lib/prisma.js'
import { Okr27Error, GOAL_METRIC_TYPES, isAutoMetric } from './okr27Rules.js'
import { WORK_CATEGORIES, ITEM_HOURS_RANGE } from './okr27PlanRules.js'

export const TEMPLATE_KINDS = ['YEAR_GOAL', 'WEEK_PLAN']
export const TEMPLATE_LIMITS = Object.freeze({ name: 100, roleTag: 50, perUser: 50, objectives: 3, krs: 5, items: 20, title: 200, unit: 20, output: 200 })

const BUILTINS = Object.freeze([
  {
    id: 'builtin-fde', kind: 'YEAR_GOAL', name: 'FDE 工程师 · 年度目标', roleTag: 'FDE 工程师',
    content: {
      objectives: [
        { title: '交付能力', weight: 60, keyResults: [
          { title: '全年投入项目工时', metricType: 'AUTO_HOURS', targetValue: 1200, unit: 'h', weight: 40 },
          { title: '全年验收通过的功能', metricType: 'AUTO_FEATURES', targetValue: 60, unit: '个', weight: 40 },
          { title: '客户满意度', metricType: 'NUMBER', targetValue: 4.5, unit: '分', weight: 20 }
        ] },
        { title: '成长与沉淀', weight: 40, keyResults: [
          { title: '沉淀经验文章', metricType: 'NUMBER', targetValue: 12, unit: '篇', weight: 50 },
          { title: '取得专业认证', metricType: 'NUMBER', targetValue: 1, unit: '个', weight: 50 }
        ] }
      ]
    }
  },
  {
    id: 'builtin-pm', kind: 'YEAR_GOAL', name: '项目经理 · 年度目标', roleTag: '项目经理',
    content: {
      objectives: [
        { title: '项目按期交付', weight: 70, keyResults: [
          { title: '按期上线的项目', metricType: 'NUMBER', targetValue: 6, unit: '个', weight: 40 },
          { title: '需求文档验收签回', metricType: 'NUMBER', targetValue: 10, unit: '份', weight: 30 },
          { title: '项目毛利率', metricType: 'NUMBER', targetValue: 30, unit: '%', weight: 30 }
        ] },
        { title: '团队协同', weight: 30, keyResults: [
          { title: '周规划按时提交率', metricType: 'NUMBER', targetValue: 95, unit: '%', weight: 50 },
          { title: '带出能独立交付的工程师', metricType: 'NUMBER', targetValue: 2, unit: '人', weight: 50 }
        ] }
      ]
    }
  },
  {
    id: 'builtin-sales', kind: 'YEAR_GOAL', name: '销售 · 年度目标', roleTag: '销售',
    content: {
      objectives: [
        { title: '业绩达成', weight: 70, keyResults: [
          { title: '签约金额', metricType: 'NUMBER', targetValue: 500, unit: '万元', weight: 50 },
          { title: '新签客户', metricType: 'NUMBER', targetValue: 8, unit: '个', weight: 50 }
        ] },
        { title: '客户经营', weight: 30, keyResults: [
          { title: '客户拜访', metricType: 'NUMBER', targetValue: 120, unit: '次', weight: 50 },
          { title: '回款率', metricType: 'NUMBER', targetValue: 90, unit: '%', weight: 50 }
        ] }
      ]
    }
  },
  {
    id: 'builtin-week-fixed', kind: 'WEEK_PLAN', name: '固定事务（例会 2h · 周报 1h）', roleTag: null,
    content: { items: [{ workCategory: 'MEETING', plannedHours: 2, expectedOutput: '周例会' }, { workCategory: 'ROUTINE', plannedHours: 1, expectedOutput: '写周报' }] }
  }
])

const isBuiltinId = id => /^builtin-/.test(String(id ?? ''))
const isAdmin = u => u?.role === 'ADMIN'

function kindOf(raw, { required = true } = {}) {
  const k = String(raw ?? '').trim().toUpperCase()
  if (!k && !required) return null
  if (!TEMPLATE_KINDS.includes(k)) throw new Okr27Error('BAD_REQUEST', 'kind 只能是 YEAR_GOAL(年度目标)/ WEEK_PLAN(周规划)')
  return k
}

const bad = (path, message) => { throw new Okr27Error('TEMPLATE_INVALID', message, { errors: [{ path, message }] }) }
const numOrNull = (v) => {
  if (v === '' || v == null) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : NaN
}

/** 内容校验 + 规整(只查格式; 套用后照常走目标 / 规划校验) */
export function normalizeContent(kind, raw) {
  const c = raw && typeof raw === 'object' ? raw : {}
  const L = TEMPLATE_LIMITS
  if (kind === 'YEAR_GOAL') {
    const objs = Array.isArray(c.objectives) ? c.objectives : []
    if (!objs.length || objs.length > L.objectives) bad('objectives', `年度目标模板要有 1–${L.objectives} 个 O`)
    return {
      objectives: objs.map((o, i) => {
        const title = String(o?.title ?? '').trim()
        if (!title || title.length > L.title) bad(`objectives.${i}.title`, `第 ${i + 1} 个 O 要有标题（≤${L.title} 字）`)
        const weight = numOrNull(o?.weight)
        if (Number.isNaN(weight) || (weight != null && (weight < 0 || weight > 100))) bad(`objectives.${i}.weight`, `第 ${i + 1} 个 O 的权重要在 0–100 之间`)
        const krs = Array.isArray(o?.keyResults) ? o.keyResults : []
        if (!krs.length || krs.length > L.krs) bad(`objectives.${i}.keyResults`, `「${title}」的 KR 要 1–${L.krs} 条`)
        return {
          title, weight,
          keyResults: krs.map((k, j) => {
            const p = `objectives.${i}.keyResults.${j}`
            const kt = String(k?.title ?? '').trim()
            if (!kt || kt.length > L.title) bad(`${p}.title`, `「${title}」第 ${j + 1} 条 KR 要有标题（≤${L.title} 字）`)
            const metricType = String(k?.metricType ?? 'NUMBER').toUpperCase()
            if (!GOAL_METRIC_TYPES.includes(metricType)) bad(`${p}.metricType`, `「${kt}」的类型不对`)
            const targetValue = numOrNull(k?.targetValue)
            if (Number.isNaN(targetValue) || (isAutoMetric(metricType) && !(targetValue > 0))) bad(`${p}.targetValue`, `「${kt}」的目标值要是大于 0 的数字`)
            const unit = String(k?.unit ?? '').trim().slice(0, L.unit) || null
            const kw = numOrNull(k?.weight)
            if (Number.isNaN(kw) || (kw != null && (kw < 0 || kw > 100))) bad(`${p}.weight`, `「${kt}」的权重要在 0–100 之间`)
            return { title: kt, metricType, targetValue, unit, weight: kw }
          })
        }
      })
    }
  }
  const items = Array.isArray(c.items) ? c.items : []
  if (!items.length || items.length > L.items) bad('items', `周规划模板要有 1–${L.items} 条`)
  return {
    items: items.map((it, i) => {
      const workCategory = String(it?.workCategory ?? '').toUpperCase()
      if (!WORK_CATEGORIES.includes(workCategory)) bad(`items.${i}.workCategory`, `第 ${i + 1} 条要选事务分类：会议沟通 / 日常事务 / 运维支持 / 学习培训`)
      const h = numOrNull(it?.plannedHours)
      if (h != null && (Number.isNaN(h) || h < ITEM_HOURS_RANGE[0] || h > ITEM_HOURS_RANGE[1] || Math.abs(h * 2 - Math.round(h * 2)) > 1e-9)) {
        bad(`items.${i}.plannedHours`, `第 ${i + 1} 条计划工时要在 ${ITEM_HOURS_RANGE[0]}–${ITEM_HOURS_RANGE[1]} 之间，且是 0.5 的倍数`)
      }
      const expectedOutput = String(it?.expectedOutput ?? '').trim()
      if (expectedOutput.length > L.output) bad(`items.${i}.expectedOutput`, `第 ${i + 1} 条预期产出最多 ${L.output} 字`)
      return { workCategory, plannedHours: h, expectedOutput: expectedOutput || null }
    })
  }
}

function counts(kind, content) {
  if (kind === 'YEAR_GOAL') {
    const objs = content?.objectives || []
    return { objectives: objs.length, krs: objs.reduce((s, o) => s + (o.keyResults?.length || 0), 0) }
  }
  const items = content?.items || []
  return { items: items.length, hours: Math.round(items.reduce((s, it) => s + (Number(it.plannedHours) || 0), 0) * 100) / 100 }
}

/** 能不能改这份模板: 内置不能; 公共只有 ADMIN; 私有只有本人 */
function canEdit(viewer, t) {
  if (t.builtin) return false
  if (t.isPublic) return isAdmin(viewer)
  return String(t.userId) === String(viewer.id)
}

function view(t, viewer, owners = new Map()) {
  const builtin = !!t.builtin
  const content = builtin ? t.content : t.contentJson
  const ownerId = builtin ? null : String(t.userId)
  return {
    id: String(t.id), kind: t.kind, name: t.name, roleTag: t.roleTag ?? null, isPublic: builtin ? true : !!t.isPublic, builtin,
    owner: ownerId ? owners.get(ownerId) ?? { id: ownerId, name: null } : null,
    mine: !builtin && ownerId === String(viewer.id),
    content, counts: counts(t.kind, content),
    can: { edit: canEdit(viewer, { ...t, builtin }), delete: canEdit(viewer, { ...t, builtin }) },
    updatedAt: builtin ? null : (t.updatedAt ?? t.createdAt)
  }
}

async function ownerMap(ids) {
  const uniq = [...new Set(ids.map(String))]
  if (!uniq.length) return new Map()
  const rows = await prisma.user.findMany({ where: { id: { in: uniq.map(BigInt) } }, select: { id: true, name: true, username: true } })
  return new Map(rows.map(u => [String(u.id), { id: String(u.id), name: u.name || u.username }]))
}

/** 列表: 内置 + 公共 + 我的(别人的私有模板看不到) */
export async function listTemplates27({ viewer, kind }) {
  const k = kindOf(kind)
  const rows = await prisma.okrTemplate.findMany({
    where: { kind: k, OR: [{ isPublic: true }, { userId: BigInt(viewer.id) }] },
    orderBy: [{ isPublic: 'desc' }, { updatedAt: 'desc' }, { id: 'desc' }]
  })
  const owners = await ownerMap(rows.map(r => r.userId))
  const builtins = BUILTINS.filter(b => b.kind === k).map(b => view({ ...b, builtin: true }, viewer))
  return {
    kind: k,
    templates: [...builtins, ...rows.map(r => view(r, viewer, owners))],
    can: { create: true, createPublic: isAdmin(viewer) },
    limits: TEMPLATE_LIMITS
  }
}

async function loadEditable(viewer, id) {
  if (isBuiltinId(id)) throw new Okr27Error('TEMPLATE_FORBIDDEN', '内置模板不能改，可以套用后「存为模板」另存一份')
  if (!/^\d+$/.test(String(id ?? ''))) throw new Okr27Error('TEMPLATE_NOT_FOUND', '模板不存在')
  const t = await prisma.okrTemplate.findUnique({ where: { id: BigInt(id) } })
  if (!t || !TEMPLATE_KINDS.includes(t.kind)) throw new Okr27Error('TEMPLATE_NOT_FOUND', '模板不存在')
  if (!canEdit(viewer, t)) {
    throw new Okr27Error('TEMPLATE_FORBIDDEN', t.isPublic ? '公共模板只有管理员能维护' : '只能维护自己的模板')
  }
  return t
}

function fields(body, { partial = false } = {}) {
  const out = {}
  if (!partial || body.name !== undefined) {
    const name = String(body.name ?? '').trim()
    if (!name || name.length > TEMPLATE_LIMITS.name) bad('name', `模板名字要有，且不超过 ${TEMPLATE_LIMITS.name} 字`)
    out.name = name
  }
  if (!partial || body.roleTag !== undefined) {
    const tag = String(body.roleTag ?? '').trim()
    if (tag.length > TEMPLATE_LIMITS.roleTag) bad('roleTag', `岗位最多 ${TEMPLATE_LIMITS.roleTag} 字`)
    out.roleTag = tag || null
  }
  return out
}

export async function createTemplate27({ viewer, body = {} }) {
  const kind = kindOf(body.kind)
  const isPublic = !!body.isPublic
  if (isPublic && !isAdmin(viewer)) throw new Okr27Error('TEMPLATE_FORBIDDEN', '公共模板只有管理员能维护；可以存成自己的模板')
  const f = fields(body)
  const content = normalizeContent(kind, body.content)
  if (!isPublic) {
    const n = await prisma.okrTemplate.count({ where: { userId: BigInt(viewer.id), kind, isPublic: false } })
    if (n >= TEMPLATE_LIMITS.perUser) bad('name', `每人每类最多 ${TEMPLATE_LIMITS.perUser} 个模板，先删掉不用的`)
  }
  const t = await prisma.okrTemplate.create({ data: { userId: BigInt(viewer.id), kind, isPublic, ...f, contentMd: '', contentJson: content } })
  return view(t, viewer, await ownerMap([t.userId]))
}

export async function updateTemplate27({ viewer, id, body = {} }) {
  const t = await loadEditable(viewer, id)
  const data = fields(body, { partial: true })
  if (body.content !== undefined) data.contentJson = normalizeContent(t.kind, body.content)
  if (body.isPublic !== undefined && !!body.isPublic !== t.isPublic) {
    if (!isAdmin(viewer)) throw new Okr27Error('TEMPLATE_FORBIDDEN', '公共模板只有管理员能维护')
    data.isPublic = !!body.isPublic
  }
  const r = await prisma.okrTemplate.update({ where: { id: t.id }, data })
  return view(r, viewer, await ownerMap([r.userId]))
}

export async function deleteTemplate27({ viewer, id }) {
  const t = await loadEditable(viewer, id)
  await prisma.okrTemplate.delete({ where: { id: t.id } })
  return { id: String(t.id), deleted: true }
}

/** 单份(套用前预览): 内置 / 公共 / 我的; 别人的私有 404 */
export async function getTemplate27({ viewer, id }) {
  if (isBuiltinId(id)) {
    const b = BUILTINS.find(x => x.id === id)
    if (!b) throw new Okr27Error('TEMPLATE_NOT_FOUND', '模板不存在')
    return view({ ...b, builtin: true }, viewer)
  }
  if (!/^\d+$/.test(String(id ?? ''))) throw new Okr27Error('TEMPLATE_NOT_FOUND', '模板不存在')
  const t = await prisma.okrTemplate.findUnique({ where: { id: BigInt(id) } })
  if (!t || !TEMPLATE_KINDS.includes(t.kind) || (!t.isPublic && String(t.userId) !== String(viewer.id))) throw new Okr27Error('TEMPLATE_NOT_FOUND', '模板不存在')
  return view(t, viewer, await ownerMap([t.userId]))
}

export { BUILTINS as BUILTIN_TEMPLATES }
