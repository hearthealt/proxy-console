import { computed, ref, type Ref } from 'vue'

export function useListSort<T>(rows: Ref<T[]>, fields: { key: string; label: string; value: (row: T) => string | number | null | undefined }[]) {
  const sort = ref<string | null>(null)
  const byKey = new Map(fields.map(field => [field.key, field.value]))
  const options = fields.flatMap(({ key, label }) => [
    { label: `${label}：升序`, value: `${key}:asc` },
    { label: `${label}：降序`, value: `${key}:desc` },
  ])
  const sorted = computed(() => {
    if (!sort.value) return rows.value
    const [key, order] = sort.value.split(':')
    const value = key && byKey.get(key)
    if (!value) return rows.value
    const sign = order === 'desc' ? -1 : 1
    return rows.value.slice().sort((a, b) => {
      const x = value(a), y = value(b)
      if (x == null || y == null) return Number(x == null) - Number(y == null)
      return sign * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'zh-CN'))
    })
  })
  return { sort, options, sorted }
}
