// 0.8.19 生成 docs/OKR-使用说明.md(正文单一来源: src/views/admin/docs/okrGuideContent.js)。在 frontend/ 下: node scripts/gen-okr-guide.mjs
import { writeFileSync } from 'node:fs'
import { okrGuideMarkdown } from '../src/views/admin/docs/okrGuideContent.js'

const out = new URL('../../docs/OKR-使用说明.md', import.meta.url)
writeFileSync(out, okrGuideMarkdown())
console.log('wrote', out.pathname)
