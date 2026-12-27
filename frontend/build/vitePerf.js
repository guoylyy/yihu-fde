// 0.8.17 慢网首屏(OKR-25 尾巴)的构建期配置: element-plus 分包规则 + index.html 首屏预加载脚本。vite.config.js 引用, 单测见 test/build/vite-perf.test.js

// 0.8.17 vendor-ep: element-plus 的公共底座(hooks / utils / 主题无关逻辑)+ 后台主布局与绝大多数页面首屏都用到的组件,
// 以及它们依赖的第三方小库。el-form 不在内(整套校验库 async-validator 34 KB, 首屏用不到)。清单之外的组件按页面拆, 只有用到的页面才下载。
export const EP_BASE = ['menu', 'sub-menu', 'menu-item', 'dropdown', 'popper', 'tooltip', 'scrollbar', 'message', 'button', 'focus-trap', 'dialog', 'drawer',
  'roving-focus-group', 'empty', 'popover', 'avatar', 'config-provider', 'container', 'tag', 'badge', 'collection', 'collapse-transition', 'slot',
  'overlay', 'icon', 'loading', 'input', 'radio', 'teleport', 'visual-hidden', 'link', 'divider', 'space', 'text', 'row', 'col', 'card', 'alert']
const EP_BASE_RE = new RegExp(`node_modules/element-plus/es/components/(${EP_BASE.join('|')})/`)
export function isEpBase(id) {
  if (/node_modules\/element-plus\/es\/components\//.test(id)) return EP_BASE_RE.test(id)
  // 入口桶文件(es/index.mjs 等)不能归进来: 它 re-export 全部组件, 归进来会把整个 element-plus 拖进这个 chunk
  if (/node_modules\/element-plus\/es\/(hooks|utils|constants|locale|directives|_virtual)\//.test(id)) return true
  // 第三方库只点名底座一定要的; lodash-es / dayjs / async-validator 等不点名: rollup 只把底座真正 import 到的那几个函数带进来,
  // 其余跟着用到它们的页面走(点名的话整个项目用到的 lodash 函数都会堆进首屏)
  return /node_modules\/(@element-plus\/icons-vue|@ctrl\/tinycolor|@popperjs|@vueuse)\//.test(id)
}

// 0.8.17 首屏预加载: 打包后往 index.html 塞一段小脚本, 按当前语言 / 地址给浏览器加 <link rel="modulepreload">,
// 让「语言包」和「后台主布局及其依赖」跟入口 JS 并行下载(不然要等入口跑起来才发现要它们, 慢网下多两三个来回)。
// 只是提示, 不改执行顺序; 脚本失效时退回原来的按需加载。
export const FIRST_SCREEN_ROUTES = [
  ['/admin/workbench', /\/views\/admin\/Workbench\.vue$/],
  ['/admin/okr/week', /\/views\/okr\/MyWeek\.vue$/],
  ['/admin/okr/tree', /\/views\/okr\/OkrTree\.vue$/],
  ['/admin/okr/team-week', /\/views\/okr\/TeamWeek\.vue$/]
]
export function firstScreenPreload() {
  return {
    name: 'fde-first-screen-preload',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const bundle = ctx.bundle
        if (!bundle) return html
        const chunks = Object.values(bundle).filter(c => c.type === 'chunk')
        const find = re => chunks.find(c => c.facadeModuleId && re.test(c.facadeModuleId))
        const inHtml = new Set(chunks.filter(c => html.includes(c.fileName)).map(c => c.fileName))
        const closure = (c) => {
          const js = []
          const css = []
          const walk = (x) => {
            if (!x || js.includes(x.fileName)) return
            js.push(x.fileName)
            for (const f of x.viteMetadata?.importedCss || []) css.push(f)
            for (const i of x.imports) walk(bundle[i])
          }
          walk(c)
          return { js: js.filter(f => !inHtml.has(f)), css: [...new Set(css)].filter(f => !html.includes(f)) }
        }
        const zh = find(/\/locales\/zh-CN\.json$/)
        const en = find(/\/locales\/en\.json$/)
        const layout = find(/\/views\/admin\/AdminLayout\.vue$/)
        if (!zh || !en || !layout) return html
        const lay = closure(layout)
        // 高频落地页: 地址完全匹配时连页面本身的 chunk 一起预加载(文件名去重成下标, 免得 index.html 变大)
        const files = []
        const idx = f => { let i = files.indexOf(f); if (i < 0) { i = files.length; files.push(f) } return i }
        const routes = {}
        for (const [path, re] of FIRST_SCREEN_ROUTES) {
          const c = find(re)
          if (!c) continue
          const cl = closure(c)
          routes[path] = { js: cl.js.filter(f => !lay.js.includes(f)).map(idx), css: cl.css.filter(f => !lay.css.includes(f)).map(idx) }
        }
        const map = { zh: zh.fileName, en: en.fileName, layout: lay, files, routes }
        const script = `<script>(function(m){try{var d=document,h=d.head;function l(r,f,a){var e=d.createElement('link');e.rel=r;e.href='./'+f;if(a)e.as=a;if(r==='modulepreload')e.crossOrigin='';h.appendChild(e)}
var s=null;try{s=localStorage.getItem('fde_locale')}catch(e){}var n=navigator.languages&&navigator.languages[0]||navigator.language||'';
l('modulepreload',(s==='zh-CN'||s==='en')?(s==='zh-CN'?m.zh:m.en):(/^zh/i.test(n)?m.zh:m.en));
var t=null;try{t=localStorage.getItem('fde_internal_token')}catch(e){}
var p=location.pathname.slice((d.querySelector('base')||{getAttribute:function(){return '/'}}).getAttribute('href').length-1);
if(t&&(p==='/admin'||p.indexOf('/admin/')===0)){m.layout.js.forEach(function(f){l('modulepreload',f)});m.layout.css.forEach(function(f){l('preload',f,'style')});
var r=m.routes[p.replace(/[/]+$/,'')];if(r){r.js.forEach(function(i){l('modulepreload',m.files[i])});r.css.forEach(function(i){l('preload',m.files[i],'style')})}}}catch(e){}})(${JSON.stringify(map)})</script>`
        return html.replace('</head>', `${script}\n</head>`)
      }
    }
  }
}
