// 0.8.0 文档中心《需求文档规范》+ 上传引导 + 不合格文档明确拒绝(前端)
//   ① reqDocCheck.js: 本地快拦(类型 / 10MB)、422 → 结果、三档、上传 / 在线写的按钮禁用口径
//   ② 结果面板 SSR: 绿 / 黄 / 红(code、标题清单 + 跳过原因、三条建议、同名链接、规范链接)
//   ③ 规范页内容: 4 个反例真的会被后端判成对应 code; 等价写法的列表示例真的解析得出; Skill 含五列; 兜底规则 = 后端规则
//   ④ 接线: 路由 / 侧栏文档中心 / 文档中心卡片 / 上传弹窗「看规范」新窗口 / 详情提交按钮 / 系统设置严格校验开关 / 中英文案
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { parse } from '@vue/compiler-sfc'
import { compileView, renderView } from '../helpers/sfc-render.js'
import {
  localFileCheck, checkFromError, checkTone, rejectCode, blocksCreate, passText, suggestionsOf, messageOf,
  SPEC_PATH, TEMPLATE_URL, MAX_BYTES, BLOCK_CODES, WARN_CODES
} from '../../src/views/admin/reqdocs/reqDocCheck.js'
import {
  SPEC_SUMMARY, SPEC_SKELETON, SPEC_BAD_EXAMPLES, SPEC_ALTERNATIVES, SPEC_SKILL, FALLBACK_RULES, SPEC_SECTIONS
} from '../../src/views/admin/docs/reqDocSpecContent.js'
import { FEATURED_DOCS, DEFAULT_SLUG, findDoc } from '../../src/docs/manifest.js'
// 后端规则是唯一口径: 直接拿后端的纯函数核对前端写的示例 / 兜底清单
import { RULES, SUGGESTIONS, contentChecks, decide } from '../../../backend/src/services/reqdocValidation.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const zh = load('zh-CN.json')
const en = load('en.json')
const pick = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj)
const fill = (s, p) => s.replace(/\{(\w+)\}/g, (_, k) => p[k])
const tZh = (k, p = {}) => fill(pick(zh, k), p)

const PROSE_REJECT = {
  verdict: 'REJECT', blocked: true, strict: false, warnings: [], parse: null,
  blocking: [{
    code: 'REQDOC_NO_FUNCTIONS', level: 'BLOCK', message: '没有找到能拆成功能的表格或列表（文档里有 3 个标题、没有表格），0 个功能',
    suggestions: SUGGESTIONS.REQDOC_NO_FUNCTIONS,
    data: {
      headings: ['# 仓库', '## 一、背景', '## 二、我们想要的'],
      skippedHeadings: [
        { title: '# 仓库', line: 1, reason: 'DOC_TITLE', reasonText: '这是文档标题' },
        { title: '## 一、背景', line: 3, reason: 'EXCLUDED', reasonText: '标题含「非功能 / 不在范围 / 背景 / 术语 / 修订记录」，按约定不在这里找功能' },
        { title: '## 二、我们想要的', line: 6, reason: 'NOT_MATCHED', reasonText: '标题里没有「功能 / 需求 / 范围 / 交付」等关键词，没当成功能章节' }
      ],
      tables: []
    }
  }]
}

