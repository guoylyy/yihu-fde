<template>
  <div class="rs-page" data-test="reqdoc-spec">
    <header class="rs-head">
      <div class="rs-crumb">{{ $t('nav.docs_center') }} / {{ $t('reqdocSpec.title') }}</div>
      <h1 class="rs-title">{{ $t('reqdocSpec.title') }}</h1>
      <p class="rs-sub">{{ $t('reqdocSpec.subtitle') }}</p>
      <div class="rs-actions">
        <a :href="templateHref" download="reqdoc-template.md" class="rs-btn-link" data-test="spec-download-top">
          <el-button type="primary" :icon="Download">{{ $t('reqdocSpec.download_template') }}</el-button>
        </a>
        <el-button :icon="Upload" data-test="spec-go-upload" @click="goUpload">{{ $t('reqdocSpec.go_upload') }}</el-button>
      </div>
    </header>

    <div class="rs-layout">
      <!-- 页内目录(宽屏吸顶; 窄屏横排) -->
      <nav class="rs-toc" data-test="spec-toc">
        <a v-for="(k, i) in SPEC_SECTIONS" :key="k" :href="`#rs-${k}`" @click.prevent="jump(k)">{{ NUMS[i] }} {{ $t(`reqdocSpec.sec.${k}`) }}</a>
      </nav>

      <main class="rs-main">
        <!-- ① 一句话结论 -->
        <section id="rs-summary" class="rs-card rs-summary" data-test="spec-section-summary">
          <h2>{{ num('summary') }} {{ $t('reqdocSpec.sec.summary') }}</h2>
          <p v-for="(l, i) in SPEC_SUMMARY" :key="i">{{ l }}</p>
          <!-- 0.8.22 老板 12-27「需求文档需要上传了验收材料，才能标记上线」 -->
          <p class="rs-launch-rule" data-test="spec-launch-rule">{{ $t('reqdocSpec.launch_rule') }}</p>
        </section>

        <!-- ② 必备结构 -->
        <section id="rs-structure" class="rs-card" data-test="spec-section-structure">
          <h2>{{ num('structure') }} {{ $t('reqdocSpec.sec.structure') }}</h2>
          <div class="rs-code-wrap">
            <pre class="rs-code" data-test="spec-skeleton">{{ SPEC_SKELETON }}</pre>
            <el-button size="small" class="rs-copy" data-test="spec-copy-skeleton" @click="copy(SPEC_SKELETON, 'skeleton')">
              {{ copied === 'skeleton' ? $t('reqdocSpec.copied') : $t('reqdocSpec.copy') }}
            </el-button>
          </div>
          <ul class="rs-notes">
            <li>{{ $t('reqdocSpec.structure_note_heading') }}</li>
            <li>{{ $t('reqdocSpec.structure_note_row') }}</li>
          </ul>
          <div class="rs-table-wrap">
            <table class="rs-table" data-test="spec-columns">
              <thead><tr><th>{{ $t('reqdocSpec.col') }}</th><th>{{ $t('reqdocSpec.col_need') }}</th><th>{{ $t('reqdocSpec.col_rule') }}</th></tr></thead>
              <tbody>
                <tr v-for="c in SPEC_COLUMNS" :key="c.col">
                  <td class="nowrap"><strong>{{ c.col }}</strong></td>
                  <td class="nowrap"><el-tag size="small" :type="c.need === '必须' ? 'danger' : c.need === '建议' ? 'warning' : 'info'" effect="plain">{{ c.need }}</el-tag></td>
                  <td>{{ c.rule }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <!-- ③ 0.8.1 交互要求怎么写: 七个要素各一条示例 + 正例 / 反例 -->
        <section id="rs-interaction" class="rs-card rs-ix" data-test="spec-section-interaction">
          <h2>{{ num('interaction') }} {{ $t('reqdocSpec.sec.interaction') }}</h2>
          <p class="rs-lead">{{ $t('reqdocSpec.interaction_lead') }}</p>
          <div class="rs-table-wrap">
            <table class="rs-table" data-test="spec-ix-elements">
              <thead><tr><th>{{ $t('reqdocSpec.ix_element') }}</th><th>{{ $t('reqdocSpec.ix_example') }}</th></tr></thead>
              <tbody>
                <tr v-for="e in SPEC_INTERACTION.elements" :key="e.el"><td class="nowrap"><strong>{{ e.el }}</strong></td><td>{{ e.example }}</td></tr>
              </tbody>
            </table>
          </div>
          <div class="rs-ix-pair">
            <article class="rs-ix-good" data-test="spec-ix-good">
              <div class="rs-bad-head"><span class="rs-ok">✓</span><h3>{{ $t('reqdocSpec.ix_good') }} · {{ SPEC_INTERACTION.good.title }}</h3></div>
              <p>{{ SPEC_INTERACTION.good.text }}</p>
            </article>
            <article class="rs-bad" data-test="spec-ix-bad">
              <div class="rs-bad-head"><span class="rs-x">✗</span><h3>{{ $t('reqdocSpec.ix_bad') }} · {{ SPEC_INTERACTION.bad.title }}</h3><code class="rs-bad-code">W_NO_INTERACTION</code></div>
              <pre class="rs-code rs-code-sm">{{ SPEC_INTERACTION.bad.text }}</pre>
              <p><strong>{{ $t('reqdocSpec.ix_bad_why') }}</strong>{{ SPEC_INTERACTION.bad.why }}</p>
            </article>
          </div>
        </section>

        <!-- ④ 可接受的等价写法 -->
        <section id="rs-alternatives" class="rs-card" data-test="spec-section-alternatives">
          <h2>{{ num('alternatives') }} {{ $t('reqdocSpec.sec.alternatives') }}</h2>
          <p class="rs-lead">{{ $t('reqdocSpec.alternatives_lead') }}</p>
          <div v-for="a in SPEC_ALTERNATIVES" :key="a.title" class="rs-alt">
            <h3>{{ a.title }}</h3>
            <p>{{ a.body }}</p>
            <pre v-if="a.code" class="rs-code rs-code-sm">{{ a.code }}</pre>
          </div>
        </section>

        <!-- ④ 常见不合格示例 -->
        <section id="rs-bad" class="rs-card" data-test="spec-section-bad">
          <h2>{{ num('bad') }} {{ $t('reqdocSpec.sec.bad') }}</h2>
          <div class="rs-bad-grid">
            <article v-for="(b, i) in SPEC_BAD_EXAMPLES" :key="b.key" class="rs-bad" :data-test="`spec-bad-${i + 1}`">
              <div class="rs-bad-head">
                <span class="rs-x">✗</span>
                <h3>{{ b.title }}</h3>
                <code class="rs-bad-code">{{ b.code }}</code>
              </div>
              <pre class="rs-code rs-code-sm">{{ b.sample }}</pre>
              <p><strong>{{ $t('reqdocSpec.why') }}</strong>{{ b.why }}</p>
              <p><strong>{{ $t('reqdocSpec.fix') }}</strong>{{ b.fix }}</p>
            </article>
          </div>
        </section>

        <!-- ⑤ Skill 描述 -->
        <section id="rs-skill" class="rs-card" data-test="spec-section-skill">
          <h2>{{ num('skill') }} {{ $t('reqdocSpec.sec.skill') }}</h2>
          <p class="rs-lead">{{ $t('reqdocSpec.skill_lead') }}</p>
          <div class="rs-code-wrap">
            <pre class="rs-code rs-skill" data-test="spec-skill">{{ SPEC_SKILL }}</pre>
          </div>
          <div class="rs-skill-actions">
            <el-button data-test="spec-copy-skill" @click="copy(SPEC_SKILL, 'skill')">
              {{ copied === 'skill' ? $t('reqdocSpec.copied') : $t('reqdocSpec.copy_skill') }}
            </el-button>
            <el-button v-if="aiOn" type="primary" :icon="MagicStick" data-test="spec-ai-write" @click="writeWithAi">{{ $t('reqdocSpec.ai_write') }}</el-button>
            <span v-else class="rs-muted" data-test="spec-ai-off">{{ $t('reqdocSpec.ai_off') }}</span>
          </div>
          <p class="rs-muted">{{ $t('reqdocSpec.skill_save_hint') }}</p>
        </section>

        <!-- ⑥ 模板下载 -->
        <section id="rs-template" class="rs-card" data-test="spec-section-template">
          <h2>{{ num('template') }} {{ $t('reqdocSpec.sec.template') }}</h2>
          <p>{{ $t('reqdocSpec.template_lead') }}</p>
          <a :href="templateHref" download="reqdoc-template.md" class="rs-btn-link" data-test="spec-download">
            <el-button type="primary" :icon="Download">reqdoc-template.md</el-button>
          </a>
          <span class="rs-muted rs-tpl-path">GET {{ TEMPLATE_URL }}</span>
        </section>

        <!-- ⑦ 校验规则清单(服务端为准) -->
        <section id="rs-rules" class="rs-card" data-test="spec-section-rules">
          <h2>{{ num('rules') }} {{ $t('reqdocSpec.sec.rules') }}</h2>
          <p class="rs-lead">{{ $t('reqdocSpec.rules_lead') }}</p>
          <div class="rs-strict" :class="{ on: strict }" data-test="spec-strict">
            {{ strict ? $t('reqdocSpec.strict_on') : $t('reqdocSpec.strict_off') }}
            <router-link v-if="isAdmin" to="/admin/settings?tab=reqdoc" data-test="spec-strict-link">{{ $t('reqdocSpec.strict_where') }}</router-link>
            <span v-else class="rs-muted">{{ $t('reqdocSpec.strict_admin_only') }}</span>
          </div>
          <div class="rs-table-wrap">
            <table class="rs-table" data-test="spec-rules">
              <thead><tr><th>{{ $t('reqdocSpec.rule_effect') }}</th><th>code</th><th>{{ $t('reqdocSpec.rule_when') }}</th></tr></thead>
              <tbody>
                <tr v-for="r in rules" :key="r.code" :data-level="r.level">
                  <td class="nowrap">
                    <el-tag size="small" :type="r.level === 'BLOCK' ? 'danger' : 'warning'" effect="dark">{{ r.level === 'BLOCK' ? $t('reqdocSpec.will_reject') : $t('reqdocSpec.will_warn') }}</el-tag>
                    <div v-if="r.level === 'WARN'" class="rs-muted rs-strict-note">{{ $t('reqdocSpec.strict_rejects') }}</div>
                  </td>
                  <td><code>{{ r.code }}</code><div class="rs-rule-title">{{ r.title }}</div></td>
                  <td>{{ r.when }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="rs-muted">{{ $t('reqdocSpec.rules_when_checked') }}</p>
        </section>
      </main>
    </div>
  </div>
</template>

<script setup>
// 0.8.0 文档中心 ·《需求文档规范》: 结论 / 必备结构 + 可复制模板 / 等价写法 / 4 个反例 / Skill 描述(可复制、可塞进 AI 助手) / 模板下载 / 校验规则
// 老板 2026-12-13:「文档中心里要加上需求文档的要求和示例, 以及 skill 描述」
import { ref, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { Download, Upload, MagicStick } from '@element-plus/icons-vue'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { moduleEnabled, getBrand } from '@/api/edition.js'
import { withBase } from '@/utils/base.js'
import { useAssistant } from '@/composables/useAssistant.js'
import { copyText } from '@/views/admin/projects/projectSummaryUtils.js'
import { TEMPLATE_URL } from '@/views/admin/reqdocs/reqDocCheck.js'
import {
  SPEC_SUMMARY, SPEC_SKELETON, SPEC_COLUMNS, SPEC_ALTERNATIVES, SPEC_BAD_EXAMPLES, SPEC_SKILL, FALLBACK_RULES, SPEC_SECTIONS, SPEC_INTERACTION
} from './reqDocSpecContent.js'

const NUMS = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧']
// 0.8.1 序号跟着目录走(中间插了「交互要求怎么写」)
const num = k => NUMS[SPEC_SECTIONS.indexOf(k)]
const router = useRouter()
const { prefill } = useAssistant()
const rules = ref(FALLBACK_RULES)
const strict = ref(false)
const copied = ref('')
const templateHref = withBase(TEMPLATE_URL)
const aiOn = computed(() => moduleEnabled('agent'))
const isAdmin = (() => {
  try { return JSON.parse(localStorage.getItem('fde_internal_user') || 'null')?.role === 'ADMIN' } catch { return false }
})()

async function copy(text, which) {
  if (await copyText(text)) {
    copied.value = which
    ElMessage.success($t('reqdocSpec.copied'))
    setTimeout(() => { if (copied.value === which) copied.value = '' }, 2000)
  } else {
    ElMessage.warning($t('reqdocSpec.copy_failed'))
  }
}

function writeWithAi() {
  prefill(SPEC_SKILL)
}

function goUpload() {
  router.push('/admin/requirement-docs/new')
}

function jump(k) {
  document.getElementById(`rs-${k}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

onMounted(async () => {
  document.title = `${$t('reqdocSpec.title')} - ${getBrand().name}`
  try {
    const d = await fde.requirementDocs.validationRules()
    if (Array.isArray(d?.rules) && d.rules.length) rules.value = d.rules
    strict.value = !!d?.strict
  } catch { /* 取不到用兜底清单 */ }
})
</script>

<style scoped>
.rs-page { max-width: 1160px; margin: 0 auto; min-width: 0; }
.rs-head { margin-bottom: 16px; }
.rs-crumb { font-size: 12px; color: #8f8a82; }
.rs-title { font-size: 24px; font-weight: 800; color: #1c1917; margin: 4px 0 6px; }
.rs-sub { color: #5c574f; font-size: 14px; margin: 0 0 12px; }
.rs-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.rs-btn-link { text-decoration: none; }
.rs-layout { display: flex; gap: 24px; align-items: flex-start; }
.rs-toc { width: 180px; flex-shrink: 0; position: sticky; top: 76px; display: flex; flex-direction: column; gap: 2px; }
.rs-toc a { font-size: 13px; color: #5c574f; padding: 6px 10px; border-radius: 6px; text-decoration: none; }
.rs-toc a:hover { background: #f0eee9; color: #1c1917; }
.rs-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 16px; }
.rs-card { background: #fff; border: 1px solid #eae7e2; border-radius: 12px; padding: 20px 24px; scroll-margin-top: 76px; min-width: 0; }
.rs-card h2 { font-size: 18px; margin: 0 0 12px; color: #1c1917; }
.rs-card h3 { font-size: 15px; margin: 0 0 4px; color: #1c1917; }
.rs-card p { margin: 6px 0; line-height: 1.75; color: #33302b; font-size: 14px; }
.rs-summary { border-left: 4px solid #d2521e; }
.rs-summary p { font-size: 15px; }
.rs-summary .rs-launch-rule { margin-top: 10px; padding: 8px 12px; border-radius: 6px; background: #fffaeb; color: #7a4a00; font-size: 14px; }
.rs-lead { color: #5c574f !important; }
.rs-muted { color: #8f8a82; font-size: 12px; }
.rs-code-wrap { position: relative; }
.rs-code { background: #1c1917; color: #f5f3ef; border-radius: 10px; padding: 14px 16px; font-family: ui-monospace, Menlo, monospace; font-size: 13px; line-height: 1.6; overflow-x: auto; margin: 8px 0; white-space: pre; }
.rs-code-sm { font-size: 12px; padding: 10px 12px; }
.rs-skill { white-space: pre-wrap; word-break: break-word; }
.rs-copy { position: absolute; top: 8px; right: 8px; }
.rs-notes { margin: 8px 0; padding-left: 20px; font-size: 13px; color: #5c574f; line-height: 1.7; }
.rs-table-wrap { max-width: 100%; overflow-x: auto; }
.rs-table { border-collapse: collapse; width: 100%; font-size: 13px; margin: 8px 0; }
.rs-table th, .rs-table td { border: 1px solid #eae7e2; padding: 8px 10px; text-align: left; vertical-align: top; line-height: 1.6; }
.rs-table th { background: #faf9f7; white-space: nowrap; }
.rs-table code { font-family: ui-monospace, Menlo, monospace; font-size: 12px; background: #f0eee9; padding: 1px 5px; border-radius: 4px; word-break: break-all; }
.nowrap { white-space: nowrap; }
.rs-alt { padding: 10px 0; border-top: 1px dashed #eae7e2; }
.rs-alt:first-of-type { border-top: none; }
.rs-bad-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.rs-bad { border: 1px solid #fecaca; background: #fffafa; border-radius: 10px; padding: 12px 14px; min-width: 0; }
.rs-bad-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.rs-x { color: #b91c1c; font-weight: 800; }
.rs-bad-code { font-family: ui-monospace, Menlo, monospace; font-size: 11px; background: #fee2e2; color: #7f1d1d; padding: 1px 6px; border-radius: 4px; }
.rs-bad p { font-size: 13px !important; }
.rs-skill-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 6px 0; }
.rs-skill-actions .el-button + .el-button { margin-left: 0; }
.rs-tpl-path { margin-left: 10px; font-family: ui-monospace, Menlo, monospace; }
.rs-strict { font-size: 13px; padding: 8px 12px; border-radius: 8px; background: #f6f5f2; color: #5c574f; margin: 6px 0 10px; display: flex; gap: 10px; flex-wrap: wrap; }
.rs-strict.on { background: #fef2f2; color: #7f1d1d; }
.rs-strict a { color: #d2521e; }
.rs-strict-note { margin-top: 4px; white-space: normal; }
.rs-rule-title { font-size: 12px; color: #5c574f; margin-top: 2px; }
/* 0.8.1 交互要求 */
.rs-ix { border-left: 4px solid #2e7d4f; }
.rs-ix-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 10px; }
.rs-ix-good { border: 1px solid #bbf7d0; background: #f6fef9; border-radius: 10px; padding: 12px 14px; min-width: 0; }
.rs-ix-good p { font-size: 13px !important; }
.rs-ok { color: #15803d; font-weight: 800; }

@media (max-width: 860px) {
  .rs-layout { flex-direction: column; gap: 12px; }
  .rs-toc { position: static; width: 100%; flex-direction: row; flex-wrap: wrap; }
  .rs-toc a { padding: 4px 8px; background: #f6f5f2; }
  .rs-card { padding: 16px 14px; }
  .rs-bad-grid, .rs-ix-pair { grid-template-columns: minmax(0, 1fr); }
  .rs-title { font-size: 20px; }
}
</style>
