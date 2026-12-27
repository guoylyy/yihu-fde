// 0.8.17 网页字体延后加载: 首屏先用系统字体, 页面挂载 5 秒后(浏览器空闲时)再插入 Google 字体样式表(display=swap, 到了再换)。
// 原来写在 index.html 里阻塞渲染: 120 KB 的 CSS 和首屏 JS 抢带宽, 国内连不上时还要等超时。
export const WEB_FONTS_HREF = 'https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;700;900&family=Manrope:wght@400;500;600;700;800&display=swap'

export function loadWebFonts(doc = typeof document === 'undefined' ? null : document, win = typeof window === 'undefined' ? null : window, delayMs = 5000) {
  if (!doc || doc.querySelector('link[data-web-fonts]')) return false
  const inject = () => {
    const link = doc.createElement('link')
    link.rel = 'stylesheet'
    link.href = WEB_FONTS_HREF
    link.dataset.webFonts = '1'
    doc.head.appendChild(link)
  }
  // 不能一空闲就插: 首屏等接口的空档也算空闲, 那时插进来的 120 KB 样式会和接口 / 首屏渲染抢带宽。先等页面稳定 5 秒
  const later = () => (win?.requestIdleCallback ? win.requestIdleCallback(inject, { timeout: 3000 }) : inject())
  setTimeout(later, delayMs)
  return true
}
