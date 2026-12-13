<template>
  <div class="dl-page" data-test="delivery-page">
    <div class="dl-head">
      <h2 class="dl-title">{{ $t('delivery.title') }}</h2>
      <p class="dl-sub">{{ $t('delivery.subtitle') }}</p>
    </div>
    <DeliveryViews :project-id="projectId" sync-query>
      <template #filters>
        <el-select
          v-model="projectId" filterable clearable :placeholder="$t('delivery.all_projects')" class="dl-project"
          data-test="dl-filter-project" :loading="projectsLoading" @change="onProjectChange"
        >
          <el-option v-for="p in projects" :key="p.id" :label="`${p.code} ${p.name}`" :value="String(p.id)" />
        </el-select>
      </template>
    </DeliveryViews>
  </div>
</template>

<script setup>
// 0.7.0 P1-c 交付视图页 /admin/delivery(旧地址 /delivery 重定向过来): 今日 / 本周 / 本月 + 项目筛选(?projectId=)
import { ref, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { fde } from '@/api/index.js'
import DeliveryViews from './DeliveryViews.vue'

const route = useRoute()
const router = useRouter()
const projectId = ref(route.query.projectId ? String(route.query.projectId) : '')
const projects = ref([])
const projectsLoading = ref(false)

function onProjectChange(v) {
  projectId.value = v ? String(v) : ''
  const q = { ...route.query }
  if (projectId.value) q.projectId = projectId.value
  else delete q.projectId
  router.replace({ query: q })
}

onMounted(async () => {
  projectsLoading.value = true
  try {
    const r = await fde.projects.list({ page_size: 200 })
    projects.value = r.list || []
  } catch { projects.value = [] } finally { projectsLoading.value = false }
})
</script>

<style scoped>
.dl-page { max-width: 1280px; }
.dl-head { margin-bottom: 12px; }
.dl-title { margin: 0; font-size: 20px; }
.dl-sub { margin: 4px 0 0; font-size: 13px; color: var(--el-text-color-secondary); }
.dl-project { width: 260px; }
@media (max-width: 640px) {
  .dl-title { font-size: 18px; }
  .dl-project { width: 100%; }
}
</style>
