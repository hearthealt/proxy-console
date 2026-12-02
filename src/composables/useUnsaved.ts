import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useDialog } from 'naive-ui'

export function useUnsaved(snapshot: () => string, busy: () => boolean, close: () => void) {
  const baseline = ref(''), dialog = useDialog(), dirty = computed(() => baseline.value !== snapshot())
  let asking = false
  const markSaved = () => { baseline.value = snapshot() }
  function requestClose() {
    if (busy() || asking) return
    if (!dirty.value) return close()
    asking = true
    dialog.warning({ title: '放弃修改？', positiveText: '放弃', negativeText: '继续编辑', onPositiveClick: close, onAfterLeave: () => { asking = false } })
  }
  const beforeUnload = (event: BeforeUnloadEvent) => { if (busy() || dirty.value) { event.preventDefault(); event.returnValue = '' } }
  onMounted(() => window.addEventListener('beforeunload', beforeUnload))
  onUnmounted(() => window.removeEventListener('beforeunload', beforeUnload))
  return { markSaved, requestClose, dirty }
}
