import { parseDatabase } from './inventory.ts'
import type { Database, Item, Material, OrderStatus } from './inventory'
import type { InvoiceDraft } from './invoices'

export type StateEnvelope = { revision: number; database: Database }
export type Command =
  | { command: 'invoice.record'; payload: { invoice: InvoiceDraft; reviewed: boolean } }
  | { command: 'material.save'; payload: { id?: string; material: Omit<Material, 'id'> } }
  | { command: 'material.toggle'; payload: { id: string } }
  | { command: 'order.save'; payload: { id?: string; customer: string; items: Item[]; notes: string } }
  | { command: 'order.status'; payload: { id: string; status: OrderStatus; used?: Record<string, number> } }
  | { command: 'stock.change'; payload: { materialId: string; amount: number; type: 'delivery' | 'correction'; reason: string; date?: string } }
  | { command: 'check.save'; payload: { id?: string; notes: string; counts: Record<string, number> } }
  | { command: 'check.confirm'; payload: { id: string } }
  | { command: 'settings.warehouse'; payload: { name: string } }
  | { command: 'type.add' | 'type.remove'; payload: { name: string } }

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) { super(message); this.name = 'ApiError'; this.status = status }
}

async function request(path: string, options: RequestInit = {}): Promise<StateEnvelope> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15000)
  const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal
  try {
    const response = await fetch(path, { ...options, signal, cache: 'no-store', headers: { 'Accept': 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}) } })
    let body: unknown
    try { body = await response.json() } catch { throw new ApiError('Сървърът върна невалиден отговор. Проверете дали API работи и опитайте „Обнови“.', response.status || 500) }
    if (!response.ok) {
      const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : 'Операцията не успя.'
      throw new ApiError(message, response.status)
    }
    if (!body || typeof body !== 'object' || !('revision' in body) || !Number.isSafeInteger(body.revision) || Number(body.revision) < 0 || !('database' in body)) throw new ApiError('Невалиден формат на данните от сървъра.', 500)
    try { return { revision: Number(body.revision), database: parseDatabase(JSON.stringify(body.database)) } }
    catch { throw new ApiError('Данните от сървъра не преминаха проверката. Обновете страницата и проверете сървъра.', 500) }
  } catch (err) {
    if (err instanceof ApiError) throw err
    if (options.signal?.aborted) throw err
    throw new ApiError(options.method === 'POST' ? 'Връзката със сървъра прекъсна при записване. Обновете и проверете дали промяната е записана, преди да я повторите.' : 'Няма връзка със сървъра. Стартирайте приложението и опитайте отново.', 0)
  } finally { clearTimeout(timeout) }
}

export const getState = (signal?: AbortSignal) => request('/api/state', { signal })
export const executeCommand = (revision: number, command: Command) => request('/api/commands', { method: 'POST', body: JSON.stringify({ revision, ...command }) })
