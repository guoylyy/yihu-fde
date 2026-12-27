<template>
  <!-- 0.8.15 OKR-22 右上「导出」: 选范围(个人年度 / 团队月度 / 周规划明细)和格式(Excel / Word)→ 确定 → 浏览器下载。
       数据超过 5000 行后端按月拆表, 这里提示「数据较多，已按月拆成多个工作表」; 没权限导出别人 → 后端 403「无权导出该成员」原样提示 -->
  <span class="ex">
    <el-button size="small" data-test="okr27-export-btn" @click="open = true">{{ $t('okr27.export.button') }}</el-button>
    <el-dialog v-model="open" :title="$t('okr27.export.title')" :width="isMobile ? '100%' : '420px'" :fullscreen="isMobile" append-to-body data-test="okr27-export-dialog">
      <div class="ex-row">
        <span class="ex-k">{{ $t('okr27.export.scope') }}</span>
        <el-radio-group v-model="scope" data-test="okr27-export-scope">
          <el-radio v-for="s in scopes" :key="s" :value="s" :data-test="`okr27-export-scope-${s}`">{{ $t(`okr27.export.scopes.${s}`) }}</el-radio>
        </el-radio-group>
      </div>
      <p class="ex-hint">{{ hint }}</p>
      <div class="ex-row">
        <span class="ex-k">{{ $t('okr27.export.format') }}</span>
        <el-radio-group v-model="format" data-test="okr27-export-format">
          <el-radio value="xlsx" data-test="okr27-export-xlsx">Excel</el-radio>
          <el-radio value="docx" data-test="okr27-export-docx">Word</el-radio>
        </el-radio-group>
      </div>
      <template #footer>
        <el-button @click="open = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="busy" data-test="okr27-export-ok" @click="go">{{ $t('common.confirm') }}</el-button>
      </template>
    </el-dialog>
  </span>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { $t } from '@/i18n'
import { useIsMobile } from '@/composables/useResponsive.js'
import { download27, exportParams } from '@/views/okr/okr27P1b.js'

const props = defineProps({
  scopes: { type: Array, required: true },
  week: { type: String, default: '' },
  year: { type: [String, Number], default: '' },
  month: { type: String, default: '' },
  userId: { type: [String, Number], default: '' },
  team: { type: [String, Number], default: '' }
})
const isMobile = useIsMobile()
const open = ref(false)
const busy = ref(false)
const scope = ref(props.scopes[0])
const format = ref('xlsx')
watch(() => props.scopes, v => { if (!v.includes(scope.value)) scope.value = v[0] })

const params = computed(() => exportParams({ scope: scope.value, format: format.value, week: props.week, year: props.year || (props.week ? String(props.week).slice(0, 4) : ''), month: props.month, userId: props.userId, team: props.team }))
const hint = computed(() => $t(`okr27.export.hints.${scope.value}`, { p0: params.value.week || params.value.month || params.value.year || '' }))

async function go() {
  busy.value = true
  try {
    const r = await download27(params.value)
    ElMessage.success($t('okr27.export.done', { p0: r.name }))
    if (r.split) ElMessage.info({ message: $t('okr27.export.split'), duration: 6000 })
    open.value = false
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.ex { display: inline-flex; }
.ex-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin-bottom: 10px; }
.ex-k { color: var(--el-text-color-secondary); font-size: 13px; min-width: 44px; }
.ex-hint { margin: -4px 0 12px; font-size: 12px; color: var(--el-text-color-secondary); }
</style>
