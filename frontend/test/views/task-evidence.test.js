// 0.8.21 功能验收材料(前端)
//   ① 纯函数: 白名单 / 大小预检(图片 10MB、视频 200MB 分开)、超数量、可否重试、列表标签、存量判断、时长、灯箱切换、上传地址
//   ② 与后端同口径: 白名单 / 上限
//   ③ 渲染: 标题计数 + 上传按钮(只给有权的) / 空态 / 存量黄条 / 网格(图片缩略图、视频封面卡带 ▶ + 大小 + 时长) / 删除只给 canDelete / 队列失败逐条原因
//   ④ 接线: 详情弹窗在验收标准后挂验收材料区; 没材料点「验收」先拦; 列表「证据 N」/「待上传验收证据」, 看板小相机; API 两个方法
//   ⑤ 文案中英齐全
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { compileView, renderView } from '../helpers/sfc-render.js'
import {
  IMAGE_MAX_BYTES, VIDEO_MAX_BYTES, PER_TASK_MAX, EVIDENCE_EXTS, EVIDENCE_ACCEPT, precheck, queueFrom, retryable, remaining,
  evidenceBadge, fmtDuration, stepIndex, uploadUrl, kindOfName, runQueue, fmtSize
} from '../../src/components/admin/taskEvidence.js'
import * as backend from '../../../backend/src/services/taskAcceptance.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')
const file = (name, size = 10) => ({ name, size })
const MB = 1024 * 1024

describe('① 纯函数', () => {
  test('precheck: 图片 / 视频放行(大小写不敏感); exe 拒收带文件名; 图片 >10MB、视频 >200MB 拒收', () => {
    for (const n of ['a.png', 'b.JPG', 'c.jpeg', 'd.webp', 'e.gif', 'f.mp4', 'g.MOV', 'h.webm']) assert.equal(precheck(file(n)), null, n)
    const exe = precheck(file('安装包.exe'))
    assert.deepEqual([exe.error, exe.key, exe.params.name, exe.params.ext], ['ACCEPTANCE_FILE_TYPE', 'taskEvidence.err_type', '安装包.exe', ' .exe '])
    assert.equal(precheck(file('a.png', IMAGE_MAX_BYTES)), null, '正好 10MB 可以')
    const big = precheck(file('大图.png', 12 * MB))
    assert.deepEqual([big.error, big.key, big.params.size, big.params.max], ['ACCEPTANCE_FILE_TOO_LARGE', 'taskEvidence.err_size_image', '12.0 MB', '10.0 MB'])
    assert.equal(precheck(file('录屏.mp4', 150 * MB)), null, '150MB 视频可以')
    assert.equal(precheck(file('录屏.mp4', VIDEO_MAX_BYTES + 1)).key, 'taskEvidence.err_size_video')
    assert.deepEqual(['a.png', 'b.mov', 'c.pdf'].map(kindOfName), ['IMAGE', 'VIDEO', null])
  })

  test('queueFrom: 预检不过的直接失败; 超出还能传的个数的标「满了」; remaining 按 30 算', () => {
    const q = queueFrom([file('a.png'), file('x.exe'), file('b.mp4'), file('c.jpg')], 2)
    assert.deepEqual(q.map(i => [i.status, i.errorCode]), [['pending', null], ['error', 'ACCEPTANCE_FILE_TYPE'], ['pending', null], ['error', 'TOO_MANY_FILES']])
    assert.deepEqual(q.map(i => i.kind), ['IMAGE', null, 'VIDEO', 'IMAGE'])
    assert.equal(remaining(29, 0), 1)
    assert.equal(remaining(28, 5), 0)
    assert.equal(remaining(0), PER_TASK_MAX)
  })

  test('retryable: 类型 / 大小 / 重复 / 满了 / 无权 重试没用; 断网 / 500 可重试', () => {
    for (const c of ['ACCEPTANCE_FILE_TYPE', 'ACCEPTANCE_FILE_TOO_LARGE', 'ACCEPTANCE_FILE_DUPLICATE', 'TOO_MANY_FILES', 'FORBIDDEN']) assert.equal(retryable({ status: 'error', errorCode: c }), false, c)
    assert.equal(retryable({ status: 'error', errorCode: 'NETWORK' }), true)
    assert.equal(retryable({ status: 'error', errorCode: null }), true)
    assert.equal(retryable({ status: 'done' }), false)
  })

  test('runQueue: 一个文件一个请求, 顺序传; 409 重复落到失败态带后端原因', async () => {
    const items = queueFrom([file('a.png'), file('b.png'), file('c.mp4')], 30)
    const order = []
    const upload = async (taskId, f, { onProgress }) => {
      order.push([taskId, f.name])
      onProgress(60)
      if (f.name === 'b.png') throw Object.assign(new Error('「b.png」和已有验收材料「a.png」是同一个文件'), { error: 'ACCEPTANCE_FILE_DUPLICATE', status: 409 })
      return { list: [{ id: order.length }] }
    }
    const r = await runQueue('42', items, { upload })
    assert.deepEqual(order, [['42', 'a.png'], ['42', 'b.png'], ['42', 'c.mp4']])
    assert.deepEqual(r, { ok: 2, failed: 1 })
    assert.deepEqual(items.map(i => i.status), ['done', 'error', 'done'])
    assert.match(items[1].errorText, /同一个文件/)
    assert.equal(retryable(items[1]), false)
    assert.equal(uploadUrl(42), '/api/fde/tasks/42/acceptance-files')
  })

  test('列表标签(0.8.22 起材料可选: 没材料不打任何催办标签) / 时长 / 灯箱切换', () => {
    assert.deepEqual(evidenceBadge({ status: 'IN_PROGRESS', acceptanceFileCount: 3 }), { type: 'count', n: 3 })
    assert.equal(evidenceBadge({ status: 'DONE', acceptanceFileCount: 0 }), null, 'DONE 0 材料不再显示「待上传验收证据」')
    assert.equal(evidenceBadge({ status: 'DONE' }), null, '老接口没字段按 0 算')
    assert.equal(evidenceBadge({ status: 'VERIFIED', acceptanceFileCount: 0 }), null)
    assert.equal(evidenceBadge({ status: 'TODO', acceptanceFileCount: 0 }), null)
    assert.deepEqual([fmtDuration(0), fmtDuration(NaN), fmtDuration(Infinity), fmtDuration(65.4), fmtDuration(3725)], ['', '', '', '1:05', '1:02:05'])
    assert.deepEqual([stepIndex(0, 3, -1), stepIndex(2, 3, 1), stepIndex(1, 3, 1), stepIndex(0, 0, 1)], [2, 0, 2, 0])
    assert.equal(EVIDENCE_ACCEPT, 'image/*,video/*')
  })
})

