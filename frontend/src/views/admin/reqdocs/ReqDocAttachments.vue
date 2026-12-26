<template>
  <section class="rda" data-test="rda">
    <div class="rda-head">
      <span class="rda-title">{{ $t('reqdocAttach.title') }}</span>
      <em class="rda-count" data-test="rda-count">{{ list.length }}/{{ max }}</em>
      <span v-if="voidedRO" class="rda-ro" data-test="rda-readonly">{{ $t('reqdocAttach.voided_readonly') }}</span>
    </div>

    <ReqDocAttachPicker
      v-if="canUpload" :items="queue" :slots="slots" :disabled="slots <= 0 && !queue.some(q => q.status === 'pending')"
      @pick="onPick" @retry="onRetry" @remove="onRemoveQueued"
    />

    <div v-if="loadError" class="rda-load-err" data-test="rda-load-error">
      {{ loadError }} <el-button link type="primary" size="small" @click="load">{{ $t('common.retry') }}</el-button>
    </div>
    <ul v-else-if="list.length" class="rda-list" data-test="rda-list">
      <li v-for="a in shown" :key="a.id" class="rda-item" data-test="rda-item">
        <span class="rda-badge" :class="`k-${kindOf(a.fileName)}`">{{ badgeOf(a.fileName) }}</span>
        <div class="rda-item-main">
          <button
            type="button" class="rda-name" :title="a.preview ? $t('reqdocAttach.open_preview') : $t('reqdocAttach.open_download')"
            :disabled="busyId === String(a.id)" data-test="rda-open" @click="open(a)"
          >{{ a.fileName }}<span class="rda-act">{{ a.preview ? '↗' : '↓' }}</span></button>
          <div class="rda-meta" data-test="rda-meta">
            <span>{{ fmtSize(a.sizeBytes) }}</span><span>{{ a.uploadedByName || '—' }}</span><span>{{ fmtTime(a.uploadedAt) }}</span>
          </div>
        </div>
        <el-button
          v-if="a.canDelete" link type="danger" size="small" :icon="Delete" :aria-label="$t('reqdocAttach.delete')"
          :loading="busyId === `del-${a.id}`" data-test="rda-delete" @click="remove(a)"
        />
      </li>
    </ul>
    <div v-else-if="!loading" class="rda-empty" data-test="rda-empty">{{ $t('reqdocAttach.empty') }}</div>
    <button v-if="list.length > FOLD_AT" type="button" class="rda-more" data-test="rda-more" @click="expanded = !expanded">
      {{ expanded ? $t('reqdocAttach.collapse') : $t('reqdocAttach.show_all', { n: list.length }) }}
    </button>
  </section>
</template>

<script setup>
// 0.8.2 需求文档详情「附件」区块: 上传(多选 / 拖拽, 逐个带进度, 失败逐条说原因 + 重试) + 列表(类型色块 / 文件名 / 大小 / 上传人 / 时间 / 删除)
// 点文件名: pdf / html 新窗口预览, 其余下载(都先换 2 分钟短票, 见 reqDocAttach.js openAttachment)
// 已作废文档: 只能看 / 下载, 不显示上传与删除(后端同样 409)
import { ref, reactive, computed, watch, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Delete } from '@element-plus/icons-vue'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import ReqDocAttachPicker from './ReqDocAttachPicker.vue'
import { fmtTime } from './reqDocUtils.js'
import { ATTACH_MAX_COUNT, fmtSize, kindOf, badgeOf, queueFrom, runQueue, requeue, remaining, openAttachment } from './reqDocAttach.js'
import { plainFiles } from './reqDocAccept.js'

const props = defineProps({
  docId: { type: [String, Number], required: true },
  voided: { type: Boolean, default: false }
})
const emit = defineEmits(['changed'])

const FOLD_AT = 6
const list = ref([])
const meta = ref({ canUpload: false, max: ATTACH_MAX_COUNT })
const loading = ref(false)
const loadError = ref('')
const queue = reactive([])
const busyId = ref('')
const expanded = ref(false)
let running = false

