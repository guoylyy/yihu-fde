<template>
  <div class="rda-picker" data-test="rda-picker">
    <div
      class="rda-drop" :class="{ over: dragOver, disabled }" role="button" :tabindex="disabled ? -1 : 0"
      :aria-disabled="disabled ? 'true' : 'false'" data-test="rda-drop"
      @dragover.prevent="!disabled && (dragOver = true)" @dragleave.prevent="dragOver = false" @drop.prevent="onDrop"
      @click="pickClick" @keydown.enter.prevent="pickClick" @keydown.space.prevent="pickClick"
    >
      <input ref="inputRef" type="file" multiple :accept="ATTACH_ACCEPT" class="rda-input" data-test="rda-input" @change="onPick" />
      <el-icon class="rda-drop-icon"><Paperclip /></el-icon>
      <span class="rda-drop-text">{{ disabled ? $t('reqdocAttach.full') : $t('reqdocAttach.drop_here') }}</span>
    </div>
    <div class="rda-hint" data-test="rda-hint">{{ $t('reqdocAttach.hint', { max: ATTACH_MAX_COUNT, left: slots }) }}</div>

    <ul v-if="items.length" class="rda-queue" data-test="rda-queue">
      <li v-for="it in items" :key="it.uid" class="rda-q" :class="it.status" :data-status="it.status" data-test="rda-queue-item">
        <span class="rda-badge" :class="`k-${kindOf(it.name)}`">{{ badgeOf(it.name) }}</span>
        <div class="rda-q-main">
          <div class="rda-q-name" :title="it.name">{{ it.name }}</div>
          <div v-if="it.status === 'uploading'" class="rda-bar" role="progressbar" :aria-valuenow="it.progress" aria-valuemin="0" aria-valuemax="100" data-test="rda-progress">
            <span :style="{ width: `${it.progress}%` }"></span>
          </div>
          <div v-else-if="it.status === 'error'" class="rda-q-err" data-test="rda-queue-error">{{ errorOf(it) }}</div>
          <div v-else class="rda-q-meta">
            {{ fmtSize(it.size) }} · {{ it.status === 'done' ? $t('reqdocAttach.st_done') : $t('reqdocAttach.st_pending') }}
          </div>
        </div>
        <span v-if="it.status === 'uploading'" class="rda-q-pct">{{ it.progress }}%</span>
        <el-button v-if="retryable(it)" link type="primary" size="small" data-test="rda-retry" @click="emit('retry', it)">{{ $t('reqdocAttach.retry') }}</el-button>
        <el-button v-if="it.status !== 'uploading' && it.status !== 'done'" link size="small" :aria-label="$t('reqdocAttach.remove_from_queue')" data-test="rda-queue-remove" @click="emit('remove', it)">✕</el-button>
      </li>
    </ul>
  </div>
</template>

<script setup>
// 0.8.2 附件选择 + 上传队列(详情页附件区块 / 新建弹窗共用): 多选 / 拖拽; 每个文件一行: 进度 / 排队 / 失败原因(类型 / 大小 / 重复) + 重试
// 队列数据由父组件持有(reactive 数组), 这里只画和发事件
import { ref } from 'vue'
import { Paperclip } from '@element-plus/icons-vue'
import { $t } from '@/i18n'
import { ATTACH_ACCEPT, ATTACH_MAX_COUNT, fmtSize, kindOf, badgeOf, retryable } from './reqDocAttach.js'

const props = defineProps({
  items: { type: Array, default: () => [] },
  slots: { type: Number, default: ATTACH_MAX_COUNT },  // 还能再传几个
  disabled: { type: Boolean, default: false }
})
const emit = defineEmits(['pick', 'retry', 'remove'])

const inputRef = ref(null)
const dragOver = ref(false)

function pickClick() {
  if (!props.disabled) inputRef.value?.click()
}
function onPick(e) {
  const files = Array.from(e.target.files || [])
  e.target.value = ''
  if (files.length) emit('pick', files)
}
function onDrop(e) {
  dragOver.value = false
  if (props.disabled) return
  const files = Array.from(e.dataTransfer?.files || [])
  if (files.length) emit('pick', files)
}
const errorOf = it => (it.errorKey ? $t(it.errorKey, it.errorParams || {}) : it.errorText || $t('reqdocAttach.err_unknown'))
</script>

<style scoped>
.rda-picker { width: 100%; min-width: 0; }
.rda-drop {
  display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 8px 12px;
  border: 1.5px dashed rgba(28, 25, 23, .22); border-radius: 10px; background: #faf9f7; cursor: pointer;
  color: #5c574f; font-size: 13px; transition: border-color .15s, background .15s; text-align: center;
}
.rda-drop:hover, .rda-drop:focus-visible, .rda-drop.over { border-color: #1c1917; background: #f0eee9; outline: none; }
.rda-drop.disabled { cursor: not-allowed; opacity: .6; }
.rda-input { display: none; }
.rda-drop-icon { font-size: 18px; flex-shrink: 0; }
.rda-drop-text { min-width: 0; }
.rda-hint { margin-top: 4px; font-size: 12px; line-height: 1.5; color: #8a847a; }
.rda-queue { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.rda-q { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 6px 8px; border-radius: 8px; background: #faf9f7; }
.rda-q.error { background: #fdf1ee; }
.rda-q.done { background: #f0f7f1; }
.rda-q-main { flex: 1; min-width: 0; }
.rda-q-name { font-size: 13px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rda-q-meta { font-size: 12px; color: #8a847a; }
.rda-q-err { font-size: 12px; color: #b42318; line-height: 1.45; overflow-wrap: anywhere; }
.rda-q-pct { font-size: 12px; color: #5c574f; font-variant-numeric: tabular-nums; flex-shrink: 0; }
.rda-bar { height: 4px; margin-top: 5px; border-radius: 2px; background: rgba(28, 25, 23, .1); overflow: hidden; }
.rda-bar span { display: block; height: 100%; background: #1c1917; transition: width .15s; }
</style>

<style>
/* 附件类型色块: 选择队列与附件列表共用 */
.rda-badge {
  flex-shrink: 0; width: 34px; height: 34px; border-radius: 7px; display: inline-flex; align-items: center; justify-content: center;
  font-size: 10px; font-weight: 700; letter-spacing: .02em; color: #fff; background: #78716c;
}
.rda-badge.k-pdf { background: #c2410c; }
.rda-badge.k-html { background: #7c3aed; }
.rda-badge.k-word { background: #2563eb; }
.rda-badge.k-excel { background: #15803d; }
.rda-badge.k-ppt { background: #ea580c; }
.rda-badge.k-image { background: #0891b2; }
.rda-badge.k-zip { background: #57534e; }
.rda-badge.k-text { background: #a8a29e; }
</style>
