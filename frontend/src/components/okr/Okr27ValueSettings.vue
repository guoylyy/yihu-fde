<template>
  <!-- 0.8.16 OKR-23「OKR 设置 → 价值口径」: A 工时成本 / B 项目预算分摊 / C 不折算金额(默认)。
       保存弹二次确认「切换口径会重算 2027 年全部价值数字」, 确定后后端存设置 + 全年重算, 回来提示「重算完成：N 人 · x 秒」。
       0.8.17: 下方列出已结算(价值已冻结)的月, 切换口径只影响其余月; ADMIN 可逐月「重算(写审计)」 -->
  <div class="okr27-value-set" v-loading="loading" data-test="okr27-value-settings">
    <h3 class="vs-title">{{ $t('okr27.value.settings_title') }}</h3>
    <p class="vs-desc">{{ $t('okr27.value.settings_desc') }} {{ $t('okr27.value.visible_note') }}</p>
    <el-radio-group v-model="method" class="vs-options" :disabled="!can.edit" data-test="okr27-value-method">
      <el-radio v-for="m in VALUE_METHODS" :key="m" :value="m" class="vs-option" :data-test="`okr27-value-method-${m}`">
        <b>{{ $t(`okr27.value.name_${m}`) }}</b>
        <el-tag v-if="m === DEFAULT_VALUE_METHOD" size="small" effect="plain" class="vs-default">{{ $t('okr27.value.default_tag') }}</el-tag>
        <small class="vs-option-desc">{{ methodDesc(m, $t) }}</small>
      </el-radio>
    </el-radio-group>
    <div class="vs-foot">
      <el-button type="primary" :disabled="!can.edit || method === saved" :loading="busy" data-test="okr27-value-save" @click="save">{{ $t('okr27.value.save') }}</el-button>
      <small v-if="!can.edit" class="vs-dim">{{ $t('okr27.value.admin_only') }}</small>
      <small v-if="recalcText" class="vs-dim" data-test="okr27-value-recalc">{{ recalcText }}</small>
    </div>
    <!-- 0.8.17 月结快照: 已结算(价值已冻结)的期; ADMIN 可「重算(写审计)」 -->
    <div class="vs-locks" data-test="okr27-value-locks">
      <h4 class="vs-sub">{{ $t('okr27.value.locks_title') }}</h4>
      <p class="vs-dim vs-note">{{ $t('okr27.value.locks_note') }}</p>
      <p v-if="!locks.length" class="vs-dim" data-test="okr27-value-locks-none">{{ $t('okr27.value.locks_none', { p0: year }) }}</p>
      <ul v-else class="vs-lock-list">
        <li v-for="l in locks" :key="l.key" class="vs-lock" :data-test="`okr27-value-lock-${l.key}`">
          <span>{{ lockText(l) }}</span>
          <el-tag v-if="l.source === 'RECALC'" size="small" effect="plain" type="warning">{{ $t('okr27.value.lock_recalc_tag') }}</el-tag>
          <el-button v-if="can.resettle" link type="primary" size="small" :loading="resettling === l.key" :data-test="`okr27-value-resettle-${l.key}`" @click="resettle(l)">{{ $t('okr27.value.resettle') }}</el-button>
        </li>
      </ul>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { VALUE_METHODS, DEFAULT_VALUE_METHOD, methodDesc, fmtSecs } from '@/views/okr/okr27P2.js'
import { shToday } from '@/views/okr/okr27.js'

const loading = ref(false)
const busy = ref(false)
const method = ref(DEFAULT_VALUE_METHOD)
const saved = ref(DEFAULT_VALUE_METHOD)
const can = ref({ edit: false })
const recalc = ref(null)
const locks = ref([])
const resettling = ref('')
const year = computed(() => Math.max(Number(shToday().slice(0, 4)), 2027))

