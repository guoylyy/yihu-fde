<template>
  <el-dialog
    :model-value="modelValue"
    :title="isEdit ? $t('reqdoc.edit_title') : $t('reqdoc.new')"
    :width="dialogWidth"
    :fullscreen="isMobile"
    :close-on-click-modal="false"
    class="rd-editor-dialog"
    append-to-body
    destroy-on-close
    data-test="rd-editor"
    @update:model-value="v => emit('update:modelValue', v)"
    @open="reset"
  >
    <div v-if="!isEdit" class="rd-mode">
      <el-radio-group v-model="mode" data-test="rd-mode">
        <el-radio-button value="upload" data-test="rd-mode-upload">{{ $t('reqdoc.mode_upload') }}</el-radio-button>
        <el-radio-button value="write" data-test="rd-mode-write">{{ $t('reqdoc.mode_write') }}</el-radio-button>
      </el-radio-group>
    </div>

    <el-form label-position="top" class="rd-form" @submit.prevent>
      <div class="rd-row">
        <el-form-item v-if="!isEdit" :label="$t('reqdoc.project')" :error="errText('projectId')" class="rd-project" required>
          <el-select v-model="form.projectId" filterable :placeholder="$t('reqdoc.choose_project')" data-test="rd-form-project" @change="clearErr('projectId')">
            <el-option v-for="p in projects" :key="p.id" :label="`${p.code} ${p.name}`" :value="String(p.id)" />
          </el-select>
        </el-form-item>
        <el-form-item :label="$t('reqdoc.title_label')" :error="errText('title')" class="rd-title" :required="isEdit">
          <el-input
            v-model="form.title" maxlength="200" data-test="rd-form-title"
            :placeholder="titlePlaceholder"
            @input="onTitleInput"
          />
        </el-form-item>
      </div>

      <!-- 方式一: 上传 -->
      <el-form-item v-if="mode === 'upload'" :error="errText('file')" class="rd-file-item">
        <div
          class="rd-drop" :class="{ over: dragOver, picked: !!file }" data-test="rd-drop"
          @dragover.prevent="dragOver = true" @dragleave.prevent="dragOver = false" @drop.prevent="onDrop"
          @click="!file && fileInput?.click()"
        >
          <input ref="fileInput" type="file" :accept="ACCEPT_ATTR" class="rd-file-input" data-test="rd-file-input" @change="onPick" />
          <template v-if="!file">
            <el-icon class="rd-drop-icon"><UploadFilled /></el-icon>
            <div class="rd-drop-text">{{ $t('reqdoc.drop_here') }} <em>{{ $t('reqdoc.pick_file') }}</em></div>
          </template>
          <div v-else class="rd-picked" data-test="rd-picked">
            <el-icon><Document /></el-icon>
            <span class="rd-picked-name">{{ file.name }}</span>
            <span class="rd-picked-size">{{ sizeText(file.size) }}</span>
            <el-button link type="danger" size="small" @click.stop="removeFile">{{ $t('reqdoc.remove_file') }}</el-button>
          </div>
        </div>
        <div class="rd-file-hint">{{ $t('reqdoc.file_hint') }}</div>
      </el-form-item>

      <!-- 方式二: 在线写(左写右预览; 手机上切换) -->
      <el-form-item v-else :error="errText('contentMd')" class="rd-write-item">
        <div class="rd-write-bar">
          <el-button-group size="small">
            <el-button @click="insert('## ')">H2</el-button>
            <el-button @click="insert('### ')">H3</el-button>
            <el-button @click="insert('**', '**')"><strong>B</strong></el-button>
            <el-button @click="insert('- ')">•</el-button>
          </el-button-group>
          <el-button size="small" data-test="rd-insert-template" @click="insertTemplate">{{ $t('reqdoc.insert_template') }}</el-button>
          <el-radio-group v-if="isMobile" v-model="mobilePane" size="small" class="rd-pane-switch">
            <el-radio-button value="edit">{{ $t('reqdoc.edit_tab') }}</el-radio-button>
            <el-radio-button value="preview">{{ $t('reqdoc.preview_tab') }}</el-radio-button>
          </el-radio-group>
        </div>
        <div class="rd-write" :class="{ mobile: isMobile }">
          <el-input
            v-show="!isMobile || mobilePane === 'edit'"
            ref="textareaRef" v-model="form.contentMd" type="textarea" class="rd-textarea" data-test="rd-form-content"
            :placeholder="$t('reqdoc.content_ph')" @input="clearErr('contentMd')"
          />
          <div v-show="!isMobile || mobilePane === 'preview'" class="rd-preview rd-md" data-test="rd-form-preview">
            <div v-if="!form.contentMd.trim()" class="rd-preview-empty">{{ $t('reqdoc.preview_empty') }}</div>
            <div v-else v-html="previewHtml"></div>
          </div>
        </div>
      </el-form-item>
    </el-form>

    <template #footer>
      <el-button @click="emit('update:modelValue', false)">{{ $t('common.cancel') }}</el-button>
      <el-button type="primary" :loading="saving" data-test="rd-form-submit" @click="submit">
        {{ isEdit ? $t('reqdoc.save') : $t('reqdoc.create_submit') }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup>
// 0.7.0 P1-b1 需求文档 新建(上传 / 在线写) + 编辑(标题 / 正文) 共用一个弹窗。
// 校验就地报错(el-form-item :error), 不整页刷新; 成功后 emit, 由页面决定跳详情还是刷新
import { ref, reactive, computed, nextTick, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { UploadFilled, Document } from '@element-plus/icons-vue'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { renderSafeMarkdown } from '@/utils/safeMarkdown.js'
import { useIsMobile } from '@/composables/useResponsive.js'
import { ACCEPT_ATTR, validateFile, validateCreateForm, titleFromFilename, titleFromMarkdown, fileExt } from './reqDocUtils.js'
import { DOC_TEMPLATE } from './reqDocTemplate.js'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  projects: { type: Array, default: () => [] },
  defaultProjectId: { type: String, default: '' },
  initialMode: { type: String, default: 'upload' },
  doc: { type: Object, default: null }   // 传了就是编辑
})
const emit = defineEmits(['update:modelValue', 'created', 'saved'])

