<template>
  <div v-if="checking" class="rdc rdc-checking" data-test="rd-check" data-tone="checking">
    <el-icon class="is-loading"><Loading /></el-icon>
    <span>{{ $t('reqdocCheck.checking') }}</span>
  </div>
  <div v-else-if="tone" class="rdc" :class="`rdc-${tone}`" data-test="rd-check" :data-tone="tone">
    <!-- 第一行: 结论 -->
    <div class="rdc-head">
      <span class="rdc-icon">{{ tone === 'pass' ? '✓' : tone === 'warn' ? '⚠' : '✗' }}</span>
      <div class="rdc-head-text">
        <template v-if="tone === 'reject'">
          <strong>{{ $t(context === 'submit' ? 'reqdocCheck.reject_submit' : 'reqdocCheck.reject') }}</strong>
          <code class="rdc-code" data-test="rd-check-code">{{ code }}</code>
        </template>
        <template v-else>
          <strong>{{ $t(tone === 'pass' ? 'reqdocCheck.pass' : 'reqdocCheck.warn') }}</strong>
          <span data-test="rd-check-summary">{{ $t(pass.key, pass.params) }}</span>
        </template>
      </div>
    </div>

    <!-- 拒绝: 每条原因 + 明细 + 三条建议 -->
    <div v-for="(b, i) in result.blocking" :key="`b${i}`" class="rdc-item" data-test="rd-check-blocking">
      <div class="rdc-msg">{{ messageOf(b, $t) }}</div>

      <!-- 0 功能: 文档里的全部标题 + 每个为什么没用上; 表格为什么没用上 -->
      <template v-if="b.code === 'REQDOC_NO_FUNCTIONS' && b.data">
        <div class="rdc-sub">{{ $t('reqdocCheck.headings_title', { n: (b.data.skippedHeadings || []).length }) }}</div>
        <ul v-if="(b.data.skippedHeadings || []).length" class="rdc-heads" data-test="rd-check-headings">
          <li v-for="h in b.data.skippedHeadings" :key="`${h.line}-${h.title}`">
            <code>{{ h.title }}</code>
            <span class="rdc-reason">— {{ h.reasonText || h.reason }}</span>
          </li>
        </ul>
        <div v-else class="rdc-muted">{{ $t('reqdocCheck.no_headings') }}</div>
        <template v-if="(b.data.tables || []).length">
          <div class="rdc-sub">{{ $t('reqdocCheck.tables_title', { n: b.data.tables.length }) }}</div>
          <ul class="rdc-heads" data-test="rd-check-tables">
            <li v-for="t in b.data.tables" :key="t.line">
              <code>{{ (t.header || []).join(' | ') }}</code>
              <span class="rdc-reason">— {{ t.reasonText || t.reason }}</span>
            </li>
          </ul>
        </template>
      </template>

      <!-- 同名: 已有文档链接 -->
      <div v-if="b.code === 'REQDOC_DUPLICATE_TITLE' && b.data?.url" class="rdc-dup">
        <a :href="withBase(b.data.url)" target="_blank" rel="noopener" data-test="rd-check-dup-link">{{ $t('reqdocCheck.open_existing', { no: b.data.docNo }) }} ↗</a>
      </div>

      <div v-if="suggestionsOf(b, $t).length" class="rdc-sub">{{ $t('reqdocCheck.suggestions') }}</div>
      <ol v-if="suggestionsOf(b, $t).length" class="rdc-sugs" data-test="rd-check-suggestions">
        <li v-for="(s, k) in suggestionsOf(b, $t)" :key="k">{{ s }}</li>
      </ol>
    </div>

    <!-- 建议(黄条; 严格模式下在红条里) -->
    <div v-if="tone === 'reject' && !result.blocking?.length && result.strict" class="rdc-msg" data-test="rd-check-strict">{{ $t('reqdocCheck.strict_on', { n: result.warnings.length }) }}</div>
    <ul v-if="result.warnings?.length" class="rdc-warns" data-test="rd-check-warnings">
      <li v-for="w in result.warnings" :key="w.code"><code class="rdc-wcode">{{ w.code }}</code> {{ messageOf(w, $t) }}</li>
    </ul>
    <div v-if="tone === 'warn'" class="rdc-muted">{{ $t(context === 'submit' ? 'reqdocCheck.warn_note_submit' : 'reqdocCheck.warn_note') }}</div>
    <div v-if="tone === 'reject' && context === 'write' && !blocksCreate(result, 'write')" class="rdc-muted" data-test="rd-check-write-note">{{ $t('reqdocCheck.write_note') }}</div>

    <!-- 规范 / 模板 -->
    <div v-if="tone !== 'pass'" class="rdc-links">
      <a :href="withBase(SPEC_PATH)" target="_blank" rel="noopener" data-test="rd-check-spec">{{ $t('reqdocCheck.see_spec') }} ↗</a>
      <a :href="withBase(TEMPLATE_URL)" download data-test="rd-check-template">{{ $t('reqdocCheck.download_template') }}</a>
    </div>
  </div>
