import { onMounted, onUnmounted, ref, type Ref } from 'vue'

// 根据组件实际宽度折叠控件，侧栏宽度变化时也能保持筛选单行。
export function useElementWidth(element: Ref<HTMLElement | null>) {
  const width = ref(0)
  let observer: ResizeObserver | undefined
  onMounted(() => {
    if (!element.value) return
    width.value = element.value.clientWidth
    observer = new ResizeObserver(entries => { width.value = entries[0]?.contentRect.width ?? 0 })
    observer.observe(element.value)
  })
  onUnmounted(() => observer?.disconnect())
  return width
}
