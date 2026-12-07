<script setup lang="ts" generic="Row extends DataTableRowData">
import { computed, ref } from 'vue'
import { NDataTable, type DataTableColumns, type DataTableRowData } from 'naive-ui'
import { useElementWidth } from '@/composables/useElementWidth'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ columns: DataTableColumns<Row>; data: Row[] }>()
const table = ref<HTMLElement | null>(null)
const width = useElementWidth(table)

const layout = computed(() => {
  const columns = props.columns
  const sizes = columns.map(column => {
    const base = Math.max(Number(column.width) || 0, Number(column.minWidth) || 0) || 120
    const weight = column.fixed || column.type === 'selection' || column.type === 'expand' ? 0 : base
    return { base, weight }
  })
  const minimum = sizes.reduce((sum, size) => sum + size.base, 0)
  const weight = sizes.reduce((sum, size) => sum + size.weight, 0)
  const available = Math.floor(width.value)
  const spare = Math.max(0, available - minimum)
  let allocated = 0
  let cumulativeWeight = 0

  return {
    columns: columns.map((column, index) => {
      const size = sizes[index]!
      cumulativeWeight += size.weight
      // Cumulative rounding gives the exact available width, without a 1px scrollbar.
      const next = weight ? Math.round(spare * cumulativeWeight / weight) : 0
      const width = size.base + next - allocated
      allocated = next
      return { ...column, width }
    }),
    scrollX: minimum > available ? minimum : undefined,
  }
})
</script>

<template>
  <div ref="table" class="adaptive-data-table">
    <n-data-table v-bind="$attrs" :columns="layout.columns" :data="data" :scroll-x="layout.scrollX" table-layout="fixed">
      <template v-if="$slots.empty" #empty><slot name="empty" /></template>
    </n-data-table>
  </div>
</template>

<style scoped>
.adaptive-data-table { width: 100%; min-width: 0; }
</style>
