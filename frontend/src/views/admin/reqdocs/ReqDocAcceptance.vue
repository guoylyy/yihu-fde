<template>
  <section ref="root" class="rdac" :class="{ 'is-accepted': ui.accepted, 'is-flash': flash }" data-test="rdac">
    <div class="rdac-head">
      <span class="rdac-title">{{ $t('reqdocAccept.title') }}</span>
      <span v-if="ui.accepted" class="rdac-state ok" data-test="rdac-state">
        <b>{{ $t('reqdocAccept.accepted') }}</b>
        <span>· {{ acceptedDay }}</span>
        <span v-if="doc.acceptedByName">· {{ doc.acceptedByName }}</span>
      </span>
      <span v-else class="rdac-state" data-test="rdac-state"><b>{{ $t('reqdocAccept.not_accepted') }}</b></span>
      <el-button
        v-if="ui.canUnaccept" link size="small" class="rdac-unaccept" :loading="busy === 'unaccept'" data-test="rdac-unaccept" @click="unaccept"
      >{{ $t('reqdocAccept.btn_unaccept') }}</el-button>
      <span v-if="ui.readonly" class="rdac-ro" data-test="rdac-readonly">{{ $t('reqdocAccept.voided_readonly') }}</span>
    </div>

    <div v-if="ui.canDownload" class="rdac-gen" data-test="rdac-gen">
      <el-button size="small" :icon="Download" :loading="busy === 'xlsx'" data-test="rdac-xlsx" @click="openSheet('xlsx')">{{ $t('reqdocAccept.btn_xlsx') }}</el-button>
      <el-button size="small" :icon="Printer" :loading="busy === 'html'" data-test="rdac-print" @click="openSheet('html')">{{ $t('reqdocAccept.btn_print') }}</el-button>
    </div>

    <div class="rdac-sub">{{ $t('reqdocAccept.files_title') }} <em data-test="rdac-count">{{ files.length }}</em></div>
    <div v-if="loadError" class="rdac-err" data-test="rdac-load-error">
      {{ loadError }} <el-button link type="primary" size="small" @click="load">{{ $t('common.retry') }}</el-button>
    </div>
    <ul v-else-if="files.length" class="rdac-list" data-test="rdac-list">
      <li v-for="a in files" :key="a.id" class="rdac-item" data-test="rdac-item">
        <span class="rdac-badge" :class="`k-${kindOf(a.fileName)}`">{{ badgeOf(a.fileName) }}</span>
        <div class="rdac-item-main">
          <button
            type="button" class="rdac-name" :title="$t('reqdocAttach.open_download')" :disabled="busy === `open-${a.id}`"
            data-test="rdac-open" @click="open(a)"
          >{{ a.fileName }}<span class="rdac-act">{{ a.preview ? '↗' : '↓' }}</span></button>
          <div class="rdac-meta" data-test="rdac-meta">
            <span>{{ fmtSize(a.sizeBytes) }}</span><span>{{ a.uploadedByName || '—' }}</span><span>{{ fmtTime(a.uploadedAt) }}</span>
          </div>
        </div>
        <el-button
          v-if="a.canDelete && !ui.readonly" link type="danger" size="small" :icon="Delete" :aria-label="$t('reqdocAccept.delete')"
          :loading="busy === `del-${a.id}`" data-test="rdac-delete" @click="remove(a)"
        />
      </li>
    </ul>
    <div v-else-if="!loading" class="rdac-empty" data-test="rdac-empty">{{ $t('reqdocAccept.empty') }}</div>

    <div v-if="ui.canUpload || ui.canMark || ui.needFileHint" class="rdac-acts">
      <template v-if="ui.canUpload">
        <input ref="picker" type="file" class="rdac-input" :accept="ACCEPT_INPUT" data-test="rdac-input" @change="onPick">
        <el-button size="small" :icon="Upload" :loading="busy === 'upload'" data-test="rdac-upload" @click="picker?.click()">
          {{ busy === 'upload' ? $t('reqdocAccept.uploading', { p: progress }) : $t('reqdocAccept.btn_upload') }}
        </el-button>
      </template>
      <el-button v-if="ui.canMark" type="success" size="small" :loading="busy === 'accept'" data-test="rdac-accept" @click="accept">{{ $t('reqdocAccept.btn_accept') }}</el-button>
      <span v-else-if="ui.needFileHint" class="rdac-hint" data-test="rdac-need-file">{{ $t('reqdocAccept.need_file') }}</span>
    </div>
  </section>
