// 0.8.22 需求文档标「已上线」前必须已上传验收材料(老板 2026-12-27「需求文档需要上传了验收材料，才能标记上线」)
//   ① 没有签字件(只有辅助附件也不算) → POST exec-status LAUNCHED → 422 DOC_ACCEPTANCE_FILE_REQUIRED(8396) 带 details; 库里不动、不写审计
//   ② 上传签字件 pdf → 详情 acceptanceFileCount=1 → 标上线 200, execStatus / launchedAt 落库 + 审计
//   ③ 已上线删最后一份签字件 → 409; 撤回上线(IN_PROGRESS)200 不校验; 撤回后能删, 再标上线 → 422
//   ④ 存量已上线(0 签字件): 详情 / 列表正常; 改上线日期 / 撤回上线都不校验
//   ⑤ 视频: 验收区传 21MB mp4 → 200(video/mp4); 改后缀的假视频 / 21MB pdf → 422; 下载 Range → 206 / 越界 416; 视频短票 30 分钟; 只有视频也能标上线
// 自建项目 + 账号(B0822 前缀, 项目名 unit-test-), after 里全删(含落盘文件)
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import prisma from '../../src/lib/prisma.js'
import { removePrivateFile, PRIVATE_PREFIX, UPLOAD_DIR } from '../../src/lib/storage.js'
import { cstToday } from '../../src/services/requirementDocs.js'
import { api, createTestUser, uniqName, reqdocMd, BASE, TIMELINE } from './helpers.js'

const R = '/api/fde/requirement-docs'
const A = '/api/fde/attachments'
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex')
const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10)
const PDF = Buffer.from('%PDF-1.4\n% B0822 签字件 ' + crypto.randomBytes(16).toString('hex') + '\n%%EOF\n')
const MB = 1024 * 1024
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), crypto.randomBytes(21 * MB)])   // 21MB: 超过文档上限, 视频放行
const FAKE_MP4 = Buffer.concat([Buffer.from('MZ'), crypto.randomBytes(1024)])
const BIG_PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), crypto.randomBytes(21 * MB)])

async function postFile(token, url, buffer, name, field = 'file') {
  const fd = new FormData()
  fd.append(field, new Blob([buffer]), name)
  const r = await fetch(`${BASE}${url}`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: fd })
  const d = await r.json()
  return { status: r.status, code: d.code, error: d.error, message: d.message, data: d.data }
}
async function fetchRaw(url, { token, headers = {} } = {}) {
  const r = await fetch(`${BASE}${url}`, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } })
  return { status: r.status, headers: r.headers, buf: Buffer.from(await r.arrayBuffer()) }
}

