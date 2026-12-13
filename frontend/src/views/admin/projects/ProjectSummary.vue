<template>
  <div class="ps-page" data-test="ps-page">
    <div class="ps-crumb">
      <router-link :to="`/admin/projects/${projectId}`" class="ps-back" data-test="ps-back">
        <el-icon><ArrowLeft /></el-icon>{{ $t('projectSummary.back') }}
      </router-link>
    </div>

    <header class="ps-head">
      <div class="ps-head-main">
        <h2 class="ps-title">{{ $t('projectSummary.title') }}</h2>
        <div v-if="data" class="ps-proj" data-test="ps-proj">{{ data.project.name }} <span class="ps-code">{{ data.project.code }}</span></div>
      </div>
      <div class="ps-head-actions">
        <!-- el-date-picker 吞 data-test, 挂在外层 -->
        <div class="ps-month" data-test="ps-month">
          <el-date-picker
            v-model="period" type="month" value-format="YYYY-MM" format="YYYY-MM" :clearable="false"
            :placeholder="$t('projectSummary.pick_month')" class="ps-month-picker" @change="onPeriodChange"
          />
        </div>
        <el-button type="primary" :icon="Share" :disabled="!data" data-test="ps-export" @click="exportOpen = true">{{ $t('projectSummary.export') }}</el-button>
      </div>
    </header>

    <el-alert v-if="error" type="error" :title="error" :closable="false" show-icon class="ps-error" />

    <div v-loading="loading" class="ps-body">
      <template v-if="data">
        <!-- 上半屏: 四个数 + 完成率 -->
        <section class="ps-stats" data-test="ps-stats">
          <div v-for="c in cards" :key="c.key" class="ps-stat" :class="c.tone" :data-test="`ps-stat-${c.key}`">
            <div class="ps-stat-num">{{ c.value }}</div>
            <div class="ps-stat-label">{{ $t(c.label) }}</div>
          </div>
          <div class="ps-rate" data-test="ps-rate">
            <div class="ps-rate-head">
              <span>{{ $t('projectSummary.rate') }}</span>
              <b data-test="ps-rate-value">{{ rateText(data.stats.rate) }}</b>
            </div>
            <el-progress :percentage="ratePercent(data.stats.rate)" :stroke-width="8" :show-text="false" :color="data.stats.rate === 100 ? '#2e7d4f' : '#d2521e'" />
            <div class="ps-rate-hint">{{ data.stats.planned ? $t('projectSummary.rate_hint', { d: data.stats.plannedDone, n: data.stats.planned }) : $t('projectSummary.rate_none') }}</div>
          </div>
        </section>

        <!-- 三块: 交付了什么 / 没交付什么 / 卡在哪 -->
        <section class="ps-blocks">
          <div class="ps-block" data-test="ps-delivered">
            <h3 class="ps-block-title ok">{{ $t('projectSummary.delivered_title') }} <em>{{ data.stats.completed }}</em></h3>
            <div v-if="!data.delivered.length" class="ps-empty">{{ $t('projectSummary.delivered_empty') }}</div>
            <div v-for="g in data.delivered" :key="g.docId || 'none'" class="ps-doc" data-test="ps-delivered-doc">
              <div class="ps-doc-head">
                <router-link v-if="g.docId" :to="`/admin/requirement-docs/${g.docId}`" class="ps-doc-link">
                  <span v-if="g.docNo" class="ps-doc-no">{{ g.docNo }}</span>{{ g.docTitle }}
                </router-link>
                <span v-else class="ps-doc-none">{{ $t('projectSummary.no_doc') }}</span>
              </div>
              <ul class="ps-list">
                <li v-for="f in g.functions" :key="f.id" class="ps-item">
                  <span class="ps-item-name">{{ f.name }}</span>
                  <span class="ps-item-meta">{{ cstMd(f.completedAt) }}<template v-if="f.assigneeName"> · {{ f.assigneeName }}</template></span>
                </li>
              </ul>
            </div>
          </div>

          <div class="ps-block" data-test="ps-not-delivered">
            <h3 class="ps-block-title warn">{{ $t('projectSummary.not_delivered_title') }} <em>{{ data.notDelivered.length }}</em></h3>
            <div v-if="!data.notDelivered.length" class="ps-empty">{{ $t('projectSummary.not_delivered_empty') }}</div>
            <ul class="ps-list">
              <li v-for="f in data.notDelivered" :key="f.id" class="ps-item ps-item-col" data-test="ps-not-delivered-item">
                <div class="ps-item-row">
                  <span class="ps-item-name">{{ f.name }}</span>
                  <span v-if="f.delayDays > 0" class="ps-delay" data-test="ps-delay">{{ $t('projectSummary.delay_days', { n: f.delayDays }) }}</span>
                </div>
                <div class="ps-item-meta">
                  <span class="ps-plan">{{ planText(f) }}</span>
                  <span>{{ reasonLine(f) }}</span>
                </div>
              </li>
            </ul>
          </div>

          <div class="ps-block" data-test="ps-blocked">
            <h3 class="ps-block-title bad">{{ $t('projectSummary.blocked_title') }} <em>{{ data.blocked.length }}</em></h3>
            <div v-if="!data.blocked.length" class="ps-empty">{{ $t('projectSummary.blocked_empty') }}</div>
            <ul class="ps-list">
              <li v-for="b in data.blocked" :key="b.id" class="ps-item ps-item-col" data-test="ps-blocked-item">
                <div class="ps-item-row">
                  <span class="ps-item-name">{{ b.name }}</span>
                  <span class="ps-item-meta">{{ $t('projectSummary.blocked_since', { d: cstMd(b.since), n: daysSince(b.since) }) }}</span>
                </div>
                <div class="ps-block-note">{{ b.note || $t('projectSummary.blocked_no_note') }}</div>
              </li>
            </ul>
          </div>
        </section>

        <!-- 一句话总结: 能写的人有输入框, 保存后只读展示; 其他人只读 -->
        <section class="ps-headline" data-test="ps-headline">
          <h3 class="ps-block-title">{{ $t('projectSummary.headline_title') }}</h3>
          <template v-if="editing">
            <el-input
              v-model="form.headline" maxlength="200" show-word-limit :placeholder="$t('projectSummary.headline_ph')"
              data-test="ps-headline-input" @keydown.enter.prevent="save"
            />
            <el-input
              v-model="form.note" type="textarea" :autosize="{ minRows: 2, maxRows: 6 }" maxlength="2000"
              :placeholder="$t('projectSummary.note_ph')" class="ps-note-input" data-test="ps-note-input"
            />
            <div class="ps-headline-actions">
              <el-button v-if="data.summary" data-test="ps-cancel" @click="editing = false">{{ $t('common.cancel') }}</el-button>
              <el-button type="primary" :loading="saving" data-test="ps-save" @click="save">{{ $t('projectSummary.save') }}</el-button>
            </div>
          </template>
          <template v-else>
            <div v-if="data.summary?.headline" class="ps-headline-text" data-test="ps-headline-text">{{ data.summary.headline }}</div>
            <div v-else class="ps-empty" data-test="ps-headline-empty">{{ $t('projectSummary.headline_empty') }}</div>
            <div v-if="data.summary?.note" class="ps-note-text" data-test="ps-note-text">{{ data.summary.note }}</div>
            <div class="ps-headline-foot">
              <span v-if="data.summary" class="ps-meta" data-test="ps-headline-meta">{{ $t('projectSummary.saved_by', { who: data.summary.updatedByName || '—', at: cstMdHm(data.summary.updatedAt) }) }}</span>
              <el-button v-if="data.canEdit" size="small" data-test="ps-edit" @click="startEdit">{{ $t('projectSummary.edit') }}</el-button>
            </div>
          </template>
        </section>
      </template>
    </div>

    <el-dialog v-model="exportOpen" :title="$t('projectSummary.export_title')" width="min(640px, 94vw)" append-to-body data-test="ps-export-dialog">
      <p class="ps-export-hint">{{ $t('projectSummary.export_hint') }}</p>
      <textarea class="ps-export-md" readonly :value="data?.markdown || ''" data-test="ps-export-md" @focus="$event.target.select()"></textarea>
      <template #footer>
        <el-button @click="exportOpen = false">{{ $t('common.close') }}</el-button>
        <el-button @click="download">{{ $t('projectSummary.download_md') }}</el-button>
        <el-button type="primary" data-test="ps-copy" @click="copy">{{ $t('projectSummary.copy') }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
// 0.7.0 P2-b 项目总结 /admin/projects/:id/summary?period=YYYY-MM
// 上半屏四个数 + 完成率; 下面三块(交付了什么 / 没交付什么 / 卡在哪); 底部一句话总结(project.edit 可写, 其他人只读);
// 右上「导出总结」→ 一段 Markdown(后端拼好, 口径与页面一致), 复制粘群。手机上三块纵向排, 导出按钮仍在页头
import { ref, reactive, computed, watch, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { ArrowLeft, Share } from '@element-plus/icons-vue'
import { fde } from '@/api/index.js'
import { planLabel } from '@/views/admin/reqdocs/reqDocUtils.js'
import {
  currentMonth, isMonth, statCards, rateText, ratePercent, cstMd, cstMdHm, daysSince, reasonOf, copyText
} from './projectSummaryUtils.js'

const { t: $t } = useI18n()
const route = useRoute()
const router = useRouter()

const projectId = computed(() => String(route.params.id))
const period = ref(isMonth(route.query.period) ? String(route.query.period) : currentMonth())
const data = ref(null)
const loading = ref(false)
const error = ref('')
const saving = ref(false)
const editing = ref(false)
const exportOpen = ref(false)
const form = reactive({ headline: '', note: '' })

const cards = computed(() => statCards(data.value?.stats))

function planText(f) {
  const p = planLabel(f)
  return p.key ? $t(p.key) : p.text
}
function reasonLine(f) {
  const r = reasonOf(f)
  const s = $t(r.key, r.params)
  return r.overdue ? `${s}${$t('projectSummary.reason_overdue_suffix')}` : s
}

function fillForm() {
  form.headline = data.value?.summary?.headline || ''
  form.note = data.value?.summary?.note || ''
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    data.value = await fde.projects.summary(projectId.value, period.value)
    fillForm()
    editing.value = !!data.value.canEdit && !data.value.summary
  } catch (e) {
    data.value = null
    error.value = e.message
  } finally {
    loading.value = false
  }
}

function onPeriodChange(v) {
  if (!isMonth(v)) return
  router.replace({ query: { ...route.query, period: v } })
}

function startEdit() {
  fillForm()
  editing.value = true
}

async function save() {
  if (saving.value) return
  saving.value = true
  try {
    data.value = await fde.projects.saveSummary(projectId.value, { period: period.value, headline: form.headline, note: form.note })
    fillForm()
    editing.value = false
    ElMessage.success($t('projectSummary.saved'))
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    saving.value = false
  }
}

async function copy() {
  const ok = await copyText(data.value?.markdown || '')
  if (ok) ElMessage.success($t('projectSummary.copied'))
  else ElMessage.warning($t('projectSummary.copy_failed'))
}

function download() {
  const md = data.value?.markdown || ''
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([md + '\n'], { type: 'text/markdown;charset=utf-8' }))
  a.download = `项目总结_${(data.value?.project?.code || projectId.value).replace(/[\\/:*?"<>|\s]+/g, '-')}_${period.value}.md`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

watch(() => [route.params.id, route.query.period], ([id, p], old) => {
  if (!id || route.name !== 'AdminProjectSummary') return
  if (old && id === old[0] && p === old[1]) return
  period.value = isMonth(p) ? String(p) : currentMonth()
  load()
})
onMounted(load)
</script>

<style scoped>
.ps-page { max-width: 1280px; min-width: 0; }
.ps-crumb { margin-bottom: 10px; font-size: 13px; }
.ps-back { display: inline-flex; align-items: center; gap: 4px; color: #5c574f; text-decoration: none; }
.ps-back:hover { color: #1c1917; }

.ps-head { display: flex; gap: 16px; align-items: flex-start; justify-content: space-between; margin-bottom: 14px; }
.ps-head-main { min-width: 0; }
.ps-title { margin: 0; font-size: 20px; color: #1c1917; }
.ps-proj { margin-top: 4px; font-size: 13px; color: #5c574f; overflow-wrap: anywhere; }
.ps-code { color: #8a847a; margin-left: 4px; }
.ps-head-actions { display: flex; gap: 8px; align-items: center; flex-shrink: 0; }
.ps-month-picker { width: 130px !important; }
.ps-error { margin-bottom: 12px; }
.ps-body { min-height: 200px; }

.ps-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)) minmax(0, 1.6fr); gap: 12px; margin-bottom: 14px; }
.ps-stat, .ps-rate { background: #fff; border: 1px solid rgba(28, 25, 23, .08); border-radius: 12px; padding: 14px 16px; }
.ps-stat-num { font-size: 28px; font-weight: 700; line-height: 1.1; color: #1c1917; font-variant-numeric: tabular-nums; }
.ps-stat-label { margin-top: 6px; font-size: 13px; color: #5c574f; }
.ps-stat.ok .ps-stat-num { color: #2e7d4f; }
.ps-stat.warn .ps-stat-num { color: #b45309; }
.ps-stat.bad .ps-stat-num { color: #c2410c; }
.ps-rate { display: flex; flex-direction: column; justify-content: center; gap: 8px; }
.ps-rate-head { display: flex; justify-content: space-between; align-items: baseline; font-size: 13px; color: #5c574f; }
.ps-rate-head b { font-size: 24px; color: #1c1917; font-variant-numeric: tabular-nums; }
.ps-rate-hint { font-size: 12px; color: #8a847a; }

.ps-blocks { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-bottom: 14px; align-items: start; }
.ps-block, .ps-headline { background: #fff; border: 1px solid rgba(28, 25, 23, .08); border-radius: 12px; padding: 14px 16px; min-width: 0; }
.ps-block-title { margin: 0 0 10px; font-size: 15px; color: #1c1917; display: flex; align-items: center; gap: 6px; }
.ps-block-title::before { content: ''; width: 4px; height: 14px; border-radius: 2px; background: #8a847a; }
.ps-block-title.ok::before { background: #2e7d4f; }
.ps-block-title.warn::before { background: #d97706; }
.ps-block-title.bad::before { background: #c2410c; }
.ps-block-title em { font-style: normal; font-size: 12px; color: #8a847a; font-weight: 500; }
.ps-empty { font-size: 13px; color: #a8a29e; padding: 6px 0; }
.ps-doc + .ps-doc { margin-top: 10px; }
.ps-doc-head { font-size: 13px; font-weight: 600; margin-bottom: 4px; overflow-wrap: anywhere; }
.ps-doc-link { color: #1c1917; text-decoration: none; }
.ps-doc-link:hover { color: #d2521e; }
.ps-doc-no { color: #8a847a; font-weight: 500; margin-right: 6px; }
.ps-doc-none { color: #8a847a; }
.ps-list { list-style: none; margin: 0; padding: 0; }
.ps-item { display: flex; justify-content: space-between; gap: 8px; padding: 6px 0; border-bottom: 1px dashed rgba(28, 25, 23, .08); font-size: 13px; }
.ps-item:last-child { border-bottom: 0; }
.ps-item-col { flex-direction: column; gap: 3px; }
.ps-item-row { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
.ps-item-name { color: #1c1917; min-width: 0; overflow-wrap: anywhere; }
.ps-item-meta { color: #8a847a; font-size: 12px; flex-shrink: 0; display: flex; gap: 8px; flex-wrap: wrap; }
.ps-plan { background: #f3efe8; color: #5c574f; border-radius: 4px; padding: 0 6px; }
.ps-delay { color: #c2410c; font-size: 12px; font-weight: 600; flex-shrink: 0; }
.ps-block-note { font-size: 12px; color: #9a3412; background: #fff7ed; border-radius: 6px; padding: 4px 8px; overflow-wrap: anywhere; }

.ps-headline .el-input + .ps-note-input { margin-top: 8px; }
.ps-headline-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px; }
.ps-headline-text { font-size: 16px; font-weight: 600; color: #1c1917; line-height: 1.6; overflow-wrap: anywhere; }
.ps-note-text { margin-top: 6px; font-size: 13px; color: #5c574f; white-space: pre-wrap; overflow-wrap: anywhere; }
.ps-headline-foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: 10px; }
.ps-meta { font-size: 12px; color: #8a847a; }

.ps-export-hint { margin: 0 0 8px; font-size: 13px; color: #5c574f; }
.ps-export-md { width: 100%; min-height: 280px; box-sizing: border-box; font: 13px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; border: 1px solid rgba(28, 25, 23, .15); border-radius: 8px; padding: 10px; resize: vertical; color: #1c1917; background: #faf9f7; }

@media (max-width: 1024px) {
  .ps-stats { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .ps-rate { grid-column: 1 / -1; }
  .ps-blocks { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 640px) {
  .ps-head { flex-direction: column; gap: 10px; }
  .ps-head-actions { width: 100%; }
  .ps-month { flex: 1; min-width: 0; }
  .ps-month-picker { width: 100% !important; }
  .ps-title { font-size: 18px; }
  .ps-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .ps-stat { padding: 10px 12px; }
  .ps-stat-num { font-size: 22px; }
}
</style>
