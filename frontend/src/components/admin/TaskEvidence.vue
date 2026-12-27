<template>
  <!-- 0.8.21 功能验收材料: 截图 / 录屏作为验收证据(老板 12-27「需要能够保留验收的证据」)。
       进入「已验收」前后端硬校验 ≥1 份; 图片点开灯箱(左右切换), 视频点开播放器 -->
  <div class="tev" data-test="task-evidence">
    <div class="tev-head">
      <span class="info-label tev-title" data-test="tev-title">{{ $t('taskEvidence.title', { n: list.length }) }}</span>
      <el-button
        v-if="canUpload" size="small" type="primary" plain class="tev-upload" :disabled="!slots" data-test="tev-upload" @click="pickClick"
      >{{ $t('taskEvidence.upload') }}</el-button>
      <input ref="inputRef" type="file" multiple :accept="EVIDENCE_ACCEPT" class="tev-input" data-test="tev-input" @change="onPick" />
    </div>
    <div v-if="canUpload" class="tev-hint">{{ slots ? $t('taskEvidence.hint', { max: PER_TASK_MAX, left: slots }) : $t('taskEvidence.full', { max: PER_TASK_MAX }) }}</div>

    <div v-if="loadError" class="tev-error" data-test="tev-load-error">{{ loadError }} <el-button link type="primary" size="small" @click="load">{{ $t('taskEvidence.retry') }}</el-button></div>
    <div v-else-if="legacy" class="tev-legacy" data-test="tev-legacy">{{ $t('taskEvidence.legacy') }}</div>
    <div v-else-if="!list.length && !queue.length && !loading" class="tev-empty" data-test="tev-empty">{{ $t('taskEvidence.empty') }}</div>

    <div v-if="list.length" class="tev-grid" data-test="tev-grid">
      <div v-for="f in list" :key="f.id" class="tev-item" :class="f.kind === 'VIDEO' ? 'is-video' : 'is-image'" data-test="tev-item">
        <button type="button" class="tev-thumb" :title="f.fileName" :aria-label="f.kind === 'VIDEO' ? $t('taskEvidence.play') : f.fileName" data-test="tev-open" @click="open(f)">
          <img v-if="f.kind === 'IMAGE'" :src="srcOf(f)" :alt="f.fileName" loading="lazy" draggable="false" />
          <template v-else>
            <video :src="srcOf(f) + '#t=0.1'" preload="metadata" muted playsinline tabindex="-1" @loadedmetadata="onMeta(f, $event)"></video>
            <span class="tev-play" aria-hidden="true" data-test="tev-play">▶</span>
          </template>
        </button>
        <div class="tev-meta">
          <span class="tev-name" :title="f.fileName">{{ f.fileName }}</span>
          <span class="tev-size" data-test="tev-size">{{ fmtSize(f.sizeBytes) }}<template v-if="durations[f.id]"> · {{ durations[f.id] }}</template></span>
        </div>
        <button
          v-if="f.canDelete" type="button" class="tev-del" :disabled="busyId === String(f.id)" :aria-label="$t('taskEvidence.delete')" :title="$t('taskEvidence.delete')"
          data-test="tev-delete" @click.stop="remove(f)"
        ><span class="tev-del-dot" aria-hidden="true">×</span></button>
      </div>
    </div>

    <!-- 上传队列: 进度条 / 逐条失败原因(类型 / 大小 / 重复 / 满了) -->
    <div v-if="queue.length" class="tev-queue" data-test="tev-queue">
      <div v-for="it in queue" :key="it.uid" class="tev-q" :class="'st-' + it.status" data-test="tev-q">
        <div class="tev-q-row">
          <span class="tev-q-name" :title="it.name">{{ it.name }}</span>
          <span class="tev-q-size">{{ fmtSize(it.size) }}</span>
          <el-button v-if="retryable(it)" link type="primary" size="small" data-test="tev-retry" @click="onRetry(it)">{{ $t('taskEvidence.retry') }}</el-button>
          <el-button v-if="it.status === 'error'" link size="small" data-test="tev-q-remove" @click="dropQueued(it)">{{ $t('taskEvidence.remove_from_queue') }}</el-button>
        </div>
        <el-progress v-if="it.status === 'uploading'" :percentage="it.progress" :stroke-width="4" data-test="tev-progress" />
        <div v-else-if="it.status === 'pending'" class="tev-q-wait">{{ $t('taskEvidence.st_pending') }}</div>
        <div v-else-if="it.status === 'error'" class="tev-q-err" data-test="tev-q-error">{{ errorOf(it) }}</div>
      </div>
    </div>

    <!-- 灯箱: 只翻图片; 左右键 / 按钮切换 -->
    <el-dialog v-model="lightbox.open" :title="currentImage?.fileName || ''" width="860px" append-to-body align-center class="tev-lightbox" :fullscreen="isMobile" data-test="tev-lightbox" @keydown.left="step(-1)" @keydown.right="step(1)">
      <div v-if="currentImage" class="tev-lb-body" tabindex="0" @keydown.left="step(-1)" @keydown.right="step(1)">
        <img :src="srcOf(currentImage)" :alt="currentImage.fileName" class="tev-lb-img" data-test="tev-lb-img" />
        <button v-if="images.length > 1" type="button" class="tev-lb-nav prev" :aria-label="$t('taskEvidence.prev')" data-test="tev-lb-prev" @click="step(-1)">‹</button>
        <button v-if="images.length > 1" type="button" class="tev-lb-nav next" :aria-label="$t('taskEvidence.next')" data-test="tev-lb-next" @click="step(1)">›</button>
      </div>
      <div v-if="currentImage" class="tev-lb-foot">
        <span data-test="tev-lb-count">{{ $t('taskEvidence.image_of', { i: lightbox.index + 1, n: images.length }) }}</span>
        <span>{{ fmtSize(currentImage.sizeBytes) }}<template v-if="currentImage.uploadedByName"> · {{ $t('taskEvidence.uploaded_by', { name: currentImage.uploadedByName }) }}</template> · {{ fmtTime(currentImage.uploadedAt) }}</span>
      </div>
    </el-dialog>

    <!-- 播放器 -->
    <el-dialog v-model="player.open" :title="player.item?.fileName || ''" width="860px" append-to-body align-center destroy-on-close class="tev-player" :fullscreen="isMobile" data-test="tev-player">
      <video v-if="player.item" :src="srcOf(player.item)" controls autoplay playsinline class="tev-video" data-test="tev-video"></video>
      <div v-if="player.item" class="tev-lb-foot">
        <span>{{ fmtSize(player.item.sizeBytes) }}<template v-if="durations[player.item.id]"> · {{ durations[player.item.id] }}</template></span>
        <span><template v-if="player.item.uploadedByName">{{ $t('taskEvidence.uploaded_by', { name: player.item.uploadedByName }) }} · </template>{{ fmtTime(player.item.uploadedAt) }}</span>
      </div>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { withBase } from '@/utils/base.js'