const isMobile = useIsMobile()
const isEdit = computed(() => !!props.doc)
const mode = ref('upload')
const mobilePane = ref('edit')
const form = reactive({ projectId: '', title: '', contentMd: '' })
const file = ref(null)
const fileInput = ref(null)
const textareaRef = ref(null)
const dragOver = ref(false)
const errors = reactive({})
const saving = ref(false)
// 用户手改过标题就不再被自动标题覆盖
let titleTouched = false
// 0.7.0 P1-b2 标题优先取正文第一个「# 标题」, 取不到才用文件名:
//   .md 在前端直接读出一级标题填进来; .docx / .pdf 前端读不了正文, 标题框留空(占位提示),
//   提交时不带 title, 由后端按「转换后正文的一级标题 → 文件名」定

const dialogWidth = computed(() => (mode.value === 'write' ? 'min(1180px, 94vw)' : 'min(600px, 94vw)'))
const previewHtml = computed(() => renderSafeMarkdown(form.contentMd))
const titlePlaceholder = computed(() => {
  if (mode.value === 'write') return $t('reqdoc.title_ph_write_h1')
  return file.value ? $t('reqdoc.title_ph_auto', { name: titleFromFilename(file.value.name) }) : $t('reqdoc.title_ph')
})
// 在线写: 没手改过标题时跟随正文第一个「# 标题」
watch(() => form.contentMd, (md) => {
  if (isEdit.value || mode.value !== 'write' || titleTouched) return
  const h = titleFromMarkdown(md)
  if (h) { form.title = h; delete errors.title }
})

function reset() {
  Object.keys(errors).forEach(k => delete errors[k])
  file.value = null
  dragOver.value = false
  mobilePane.value = 'edit'
  titleTouched = false
  if (props.doc) {
    mode.value = 'write'
    form.projectId = String(props.doc.projectId || '')
    form.title = props.doc.title || ''
    form.contentMd = props.doc.contentMd || ''
  } else {
    mode.value = props.initialMode === 'write' ? 'write' : 'upload'
    form.projectId = props.defaultProjectId || ''
    form.title = ''
    form.contentMd = ''
  }
}
watch(mode, () => { Object.keys(errors).forEach(k => delete errors[k]) })

