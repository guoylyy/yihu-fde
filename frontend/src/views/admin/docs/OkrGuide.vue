<template>
  <div class="og-page" data-test="okr-guide">
    <header class="og-head">
      <div class="og-crumb">{{ $t('nav.docs_center') }} / {{ $t('okrGuide.title') }}</div>
      <h1 class="og-title">{{ $t('okrGuide.title') }}</h1>
      <p class="og-meta" data-test="okr-guide-meta">{{ $t('okrGuide.updated', { p0: OKR_GUIDE_META.updated, p1: OKR_GUIDE_META.since }) }}</p>
      <div class="og-actions no-print">
        <el-button type="primary" plain :icon="Printer" data-test="okr-guide-print" @click="print">{{ $t('okrGuide.print') }}</el-button>
      </div>
    </header>

    <!-- 一屏能看完的「我该去哪」 -->
    <section class="og-card og-where" data-test="okr-guide-where">
      <h2>{{ $t('okrGuide.where_title') }}</h2>
      <ul class="og-where-list">
        <li v-for="w in OKR_GUIDE_WHERE" :key="w.to">
          <span class="og-want">{{ w.want }}</span>
          <span class="og-arrow">→</span>
          <router-link v-if="!w.adminOnly || isAdmin" :to="w.to" class="og-go">{{ w.go }}</router-link>
          <span v-else class="og-go og-go-text">{{ w.go }}<span class="og-muted">（{{ $t('okrGuide.admin_only') }}）</span></span>
        </li>
      </ul>
    </section>

    <div class="og-layout">
      <nav class="og-toc no-print" data-test="okr-guide-toc">
        <a v-for="(k, i) in OKR_GUIDE_SECTIONS" :key="k" :href="`#og-${k}`" @click.prevent="jump(k)">{{ i + 1 }}. {{ OKR_GUIDE_TITLES[k] }}</a>
      </nav>

      <main class="og-main">
        <section id="og-what" class="og-card" data-test="okr-guide-section-what">
          <h2>{{ num('what') }}. {{ OKR_GUIDE_TITLES.what }}</h2>
          <ol class="og-flow">
            <li v-for="f in OKR_GUIDE_FLOW" :key="f">{{ f }}</li>
          </ol>
          <p v-for="(p, i) in OKR_GUIDE_WHAT" :key="i">{{ p }}</p>
        </section>

        <section id="og-weekly" class="og-card" data-test="okr-guide-section-weekly">
          <h2>{{ num('weekly') }}. {{ OKR_GUIDE_TITLES.weekly }}</h2>
          <div v-for="s in OKR_GUIDE_WEEKLY" :key="s.title" class="og-step">
            <span class="og-when">{{ s.when }}</span>
            <div class="og-step-body">
              <h3>{{ s.title }}</h3>
              <p>{{ s.body }}</p>
            </div>
          </div>
        </section>

        <section id="og-manager" class="og-card" data-test="okr-guide-section-manager">
          <h2>{{ num('manager') }}. {{ OKR_GUIDE_TITLES.manager }}</h2>
          <div v-for="s in OKR_GUIDE_MANAGER" :key="s.title" class="og-item">
            <h3>{{ s.title }}</h3>
            <p>{{ s.body }}</p>
          </div>
        </section>

        <section id="og-timeline" class="og-card" data-test="okr-guide-section-timeline">
          <h2>{{ num('timeline') }}. {{ OKR_GUIDE_TITLES.timeline }}</h2>
          <!-- 宽屏是表格; 窄屏(≤600px)每行变一张小卡片, 不撑破 375 -->
          <table class="og-table" data-test="okr-guide-timeline">
            <thead><tr><th>{{ $t('okrGuide.col_when') }}</th><th>{{ $t('okrGuide.col_what') }}</th><th>{{ $t('okrGuide.col_who') }}</th></tr></thead>
            <tbody>
              <tr v-for="r in OKR_GUIDE_TIMELINE" :key="r.when">
                <td class="og-td-when" :data-label="$t('okrGuide.col_when')"><strong>{{ r.when }}</strong></td>
                <td :data-label="$t('okrGuide.col_what')">{{ r.what }}</td>
                <td :data-label="$t('okrGuide.col_who')">{{ r.who }}</td>
              </tr>
            </tbody>
          </table>
        </section>

        <section id="og-rules" class="og-card" data-test="okr-guide-section-rules">
          <h2>{{ num('rules') }}. {{ OKR_GUIDE_TITLES.rules }}</h2>
          <div v-for="r in OKR_GUIDE_RULES" :key="r.title" class="og-item">
            <h3>{{ r.title }}</h3>
            <p>{{ r.body }}</p>
          </div>
        </section>

        <section id="og-faq" class="og-card" data-test="okr-guide-section-faq">
          <h2>{{ num('faq') }}. {{ OKR_GUIDE_TITLES.faq }}</h2>
          <div v-for="(f, i) in OKR_GUIDE_FAQ" :key="i" class="og-faq" :data-test="`okr-guide-faq-${i + 1}`">
            <h3>{{ $t('okrGuide.q') }}{{ f.q }}</h3>
            <p>{{ f.a }}</p>
          </div>
        </section>
      </main>
    </div>
  </div>
</template>

<script setup>
// 0.8.19 文档中心 ·《OKR 使用说明》: 内容单独成文(okrGuideContent.js), 页面只渲染; 「目标管理 → 使用说明」也指这里
import { onMounted } from 'vue'
import { Printer } from '@element-plus/icons-vue'
import { $t } from '@/i18n'
import { getBrand } from '@/api/edition.js'
import {
  OKR_GUIDE_META, OKR_GUIDE_SECTIONS, OKR_GUIDE_TITLES, OKR_GUIDE_WHERE, OKR_GUIDE_WHAT, OKR_GUIDE_FLOW,
  OKR_GUIDE_WEEKLY, OKR_GUIDE_MANAGER, OKR_GUIDE_TIMELINE, OKR_GUIDE_RULES, OKR_GUIDE_FAQ
} from './okrGuideContent.js'

