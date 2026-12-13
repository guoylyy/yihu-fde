// v2.8.0(#1144) 路径图: 共用常量与 dagre 自动布局
// 0.7.6 规划页按需求文档: 去掉里程碑终点节点与 AI 草案幽灵节点; 节点带来源文档名(跨文档前置显示用)
import dagre from '@dagrejs/dagre'
import { $t } from '../../../i18n/index.js'
import { taskStatusLabel } from '../../../utils/labels.js'

export const NODE_W = 220
export const NODE_H = 78

// 0.7.0 P1-b2: 功能状态文案统一由 utils/labels.js 给(TODO = 待开始)
export const STATUS_LABELS = Object.fromEntries(['TODO', 'QUEUED', 'IN_PROGRESS', 'DONE', 'VERIFIED', 'REWORK'].map(s => [s, taskStatusLabel(s)]))
export const STATUS_TYPES = { TODO: 'info', QUEUED: 'warning', IN_PROGRESS: 'primary', DONE: 'success', VERIFIED: 'success', REWORK: 'danger' }
export const PRIORITY_LABELS = { LOW: $t('common.low'), MEDIUM: $t('common.medium'), HIGH: $t('common.high'), URGENT: $t('common.urgent') }
export const PRIORITY_TYPES = { LOW: 'info', MEDIUM: 'primary', HIGH: 'warning', URGENT: 'danger' }
export const DEP_TYPE_LABELS = { BLOCKS: $t('common.hard_dependency'), FEEDBACK: $t('common.loop') }
// v2.9.0(#1163) 机器人运行态
export const RUN_STATUS_LABELS = { PENDING: $t('common.queued_2'), RUNNING: $t('roadmapUtils.robot_developing'), SUCCEEDED: $t('roadmapUtils.robot_finished'), FAILED: $t('roadmapUtils.robot_failed'), CANCELLED: $t('common.cancelled') }
export const RUN_STATUS_TYPES = { PENDING: 'info', RUNNING: 'primary', SUCCEEDED: 'success', FAILED: 'danger', CANCELLED: 'info' }
export const DISPATCH_STATUS_LABELS = { RUNNING: $t('common.in_progress'), PAUSED: $t('common.paused'), DONE: $t('common.done_3'), CANCELLED: $t('common.cancelled') }

export const isDone = (s) => s === 'DONE' || s === 'VERIFIED'

/** 节点视觉态: done / active / blocked / ready / idle(等前置但不算阻塞, 如 DONE 前置的 TODO) */
export function nodeTone(n) {
  if (isDone(n.status)) return 'done'
  if (n.status === 'IN_PROGRESS') return 'active'
  if (n.blocked) return 'blocked'
  if (n.ready) return 'ready'
  return 'idle'
}

/**
 * dagre 左→右布局; 只用 BLOCKS 边定层级(FEEDBACK 是回环, 参与布局会把图拧成麻花)
 * 节点按传入顺序加入(同层的上下顺序跟着走), 所以调用方先按文档清单编号排好
 * @returns Map<id, {x, y}> 左上角坐标(Vue Flow 口径)
 */
export function layoutGraph(nodes, edges) {
  const g = new dagre.graphlib.Graph()
  g.setDefaultEdgeLabel(() => ({}))
  g.setGraph({ rankdir: 'LR', nodesep: 22, ranksep: 70, marginx: 16, marginy: 16 })
  for (const n of nodes) g.setNode(n.id, { width: NODE_W, height: NODE_H })
  for (const e of edges) if (e.type !== 'FEEDBACK' && g.hasNode(e.source) && g.hasNode(e.target)) g.setEdge(e.source, e.target)
  dagre.layout(g)
  const pos = new Map()
  for (const id of g.nodes()) {
    const p = g.node(id)
    if (!p) continue
    pos.set(id, { x: p.x - p.width / 2, y: p.y - p.height / 2 })
  }
  return pos
}

/**
 * 把接口返回的 roadmap 转成 Vue Flow 的 nodes/edges
 * docNames: Map<文档 id, 显示名> —— 跨文档前置(external)节点标出它属于哪份文档
 */
export function toFlow(data, { highlightCritical = false, docNames = null } = {}) {
  if (!data) return { nodes: [], edges: [] }
  const pos = layoutGraph(data.nodes, data.edges)
  const critical = new Set(highlightCritical ? (data.criticalPath?.taskIds || []) : [])
  const runs = data.runs || {}
  const nodes = data.nodes.map(n => ({
    id: n.id,
    type: 'task',
    position: pos.get(n.id) || { x: 0, y: 0 },
    data: { ...n, tone: nodeTone(n), critical: critical.has(n.id), run: runs[n.id] || null, docName: (n.requirementDocId && docNames?.get(String(n.requirementDocId))) || null },
    draggable: true,
    connectable: !n.external
  }))
  const edges = data.edges.map(e => ({
    id: `e-${e.id}`,
    source: e.source,
    target: e.target,
    type: e.type === 'FEEDBACK' ? 'default' : 'smoothstep',
    animated: e.type !== 'FEEDBACK' && !isDone(data.nodes.find(n => n.id === e.source)?.status) && data.nodes.find(n => n.id === e.target)?.blocked,
    label: e.note || (e.type === 'FEEDBACK' ? $t('common.loop') : ''),
    labelStyle: { fontSize: '11px', fill: e.type === 'FEEDBACK' ? '#7c3aed' : '#78716c' },
    labelBgStyle: { fill: '#fff' },
    class: `dep-edge dep-${e.type.toLowerCase()}` + (critical.has(e.source) && critical.has(e.target) && e.type === 'BLOCKS' ? ' dep-critical' : ''),
    markerEnd: 'arrowclosed',
    data: { dependencyId: e.id, type: e.type, note: e.note, source: e.source, target: e.target }
  }))
  return { nodes, edges }
}
