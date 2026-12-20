// 0.8.4 已批准 Word 文档「重新解析（补图）」(前端)
//   ① 纯函数: 按钮口径 = docx + 原件在 + 已批准 + 未作废 / 未删除 + (ADMIN 或本项目负责人); 和老「重新解析」互斥
//   ② 接线: 按 acts.reparseImages 显示; 先二次确认(写清只更新正文与图片)再调 POST /:id/reparse-images; 有变化重拉详情
//   ③ 文案中英齐全, 确认文案写明不改状态 / 审批 / 功能 / 评论
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { canReparseImages, canReparseDocx, docActions } from '../../src/views/admin/reqdocs/reqDocUtils.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')
const canAll = () => true
const DOC = { id: 1, docType: 'DOCX', originalUrl: '/uploads/fde/2026-12-13/a.docx', status: 'APPROVED', createdBy: 9 }
const ADMIN = { isAdmin: true }
const PM = { isManager: true }

describe('① 纯函数', () => {
  test('canReparseImages: 已批准 docx + 原件在 + ADMIN / 负责人', () => {
    assert.equal(canReparseImages(DOC, ADMIN), true)
    assert.equal(canReparseImages(DOC, PM), true)
    assert.equal(canReparseImages(DOC, {}), false, '其他人不给')
    assert.equal(canReparseImages(DOC), false)
  })
  test('canReparseImages: 非已批准 / 作废 / 删除 / 非 docx / 原件不在 都不给', () => {
    for (const status of ['DRAFT', 'PENDING_REVIEW', 'REJECTED', 'LEGACY', 'VOIDED']) assert.equal(canReparseImages({ ...DOC, status }, ADMIN), false, status)
    assert.equal(canReparseImages({ ...DOC, voided: true }, ADMIN), false)
    assert.equal(canReparseImages({ ...DOC, deleted: true }, ADMIN), false)
    assert.equal(canReparseImages({ ...DOC, docType: 'MD' }, ADMIN), false)
    assert.equal(canReparseImages({ ...DOC, docType: 'PDF' }, ADMIN), false)
    assert.equal(canReparseImages({ ...DOC, originalUrl: null }, ADMIN), false)
    assert.equal(canReparseImages(null, ADMIN), false)
  })
  test('docActions: ADMIN / 负责人看到补图, 工程师(即使有全部权限)看不到; 已批准时老「重新解析」不出现', () => {
    assert.equal(docActions(DOC, { userId: 1, role: 'ADMIN', can: canAll }).reparseImages, true)
    assert.equal(docActions(DOC, { userId: 5, role: 'MANAGER', managerId: 5, can: canAll }).reparseImages, true)
    assert.equal(docActions(DOC, { userId: 5, role: 'MANAGER', managerId: 6, can: canAll }).reparseImages, false)
    assert.equal(docActions(DOC, { userId: 9, role: 'FDE_ENGINEER', can: canAll }).reparseImages, false)
    assert.equal(docActions(DOC, { userId: 1, role: 'ADMIN', can: canAll }).reparseDocx, false)
    assert.equal(canReparseDocx({ ...DOC, status: 'DRAFT' }, canAll), true)
    assert.equal(docActions({ ...DOC, status: 'DRAFT' }, { userId: 1, role: 'ADMIN', can: canAll }).reparseImages, false, '草稿走老按钮')
  })
})

describe('② 接线', () => {
  const detail = read('views/admin/reqdocs/RequirementDocDetail.vue')
  test('详情页: 按钮按 acts.reparseImages 显示, data-test=rdd-reparse-images', () => {
    assert.match(detail, /<el-tooltip v-if="acts\.reparseImages" :content="\$t\('reqdoc\.reparse_images_tip'\)"/)
    assert.match(detail, /data-test="rdd-reparse-images"[^>]*@click="doReparseImages"/)
  })
  test('先二次确认, 取消就不调接口; 确认后调 reparseImages, 有变化重拉', () => {
    const fn = detail.slice(detail.indexOf('async function doReparseImages'), detail.indexOf('function explainNewVersion'))
    assert.ok(fn.length > 0)
    const iConfirm = fn.indexOf("ElMessageBox.confirm($t('reqdoc.reparse_images_confirm')")
    const iCall = fn.indexOf('fde.requirementDocs.reparseImages(doc.value.id)')
    assert.ok(iConfirm > 0 && iCall > iConfirm, '确认在调用之前')
    assert.match(fn, /\} catch \{ return \}/)
    assert.match(fn, /if \(r\.changed\) await reload\(\)/)
  })
  test('API: POST /api/fde/requirement-docs/:id/reparse-images', () => {
    assert.match(read('api/index.js'), /reparseImages: \(id\) => request\(`\/api\/fde\/requirement-docs\/\$\{id\}\/reparse-images`, \{ method: 'POST'/)
  })
})

describe('③ 文案', () => {
  const KEYS = ['btn_reparse_images', 'reparse_images_tip', 'reparse_images_confirm_title', 'reparse_images_confirm', 'reparse_images_ok']
  test('中英都有', () => {
    for (const k of KEYS) {
      assert.ok(zh.reqdoc[k], `zh ${k}`)
      assert.ok(en.reqdoc[k], `en ${k}`)
    }
    assert.equal(zh.reqdoc.btn_reparse_images, '重新解析（补图）')
  })
  test('确认文案写清只更新正文与图片', () => {
    for (const w of ['图片', '状态', '审批记录', '功能', '评论']) assert.ok(zh.reqdoc.reparse_images_confirm.includes(w), w)
    for (const w of ['images', 'status', 'approval', 'features', 'comments']) assert.ok(en.reqdoc.reparse_images_confirm.includes(w), w)
  })
})
