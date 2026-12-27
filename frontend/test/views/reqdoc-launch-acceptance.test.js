// 0.8.22 需求文档标「已上线」前要有验收材料 + 验收区收视频(前端)
//   ① 纯函数: launchNeedsAcceptance(未上线且 0 份 → 拦; 字段缺失不拦) / isAcceptanceRequiredError; 验收区白名单加 mp4/mov/webm(≤200MB) 与后端同口径; 视频新窗口播放
//   ② 渲染: 没材料点「标记已上线」后的引导条(文案 + 「去上传」+ 关闭); 验收区空态新文案、视频色块
//   ③ 接线: 「标记已上线」先看材料数, 拦下就弹引导条 + emit need-acceptance(不弹日期窗、不只弹红字 toast); 后端 422 同样走引导;
//          详情页 need-acceptance → 验收区 focus(滚动 + 高亮); 手机上空态文案不再被合并掉
//   ④ 文案中英齐全; 规范页写明「标上线前需已上传验收材料」
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { compileView, renderView } from '../helpers/sfc-render.js'
import { launchNeedsAcceptance, isAcceptanceRequiredError, execUi, execBadge, proposerName } from '../../src/views/admin/reqdocs/reqDocExec.js'
import { ACCEPT_EXTS, ACCEPT_VIDEO_EXTS, ACCEPT_MAX_BYTES, ACCEPT_VIDEO_MAX_BYTES, ACCEPT_INPUT, precheckAcceptance, acceptMaxBytes, acceptanceUi } from '../../src/views/admin/reqdocs/reqDocAccept.js'
import { PREVIEW_EXTS, kindOf, badgeOf, ATTACH_EXTS } from '../../src/views/admin/reqdocs/reqDocAttach.js'
import { ACCEPTANCE_EXTS, ACCEPTANCE_VIDEO_EXTS, ACCEPTANCE_MAX_BYTES, ACCEPTANCE_VIDEO_MAX_BYTES } from '../../../backend/src/services/reqdocAcceptance.js'
import { LAUNCH_NEEDS_ACCEPTANCE_MESSAGE } from '../../../backend/src/services/reqdocExec.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const MB = 1024 * 1024

describe('① 纯函数', () => {
  test('launchNeedsAcceptance: 未上线且明确 0 份 → true; 有材料 / 已上线 / 字段缺失 → false', () => {
    assert.equal(launchNeedsAcceptance({ execStatus: 'IN_PROGRESS', acceptanceFileCount: 0 }), true)
    assert.equal(launchNeedsAcceptance({ execStatus: 'NOT_STARTED', acceptanceFileCount: 0 }), true)
    assert.equal(launchNeedsAcceptance({ execStatus: 'IN_PROGRESS', acceptanceFileCount: 2 }), false)
    assert.equal(launchNeedsAcceptance({ execStatus: 'LAUNCHED', acceptanceFileCount: 0 }), false, '存量已上线不拦')
    assert.equal(launchNeedsAcceptance({ execStatus: 'IN_PROGRESS' }), false, '老接口没字段: 交给后端 422')
    assert.equal(launchNeedsAcceptance(), false)
  })

  test('isAcceptanceRequiredError: 只认后端 DOC_ACCEPTANCE_FILE_REQUIRED', () => {
    const e = Object.assign(new Error(LAUNCH_NEEDS_ACCEPTANCE_MESSAGE), { code: 8396, data: { code: 8396, error: 'DOC_ACCEPTANCE_FILE_REQUIRED', details: { hasAcceptanceFile: false } } })
    assert.equal(isAcceptanceRequiredError(e), true)
    assert.equal(isAcceptanceRequiredError(Object.assign(new Error('x'), { data: { error: 'EXEC_NOT_ALLOWED' } })), false)
    assert.equal(isAcceptanceRequiredError(new Error('net')), false)
    assert.equal(isAcceptanceRequiredError(null), false)
  })

  test('验收区白名单 / 上限与后端同口径: 加 mp4 / mov / webm(≤200MB), 文档 / 图片仍 ≤20MB; 辅助附件不加视频', () => {
    assert.deepEqual(ACCEPT_EXTS, ACCEPTANCE_EXTS)
    assert.deepEqual(ACCEPT_VIDEO_EXTS, ACCEPTANCE_VIDEO_EXTS)
    assert.equal(ACCEPT_MAX_BYTES, ACCEPTANCE_MAX_BYTES)
    assert.equal(ACCEPT_VIDEO_MAX_BYTES, ACCEPTANCE_VIDEO_MAX_BYTES)
    assert.match(ACCEPT_INPUT, /\.mp4,\.mov,\.webm$/)
    for (const n of ['录屏.mp4', 'a.MOV', 'b.webm']) {
      assert.equal(precheckAcceptance({ name: n, size: 150 * MB }), null, n)
      assert.equal(acceptMaxBytes(n), 200 * MB)
    }
    const big = precheckAcceptance({ name: '录屏.mp4', size: 200 * MB + 1 })
    assert.deepEqual([big.error, big.key, big.params.max], ['ATTACHMENT_TOO_LARGE', 'reqdocAccept.err_size', '200.0 MB'])
    assert.equal(precheckAcceptance({ name: '签字.pdf', size: 21 * MB }).params.max, '20.0 MB')
    assert.equal(precheckAcceptance({ name: 'a.avi', size: 1 }).key, 'reqdocAccept.err_type')
    assert.ok(!ATTACH_EXTS.includes('mp4'), '辅助附件白名单不变')
  })

  test('视频: 新窗口直接播放(不下载); 列表色块 video / MP4', () => {
    for (const e of ['mp4', 'mov', 'webm']) assert.ok(PREVIEW_EXTS.includes(e), e)
    assert.equal(kindOf('现场.mp4'), 'video')
    assert.equal(badgeOf('现场.webm'), 'WEBM')
  })
})

