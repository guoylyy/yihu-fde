// 0.8.19 文档中心 ·《OKR 使用说明》(老板 2026-12-27)
//   ① 正文: 6 个章节 + 「我该去哪」+ 时间点表 7 行 + 常见问题 ≥5 条; 口径数字与后端规则一致; 不写接口 / 错误码 / 组件名
//   ② docs/OKR-使用说明.md 与正文同源(okrGuideMarkdown() 生成, 这里断言一致)
//   ③ 页面: 路由 /admin/docs/okr-guide(全员, 无权限要求); SSR 渲染出章节 / 表 / FAQ / 打印按钮 / 最后更新; 375 窄屏表格改卡片
//   ④ 文案中英齐全
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { compileView, renderView } from '../helpers/sfc-render.js'
import * as C from '../../src/views/admin/docs/okrGuideContent.js'
import { QUARTER_OPEN_DAYS_BEFORE, MONTH_OPEN_LAST_WORKDAYS, REASON_RANGE, buildYearPeriods } from '../../../backend/src/services/okr27Rules.js'

const read = rel => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const load = f => JSON.parse(readFileSync(new URL(`../../src/locales/${f}`, import.meta.url), 'utf8'))
const allText = () => JSON.stringify([C.OKR_GUIDE_WHERE, C.OKR_GUIDE_WHAT, C.OKR_GUIDE_WEEKLY, C.OKR_GUIDE_MANAGER, C.OKR_GUIDE_TIMELINE, C.OKR_GUIDE_RULES, C.OKR_GUIDE_FAQ])

describe('① 正文', () => {
  test('6 个章节(顺序固定) + 我该去哪 + 时间点表 + 常见问题 ≥5 条', () => {
    assert.deepEqual(C.OKR_GUIDE_SECTIONS, ['what', 'weekly', 'manager', 'timeline', 'rules', 'faq'])
    assert.deepEqual(C.OKR_GUIDE_SECTIONS.map(k => C.OKR_GUIDE_TITLES[k]), ['这是什么', '员工每周做什么', '主管做什么', '时间点一张表', '口径（常问）', '常见问题'])
    assert.equal(C.OKR_GUIDE_TIMELINE.length, 7)
    assert.ok(C.OKR_GUIDE_FAQ.length >= 5 && C.OKR_GUIDE_FAQ.length <= 8)
    assert.deepEqual(C.OKR_GUIDE_META, { updated: '2026-12-27', since: '0.8.19' })
    assert.deepEqual(C.OKR_GUIDE_FLOW, ['年目标', '季目标', '月目标', '周时间规划', '工时', '验收', '系统算达成'])
  })

  test('「我该去哪」: 每条都是真实路由; 设置 → OKR 只有管理员能点', () => {
    const router = read('router/index.js')
    for (const w of C.OKR_GUIDE_WHERE) {
      const p = w.to.split('?')[0].replace('/admin/', '')
      assert.match(router, new RegExp(`path: '${p}'`), w.to)
    }
    assert.deepEqual(C.OKR_GUIDE_WHERE.filter(w => w.adminOnly).map(w => w.to), ['/admin/settings?tab=okr'])
    assert.match(read('views/admin/SystemSettings.vue'), /name="okr"/, '系统设置里真有 OKR 标签页')
  })

  test('时间点 / 口径与后端规则一致', () => {
    const tl = C.OKR_GUIDE_TIMELINE.map(r => r.when)
    assert.deepEqual(tl, ['每年 01-15', `季度开始前 ${QUARTER_OPEN_DAYS_BEFORE} 天`, `每月最后 ${MONTH_OPEN_LAST_WORKDAYS} 个工作日`, '每周一 24:00', '每周一 02:00', '次月 5 日 02:00', '每天 09:00'])
    const text = allText()
    assert.ok(text.includes(`${REASON_RANGE[0]}–${REASON_RANGE[1]} 字`), '改计划原因字数')
    assert.ok(text.includes('4–100 字'), '未归属说明字数')
    assert.ok(text.includes('2027-W13 是 03-29 ~ 04-04'))
    // 跨月周按周四所在月: 2027-W13 归 4 月(后端同口径)
    const w13 = buildYearPeriods(2027).find(p => p.type === 'WEEK' && p.seq === 13)
    assert.equal(w13.start, '2027-03-29')
    assert.equal(w13.monthOfWeek, 4)
    for (const s of ['实际工时 ÷ 目标工时', '验收通过的功能数 ÷ 目标数', '口径 C', '只算负责人是你的功能', '复制上周未完成项']) assert.ok(text.includes(s), s)
  })

  test('写给人看: 不出现接口 / 错误码 / 组件名', () => {
    const text = allText()
    assert.doesNotMatch(text, /\/api\/|(?<![\d-])[89]\d{3}(?![\d-])|\b(?:4|5)\d\d\b(?= ?(?:错误|Error))|[A-Z]{3,}_[A-Z_]{3,}|\.vue\b|Okr27[A-Z]|\b(GET|POST|PUT|DELETE)\b/)
  })
})