const errText = k => (errors[k] ? $t(errors[k]) : '')
const clearErr = k => { delete errors[k] }
function onTitleInput() { titleTouched = true; clearErr('title') }
const sizeText = n => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

async function takeFile(f) {
  if (!f) return
  const bad = validateFile(f)
  if (bad) {
    errors.file = `reqdoc.err_file_${bad}`
    return
  }
  delete errors.file
  file.value = f
  if (titleTouched && form.title.trim()) return
  titleTouched = false
  delete errors.title
  let h = ''
  if (['md', 'markdown'].includes(fileExt(f.name))) {
    try { h = titleFromMarkdown(await readText(f)) } catch { /* 读不出来就用文件名 */ }
    if (file.value !== f || titleTouched) return   // 读的时候换了文件 / 用户开始手填
    form.title = h || titleFromFilename(f.name)
  } else {
    form.title = ''
  }
}
function readText(f) {
  if (typeof f.text === 'function') return f.text()
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result || ''))
    r.onerror = () => reject(r.error)
    r.readAsText(f)
  })
}
function onPick(e) {
  takeFile(e.target.files?.[0])
  e.target.value = ''
}
function onDrop(e) {
  dragOver.value = false
  takeFile(e.dataTransfer?.files?.[0])
}
function removeFile() {
  file.value = null
  if (!titleTouched) form.title = ''
}

function textarea() { return textareaRef.value?.textarea || textareaRef.value?.$el?.querySelector('textarea') }
function insert(before, after = '') {
  const el = textarea()
  const s = form.contentMd
  const start = el ? el.selectionStart : s.length
  const end = el ? el.selectionEnd : s.length
  // 行首标记(## / -)要落在行首
  const lineStart = !after && start > 0 && s[start - 1] !== '\n' ? '\n' : ''
  form.contentMd = s.slice(0, start) + lineStart + before + s.slice(start, end) + after + s.slice(end)
  nextTick(() => {
    const pos = start + lineStart.length + before.length + (end - start)
    el?.focus(); el?.setSelectionRange(pos, pos)
  })
}
async function insertTemplate() {
  if (form.contentMd.trim()) {
    try { await ElMessageBox.confirm($t('reqdoc.template_confirm'), { type: 'warning' }) } catch { return }
  }
  form.contentMd = DOC_TEMPLATE
  clearErr('contentMd')
}