describe('② 渲染', () => {
  const row = compileView('views/admin/reqdocs/ReqDocExecRow.vue')
  const extra = { 'el-dropdown': true, 'el-dropdown-menu': true, 'el-dropdown-item': true, ArrowDown: true }
  const can = { canManageExec: true, canEditOwner: true }
  const doc = { id: 1, execStatus: 'IN_PROGRESS', acceptanceFileCount: 0, viewer: can }
  const state = more => ({
    busy: '', owners: null, launchDlg: { open: false, day: '' }, fmtTime: () => '', disableFuture: () => false, selfApproved: false,
    loadOwners() {}, pickOwner() {}, openLaunch() {}, launch() {}, unlaunch() {}, emit() {},
    doc, ui: execUi(doc), badge: execBadge(doc), submitter: proposerName(doc), approvedDay: '', needAcceptance: false, ...more
  })

  test('引导条: 默认不出; 拦下后出「还没有验收材料…」+ 去上传 + 关闭; 日期弹窗不打开', async () => {
    const before = await renderView(row, state(), extra)
    assert.doesNotMatch(before, /data-test="rdx-need-acceptance"/)
    assert.match(before, /data-test="rdx-launch"/)
    const html = await renderView(row, state({ needAcceptance: true }), extra)
    assert.match(html, /class="rdx-need" role="alert" data-test="rdx-need-acceptance"/)
    assert.match(html, new RegExp(esc(en.reqdocExec.need_acceptance)))
    assert.match(html, /data-test="rdx-need-go">Upload</)
    assert.match(html, /data-test="rdx-need-close"/)
  })

  test('验收区: 新空态文案; 视频文件色块 k-video', async () => {
    const view = compileView('views/admin/reqdocs/ReqDocAcceptance.vue')
    const d = { id: 1, accepted: false, viewer: { canAccept: true, canUploadAcceptance: true } }
    const base = {
      doc: d, files: [], loading: false, loadError: '', busy: '', progress: 0, picker: null, root: null, flash: false,
      ui: acceptanceUi(d, []), acceptedDay: '', ACCEPT_INPUT, fmtSize: n => `${n} B`, fmtTime: () => '', kindOf, badgeOf,
      openSheet() {}, onPick() {}, open() {}, remove() {}, accept() {}, unaccept() {}, load() {}
    }
    const empty = await renderView(view, base)
    assert.match(empty, new RegExp(esc(en.reqdocAccept.empty.replace(/'/g, '&#39;'))))
    assert.match(empty, /accept="[^"]*\.mp4,\.mov,\.webm"/)
    const files = [{ id: 9, kind: 'ACCEPTANCE', fileName: '现场验收.mp4', sizeBytes: 5, preview: true, canDelete: true }]
    const withVideo = await renderView(view, { ...base, files, ui: acceptanceUi(d, files), flash: true })
    assert.match(withVideo, /class="rdac-badge k-video">MP4</)
    assert.match(withVideo, /class="rdac is-flash"/)
  })
})

describe('③ 接线', () => {
  test('ExecRow: 「标记已上线」先看材料数 → 引导条 + need-acceptance; 后端 422 同样引导; 传上材料后自动收起', () => {
    const src = read('views/admin/reqdocs/ReqDocExecRow.vue')
    assert.match(src, /const emit = defineEmits\(\['changed', 'need-acceptance'\]\)/)
    assert.match(src, /function openLaunch\(\) \{\n  if \(launchNeedsAcceptance\(props\.doc\)\) return guideToAcceptance\(\)/, '拦下时不打开日期弹窗')
    assert.match(src, /function guideToAcceptance\(\) \{\n  needAcceptance\.value = true\n  emit\('need-acceptance'\)/)
    assert.match(src, /if \(isAcceptanceRequiredError\(e\)\) \{\n\s+launchDlg\.open = false\n\s+guideToAcceptance\(\)/)
    assert.match(src, /if \(n > 0 \|\| \(old && old\[0\] !== props\.doc\.id\)\) needAcceptance\.value = false/)
    const guard = src.slice(src.indexOf('function openLaunch'), src.indexOf('async function launch'))
    assert.doesNotMatch(guard, /ElMessage/, '不是只弹 toast')
  })

  test('详情页: need-acceptance → 验收区 focus(滚动 + 高亮 2.4 秒)', () => {
    const src = read('views/admin/reqdocs/RequirementDocDetail.vue')
    assert.match(src, /@need-acceptance="focusAcceptance"/)
    assert.match(src, /<ReqDocAcceptance ref="acceptanceRef"/)
    assert.match(src, /function focusAcceptance\(\) \{\n  acceptanceRef\.value\?\.focus\?\.\(\)/)
    const acc = read('views/admin/reqdocs/ReqDocAcceptance.vue')
    assert.match(acc, /defineExpose\(\{ load, focus \}\)/)
    assert.match(acc, /root\.value\?\.scrollIntoView\?\.\(\{ behavior: 'smooth', block: 'start' \}\)/)
    assert.match(acc, /\.rdac\.is-flash \{/)
    assert.doesNotMatch(acc, /\.rdac-empty:has\(/, '手机上空态文案不再被合并掉')
  })

  test('375: 引导条「去上传」/ 关闭 点按区 44px, 文案独占一行', () => {
    const src = read('views/admin/reqdocs/ReqDocExecRow.vue')
    const m = src.slice(src.indexOf('@media (max-width: 767px)'))
    assert.match(m, /\.rdx-need-text \{ flex-basis: 100%; \}/)
    assert.match(m, /\.rdx-need-go \{ height: 44px;/)
    assert.match(m, /\.rdx-need-x \{ width: 44px; height: 44px; \}/)
  })
})

describe('④ 文案 / 规范页', () => {
  test('中英齐全; 中文对上需求原话', () => {
    for (const k of ['need_acceptance', 'go_acceptance']) assert.ok(zh.reqdocExec[k] && en.reqdocExec[k], k)
    assert.equal(zh.reqdocExec.need_acceptance, '还没有验收材料，请先在下方验收区上传签字件')
    assert.equal(zh.reqdocAccept.empty, '把签好字的验收清单（或验收截图/视频）传上来，作为这份需求文档的验收材料，上传后才能标记上线')
    assert.match(zh.reqdocAccept.err_type, /验收材料只收/)
  })

  test('需求文档规范页写明「标上线前需已上传验收材料」(一句话结论下面单独一行, 不挤占 ≤3 句的结论)', () => {
    const src = read('views/admin/docs/ReqDocSpec.vue')
    const sum = src.slice(src.indexOf('id="rs-summary"'), src.indexOf('id="rs-structure"'))
    assert.match(sum, /data-test="spec-launch-rule">\{\{ \$t\('reqdocSpec\.launch_rule'\) \}\}/)
    assert.ok(zh.reqdocSpec.launch_rule.startsWith('标上线前需已上传验收材料'))
    assert.ok(en.reqdocSpec.launch_rule)
  })
})
