// 0.7.9 快速管理的保存流程: 乐观更新 → PUT /tasks/:id(via=quick, 后端写审计) → 成功 toast / 失败回滚 + 提示
// 候选人: GET /tasks/assignable?projectId= 按项目缓存(同页多张卡片只拉一次), 搜索在前端做(≤200 人)
import { ref } from 'vue'
import { ElMessage } from 'element-plus'
import { $t } from '@/i18n'
import { fde } from '@/api/index.js'
import { applyOptimistic, assigneePatch, assigneeLocal, dayOf } from '@/utils/quickEdit.js'
import { taskStatusLabel } from '@/utils/labels.js'

const peopleCache = new Map()   // key = 排好序的项目 id 串 → Promise<list>

export function peopleKey(projectIds) {
  return [...new Set([].concat(projectIds).filter(Boolean).map(String))].sort().join(',')
}

/** 拉候选人(带缓存); force=true 重拉 */
export function loadPeople(projectIds, { force = false } = {}) {
  const key = peopleKey(projectIds)
  if (!force && peopleCache.has(key)) return peopleCache.get(key)
  const p = fde.tasks.assignable(key.split(',').filter(Boolean)).then(d => d.list || []).catch(e => { peopleCache.delete(key); throw e })
  peopleCache.set(key, p)
  return p
}

export function clearPeopleCache() { peopleCache.clear() }

export function usePeople() {
  const people = ref([])
  const loading = ref(false)
  const error = ref('')
  async function load(projectIds, opts) {
    loading.value = true
    error.value = ''
    try { people.value = await loadPeople(projectIds, opts) } catch (e) { error.value = e.message; people.value = [] } finally { loading.value = false }
  }
  return { people, loading, error, load }
}

const PRIORITY_KEYS = { URGENT: 'common.urgent', HIGH: 'common.high', MEDIUM: 'common.medium', LOW: 'common.low' }
export const priorityText = p => (PRIORITY_KEYS[p] ? $t(PRIORITY_KEYS[p]) : p)

/**
 * 保存一个字段: local = 本地先改的字段, body = PUT 请求体; 成功返回接口结果, 失败回滚并返回 null
 * okText(r) 生成成功提示
 */
async function save(task, local, body, okText) {
  const rollback = applyOptimistic(task, local)
  try {
    const r = await fde.tasks.update(task.id, { ...body, via: 'quick' })
    ElMessage.success({ message: okText(r), duration: 1800 })
    return r
  } catch (e) {
    rollback()
    ElMessage.error($t('quick.save_failed', { msg: e.message || '' }))
    return null
  }
}

export async function quickAssign(task, person) {
  const r = await save(task, assigneeLocal(person), assigneePatch(person),
    r => (person ? $t('quick.assigned_to', { name: r.assigneeName || person.name }) : $t('quick.unassigned_ok')))
  if (r && person) Object.assign(task, assigneeLocal({ ...person, name: r.assigneeName || person.name }, r.assigneeId))
  return r
}

export function quickDue(task, date) {
  const d = dayOf(date)
  return save(task, { dueDate: d }, { dueDate: d }, () => (d ? $t('quick.due_set', { date: d }) : $t('quick.due_cleared')))
}

export function quickStatus(task, status) {
  return save(task, { status }, { status }, () => $t('quick.status_set', { status: taskStatusLabel(status) }))
}

export function quickPriority(task, priority) {
  return save(task, { priority }, { priority }, () => $t('quick.priority_set', { priority: priorityText(priority) }))
}