async function submit() {
  Object.keys(errors).forEach(k => delete errors[k])
  if (isEdit.value) {
    if (!form.title.trim()) errors.title = 'reqdoc.err_title'
    if (Object.keys(errors).length) return
  } else {
    const errs = validateCreateForm({ mode: mode.value, projectId: form.projectId, title: form.title, file: file.value, contentMd: form.contentMd })
    Object.assign(errors, errs)
    if (Object.keys(errs).length) return
  }
  saving.value = true
  try {
    if (isEdit.value) {
      const data = await fde.requirementDocs.update(props.doc.id, { title: form.title.trim(), contentMd: form.contentMd })
      ElMessage.success($t('reqdoc.saved'))
      emit('saved', data)
    } else if (mode.value === 'upload') {
      const fd = new FormData()
      fd.append('projectId', form.projectId)
      if (form.title.trim()) fd.append('title', form.title.trim())
      fd.append('file', file.value)
      emit('created', await fde.requirementDocs.create(fd))
    } else {
      emit('created', await fde.requirementDocs.create({ projectId: form.projectId, title: form.title.trim(), contentMd: form.contentMd, docType: 'MD' }))
    }
    emit('update:modelValue', false)
  } catch (e) {
    // 后端校验(类型 / 大小 / 项目)也就地显示在对应字段, 其余弹提示
    const msg = e.message || ''
    if (mode.value === 'upload' && /\.md|\.docx|\.pdf|docx|pdf|文件|file/i.test(msg) && !isEdit.value) errors.file = msg
    else ElMessage.error(msg)
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.rd-mode { margin-bottom: 14px; }
.rd-row { display: flex; gap: 12px; flex-wrap: wrap; }
.rd-project { flex: 1 1 220px; min-width: 0; }
.rd-title { flex: 2 1 260px; min-width: 0; }
.rd-project :deep(.el-select) { width: 100%; }

.rd-drop {
  position: relative; width: 100%; border: 1.5px dashed rgba(28, 25, 23, .22); border-radius: 10px;
  padding: 28px 16px; text-align: center; cursor: pointer; background: #faf9f7; transition: border-color .15s, background .15s;
}
.rd-drop.over { border-color: #1c1917; background: #f0eee9; }
.rd-drop.picked { cursor: default; padding: 16px; text-align: left; }
.rd-file-input { display: none; }
.rd-drop-icon { font-size: 34px; color: #8a847a; }
.rd-drop-text { margin-top: 6px; color: #5c574f; font-size: 14px; }
.rd-drop-text em { color: #1c1917; font-style: normal; text-decoration: underline; }
.rd-picked { display: flex; align-items: center; gap: 8px; min-width: 0; }
.rd-picked-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.rd-picked-size { color: #8a847a; font-size: 12px; flex-shrink: 0; }
.rd-file-hint { width: 100%; margin-top: 6px; font-size: 12px; line-height: 1.5; color: #8a847a; }
.rd-file-item :deep(.el-form-item__content), .rd-write-item :deep(.el-form-item__content) { display: block; }

.rd-write-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
.rd-pane-switch { margin-left: auto; }
.rd-write { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; height: min(58vh, 560px); }
.rd-write.mobile { grid-template-columns: 1fr; height: calc(100vh - 360px); min-height: 280px; }
.rd-textarea, .rd-textarea :deep(.el-textarea__inner) { height: 100%; }
.rd-textarea :deep(.el-textarea__inner) { resize: none; font-family: 'SF Mono', Consolas, monospace; font-size: 13px; line-height: 1.6; }
.rd-preview { border: 1px solid rgba(28, 25, 23, .1); border-radius: 6px; padding: 10px 16px; overflow: auto; background: #fff; min-width: 0; }
.rd-preview-empty { color: #a8a29e; font-size: 13px; padding-top: 6px; }
</style>

<style>
/* 需求文档 Markdown 正文样式: 弹窗预览与详情页共用(非 scoped, 用 .rd-md 收口) */
.rd-md { font-size: 14px; line-height: 1.8; color: #292524; word-break: break-word; overflow-wrap: anywhere; }
.rd-md h1 { font-size: 22px; margin: 18px 0 12px; padding-bottom: 8px; border-bottom: 1px solid rgba(28, 25, 23, .1); }
.rd-md h2 { font-size: 18px; margin: 18px 0 10px; }
.rd-md h3 { font-size: 16px; margin: 14px 0 8px; }
.rd-md h4 { font-size: 14px; margin: 12px 0 6px; }
.rd-md h1, .rd-md h2, .rd-md h3, .rd-md h4 { scroll-margin-top: 76px; line-height: 1.4; }
.rd-md p { margin: 8px 0; }
.rd-md ul, .rd-md ol { padding-left: 22px; margin: 8px 0; }
.rd-md code { background: rgba(28, 25, 23, .06); padding: 1px 5px; border-radius: 3px; font-size: 13px; }
.rd-md pre { background: #f6f5f2; padding: 12px; border-radius: 6px; overflow-x: auto; }
.rd-md pre code { background: none; padding: 0; }
.rd-md blockquote { border-left: 3px solid rgba(28, 25, 23, .2); margin: 10px 0; padding: 4px 12px; color: #5c574f; }
.rd-md .md-table-wrap { max-width: 100%; overflow-x: auto; margin: 10px 0; }
.rd-md table { border-collapse: collapse; min-width: 100%; font-size: 13px; }
.rd-md th, .rd-md td { border: 1px solid rgba(28, 25, 23, .12); padding: 6px 10px; text-align: left; vertical-align: top; }
/* 窄屏多列表格不压成一字一行: 单元格保底宽度, 放不下就在 .md-table-wrap 里横滑 */
.rd-md td { min-width: 5.5em; }
.rd-md th { min-width: 4em; }
.rd-md th { background: #f6f5f2; white-space: nowrap; }
.rd-md img { max-width: 100%; }
.rd-md a { color: #1c1917; }
</style>
