import { h, type Component } from 'vue'
import { NButton, NIcon, NPopconfirm } from 'naive-ui'
import { Trash } from '@vicons/tabler'
import { useConsoleActions } from './useConsoleActions'

export function actionButton(label: string, component: Component, action: () => void, disabled = false) {
  return h(NButton, { size: 'small', quaternary: true, disabled, onClick: action, 'aria-label': label }, { default: () => label, icon: () => h(NIcon, { component }) })
}
export function useTableActions() {
  const actions = useConsoleActions()
  function deleteButton(id: string, action: () => Promise<unknown>, disabled = false) {
    return h(NPopconfirm, { onPositiveClick: () => actions.run(id, action, '已删除') }, {
      default: () => '确认删除？',
      trigger: () => h(NButton, { quaternary: true, size: 'small', disabled, 'aria-label': '删除' }, { icon: () => h(NIcon, { component: Trash }) }),
    })
  }
  return { ...actions, actionButton, deleteButton }
}
