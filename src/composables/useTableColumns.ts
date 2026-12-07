import { computed, unref, type MaybeRef } from 'vue'
import type { DataTableBaseColumn } from 'naive-ui'
import { preference } from '@/store/preferences'

export type TableField<T> = DataTableBaseColumn<T> & {
  key: string
  title: string
  width?: number
  minWidth?: number
  required?: true
}

export function useTableColumns<T>(name: string, fields: MaybeRef<TableField<T>[]>, defaults: string[]) {
  const saved = preference(name, defaults)
  const options = computed(() => unref(fields).filter(field => !field.required).map(({ title, key }) => ({ label: title, value: key })))
  const selection = computed({
    get() {
      const chosen = options.value.filter(option => saved.value.includes(option.value)).map(option => option.value)
      return chosen.length ? chosen : defaults
    },
    set(value: string[]) { saved.value = value },
  })
  const columns = computed(() => unref(fields).filter(field => field.required || selection.value.includes(field.key)))
  return { selection, options, columns }
}
