// 0.7.8 壳页面(index.html)不缓存: 旧壳引用旧 chunk, 老板一直看到 0.7.4/0.7.5 的规划页左侧
// 静态资源带 hash, 照常缓存; 这里只钉住壳页面的响应头
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const src = readFileSync(new URL('../../src/index.js', import.meta.url), 'utf8')

test('壳页面 Cache-Control: no-store; 带 hash 的静态资源仍缓存', () => {
  const page = src.match(/const page = \(req, res\) => \{[\s\S]*?\n  \}/)
  assert.ok(page, '找到壳页面处理函数')
  assert.match(page[0], /res\.setHeader\('Cache-Control', 'no-store'\)/)
  assert.doesNotMatch(page[0], /no-cache'/)
  assert.match(src, /express\.static\(STATIC_DIR, \{ index: false, maxAge: '1h' \}\)/)
})
