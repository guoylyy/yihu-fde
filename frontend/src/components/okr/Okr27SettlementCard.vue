<template>
  <!-- 0.8.14 OKR-19 周结算卡: 我的本周选过去的周 → 页面顶部; 团队页某人「上周结算」→ 弹窗里只读。
       三块卡片(功能 / 文档 / 工时)+ 计划 vs 实际表(show-items)+ 补充说明(本人可写, ≤500 字)。
       数字来自 GET /week-settlement: 已结算的周取结算快照, 没结算的实时算; 功能 = 本周变 DONE / VERIFIED 的本人功能(带验收状态) -->
  <section class="sc" v-loading="loading" data-test="okr27-card">
    <header class="sc-head">
      <h3 class="sc-title">{{ $t('okr27.card.title') }}</h3>
      <el-tag v-if="card?.settled" size="small" type="success" effect="plain" data-test="okr27-card-settled">{{ $t('okr27.card.settled_at', { p0: fmtTime(card.settledAt || card.plan?.settledAt) }) }}</el-tag>
      <small v-else-if="card" class="sc-dim" data-test="okr27-card-live">{{ $t('okr27.card.live') }}</small>
      <el-tag v-if="readonly" size="small" type="info" effect="plain">{{ $t('okr27.card.readonly') }}</el-tag>
    </header>
    <p v-if="error" class="sc-bar is-danger" role="alert" data-test="okr27-card-error">{{ error }}</p>
    <template v-if="card">
      <p v-if="card.unsubmitted" class="sc-bar is-warn" data-test="okr27-card-unsubmitted">{{ $t('okr27.card.unsubmitted') }}</p>

      <div class="sc-blocks">
        <!-- 功能 -->
        <article class="sc-block" data-test="okr27-card-features">
          <div class="sc-num"><b data-test="okr27-card-features-n">{{ blocks[0].value }}</b><span>{{ $t('okr27.card.features') }}</span></div>
          <p class="sc-parts">
            <span v-for="[k, v] in blocks[0].parts" :key="k" :class="`is-${k}`">{{ $t(`okr27.card.part.${k}`) }} {{ v }}</span>
          </p>
          <p v-if="!card.features.items.length" class="sc-empty">{{ $t('okr27.card.no_features') }}</p>
          <ul v-else class="sc-list">
            <li v-for="f in card.features.items" :key="f.id" class="sc-row" :data-test="`okr27-card-feature-${f.id}`">
              <span class="sc-name">{{ f.title }}<small class="sc-dim"> · {{ f.project?.name }}</small></span>
              <el-tag size="small" :type="ACCEPTANCE_TONE[f.acceptance]" effect="plain">{{ $t(`okr27.card.acceptance.${f.acceptance}`) }}</el-tag>
            </li>
          </ul>
        </article>
        <!-- 文档 -->
        <article class="sc-block" data-test="okr27-card-docs">
          <div class="sc-num"><b data-test="okr27-card-docs-n">{{ blocks[1].value }}</b><span>{{ $t('okr27.card.docs') }}</span></div>
          <p class="sc-parts">
            <span v-for="[k, v] in blocks[1].parts" :key="k">{{ $t(`okr27.card.part.${k}`) }} {{ v }}</span>
          </p>
          <p v-if="!card.docs.items.length" class="sc-empty">{{ $t('okr27.card.no_docs') }}</p>
          <ul v-else class="sc-list">
            <li v-for="d in card.docs.items" :key="d.id" class="sc-row" :data-test="`okr27-card-doc-${d.id}`">
              <span class="sc-name">{{ d.docNo }} {{ d.title }}</span>
              <span class="sc-tags"><el-tag v-for="k in docEventKeys(d)" :key="k" size="small" type="success" effect="plain">{{ $t(k) }}</el-tag></span>
            </li>
          </ul>
        </article>
        <!-- 工时 -->
        <article class="sc-block" data-test="okr27-card-hours">
          <div class="sc-num"><b data-test="okr27-card-hours-n">{{ blocks[2].value }}</b><span>{{ $t('okr27.card.hours') }}</span></div>
          <p class="sc-parts">
            <span v-for="[k, v] in blocks[2].parts" :key="k" :class="`is-${k}`">{{ $t(`okr27.card.part.${k}`) }} {{ v }}</span>
          </p>
          <h4 class="sc-sub">{{ $t('okr27.card.by_project') }}</h4>
          <ul class="sc-list sc-compact">
            <li v-for="r in projectRows" :key="r.key" class="sc-row" :data-test="`okr27-card-proj-${r.key}`"><span class="sc-name">{{ r.label }}</span><b>{{ fmtH(r.hours) }}</b></li>
          </ul>
          <h4 class="sc-sub">{{ $t('okr27.card.by_kr') }}</h4>
          <ul class="sc-list sc-compact">
            <li v-for="r in krRows" :key="r.key" class="sc-row" :data-test="`okr27-card-kr-${r.key}`"><span class="sc-name">{{ r.label }}</span><b>{{ fmtH(r.hours) }}</b></li>
          </ul>
        </article>
      </div>

      <!-- 计划 vs 实际(团队页弹窗里显示; 我的本周页面下方已有完整的条目表) -->
      <div v-if="showItems && card.items.length" class="sc-items" data-test="okr27-card-items">
        <h4 class="sc-sub">{{ $t('okr27.card.plan_vs_actual') }}</h4>
        <ul class="sc-list">
          <li v-for="it in card.items" :key="it.itemId" class="sc-row sc-item">
            <span class="sc-name">{{ it.label }}<small v-if="it.kr" class="sc-dim"> · {{ it.kr.title }}</small></span>
            <span class="sc-h">{{ fmtH(it.plannedHours) }} → {{ fmtH(it.actualHours) }}<small class="sc-dim"> ({{ fmtDiff(it.diff) }})</small></span>
          </li>
        </ul>
      </div>

      <!-- 补充说明 -->
      <div class="sc-note" data-test="okr27-card-note">
        <h4 class="sc-sub">{{ $t('okr27.card.note') }}</h4>
        <template v-if="editable">
          <el-input v-model="noteText" type="textarea" :rows="3" maxlength="500" show-word-limit :placeholder="$t('okr27.card.note_ph')" data-test="okr27-card-note-input" />
          <div class="sc-note-btns">
            <el-button type="primary" size="small" :loading="saving" data-test="okr27-card-note-save" @click="saveNote">{{ $t('okr27.card.note_save') }}</el-button>
          </div>
        </template>
        <p v-else class="sc-note-text" data-test="okr27-card-note-text">{{ card.note?.content || $t('okr27.card.note_empty') }}</p>
      </div>
    </template>
  </section>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { fmtH, fmtDiff } from '@/views/okr/okr27Week.js'
