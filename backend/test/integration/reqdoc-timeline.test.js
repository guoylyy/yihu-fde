// 0.8.6 需求文档时间跨度(老板 12-24: 「没有时间跨度就无法排优先级」)
// 用例矩阵:
//   ① 新建不带时间 → 422 TIMELINE_REQUIRED, details.missing 指字段(JSON 与上传两条路)
//   ② 上线早于开始 → 422 TIMELINE_INVALID; 非法日期 → 422 TIMELINE_INVALID(FORMAT)
//   ③ 带三个日期新建 → 详情 / 列表带日期 + 跨度; sort=launchAt_asc|launchAt_desc|startedAt_desc 排对, 没填的排最后; 非法 sort 400
//   ④ 上线时间是昨天(已批准、未上线) → timeline.phase=OVERDUE, overdueDays=1(列表与详情); 0.8.8 起草稿不算逾期
//   ⑤ 老文档(无日期, 已批准) → filled=false; 工程师 / 非负责人 403; ADMIN 补录 200, 状态 / 审批条数不变, 审计 REQDOC_TIME_EDIT;
//      项目负责人也能改; 创建人只能改自己的草稿; 已作废 409
//   ⑥ /tasks/filters 文档带 launchAt; 导出 md 带时间行
// 自建项目 + 账号(B086 前缀), after 全删
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { api, createTestUser, uniqName, reqdocMd, BASE, TIMELINE } from './helpers.js'
import { cstToday } from '../../src/services/requirementDocs.js'

const R = '/api/fde/requirement-docs'
const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10)