</template>

<script setup>
// 0.8.7 需求文档详情「验收」区块(附件区下面): 状态行 + 生成验收清单(Excel / 打印存 PDF) + 签字件(上传 / 列表 / 删除) + 标记 / 取消验收
// 签字件 = 附件 kind=ACCEPTANCE(与辅助附件同一个列表接口, 这里只取签字件); 已作废: 只读(签字件可下载)
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Delete, Download, Printer, Upload } from '@element-plus/icons-vue'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { fmtTime } from './reqDocUtils.js'
import { fmtSize, kindOf, badgeOf, openAttachment } from './reqDocAttach.js'
import { ACCEPT_INPUT, precheckAcceptance, acceptanceFiles, acceptanceUi, uploadAcceptanceFile, openChecklist } from './reqDocAccept.js'

const props = defineProps({
  doc: { type: Object, required: true }
})
const emit = defineEmits(['changed'])

const files = ref([])
const loading = ref(false)
const loadError = ref('')
const busy = ref('')
const progress = ref(0)
const picker = ref(null)
const root = ref(null)
const flash = ref(false)
let flashTimer = null

const ui = computed(() => acceptanceUi(props.doc, files.value))
const acceptedDay = computed(() => fmtTime(props.doc.acceptedAt).slice(0, 10))

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const d = await fde.requirementDocs.attachments(props.doc.id)
    files.value = acceptanceFiles(d.list)
  } catch (e) {
    loadError.value = e.message
  } finally {
    loading.value = false
  }
}

async function openSheet(format) {
  busy.value = format
  try {
    await openChecklist(props.doc.id, format, fde.requirementDocs.checklistTicket)
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = ''
  }
}

async function onPick(ev) {
  const file = ev.target.files?.[0]
  ev.target.value = ''
  if (!file) return
  const bad = precheckAcceptance(file)
  if (bad) return ElMessage.error($t(bad.key, bad.params))
  busy.value = 'upload'
  progress.value = 0
  try {
    await uploadAcceptanceFile(props.doc.id, file, { onProgress: p => { progress.value = p } })
    ElMessage.success($t('reqdocAccept.uploaded', { name: file.name }))
    await load()
    emit('changed')
  } catch (e) {
    ElMessage.error(e.error === 'NETWORK' ? $t('reqdocAttach.err_network') : e.message)
  } finally {
    busy.value = ''
  }
}

async function open(a) {
  busy.value = `open-${a.id}`
  try {
    await openAttachment(a, fde.requirementDocs.attachmentTicket)
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = ''
  }
}

async function remove(a) {
  try {
    await ElMessageBox.confirm($t('reqdocAccept.delete_confirm', { name: a.fileName }), $t('reqdocAccept.delete'), { type: 'warning', confirmButtonText: $t('reqdocAccept.delete'), cancelButtonText: $t('common.cancel') })
  } catch { return }
  busy.value = `del-${a.id}`
  try {
    await fde.requirementDocs.removeAttachment(a.id)
    ElMessage.success($t('reqdocAttach.deleted'))
    await load()
    emit('changed')
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busy.value = ''
  }
}

async function setAccepted(accepted) {
  const key = accepted ? 'accept' : 'unaccept'
  try {
    await ElMessageBox.confirm($t(`reqdocAccept.${key}_confirm`), $t(`reqdocAccept.btn_${key}`), {
      type: accepted ? 'success' : 'warning', confirmButtonText: $t(`reqdocAccept.btn_${key}`), cancelButtonText: $t('common.cancel')
    })
  } catch { return }
  busy.value = key
  try {
    await fde.requirementDocs.accept(props.doc.id, accepted)
    ElMessage.success($t(`reqdocAccept.${key}_done`))
    emit('changed')
  } catch (e) {
    ElMessage.error(e.message)
    if (e.data?.error === 'ACCEPTANCE_FILE_REQUIRED') load()
  } finally {
    busy.value = ''
  }
}
const accept = () => setAccepted(true)
const unaccept = () => setAccepted(false)

// 0.8.22 「标记已上线」被拦时宿主调用: 滚到本区并高亮 2.4 秒
function focus() {
  root.value?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  clearTimeout(flashTimer)
  flash.value = false
  flashTimer = setTimeout(() => {
    flash.value = true
    flashTimer = setTimeout(() => { flash.value = false }, 2400)
  }, 30)
}

watch(() => props.doc.id, load)
onMounted(load)
onBeforeUnmount(() => clearTimeout(flashTimer))
defineExpose({ load, focus })
</script>

