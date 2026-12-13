// 0.7.7 删除需求文档的二次确认(列表行 / 详情头部共用): 写清「文档与已拆解的功能都不会被删除, 功能会转为手工创建」
import { h } from 'vue'
import { ElMessageBox } from 'element-plus'
import { $t } from '@/i18n'

/** 弹确认框, 用户点「删除」返回 true, 取消 / 关闭返回 false */
export async function confirmDeleteDoc(doc) {
  const n = Number(doc?.functionCount) || 0
  const lines = [
    $t('reqdoc.delete_confirm_head', { no: doc?.docNo || '', title: doc?.title || '' }),
    $t('reqdoc.delete_confirm_keep'),
    n ? $t('reqdoc.delete_confirm_functions', { n }) : null,
    $t('reqdoc.delete_confirm_restore')
  ].filter(Boolean)
  try {
    const message = h('div', { class: 'rd-del-msg', 'data-test': 'rd-delete-confirm' }, lines.map((l, i) => h('p', { style: `margin:${i ? '6px' : '0'} 0 0;line-height:1.6;${i === 1 ? 'font-weight:600;' : ''}` }, l)))
    await ElMessageBox.confirm(message, $t('reqdoc.delete_title'), {
      type: 'warning',
      confirmButtonText: $t('reqdoc.btn_delete'),
      confirmButtonClass: 'el-button--danger',
      customClass: 'rd-delete-confirm'
    })
    return true
  } catch {
    return false
  }
}
