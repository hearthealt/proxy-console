export const number = (value?: number | null) => value == null ? '—' : new Intl.NumberFormat('zh-CN').format(value)
export const duration = (value?: number | null) => value == null ? '—' : value < 1000 ? `${value} ms` : `${(value / 1000).toFixed(2)} s`
export const rate = (value?: number | null) => value == null ? '—' : `${(value * 100).toFixed(1)}%`
export const date = (value?: number | null) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—'
export const money = (value?: number | null) => value == null ? '—' : `$${value.toFixed(5)}`

