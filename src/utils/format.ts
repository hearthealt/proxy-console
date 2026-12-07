const numberFormat = new Intl.NumberFormat('zh-CN')
export const number = (value?: number | null) => value == null ? '—' : numberFormat.format(value)
export const duration = (value?: number | null) => value == null ? '—' : value < 1000 ? `${value} ms` : `${(value / 1000).toFixed(2)} s`
export const rate = (value?: number | null) => value == null ? '—' : `${(value * 100).toFixed(1)}%`
export const date = (value?: number | null) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—'
export const shortDate = (value?: number | null) => {
  if (!value) return '—'
  const d = new Date(value)
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleString('zh-CN', {
    ...(sameYear ? {} : { year: 'numeric' }),
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}
export const money = (value?: number | null) => value == null ? '—' : `$${value.toFixed(5)}`