import { ACCEPTANCE_TONE, cardBlocks, hoursKrRows, hoursProjectRows, docEventKeys } from '@/views/okr/okr27Review.js'

const props = defineProps({
  week: { type: String, required: true },
  userId: { type: String, default: '' },
  readonly: Boolean,
  showItems: Boolean,
  // 测试 / 预取: 直接给数据就不请求
  initial: { type: Object, default: null }
})
const card = ref(props.initial)
const loading = ref(false)
const error = ref('')
const saving = ref(false)
const noteText = ref(props.initial?.note?.content || '')
const blocks = computed(() => cardBlocks(card.value))
const krRows = computed(() => hoursKrRows(card.value, $t))
const projectRows = computed(() => hoursProjectRows(card.value))
const editable = computed(() => !props.readonly && !!card.value?.can?.note)
const fmtTime = v => (v ? new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }).replace(/:\d\d$/, '') : '')

async function load() {
  if (props.initial) { card.value = props.initial; noteText.value = props.initial.note?.content || ''; return }
  loading.value = true
  error.value = ''
  try {
    card.value = await fde.okr27.weekSettlement(props.week, props.userId || undefined)
    noteText.value = card.value.note?.content || ''
  } catch (e) { card.value = null; error.value = e.message } finally { loading.value = false }
}

async function saveNote() {
  saving.value = true
  try {
    const r = await fde.okr27.saveSettlementNote(props.week, noteText.value.trim())
    card.value = { ...card.value, note: r.note }
    ElMessage.success($t('okr27.card.note_saved'))
  } catch (e) { ElMessage.error(e.message) } finally { saving.value = false }
}

watch(() => [props.week, props.userId], load, { immediate: true })
defineExpose({ card, load, saveNote, noteText })
</script>

<style scoped>
.sc { border: 1px solid var(--el-color-primary-light-7); border-radius: 12px; padding: 12px; margin-bottom: 14px; background: var(--el-bg-color); box-sizing: border-box; min-width: 0; }
.sc-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
.sc-title { margin: 0; font-size: 16px; }
.sc-dim { color: var(--el-text-color-secondary); font-size: 12px; }
.sc-bar { margin: 0 0 8px; padding: 6px 10px; border-radius: 8px; font-size: 13px; }
.sc-bar.is-warn { background: var(--el-color-warning-light-9); color: var(--el-color-warning-dark-2); }
.sc-bar.is-danger { background: var(--el-color-danger-light-9); color: var(--el-color-danger); }
.sc-blocks { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.sc-block { border: 1px solid var(--el-border-color-lighter); border-radius: 10px; padding: 10px; min-width: 0; }
.sc-num { display: flex; align-items: baseline; gap: 6px; }
.sc-num b { font-size: 24px; font-variant-numeric: tabular-nums; }
.sc-num span { color: var(--el-text-color-secondary); font-size: 13px; }
.sc-parts { display: flex; flex-wrap: wrap; gap: 4px 10px; margin: 4px 0 6px; font-size: 12px; color: var(--el-text-color-regular); }
.sc-parts .is-rejected { color: var(--el-color-danger); }
.sc-parts .is-pending { color: var(--el-color-warning-dark-2); }
.sc-parts .is-unplanned { color: var(--el-text-color-secondary); }
.sc-sub { margin: 8px 0 4px; font-size: 12px; color: var(--el-text-color-secondary); font-weight: 500; }
.sc-empty { color: var(--el-text-color-secondary); font-size: 12px; margin: 4px 0; }
.sc-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.sc-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; font-size: 13px; padding: 4px 0; border-top: 1px dashed var(--el-border-color-lighter); }
.sc-compact .sc-row { padding: 2px 0; }
.sc-name { min-width: 0; word-break: break-word; }
.sc-tags { display: flex; gap: 4px; flex-wrap: wrap; justify-content: flex-end; }
.sc-h { white-space: nowrap; font-variant-numeric: tabular-nums; }
.sc-items { margin-top: 10px; }
.sc-note { margin-top: 10px; }
.sc-note-btns { display: flex; justify-content: flex-end; margin-top: 6px; }
.sc-note-text { margin: 0; font-size: 13px; white-space: pre-wrap; word-break: break-word; color: var(--el-text-color-regular); }
@media (max-width: 767px) {
  .sc-blocks { grid-template-columns: 1fr; }
  .sc-item { flex-direction: column; gap: 2px; }
  .sc-note-btns :deep(.el-button) { width: 100%; min-height: 44px; }
}
</style>
