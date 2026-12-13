// 集成测试 - 项目里程碑 (2026-07-03 CRUD → 0.7.0 P1-c 下线)
// 里程碑并入需求文档: 写接口(POST / PUT / PATCH / DELETE, 以及「需求生成里程碑」)一律 409 MILESTONE_RETIRED, 读接口保留。
// 历史里程碑直接写库造, 用完硬删
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import prisma from '../../src/lib/prisma.js'
import { login, api, uniqName, seedMilestone } from './helpers.js'

describe('API: 项目里程碑已下线 (0.7.0 P1-c)', () => {
  let a, projectId, msId

  before(async () => {
    a = api(await login('admin'))
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(customer, '库里至少要有一个客户')
    const p = await a.post('/api/fde/projects', { name: uniqName('里程碑下线'), customerId: String(customer.id) })
    assert.equal(p.code, 0, p.message)
    projectId = p.data.id
    msId = (await seedMilestone(projectId, { name: '历史里程碑', plannedDate: '2026-07-20' })).data.id
  })

  after(async () => {
    if (!projectId) return
    await prisma.milestone.deleteMany({ where: { projectId: BigInt(projectId) } })
    await a.del(`/api/fde/projects/${projectId}`).catch(() => {})
  })

  test('POST 新建 → 409 MILESTONE_RETIRED, 库里没多出来', async () => {
    const r = await a.post(`/api/fde/projects/${projectId}/milestones`, { name: '需求评审', plannedDate: '2026-07-20' })
    assert.equal(r.status, 409)
    assert.equal(r.raw.error, 'MILESTONE_RETIRED')
    assert.equal(r.code, 8310)
    assert.equal(await prisma.milestone.count({ where: { projectId: BigInt(projectId) } }), 1)
  })

  test('PUT / PATCH / DELETE → 409, 历史里程碑原样不动', async () => {
    for (const r of [
      await a.put(`/api/fde/projects/${projectId}/milestones/${msId}`, { name: '改名', status: 'COMPLETED' }),
      await a.patch(`/api/fde/projects/${projectId}/milestones/${msId}`, { name: '改名' }),
      await a.del(`/api/fde/projects/${projectId}/milestones/${msId}`)
    ]) {
      assert.equal(r.status, 409)
      assert.equal(r.raw.error, 'MILESTONE_RETIRED')
    }
    const m = await prisma.milestone.findUnique({ where: { id: BigInt(msId) } })
    assert.equal(m.name, '历史里程碑')
    assert.equal(m.status, 'PENDING')
    assert.equal(m.deletedAt, null)
  })

  test('不存在的项目 / 里程碑也是 409(接口整体下线, 不再区分)', async () => {
    assert.equal((await a.post('/api/fde/projects/999999999/milestones', { name: 'X' })).status, 409)
    assert.equal((await a.put(`/api/fde/projects/${projectId}/milestones/999999999`, { name: 'X' })).status, 409)
  })

  test('需求生成里程碑(to-milestone)也下线 → 409', async () => {
    const r = await a.post(`/api/fde/project-records/${projectId}/requirements/1/to-milestone`, {})
    assert.equal(r.status, 409)
    assert.equal(r.raw.error, 'MILESTONE_RETIRED')
  })

  test('读接口保留: 列表与项目详情仍能看到历史里程碑', async () => {
    const list = await a.get(`/api/fde/projects/${projectId}/milestones`)
    assert.equal(list.code, 0, list.message)
    assert.ok(list.data.list.some(m => String(m.id) === String(msId)))
    const detail = await a.get(`/api/fde/projects/${projectId}`)
    assert.ok(detail.data.milestones.some(m => String(m.id) === String(msId)))
  })
})
