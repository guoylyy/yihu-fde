<template>
  <div class="rdc-box" data-test="rdc-box">
    <div v-if="quote" class="rdc-quote" data-test="rdc-quote">「{{ quote }}」</div>
    <el-mention
      ref="inputRef"
      v-model="text"
      type="textarea"
      :autosize="{ minRows: 2, maxRows: 6 }"
      maxlength="10000"
      :options="options"
      whole
      :placeholder="placeholder || $t('reqdoc.comment_ph')"
      data-test="rdc-input"
      @keydown.ctrl.enter="send"
      @keydown.meta.enter="send"
    />
    <div class="rdc-actions">
      <span class="rdc-hint">{{ $t('reqdoc.mention_hint') }}<span class="rdc-kbd"> · {{ $t('reqdoc.send_shortcut') }}</span></span>
      <el-button v-if="cancelable" size="small" data-test="rdc-cancel" @click="emit('cancel')">{{ $t('common.cancel') }}</el-button>
      <el-button type="primary" size="small" :disabled="!text.trim()" :loading="busy" data-test="rdc-send" @click="send">{{ $t('reqdoc.comment_send') }}</el-button>
    </div>
  </div>
</template>

<script setup>
// 0.7.0 P1-b2 需求文档评论输入框: el-mention(输入 @ 弹本项目团队), 提交时把正文里的 @姓名 换成 userId 一并交出。
// 行级(浮在选区旁)和文档级(右栏底部)共用
import { ref, computed, nextTick } from 'vue'
import { extractMentions } from './reqDocComments.js'

const props = defineProps({
  team: { type: Array, default: () => [] },        // [{ userId, name }]
  quote: { type: String, default: '' },
  placeholder: { type: String, default: '' },
  cancelable: { type: Boolean, default: false },
  busy: { type: Boolean, default: false }
})
const emit = defineEmits(['submit', 'cancel'])

const text = ref('')
const inputRef = ref(null)
const options = computed(() => props.team.map(m => ({ label: m.name, value: m.name, userId: m.userId })))

function send() {
  const body = text.value.trim()
  if (!body || props.busy) return
  emit('submit', { body, mentionedUserIds: extractMentions(body, props.team) })
}
function clear() { text.value = '' }
function focus() { nextTick(() => inputRef.value?.input?.focus?.() ?? inputRef.value?.$el?.querySelector('textarea')?.focus()) }
defineExpose({ clear, focus })
</script>

<style scoped>
.rdc-box { display: flex; flex-direction: column; gap: 8px; }
.rdc-quote { font-size: 12px; color: #5c574f; background: #faf9f7; border-left: 3px solid #d9b26f; padding: 4px 8px; border-radius: 4px; max-height: 4.8em; overflow: hidden; overflow-wrap: anywhere; }
.rdc-actions { display: flex; align-items: center; gap: 8px; justify-content: flex-end; }
.rdc-actions .el-button + .el-button { margin-left: 0; }
.rdc-hint { flex: 1; font-size: 11px; color: #a29d94; }
@media (hover: none) { .rdc-kbd { display: none; } }
</style>
