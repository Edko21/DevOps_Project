import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, executeCommand, getState } from './api'
import type { Command, StateEnvelope } from './api'
import { STORAGE_KEY } from './inventory'

export function useDatabase() {
  const [state, setState] = useState<StateEnvelope | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const latest = useRef<StateEnvelope | null>(null)
  const connected = useRef(false)
  const saving = useRef(false)
  const mounted = useRef(false)
  const loadRequest = useRef<AbortController | null>(null)
  const sequence = useRef(0)
  const cancelLoad = useCallback(() => { ++sequence.current; loadRequest.current?.abort() }, [])

  const apply = useCallback((next: StateEnvelope) => {
    if (!mounted.current) return
    if (latest.current && next.revision < latest.current.revision) return
    latest.current = next
    connected.current = true
    setState(next)
    setError('')
  }, [])

  const refresh = useCallback(async () => {
    if (saving.current) return
    loadRequest.current?.abort()
    const controller = new AbortController()
    loadRequest.current = controller
    const requestId = ++sequence.current
    if (mounted.current) setLoading(true)
    try {
      const next = await getState(controller.signal)
      if (requestId === sequence.current && !controller.signal.aborted) apply(next)
    } catch (err) {
      if (controller.signal.aborted || requestId !== sequence.current || !mounted.current) return
      connected.current = false
      setError(err instanceof Error ? err.message : 'Сървърът не е достъпен.')
    } finally {
      if (requestId === sequence.current && mounted.current) setLoading(false)
    }
  }, [apply])

  useEffect(() => {
    mounted.current = true
    void refresh()
    return () => { mounted.current = false; cancelLoad() }
  }, [refresh, cancelLoad])
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 6000); return () => clearTimeout(timer) }, [notice])

  async function commit(command: Command, message: string) {
    if (saving.current) throw new Error('Изчакайте текущото записване да приключи.')
    const current = latest.current
    if (!current || !connected.current) throw new Error('Връзката със сървъра е прекъсната. Натиснете „Обнови“ и проверете данните преди записване.')
    saving.current = true
    loadRequest.current?.abort()
    ++sequence.current
    setLoading(false)
    setBusy(true)
    try {
      const next = await executeCommand(current.revision, command)
      apply(next)
      if (mounted.current) setNotice(message)
      return true
    } catch (err) {
      if (!(err instanceof ApiError) || err.status >= 500 || err.status === 0) {
        connected.current = false
        if (mounted.current) setError(err instanceof Error ? err.message : 'Сървърът не е достъпен.')
      }
      if (err instanceof ApiError && err.status === 409) {
        saving.current = false
        await refresh()
        throw new Error('Данните са променени от друга сесия и са обновени. Проверете формата и потвърдете отново. Промяната не е приложена.')
      }
      throw err
    } finally {
      saving.current = false
      if (mounted.current) setBusy(false)
    }
  }
  return { db: state?.database ?? null, revision: state?.revision ?? 0, commit, error, loading, busy, connected: !!state && !error, refresh, notice, setNotice }
}

// Old browser data stays untouched. Export is an explicit user action.
export function legacyBackup() {
  try { return localStorage.getItem(STORAGE_KEY) } catch { return null }
}
export function download(name: string, content: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type })); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export function csv(rows: (string | number)[][]) { return '\uFEFF' + rows.map(row => row.map(v => { const text = String(v); return '"' + (/^[=+@\-\t\r]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"' }).join(',')).join('\r\n') }