describe('② docs/OKR-使用说明.md 同源', () => {
  test('仓库文档 = okrGuideMarkdown() 的输出(改正文后在 frontend/ 跑 node scripts/gen-okr-guide.mjs 重新生成)', () => {
    const md = readFileSync(new URL('../../../docs/OKR-使用说明.md', import.meta.url), 'utf8')
    assert.equal(md, C.okrGuideMarkdown())
    for (const k of C.OKR_GUIDE_SECTIONS) assert.ok(md.includes(`. ${C.OKR_GUIDE_TITLES[k]}`), k)
    assert.ok(md.includes('最后更新：2026-12-27 · 适用于 0.8.19+'))
  })
})

describe('③ 页面', () => {
  test('路由 /admin/docs/okr-guide 全员可看(不带权限 meta), 在兜底之前', () => {
    const router = read('router/index.js')
    assert.match(router, /\{ path: 'docs\/okr-guide', name: 'AdminOkrGuide', component: \(\) => import\('@\/views\/admin\/docs\/OkrGuide\.vue'\) \}/)
    assert.ok(router.indexOf("path: 'docs/okr-guide'") < router.indexOf("path: ':pathMatch(.*)*'"))
  })

  test('SSR: 6 个章节标题 + 时间点表 7 行 + FAQ + 打印按钮 + 最后更新; 设置 → OKR 非管理员只显示文字', async () => {
    const render = compileView('views/admin/docs/OkrGuide.vue')
    const state = { ...C, num: k => C.OKR_GUIDE_SECTIONS.indexOf(k) + 1, isAdmin: false, jump() {}, print() {}, Printer: {} }
    const html = await renderView(render, state)
    for (const k of C.OKR_GUIDE_SECTIONS) {
      assert.match(html, new RegExp(`data-test="okr-guide-section-${k}"`), k)
      assert.ok(html.includes(C.OKR_GUIDE_TITLES[k]), k)
    }
    assert.equal((html.match(/<tr>/g) || []).length, 1 + 7, '表头 + 7 行')
    assert.equal((html.match(/data-test="okr-guide-faq-\d+"/g) || []).length, C.OKR_GUIDE_FAQ.length)
    assert.match(html, /data-test="okr-guide-print"/)
    assert.ok(html.includes('2026-12-27') && html.includes('0.8.19+'))
    assert.match(html, /data-test="okr-guide-where"/)
    // router-link 在测试里是透传 div: 非管理员 5 个可点 + 1 条纯文字
    assert.ok(html.includes('og-go-text'), '设置 → OKR 对非管理员是纯文字')
    const admin = await renderView(render, { ...state, isAdmin: true })
    assert.ok(!admin.includes('og-go-text'))
  })

  test('打印走 window.print; 375 窄屏表格改卡片、不撑破; 打印时隐藏侧栏 / 顶栏', () => {
    const src = read('views/admin/docs/OkrGuide.vue')
    assert.match(src, /window\.print\(\)/)
    assert.match(src, /@media \(max-width: 600px\)[\s\S]*\.og-table thead \{ display: none; \}/)
    assert.match(src, /\.og-table td::before \{ content: attr\(data-label\)/)
    assert.match(src, /@media print[\s\S]*body:has\(\.og-page\) \.sidebar/)
  })
})

describe('④ 文案', () => {
  test('okrGuide.* 中英 key 一致; nav 新 key 两种语言都有', () => {
    const zh = load('zh-CN.json')
    const en = load('en.json')
    assert.deepEqual(Object.keys(zh.okrGuide).sort(), Object.keys(en.okrGuide).sort())
    assert.equal(zh.okrGuide.title, 'OKR 使用说明')
    assert.equal(zh.okrGuide.print, '打印 / 存 PDF')
    for (const k of ['goals', 'okr_goals', 'okr_guide', 'okr_guide_doc']) assert.ok(zh.nav[k] && en.nav[k], k)
  })
})
