<template>
  <!-- 0.8.16: 每条 KR 下多一行「交付价值」(OKR-23)
       0.8.11 我的 OKR 树里一期的 O / KR: O 进度条 + 每条 KR 的进度条(「62% · 系统算」, 悬停看公式)、含待审 / 已结算标记、「明细」按钮
       0.8.14 OKR-17: 复核过的 KR 显示「已复核 · 主管名」(悬停看原值和原因), 系统值灰显; 本人「写备注」, 主管 / 管理员「复核」; 备注显示在 KR 下 -->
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
            <el-tooltip v-if="k.calc?.review" :content="reviewTip(k.calc, $t)" placement="top">
              <el-tag size="small" type="success" effect="plain" class="to-reviewed" :data-test="`okr27-tree-reviewed-${k.id}`">{{ reviewedLabel(k.calc, $t) }}</el-tag>
            </el-tooltip>
            <small v-if="k.calc?.review" class="to-sys" :data-test="`okr27-tree-sys-${k.id}`">{{ $t('okr27.review.system_value') }} {{ pctOf(k.calc.systemProgress) }}</small>
          </div>
          <div class="to-kr-line">
            <span v-if="badgeOf(k).error" class="to-failed" :data-test="`okr27-tree-failed-${k.id}`">{{ badgeOf(k).main }}</span>
            <el-tooltip v-else :content="formulaText(k.calc, $t) || badgeOf(k).main" placement="top">
              <div class="to-kr-bar">
                <Okr27TreeBar :progress="k.calc?.progress ?? null" :tone="k.calc?.tone || ''" :time="k.calc?.timeProgress ?? null" :label="badgeOf(k).main" :test-id="`okr27-tree-krbar-${k.id}`" />
              </div>
            </el-tooltip>
            <button type="button" class="to-detail" :data-test="`okr27-tree-detail-${k.id}`" @click="$emit('detail', k)">{{ $t('okr27.tree.detail') }}</button>
            <button v-if="can?.note" type="button" class="to-detail" :data-test="`okr27-tree-note-${k.id}`" @click="$emit('note', k)">{{ k.note ? $t('okr27.review.note_edit') : $t('okr27.review.note_btn') }}</button>
            <button v-if="can?.review" type="button" class="to-detail is-review" :data-test="`okr27-tree-review-${k.id}`" @click="$emit('review', k)">{{ $t('okr27.review.btn') }}</button>
          </div>
          <!-- 0.8.16 OKR-23「交付价值」列(只对本人 / 主管 / ADMIN 返回; 悬停看公式) -->
          <div v-if="values && values[k.id]" class="to-value" :data-test="`okr27-tree-value-${k.id}`">
            <small class="to-dim">{{ $t('okr27.value.col') }}</small>
            <Okr27ValueCell :value="values[k.id]" :test-id="`okr27-tree-value-cell-${k.id}`" />
          </div>
          <small v-if="formulaText(k.calc, $t)" class="to-dim to-formula">{{ formulaText(k.calc, $t) }}</small>
          <p v-if="k.note" class="to-note" :data-test="`okr27-tree-notetext-${k.id}`"><b>{{ $t('okr27.review.note_label') }}</b> {{ k.note.content }}</p>
        </li>
      </ul>
    </li>
  </ul>
</template>

<script setup>
import { computed } from 'vue'
import { $t } from '@/i18n'
import Okr27TreeBar from './Okr27TreeBar.vue'
import Okr27ValueCell from './Okr27ValueCell.vue'
import { calcBadge, formulaText, goalLink } from '@/views/okr/okr27Tree.js'
import { pctOf, reviewedLabel, reviewTip } from '@/views/okr/okr27Review.js'

defineProps({
  node: { type: Object, required: true },
  ownerQuery: { type: String, default: '' },
  // 0.8.14: { note, review } 来自 GET /tree 的 can
  can: { type: Object, default: null },
  // 0.8.16 OKR-23: GET /value 的 byKr(Map 形状的对象 krId → 价值); 没有 = 不显示这一列
  values: { type: Object, default: null }
})
defineEmits(['detail', 'note', 'review'])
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
.to-kr-line { flex-wrap: wrap; }
.to-kr-bar { flex-basis: 160px; }
.to-detail.is-review { color: var(--el-color-warning-dark-2); border-color: var(--el-color-warning-light-5); }
.to-sys { color: var(--el-text-color-placeholder); font-size: 12px; text-decoration: line-through; }
.to-value { display: flex; align-items: baseline; gap: 6px; margin-top: 4px; font-size: 13px; flex-wrap: wrap; }
.to-note { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-regular); background: var(--el-fill-color-lighter); border-radius: 6px; padding: 4px 8px; word-break: break-word; }
.to-note b { color: var(--el-text-color-secondary); font-weight: 500; margin-right: 4px; }
@media (max-width: 767px) {
  .to-detail { min-height: 44px; padding: 0 12px; }
}
</style>
