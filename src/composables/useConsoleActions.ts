import { useMessage } from 'naive-ui'
import { useConsoleStore } from '@/store/console'
import { copy } from '@/utils/clipboard'

export function useConsoleActions() {
  const { pending, loadData } = useConsoleStore(), message = useMessage()
  async function run(id: string, action: () => Promise<unknown>, success = '已更新') {
    if (pending.value.has(id)) return
    pending.value.add(id)
    try { await action(); message.success(success); await loadData() } catch (e) { message.error((e as Error).message) }
    finally { pending.value.delete(id) }
  }
  async function copyText(value: string) {
    try { await copy(value); message.success('已复制') } catch (e) { message.error((e as Error).message) }
  }
  return { run, copyText }
}
