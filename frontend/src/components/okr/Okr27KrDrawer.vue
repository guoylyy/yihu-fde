<template>
  <!-- 0.8.11 KR 明细抽屉(OKR-14): 撑起这个数字的明细 —— 功能(状态 / 验收)· 工时(每周投入 + 逐条)· 周规划条目; 每行能点进对应页面。
       数字来自 GET /api/okr/v27/krs/:id/breakdown(工时合计 = AUTO_HOURS 实际值, 验收功能数 = AUTO_FEATURES 的值) -->
  <el-drawer
    :model-value="modelValue" :size="mobile ? '100%' : '640px'" append-to-body class="okr27-kr-drawer" data-test="okr27-kr-drawer"
    :title="data?.kr?.title || $t('okr27.tree.detail')" @update:model-value="v => $emit('update:modelValue', v)" @open="load"
  >
    <div v-loading="loading" class="kd">
      <p v-if="error" class="kd-bar is-danger" role="alert" data-test="okr27-kr-drawer-error">{{ error }}</p>
      <template v-if="data">
        <div class="kd-head" data-test="okr27-kr-drawer-head">
          <small class="kd-dim">{{ data.kr.objectiveTitle }} · {{ data.period.key }}</small>
          <div class="kd-sum">
            <b :class="toneClass(data.calc?.tone)" data-test="okr27-kr-drawer-pct">{{ badge.main }}</b>
            <span class="kd-formula">{{ formulaText(data.calc, $t) }}</span>
            <el-tag v-if="badge.settled" size="small" type="info" effect="plain" data-test="okr27-kr-drawer-settled">🔒 {{ $t('okr27.tree.settled_short') }}</el-tag>
            <el-tag v-else-if="badge.pending" size="small" type="warning" effect="plain">{{ badge.pending }}</el-tag>
          </div>
        </div>

        <el-tabs v-model="tab" class="kd-tabs">
          <el-tab-pane :label="$t('okr27.tree.tab_tasks', { p0: data.tasks.length })" name="tasks" data-test="okr27-kr-tab-tasks">
            <p v-if="!data.tasks.length" class="kd-empty">{{ $t('okr27.tree.no_tasks') }}</p>
            <ul v-else class="kd-list">
              <li v-for="t in data.tasks" :key="t.id" class="kd-row" :data-test="`okr27-kr-task-${t.id}`">
                <router-link :to="taskLink(t.id)" class="kd-title">{{ t.title }}</router-link>
                <small class="kd-dim">{{ t.project?.name || '' }}<template v-if="t.doc"> · {{ t.doc.docNo }}</template></small>
                <span class="kd-meta">
                  <el-tag size="small" :type="FEATURE_TONE[featureState(t)]" effect="plain">{{ $t(`okr27.tree.feature.${featureState(t)}`) }}</el-tag>
                  <span v-if="t.hours" class="kd-h">{{ fmtH(t.hours) }}</span>
                </span>
              </li>
            </ul>
            <p class="kd-foot" data-test="okr27-kr-features">{{ $t('okr27.tree.features_foot', { p0: data.features.counted }) }}</p>
          </el-tab-pane>

          <el-tab-pane :label="$t('okr27.tree.tab_hours', { p0: data.hours.total })" name="hours" data-test="okr27-kr-tab-hours">
            <p v-if="!data.hours.rows.length" class="kd-empty">{{ $t('okr27.tree.no_hours') }}</p>
            <template v-else>
              <ul class="kd-weeks" data-test="okr27-kr-weeks">
                <li v-for="w in data.hours.byWeek" :key="w.week">
                  <router-link :to="weekLink({ key: w.week }, ownerParam)" class="kd-title">{{ w.week }}</router-link>
                  <b class="kd-h">{{ fmtH(w.hours) }}</b>
                  <small v-if="w.pendingHours" class="kd-pending">{{ $t('okr27.week.pending_hours', { p0: w.pendingHours }) }}</small>
                </li>
              </ul>
              <ul class="kd-list">
                <li v-for="r in data.hours.rows" :key="r.id" class="kd-row" :data-test="`okr27-kr-ts-${r.id}`">
                  <router-link :to="timesheetLink(r)" class="kd-title">{{ r.workDate }} · {{ r.task || '—' }}</router-link>
                  <small class="kd-dim">{{ r.project || '' }}<template v-if="r.content"> · {{ r.content }}</template></small>
                  <span class="kd-meta">
                    <el-tag v-if="r.status !== 'APPROVED'" size="small" type="warning" effect="plain">{{ $t('okr27.tree.ts_pending') }}</el-tag>
                    <span class="kd-h">{{ fmtH(r.hours) }}</span>
                  </span>
                </li>
              </ul>
            </template>
            <p class="kd-foot" data-test="okr27-kr-hours-total">{{ $t('okr27.tree.hours_foot', { p0: data.hours.total }) }}</p>
          </el-tab-pane>

          <el-tab-pane :label="$t('okr27.tree.tab_items', { p0: data.planItems.length })" name="items" data-test="okr27-kr-tab-items">
            <p v-if="!data.planItems.length" class="kd-empty">{{ $t('okr27.tree.no_items') }}</p>
            <ul v-else class="kd-list">
              <li v-for="it in data.planItems" :key="it.id" class="kd-row" :data-test="`okr27-kr-item-${it.id}`">
                <router-link :to="weekLink({ key: it.week }, ownerParam)" class="kd-title">{{ it.week }} · {{ it.label }}</router-link>
                <small class="kd-dim">{{ $t(`okr27.week.kind.${it.kind}`) }}</small>
                <span class="kd-meta"><span class="kd-h">{{ $t('okr27.tree.plan_vs_actual', { p0: it.plannedHours ?? '—', p1: it.actualHours }) }}</span></span>
              </li>
            </ul>
          </el-tab-pane>
        </el-tabs>
      </template>
    </div>
  </el-drawer>