const num = k => OKR_GUIDE_SECTIONS.indexOf(k) + 1
// 设置 → OKR 只有管理员进得去(路由要 system.manage + ADMIN), 其他人只显示文字
const isAdmin = (() => {
  try { return JSON.parse(localStorage.getItem('fde_internal_user') || 'null')?.role === 'ADMIN' } catch { return false }
})()

function jump(k) {
  document.getElementById(`og-${k}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function print() {
  window.print()
}

onMounted(() => {
  document.title = `${$t('okrGuide.title')} - ${getBrand().name}`
})
</script>

<style scoped>
.og-page { max-width: 1100px; margin: 0 auto; min-width: 0; }
.og-head { margin-bottom: 14px; }
.og-crumb { font-size: 12px; color: #8f8a82; }
.og-title { font-size: 24px; font-weight: 800; color: #1c1917; margin: 4px 0 4px; }
.og-meta { color: #8f8a82; font-size: 13px; margin: 0 0 10px; }
.og-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.og-card { background: #fff; border: 1px solid #eae7e2; border-radius: 12px; padding: 18px 22px; scroll-margin-top: 76px; min-width: 0; }
.og-card h2 { font-size: 18px; margin: 0 0 12px; color: #1c1917; }
.og-card h3 { font-size: 15px; margin: 0 0 4px; color: #1c1917; }
.og-card p { margin: 6px 0; line-height: 1.75; color: #33302b; font-size: 14px; overflow-wrap: anywhere; }
.og-muted { color: #8f8a82; font-size: 12px; }

.og-where { border-left: 4px solid #d2521e; margin-bottom: 16px; }
.og-where-list { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 24px; }
.og-where-list li { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; font-size: 14px; line-height: 1.6; min-width: 0; }
.og-want { color: #5c574f; }
.og-arrow { color: #b8b2a8; }
.og-go { color: #d2521e; font-weight: 600; text-decoration: none; }
.og-go:hover { text-decoration: underline; }
.og-go-text { color: #33302b; }

.og-layout { display: flex; gap: 24px; align-items: flex-start; }
.og-toc { width: 170px; flex-shrink: 0; position: sticky; top: 76px; display: flex; flex-direction: column; gap: 2px; }
.og-toc a { font-size: 13px; color: #5c574f; padding: 6px 10px; border-radius: 6px; text-decoration: none; }
.og-toc a:hover { background: #f0eee9; color: #1c1917; }
.og-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 16px; }

.og-flow { list-style: none; display: flex; flex-wrap: wrap; gap: 6px; padding: 0; margin: 0 0 10px; }
.og-flow li { font-size: 13px; background: #f6f5f2; border-radius: 999px; padding: 3px 10px; color: #33302b; }
.og-flow li + li::before { content: '→ '; color: #b8b2a8; }

.og-step { display: flex; gap: 14px; padding: 10px 0; border-top: 1px dashed #eae7e2; }
.og-step:first-of-type { border-top: none; }
.og-when { flex-shrink: 0; width: 84px; font-size: 13px; font-weight: 700; color: #d2521e; padding-top: 1px; }
.og-step-body { min-width: 0; flex: 1; }
.og-item, .og-faq { padding: 10px 0; border-top: 1px dashed #eae7e2; }
.og-item:first-of-type, .og-faq:first-of-type { border-top: none; }

.og-table { border-collapse: collapse; width: 100%; font-size: 13px; }
.og-table th, .og-table td { border: 1px solid #eae7e2; padding: 8px 10px; text-align: left; vertical-align: top; line-height: 1.6; }
.og-table th { background: #faf9f7; white-space: nowrap; }
.og-td-when { white-space: nowrap; }

@media (max-width: 860px) {
  .og-layout { flex-direction: column; gap: 12px; }
  .og-toc { position: static; width: 100%; flex-direction: row; flex-wrap: wrap; }
  .og-toc a { padding: 4px 8px; background: #f6f5f2; }
  .og-card { padding: 14px; }
  .og-where-list { grid-template-columns: minmax(0, 1fr); }
  .og-title { font-size: 20px; }
}
@media (max-width: 600px) {
  .og-step { flex-direction: column; gap: 2px; }
  .og-when { width: auto; }
  /* 时间点表改卡片 */
  .og-table thead { display: none; }
  .og-table, .og-table tbody, .og-table tr, .og-table td { display: block; width: 100%; box-sizing: border-box; }
  .og-table tr { border: 1px solid #eae7e2; border-radius: 10px; padding: 8px 12px; margin-bottom: 8px; }
  .og-table td { border: none; padding: 2px 0; white-space: normal; }
  .og-table td::before { content: attr(data-label) '：'; color: #8f8a82; font-size: 12px; }
  .og-table td.og-td-when::before { content: none; }
}
</style>

<style>
/* 打印 / 存 PDF: 只留正文(侧栏 / 顶栏 / 目录 / 按钮不打) */
@media print {
  body:has(.og-page) .sidebar,
  body:has(.og-page) .header,
  body:has(.og-page) .mobile-menu-drawer,
  body:has(.og-page) .og-page .no-print { display: none !important; }
  body:has(.og-page) .content-wrap { margin-left: 0 !important; }
  body:has(.og-page) .el-main { padding: 0 !important; overflow: visible !important; }
  .og-page .og-card { break-inside: avoid; border-color: #ccc; }
  .og-page .og-layout { display: block; }
}
</style>
