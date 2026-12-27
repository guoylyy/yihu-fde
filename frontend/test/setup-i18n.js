// 0.8.17: 浏览器里语言包按需异步加载(src/i18n/index.js loadLocaleMessages); node 测试在任何测试文件加载前同步灌入两份,
// 这样各模块顶层用 t() 生成的常量表和以前一样有文案。package.json 的 test / test:single 都用 --import 预加载本文件。
import { i18n } from '../src/i18n/index.js'
import en from '../src/locales/en.json' with { type: 'json' }
import zhCN from '../src/locales/zh-CN.json' with { type: 'json' }

i18n.global.setLocaleMessage('en', en)
i18n.global.setLocaleMessage('zh-CN', zhCN)
