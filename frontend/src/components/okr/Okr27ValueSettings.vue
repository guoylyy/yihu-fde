<template>
  <!-- 0.8.16 OKR-23「OKR 设置 → 价值口径」: A 工时成本 / B 项目预算分摊 / C 不折算金额(默认)。
       保存弹二次确认「切换口径会重算 2027 年全部价值数字」, 确定后后端存设置 + 全年重算, 回来提示「重算完成：N 人 · x 秒」 -->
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
}

async function load() {
  loading.value = true
  try { apply(await fde.okr27.valueSettings()) } catch (e) { ElMessage.error(e.message) } finally { loading.value = false }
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
defineExpose({ method, saved, save, load })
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
@media (max-width: 767px) {
  .vs-foot :deep(.el-button) { width: 100%; min-height: 44px; }
}
</style>
