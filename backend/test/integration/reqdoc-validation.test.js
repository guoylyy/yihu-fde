// 0.8.0 需求文档校验(服务端为准): 上传预检 POST /validate、新建时二次校验、提交评审时再校验、规则清单、模板下载、严格模式
// 六种文档: ① 六列表格(0.8.1 含交互要求) → 通过 ② 只有图片 → REQDOC_EMPTY ③ 散文 → REQDOC_NO_FUNCTIONS(标题清单 + 跳过原因 + 三条建议)
//           ④ 两列表格 → 通过 + 三条建议(0.8.1 多了 W_NO_INTERACTION) ⑤ 同名 → REQDOC_DUPLICATE_TITLE(带已有文档链接) ⑥ 11MB → REQDOC_FILE_TOO_LARGE
// 严格模式是全局开关: 本文件自己起一个后端进程去开它(设置按进程缓存), 共用的测试后端不受影响, 别的文件不会被误拦。
// 造数一律 B080 前缀; 自建项目 / 账号, after 里全删
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import prisma from '../../src/lib/prisma.js'
import { UPLOAD_DIR } from '../../src/lib/storage.js'
import { api, createTestUser, uniqName, BASE, TIMELINE } from './helpers.js'
import { makeDocx } from '../helpers/reqdoc-fixtures.js'

const R = '/api/fde/requirement-docs'
const BACKEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

const FIVE = t => `# ${t}

## 一、背景
现场靠手抄。

## 四、功能清单

| 编号 | 功能名称 | 说明 | 交互要求 | 验收标准 | 优先级 |
|---|---|---|---|---|---|
| F-01 | 装箱日报汇总 | 汇总各工段箱数 | 主管点「汇总」选区间，表格刷新 | 合计与明细一致 | P0 |
| F-02 | 箱号扫码录入 | 手持终端扫码 | 工人扫码，列表顶部出现新行 | 1 秒内入库 | P0 |
| F-03 | 异常上报 | 拍照上报 | 点「上报」弹窗拍照，提交成功提示 | 主管 5 分钟内收到 | P1 |
`
const PROSE = t => `# ${t}

## 一、背景
现场靠手抄，主管每天晚上汇总。

## 二、我们想要的
希望能做一个日报汇总，还要能扫码录入，最好还能导出 Excel。

## 三、非功能需求

| 功能 | 要求 |
|---|---|
| 性能 | 1 秒内响应 |
`
const TWO_COL = t => `# ${t}

## 功能

| 功能名称 | 说明 |
|---|---|
| 日报汇总 | 按日期汇总 |
| 扫码录入 | 手持终端 |
| 日报导出 | 导出 Excel |
`