</template>

<script setup>
// 0.8.0 需求文档校验结果三档: ✓ 通过(绿) / ⚠ 有建议(黄, 仍可提交) / ✗ 拒绝(红, 原因 + 明细 + 三条建议 + 规范链接)
// context: upload(上传弹窗) / write(在线写, 草稿可存) / submit(详情页提交评审)
import { computed } from 'vue'
import { Loading } from '@element-plus/icons-vue'
import { withBase } from '@/utils/base.js'
import { checkTone, rejectCode, passText, suggestionsOf, messageOf, blocksCreate, SPEC_PATH, TEMPLATE_URL } from './reqDocCheck.js'

const props = defineProps({
  result: { type: Object, default: null },
  checking: { type: Boolean, default: false },
  context: { type: String, default: 'upload' }
})
const tone = computed(() => checkTone(props.result))
const code = computed(() => rejectCode(props.result))
const pass = computed(() => passText(props.result))
</script>

<style scoped>
.rdc { border-radius: 8px; padding: 10px 12px; font-size: 13px; line-height: 1.6; border: 1px solid; margin-top: 10px; min-width: 0; overflow-wrap: anywhere; }
.rdc-checking { display: flex; align-items: center; gap: 8px; color: #5c574f; border-color: rgba(28, 25, 23, .12); background: #faf9f7; }
.rdc-pass { background: #ecfdf3; border-color: #86efac; color: #14532d; }
.rdc-warn { background: #fefce8; border-color: #fde047; color: #713f12; }
.rdc-reject { background: #fef2f2; border-color: #fca5a5; color: #7f1d1d; }
.rdc-head { display: flex; gap: 8px; align-items: flex-start; }
.rdc-icon { font-weight: 700; font-size: 15px; line-height: 1.4; flex-shrink: 0; }
.rdc-head-text { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; min-width: 0; }
.rdc-code { font-family: ui-monospace, Menlo, monospace; font-size: 12px; background: rgba(127, 29, 29, .08); padding: 0 6px; border-radius: 4px; }
.rdc-item { margin-top: 8px; padding-top: 8px; border-top: 1px dashed rgba(127, 29, 29, .2); }
.rdc-msg { font-weight: 600; }
.rdc-sub { margin-top: 6px; font-weight: 600; font-size: 12px; opacity: .85; }
.rdc-heads { margin: 4px 0 0; padding-left: 18px; max-height: 180px; overflow: auto; }
.rdc-heads li { margin: 2px 0; }
.rdc-heads code, .rdc-wcode { font-family: ui-monospace, Menlo, monospace; font-size: 12px; background: rgba(28, 25, 23, .06); padding: 0 4px; border-radius: 3px; }
.rdc-reason { opacity: .85; }
.rdc-sugs { margin: 4px 0 0; padding-left: 20px; }
.rdc-warns { margin: 6px 0 0; padding-left: 18px; }
.rdc-warns li { margin: 2px 0; }
.rdc-muted { margin-top: 6px; font-size: 12px; opacity: .8; }
.rdc-dup { margin-top: 4px; }
.rdc-links { margin-top: 8px; display: flex; gap: 14px; flex-wrap: wrap; }
.rdc a { color: inherit; font-weight: 600; text-decoration: underline; }
</style>
