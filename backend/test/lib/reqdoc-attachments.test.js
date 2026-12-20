// 0.8.2 需求文档附件纯逻辑: 白名单 / 大小 / 数量 / 去重 / 删除权限 / 下载方式
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ATTACHMENT_EXTS, ATTACHMENT_MAX_BYTES, checkAttachmentMeta, countIssue, duplicateIssues,
  canDeleteAttachment, attachmentsWritable, dispositionOf, mimeOf, contentDisposition, attachmentKey, extOf
} from '../../src/services/reqdocAttachments.js'

test('白名单: 规格里的 18 种扩展名, 大小写不敏感; exe / 无扩展名 / svg 拒收', () => {
  assert.deepEqual(ATTACHMENT_EXTS.sort(), ['csv', 'doc', 'docx', 'gif', 'htm', 'html', 'jpeg', 'jpg', 'md', 'pdf', 'png', 'ppt', 'pptx', 'txt', 'webp', 'xls', 'xlsx', 'zip'])
  for (const n of ['a.PDF', '原型.Html', 'x.xlsx', 'y.zip']) assert.equal(checkAttachmentMeta({ name: n }), null, n)
  for (const n of ['setup.exe', 'README', 'logo.svg', 'a.pdf.exe']) {
    const r = checkAttachmentMeta({ name: n })
    assert.equal(r.error, 'ATTACHMENT_TYPE', n)
    assert.match(r.message, new RegExp(n.replace(/\./g, '\\.')))
  }
})

test('大小: 正好 20MB 放行, 多 1 字节拒收并写出两边大小', () => {
  assert.equal(checkAttachmentMeta({ name: 'a.pdf', size: ATTACHMENT_MAX_BYTES }), null)
  const r = checkAttachmentMeta({ name: 'a.pdf', size: 25 * 1024 * 1024 })
  assert.equal(r.error, 'ATTACHMENT_TOO_LARGE')
  assert.match(r.message, /25\.0 MB/)
  assert.match(r.message, /20\.0 MB/)
})

test('数量: 已有 + 本次 ≤ 20 放行; 超了说清还能传几个 / 已满', () => {
  assert.equal(countIssue(0, 20), null)
  assert.equal(countIssue(19, 1), null)
  assert.match(countIssue(19, 2), /还能传 1 个/)
  assert.match(countIssue(20, 1), /已经满了/)
})

test('去重: 和已有同 sha256 / 同批重复都报, 指到具体文件', () => {
  const out = duplicateIssues(
    [{ fileName: 'n1.pdf', sha256: 'a' }, { fileName: 'n2.pdf', sha256: 'b' }, { fileName: 'n3.pdf', sha256: 'b' }],
    [{ fileName: 'old.pdf', sha256: 'a' }]
  )
  assert.deepEqual(out.map(o => [o.fileName, o.sameAs]), [['n1.pdf', 'old.pdf'], ['n3.pdf', 'n2.pdf']])
  assert.deepEqual(duplicateIssues([{ fileName: 'x', sha256: 'z' }], []), [])
})

test('删除权限: 上传人 / ADMIN / 项目负责人; 其他人不行', () => {
  const att = { uploadedBy: 7n }
  assert.equal(canDeleteAttachment(att, { userId: 7n, role: 'FDE_ENGINEER' }), true)
  assert.equal(canDeleteAttachment(att, { userId: 1n, role: 'ADMIN' }), true)
  assert.equal(canDeleteAttachment(att, { userId: 3n, role: 'MANAGER', managerId: 3n }), true)
  assert.equal(canDeleteAttachment(att, { userId: 3n, role: 'MANAGER', managerId: 4n }), false)
  assert.equal(canDeleteAttachment(att, {}), false)
})

test('作废 / 已删文档不可写', () => {
  assert.equal(attachmentsWritable({ status: 'APPROVED', deletedAt: null }), true)
  assert.equal(attachmentsWritable({ status: 'VOIDED', deletedAt: null }), false)
  assert.equal(attachmentsWritable({ status: 'DRAFT', deletedAt: new Date() }), false)
})

test('下载方式: pdf / html / htm inline, 其余 attachment; mime 按扩展名; 中文名 RFC 5987', () => {
  assert.equal(dispositionOf('a.PDF'), 'inline')
  assert.equal(dispositionOf('a.htm'), 'inline')
  assert.equal(dispositionOf('a.xlsx'), 'attachment')
  assert.equal(mimeOf('a.xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  assert.equal(mimeOf('a.unknown'), 'application/octet-stream')
  assert.equal(contentDisposition('原型 v1.html'), `inline; filename="__ v1.html"; filename*=UTF-8''%E5%8E%9F%E5%9E%8B%20v1.html`)
  assert.equal(extOf('A.Tar.ZIP'), 'zip')
})

test('存储 key 落在 private/ 下', () => {
  assert.equal(attachmentKey(12n, 'abcdef0123', 'x.pdf', 1000), 'private/reqdoc-attachments/12/1000_abcdef01_x.pdf')
})
