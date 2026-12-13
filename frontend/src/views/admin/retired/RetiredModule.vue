<template>
  <div v-if="showLegacy" class="rt-legacy" data-test="retired-legacy-page" :data-module="key">
    <el-alert type="info" :closable="false" show-icon class="rt-legacy-banner" :title="$t('retired.legacy_banner', { name: $t(cfg.name), into: $t(cfg.into) })" />
    <component :is="legacyComp" />
  </div>
  <div v-else class="rt-page" data-test="retired-page" :data-module="key">
    <el-result icon="info" :title="$t('retired.title', { name: $t(cfg.name), into: $t(cfg.into) })" :sub-title="$t('retired.desc')">
      <template #extra>
        <div class="rt-actions">
          <router-link v-if="cfg.to" :to="cfg.to" class="rt-go" data-test="retired-go">
            <el-button type="primary">{{ $t('retired.go', { into: $t(cfg.into) }) }}</el-button>
          </router-link>
          <div v-else class="rt-hint" data-test="retired-bell-hint">{{ $t('retired.bell_hint') }}</div>
          <router-link v-if="cfg.legacy && legacyComp" :to="{ path: route.path, query: { ...route.query, legacy: '1' } }" class="rt-legacy-link" data-test="retired-legacy">
            {{ $t('retired.legacy_link') }}
          </router-link>
        </div>
      </template>
    </el-result>
  </div>
</template>

<script setup>
// 0.7.0 P2-b 下线模块的直连提示页: 路由 meta.retired = 模块键(retiredModules.js), meta.legacy = 旧页面的懒加载函数
import { computed, defineAsyncComponent } from 'vue'
import { useRoute } from 'vue-router'
import { RETIRED_MODULES, wantsLegacy } from './retiredModules.js'

const route = useRoute()
const key = computed(() => String(route.meta?.retired || ''))
const cfg = computed(() => RETIRED_MODULES[key.value] || { name: 'retired.module', into: 'nav.my_today', to: '/admin/workbench', legacy: false })
const legacyComp = computed(() => (typeof route.meta?.legacy === 'function' ? defineAsyncComponent(route.meta.legacy) : null))
const showLegacy = computed(() => cfg.value.legacy && !!legacyComp.value && wantsLegacy(route.query))
</script>

<style scoped>
.rt-page { max-width: 640px; margin: 24px auto; }
.rt-actions { display: flex; flex-direction: column; align-items: center; gap: 12px; }
.rt-go { text-decoration: none; }
.rt-hint { font-size: 14px; color: #5c574f; }
.rt-legacy-link { font-size: 13px; color: #8a847a; }
.rt-legacy-link:hover { color: #1c1917; }
.rt-legacy-banner { margin-bottom: 12px; }
</style>