describe('0.8.6 需求文档时间跨度', () => {
  let BOSS, PM, BIZ, ENG, P
  const today = cstToday()

  before(async () => {
    ;[BOSS, PM, BIZ, ENG] = await Promise.all([
      createTestUser('ADMIN', { name: uniqName('B086老板') }),
      createTestUser('MANAGER', { name: uniqName('B086负责人') }),
      createTestUser('MANAGER', { name: uniqName('B086商务') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B086工程师') })
    ])
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(customer, '库里至少要有一个客户')
    P = await prisma.project.create({
      data: { code: `B086-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('B086项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
    await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(BIZ.id), roleInProject: 'PM' } })
    await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(ENG.id), roleInProject: 'DEV' } })
  })

  after(async () => {
    const all = (await prisma.requirementDoc.findMany({ where: { projectId: P?.id ?? -1n }, select: { id: true } })).map(d => d.id)
    await prisma.auditLog.deleteMany({ where: { resourceType: 'requirement_doc', resourceId: { in: all } } })
    await prisma.task.deleteMany({ where: { projectId: P?.id ?? -1n } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: all } } })
    await prisma.requirementDoc.deleteMany({ where: { id: { in: all } } })
    if (P) {
      await prisma.projectMember.deleteMany({ where: { projectId: P.id } })
      await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    }
    for (const u of [BOSS, PM, BIZ, ENG].filter(Boolean)) await u.cleanup()
  })

  const create = (who, title, dates = TIMELINE) =>
    api(who.token).post(R, { ...dates, projectId: String(P.id), title, contentMd: reqdocMd(title), docType: 'MD' })
  const list = (q = '') => api(PM.token).get(`${R}?projectId=${P.id}${q}`)

  test('① 不带时间 → 422 TIMELINE_REQUIRED, details.missing 指字段(JSON / 上传)', async () => {
    const none = await api(PM.token).post(R, { projectId: String(P.id), title: uniqName('B086 无时间'), contentMd: reqdocMd('x'), docType: 'MD' })
    assert.equal(none.status, 422)
    assert.equal(none.raw.error, 'TIMELINE_REQUIRED')
    assert.equal(none.code, 8360)
    assert.deepEqual(none.raw.details.missing, ['proposedAt', 'startedAt', 'launchAt'])
    assert.match(none.message, /请填写提出时间\/开始时间\/上线时间/)

    const noLaunch = await api(PM.token).post(R, { proposedAt: today, startedAt: today, projectId: String(P.id), title: uniqName('B086 缺上线'), contentMd: reqdocMd('x'), docType: 'MD' })
    assert.equal(noLaunch.status, 422)
    assert.deepEqual(noLaunch.raw.details.missing, ['launchAt'])
    assert.match(noLaunch.message, /请填写上线时间/)

    // 上传(multipart)同一条规则; 文件不落存储、不建文档
    const fd = new FormData()
    fd.append('projectId', String(P.id))
    fd.append('proposedAt', today)
    fd.append('file', new Blob([reqdocMd('B086 上传')]), 'b086.md')
    const r = await fetch(`${BASE}${R}`, { method: 'POST', headers: { Authorization: `Bearer ${PM.token}` }, body: fd })
    const body = await r.json()
    assert.equal(r.status, 422)
    assert.equal(body.error, 'TIMELINE_REQUIRED')
    assert.deepEqual(body.details.missing, ['startedAt', 'launchAt'])
    assert.equal(await prisma.requirementDoc.count({ where: { projectId: P.id } }), 0, '被拦的不建文档')
  })

  test('② 上线早于开始 → 422 TIMELINE_INVALID; 非法日期 → 422 TIMELINE_INVALID(FORMAT)', async () => {
    const early = await create(PM, uniqName('B086 早于'), { proposedAt: '2026-12-01', startedAt: '2026-12-10', launchAt: '2026-12-09' })
    assert.equal(early.status, 422)
    assert.equal(early.raw.error, 'TIMELINE_INVALID')
    assert.equal(early.code, 8361)
    assert.deepEqual(early.raw.details.invalid, ['launchAt'])
    assert.equal(early.raw.details.reason, 'LAUNCH_BEFORE_START')
    assert.match(early.message, /上线时间不能早于开始时间/)

    const bad = await create(PM, uniqName('B086 非法'), { proposedAt: '2026-02-30', startedAt: '2026-12-10', launchAt: 'tomorrow' })
    assert.equal(bad.status, 422)
    assert.equal(bad.raw.error, 'TIMELINE_INVALID')
    assert.deepEqual(bad.raw.details.invalid, ['proposedAt', 'launchAt'])
    assert.equal(bad.raw.details.reason, 'FORMAT')

    // 同一天上线 = 跨度 0 天, 允许
    const same = await create(PM, uniqName('B086 当天'), { proposedAt: '2026-12-01', startedAt: '2026-12-10', launchAt: '2026-12-10' })
    assert.equal(same.status, 200, same.message)
    assert.equal(same.data.timeline.spanDays, 0)
    await prisma.requirementDoc.delete({ where: { id: BigInt(same.data.id) } })
  })

  const made = {}
  test('③ 带三个日期新建 → 列表 / 详情带跨度; 按上线 / 开始时间排序, 没填的排最后', async () => {
    const specs = [
      ['B', { proposedAt: shift(today, -20), startedAt: shift(today, -10), launchAt: shift(today, 40) }],
      ['A', { proposedAt: shift(today, -5), startedAt: shift(today, -3), launchAt: shift(today, 10) }],
      ['C', { proposedAt: shift(today, 1), startedAt: shift(today, 5), launchAt: shift(today, 90) }]
    ]
    for (const [k, dates] of specs) {
      const r = await create(PM, uniqName(`B086 排序${k}`), dates)
      assert.equal(r.status, 200, r.message)
      assert.equal(r.data.launchAt, dates.launchAt)
      made[k] = r.data
    }
    // 一份没日期的老文档(直接写库)
    made.OLD = await prisma.requirementDoc.create({ data: { projectId: P.id, docNo: 'RD-9086', title: uniqName('B086 老文档'), docType: 'MD', status: 'APPROVED', contentMd: reqdocMd('老'), createdBy: BigInt(PM.id) } })
    await prisma.docApproval.createMany({
      data: ['SUBMIT', 'APPROVE'].map(action => ({ docId: made.OLD.id, docVersion: 1, action, operatorId: BigInt(PM.id), operatorName: 'B086', decidedAt: new Date() }))
    })

    const d = await api(PM.token).get(`${R}/${made.A.id}`)
    assert.equal(d.status, 200)
    assert.equal(d.data.proposedAt, shift(today, -5))
    assert.equal(d.data.startedAt, shift(today, -3))
    assert.equal(d.data.launchAt, shift(today, 10))
    const { filled, spanDays, phase, overdueDays } = d.data.timeline
    assert.deepEqual({ filled, spanDays, phase, overdueDays }, { filled: true, spanDays: 13, phase: 'IN_PROGRESS', overdueDays: 0 })
    assert.equal(made.C.timeline.phase, 'NOT_STARTED')

    const nos = l => l.map(x => x.docNo)
    const def = await list()
    assert.equal(def.data.sort, 'launchAt_asc', '默认上线时间最近优先')
    assert.deepEqual(nos(def.data.list), [made.A.docNo, made.B.docNo, made.C.docNo, 'RD-9086'])
    const old = def.data.list.find(x => x.docNo === 'RD-9086')
    assert.equal(old.timeline.filled, false)
    assert.equal(old.launchAt, null)
    assert.equal(old.timeline.phase, 'UNSET')
    assert.deepEqual(nos((await list('&sort=launchAt_desc')).data.list), [made.C.docNo, made.B.docNo, made.A.docNo, 'RD-9086'])
    assert.deepEqual(nos((await list('&sort=startedAt_desc')).data.list), [made.C.docNo, made.A.docNo, made.B.docNo, 'RD-9086'])
    const badSort = await list('&sort=title')
    assert.equal(badSort.status, 400)
  })

  test('④ 上线时间是昨天 → 已逾期 1 天(列表与详情); 已作废的不算逾期', async () => {
    const r = await create(PM, uniqName('B086 逾期'), { proposedAt: shift(today, -9), startedAt: shift(today, -8), launchAt: shift(today, -1) })
    assert.equal(r.status, 200, r.message)
    made.LATE = r.data
    // 0.8.8 逾期口径: 只有已批准且未上线的才算; 草稿过了上线时间不标逾期
    assert.notEqual((await api(PM.token).get(`${R}/${r.data.id}`)).data.timeline.phase, 'OVERDUE', '草稿不算逾期')
    await prisma.requirementDoc.update({ where: { id: BigInt(r.data.id) }, data: { status: 'APPROVED', execStatus: 'IN_PROGRESS' } })
    const d = await api(PM.token).get(`${R}/${r.data.id}`)
    assert.equal(d.data.timeline.phase, 'OVERDUE')
    assert.equal(d.data.timeline.overdueDays, 1)
    assert.equal(d.data.timeline.spanDays, 7)
    const row = (await list()).data.list.find(x => x.id === r.data.id)
    assert.equal(row.timeline.phase, 'OVERDUE')
    assert.equal(row.timeline.overdueDays, 1)
    assert.equal((await list()).data.list[0].id, r.data.id, '上线时间最早的(已逾期)排最前')

    await prisma.requirementDoc.update({ where: { id: BigInt(r.data.id) }, data: { status: 'VOIDED' } })
    const v = await api(PM.token).get(`${R}/${r.data.id}`)
    assert.equal(v.data.timeline.phase, null)
    assert.equal(v.data.timeline.overdueDays, 0)
  })

  test('⑤ 老文档补录: 工程师 / 非负责人 403; ADMIN 200 且状态 / 审批不变; 负责人可改; 创建人只改自己的草稿; 已作废 409', async () => {
    const id = String(made.OLD.id)
    const body = { proposedAt: '2026-11-01', startedAt: '2026-11-15', launchAt: '2027-01-31' }
    const before = await prisma.docApproval.count({ where: { docId: made.OLD.id } })

    const detailEng = await api(ENG.token).get(`${R}/${id}`)
    assert.equal(detailEng.data.viewer.canEditTimeline, false)
    assert.equal((await api(ENG.token).patch(`${R}/${id}/timeline`, body)).status, 403)
    assert.equal((await api(BIZ.token).patch(`${R}/${id}/timeline`, body)).status, 403, '项目成员但不是负责人')
    assert.equal((await api(BOSS.token).get(`${R}/${id}`)).data.viewer.canEditTimeline, true)

    const missing = await api(BOSS.token).patch(`${R}/${id}/timeline`, { proposedAt: '2026-11-01' })
    assert.equal(missing.status, 422)
    assert.equal(missing.raw.error, 'TIMELINE_REQUIRED')

    const ok = await api(BOSS.token).patch(`${R}/${id}/timeline`, body)
    assert.equal(ok.status, 200, ok.message)
    assert.equal(ok.data.changed, true)
    assert.equal(ok.data.launchAt, '2027-01-31')
    assert.equal(ok.data.timeline.spanDays, 77)
    const fresh = await prisma.requirementDoc.findUnique({ where: { id: made.OLD.id } })
    assert.equal(fresh.status, 'APPROVED')
    assert.equal(fresh.version, 1)
    assert.equal(fresh.contentMd, made.OLD.contentMd)
    assert.equal(await prisma.docApproval.count({ where: { docId: made.OLD.id } }), before, '审批条数不变')
    const audit = await prisma.auditLog.findFirst({ where: { resourceType: 'requirement_doc', resourceId: made.OLD.id, action: 'REQDOC_TIME_EDIT' } })
    assert.ok(audit, '写审计 REQDOC_TIME_EDIT')
    assert.equal(audit.details.before.launchAt, null)
    assert.equal(audit.details.after.launchAt, '2027-01-31')
    assert.equal(audit.details.backfill, true)

    const again = await api(BOSS.token).patch(`${R}/${id}/timeline`, body)
    assert.equal(again.data.changed, false, '没变化不写')
    assert.equal(await prisma.auditLog.count({ where: { resourceType: 'requirement_doc', resourceId: made.OLD.id, action: 'REQDOC_TIME_EDIT' } }), 1)

    const byPm = await api(PM.token).patch(`${R}/${id}/timeline`, { ...body, launchAt: '2027-02-28' })
    assert.equal(byPm.status, 200, '项目负责人可改')
    const early = await api(PM.token).patch(`${R}/${id}/timeline`, { ...body, launchAt: '2026-11-14' })
    assert.equal(early.status, 422)
    assert.equal(early.raw.error, 'TIMELINE_INVALID')

    // 创建人(工程师)改自己的草稿可以; 提交评审后不行
    const mine = await create(ENG, uniqName('B086 工程师草稿'))
    assert.equal(mine.status, 200, mine.message)
    assert.equal((await api(ENG.token).patch(`${R}/${mine.data.id}/timeline`, body)).status, 200)
    assert.equal((await api(ENG.token).post(`${R}/${mine.data.id}/submit`)).status, 200)
    assert.equal((await api(ENG.token).patch(`${R}/${mine.data.id}/timeline`, body)).status, 403)

    // 已作废 → 409
    const voided = await api(BOSS.token).patch(`${R}/${made.LATE.id}/timeline`, body)
    assert.equal(voided.status, 409)
  })

  test('⑥ /tasks/filters 文档带 launchAt; 导出 md 带时间行', async () => {
    const f = await api(PM.token).get(`/api/fde/tasks/filters?projectId=${P.id}`)
    assert.equal(f.status, 200)
    const a = f.data.requirementDocs.find(d => String(d.id) === String(made.A.id))
    assert.ok(a, f.data.requirementDocs.map(d => d.docNo).join(','))
    assert.equal(a.launchAt, shift(today, 10))
    assert.equal(a.timeline.spanDays, 13)

    const res = await fetch(`${BASE}${R}/${made.A.id}/export`, { headers: { Authorization: `Bearer ${PM.token}` } })
    const md = await res.text()
    assert.match(md, new RegExp(`提出 ${shift(today, -5)} · 开始 ${shift(today, -3)} · 上线 ${shift(today, 10)}（跨度 13 天）`))
  })
})
