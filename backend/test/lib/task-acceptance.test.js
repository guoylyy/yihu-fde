// 0.8.21 功能验收材料纯逻辑: 白名单 / 大小 / 内容嗅探 / 数量 / 去重 / 权限 / 存储 key / Range 解析
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  IMAGE_MAX_BYTES, VIDEO_MAX_BYTES, PER_TASK_MAX, EVIDENCE_EXTS,
  typeOf, checkEvidenceMeta, sniffMatches, sniffIssue, countIssue, duplicateIssues,
  canUploadEvidence, canDeleteEvidence, evidenceKey, evidenceView, parseRange, inlineDisposition, EVIDENCE_REQUIRED_MESSAGE
} from '../../src/services/taskAcceptance.js'

describe('0.8.21 验收材料: 类型 / 大小', () => {
  test('白名单: 图片 jpg jpeg png webp gif, 视频 mp4 mov webm; 大小写不敏感', () => {
    assert.deepEqual(EVIDENCE_EXTS.sort(), ['gif', 'jpeg', 'jpg', 'mov', 'mp4', 'png', 'webm', 'webp'])
    assert.deepEqual(typeOf('A.PNG'), { kind: 'IMAGE', mime: 'image/png' })
    assert.deepEqual(typeOf('录屏.MOV'), { kind: 'VIDEO', mime: 'video/quicktime' })
    assert.equal(typeOf('x.exe'), null)
    assert.equal(typeOf('noext'), null)
  })

  test('类型不对 / 超限 → 带文件名的文案; 图片 10MB、视频 200MB 分开算', () => {
    const exe = checkEvidenceMeta({ name: '安装包.exe', size: 1 })
    assert.equal(exe.error, 'ACCEPTANCE_FILE_TYPE')
    assert.match(exe.message, /「安装包\.exe」.*\.exe/)
    assert.equal(checkEvidenceMeta({ name: 'a.png', size: IMAGE_MAX_BYTES }), null)
    const big = checkEvidenceMeta({ name: 'a.png', size: IMAGE_MAX_BYTES + 1 })
    assert.equal(big.error, 'ACCEPTANCE_FILE_TOO_LARGE')
    assert.match(big.message, /图片单个上限 10\.0 MB/)
    assert.equal(checkEvidenceMeta({ name: 'v.mp4', size: 50 * 1024 * 1024 }), null, '50MB 视频可以')
    assert.match(checkEvidenceMeta({ name: 'v.mp4', size: VIDEO_MAX_BYTES + 1 }).message, /视频单个上限 200\.0 MB/)
  })

  test('内容嗅探: 文件头和扩展名对得上才收', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0])
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    const gif = Buffer.from('GIF89a\0\0\0\0\0\0\0\0\0\0')
    const webp = Buffer.from('RIFF\0\0\0\0WEBPVP8 ')
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypisom'), Buffer.alloc(4)])
    const mov = Buffer.concat([Buffer.from([0, 0, 0, 0x08]), Buffer.from('wide'), Buffer.alloc(8)])
    const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    const exe = Buffer.from('MZ\x90\0\x03\0\0\0\x04\0\0\0\xff\xff\0\0', 'latin1')
    assert.ok(sniffMatches('png', png))
    assert.ok(sniffMatches('jpg', jpg) && sniffMatches('jpeg', jpg))
    assert.ok(sniffMatches('gif', gif))
    assert.ok(sniffMatches('webp', webp))
    assert.ok(sniffMatches('mp4', mp4) && sniffMatches('mov', mp4))
    assert.ok(sniffMatches('mov', mov))
    assert.ok(sniffMatches('webm', webm))
    for (const ext of EVIDENCE_EXTS) assert.equal(sniffMatches(ext, exe), false, `exe 改成 .${ext} 不收`)
    assert.equal(sniffMatches('png', jpg), false)
    assert.equal(sniffMatches('png', Buffer.alloc(0)), false)
    assert.match(sniffIssue('伪装.png', exe).message, /「伪装\.png」.*不是真正的图片/)
    assert.equal(sniffIssue('ok.png', png), null)
  })
})

describe('0.8.21 验收材料: 数量 / 去重', () => {
  test('单任务上限 30', () => {
    assert.equal(PER_TASK_MAX, 30)
    assert.equal(countIssue(29, 1), null)
    assert.match(countIssue(30, 1), /已经满了/)
    assert.match(countIssue(28, 5), /最多还能传 2 个/)
  })

  test('按 sha256 去重: 和已有的重复带 existingId; 同批内重复也算', () => {
    const existing = [{ id: 7n, fileName: '旧.png', sha256: 'a'.repeat(64) }]
    const r = duplicateIssues([
      { fileName: '新.png', sha256: 'a'.repeat(64) },
      { fileName: 'b1.png', sha256: 'b'.repeat(64) },
      { fileName: 'b2.png', sha256: 'b'.repeat(64) }
    ], existing)
    assert.equal(r.length, 2)
    assert.equal(r[0].existingId, 7n)
    assert.match(r[0].message, /「新\.png」和已有验收材料「旧\.png」/)
    assert.equal(r[1].fileName, 'b2.png')
    assert.equal(r[1].existingId, null)
  })
})