<style scoped>
.rdac { padding: 12px 0 10px; border-bottom: 1px solid rgba(28, 25, 23, .08); margin-bottom: 2px; min-width: 0; scroll-margin-top: 72px; border-radius: 8px; transition: background-color .3s, box-shadow .3s; }
.rdac.is-flash { background: #fffaeb; box-shadow: 0 0 0 6px #fffaeb, 0 0 0 8px #f3d38a; }
.rdac-head { display: flex; align-items: center; gap: 6px 8px; flex-wrap: wrap; margin-bottom: 8px; }
.rdac-title { font-size: 14px; font-weight: 600; color: #1c1917; }
.rdac-state { display: inline-flex; flex-wrap: wrap; gap: 4px; align-items: baseline; padding: 1px 8px; border-radius: 999px; background: #f1efec; color: #78716c; font-size: 12px; line-height: 20px; min-width: 0; }
.rdac-state b { font-weight: 600; }
.rdac-state.ok { background: #e8f5ec; color: #18794e; }
.rdac-unaccept { color: #8a847a; }
.rdac-ro { font-size: 12px; color: #8a847a; margin-left: auto; }
.rdac-gen { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.rdac-gen .el-button + .el-button { margin-left: 0; }
.rdac-sub { font-size: 12px; color: #5c574f; }
.rdac-sub em { font-style: normal; color: #8a847a; font-variant-numeric: tabular-nums; margin-left: 2px; }
.rdac-list { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.rdac-item { display: flex; align-items: center; gap: 10px; padding: 6px 4px; border-radius: 8px; min-width: 0; }
.rdac-item:hover { background: #faf9f7; }
.rdac-item-main { flex: 1; min-width: 0; }
.rdac-badge { flex: none; width: 34px; padding: 3px 0; border-radius: 5px; text-align: center; font-size: 10px; font-weight: 700; color: #fff; background: #8a847a; }
.rdac-badge.k-pdf { background: #c2410c; }
.rdac-badge.k-word { background: #1d4ed8; }
.rdac-badge.k-excel { background: #15803d; }
.rdac-badge.k-image { background: #7c3aed; }
.rdac-badge.k-video { background: #be185d; }
.rdac-name {
  display: block; max-width: 100%; padding: 0; border: 0; background: none; cursor: pointer; text-align: left;
  font: inherit; font-size: 13px; font-weight: 500; color: #1c1917; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.rdac-name:hover, .rdac-name:focus-visible { text-decoration: underline; outline: none; }
.rdac-name:disabled { opacity: .6; cursor: progress; }
.rdac-act { margin-left: 4px; color: #8a847a; font-size: 12px; }
.rdac-meta { display: flex; flex-wrap: wrap; gap: 0 8px; font-size: 12px; color: #8a847a; line-height: 1.5; }
.rdac-meta span + span::before { content: '·'; margin-right: 8px; color: #c7c2bb; }
.rdac-empty { margin-top: 6px; font-size: 13px; color: #a8a29e; line-height: 1.5; }
.rdac-err { margin-top: 6px; font-size: 13px; color: #b42318; }
.rdac-acts { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 10px; }
.rdac-acts .el-button + .el-button { margin-left: 0; }
.rdac-input { display: none; }
.rdac-hint { font-size: 12px; color: #8a847a; }
@media (max-width: 767px) {
  .rdac-item { padding: 8px 2px; }
  .rdac-name { font-size: 14px; }
  /* 手机 390: 按钮点击区 ≥ 44px、相邻 ≥ 8px; 两个生成按钮等宽并排 */
  .rdac-gen { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; margin-bottom: 12px; }
  .rdac-gen .el-button { height: 44px; padding: 0 8px; width: 100%; min-width: 0; }
  .rdac-acts { gap: 8px; }
  .rdac-acts .el-button { height: 44px; padding: 0 16px; font-size: 13px; }
  .rdac-unaccept.el-button { height: 44px; padding: 0 8px; }
  .rdac-name { min-height: 44px; display: flex; align-items: center; }
  .rdac-meta { margin-top: -10px; }
  .rdac-meta span:last-child { flex-basis: 100%; }
  .rdac-meta span:last-child::before { content: none; }
  .rdac-item .el-button.is-link { width: 44px; height: 44px; }
  /* 0.8.22 空态文案带「上传后才能标记上线」, 手机上也要显示(不再被「传上签字件后才能标记验收」合并掉) */
}
</style>