describe('① reqDocCheck.js', () => {
  test('本地快拦: 类型不对 / 超 10MB → 与服务端同 code 的 REJECT; 合法文件放行(交给服务端)', () => {
    assert.equal(localFileCheck(null), null)
    assert.equal(localFileCheck({ name: 'a.md', size: MAX_BYTES }), null)
    const big = localFileCheck({ name: 'a.docx', size: 11 * 1024 * 1024 })
    assert.equal(big.verdict, 'REJECT')
    assert.equal(rejectCode(big), 'REQDOC_FILE_TOO_LARGE')
    assert.equal(messageOf(big.blocking[0], tZh), '文件 11.0 MB，超过 10 MB 上限')
    assert.deepEqual(suggestionsOf(big.blocking[0], tZh), SUGGESTIONS.REQDOC_FILE_TOO_LARGE, '本地文案与后端建议一字不差')
    const type = localFileCheck({ name: '需求.doc', size: 10 })
    assert.equal(rejectCode(type), 'REQDOC_FILE_TYPE')
    assert.equal(messageOf(type.blocking[0], tZh), '「需求.doc」是 .doc 文件，需求文档只收 .md / .docx / .pdf')
    assert.deepEqual(suggestionsOf(type.blocking[0], tZh), SUGGESTIONS.REQDOC_FILE_TYPE)
    assert.deepEqual(BLOCK_CODES, RULES.filter(r => r.level === 'BLOCK').map(r => r.code))
    assert.deepEqual(WARN_CODES, RULES.filter(r => r.level === 'WARN').map(r => r.code))
  })

  test('422 错误体 → 结果(带 error / code); 不是校验拒绝的错误 → null', () => {
    const err = Object.assign(new Error('x'), { data: { code: 8323, error: 'REQDOC_NO_FUNCTIONS', details: PROSE_REJECT } })
    const r = checkFromError(err)
    assert.equal(r.verdict, 'REJECT')
    assert.equal(r.error, 'REQDOC_NO_FUNCTIONS')
    assert.equal(r.errorCode, 8323)
    assert.equal(checkFromError(Object.assign(new Error('x'), { data: { error: 'NO_FUNCTION_TABLE', details: { headings: [] } } })), null)
    assert.equal(checkFromError(new Error('网络错误')), null)
  })

  test('三档 + 按钮: 上传红就禁; 在线写只有同名才禁(草稿可存); 严格模式红条 code = REQDOC_STRICT', () => {
    assert.equal(checkTone(null), null)
    assert.equal(checkTone({ verdict: 'PASS' }), 'pass')
    assert.equal(checkTone({ verdict: 'WARN' }), 'warn')
    assert.equal(checkTone(PROSE_REJECT), 'reject')
    assert.equal(blocksCreate(PROSE_REJECT, 'upload'), true)
    assert.equal(blocksCreate(PROSE_REJECT, 'write'), false)
    assert.equal(blocksCreate({ verdict: 'REJECT', blocking: [{ code: 'REQDOC_DUPLICATE_TITLE' }] }, 'write'), true)
    assert.equal(blocksCreate({ verdict: 'WARN', blocking: [] }, 'upload'), false)
    assert.equal(rejectCode({ verdict: 'REJECT', blocked: true, strict: true, blocking: [], warnings: [{ code: 'W_NO_ACCEPTANCE' }] }), 'REQDOC_STRICT')
    assert.equal(rejectCode({ verdict: 'WARN' }), null)
  })

  test('通过那句话: 「已识别 12 个功能，来自「## 四、功能清单」」; 没有章节只说个数', () => {
    const p = passText({ parse: { total: 12, sectionTitle: '## 四、功能清单' } })
    assert.equal(tZh(p.key, p.params), '已识别 12 个功能，来自「## 四、功能清单」')
    const n = passText({ parse: { total: 2, sectionTitle: null } })
    assert.equal(tZh(n.key, n.params), '已识别 2 个功能')
  })
})

