<template>
  <!-- 0.8.14 OKR-18 规划页右上「修改记录」: 时间线(新的在前), 每次保存一组 —— 时间 · 操作人 · 原因, 下面逐条 旧 → 新。
       本人 / 主管能看(后端其他人 403) -->
  <el-drawer
    :model-value="modelValue" :title="$t('okr27.change.audit_title', { p0: week })" direction="rtl" :size="mobile ? '100%' : '520px'"
    append-to-body class="okr27-plan-audit" @update:model-value="v => $emit('update:modelValue', v)" @open="load"
  >
    <div v-loading="loading" class="pa" data-test="okr27-plan-audit">
      <p v-if="error" class="pa-err" role="alert">{{ error }}</p>
      <p v-else-if="!loading && !groups.length" class="pa-empty" data-test="okr27-plan-audit-empty">{{ $t('okr27.change.audit_empty') }}</p>
      <ol v-else class="pa-tl">
        <li v-for="(g, i) in groups" :key="i" class="pa-g" :data-test="`okr27-plan-audit-g-${i}`">
          <div class="pa-head">
            <b>{{ fmtTime(g.at) }}</b>
            <span class="pa-dim">{{ g.actorName }}</span>
          </div>
          <p v-if="g.reason" class="pa-reason">{{ $t('okr27.change.audit_reason', { p0: g.reason }) }}</p>
          <ul class="pa-list">
            <li v-for="c in g.changes" :key="c.id" class="pa-row" :data-test="`okr27-plan-audit-row-${c.id}`">{{ auditLine(c) }}</li>
          </ul>
        </li>
      </ol>
    </div>
  </el-drawer>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import { fde } from '@/api/index.js'
import { auditLine } from '@/views/okr/okr27Review.js'

const props = defineProps({ modelValue: Boolean, week: { type: String, required: true }, userId: { type: String, default: '' }, mobile: Boolean, initial: { type: Object, default: null } })
defineEmits(['update:modelValue'])
const loading = ref(false)
const error = ref('')
const groups = ref(props.initial?.groups || [])
const fmtTime = v => (v ? new Date(v).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }).replace(/:\d\d$/, '') : '')

async function load() {
  if (props.initial) { groups.value = props.initial.groups; return }
  loading.value = true
  error.value = ''
  try { groups.value = (await fde.okr27.planAudit(props.week, props.userId || undefined)).groups } catch (e) { error.value = e.message; groups.value = [] } finally { loading.value = false }
}
// 0.8.17 页面第一次打开时才挂载本组件, 挂上时已打开 → el-drawer 不发 open, 这里补一次 load
onMounted(() => { if (props.modelValue) load() })
defineExpose({ load, groups })
</script>

<style scoped>
.pa { padding: 0 4px; }
.pa-err { color: var(--el-color-danger); font-size: 13px; }
.pa-empty { color: var(--el-text-color-secondary); text-align: center; padding: 24px 0; }
.pa-tl { list-style: none; margin: 0; padding: 0 0 0 12px; border-left: 2px solid var(--el-border-color-lighter); display: flex; flex-direction: column; gap: 14px; }
.pa-g { position: relative; }
.pa-g::before { content: ''; position: absolute; left: -18px; top: 6px; width: 10px; height: 10px; border-radius: 50%; background: var(--el-color-primary); }
.pa-head { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; font-size: 13px; }
.pa-dim { color: var(--el-text-color-secondary); font-size: 12px; }
.pa-reason { margin: 4px 0; font-size: 13px; color: var(--el-text-color-regular); word-break: break-word; }
.pa-list { list-style: none; margin: 4px 0 0; padding: 8px 10px; border-radius: 8px; background: var(--el-fill-color-lighter); display: flex; flex-direction: column; gap: 4px; font-size: 13px; }
.pa-row { word-break: break-word; }
</style>