const recalcText = computed(() => {
  const r = recalc.value
  if (!r?.at) return ''
  const at = new Date(new Date(r.at).getTime() + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ')
  return $t('okr27.value.last_recalc', { p0: at, p1: $t(`okr27.value.name_${r.method}`), p2: r.people, p3: fmtSecs(r.ms) })
})

function apply(s) {
  method.value = s.method
  saved.value = s.method
  can.value = s.can || { edit: false }
  recalc.value = s.recalc
  locks.value = s.locks || []
}

const shMd = at => (at ? new Date(new Date(at).getTime() + 8 * 3600e3).toISOString().slice(5, 10) : '')
/** 一期已冻结的: 2027-01 · B 口径 · 12 人 · 02-05 快照(混口径时「B/A」) */
const lockText = l => $t('okr27.value.lock_row', { p0: l.key, p1: Object.keys(l.methods || {}).join('/') || '—', p2: l.people, p3: shMd(l.settledAt) })

async function resettle(l) {
  try {
    await ElMessageBox.confirm(
      $t('okr27.value.resettle_text', { p0: $t(`okr27.value.name_${saved.value}`), p1: l.key }),
      $t('okr27.value.resettle_title'), { type: 'warning', confirmButtonText: $t('okr27.value.resettle_ok'), cancelButtonText: $t('okr27.cancel') }
    )
  } catch { return }
  resettling.value = l.key
  try {
    const r = await fde.okr27.resettleValue(l.key)
    apply(r.settings)
    ElMessage.success($t('okr27.value.resettled', { p0: r.period, p1: $t(`okr27.value.name_${r.method}`), p2: r.people }))
  } catch (e) { ElMessage.error(e.message) } finally { resettling.value = '' }
}

async function load() {
  loading.value = true
  try { apply(await fde.okr27.valueSettings(year.value)) } catch (e) { ElMessage.error(e.message) } finally { loading.value = false }
}

async function save() {
  try {
    await ElMessageBox.confirm(
      $t('okr27.value.confirm_text', { p0: year.value, p1: $t(`okr27.value.name_${saved.value}`), p2: $t(`okr27.value.name_${method.value}`) }),
      $t('okr27.value.confirm_title'), { type: 'warning', confirmButtonText: $t('okr27.value.confirm_ok'), cancelButtonText: $t('okr27.cancel') }
    )
  } catch { return }
  busy.value = true
  try {
    const r = await fde.okr27.setValueMethod(method.value, year.value)
    apply(r.settings)
    ElMessage.success($t('okr27.value.saved', { p0: $t(`okr27.value.name_${r.method}`), p1: r.recalc.people, p2: fmtSecs(r.recalc.ms) }))
  } catch (e) { ElMessage.error(e.message) } finally { busy.value = false }
}

onMounted(load)
defineExpose({ method, saved, save, load, locks, resettle })
</script>

<style scoped>
.okr27-value-set { margin-top: 24px; padding-top: 16px; border-top: 1px solid var(--el-border-color-lighter); }
.vs-title { margin: 0; font-size: 16px; }
.vs-desc { margin: 4px 0 12px; font-size: 13px; color: var(--el-text-color-secondary); }
.vs-options { display: flex; flex-direction: column; align-items: stretch; gap: 8px; }
.vs-option { height: auto; margin-right: 0; padding: 8px 10px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; align-items: flex-start; white-space: normal; }
.vs-option :deep(.el-radio__label) { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; white-space: normal; line-height: 1.5; }
.vs-option-desc { flex-basis: 100%; color: var(--el-text-color-secondary); font-size: 12px; }
.vs-default { margin-left: 2px; }
.vs-foot { display: flex; align-items: center; gap: 12px; margin-top: 12px; flex-wrap: wrap; }
.vs-dim { color: var(--el-text-color-secondary); font-size: 12px; }
.vs-locks { margin-top: 16px; }
.vs-sub { margin: 0; font-size: 14px; }
.vs-note { margin: 4px 0 8px; }
.vs-lock-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; }
.vs-lock { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; font-size: 13px; font-variant-numeric: tabular-nums; }
@media (max-width: 767px) {
  .vs-foot :deep(.el-button) { width: 100%; min-height: 44px; }
}
</style>
