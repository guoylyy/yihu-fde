// 0.8.21 功能(task)验收材料(老板 2026-12-27「需要上传验收材料, 单独分出来, 可以图片, 可以是视频, 需要能够保留验收的证据」)
//   ② 1 png + 1 jpg + 1 mp4 → 3 条, kind 对; 图片 GET 200 + sha256 一致; 视频 Range bytes=0-99 → 206 + Content-Range
//   ③ .exe → 422 带文件名; 12MB png → 422; 同文件再传 → 409(带已有那条); 单任务第 31 个 → 422 TOO_MANY_FILES; 一次 11 个 → 422
//   ④ 0.8.22 起验收材料可选: DONE + 0 材料 → VERIFIED 200(POST status / PUT / bulk / batch-verify 都不拦), verified_at 落库; 有材料照旧 200
//   ⑤ 删 1 个 → 列表少 1、已删的 GET 404; 非成员传 / 看 → 403; 成员但不是负责人 → 能看不能传; 非上传人删 → 403
//   ⑥ 存量 VERIFIED 无材料: 详情 / 列表 acceptanceFileCount=0, 不报错; 已验收功能删最后一份 → 409
// 自建项目 + 账号(B0821 前缀), after 里全删(含落盘文件)
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import prisma from '../../src/lib/prisma.js'
import { PRIVATE_PREFIX, UPLOAD_DIR } from '../../src/lib/storage.js'
import { api, createTestUser, uniqName, BASE, seedEvidence } from './helpers.js'

const T = '/api/fde/tasks'
const F = '/api/fde/acceptance-files'
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex')
const rnd = n => crypto.randomBytes(n)

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), rnd(4096)])
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), rnd(4096)])
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), rnd(64 * 1024)])
const EXE = Buffer.concat([Buffer.from('MZ'), rnd(1024)])

async function postFiles(token, url, files) {
  const fd = new FormData()
  for (const f of files) fd.append('files', new Blob([f.buffer]), f.name)
  const r = await fetch(`${BASE}${url}`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: fd })
  const d = await r.json()
  return { status: r.status, code: d.code, error: d.error, message: d.message, data: d.data }
}

async function get(url, { token, headers = {} } = {}) {
  const r = await fetch(`${BASE}${url}`, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } })
  const buf = Buffer.from(await r.arrayBuffer())
  return { status: r.status, buf, headers: r.headers, json: () => JSON.parse(buf.toString('utf8')) }
}

