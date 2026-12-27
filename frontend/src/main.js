// 装在以虎 One 上时页面带路径前缀: 先包好 fetch, 再加载其他模块(见 utils/base.js)
import { installBaseFetch } from './utils/base.js'
import { createApp } from 'vue'
import { createPinia } from 'pinia'
// 0.8.17 慢网首屏: 不再 app.use(ElementPlus) 整包注册(全站一上来 927 KB)。组件 / 指令由 unplugin-vue-components 按需引入,
// 跟着各页面的 chunk 走; 这里只装全局配置(语言)。provideGlobalConfig 第三个参数 true 同时写进模块级全局配置,
// ElMessage / ElMessageBox 这类函数式调用(没有 app 上下文)也按它取语言, 所以不再 app.use 它们(那会把输入框 / 按钮整套拉进入口)。
// 样式也按组件引入(vite.config.js importStyle: 'css'), 这里只放: 主题变量 base.css + 函数式调用(ElMessage / ElMessageBox,
// 不经过模板所以插件引不到它们的样式)要用的几份。整份 theme-chalk 350 KB(gzip 47 KB)不再进首屏。
import { provideGlobalConfig } from 'element-plus'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import en from 'element-plus/es/locale/lang/en'
import 'element-plus/theme-chalk/base.css'
import 'element-plus/theme-chalk/el-icon.css'
import 'element-plus/theme-chalk/el-badge.css'
import 'element-plus/theme-chalk/el-message.css'
import 'element-plus/theme-chalk/el-overlay.css'
import 'element-plus/theme-chalk/el-button.css'
import 'element-plus/theme-chalk/el-input.css'
import 'element-plus/theme-chalk/el-message-box.css'
import App from './App.vue'
import router from './router'
import { i18n, locale, loadLocaleMessages } from './i18n/index.js'
import { refreshEdition } from './api/edition.js'
import { prefetchRoute, warmRouteData } from './router/prefetch.js'
import { loadWebFonts } from './utils/webFonts.js'
import './assets/main.css'
import './assets/element-vi.css'

// 多实例: 版本与品牌信息运行时取, 必须在挂载前拿到 —— 登录页首帧就要用实例自己的品牌名与主色。
// 接口异常/超时按缓存或全量走, 不能让前端起不来。
const EDITION_TIMEOUT = 1500

installBaseFetch()

async function bootstrap() {
  // 0.8.17 四件事并行: 品牌 / 版本(edition)、当前语言包、首屏路由的页面 chunk、首屏页面的接口(预热)。
  // 页面 chunk 要等语言包到了再拉(模块顶层有 t() 生成的常量表), 但不用等 edition(edition 只在组件 setup 里读)。
  // 语言包拉失败(断网等)也照样挂载: 界面显示文案 key, 总比白屏好
  const messages = loadLocaleMessages().catch(() => {})
  // 高频落地页的接口也先发(和语言包 / 页面 chunk 并行; 页面挂载后同一调用直接接住结果)
  warmRouteData(router)
  const pages = messages.then(() => prefetchRoute(router)).catch(() => {})
  await Promise.all([
    messages,
    Promise.race([refreshEdition(), new Promise(resolve => setTimeout(resolve, EDITION_TIMEOUT))])
  ])
  const app = createApp(App)
  app.use(createPinia())
  app.use(i18n)
  app.use(router)
  provideGlobalConfig({ locale: locale === 'zh-CN' ? zhCn : en }, app, true)
  app.mount('#app')
  pages.finally(() => loadWebFonts())
}

bootstrap()