describe('0.8.22 需求文档标上线前要有验收材料', () => {
  let BOSS, PM, PM2, ENG, P
  const today = cstToday()
  const docs = {}

  async function approved(label) {
    const title = uniqName(`B0822 ${label}`)
    const c = await api(PM2.token).post(R, { ...TIMELINE, projectId: String(P.id), title, contentMd: reqdocMd(title, 3), docType: 'MD' })
    assert.equal(c.code, 0, c.message)
    assert.equal((await api(PM2.token).post(`${R}/${c.data.id}/submit`, {})).code, 0)
    const a = await api(PM.token).post(`${R}/${c.data.id}/approve`, {})
    assert.equal(a.code, 0, a.message)
    assert.equal(a.data.execStatus, 'IN_PROGRESS')
    return c.data
  }
  const launch = (id, extra = {}, token = PM.token) => api(token).post(`${R}/${id}/exec-status`, { execStatus: 'LAUNCHED', ...extra })
  const unlaunch = (id, token = PM.token) => api(token).post(`${R}/${id}/exec-status`, { execStatus: 'IN_PROGRESS' })
  const detail = async id => (await api(PM.token).get(`${R}/${id}`)).data
  const execAudits = id => prisma.auditLog.count({ where: { resourceType: 'requirement_doc', resourceId: BigInt(id), action: 'REQDOC_EXEC_STATUS' } })

  before(async () => {
    ;[BOSS, PM, PM2, ENG] = await Promise.all([
      createTestUser('ADMIN', { name: uniqName('B0822 老板') }),
      createTestUser('MANAGER', { name: uniqName('B0822 负责人') }),
      createTestUser('MANAGER', { name: uniqName('B0822 提交人') }),
      createTestUser('FDE_ENGINEER', { name: uniqName('B0822 工程师') })
    ])
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    assert.ok(customer, '库里至少要有一个客户')
    P = await prisma.project.create({
      data: { code: `B0822-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('unit-test-B0822 项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
    for (const u of [PM2, ENG]) {
      const eng = await prisma.engineer.findUnique({ where: { userId: BigInt(u.id) } })
      await prisma.projectMember.create({ data: { projectId: P.id, userId: BigInt(u.id), engineerId: eng.id, roleInProject: 'DEV' } })
    }
  })

  after(async () => {
    if (!P) return
    const ids = (await prisma.requirementDoc.findMany({ where: { projectId: P.id }, select: { id: true } })).map(d => d.id)
    const atts = await prisma.requirementDocAttachment.findMany({ where: { docId: { in: ids } }, select: { storageKey: true } })
    for (const k of atts.map(a => a.storageKey)) if (k.startsWith(PRIVATE_PREFIX + '/')) await removePrivateFile(k).catch(() => {})
    for (const id of ids) fs.rmSync(path.join(UPLOAD_DIR, PRIVATE_PREFIX, 'reqdoc-attachments', String(id)), { recursive: true, force: true })
    const taskIds = (await prisma.task.findMany({ where: { projectId: P.id }, select: { id: true } })).map(t => t.id)
    await prisma.deliveryLog.deleteMany({ where: { functionId: { in: taskIds } } }).catch(() => {})
    await prisma.task.deleteMany({ where: { projectId: P.id } })
    await prisma.auditLog.deleteMany({ where: { resourceType: 'requirement_doc', resourceId: { in: ids } } })
    await prisma.requirementDocAttachment.deleteMany({ where: { docId: { in: ids } } })
    await prisma.docVoidRequest.deleteMany({ where: { docId: { in: ids } } })
    await prisma.docApproval.deleteMany({ where: { docId: { in: ids } } })
    await prisma.requirementDoc.deleteMany({ where: { id: { in: ids } } })
    await prisma.projectMember.deleteMany({ where: { projectId: P.id } })
    await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    for (const u of [BOSS, PM, PM2, ENG].filter(Boolean)) await u.cleanup()
  })

  test('① 没有签字件(辅助附件不算) → 标上线 422 DOC_ACCEPTANCE_FILE_REQUIRED 带 details; 库里不动、不写审计', async () => {
    const d = docs.main = await approved('主流程')
    // 辅助附件(kind=FILE)不算验收材料
    await prisma.requirementDocAttachment.create({ data: { docId: BigInt(d.id), kind: 'FILE', fileName: '原型.pdf', mime: 'application/pdf', sizeBytes: 1, sha256: sha(Buffer.from(`B0822-${d.id}`)), storageKey: `private/reqdoc-attachments/${d.id}/seed_file.pdf`, uploadedBy: BigInt(PM.id) } })
    assert.equal((await detail(d.id)).acceptanceFileCount, 0)

    const r = await launch(d.id, { launchedAt: today })
    assert.equal(r.status, 422, r.message)
    assert.equal(r.raw.code, 8396)
    assert.equal(r.raw.error, 'DOC_ACCEPTANCE_FILE_REQUIRED')
    assert.equal(r.message, '请先上传验收材料（验收清单签字件）再标记上线')
    assert.deepEqual(r.raw.details, { accepted: false, hasAcceptanceFile: false, hint: '到「验收」区上传签字件' })
    // 管理员也一样拦
    const b = await launch(d.id, {}, BOSS.token)
    assert.deepEqual([b.status, b.raw.error], [422, 'DOC_ACCEPTANCE_FILE_REQUIRED'])
    // 权限仍在前: 工程师 403(不是 422)
    assert.equal((await launch(d.id, {}, ENG.token)).status, 403)

    const db = await prisma.requirementDoc.findUnique({ where: { id: BigInt(d.id) } })
    assert.deepEqual([db.execStatus, db.launchedAt], ['IN_PROGRESS', null])
    assert.equal(await execAudits(d.id), 0, '没改就不写审计')
    diag(`① ${d.docNo} 无签字件 → ${r.status} ${r.raw.error}(${r.raw.code}) details=${JSON.stringify(r.raw.details)}`)
  })

  test('② 上传签字件 → acceptanceFileCount=1 → 标上线 200, execStatus / launchedAt 落库 + 审计', async () => {
    const d = docs.main
    const up = await postFile(PM.token, `${R}/${d.id}/acceptance-file`, PDF, 'B0822 验收清单-签字.pdf')
    assert.equal(up.status, 200, up.message)
    assert.equal(up.data.kind, 'ACCEPTANCE')
    docs.mainFile = up.data
    assert.equal((await detail(d.id)).acceptanceFileCount, 1)

    const day = shift(today, -1)
    const r = await launch(d.id, { launchedAt: day })
    assert.equal(r.status, 200, r.message)
    assert.deepEqual([r.data.execStatus, r.data.launchedAt, r.data.changed, r.data.acceptanceFileCount], ['LAUNCHED', day, true, 1])
    const db = await prisma.requirementDoc.findUnique({ where: { id: BigInt(d.id) } })
    assert.equal(db.execStatus, 'LAUNCHED')
    assert.equal(db.launchedAt.toISOString().slice(0, 10), day)
    assert.equal(await execAudits(d.id), 1)
    diag(`② ${d.docNo} 传签字件 ${up.data.fileName}(${up.data.sizeBytes} B) → 标上线 ${r.status}; 库 execStatus=${db.execStatus} launchedAt=${db.launchedAt.toISOString().slice(0, 10)}`)
  })

  test('③ 已上线删最后一份签字件 409; 撤回上线 200 不校验; 撤回后能删, 再标上线 422', async () => {
    const d = docs.main
    const no = await api(PM.token).del(`${A}/${docs.mainFile.id}`)
    assert.equal(no.status, 409)
    assert.equal(no.raw.error, 'ACCEPTANCE_FILE_REQUIRED')
    assert.match(no.message, /已上线.*撤回上线/)

    const back = await unlaunch(d.id)
    assert.equal(back.status, 200, back.message)
    assert.deepEqual([back.data.execStatus, back.data.launchedAt], ['IN_PROGRESS', null])
    assert.equal((await api(PM.token).del(`${A}/${docs.mainFile.id}`)).status, 200)
    assert.equal((await detail(d.id)).acceptanceFileCount, 0)
    const again = await launch(d.id)
    assert.deepEqual([again.status, again.raw.error], [422, 'DOC_ACCEPTANCE_FILE_REQUIRED'])
    diag(`③ 已上线删最后一份 → ${no.status}; 撤回 → ${back.status}; 删后再标上线 → ${again.status}`)
  })

  test('④ 存量已上线(0 签字件): 详情 / 列表正常; 改上线日期 / 撤回上线不校验', async () => {
    const d = docs.legacy = await approved('存量已上线')
    const old = shift(today, -30)
    await prisma.requirementDoc.update({ where: { id: BigInt(d.id) }, data: { execStatus: 'LAUNCHED', launchedAt: new Date(`${old}T00:00:00Z`) } })
    const det = await api(PM.token).get(`${R}/${d.id}`)
    assert.equal(det.status, 200)
    assert.deepEqual([det.data.execStatus, det.data.launchedAt, det.data.acceptanceFileCount], ['LAUNCHED', old, 0])
    const list = await api(PM.token).get(`${R}?projectId=${P.id}&execStatus=LAUNCHED`)
    assert.equal(list.status, 200)
    assert.ok(list.data.list.some(x => String(x.id) === String(d.id)))

    const move = await launch(d.id, { launchedAt: shift(today, -20) })
    assert.equal(move.status, 200, move.message)
    assert.equal(move.data.launchedAt, shift(today, -20))
    const back = await unlaunch(d.id)
    assert.equal(back.status, 200, back.message)
    assert.equal(back.data.execStatus, 'IN_PROGRESS')
    diag(`④ 存量已上线 ${d.docNo}: 详情 ${det.status} / 列表 ${list.status}; 改日期 ${move.status}; 撤回 ${back.status}`)
  })

  test('⑤ 视频: 21MB mp4 → 200; 假 mp4 / 21MB pdf → 422; Range 206 / 416; 视频短票 30 分钟; 只有视频也能标上线', async () => {
    const d = docs.video = await approved('视频验收')
    const fake = await postFile(PM.token, `${R}/${d.id}/acceptance-file`, FAKE_MP4, '改后缀.mp4')
    assert.deepEqual([fake.status, fake.error], [422, 'ATTACHMENT_TYPE'])
    const bigPdf = await postFile(PM.token, `${R}/${d.id}/acceptance-file`, BIG_PDF, '超大签字件.pdf')
    assert.deepEqual([bigPdf.status, bigPdf.error], [422, 'ATTACHMENT_TOO_LARGE'])
    assert.match(bigPdf.message, /20\.0 MB/)

    const up = await postFile(PM.token, `${R}/${d.id}/acceptance-file`, MP4, 'B0822 现场验收录屏.mp4')
    assert.equal(up.status, 200, up.message)
    assert.deepEqual([up.data.kind, up.data.mime, up.data.sizeBytes, up.data.sha256, up.data.preview], ['ACCEPTANCE', 'video/mp4', MP4.length, sha(MP4), true])
    const meta = (await api(PM.token).get(`${R}/${d.id}/attachments`)).data.acceptance
    assert.deepEqual([meta.videoExts, meta.videoMaxBytes], [['mp4', 'mov', 'webm'], 200 * MB])

    const dl = `${A}/${up.data.id}/download`
    const full = await fetchRaw(dl, { token: ENG.token })
    assert.equal(full.status, 200)
    assert.equal(full.headers.get('content-type'), 'video/mp4')
    assert.equal(full.headers.get('accept-ranges'), 'bytes')
    assert.match(full.headers.get('content-disposition'), /^inline;/)
    assert.equal(sha(full.buf), sha(MP4))
    const part = await fetchRaw(dl, { token: ENG.token, headers: { Range: 'bytes=0-99' } })
    assert.equal(part.status, 206)
    assert.equal(part.headers.get('content-range'), `bytes 0-99/${MP4.length}`)
    assert.equal(part.buf.length, 100)
    assert.ok(part.buf.equals(MP4.subarray(0, 100)))
    const tail = await fetchRaw(dl, { token: ENG.token, headers: { Range: 'bytes=-16' } })
    assert.deepEqual([tail.status, tail.buf.length], [206, 16])
    const over = await fetchRaw(dl, { token: ENG.token, headers: { Range: `bytes=${MP4.length}-` } })
    assert.equal(over.status, 416)
    assert.equal((await fetchRaw(dl)).status, 401, '不带凭证不给看')

    const t = await api(ENG.token).post(`${A}/${up.data.id}/ticket`, {})
    assert.equal(t.data.expiresIn, 1800, '视频短票 30 分钟')
    const viaTicket = await fetchRaw(t.data.url, { headers: { Range: 'bytes=100-199' } })
    assert.deepEqual([viaTicket.status, viaTicket.buf.length], [206, 100])

    const r = await launch(d.id)
    assert.equal(r.status, 200, r.message)
    assert.equal(r.data.execStatus, 'LAUNCHED')
    diag(`⑤ mp4 ${(MP4.length / MB).toFixed(1)}MB → ${up.status}; 假 mp4 ${fake.status}; 21MB pdf ${bigPdf.status}; Range 0-99 → ${part.status} ${part.headers.get('content-range')}; 越界 ${over.status}; 票 ${t.data.expiresIn}s; 只有视频标上线 ${r.status}`)
  })
})

function diag(msg) { console.log(`ℹ ${msg}`) }