describe('② 与后端同口径', () => {
  test('白名单 / 单个上限 / 每个功能上限一致', () => {
    assert.deepEqual([...EVIDENCE_EXTS].sort(), [...backend.EVIDENCE_EXTS].sort())
    assert.equal(IMAGE_MAX_BYTES, backend.IMAGE_MAX_BYTES)
    assert.equal(VIDEO_MAX_BYTES, backend.VIDEO_MAX_BYTES)
    assert.equal(PER_TASK_MAX, backend.PER_TASK_MAX)
  })
})

describe('③ 渲染', () => {
  const view = compileView('components/admin/TaskEvidence.vue')
  const base = {
    list: [], canUpload: true, loading: false, loadError: '', queue: [], busyId: '', inputRef: null, durations: {},
    lightbox: { open: false, index: 0 }, player: { open: false, item: null }, images: [], currentImage: null,
    slots: 30, EVIDENCE_ACCEPT, PER_TASK_MAX, fmtSize, retryable,
    srcOf: f => f.url, fmtTime: () => '2026-12-27 10:00', errorOf: it => (it.errorKey ? `[${it.errorKey}]` : it.errorText),
    load() {}, onMeta() {}, pickClick() {}, onPick() {}, onRetry() {}, dropQueued() {}, open() {}, step() {}, remove() {}
  }
  const IMG = { id: 1, kind: 'IMAGE', fileName: '登录页.png', sizeBytes: 2048, url: '/api/fde/acceptance-files/1?ticket=t', canDelete: true, uploadedByName: '林晓' }
  const VID = { id: 2, kind: 'VIDEO', fileName: '录屏.mp4', sizeBytes: 5 * MB, url: '/api/fde/acceptance-files/2?ticket=t', canDelete: false }

  test('空态: 标题「验收材料（0）」+ 上传按钮 + 中性空态「可选：…」; 文件框多选 image/*,video/*', async () => {
    const html = await renderView(view, base)
    assert.match(html, new RegExp(en.taskEvidence.title.replace('{n}', '0').replace(/[()]/g, '\\$&')))
    assert.match(html, /data-test="tev-upload"/)
    assert.match(html, /data-test="tev-empty"/)
    assert.match(html, /accept="image\/\*,video\/\*"/)
    assert.match(html, /multiple/)
    assert.match(html, new RegExp(en.taskEvidence.empty))
    assert.equal(zh.taskEvidence.empty, '可选：上传截图或视频留作验收证据')
    assert.equal(en.taskEvidence.empty, 'Optional: upload screenshots or videos to keep as acceptance evidence')
    for (const v of [zh.taskEvidence.empty, en.taskEvidence.empty]) assert.doesNotMatch(v, /请上传|验收通过前|before marking|required/i, '不能显得是待办阻塞')
    assert.equal(zh.taskEvidence.title, '验收材料（{n}）')
  })

  test('没上传权限: 没有上传按钮和提示', async () => {
    const html = await renderView(view, { ...base, canUpload: false })
    assert.doesNotMatch(html, /data-test="tev-upload"/)
    assert.doesNotMatch(html, /tev-hint/)
  })

  test('0.8.22 已验收 0 材料: 不再出「历史验收」黄条, 同样是中性空态', async () => {
    const html = await renderView(view, base)
    assert.doesNotMatch(html, /tev-legacy/)
    assert.match(html, /data-test="tev-empty"/)
    const src = read('components/admin/TaskEvidence.vue')
    assert.doesNotMatch(src, /legacy|taskStatus/)
    assert.equal(zh.taskEvidence.legacy, undefined)
  })

  test('网格: 图片缩略图; 视频封面卡带 ▶ + 大小 + 时长; 删除只给 canDelete', async () => {
    const html = await renderView(view, { ...base, list: [IMG, VID], durations: { 2: '1:05' } })
    assert.match(html, /验收材料|Acceptance evidence \(2\)/)
    assert.equal((html.match(/data-test="tev-item"/g) || []).length, 2)
    assert.match(html, /<img src="\/api\/fde\/acceptance-files\/1\?ticket=t"/)
    assert.match(html, /<video src="\/api\/fde\/acceptance-files\/2\?ticket=t#t=0\.1" preload="metadata" muted/)
    assert.match(html, /data-test="tev-play"/)
    assert.match(html, /5\.0 MB(<!--\[-->)? · 1:05/)
    assert.match(html, /2\.0 KB/)
    assert.equal((html.match(/data-test="tev-delete"/g) || []).length, 1)
    assert.doesNotMatch(html, /data-test="tev-empty"/)
  })

  test('上传队列: 进度条 / 类型 / 大小 / 重复逐条原因; 只有可重试的有「重试」', async () => {
    const queue = [
      { uid: 'a', name: 'up.png', size: 10, status: 'uploading', progress: 40 },
      { uid: 'b', name: 'x.exe', size: 10, status: 'error', errorCode: 'ACCEPTANCE_FILE_TYPE', errorKey: 'taskEvidence.err_type' },
      { uid: 'c', name: 'big.png', size: 10, status: 'error', errorCode: 'ACCEPTANCE_FILE_TOO_LARGE', errorKey: 'taskEvidence.err_size_image' },
      { uid: 'd', name: 'dup.png', size: 10, status: 'error', errorCode: 'ACCEPTANCE_FILE_DUPLICATE', errorText: '「dup.png」和已有验收材料「a.png」是同一个文件' },
      { uid: 'e', name: 'net.png', size: 10, status: 'error', errorCode: 'NETWORK', errorKey: 'reqdocAttach.err_network' }
    ]
    const html = await renderView(view, { ...base, queue })
    assert.match(html, /data-test="tev-progress"/)
    assert.equal((html.match(/data-test="tev-q-error"/g) || []).length, 4)
    assert.match(html, /\[taskEvidence\.err_type\]/)
    assert.match(html, /\[taskEvidence\.err_size_image\]/)
    assert.match(html, /是同一个文件/)
    assert.equal((html.match(/data-test="tev-retry"/g) || []).length, 1, '只有断网那条能重试')
  })

  test('灯箱 / 播放器: 图片计数 + 左右切换; 视频 <video controls>', async () => {
    const html = await renderView(view, {
      ...base, list: [IMG, { ...IMG, id: 3 }], images: [IMG, { ...IMG, id: 3 }], currentImage: IMG, lightbox: { open: true, index: 0 }, player: { open: true, item: VID }
    })
    assert.match(html, /data-test="tev-lb-img"/)
    assert.match(html, /data-test="tev-lb-prev"/)
    assert.match(html, /data-test="tev-lb-next"/)
    assert.match(html, /1 of 2/)
    assert.match(html, /<video src="\/api\/fde\/acceptance-files\/2\?ticket=t" controls autoplay playsinline class="tev-video"/)
  })

  test('375: 网格自动换行、视频 / 大图不超宽、删除点按区 44px', () => {
    const src = read('components/admin/TaskEvidence.vue')
    assert.match(src, /grid-template-columns: repeat\(auto-fill, minmax\(96px, 1fr\)\)/)
    assert.match(src, /\.tev-video \{[^}]*width: 100%/)
    assert.match(src, /\.tev-lb-img \{[^}]*max-width: 100%/)
    assert.match(src, /@media \(max-width: 767px\)[\s\S]*\.tev-del \{ width: 44px; height: 44px; \}/)
  })
})

describe('④ 接线', () => {
  test('详情弹窗: 验收标准后面挂验收材料区, 描述之前; 0.8.22 没材料点「验收」不再拦', () => {
    const src = read('components/admin/TaskDetailDialog.vue')
    assert.match(src, /import TaskEvidence from '@\/components\/admin\/TaskEvidence\.vue'/)
    const ac = src.indexOf('data-test="task-ac"')
    const ev = src.indexOf('<TaskEvidence')
    const desc = src.indexOf('v-if="task.description"')
    assert.ok(ac > 0 && ac < ev && ev < desc, '验收标准 → 验收材料 → 描述')
    assert.match(src, /<TaskEvidence :key="task\.id" :task-id="task\.id" @changed="onEvidenceChanged" \/>/)
    assert.doesNotMatch(src, /acceptanceFileCount > 0\)/, '标验收前不看材料数')
    assert.doesNotMatch(src, /required_before_verify/)
    compileView('components/admin/TaskDetailDialog.vue')
  })

  test('任务列表: 「证据 N」照旧; 不再有「待上传验收证据」; 看板小相机; 卡片上「验收」不看材料数', () => {
    const src = read('views/admin/Tasks.vue')
    assert.match(src, /data-test="row-evidence"/)
    assert.doesNotMatch(src, /row-evidence-pending|ev-pending|list_pending/)
    assert.match(src, /data-test="card-evidence"/)
    for (const f of ['views/admin/Tasks.vue', 'views/admin/AdminProjectDetail.vue']) {
      assert.doesNotMatch(read(f), /acceptanceFileCount > 0\)\) \{/, `${f} 标验收不拦`)
      assert.doesNotMatch(read(f), /required_before_verify/)
    }
    compileView('views/admin/Tasks.vue')
  })

  test('任务列表文案: 有材料「Evidence 3 / 证据 3」; 「待上传验收证据」文案已删', () => {
    assert.ok(read('views/admin/Tasks.vue').includes(`$t('taskEvidence.list_badge', { n: evidenceBadge(row).n })`))
    assert.equal(en.taskEvidence.list_badge.replace('{n}', 3), 'Evidence 3')
    assert.equal(zh.taskEvidence.list_badge, '证据 {n}')
    assert.equal(zh.taskEvidence.list_pending, undefined)
  })

  test('API: 列表 / 删除', () => {
    const src = read('api/index.js')
    assert.match(src, /acceptanceFiles: \(id\) => request\(`\/api\/fde\/tasks\/\$\{id\}\/acceptance-files`\)/)
    assert.match(src, /removeAcceptanceFile: \(aid\) => request\(`\/api\/fde\/acceptance-files\/\$\{aid\}`, \{ method: 'DELETE' \}\)/)
  })
})

describe('⑤ 文案', () => {
  test('taskEvidence 中英 key 一致, 无空值; 0.8.22 拦截文案已删(前后端都不拦)', () => {
    assert.deepEqual(Object.keys(zh.taskEvidence).sort(), Object.keys(en.taskEvidence).sort())
    for (const [k, v] of Object.entries({ ...zh.taskEvidence, ...en.taskEvidence })) assert.ok(String(v).trim(), k)
    assert.equal(zh.taskEvidence.required_before_verify, undefined)
    assert.equal(backend.EVIDENCE_REQUIRED_MESSAGE, undefined)
    assert.match(zh.taskEvidence.delete_confirm, /删除后不可恢复/)
  })
})
