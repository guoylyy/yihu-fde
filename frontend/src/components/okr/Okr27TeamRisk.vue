<template>
  <!-- 0.8.15 OKR-20 团队页顶部「风险 6」徽标: 点开抽屉, 按 4 条规则分组列出有风险的人(点人进他的「我的本周」)。
       数字 = 人 × 规则的命中数; 主管看本团队、ADMIN 全部(跟着团队筛选走)。?risk=1(主管汇总通知的链接)进来自动打开 -->
  <span v-if="data" class="tr">
    <button type="button" class="tr-badge" :class="{ hot: total > 0 }" data-test="okr27-team-risk-badge" @click="open = true">
      {{ $t('okr27.risk.badge', { p0: total }) }}
    </button>
    <el-drawer v-model="open" :title="$t('okr27.risk.drawer_title', { p0: total, p1: data.people })" :size="isMobile ? '100%' : '420px'" append-to-body data-test="okr27-team-risk-drawer">
      <section v-for="g in data.groups" :key="g.rule" class="tr-group" :data-test="`okr27-team-risk-group-${g.rule}`">
        <h4 class="tr-h">
          <el-tag size="small" :type="RISK_TAG[g.level]" effect="plain">{{ $t(`okr27.risk.rule.${g.rule}`) }}</el-tag>
          <span class="tr-n">{{ $t('okr27.risk.people', { p0: g.count }) }}</span>
        </h4>
        <p v-if="!g.people.length" class="tr-empty">{{ $t('okr27.risk.none') }}</p>
        <ul v-else class="tr-list">
          <li v-for="p in g.people" :key="p.user.id" class="tr-person">
            <router-link :to="riskPersonLink(p, week)" class="tr-name" :data-test="`okr27-team-risk-${g.rule}-${p.user.id}`">{{ p.user.name }}</router-link>
            <small v-for="(it, i) in p.items" :key="i" class="tr-msg">{{ it.message }}</small>
          </li>
        </ul>
      </section>
    </el-drawer>
  </span>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { fde } from '@/api/index.js'
import { useIsMobile } from '@/composables/useResponsive.js'
import { RISK_TAG, riskBadge, riskPersonLink } from '@/views/okr/okr27P1b.js'

const props = defineProps({ team: { type: [String, Number], default: '' }, week: { type: String, default: '' } })
const route = useRoute()
const isMobile = useIsMobile()
const data = ref(null)
const open = ref(false)
const total = computed(() => riskBadge(data.value))

async function load() {
  try {
    data.value = await fde.okr27.teamRisk({ team: props.team || undefined, asOf: route.query.asOf || undefined })
    if (String(route.query.risk || '') === '1') open.value = true
  } catch { data.value = null }
}
onMounted(load)
watch(() => props.team, load)
</script>

<style scoped>
.tr { display: inline-flex; }
.tr-badge { border: 1px solid var(--el-border-color); background: var(--el-fill-color-light); color: var(--el-text-color-secondary); border-radius: 999px; padding: 2px 12px; font-size: 13px; cursor: pointer; white-space: nowrap; }
.tr-badge.hot { border-color: var(--el-color-danger-light-5); background: var(--el-color-danger-light-9); color: var(--el-color-danger); font-weight: 600; }
.tr-group { margin-bottom: 16px; }
.tr-h { display: flex; align-items: center; gap: 8px; margin: 0 0 6px; font-size: 14px; }
.tr-n { color: var(--el-text-color-secondary); font-weight: normal; font-size: 13px; }
.tr-empty { margin: 0; font-size: 12px; color: var(--el-text-color-placeholder); }
.tr-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.tr-person { display: flex; flex-direction: column; gap: 2px; padding: 6px 8px; border-radius: 6px; background: var(--el-fill-color-lighter); }
.tr-name { font-weight: 600; color: var(--el-color-primary); }
.tr-msg { color: var(--el-text-color-regular); font-size: 12px; overflow-wrap: anywhere; }
</style>
