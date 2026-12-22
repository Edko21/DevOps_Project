import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, executeCommand, getState } from './api.ts'
import { balance, parseDatabase } from './inventory.ts'

const empty = { version: 1, materials: [], orders: [], movements: [], checks: [], types: ['Стъкло'], warehouse: 'Основен склад' }
const envelope = { revision: 0, database: empty }

test('loads an empty server workspace without inventing demo data', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/state')
    assert.equal(options.cache, 'no-store')
    return Response.json(envelope)
  })
  assert.deepEqual(await getState(), envelope)
})

test('commands send only the expected revision and typed operation', async t => {
  const command = { command: 'stock.change', payload: { materialId: 'MAT-0001', amount: 10, type: 'delivery', reason: 'Доставка' } }
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/commands')
    assert.equal(options.method, 'POST')
    assert.equal(options.headers['Content-Type'], 'application/json')
    assert.deepEqual(JSON.parse(options.body), { revision: 7, ...command })
    assert.equal(Object.hasOwn(JSON.parse(options.body), 'database'), false)
    return Response.json({ ...envelope, revision: 8 })
  })
  assert.equal((await executeCommand(7, command)).revision, 8)
})

test('a conflicting command is reported once and never automatically resubmitted', async t => {
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => { requests++; return Response.json({ error: 'Данните са променени.' }, { status: 409 }) })
  await assert.rejects(executeCommand(0, { command: 'settings.warehouse', payload: { name: 'Склад' } }), err => err instanceof ApiError && err.status === 409)
  assert.equal(requests, 1)
})

test('rejects server data that would produce invalid stock or UI state', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ revision: 3, database: { ...empty, materials: [{ id: 'MAT-0001' }] } }))
  await assert.rejects(getState(), err => err instanceof ApiError && err.status === 500)
})

test('network failure during saving asks the user to check the result first', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch') })
  await assert.rejects(executeCommand(0, { command: 'type.add', payload: { name: 'Друг вид' } }), err => err instanceof ApiError && err.status === 0 && err.message.includes('проверете дали промяната е записана'))
})

test('an intentionally cancelled load keeps its cancellation', async t => {
  const controller = new AbortController()
  controller.abort()
  t.mock.method(globalThis, 'fetch', async (_url, options) => { throw options.signal.reason })
  await assert.rejects(getState(controller.signal), err => err.name === 'AbortError')
})

test('uses authoritative server balances and releases the selected order reservation', () => {
  const db = {
    ...empty,
    materials: [{ id: 'MAT-0001', name: 'Стъкло', type: 'Стъкло', description: '', width: 3000, height: 2000, thickness: 4, minimum: 0, active: true }],
    orders: [{ id: 'ORD-0001', customer: 'Клиент', notes: '', items: [{ materialId: 'MAT-0001', width: 1000, height: 1000, quantity: 6 }], status: 'confirmed', created: new Date().toISOString(), required: { 'MAT-0001': 2 } }],
    balances: { 'MAT-0001': { stock: 10, reserved: 5, available: 5 } },
  }
  assert.deepEqual(balance(db, 'MAT-0001'), { stock: 10, reserved: 5, available: 5 })
  assert.deepEqual(balance(db, 'MAT-0001', 'ORD-0001'), { stock: 10, reserved: 3, available: 7 })
  assert.deepEqual(balance(db, 'MAT-0001', 'ORD-9999'), { stock: 10, reserved: 5, available: 5 })
})

test('rejects inconsistent authoritative stock values', () => {
  const db = {
    ...empty,
    materials: [{ id: 'MAT-0001', name: 'Стъкло', type: 'Стъкло', description: '', width: 3000, height: 2000, thickness: 4, minimum: 0, active: true }],
    balances: { 'MAT-0001': { stock: 10, reserved: 2, available: 10 } },
  }
  assert.throws(() => parseDatabase(JSON.stringify(db)), /свободна наличност/)
})
