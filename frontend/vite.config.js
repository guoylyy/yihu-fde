import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'
import { fileURLToPath, URL } from 'node:url'
import { readFileSync } from 'node:fs'
import { isEpBase, firstScreenPreload } from './build/vitePerf.js'

// 0.7.8 页面自带的版本号(构建时写死): 与服务端 /api/public/edition 的 version 对不上 = 浏览器还在用旧页面
const BUILD_VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version

export default defineConfig({
  // 资源用相对路径: 配合 index.html 的 <base href>, 同一份构建既能独立部署在 /, 也能装在以虎 One 的 /apps/<code>/ 下
  base: './',
  define: { __FDE_BUILD_VERSION__: JSON.stringify(BUILD_VERSION) },
  plugins: [
    vue(),
    firstScreenPreload(),
    // 0.8.17: 组件 / 指令连同各自的样式按需引入(importStyle: 'css'), 不再整份 theme-chalk(350 KB)。
    // 主题覆盖(element-vi.css)都加了 html 前缀: 懒加载页面的 el 样式插在后面也盖不过它
    AutoImport({
      resolvers: [ElementPlusResolver({ importStyle: 'css' })]
    }),
    Components({
      resolvers: [ElementPlusResolver({ importStyle: 'css' })]
    })
  ],
  // 0.8.17 语言包这类大 JSON 产出成 JSON.parse("...")(比同样内容的 JS 对象字面量解析快得多, 手机 4× 降速下差上百毫秒)
  json: { stringify: true },
  build: {
    rollupOptions: {
      output: {
        // 第三方库拆成独立文件: 各页面共用、浏览器单独缓存, 业务代码更新时不用重新下载
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (/node_modules\/(echarts|zrender)\//.test(id)) return 'vendor-echarts'
          if (/node_modules\/(vue|@vue|vue-router|pinia|vue-i18n|@intlify)\//.test(id)) return 'vendor-vue'
          // 0.8.17: element-plus 不再整包并成一个 vendor(927 KB, 每页一上来都下)。后台每页都要的(主布局 + 输入类小组件)并成 vendor-ep,
          // 其余组件(表格 / 日期 / 上传 / 树 ...)交给 rollup 跟着用到它们的页面走
          if (isEpBase(id)) return 'vendor-ep'
        }
      }
    }
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: [
      'localhost',
      '127.0.0.1',
      '::1'
    ],
    proxy: {
      // 后端地址可用 VITE_API_TARGET 覆盖(如本地同时起两套实例)
      '/api': {
        target: process.env.VITE_API_TARGET || 'http://localhost:3005',
        changeOrigin: true,
        // 带上浏览器看到的主机名: 统一登录的回调地址按它推导
        configure: (proxy) => proxy.on('proxyReq', (proxyReq, req) => proxyReq.setHeader('x-forwarded-host', req.headers.host))
      },
      // 0.8.0 文档中心下载件(需求文档模板)由后端托管
      '/docs/templates': {
        target: process.env.VITE_API_TARGET || 'http://localhost:3005',
        changeOrigin: true
      },
      // 本地存储驱动的上传文件由后端托管
      '/uploads': {
        target: process.env.VITE_API_TARGET || 'http://localhost:3005',
        changeOrigin: true
      }
    }
  }
})
