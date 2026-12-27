<template>
  <!-- 0.8.9 OKR-01「OKR 设置 → 周期」: 年 / 季 / 月 / 周四个页签, 每行起止 + 状态(+ 周的归属月)。
       「生成 {明年} 周期」二次确认「将生成 1/4/12/52 个周期」; 已生成齐 → 置灰 + 悬停提示; 失败弹后端原因。
       只放在系统设置的 OKR 页签里(那个页签只给 ADMIN), 后端生成接口也只认 ADMIN -->
  <div class="okr27-periods" v-loading="loading" data-test="okr27-periods">
    <div class="okr27-p-head">
      <div>
        <h3 class="okr27-p-title">{{ $t('okr27.periods.title') }}</h3>
        <p class="okr27-p-desc">{{ $t('okr27.periods.desc') }}</p>
      </div>
      <el-tooltip :disabled="!gen.complete" :content="$t('okr27.periods.generated_tip', { p0: gen.year })" placement="top">
        <span class="okr27-p-gen-wrap">
          <el-button type="primary" :disabled="gen.complete || !gen.year" :loading="generating" data-test="okr27-generate" @click="generate">
            {{ $t('okr27.periods.generate', { p0: gen.year }) }}
          </el-button>
        </span>
      </el-tooltip>
    </div>

    <div class="okr27-p-nav">
      <button type="button" class="okr27-p-arrow" data-test="okr27-periods-prev" :aria-label="'prev'" @click="shift(-1)">‹</button>
      <strong data-test="okr27-periods-year">{{ $t('okr27.periods.year_nav', { p0: year }) }}</strong>
      <button type="button" class="okr27-p-arrow" data-test="okr27-periods-next" :aria-label="'next'" :disabled="year >= maxYear" @click="shift(1)">›</button>
    </div>

    <el-radio-group v-model="type" size="small" class="okr27-p-types" data-test="okr27-periods-types">
      <el-radio-button v-for="t in TYPES" :key="t" :value="t" :data-test="`okr27-ptype-${t}`">{{ $t(`okr27.periods.type.${t}`) }} · {{ counts[t] || 0 }}</el-radio-button>
    </el-radio-group>

    <p v-if="!rows.length" class="okr27-p-empty" data-test="okr27-periods-empty">{{ $t('okr27.periods.empty', { p0: year }) }}</p>
    <ul v-else class="okr27-p-list" data-test="okr27-periods-list">
      <li v-for="p in rows" :key="p.id" class="okr27-p-row" :data-test="`okr27-period-${p.key}`">
        <b class="okr27-p-key">{{ p.key }}</b>
        <span class="okr27-p-range">{{ p.startDate }} ~ {{ p.endDate }}</span>
        <span v-if="p.type === 'WEEK' && belongs(p)" class="okr27-p-belongs" data-test="okr27-period-belongs">{{ $t('okr27.periods.belongs', { p0: belongs(p).month, p1: belongs(p).quarter }) }}</span>
        <el-tag size="small" :type="PERIOD_STATUS_TONE[p.status] || 'info'" class="okr27-p-status">{{ $t(`okr27.periods.status.${p.status}`) }}</el-tag>
      </li>
    </ul>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { PERIOD_TYPES as TYPES, PERIOD_STATUS_TONE, generateUi, weekBelongs as belongs, shToday } from '@/views/okr/okr27.js'

const thisYear = Number(shToday().slice(0, 4))
// 下一年 = max(今年, 起始年) + 1(后端 generatable.max 为准; 2026 年里是 2028)
const maxYear = ref(Math.max(thisYear, 2027) + 1)
const year = ref(Math.max(thisYear, 2027))
const type = ref('WEEK')
const loading = ref(false)
const generating = ref(false)
const list = ref(null)
const nextList = ref(null)

const counts = computed(() => list.value?.counts || {})
const rows = computed(() => (list.value?.periods || []).filter(p => p.type === type.value))
const gen = computed(() => generateUi(nextList.value))

async function load() {
  loading.value = true
  try {
    const cur = await fde.okr27.periods({ year: year.value })
    if (cur?.generatable?.max) maxYear.value = cur.generatable.max
    list.value = cur
    nextList.value = year.value === maxYear.value ? cur : await fde.okr27.periods({ year: maxYear.value })
  } catch (e) { ElMessage.error(e.message) } finally { loading.value = false }
}

function shift(d) {
  const y = year.value + d
  if (y > maxYear.value || y < 2000) return
  year.value = y
  load()
}

async function generate() {
  const y = gen.value.year
  try {
    await ElMessageBox.confirm($t('okr27.periods.confirm', { p0: gen.value.counts }), $t('okr27.periods.confirm_title', { p0: y }), { type: 'warning' })
  } catch { return }
  generating.value = true
  try {
    const r = await fde.okr27.generate(y)
    if (r.createdTotal) ElMessage.success($t('okr27.periods.done', { p0: r.createdTotal, p1: r.ms }))
    else ElMessage.info($t('okr27.periods.none_new', { p0: y }))
    year.value = y
    await load()
  } catch (e) {
    // 失败弹红色提示, 内容是后端返回的原因
    ElMessage.error(e.message)
  } finally { generating.value = false }
}

onMounted(load)
</script>

<style scoped>
.okr27-p-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
.okr27-p-title { margin: 0 0 4px; font-size: 15px; }
.okr27-p-desc { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); line-height: 1.5; }
.okr27-p-gen-wrap { display: inline-block; }
.okr27-p-nav { display: flex; align-items: center; gap: 10px; margin: 14px 0 10px; }
.okr27-p-arrow { width: 32px; height: 32px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-bg-color); cursor: pointer; font-size: 18px; line-height: 1; }
.okr27-p-arrow:disabled { opacity: .35; cursor: not-allowed; }
.okr27-p-types { margin-bottom: 10px; flex-wrap: wrap; }
.okr27-p-empty { color: var(--el-text-color-secondary); font-size: 13px; }
.okr27-p-list { list-style: none; margin: 0; padding: 0; max-height: 420px; overflow: auto; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; }
.okr27-p-row { display: flex; align-items: center; gap: 10px; padding: 8px 12px; font-size: 13px; border-bottom: 1px solid var(--el-border-color-extra-light); flex-wrap: wrap; }
.okr27-p-row:last-child { border-bottom: none; }
.okr27-p-key { min-width: 76px; font-variant-numeric: tabular-nums; }
.okr27-p-range { color: var(--el-text-color-regular); font-variant-numeric: tabular-nums; }
.okr27-p-belongs { color: var(--el-color-primary); }
.okr27-p-status { margin-left: auto; }
@media (max-width: 640px) {
  .okr27-p-arrow { width: 44px; height: 44px; }
  .okr27-p-row { gap: 4px 10px; }
}
</style>
