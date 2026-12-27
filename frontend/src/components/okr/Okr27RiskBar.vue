<template>
  <!-- 0.8.15 OKR-20「我的本周」顶部风险条: 每条命中一条红 / 黄条 + 「去处理」(跳到对应页面)。实时算, 处理掉(提交了规划…)刷新就消失。
       免提交名单里的人不显示。?asOf= 透传给后端(回看某一时刻) -->
  <div v-if="bars.length" class="rb" data-test="okr27-risk-bars">
    <p v-for="b in bars" :key="b.key" class="rb-bar" :class="b.cls" role="alert" :data-test="`okr27-risk-${b.rule}`">
      <span class="rb-no">{{ $t(`okr27.risk.rule.${b.rule}`) }}</span>
      <span class="rb-msg">{{ b.message }}</span>
      <router-link v-if="b.to" :to="b.to" class="rb-go" :data-test="`okr27-risk-go-${b.rule}`">{{ $t('okr27.risk.go') }} →</router-link>
    </p>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { fde } from '@/api/index.js'
import { riskBars } from '@/views/okr/okr27P1b.js'

const props = defineProps({ reloadKey: { type: [String, Number], default: '' } })
const route = useRoute()
const data = ref(null)
const bars = computed(() => riskBars(data.value))

async function load() {
  try { data.value = await fde.okr27.risk(route.query.asOf || undefined) } catch { data.value = null }
}
onMounted(load)
watch(() => props.reloadKey, load)
defineExpose({ load })
</script>

<style scoped>
.rb { display: flex; flex-direction: column; gap: 6px; margin: 0 0 10px; }
.rb-bar { margin: 0; padding: 8px 12px; border-radius: 8px; font-size: 13px; line-height: 1.5; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; }
.rb-bar.is-danger { background: var(--el-color-danger-light-9); color: var(--el-color-danger); }
.rb-bar.is-warn { background: var(--el-color-warning-light-9); color: var(--el-color-warning-dark-2); }
.rb-no { font-weight: 600; white-space: nowrap; }
.rb-msg { flex: 1 1 200px; min-width: 0; overflow-wrap: anywhere; }
.rb-go { white-space: nowrap; color: inherit; font-weight: 600; text-decoration: underline; }
</style>