describe('② 结果面板', () => {
  const render = compileView('views/admin/reqdocs/ReqDocCheckPanel.vue')
  const base = (result, context = 'upload') => ({
    result, checking: false, context, tone: checkTone(result), code: rejectCode(result), pass: passText(result),
    messageOf, suggestionsOf, blocksCreate, withBase: p => p, SPEC_PATH, TEMPLATE_URL
  })

  test('红条: code + 原因 + 文档里所有标题与跳过原因 + 三条建议 + 查看规范(新窗口) + 下载模板', async () => {
    const html = await renderView(render, base(PROSE_REJECT))
    assert.match(html, /data-tone="reject"/)
    assert.match(html, /data-test="rd-check-code"[^>]*>REQDOC_NO_FUNCTIONS</)
    assert.match(html, /没有找到能拆成功能的表格或列表/)
    for (const h of PROSE_REJECT.blocking[0].data.skippedHeadings) {
      assert.ok(html.includes(h.title), h.title)
      assert.ok(html.includes(h.reasonText), h.reasonText)
    }
    const sugs = html.split('data-test="rd-check-suggestions"')[1]
    assert.equal((sugs.match(/<li>/g) || []).length >= 3, true)
    for (const s of SUGGESTIONS.REQDOC_NO_FUNCTIONS) assert.ok(html.includes(s), s)
    assert.match(html, new RegExp(`href="${SPEC_PATH}" target="_blank" rel="noopener" data-test="rd-check-spec"`))
    assert.match(html, new RegExp(`href="${TEMPLATE_URL}" download`))
  })

  test('黄条: 已识别 N 个功能 + 逐条建议 + 仍可提交; 绿条: 只有结论, 不挂规范链接', async () => {
    const warn = { verdict: 'WARN', blocked: false, blocking: [], parse: { total: 3, sectionTitle: '## 功能' },
      warnings: [{ code: 'W_NO_ACCEPTANCE', level: 'WARN', message: '没有验收标准：3 个功能都没写「怎样算做完」' }, { code: 'W_NO_ITEM_NO', level: 'WARN', message: '没有编号' }] }
    const w = await renderView(render, base(warn))
    assert.match(w, /data-tone="warn"/)
    assert.match(w, /Found 3 features in &quot;## 功能&quot;/)
    assert.match(w, /W_NO_ACCEPTANCE/)
    assert.match(w, /W_NO_ITEM_NO/)
    assert.match(w, /you can still submit/)
    const ok = await renderView(render, base({ verdict: 'PASS', blocked: false, blocking: [], warnings: [], parse: { total: 12, sectionTitle: '## 四、功能清单' } }))
    assert.match(ok, /data-tone="pass"/)
    assert.match(ok, /Found 12 features in &quot;## 四、功能清单&quot;/)
    assert.doesNotMatch(ok, /rd-check-spec/)
  })

  test('同名: 给已有文档链接(新窗口); 在线写的红条提示「草稿可先存」', async () => {
    const dup = { verdict: 'REJECT', blocked: true, warnings: [], blocking: [{ code: 'REQDOC_DUPLICATE_TITLE', level: 'BLOCK', message: '本项目已有同名文档「装箱」（RD-0003 v1，草稿）', suggestions: SUGGESTIONS.REQDOC_DUPLICATE_TITLE, data: { url: '/admin/requirement-docs/42', docNo: 'RD-0003' } }] }
    const html = await renderView(render, base(dup))
    assert.match(html, /href="\/admin\/requirement-docs\/42" target="_blank" rel="noopener" data-test="rd-check-dup-link"/)
    assert.match(html, /RD-0003/)
    const write = await renderView(render, base(PROSE_REJECT, 'write'))
    assert.match(write, /data-test="rd-check-write-note"/)
  })

  test('严格模式拦建议: 红条写明严格校验已开启 + 列出建议', async () => {
    const strict = { verdict: 'REJECT', blocked: true, strict: true, blocking: [], parse: { total: 3 }, warnings: [{ code: 'W_FEW_ITEMS', level: 'WARN', message: '只识别到 2 个功能' }] }
    const html = await renderView(render, base(strict))
    assert.match(html, /REQDOC_STRICT/)
    assert.match(html, /data-test="rd-check-strict"/)
    assert.match(html, /W_FEW_ITEMS/)
  })
})

describe('③ 规范页内容与后端规则一致', () => {
  test('八个区块(0.8.1 + 交互要求怎么写); 一句话结论 ≤ 3 行; 必备结构是六列表格; 模板下载地址', () => {
    assert.deepEqual(SPEC_SECTIONS, ['summary', 'structure', 'interaction', 'alternatives', 'bad', 'skill', 'template', 'rules'])
    assert.ok(SPEC_SUMMARY.length <= 3)
    assert.match(SPEC_SKELETON, /## 四、功能清单\n\n\| 编号 \| 功能名称 \| 说明 \| 交互要求 \| 验收标准 \| 优先级 \|/)
    assert.equal(contentChecks(SPEC_SKELETON).parse.strategy, 'S1', '骨架本身解析得出')
    assert.equal(TEMPLATE_URL, '/docs/templates/reqdoc-template.md')
    const tpl = readFileSync(new URL('../../../backend/public/templates/reqdoc-template.md', import.meta.url), 'utf8')
    assert.equal(decide(contentChecks(tpl)).verdict, 'PASS', '可下载的模板本身合格')
  })

  test('4 个反例: 只有图片 / 缺名称列 / 散文 / 写在非功能里 —— 后端真的判成写着的 code', () => {
    assert.deepEqual(SPEC_BAD_EXAMPLES.map(b => b.key), ['images', 'no-name-col', 'prose', 'non-functional'])
    for (const b of SPEC_BAD_EXAMPLES) {
      const r = decide(contentChecks(b.sample))
      assert.equal(r.verdict, 'REJECT', b.key)
      assert.equal(r.blocking[0].code, b.code, b.key)
      assert.ok(b.why && b.fix, b.key)
    }
  })

  test('等价写法里的列表示例真的解析得出; Skill 段落含六列表头与「功能清单」; 兜底规则 = 后端规则', () => {
    const list = SPEC_ALTERNATIVES.find(a => a.code)
    const r = contentChecks(`# x\n\n${list.code}`)
    assert.equal(r.parse.strategy, 'S4')
    assert.equal(r.parse.total, 3)
    assert.match(SPEC_SKILL, /## 四、功能清单/)
    assert.match(SPEC_SKILL, /\| 编号 \| 功能名称 \| 说明 \| 交互要求 \| 验收标准 \| 优先级 \|/)
    assert.match(SPEC_SKILL, /交互要求每个功能都必须写/)
    assert.deepEqual(FALLBACK_RULES, RULES)
  })
})

describe('④ 接线与文案', () => {
  test('路由 /admin/docs/reqdoc-spec(登录即可, 在兜底前); 文档中心卡片指向它, 默认文档仍是第一篇 Markdown', () => {
    const router = read('router/index.js')
    assert.match(router, /\{ path: 'docs\/reqdoc-spec', name: 'AdminReqDocSpec', component: \(\) => import\('@\/views\/admin\/docs\/ReqDocSpec\.vue'\) \}/)
    assert.ok(router.indexOf("path: 'docs/reqdoc-spec'") < router.indexOf("path: ':pathMatch(.*)*'"))
    assert.deepEqual(FEATURED_DOCS.map(d => d.href), [SPEC_PATH])
    assert.equal(DEFAULT_SLUG, 'dev-workflow')
    assert.equal(findDoc('reqdoc-spec').href, SPEC_PATH)
    const dv = read('views/DocsView.vue')
    assert.match(dv, /v-for="f in FEATURED_DOCS"[^>]*target="_blank"/)
    assert.match(dv, /if \(doc\.value\?\.href\) \{\s*router\.replace\(doc\.value\.href\)/)
  })

  test('上传弹窗: 顶部「看规范」新窗口打开规范页; 选文件就校验; 红就禁用提交; 新建被 422 拒也变红条', () => {
    const sfc = parse(read('views/admin/reqdocs/ReqDocEditorDialog.vue')).descriptor
    const tpl = sfc.template.content
    const js = sfc.scriptSetup.content
    assert.match(tpl, /<a :href="specHref" target="_blank" rel="noopener" data-test="rd-spec-link">/)
    assert.match(js, /const specHref = withBase\(SPEC_PATH\)/)
    assert.match(tpl, /<ReqDocCheckPanel v-if="file"[^>]*:result="check" :checking="checking" context="upload"/)
    assert.match(tpl, /:disabled="!isEdit && \(createBlocked \|\| checking\)" data-test="rd-form-submit"/)
    assert.match(js, /const createBlocked = computed\(\(\) => blocksCreate\(check\.value, mode\.value\)\)/)
    assert.match(js, /fde\.requirementDocs\.validate\(fd\)/)
    assert.match(js, /const rejected = checkFromError\(e\)\s*if \(rejected\) \{[^}]*check\.value = rejected/)
  })

  test('详情页: 草稿 / 已驳回拉 GET /:id/validation, 红就禁用「提交评审」; 提交 422 → 红条', () => {
    const sfc = parse(read('views/admin/reqdocs/RequirementDocDetail.vue')).descriptor
    assert.match(sfc.template.content, /<ReqDocCheckPanel v-if="acts\.submit && docCheck"[^>]*context="submit"/)
    assert.match(sfc.template.content, /v-if="acts\.submit && submitBlocked"[\s\S]{0,200}data-test="rdd-submit" disabled/)
    assert.match(sfc.scriptSetup.content, /fde\.requirementDocs\.validation\(d\.id\)/)
    assert.match(sfc.scriptSetup.content, /const rejected = checkFromError\(e\)\s*if \(rejected\) \{\s*checkSeq\+\+\s*docCheck\.value = rejected/)
  })

  test('系统设置: 「需求文档」页签里的严格校验开关存 reqdoc.strictValidation', () => {
    const sfc = parse(read('views/admin/SystemSettings.vue')).descriptor
    assert.match(sfc.template.content, /name="reqdoc"/)
    assert.match(sfc.template.content, /<el-switch v-model="form\['reqdoc\.strictValidation'\]" data-test="settings-reqdoc-strict" \/>/)
    assert.match(sfc.scriptSetup.content, /const TABS = \['platform', 'accounts', 'reqdoc'/)
  })

  test('AI 助手: 规范页「用 AI 写需求文档」把 Skill 塞进对话框(不自动发送)', () => {
    const page = parse(read('views/admin/docs/ReqDocSpec.vue')).descriptor
    assert.match(page.template.content, /data-test="spec-ai-write" @click="writeWithAi"/)
    assert.match(page.scriptSetup.content, /function writeWithAi\(\) \{\s*prefill\(SPEC_SKILL\)/)
    assert.match(read('composables/useAssistant.js'), /async function prefill\(text\) \{\s*state\.pendingInput = String\(text \|\| ''\)\s*await openPanel\(\)/)
    assert.match(read('components/assistant/AssistantDrawer.vue'), /watch\(\(\) => state\.pendingInput/)
  })

  test('文案中英齐全(reqdocCheck / reqdocSpec / 菜单 / 设置), 中文关键句', () => {
    const keys = o => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v).map(x => `${k}.${x}`) : [k]))
    for (const ns of ['reqdocCheck', 'reqdocSpec']) assert.deepEqual(keys(en[ns]).sort(), keys(zh[ns]).sort(), ns)
    for (const k of ['nav.docs_center', 'nav.reqdoc_spec', 'systemSettings.tab_reqdoc', 'systemSettings.reqdoc_strict', 'systemSettings.reqdoc_strict_note', 'docsView.featured', 'reqdoc.extract_how.SP']) {
      assert.ok(pick(zh, k) && pick(en, k), k)
    }
    assert.equal(zh.nav.docs_center, '文档中心')
    assert.equal(zh.reqdocCheck.spec_hint_lead + zh.reqdocCheck.spec_hint_link, '不知道怎么写？看《需求文档规范》')
    assert.equal(zh.reqdocSpec.will_reject, '会拒绝')
    assert.equal(zh.reqdocSpec.will_warn, '会提示')
    assert.match(zh.reqdoc.file_hint, /10MB/)
  })
})
