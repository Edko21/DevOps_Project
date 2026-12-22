import { useEffect, useRef, useState } from 'react'
import { parseDatabase, seedDatabase } from '../src/Page/Bar/inventory'
import type { Database } from '../src/Page/Bar/inventory'

function restored(state = window.openai?.widgetState) {
  try { return state?.privateContent?.database ? parseDatabase(JSON.stringify(state.privateContent.database)) : seedDatabase() }
  catch { return seedDatabase() }
}
export function useDatabase() {
  const [db, setDb] = useState(restored)
  const [notice, setNotice] = useState('')
  const current = useRef(db)
  useEffect(() => {
    const sync = (event: CustomEvent) => {
      if (!event.detail?.globals?.widgetState?.privateContent?.database) return
      current.current = restored(event.detail.globals.widgetState); setDb(current.current)
    }
    window.addEventListener('openai:set_globals', sync as EventListener)
    return () => window.removeEventListener('openai:set_globals', sync as EventListener)
  }, [])
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 5000); return () => clearTimeout(timer) }, [notice])
  async function commit(operation: (db: Database) => void, message: string) {
    const next = structuredClone(current.current); operation(next); current.current = next; setDb(next); setNotice(message)
    const state = { modelContent: { materials: next.materials.length, orders: next.orders.length, mode: 'interactive-preview' }, privateContent: { database: next } }
    if (JSON.stringify(state).length < 14000) window.openai?.setWidgetState?.(state).catch(() => {})
    return true
  }
  return { db, commit, notice, setNotice, storageError: '' }
}
export function download(name: string, content: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type })); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export function csv(rows: (string | number)[][]) { return '\uFEFF' + rows.map(row => row.map(v => { const text = String(v); return '"' + (/^[=+@\-\t\r]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"' }).join(',')).join('\r\n') }