async function postForm(base, token, url, fields, file) {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v))
  if (file) fd.append('file', new Blob([file.buffer]), file.name)
  const r = await fetch(`${base}${url}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd })
  const d = await r.json()
  return { status: r.status, code: d.code, error: d.error, message: d.message, data: d.data, details: d.details }
}
const md = (s, name) => ({ buffer: Buffer.from(s), name })

describe('0.8.0 需求文档校验', () => {
  let PM, BOSS, P
  const form = (url, fields, file, who = PM) => postForm(BASE, who.token, url, fields, file)

  before(async () => {
    ;[PM, BOSS] = await Promise.all([
      createTestUser('MANAGER', { name: uniqName('B080经理') }),
      createTestUser('ADMIN', { name: uniqName('B080老板') })
    ])
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    P = await prisma.project.create({
      data: { code: `B080-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('B080 校验项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
  })

  after(async () => {
    if (P) {
      const docs = await prisma.requirementDoc.findMany({ where: { projectId: P.id }, select: { id: true, originalFile: true } })
      const ids = docs.map(d => d.id)
      await prisma.auditLog.deleteMany({ where: { resourceType: 'requirement_doc', resourceId: { in: ids } } })
      await prisma.task.deleteMany({ where: { projectId: P.id } })
      await prisma.docApproval.deleteMany({ where: { docId: { in: ids } } })
      await prisma.requirementDoc.deleteMany({ where: { id: { in: ids } } })
      for (const d of docs) if (d.originalFile) fs.rmSync(path.resolve(UPLOAD_DIR, d.originalFile), { force: true })
      await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    }
    for (const u of [PM, BOSS].filter(Boolean)) await u.cleanup()
  })

  test('预检 POST /validate: 六种文档各自的结论与反馈原文(一律 200, 不建文档)', async () => {
    const before = await prisma.requirementDoc.count({ where: { projectId: P.id } })
    // ① 正常五列
    const ok = await form(`${R}/validate`, { projectId: P.id }, md(FIVE('B080 正常五列'), 'ok.md'))
    assert.equal(ok.status, 200, ok.message)
    assert.equal(ok.data.verdict, 'PASS')
    assert.equal(ok.data.summary, '已识别 3 个功能，来自「## 四、功能清单」')
    assert.equal(ok.data.title, 'B080 正常五列')
    assert.equal(ok.data.docType, 'MD')
    assert.equal(ok.data.fileName, 'ok.md')
    // ② 只有图片(docx 里的图片转换后不留文字)
    const imgDocx = await makeDocx([{ h1: 'B080 只有截图' }])
    const empty = await form(`${R}/validate`, { projectId: P.id }, { buffer: imgDocx, name: 'shots.docx' })
    assert.equal(empty.data.verdict, 'REJECT')
    assert.equal(empty.data.blocking[0].code, 'REQDOC_EMPTY')
    assert.equal(empty.data.blocking[0].suggestions.length, 3)
    // ③ 散文: 标题清单 + 跳过原因 + 三条建议
    const prose = await form(`${R}/validate`, {}, md(PROSE('B080 散文'), 'prose.md'))
    const b = prose.data.blocking[0]
    assert.equal(b.code, 'REQDOC_NO_FUNCTIONS')
    assert.deepEqual(b.data.headings, ['# B080 散文', '## 一、背景', '## 二、我们想要的', '## 三、非功能需求'])
    assert.deepEqual(b.data.skippedHeadings.map(h => h.reason), ['DOC_TITLE', 'EXCLUDED', 'NOT_MATCHED', 'EXCLUDED'])
    assert.equal(b.suggestions.length, 3)
    // ④ 两列表格: 通过 + 两条建议
    const two = await form(`${R}/validate`, { projectId: P.id }, md(TWO_COL('B080 两列'), 'two.md'))
    assert.equal(two.data.verdict, 'WARN')
    assert.deepEqual(two.data.warnings.map(w => w.code), ['W_NO_INTERACTION', 'W_NO_ACCEPTANCE', 'W_NO_ITEM_NO'])
    // ⑥ 11MB / 类型不对: 预检同样 200 + REJECT
    const big = await form(`${R}/validate`, {}, md('x'.repeat(11 * 1024 * 1024), 'big.md'))
    assert.equal(big.status, 200)
    assert.equal(big.data.blocking[0].code, 'REQDOC_FILE_TOO_LARGE')
    assert.match(big.data.blocking[0].message, /超过 10 MB 上限/)
    const txt = await form(`${R}/validate`, {}, md('x', 'a.txt'))
    assert.equal(txt.data.blocking[0].code, 'REQDOC_FILE_TYPE')
    // JSON(在线写)也能预检
    const j = await api(PM.token).post(`${R}/validate`, { contentMd: TWO_COL('B080 在线写') })
    assert.equal(j.data.verdict, 'WARN')
    assert.equal(j.data.title, 'B080 在线写')
    assert.equal(await prisma.requirementDoc.count({ where: { projectId: P.id } }), before, '预检不建文档')
  })

  test('新建 POST /: 服务端按收到的文件二次校验, 不合格 422 + code 分细 + details 带完整反馈; 合格的带 validation', async () => {
    const ok = await form(R, { ...TIMELINE, projectId: P.id }, md(FIVE('B080 正常五列'), 'ok.md'))
    assert.equal(ok.status, 200, ok.message)
    assert.equal(ok.data.validation.verdict, 'PASS')
    const two = await form(R, { ...TIMELINE, projectId: P.id }, md(TWO_COL('B080 两列'), 'two.md'))
    assert.equal(two.status, 200, '有建议仍可提交')
    assert.equal(two.data.validation.warnings.length, 3)

    const cases = [
      [md('# B080 空\n\n![](a.png)\n', 'empty.md'), 'REQDOC_EMPTY', 8322],
      [md(PROSE('B080 散文'), 'prose.md'), 'REQDOC_NO_FUNCTIONS', 8323],
      [md('x'.repeat(11 * 1024 * 1024), 'big.md'), 'REQDOC_FILE_TOO_LARGE', 8321],
      [md('x', 'a.wps'), 'REQDOC_FILE_TYPE', 8320]
    ]
    for (const [file, error, code] of cases) {
      const r = await form(R, { ...TIMELINE, projectId: P.id }, file)
      assert.equal(r.status, 422, `${file.name}: ${r.message}`)
      assert.equal(r.error, error)
      assert.equal(r.code, code)
      assert.equal(r.details.verdict, 'REJECT')
      assert.equal(r.details.blocking[0].code, error)
      assert.equal(r.details.blocking[0].suggestions.length, 3)
      assert.equal(r.details.specUrl, '/admin/docs/reqdoc-spec')
    }
    const prose = await form(R, { ...TIMELINE, projectId: P.id }, md(PROSE('B080 散文'), 'prose.md'))
    assert.match(prose.message, /没有找到能拆成功能的表格或列表（文档里有 4 个标题、1 张表格）/)
    assert.equal(prose.details.blocking[0].data.skippedHeadings.length, 4)
    assert.equal(await prisma.requirementDoc.count({ where: { projectId: P.id, title: { startsWith: 'B080 散文' } } }), 0, '拒绝的不建文档')

    // ⑤ 同名同版本: 预检和新建都拒绝, 给已有文档链接; 在线写(JSON)新建同样拦同名
    const dupCheck = await form(`${R}/validate`, { projectId: P.id }, md(FIVE('B080 正常五列'), 'again.md'))
    assert.equal(dupCheck.data.verdict, 'REJECT')
    const dup = dupCheck.data.blocking.find(x => x.code === 'REQDOC_DUPLICATE_TITLE')
    assert.equal(dup.data.url, `/admin/requirement-docs/${ok.data.id}`)
    assert.equal(dup.data.docNo, ok.data.docNo)
    const dupCreate = await form(R, { ...TIMELINE, projectId: P.id }, md(FIVE('B080 正常五列'), 'again.md'))
    assert.equal(dupCreate.status, 422)
    assert.equal(dupCreate.error, 'REQDOC_DUPLICATE_TITLE')
    assert.equal(dupCreate.code, 8324)
    assert.match(dupCreate.message, /本项目已有同名文档「B080 正常五列」（RD-\d{4} v1，草稿）/)
    const dupJson = await api(PM.token).post(R, { ...TIMELINE, projectId: String(P.id), title: 'B080 正常五列', contentMd: '# x' })
    assert.equal(dupJson.status, 422)
    assert.equal(dupJson.raw.error, 'REQDOC_DUPLICATE_TITLE')
    // 另起标题就能建; 删掉的同名文档不算
    const renamed = await form(R, { ...TIMELINE, projectId: P.id, title: 'B080 正常五列（二期）' }, md(FIVE('B080 正常五列'), 'again.md'))
    assert.equal(renamed.status, 200, renamed.message)
    assert.equal((await api(PM.token).del(`${R}/${renamed.data.id}`)).status, 200)
    assert.equal((await form(R, { ...TIMELINE, projectId: P.id, title: 'B080 正常五列（二期）' }, md(FIVE('x'), 'x.md'))).status, 200)
  })

  test('提交评审时再校验: 上传后把内容换成散文 → GET /:id/validation 红, 提交 422, 状态仍是草稿; 改回来就能提交', async () => {
    const c = await form(R, { ...TIMELINE, projectId: P.id }, md(FIVE('B080 二次校验'), 'second.md'))
    assert.equal(c.status, 200, c.message)
    const id = c.data.id
    assert.equal((await api(PM.token).get(`${R}/${id}/validation`)).data.verdict, 'PASS')
    assert.equal((await api(PM.token).put(`${R}/${id}`, { contentMd: PROSE('B080 二次校验') })).status, 200)
    const v = await api(PM.token).get(`${R}/${id}/validation`)
    assert.equal(v.data.verdict, 'REJECT')
    assert.equal(v.data.blocking[0].code, 'REQDOC_NO_FUNCTIONS')
    const s = await api(PM.token).post(`${R}/${id}/submit`)
    assert.equal(s.status, 422)
    assert.equal(s.raw.error, 'REQDOC_NO_FUNCTIONS')
    assert.equal(s.raw.details.blocking[0].suggestions.length, 3)
    assert.equal((await api(PM.token).get(`${R}/${id}`)).data.status, 'DRAFT', '被拦下的提交不改状态')
    assert.equal(await prisma.docApproval.count({ where: { docId: BigInt(id) } }), 0, '不留审批轨迹')
    assert.equal((await api(PM.token).put(`${R}/${id}`, { contentMd: FIVE('B080 二次校验') })).status, 200)
    assert.equal((await api(PM.token).post(`${R}/${id}/submit`)).status, 200)
    // 状态不对仍先报 STATE_INVALID(不被校验抢先)
    assert.equal((await api(PM.token).post(`${R}/${id}/submit`)).raw.error, 'STATE_INVALID')
  })

  test('extract 带同一套 validation(warnings[] / blocking[]); 规则清单接口; 模板能下载且本身合格', async () => {
    const c = await form(R, { ...TIMELINE, projectId: P.id }, md(TWO_COL('B080 抽取'), 'ex.md'))
    const ex = await api(PM.token).post(`${R}/${c.data.id}/extract`)
    assert.equal(ex.status, 200, ex.message)
    assert.equal(ex.data.validation.verdict, 'WARN')
    assert.deepEqual(ex.data.validation.blocking, [])
    assert.deepEqual(ex.data.validation.warnings.map(w => w.code), ['W_NO_INTERACTION', 'W_NO_ACCEPTANCE', 'W_NO_ITEM_NO'])

    const rules = await api(PM.token).get(`${R}/validation-rules`)
    assert.equal(rules.status, 200)
    assert.equal(rules.data.rules.length, 10)
    assert.equal(rules.data.strict, false)
    assert.equal(rules.data.maxBytes, 10 * 1024 * 1024)
    assert.equal(rules.data.templateUrl, '/docs/templates/reqdoc-template.md')

    const t = await fetch(`${BASE}/docs/templates/reqdoc-template.md`)
    assert.equal(t.status, 200)
    assert.match(t.headers.get('content-disposition'), /attachment; filename="reqdoc-template\.md"/)
    assert.match(t.headers.get('content-type'), /markdown/)
    const body = await t.text()
    const v = await form(`${R}/validate`, {}, md(body, 'reqdoc-template.md'))
    assert.equal(v.data.verdict, 'PASS', '模板本身就是一份合格的需求文档')
    assert.equal(v.data.parse.total, 4)
    assert.equal((await fetch(`${BASE}/docs/templates/nope.md`)).status, 404)
  })
})