</template>

<script setup>
import { computed, ref } from 'vue'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { fmtH } from '@/views/okr/okr27Week.js'
import { calcBadge, formulaText, toneClass, featureState, taskLink, timesheetLink, weekLink } from '@/views/okr/okr27Tree.js'

const props = defineProps({
  modelValue: Boolean,
  krId: { type: String, default: '' },
  userId: { type: String, default: '' },
  mobile: Boolean,
  // 测试 / 预取: 直接给数据就不再请求
  initial: { type: Object, default: null }
})
defineEmits(['update:modelValue'])

const FEATURE_TONE = { verified: 'success', doc_accepted: 'success', verified_other: 'info', pending: 'warning', doing: 'info' }
const tab = ref('tasks')
const data = ref(props.initial)
const loading = ref(false)
const error = ref('')
const badge = computed(() => calcBadge(data.value?.calc, $t))
const ownerParam = computed(() => props.userId || '')

async function load() {
  if (props.initial) { data.value = props.initial; return }
  if (!props.krId) return
  loading.value = true
  error.value = ''
  tab.value = 'tasks'
  try {
    data.value = await fde.okr27.breakdown(props.krId)
  } catch (e) {
    data.value = null
    error.value = e.message
  } finally { loading.value = false }
}

defineExpose({ load, data, tab })
</script>

<style scoped>
.kd { padding: 0 4px; }
.kd-bar { margin: 0 0 10px; padding: 8px 12px; border-radius: 8px; font-size: 13px; }
.kd-bar.is-danger { background: var(--el-color-danger-light-9); color: var(--el-color-danger); }
.kd-head { margin-bottom: 8px; }
.kd-sum { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 4px; }
.kd-sum b { font-size: 18px; }
.kd-formula { font-size: 13px; color: var(--el-text-color-regular); }
.kd-dim { color: var(--el-text-color-secondary); font-size: 12px; word-break: break-word; }
.kd-empty { color: var(--el-text-color-secondary); text-align: center; padding: 24px 0; }
.kd-list, .kd-weeks { list-style: none; margin: 0; padding: 0; }
.kd-row { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; padding: 10px 0; border-bottom: 1px solid var(--el-border-color-lighter); font-size: 13px; }
.kd-row .kd-dim { grid-column: 1; }
.kd-meta { grid-column: 2; grid-row: 1 / span 2; display: flex; align-items: center; gap: 6px; justify-content: flex-end; }
.kd-title { color: var(--el-text-color-primary); text-decoration: none; font-weight: 500; word-break: break-word; min-width: 0; }
.kd-title:hover { color: var(--el-color-primary); }
.kd-h { font-variant-numeric: tabular-nums; white-space: nowrap; }
.kd-weeks { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
.kd-weeks li { display: inline-flex; align-items: baseline; gap: 6px; padding: 6px 10px; border-radius: 8px; background: var(--el-fill-color-light); font-size: 13px; }
.kd-pending { color: var(--el-color-warning-dark-2); font-size: 11px; }
.kd-foot { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 8px; }
.tone-green { color: var(--el-color-success); }
.tone-yellow { color: var(--el-color-warning-dark-2); }
.tone-red { color: var(--el-color-danger); }
@media (max-width: 767px) {
  .kd-row { min-height: 44px; }
  .kd-title { display: inline-flex; align-items: center; min-height: 32px; }
}
</style>
