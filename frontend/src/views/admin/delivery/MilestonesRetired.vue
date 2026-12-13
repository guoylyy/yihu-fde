<template>
  <div class="ms-retired" data-test="milestones-retired">
    <el-result icon="info" :title="$t('projectDetail.ms_merged_title')" :sub-title="$t('projectDetail.ms_merged_desc')">
      <template #extra>
        <router-link :to="target" class="ms-retired-go" data-test="ms-retired-go">
          <el-button type="primary">{{ $t('delivery.ms_retired_go') }}</el-button>
        </router-link>
      </template>
    </el-result>
  </div>
</template>

<script setup>
// 0.7.0 P1-c 里程碑彻底下线: 旧书签 /admin/milestones(?projectId=) 不 404, 落到这页提示「已并入需求文档」并给入口
import { computed } from 'vue'
import { useRoute } from 'vue-router'

const route = useRoute()
const target = computed(() => ({
  path: '/admin/requirement-docs',
  query: route.query.projectId ? { projectId: String(route.query.projectId) } : {}
}))
</script>

<style scoped>
.ms-retired { max-width: 640px; margin: 24px auto; }
.ms-retired-go { text-decoration: none; }
</style>