describe('0.8.21 验收材料: 权限', () => {
  test('上传: ADMIN / MANAGER / 项目负责人 / 功能负责人; 其他工程师不行', () => {
    assert.ok(canUploadEvidence({ userId: 1, role: 'ADMIN' }))
    assert.ok(canUploadEvidence({ userId: 1, role: 'MANAGER' }))
    assert.ok(canUploadEvidence({ userId: 5n, role: 'FDE_ENGINEER', managerId: 5n }))
    assert.ok(canUploadEvidence({ userId: '6', role: 'FDE_ENGINEER', assigneeUserId: 6n }))
    assert.equal(canUploadEvidence({ userId: 7, role: 'FDE_ENGINEER', managerId: 5n, assigneeUserId: 6n }), false)
    assert.equal(canUploadEvidence({ userId: 7, role: 'TEAM_LEAD', managerId: null, assigneeUserId: null }), false)
    assert.equal(canUploadEvidence({ role: 'ADMIN' }), false, '没有 userId 一律不行')
  })

  test('删除: 上传人 / 项目负责人 / ADMIN; MANAGER 不是项目负责人也不行', () => {
    const f = { uploadedBy: 9n }
    assert.ok(canDeleteEvidence(f, { userId: 9, role: 'FDE_ENGINEER' }))
    assert.ok(canDeleteEvidence(f, { userId: 1, role: 'ADMIN' }))
    assert.ok(canDeleteEvidence(f, { userId: 5, role: 'FDE_ENGINEER', managerId: 5n }))
    assert.equal(canDeleteEvidence(f, { userId: 2, role: 'MANAGER', managerId: 5n }), false)
  })
})

describe('0.8.21 验收材料: 存储 / 视图 / Range', () => {
  test('存储 key = private/task-acceptance/<taskId>/<sha 前 16 位>.<ext>', () => {
    assert.equal(evidenceKey(12n, 'abcdef0123456789ffff', 'PNG'), 'private/task-acceptance/12/abcdef0123456789.png')
  })

  test('视图: url 带短票, sizeBytes 转数字, canDelete 按 viewer 算', () => {
    const v = evidenceView(
      { id: 3n, taskId: 12n, kind: 'VIDEO', fileName: '录屏.mp4', mime: 'video/mp4', sizeBytes: 1234n, sha256: 'x', uploadedBy: 9n, uploadedAt: new Date(0) },
      { names: new Map([['9', '林晓']]), viewer: { userId: 9, role: 'FDE_ENGINEER' }, ticket: 'a b' }
    )
    assert.equal(v.url, '/api/fde/acceptance-files/3?ticket=a%20b')
    assert.equal(v.sizeBytes, 1234)
    assert.equal(v.uploadedByName, '林晓')
    assert.equal(v.canDelete, true)
    assert.equal(evidenceView({ id: 3n, sizeBytes: 1n, fileName: 'a.png' }).url, '/api/fde/acceptance-files/3')
  })

  test('Range: bytes=a-b / a- / -n; 越界 416; 不认识的按整文件', () => {
    assert.deepEqual(parseRange('bytes=0-99', 1000), { start: 0, end: 99 })
    assert.deepEqual(parseRange('bytes=900-', 1000), { start: 900, end: 999 })
    assert.deepEqual(parseRange('bytes=-10', 1000), { start: 990, end: 999 })
    assert.deepEqual(parseRange('bytes=990-5000', 1000), { start: 990, end: 999 }, '结尾超出截到文件末尾')
    assert.equal(parseRange('bytes=1000-', 1000), 'UNSATISFIABLE')
    assert.equal(parseRange('bytes=50-10', 1000), 'UNSATISFIABLE')
    assert.equal(parseRange('bytes=-0', 1000), 'UNSATISFIABLE')
    assert.equal(parseRange(undefined, 1000), null)
    assert.equal(parseRange('bytes=0-1,5-6', 1000), null, '多段不支持 → 整文件')
    assert.equal(parseRange('items=0-1', 1000), null)
  })

  test('inline 中文文件名 / 统一文案', () => {
    assert.match(inlineDisposition('录屏 1.mp4'), /^inline; filename="__ 1\.mp4"; filename\*=UTF-8''%E5%BD%95%E5%B1%8F%201\.mp4$/)
    assert.equal(EVIDENCE_REQUIRED_MESSAGE, '请先上传验收材料（截图或视频）再标记验收通过')
  })
})
