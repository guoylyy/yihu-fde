<template>
  <!-- 0.8.11 我的 OKR 树里一期的 O / KR: O 进度条 + 每条 KR 的进度条(「62% · 系统算」, 悬停看公式)、含待审 / 已结算标记、「明细」按钮 -->
  <p v-if="!node.objectives?.length" class="to-empty" :data-test="`okr27-tree-empty-${node.key}`">
    {{ $t('okr27.tree.no_goals') }}
    <router-link :to="goalLink(node, ownerQuery)" class="to-link">{{ $t('okr27.tree.go_goals') }}</router-link>
  </p>
  <ul v-else class="to-objs">
    <li v-for="o in node.objectives" :key="o.id" class="to-obj" :data-test="`okr27-tree-obj-${o.id}`">
      <div class="to-obj-head">
        <span class="to-obj-title">O · {{ o.title }}</span>
        <small class="to-dim">{{ $t('okr27.tree.weight', { p0: o.weight }) }}</small>
      </div>
      <Okr27TreeBar :progress="o.progress" :tone="o.tone" :time="node.timeProgress" :test-id="`okr27-tree-obar-${o.id}`" />
      <ul class="to-krs">
        <li v-for="k in o.keyResults" :key="k.id" class="to-kr" :data-test="`okr27-tree-kr-${k.id}`">
          <div class="to-kr-title">
            <span>{{ k.title }}</span>
            <el-tag v-if="badgeOf(k).settled" size="small" type="info" effect="plain" :data-test="`okr27-tree-locked-${k.id}`">🔒 {{ settledText }}</el-tag>
            <el-tag v-if="badgeOf(k).pending" size="small" type="warning" effect="plain" :data-test="`okr27-tree-pending-${k.id}`">{{ badgeOf(k).pending }}</el-tag>
          </div>
          <div class="to-kr-line">
            <span v-if="badgeOf(k).error" class="to-failed" :data-test="`okr27-tree-failed-${k.id}`">{{ badgeOf(k).main }}</span>
            <el-tooltip v-else :content="formulaText(k.calc, $t) || badgeOf(k).main" placement="top">
              <div class="to-kr-bar">
                <Okr27TreeBar :progress="k.calc?.progress ?? null" :tone="k.calc?.tone || ''" :time="k.calc?.timeProgress ?? null" :label="badgeOf(k).main" :test-id="`okr27-tree-krbar-${k.id}`" />
              </div>
            </el-tooltip>
            <button type="button" class="to-detail" :data-test="`okr27-tree-detail-${k.id}`" @click="$emit('detail', k)">{{ $t('okr27.tree.detail') }}</button>
          </div>
          <small v-if="formulaText(k.calc, $t)" class="to-dim to-formula">{{ formulaText(k.calc, $t) }}</small>
        </li>
      </ul>
    </li>
  </ul>
</template>

<script setup>
import { computed } from 'vue'
import { $t } from '@/i18n'
import Okr27TreeBar from './Okr27TreeBar.vue'
import { calcBadge, formulaText, goalLink } from '@/views/okr/okr27Tree.js'

defineProps({
  node: { type: Object, required: true },
  ownerQuery: { type: String, default: '' }
})
defineEmits(['detail'])
const badgeOf = k => calcBadge(k.calc, $t)
const settledText = computed(() => $t('okr27.tree.settled_short'))
</script>

<style scoped>
.to-empty { color: var(--el-text-color-secondary); font-size: 13px; margin: 4px 0; }
.to-link { color: var(--el-color-primary); text-decoration: none; padding: 0 4px; }
.to-objs, .to-krs { list-style: none; margin: 0; padding: 0; }
.to-obj { border: 1px solid var(--el-border-color-lighter); border-radius: 10px; padding: 10px 12px; margin: 6px 0; background: var(--el-bg-color); }
.to-obj-head { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
.to-obj-title { font-weight: 600; word-break: break-word; min-width: 0; }
.to-dim { color: var(--el-text-color-secondary); font-size: 12px; }
.to-krs { margin-top: 6px; }
.to-kr { padding: 8px 0 6px 10px; border-top: 1px dashed var(--el-border-color-lighter); }
.to-kr-title { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 13px; word-break: break-word; }
.to-kr-line { display: flex; align-items: center; gap: 8px; margin-top: 4px; }
.to-kr-bar { flex: 1; min-width: 0; display: flex; }
.to-detail { border: 1px solid var(--el-border-color); border-radius: 6px; background: var(--el-bg-color); color: var(--el-color-primary); cursor: pointer; padding: 4px 10px; font-size: 12px; white-space: nowrap; }
.to-failed { color: var(--el-color-danger); font-size: 12px; flex: 1; }
.to-formula { display: block; margin-top: 2px; }
@media (max-width: 767px) {
  .to-detail { min-height: 44px; padding: 0 12px; }
}
</style>
