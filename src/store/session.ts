import { ref } from 'vue'
import { getSession, signIn } from '@/api/auth'

export function useSessionStore() {
  const ready = ref(false), authenticated = ref(false), initialized = ref(false), canSetup = ref(false)
  const busy = ref(false), connectionFailed = ref(false)
  async function loadSession() {
    connectionFailed.value = false
    try {
      const state = await getSession()
      initialized.value = state.initialized; authenticated.value = state.authenticated; canSetup.value = state.canSetup
    } catch (error) { connectionFailed.value = true; throw error }
    finally { ready.value = true }
  }
  async function login(password: string, setupToken: string) {
    if (busy.value) return
    busy.value = true
    try { await signIn(password, initialized.value, setupToken); authenticated.value = true; initialized.value = true }
    finally { busy.value = false }
  }
  const clearSession = () => { authenticated.value = false }
  return { ready, authenticated, initialized, canSetup, busy, connectionFailed, loadSession, login, clearSession }
}