// ---------------- 严格模式: 独立后端进程 ----------------
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)) })
  })
}

describe('0.8.0 严格模式(独立后端进程, 不影响共用测试后端)', () => {
  const KEY = 'sys.reqdoc.strictValidation'
  let child, base, PM, BOSS, P

  before(async () => {
    const port = await freePort()
    base = `http://127.0.0.1:${port}`
    child = spawn(process.execPath, ['src/index.js'], {
      cwd: BACKEND_DIR,
      env: { ...process.env, PORT: String(port), ENABLE_CRON: 'false', RATELIMIT_RELAX: 'true', DEV_LOGIN: 'true', FDE_LLM_STUB: '1' },
      stdio: 'ignore'
    })
    const deadline = Date.now() + 60000
    for (;;) {
      try { if ((await fetch(`${base}/health`)).ok) break } catch { /* 还没 listen */ }
      if (Date.now() > deadline || child.exitCode !== null) throw new Error('严格模式用的后端没起来')
      await new Promise(r => setTimeout(r, 200))
    }
    ;[PM, BOSS] = await Promise.all([
      createTestUser('MANAGER', { name: uniqName('B080严格经理') }),
      createTestUser('ADMIN', { name: uniqName('B080严格老板') })
    ])
    const customer = await prisma.customer.findFirst({ where: { deletedAt: null }, orderBy: { id: 'asc' } })
    P = await prisma.project.create({
      data: { code: `B080S-${process.pid}-${Date.now()}`.slice(0, 50), name: uniqName('B080 严格项目'), customerId: customer.id, status: 'IN_PROGRESS', managerId: BigInt(PM.id), createdBy: BigInt(PM.id) }
    })
  })

  after(async () => {
    await prisma.appSetting.deleteMany({ where: { key: KEY } })
    if (child && child.exitCode === null) {
      await new Promise(resolve => { child.once('exit', resolve); child.kill('SIGTERM'); setTimeout(() => { child.kill('SIGKILL'); resolve() }, 5000) })
    }
    if (P) {
      const ids = (await prisma.requirementDoc.findMany({ where: { projectId: P.id }, select: { id: true } })).map(d => d.id)
      await prisma.auditLog.deleteMany({ where: { resourceType: 'requirement_doc', resourceId: { in: ids } } })
      await prisma.docApproval.deleteMany({ where: { docId: { in: ids } } })
      await prisma.requirementDoc.deleteMany({ where: { id: { in: ids } } })
      await prisma.project.delete({ where: { id: P.id } }).catch(() => {})
    }
    await prisma.auditLog.deleteMany({ where: { resourceType: 'appSetting', userId: BOSS ? BigInt(BOSS.id) : -1n } }).catch(() => {})
    for (const u of [PM, BOSS].filter(Boolean)) await u.cleanup()
  })

  const call = async (who, method, url, body) => {
    const r = await fetch(`${base}${url}`, { method, headers: { Authorization: `Bearer ${who.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    const d = await r.json()
    return { status: r.status, ...d }
  }

  test('开严格校验 → ④ 两列表格的上传 / 提交被拦(REQDOC_STRICT); 关掉恢复; 只有 ADMIN 能开', async () => {
    const setStrict = v => call(BOSS, 'PUT', '/api/fde/system-settings', { values: { 'reqdoc.strictValidation': v } })
    assert.equal((await call(PM, 'PUT', '/api/fde/system-settings', { values: { 'reqdoc.strictValidation': true } })).status, 403, '非 ADMIN 不能开')

    // 默认关: 先建一份两列表格的草稿(稍后用来验证「提交」也被拦)
    const draft = await postForm(base, PM.token, R, { ...TIMELINE, projectId: P.id }, md(TWO_COL('B080 严格草稿'), 'draft.md'))
    assert.equal(draft.status, 200, draft.message)

    const on = await setStrict(true)
    assert.equal(on.status, 200, on.message)
    assert.equal(on.data.settings.find(s => s.key === 'reqdoc.strictValidation').value, true)
    assert.equal((await call(PM, 'GET', `${R}/validation-rules`)).data.strict, true)
    // 共用测试后端不受影响(设置按进程缓存)
    assert.equal((await api(PM.token).get(`${R}/validation-rules`)).data.strict, false)

    const pre = await postForm(base, PM.token, `${R}/validate`, { projectId: P.id }, md(TWO_COL('B080 严格两列'), 'two.md'))
    assert.equal(pre.data.verdict, 'REJECT')
    assert.equal(pre.data.strict, true)
    assert.deepEqual(pre.data.blocking, [])
    assert.equal(pre.data.warnings.length, 3)
    assert.match(pre.data.summary, /严格校验已开启/)
    const blocked = await postForm(base, PM.token, R, { ...TIMELINE, projectId: P.id }, md(TWO_COL('B080 严格两列'), 'two.md'))
    assert.equal(blocked.status, 422)
    assert.equal(blocked.error, 'REQDOC_STRICT')
    assert.equal(blocked.code, 8325)
    const sub = await call(PM, 'POST', `${R}/${draft.data.id}/submit`)
    assert.equal(sub.status, 422)
    assert.equal(sub.error, 'REQDOC_STRICT')
    // 合格的五列不受影响
    assert.equal((await postForm(base, PM.token, R, { ...TIMELINE, projectId: P.id }, md(FIVE('B080 严格五列'), 'five.md'))).status, 200)

    const off = await setStrict(null)
    assert.equal(off.data.settings.find(s => s.key === 'reqdoc.strictValidation').value, false)
    assert.equal(await prisma.appSetting.count({ where: { key: KEY } }), 0, '关掉 = 删行恢复默认')
    const again = await postForm(base, PM.token, R, { ...TIMELINE, projectId: P.id }, md(TWO_COL('B080 严格两列'), 'two.md'))
    assert.equal(again.status, 200, again.message)
    assert.equal((await call(PM, 'POST', `${R}/${draft.data.id}/submit`)).status, 200)
  })
})
