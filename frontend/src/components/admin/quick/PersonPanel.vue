<template>
  <!-- 0.7.9 选人面板: 搜索(姓名 / 工号) + 项目成员 / 本部门 两组; 行内指派与批量指派共用 -->
  <div class="pp" data-test="person-panel" @click.stop>
    <el-input
      ref="inputRef" v-model="q" size="small" clearable :placeholder="$t('quick.search_person')"
      data-test="person-search" @keydown.enter.prevent="pickFirst"
    />
    <div class="pp-list" v-loading="loading">
      <button v-if="allowClear" type="button" class="pp-item pp-clear" data-test="person-clear" @click="$emit('pick', null)">{{ $t('quick.unassign') }}</button>
      <template v-for="g in groups" :key="g.key">
        <div class="pp-group">{{ $t(`quick.group_${g.key}`) }}</div>
        <button
          v-for="p in g.items" :key="p.userId" type="button" class="pp-item" :class="{ on: isCurrent && isCurrent(p) }"
          data-test="person-option" :data-user="p.userId" @click="$emit('pick', p)"
        >
          <span class="pp-av">{{ (p.name || '?').slice(0, 1) }}</span>
          <span class="pp-name">{{ p.name }}</span>
          <span class="pp-user">{{ p.username }}</span>
          <span v-if="isCurrent && isCurrent(p)" class="pp-check">✓</span>
        </button>
      </template>
      <div v-if="!loading && !groups.length" class="pp-empty" data-test="person-empty">{{ error || $t('quick.no_person') }}</div>
    </div>
  </div>
</template>

<script setup>
import { $t } from '@/i18n'
import { ref, computed, nextTick, watch } from 'vue'
import { groupPeople } from '@/utils/quickEdit.js'

const props = defineProps({
  people: { type: Array, default: () => [] },
  loading: { type: Boolean, default: false },
  error: { type: String, default: '' },
  allowClear: { type: Boolean, default: false },
  isCurrent: { type: Function, default: null },
  active: { type: Boolean, default: false }   // 面板打开时聚焦搜索框并清空上次的搜索词
})
const emit = defineEmits(['pick'])
const q = ref('')
const inputRef = ref(null)
const groups = computed(() => groupPeople(props.people, q.value))
function pickFirst() {
  const first = groups.value[0]?.items[0]
  if (first) emit('pick', first)
}
watch(() => props.active, v => {
  if (!v) return
  q.value = ''
  // 手机上不自动弹键盘(会把面板顶走), 桌面聚焦方便直接打字
  if (window.matchMedia?.('(pointer: fine)').matches) nextTick(() => inputRef.value?.focus?.())
}, { immediate: true })
</script>

<style scoped>
.pp { display: flex; flex-direction: column; gap: 6px; }
.pp-list { max-height: 280px; overflow-y: auto; min-height: 40px; display: flex; flex-direction: column; }
.pp-group { font-size: 11px; color: #a8a29e; padding: 6px 6px 2px; }
.pp-item { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 36px; padding: 4px 6px; border: 0; background: none; border-radius: 6px; cursor: pointer; text-align: left; font-size: 13px; color: #1c1917; }
.pp-item:hover, .pp-item:focus-visible { background: #fff7ed; outline: none; }
.pp-item.on { background: #fff1e6; }
.pp-av { flex: none; width: 22px; height: 22px; border-radius: 50%; background: #d2521e; color: #fff; font-size: 11px; display: inline-flex; align-items: center; justify-content: center; }
.pp-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.pp-user { margin-left: auto; color: #a8a29e; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 90px; }
.pp-check { color: #d2521e; font-weight: 700; }
.pp-clear { color: #b91c1c; }
.pp-empty { color: #a8a29e; font-size: 12px; padding: 10px 6px; text-align: center; }
</style>