describe('0.8.21 功能验收材料', () => {
  let PM, ENG, MEM, OUT, BOSS, P
  let TASK, LEGACY, BULK1, BULK2, BULK3, BULK4, BULK5

  before(async () => {
    ;[PM, ENG, MEM, OUT, BOSS] = await Promise.all([
      createTestUser('MANAGER', { name: uniqName('B0821 负责人') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B0821 做的人') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B0821 成员') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B0821 局外人') }),
      createTestUser('ADMIN', { name: uniqName('B0821 老板') })
    ])
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(customer, '库里至少要有一个客户')
    P = await prisma.project.create({
      data: { code: `B0821-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('B0821 项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
    for (const u of [ENG, MEM]) {
      const eng = await prisma.engineer.findUnique({ where: { userId: BigInt(u.id) } })
      await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(u.id), engineerId: eng.id, roleInProject: 'DEV' } })
    }
    const mk = async (title, status = 'DONE', extra = {}) => {
      const c = await api(PM.token).post(T, { projectId: String(P.id), title: uniqName(title), assigneeUserId: ENG.id })
      assert.equal(c.code, 0, c.message)
      await prisma.task.update({ where: { id: BigInt(c.data.id) }, data: { status, ...extra } })
      return c.data
    }
    TASK = await mk('B0821 登录页')
    LEGACY = await mk('B0821 存量已验收', 'VERIFIED', { verifiedAt: new Date('2026-11-01T00:00:00Z') })
    BULK1 = await mk('B0821 批量1')
    BULK2 = await mk('B0821 批量2')
    BULK3 = await mk('B0821 批量3')
    BULK4 = await mk('B0821 批量4')
    BULK5 = await mk('B0821 有材料')
  })

  after(async () => {
    if (!P) return
    const tids = (await prisma.task.findMany({ where: { projectId: P.id }, select: { id: true } })).map(t => t.id)
    for (const id of tids) fs.rmSync(path.join(UPLOAD_DIR, PRIVATE_PREFIX, 'task-acceptance', String(id)), { recursive: true, force: true })
    await prisma.auditLog.deleteMany({ where: { resourceType: 'task', resourceId: { in: tids } } })
    await prisma.deliveryLog.deleteMany({ where: { functionId: { in: tids } } }).catch(() => {})
    await prisma.activity.deleteMany({ where: { entity: 'task', entityId: { in: tids } } }).catch(() => {})
    await prisma.task.deleteMany({ where: { id: { in: tids } } }) // 验收材料随功能级联删除
    assert.equal(await prisma.taskAcceptanceFile.count({ where: { taskId: { in: tids } } }), 0, '功能硬删 → 验收材料级联删除')
    await prisma.projectMember.deleteMany({ where: { projectId: P.id } })
    await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    for (const u of [PM, ENG, MEM, OUT, BOSS].filter(Boolean)) await u.cleanup()
  })

  const url = (id = TASK.id) => `${T}/${id}/acceptance-files`
  const listOf = (token, id) => api(token).get(url(id))
  let png, jpg, mp4

  test('② 1 png + 1 jpg + 1 mp4 → 3 条; 图片 GET sha256 一致; 视频 Range 0-99 → 206', async () => {
    const empty = await listOf(ENG.token)
    assert.equal(empty.status, 200, empty.message)
    assert.deepEqual([empty.data.total, empty.data.max, empty.data.perRequest, empty.data.canUpload], [0, 30, 10, true])

    const up = await postFiles(ENG.token, url(), [
      { buffer: PNG, name: 'B0821 登录页截图.png' },
      { buffer: JPG, name: 'B0821-手机.jpg' },
      { buffer: MP4, name: 'B0821 操作录屏.mp4' }
    ])
    assert.equal(up.status, 200, up.message)
    assert.deepEqual([up.data.uploaded, up.data.total], [3, 3])

    const list = await listOf(ENG.token)
    assert.equal(list.data.total, 3)
    ;[png, jpg, mp4] = list.data.list
    assert.deepEqual(list.data.list.map(f => f.kind), ['IMAGE', 'IMAGE', 'VIDEO'])
    assert.deepEqual([list.data.imageCount, list.data.videoCount], [2, 1])
    assert.equal(png.fileName, 'B0821 登录页截图.png', '中文文件名原样保存')
    assert.deepEqual([png.sizeBytes, png.sha256, png.mime], [PNG.length, sha(PNG), 'image/png'])
    assert.equal(mp4.mime, 'video/mp4')
    assert.equal(png.uploadedByName, ENG.name)
    assert.ok(png.uploadedAt)
    assert.equal(png.canDelete, true, '上传人能删')
    // 存储: private/task-acceptance/<taskId>/<sha256 前 16 位>.<ext>
    const row = await prisma.taskAcceptanceFile.findUnique({ where: { id: BigInt(png.id) } })
    assert.equal(row.storageKey, `private/task-acceptance/${TASK.id}/${sha(PNG).slice(0, 16)}.png`)
    assert.ok(fs.existsSync(path.join(UPLOAD_DIR, row.storageKey)))

    // 图片: Bearer 和 列表给的短票都能看; sha256 一致; inline
    const g = await get(`${F}/${png.id}`, { token: ENG.token })
    assert.equal(g.status, 200)
    assert.equal(sha(g.buf), sha(PNG))
    assert.equal(g.headers.get('content-type'), 'image/png')
    assert.match(g.headers.get('content-disposition'), /^inline;/)
    assert.equal(g.headers.get('accept-ranges'), 'bytes')
    const viaTicket = await get(png.url)
    assert.equal(viaTicket.status, 200, '短票地址 <img src> 直接能用')
    assert.equal(sha(viaTicket.buf), sha(PNG))

    // 视频 Range
    const r = await get(mp4.url, { headers: { Range: 'bytes=0-99' } })
    assert.equal(r.status, 206)
    assert.equal(r.headers.get('content-range'), `bytes 0-99/${MP4.length}`)
    assert.equal(r.headers.get('content-length'), '100')
    assert.equal(r.headers.get('content-type'), 'video/mp4')
    assert.ok(r.buf.equals(MP4.subarray(0, 100)))
    const tail = await get(mp4.url, { headers: { Range: `bytes=${MP4.length - 10}-` } })
    assert.equal(tail.status, 206)
    assert.ok(tail.buf.equals(MP4.subarray(MP4.length - 10)))
    const bad = await get(mp4.url, { headers: { Range: `bytes=${MP4.length + 5}-` } })
    assert.equal(bad.status, 416)
    assert.equal(bad.headers.get('content-range'), `bytes */${MP4.length}`)

    // 详情 / 列表带 acceptanceFileCount
    const d = await api(ENG.token).get(`${T}/${TASK.id}`)
    assert.equal(d.data.acceptanceFileCount, 3)
    const l = await api(PM.token).get(`${T}?projectId=${P.id}&page_size=50`)
    assert.equal(l.data.list.find(t => String(t.id) === String(TASK.id)).acceptanceFileCount, 3)
  })

  test('③ exe / 12MB png / 改后缀 → 422 带文件名(整批不入库); 同文件 → 409 带已有那条; 第 31 个 / 一次 11 个 → 422', async () => {
    const exe = await postFiles(ENG.token, url(), [{ buffer: EXE, name: 'B0821 安装包.exe' }])
    assert.equal(exe.status, 422)
    assert.equal(exe.error, 'ACCEPTANCE_FILE_TYPE')
    assert.match(exe.message, /B0821 安装包\.exe/)
    assert.equal(exe.data.rejected[0].fileName, 'B0821 安装包.exe')

    const big = await postFiles(ENG.token, url(), [{ buffer: Buffer.concat([PNG.subarray(0, 8), Buffer.alloc(12 * 1024 * 1024)]), name: 'B0821 超大.png' }])
    assert.equal(big.status, 422)
    assert.equal(big.error, 'ACCEPTANCE_FILE_TOO_LARGE')
    assert.match(big.message, /B0821 超大\.png.*10\.0 MB/)

    const fake = await postFiles(ENG.token, url(), [{ buffer: EXE, name: 'B0821 伪装.png' }])
    assert.equal(fake.status, 422, '扩展名是 png 但内容不是图片')
    assert.match(fake.message, /B0821 伪装\.png/)

    // 混一个坏的: 整批都不入库
    const mixed = await postFiles(ENG.token, url(), [{ buffer: Buffer.concat([PNG.subarray(0, 8), rnd(100)]), name: 'B0821 好的.png' }, { buffer: EXE, name: 'B0821 坏的.exe' }])
    assert.equal(mixed.status, 422)
    assert.equal(mixed.data.uploaded, 0)
    assert.equal((await listOf(ENG.token)).data.total, 3, '整批原子: 好的那个也没进')

    const dup = await postFiles(PM.token, url(), [{ buffer: PNG, name: '换个名字.png' }])
    assert.equal(dup.status, 409)
    assert.equal(dup.error, 'ACCEPTANCE_FILE_DUPLICATE')
    assert.equal(String(dup.data.existing.id), String(png.id), '返回已有那条')
    assert.equal(dup.data.existing.fileName, 'B0821 登录页截图.png')

    const eleven = await postFiles(ENG.token, url(), Array.from({ length: 11 }, (_, i) => ({ buffer: Buffer.concat([PNG.subarray(0, 8), rnd(64)]), name: `B0821-${i}.png` })))
    assert.equal(eleven.status, 422)
    assert.equal(eleven.error, 'TOO_MANY_FILES')

    // 补到 30 个(库行), 第 31 个 → 422
    for (let i = 0; i < 27; i++) await seedEvidence(TASK.id, ENG.id)
    assert.equal((await listOf(ENG.token)).data.total, 30)
    const over = await postFiles(ENG.token, url(), [{ buffer: Buffer.concat([PNG.subarray(0, 8), rnd(64)]), name: 'B0821 第31个.png' }])
    assert.equal(over.status, 422)
    assert.equal(over.error, 'TOO_MANY_FILES')
    assert.match(over.message, /30/)
    await prisma.taskAcceptanceFile.deleteMany({ where: { taskId: BigInt(TASK.id), fileName: 'seed-evidence.png' } })
    assert.equal((await listOf(ENG.token)).data.total, 3)
  })

  test('④ 0.8.22 验收材料可选: DONE + 0 材料 → VERIFIED 200(POST status / PUT / bulk / batch-verify 都不拦); 有材料照旧 200', async () => {
    const m = api(PM.token)
    const zero = [BULK1, BULK2, BULK3, BULK4]
    for (const t of zero) assert.equal(await prisma.taskAcceptanceFile.count({ where: { taskId: BigInt(t.id), deletedAt: null } }), 0, '0 份材料')

    // 权限照旧: 工程师置 VERIFIED → 403
    assert.equal((await api(ENG.token).post(`${T}/${BULK1.id}/status`, { status: 'VERIFIED' })).status, 403)

    const s = await m.post(`${T}/${BULK1.id}/status`, { status: 'VERIFIED' })
    assert.equal(s.status, 200, s.message)
    const put = await m.put(`${T}/${BULK2.id}`, { status: 'VERIFIED' })
    assert.equal(put.status, 200, put.message)
    const bulk = await m.patch(`${T}/bulk`, { ids: [BULK3.id], set: { status: 'VERIFIED' } })
    assert.equal(bulk.status, 200, bulk.message)
    const batch = await m.post(`${T}/batch-verify`, { taskIds: [BULK4.id] })
    assert.deepEqual([batch.status, batch.data.verified, batch.data.failed.length], [200, 1, 0])
    for (const t of zero) {
      const row = await prisma.task.findUnique({ where: { id: BigInt(t.id) } })
      assert.equal(row.status, 'VERIFIED', `${t.title} 0 材料也能验收`)
      assert.ok(row.verifiedAt && Math.abs(row.verifiedAt.getTime() - Date.now()) < 120e3, 'verified_at 落库')
    }

    // 有材料照旧 200
    await seedEvidence(BULK5.id, PM.id)
    const ok = await m.post(`${T}/${BULK5.id}/status`, { status: 'VERIFIED' })
    assert.equal(ok.status, 200, ok.message)
    assert.equal((await prisma.task.findUnique({ where: { id: BigInt(BULK5.id) } })).status, 'VERIFIED')

    // 验收之后也能补传材料(给 ⑥ 用: BULK1 已验收 + 1 份)
    const up = await postFiles(ENG.token, url(BULK1.id), [{ buffer: Buffer.concat([JPG.subarray(0, 4), rnd(256)]), name: 'B0821 验收截图.jpg' }])
    assert.equal(up.status, 200, up.message)
  })

  test('⑤ 删 1 个 → 列表 2、已删 GET 404; 非成员 403; 成员非负责人能看不能传; 非上传人删 403', async () => {
    // 非成员: 看 / 传 / 下载 / 删 一律 403
    assert.equal((await listOf(OUT.token)).status, 403)
    const outUp = await postFiles(OUT.token, url(), [{ buffer: Buffer.concat([PNG.subarray(0, 8), rnd(32)]), name: 'B0821 局外.png' }])
    assert.equal(outUp.status, 403)
    assert.equal((await get(`${F}/${png.id}`, { token: OUT.token })).status, 403)
    assert.equal((await api(OUT.token).del(`${F}/${png.id}`)).status, 403)
    // 成员(不是负责人): 能看, 不能传, 不能删别人的
    const ml = await listOf(MEM.token)
    assert.equal(ml.status, 200)
    assert.equal(ml.data.canUpload, false)
    assert.equal(ml.data.list[0].canDelete, false)
    assert.equal((await postFiles(MEM.token, url(), [{ buffer: Buffer.concat([PNG.subarray(0, 8), rnd(32)]), name: 'B0821 成员.png' }])).status, 403)
    assert.equal((await api(MEM.token).del(`${F}/${png.id}`)).status, 403)
    // 管理员能传(经理口径)
    assert.equal((await listOf(BOSS.token)).data.canUpload, true)
    // 未登录 / 乱票 → 401
    assert.equal((await get(`${F}/${png.id}`)).status, 401)
    assert.equal((await get(`${F}/${png.id}?ticket=bad`)).status, 401)
    // 短票只对同一个功能有效
    const other = (await listOf(PM.token, BULK1.id)).data
    const crossTicket = new URL(other.list[0].url, BASE).searchParams.get('ticket')
    assert.equal((await get(`${F}/${png.id}?ticket=${encodeURIComponent(crossTicket)}`)).status, 404)
    // 私有目录不走 /uploads 静态
    const key = (await prisma.taskAcceptanceFile.findUnique({ where: { id: BigInt(png.id) } })).storageKey
    assert.equal((await get(`/uploads/${key}`)).status, 404)

    // 项目负责人删别人传的 → 200
    const del = await api(PM.token).del(`${F}/${jpg.id}`)
    assert.equal(del.status, 200, del.message)
    assert.equal(del.data.total, 2)
    const list = await listOf(ENG.token)
    assert.equal(list.data.total, 2)
    assert.ok(!list.data.list.some(f => String(f.id) === String(jpg.id)))
    assert.equal((await get(`${F}/${jpg.id}`, { token: ENG.token })).status, 404)
    assert.equal((await api(PM.token).del(`${F}/${jpg.id}`)).status, 404)
    const row = await prisma.taskAcceptanceFile.findUnique({ where: { id: BigInt(jpg.id) } })
    assert.ok(row.deletedAt && String(row.deletedBy) === String(PM.id), '软删: 行还在, 记了谁删的')
    assert.ok(fs.existsSync(path.join(UPLOAD_DIR, row.storageKey)), '软删不删文件(证据保留)')
    // 删掉之后同一个文件可以重新传
    const again = await postFiles(ENG.token, url(), [{ buffer: JPG, name: 'B0821-手机.jpg' }])
    assert.equal(again.status, 200, again.message)
    assert.equal(again.data.total, 3)
    // 审计
    assert.ok(await prisma.auditLog.count({ where: { action: 'TASK_ACCEPTANCE_DELETE', resourceId: BigInt(TASK.id) } }) >= 1)
    assert.ok(await prisma.auditLog.count({ where: { action: 'TASK_ACCEPTANCE_UPLOAD', resourceId: BigInt(TASK.id) } }) >= 2)
  })

  test('⑥ 存量 VERIFIED 0 材料: 详情 / 列表不报错, acceptanceFileCount=0; 已验收功能不能删最后一份', async () => {
    const d = await api(PM.token).get(`${T}/${LEGACY.id}`)
    assert.equal(d.status, 200)
    assert.deepEqual([d.data.status, d.data.acceptanceFileCount], ['VERIFIED', 0])
    const l = await listOf(PM.token, LEGACY.id)
    assert.deepEqual([l.status, l.data.total, l.data.taskStatus], [200, 0, 'VERIFIED'])
    // 存量 VERIFIED 改别的字段不受影响
    assert.equal((await api(PM.token).put(`${T}/${LEGACY.id}`, { priority: 'LOW' })).status, 200)

    // BULK1 已验收、只有 1 份 → 删 409; 退回 DONE 后可以删
    const only = (await listOf(PM.token, BULK1.id)).data.list
    assert.equal(only.length, 1)
    const no = await api(BOSS.token).del(`${F}/${only[0].id}`)
    assert.equal(no.status, 409)
    assert.equal(no.raw.error, 'ACCEPTANCE_EVIDENCE_LAST')
    assert.equal((await api(PM.token).post(`${T}/${BULK1.id}/status`, { status: 'DONE' })).status, 200)
    assert.equal((await api(BOSS.token).del(`${F}/${only[0].id}`)).status, 200)
  })
})