import { useIsMobile } from '@/composables/useResponsive.js'
import {
  EVIDENCE_ACCEPT, PER_TASK_MAX, fmtSize, fmtDuration, queueFrom, remaining, retryable, runQueue, isLegacyVerified, stepIndex
} from './taskEvidence.js'
import { requeue } from '@/views/admin/reqdocs/reqDocAttach.js'

const props = defineProps({
  taskId: { type: [String, Number], required: true },
  taskStatus: { type: String, default: '' }
})
const emit = defineEmits(['changed'])
const isMobile = useIsMobile()

const list = ref([])
const canUpload = ref(false)
const loading = ref(false)
const loadError = ref('')
const queue = ref([])
const busyId = ref('')
const inputRef = ref(null)
const durations = reactive({})
const lightbox = reactive({ open: false, index: 0 })
const player = reactive({ open: false, item: null })

const images = computed(() => list.value.filter(f => f.kind === 'IMAGE'))
const currentImage = computed(() => images.value[lightbox.index] || null)
const queuedCount = computed(() => queue.value.filter(i => i.status === 'pending' || i.status === 'uploading').length)
const slots = computed(() => remaining(list.value.length, queuedCount.value))
const legacy = computed(() => !loading.value && !queue.value.length && isLegacyVerified(props.taskStatus, list.value.length))