const max = computed(() => meta.value.max || ATTACH_MAX_COUNT)
const canUpload = computed(() => !!meta.value.canUpload && !props.voided)
const voidedRO = computed(() => props.voided || meta.value.docStatus === 'VOIDED')
const queued = computed(() => queue.filter(q => q.status === 'pending' || q.status === 'uploading').length)
const slots = computed(() => remaining(list.value.length, queued.value))
const shown = computed(() => (expanded.value || list.value.length <= FOLD_AT ? list.value : list.value.slice(0, FOLD_AT - 1)))

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const d = await fde.requirementDocs.attachments(props.docId)
    list.value = plainFiles(d.list)   // 0.8.7 签字件(kind=ACCEPTANCE)在下面的「验收」区, 这里只列辅助附件
    meta.value = d
  } catch (e) {
    loadError.value = e.message
  } finally {
    loading.value = false
  }
}

async function run() {
  if (running) return   // 进行中的循环会接着处理新排进来的
  running = true
  try {
    const r = await runQueue(props.docId, queue)
    if (r.ok) {
      await load()
      emit('changed', list.value.length)
      ElMessage.success($t('reqdocAttach.uploaded', { n: r.ok }))
    }
    // 传好的从队列里拿掉, 失败的留着(带原因 / 重试)
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].status === 'done') queue.splice(i, 1)
  } finally {
    running = false
  }
}

function onPick(files) {
  queue.push(...queueFrom(files, slots.value))
  run()
}
function onRetry(it) {
  requeue(it)
  run()
}
function onRemoveQueued(it) {
  const i = queue.indexOf(it)
  if (i >= 0) queue.splice(i, 1)
}

async function open(a) {
  busyId.value = String(a.id)
  try {
    await openAttachment(a, fde.requirementDocs.attachmentTicket)
  } catch (e) {
    ElMessage.error(e.message)
    if (e.data?.error === 'NOT_FOUND') load()
  } finally {
    busyId.value = ''
  }
}

async function remove(a) {
  try {
    await ElMessageBox.confirm($t('reqdocAttach.delete_confirm', { name: a.fileName }), $t('reqdocAttach.delete'), { type: 'warning', confirmButtonText: $t('reqdocAttach.delete'), cancelButtonText: $t('common.cancel') })
  } catch { return }
  busyId.value = `del-${a.id}`
  try {
    await fde.requirementDocs.removeAttachment(a.id)
    ElMessage.success($t('reqdocAttach.deleted'))
    await load()
    emit('changed', list.value.length)
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busyId.value = ''
  }
}

watch(() => props.docId, () => { queue.splice(0); load() })
watch(() => props.voided, () => load())
onMounted(load)
defineExpose({ load })
</script>

<style scoped>
.rda { padding: 12px 0 10px; border-bottom: 1px solid rgba(28, 25, 23, .08); margin-bottom: 2px; min-width: 0; }
.rda-head { display: flex; align-items: baseline; gap: 6px; margin-bottom: 8px; flex-wrap: wrap; }
.rda-title { font-size: 14px; font-weight: 600; color: #1c1917; }
.rda-count { font-style: normal; font-size: 12px; color: #8a847a; font-variant-numeric: tabular-nums; }
.rda-ro { font-size: 12px; color: #8a847a; margin-left: auto; }
.rda-list { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.rda-item { display: flex; align-items: center; gap: 10px; padding: 6px 4px; border-radius: 8px; min-width: 0; }
.rda-item:hover { background: #faf9f7; }
.rda-item-main { flex: 1; min-width: 0; }
.rda-name {
  display: block; max-width: 100%; padding: 0; border: 0; background: none; cursor: pointer; text-align: left;
  font: inherit; font-size: 13px; font-weight: 500; color: #1c1917; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.rda-name:hover, .rda-name:focus-visible { text-decoration: underline; outline: none; }
.rda-name:disabled { opacity: .6; cursor: progress; }
.rda-act { margin-left: 4px; color: #8a847a; font-size: 12px; }
.rda-meta { display: flex; flex-wrap: wrap; gap: 0 8px; font-size: 12px; color: #8a847a; line-height: 1.5; }
.rda-meta span + span::before { content: '·'; margin-right: 8px; color: #c7c2bb; }
.rda-empty { margin-top: 10px; font-size: 13px; color: #a8a29e; }
.rda-load-err { margin-top: 10px; font-size: 13px; color: #b42318; }
.rda-more { margin-top: 4px; padding: 4px 0; border: 0; background: none; color: #5c574f; font-size: 12px; cursor: pointer; text-decoration: underline; }
@media (max-width: 767px) {
  .rda-item { padding: 8px 2px; }
  .rda-name { font-size: 14px; }
}
</style>
