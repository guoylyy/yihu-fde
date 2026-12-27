<template>
  <!-- 0.8.9 OKR-03 / 04「从年度拆解 / 从季度拆解」: 左边勾上级 KR, 右边每条一行草稿 ——
       标题 / 类型 / 单位同上级, 目标值默认 = 上级 ÷ 4(季)/ ÷ 3(月)可改(默认值由后端 parentOptions.defaultTarget 给)。
       「下一步」把草稿并进本期目标(按上级 O 分组, 权重清空交给后端均分), 交给编辑抽屉再确认保存 -->
  <el-dialog
    :model-value="modelValue" :title="title" :width="isMobile ? '100%' : 'min(94vw, 860px)'" :fullscreen="isMobile"
    append-to-body class="okr27-split" data-test="okr27-split" @update:model-value="$emit('update:modelValue', $event)" @open="reset"
  >
    <p v-if="!parents.length" class="okr27-s-empty" data-test="okr27-split-empty">{{ $t('okr27.split_no_parent') }}</p>
    <div v-else class="okr27-s-body">
      <section class="okr27-s-left">
        <h4 class="okr27-s-h">{{ $t('okr27.split_left') }}</h4>
        <div v-for="o in parents" :key="o.id" class="okr27-s-po">
          <div class="okr27-s-potitle">{{ o.title }}</div>
          <label v-for="k in o.keyResults" :key="k.id" class="okr27-s-pk" :data-test="`okr27-split-pick-${k.id}`">
            <el-checkbox :model-value="picked.includes(String(k.id))" @change="toggle(k.id, $event)" />
            <span class="okr27-s-pktext">
              <span class="okr27-s-pktitle">{{ k.title }}</span>
              <small class="okr27-s-meta">
                {{ $t(`okr27.metric.${k.metricType}`) }} · {{ k.targetValue }}{{ k.metricType === 'PERCENT' ? '%' : (k.unit || '') }}
                <template v-if="k.children"> · {{ $t('okr27.split_children', { p0: k.children }) }}</template>
              </small>
            </span>
          </label>
        </div>
      </section>
      <section class="okr27-s-right">
        <h4 class="okr27-s-h">{{ $t('okr27.split_right') }}</h4>
        <p v-if="!drafts.length" class="okr27-s-empty">{{ $t('okr27.split_pick_first') }}</p>
        <div v-for="(d, i) in drafts" :key="d.parentKrId" class="okr27-s-draft" :data-test="`okr27-split-draft-${i}`">
          <small class="okr27-s-meta">↳ {{ d.objectiveTitle }} › {{ d.parentTitle }}</small>
          <el-input v-model="d.title" maxlength="200" :data-test="`okr27-split-title-${i}`" />
          <div class="okr27-s-row">
            <label class="okr27-s-field">
              <span class="okr27-s-label">{{ $t('okr27.target') }}</span>
              <el-input v-model="d.targetValue" inputmode="decimal" :disabled="d.metricType === 'BINARY'" :data-test="`okr27-split-target-${i}`" />
            </label>
            <span class="okr27-s-unit">{{ d.metricType === 'PERCENT' ? '%' : d.unit }}</span>
            <small class="okr27-s-default" :data-test="`okr27-split-default-${i}`">{{ $t('okr27.split_default', { p0: d.parentTarget, p1: divisor }) }}</small>
          </div>
          <small v-if="isAutoMetric(d.metricType)" class="okr27-s-auto">{{ $t('okr27.auto_hint') }}</small>
        </div>
      </section>
    </div>
    <template #footer>
      <div class="okr27-s-actions">
        <el-button data-test="okr27-split-cancel" @click="$emit('update:modelValue', false)">{{ $t('okr27.cancel') }}</el-button>
        <el-button type="primary" :disabled="!drafts.length" data-test="okr27-split-next" @click="next">{{ $t('okr27.split_next') }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref } from 'vue'
import { $t } from '@/i18n'
import { useIsMobile } from '@/composables/useResponsive.js'
import { isAutoMetric, splitDrafts, mergeSplit } from '@/views/okr/okr27.js'

const props = defineProps({
  modelValue: Boolean,
  level: { type: String, default: 'QUARTER' },
  view: { type: Object, default: null }
})
const emit = defineEmits(['update:modelValue', 'next'])
const isMobile = useIsMobile()

const picked = ref([])
const drafts = ref([])
const parents = computed(() => (props.view?.parentOptions?.objectives || []).filter(o => o.keyResults?.length))
const divisor = computed(() => (props.level === 'MONTH' ? 3 : 4))
const title = computed(() => $t('okr27.split_title', { p0: $t(`okr27.split.${props.level}`), p1: props.view?.period?.key || '' }))

function reset() {
  picked.value = []
  drafts.value = []
}

function toggle(id, on) {
  const s = String(id)
  picked.value = on ? [...picked.value, s] : picked.value.filter(x => x !== s)
  // 保留已改过的草稿, 新勾的按默认值补
  const keep = new Map(drafts.value.map(d => [d.parentKrId, d]))
  drafts.value = splitDrafts(props.view?.parentOptions, picked.value).map(d => keep.get(d.parentKrId) || d)
}

function next() {
  emit('next', mergeSplit(props.view?.objectives || [], drafts.value, props.view?.parentOptions))
}

defineExpose({ picked, drafts, toggle, reset })
</script>

<style scoped>
.okr27-s-body { display: grid; grid-template-columns: 1fr 1.2fr; gap: 16px; }
.okr27-s-h { margin: 0 0 8px; font-size: 13px; color: var(--el-text-color-regular); }
.okr27-s-po { margin-bottom: 10px; }
.okr27-s-potitle { font-weight: 600; font-size: 13px; margin-bottom: 4px; }
.okr27-s-pk { display: flex; gap: 8px; align-items: flex-start; padding: 6px 4px; border-radius: 6px; cursor: pointer; min-height: 44px; }
.okr27-s-pk:hover { background: var(--el-fill-color-lighter); }
.okr27-s-pktext { display: flex; flex-direction: column; min-width: 0; }
.okr27-s-pktitle { font-size: 13px; word-break: break-word; }
.okr27-s-meta { color: var(--el-text-color-secondary); font-size: 12px; word-break: break-word; }
.okr27-s-draft { display: flex; flex-direction: column; gap: 6px; padding: 10px; background: var(--el-fill-color-lighter); border-radius: 8px; margin-bottom: 8px; }
.okr27-s-row { display: flex; align-items: flex-end; gap: 8px; flex-wrap: wrap; }
.okr27-s-field { display: flex; flex-direction: column; gap: 4px; width: 120px; }
.okr27-s-label { font-size: 12px; color: var(--el-text-color-secondary); }
.okr27-s-unit { font-size: 13px; padding-bottom: 8px; }
.okr27-s-default { font-size: 12px; color: var(--el-color-primary); padding-bottom: 8px; }
.okr27-s-auto { font-size: 12px; color: var(--el-color-primary); }
.okr27-s-empty { color: var(--el-text-color-secondary); font-size: 13px; }
.okr27-s-actions { display: flex; justify-content: flex-end; gap: 8px; }
@media (max-width: 640px) {
  .okr27-s-body { grid-template-columns: 1fr; }
  .okr27-s-actions :deep(.el-button) { min-height: 44px; flex: 1; margin-left: 0; }
}
</style>