const srcOf = f => withBase(f.url)
function fmtTime(v) {
  if (!v) return ''
  const d = new Date(v)
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
const errorOf = it => (it.errorKey ? $t(it.errorKey, it.errorParams || {}) : (it.errorText || $t('reqdocAttach.err_unknown')))

async function load() {
  if (!props.taskId) return
  loading.value = true
  loadError.value = ''
  try {
    const d = await fde.tasks.acceptanceFiles(props.taskId)
    list.value = d?.list || []
    canUpload.value = !!d?.canUpload
    emit('changed', list.value.length)
  } catch (e) {
    loadError.value = e.message || $t('taskEvidence.load_error')
  } finally {
    loading.value = false
  }
}

function onMeta(f, ev) {
  const s = fmtDuration(ev?.target?.duration)
  if (s) durations[f.id] = s
}

function pickClick() { inputRef.value?.click() }

async function onPick(ev) {
  const files = ev?.target?.files
  if (!files?.length) return
  const items = queueFrom(files, slots.value)
  if (ev.target) ev.target.value = ''
  queue.value = [...queue.value, ...items]
  await upload()
}

async function upload() {
  // 先把响应式代理拿出来再传: runQueue 就地改 status / progress, 改的是代理, 界面跟着动
  const items = queue.value.filter(i => i.status === 'pending')
  if (!items.length) return
  const { ok } = await runQueue(props.taskId, items, {
    onDone: (it, data) => { list.value = [...list.value, ...(data?.list || [])] }
  })
  // 传成功的从队列拿掉, 失败的留着显示原因
  queue.value = queue.value.filter(i => i.status !== 'done')
  if (ok) {
    ElMessage.success($t('taskEvidence.uploaded', { n: ok }))
    emit('changed', list.value.length)
  }
}

async function onRetry(it) {
  requeue(it)
  await upload()
}
function dropQueued(it) { queue.value = queue.value.filter(i => i !== it) }

function open(f) {
  if (f.kind === 'VIDEO') {
    player.item = f
    player.open = true
    return
  }
  lightbox.index = Math.max(0, images.value.findIndex(x => x.id === f.id))
  lightbox.open = true
}
function step(dir) { lightbox.index = stepIndex(lightbox.index, images.value.length, dir) }

async function remove(f) {
  try {
    await ElMessageBox.confirm($t('taskEvidence.delete_confirm', { name: f.fileName }), $t('taskEvidence.delete_title'), {
      type: 'warning', confirmButtonText: $t('taskEvidence.delete'), cancelButtonText: $t('common.cancel'), confirmButtonClass: 'el-button--danger'
    })
  } catch { return }
  busyId.value = String(f.id)
  try {
    await fde.tasks.removeAcceptanceFile(f.id)
    list.value = list.value.filter(x => x.id !== f.id)
    ElMessage.success($t('taskEvidence.deleted'))
    emit('changed', list.value.length)
  } catch (e) {
    ElMessage.error(e.message)
  } finally {
    busyId.value = ''
  }
}

watch(() => props.taskId, () => {
  list.value = []
  queue.value = []
  load()
}, { immediate: true })

defineExpose({ load, count: () => list.value.length })
</script>

<style scoped>
.tev { margin-top: 16px; padding-top: 12px; border-top: 1px dashed #e6e0da; }
.tev-head { display: flex; align-items: center; gap: 10px; }
.tev-title { margin: 0; font-weight: 600; color: #333; }
.tev-input { display: none; }
.tev-hint { margin-top: 4px; font-size: 12px; color: #999; }
.tev-empty { margin-top: 8px; padding: 12px; font-size: 13px; color: #888; background: #faf8f6; border: 1px dashed #e0d8d0; border-radius: 6px; }
.tev-legacy { margin-top: 8px; padding: 8px 12px; font-size: 13px; color: #7a5c00; background: #fff8db; border: 1px solid #f5e19a; border-radius: 6px; }
.tev-error { margin-top: 8px; font-size: 13px; color: #c2362b; }
.tev-grid { margin-top: 10px; display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 10px; }
.tev-item { position: relative; min-width: 0; }
.tev-thumb {
  display: block; width: 100%; aspect-ratio: 4 / 3; padding: 0; border: 1px solid #e6e0da; border-radius: 6px; overflow: hidden;
  background: #f4f1ee; cursor: zoom-in; position: relative;
}
.is-video .tev-thumb { cursor: pointer; background: #222; }
.tev-thumb img, .tev-thumb video { width: 100%; height: 100%; object-fit: cover; display: block; pointer-events: none; }
.tev-thumb:hover { border-color: #d2521e; }
.tev-play {
  position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 36px; height: 36px; border-radius: 50%;
  background: rgba(0, 0, 0, 0.55); color: #fff; font-size: 15px; line-height: 36px; text-align: center; padding-left: 3px; box-sizing: border-box;
}
.tev-meta { display: flex; flex-direction: column; margin-top: 4px; line-height: 1.35; min-width: 0; }
.tev-name { font-size: 12px; color: #444; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tev-size { font-size: 11px; color: #999; }
.tev-del { position: absolute; top: 0; right: 0; width: 34px; height: 34px; border: none; padding: 0; background: transparent; cursor: pointer; }
.tev-del-dot {
  position: absolute; top: 4px; right: 4px; width: 26px; height: 26px; border-radius: 50%;
  background: rgba(0, 0, 0, 0.55); color: #fff; font-size: 16px; line-height: 26px; text-align: center;
}
.tev-del:hover .tev-del-dot { background: #c2362b; }
.tev-queue { margin-top: 10px; display: flex; flex-direction: column; gap: 6px; }
.tev-q { padding: 6px 8px; border: 1px solid #eee; border-radius: 6px; font-size: 12px; }
.tev-q.st-error { border-color: #f3c7c2; background: #fff6f5; }
.tev-q-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.tev-q-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #444; }
.tev-q-size, .tev-q-wait { color: #999; }
.tev-q-err { margin-top: 2px; color: #c2362b; word-break: break-all; }
.tev-lb-body { position: relative; display: flex; align-items: center; justify-content: center; background: #111; border-radius: 6px; min-height: 200px; outline: none; }
.tev-lb-img { max-width: 100%; max-height: 70vh; object-fit: contain; display: block; }
.tev-lb-nav {
  position: absolute; top: 50%; transform: translateY(-50%); width: 44px; height: 44px; border: none; border-radius: 50%;
  background: rgba(0, 0, 0, 0.5); color: #fff; font-size: 28px; line-height: 40px; cursor: pointer; padding: 0;
}
.tev-lb-nav.prev { left: 8px; }
.tev-lb-nav.next { right: 8px; }
.tev-lb-foot { margin-top: 8px; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; font-size: 12px; color: #888; }
.tev-video { display: block; width: 100%; max-height: 70vh; background: #000; border-radius: 6px; }

/* 手机: 网格两列起换行, 点按区 44px(0.8.20 口径) */
@media (max-width: 767px) {
  .tev-grid { grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 8px; }
  .tev-upload { min-height: 44px; min-width: 64px; }
  .tev-del { width: 44px; height: 44px; }
  .tev-lb-img, .tev-video { max-height: calc(100vh - 160px); }
}
</style>
