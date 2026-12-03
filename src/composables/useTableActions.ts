import { h, type Component } from 'vue'
import { NButton, NIcon, NPopconfirm } from 'naive-ui'
import { Trash } from '@vicons/tabler'
import { useConsoleActions } from './useConsoleActions'

export function actionButton(label: string, component: Component, action: () => void, disabled = false) {
  return h(NButton, { size: 'small', quaternary: true, disabled, onClick: action, 'aria-label': label }, { default: () => label, icon: () => h(NIcon, { component }) })
}
export function useTableActions() {
  const actions = useConsoleActions()
  function deleteButton(id: string, action: () => Promise<unknown>, disabled = false, name?: string, disabledReason?: string) {
    return h(NPopconfirm, { positiveText: '删除', negativeText: '取消', positiveButtonProps: { type: 'error' }, onPositiveClick: () => actions.run(id, action, '已删除') }, {
      default: () => name ? `删除「${name}」？此操作无法撤销。` : '确认删除？',
      trigger: () => h(NButton, { quaternary: true, size: 'small', disabled, type: 'error', title: disabled && disabledReason ? disabledReason : '删除', 'aria-label': '删除' }, { icon: () => h(NIcon, { component: Trash }) }),
    })
  }
  return { ...actions, actionButton, deleteButton }
}
