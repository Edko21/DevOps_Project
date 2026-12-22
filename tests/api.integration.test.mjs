import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { access, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))

async function findBinary() {
  const candidates = process.env.INVENTORY_API_BIN
    ? [path.resolve(process.env.INVENTORY_API_BIN)]
    : [
        'inventory_system/build/Release/inventory-api.exe',
        'inventory_system/build/inventory-api.exe',
        'inventory_system/build/inventory-api',
        'build/inventory-server.exe',
      ].map(name => path.join(root, name))
  for (const candidate of candidates) {
    try { await access(candidate); return candidate } catch { /* Check the next build location. */ }
  }
  throw new Error(`Build inventory-api first, or set INVENTORY_API_BIN. Checked: ${candidates.join(', ')}`)
}

async function freePort() {
  const listener = createServer()
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const { port } = listener.address()
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()))
  return port
}

async function createFixture() {
  const executable = await findBinary()
  const directory = await mkdtemp(path.join(tmpdir(), 'inventory-http-'))
  const database = path.join(directory, 'workspace.sqlite3')
  const staticDirectory = path.join(directory, 'static')
  await mkdir(path.join(staticDirectory, 'assets'), { recursive: true })
  await writeFile(path.join(staticDirectory, 'index.html'), '<!doctype html><title>Inventory integration fixture</title><div id="root"></div>')
  await writeFile(path.join(staticDirectory, 'assets', 'test.js'), 'console.log("fixture asset")')
  let child
  let closed
  let output = ''
  let baseUrl

  const request = async (endpoint, options = {}) => {
    const response = await fetch(baseUrl + endpoint, { ...options, signal: options.signal || AbortSignal.timeout(10000) })
    const body = await response.text()
    let value
    try { value = JSON.parse(body) } catch { value = body }
    return { status: response.status, headers: response.headers, value, body }
  }

  const start = async () => {
    const port = await freePort()
    baseUrl = `http://127.0.0.1:${port}`
    output = ''
    child = spawn(executable, ['--port', String(port), '--database', database, '--static-dir', staticDirectory], {
      cwd: directory,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    closed = new Promise(resolve => {
      child.once('error', error => resolve({ error }))
      child.once('close', (code, signal) => resolve({ code, signal }))
    })
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output = (output + data).slice(-32768) })
    const until = Date.now() + 15000
    let lastError
    while (Date.now() < until) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`API exited before readiness. ${output}`)
      try {
        const health = await request('/api/health')
        if (health.status === 200) return
        lastError = new Error(`Health returned ${health.status}: ${health.body}`)
      } catch (error) { lastError = error }
      await delay(100)
    }
    throw new Error(`API did not become ready: ${lastError?.message}. ${output}`)
  }

  const stop = async () => {
    if (!child) return
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM')
      const result = await Promise.race([closed.then(() => true), delay(3000).then(() => false)])
      if (!result) {
        child.kill('SIGKILL')
        await Promise.race([closed, delay(3000).then(() => { throw new Error(`Could not stop fixture API pid ${child.pid}`) })])
      }
    } else await closed
    child = undefined
  }

  const cleanup = async () => {
    await stop()
    // This fixture owns exactly one generated child directory in the OS temp folder.
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(tmpdir()))
    assert.match(path.basename(directory), /^inventory-http-/)
    await rm(directory, { recursive: true, force: true })
  }

  return { start, stop, cleanup, request, database, directory, output: () => output }
}

function stock(database, materialId, excludingOrder) {
  const physical = database.movements.filter(movement => movement.materialId === materialId).reduce((sum, movement) => sum + movement.delta, 0)
  const reserved = database.orders
    .filter(order => order.id !== excludingOrder && ['confirmed', 'production'].includes(order.status))
    .reduce((sum, order) => {
      const area = order.items.filter(item => item.materialId === materialId).reduce((total, item) => {
        const material = database.materials.find(candidate => candidate.id === materialId)
        return total + item.width / material.width * (item.height / material.height) * item.quantity
      }, 0)
      return sum + Math.ceil(area)
    }, 0)
  if (!excludingOrder) assert.deepEqual(database.balances[materialId], { stock: physical, reserved, available: physical - reserved }, 'C++ stock balances must match the observable movement and reservation history')
  return { physical, reserved, available: physical - reserved }
}

test('real C++ HTTP API connects commands, domain rules, static delivery and durable storage', { timeout: 120000 }, async t => {
  const fixture = await createFixture()
  t.after(async () => fixture.cleanup())
  await fixture.start()
  let state
  let materialId
  let completedOrderId
  let confirmedOrderId
  let draftCheckId
  let confirmedCheckId

  const readState = async () => {
    const result = await fixture.request('/api/state')
    assert.equal(result.status, 200, result.body)
    assert.ok(Number.isSafeInteger(result.value.revision) && result.value.revision >= 0)
    assert.equal(result.value.database.version, 1)
    for (const key of ['materials', 'orders', 'movements', 'checks', 'types']) assert.ok(Array.isArray(result.value.database[key]), key)
    assert.equal(typeof result.value.database.warehouse, 'string')
    assert.ok(result.value.database.balances && typeof result.value.database.balances === 'object')
    assert.equal(Object.keys(result.value.database.balances).length, result.value.database.materials.length)
    for (const material of result.value.database.materials) {
      const balance = result.value.database.balances[material.id]
      for (const key of ['stock', 'reserved', 'available']) assert.ok(Number.isSafeInteger(balance[key]) && balance[key] >= 0, `${material.id} ${key}`)
      assert.equal(balance.available, balance.stock - balance.reserved)
    }
    for (const order of result.value.database.orders) {
      assert.ok(order.required && typeof order.required === 'object')
      assert.ok(Object.values(order.required).every(quantity => Number.isSafeInteger(quantity) && quantity > 0))
    }
    return result.value
  }
  const send = async (command, payload, revision = state.revision, options = {}) => fixture.request('/api/commands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...options.headers },
    body: JSON.stringify({ revision, command, payload }),
  })
  const commit = async (command, payload) => {
    const oldRevision = state.revision
    const result = await send(command, payload)
    assert.equal(result.status, 200, `${command}: ${result.body}`)
    assert.equal(result.value.revision, oldRevision + 1, command)
    state = result.value
    assert.deepEqual(await readState(), state, `${command} must be visible through GET /api/state`)
    return state.database
  }
  const diskSnapshot = async () => {
    const result = {}
    for (const file of [fixture.database, fixture.database + '-wal']) {
      try {
        result[path.basename(file)] = { content: await readFile(file), modified: (await stat(file, { bigint: true })).mtimeNs }
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        result[path.basename(file)] = null
      }
    }
    return result
  }
  const reject = async (command, payload, status = 400, revision = state.revision, options) => {
    const snapshot = structuredClone(state)
    const diskBefore = await diskSnapshot()
    const result = await send(command, payload, revision, options)
    assert.equal(result.status, status, `${command}: ${result.body}`)
    assert.equal(typeof result.value.error, 'string')
    assert.ok(result.value.error.length > 0)
    assert.deepEqual(await readState(), snapshot, `Rejected ${command} must not change data or revision`)
    assert.deepEqual(await diskSnapshot(), diskBefore, `Rejected ${command} must not rewrite the persisted database`)
  }
  const item = quantity => ({ materialId, width: 2000, height: 1000, quantity })

  await t.test('starts with an empty workspace and serves frontend files', async () => {
    state = await readState()
    for (const key of ['materials', 'orders', 'movements', 'checks']) assert.equal(state.database[key].length, 0, key)
    assert.deepEqual(state.database.types, [], 'Fresh workspaces must not contain predefined material types')
    const html = await fixture.request('/')
    assert.equal(html.status, 200, html.body)
    assert.match(html.body, /Inventory integration fixture/)
    assert.match(html.headers.get('content-type'), /text\/html/)
    const asset = await fixture.request('/assets/test.js')
    assert.equal(asset.status, 200, asset.body)
    assert.match(asset.body, /fixture asset/)
    const spa = await fixture.request('/orders/example')
    assert.equal(spa.status, 200, spa.body)
    assert.match(spa.body, /Inventory integration fixture/)
    assert.equal((await fixture.request('/api/unknown')).status, 404)
  })

  await t.test('rejects a second server on the same SQLite workspace without changing persisted state', async () => {
    const snapshot = structuredClone(state)
    const diskBefore = await diskSnapshot()
    const port = await freePort()
    const duplicate = spawn(await findBinary(), ['--port', String(port), '--database', fixture.database], {
      cwd: fixture.directory,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    for (const stream of [duplicate.stdout, duplicate.stderr]) stream.on('data', data => { output = (output + data).slice(-8192) })
    const closed = new Promise(resolve => {
      duplicate.once('error', error => resolve({ error }))
      duplicate.once('close', (code, signal) => resolve({ code, signal }))
    })
    try {
      const outcome = await Promise.race([closed, delay(5000).then(() => ({ timeout: true }))])
      assert.ok(!outcome.timeout, `Second server should refuse a locked workspace: ${output}`)
      assert.ok(!outcome.error, outcome.error?.message)
      assert.notEqual(outcome.code, 0, output)
      assert.match(output, /already|lock|running|използ|друг|стартира/i)
      assert.deepEqual(await readState(), snapshot)
      assert.deepEqual(await diskSnapshot(), diskBefore)
    } finally {
      if (duplicate.exitCode === null && duplicate.signalCode === null) duplicate.kill('SIGKILL')
      await closed
    }
  })

  await t.test('validates command envelopes and rejects browser commands from foreign origins', async () => {
    await reject('not.a.command', {})
    const snapshot = structuredClone(state)
    const malformed = await fixture.request('/api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' })
    assert.equal(malformed.status, 400, malformed.body)
    assert.deepEqual(await readState(), snapshot)
    const missingRevision = await fixture.request('/api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'type.add', payload: { name: 'Missing revision' } }) })
    assert.equal(missingRevision.status, 400, missingRevision.body)
    assert.deepEqual(await readState(), snapshot)
    await reject('type.add', { name: 'Foreign browser' }, 403, state.revision, { headers: { Origin: 'https://example.org' } })
  })

  await t.test('users can remove the final unused material type and the empty list survives restart', async () => {
    await reject('material.save', { material: { name: 'No implicit type', type: 'Стъкло', description: '', width: 2000, height: 1000, thickness: 4, minimum: 0, active: true } })
    await commit('type.add', { name: 'Самостоятелен вид' })
    assert.deepEqual(state.database.types, ['Самостоятелен вид'])
    await commit('type.remove', { name: 'Самостоятелен вид' })
    assert.deepEqual(state.database.types, [])
    const snapshot = structuredClone(state)
    await fixture.stop()
    await fixture.start()
    state = await readState()
    assert.deepEqual(state, snapshot)
    assert.deepEqual(state.database.types, [], 'Restart must not add predefined material types')
  })

  await t.test('persists warehouse and material types; stale writes return 409', async () => {
    const oldRevision = state.revision
    await commit('settings.warehouse', { name: 'Тестов склад София' })
    assert.equal(state.database.warehouse, 'Тестов склад София')
    await reject('settings.warehouse', { name: 'Outdated browser tab' }, 409, oldRevision)
    await commit('type.add', { name: 'Тестово стъкло' })
    assert.ok(state.database.types.includes('Тестово стъкло'))
    await reject('type.add', { name: 'Тестово стъкло' })
    await reject('type.add', { name: '   ' })
    await reject('settings.warehouse', { name: '   ' })
    await commit('type.add', { name: 'Temporary unused type' })
    await commit('type.remove', { name: 'Temporary unused type' })
    assert.ok(!state.database.types.includes('Temporary unused type'))
  })

  await t.test('serializes simultaneous browser writes so only one matching revision succeeds', async () => {
    const revision = state.revision
    const results = await Promise.all([
      send('settings.warehouse', { name: 'Concurrent browser A' }, revision),
      send('settings.warehouse', { name: 'Concurrent browser B' }, revision),
    ])
    assert.deepEqual(results.map(result => result.status).sort(), [200, 409], results.map(result => result.body).join('\n'))
    state = results.find(result => result.status === 200).value
    assert.equal(state.revision, revision + 1)
    assert.deepEqual(await readState(), state)
    await commit('settings.warehouse', { name: 'Тестов склад София' })
  })

  await t.test('creates and edits material; rejects invalid geometry, duplicates and changes of sheet size', async () => {
    const material = { name: 'Стъкло 4 mm', type: 'Тестово стъкло', description: 'Интеграционен тест', width: 2000, height: 1000, thickness: 4, minimum: 3, active: true }
    await reject('material.save', { material: { ...material, width: 0 } })
    await reject('material.save', { material: { ...material, minimum: -1 } })
    await reject('material.save', { material: { ...material, type: 'Missing type' } })
    await commit('material.save', { material })
    materialId = state.database.materials.at(-1).id
    assert.equal(typeof materialId, 'string')
    await reject('material.save', { material })
    await reject('material.save', { id: materialId, material: { ...material, width: 1900 } })
    await commit('material.save', { id: materialId, material: { ...material, name: 'Стъкло 4 mm редактирано', minimum: 2 } })
    assert.equal(state.database.materials.find(value => value.id === materialId).minimum, 2)
    await reject('type.remove', { name: 'Тестово стъкло' })
  })

  await t.test('delivery records stock history; input failures leave no partial changes', async () => {
    for (const amount of [-1, 0, 1.5]) await reject('stock.change', { materialId, amount, type: 'delivery', reason: 'Invalid delivery' })
    await reject('stock.change', { materialId, amount: 1, type: 'delivery', reason: '   ' })
    await reject('stock.change', { materialId, amount: 1, type: 'delivery', reason: 'Future', date: '2999-01-01' })
    await reject('stock.change', { materialId, amount: 1, type: 'delivery', reason: 'Invalid date', date: 'bad-date' })
    await reject('stock.change', { materialId, amount: 1, type: 'invalid', reason: 'Invalid type' })
    await commit('stock.change', { materialId, amount: 12, type: 'delivery', reason: 'Начална доставка', date: '2026-01-01T10:00:00.000Z' })
    assert.deepEqual(stock(state.database, materialId), { physical: 12, reserved: 0, available: 12 })
    const movement = state.database.movements.at(-1)
    assert.equal(movement.type, 'delivery')
    assert.equal(movement.before, 0)
    assert.equal(movement.after, 12)
    assert.equal(movement.delta, 12)
    assert.equal(movement.date, '2026-01-01T10:00:00.000Z')
  })

  await t.test('new order is validated; confirmation reserves and confirmed edit reuses its own reservation', async () => {
    await reject('order.save', { customer: '   ', notes: '', items: [item(1)] })
    await reject('order.save', { customer: 'Client', notes: '', items: [] })
    await reject('order.save', { customer: 'Client', notes: '', items: [{ ...item(1), width: 3000 }] })
    await reject('order.save', { customer: 'Client', notes: '', items: [{ ...item(1), quantity: 1.5 }] })
    await commit('order.save', { customer: 'Клиент А', notes: 'Поръчка за производство', items: [item(12)] })
    confirmedOrderId = state.database.orders.at(-1).id
    assert.equal(state.database.orders.at(-1).status, 'new')
    assert.deepEqual(stock(state.database, materialId), { physical: 12, reserved: 0, available: 12 })
    await reject('order.status', { id: confirmedOrderId, status: 'production' })
    await commit('order.status', { id: confirmedOrderId, status: 'confirmed' })
    assert.deepEqual(stock(state.database, materialId), { physical: 12, reserved: 12, available: 0 })
    await commit('order.save', { id: confirmedOrderId, customer: 'Клиент А редактиран', notes: 'Редактирана поръчка', items: [item(10)] })
    assert.deepEqual(stock(state.database, materialId), { physical: 12, reserved: 10, available: 2 })
    await reject('order.save', { id: confirmedOrderId, customer: 'Too much', notes: '', items: [item(13)] })
    await reject('stock.change', { materialId, amount: 9, type: 'correction', reason: 'Below reservation' })
    await reject('material.toggle', { id: materialId })
  })

  await t.test('shortage prevents confirmation; cancellation releases reservations; completion records real usage', async () => {
    await commit('order.save', { customer: 'Клиент Б', notes: 'Втора поръчка', items: [item(3)] })
    const otherId = state.database.orders.at(-1).id
    await reject('order.status', { id: otherId, status: 'confirmed' })
    await commit('order.save', { id: otherId, customer: 'Клиент Б', notes: '', items: [item(2)] })
    await commit('order.status', { id: otherId, status: 'confirmed' })
    assert.deepEqual(stock(state.database, materialId), { physical: 12, reserved: 12, available: 0 })
    await commit('order.status', { id: confirmedOrderId, status: 'production' })
    await reject('order.save', { id: confirmedOrderId, customer: 'Edit production', notes: '', items: [item(1)] })
    await reject('order.status', { id: confirmedOrderId, status: 'completed', used: { [materialId]: 11 } })
    await reject('order.status', { id: confirmedOrderId, status: 'completed', used: {} })
    await commit('order.status', { id: otherId, status: 'cancelled' })
    assert.deepEqual(stock(state.database, materialId), { physical: 12, reserved: 10, available: 2 })
    await commit('order.status', { id: confirmedOrderId, status: 'completed', used: { [materialId]: 8 } })
    completedOrderId = confirmedOrderId
    assert.deepEqual(stock(state.database, materialId), { physical: 4, reserved: 0, available: 4 })
    const order = state.database.orders.find(value => value.id === completedOrderId)
    assert.equal(order.status, 'completed')
    assert.deepEqual(order.used, { [materialId]: 8 })
    assert.equal(state.database.movements.at(-1).type, 'usage')
    assert.equal(state.database.movements.at(-1).orderId, completedOrderId)
    await reject('order.status', { id: completedOrderId, status: 'cancelled' })
    await reject('order.status', { id: otherId, status: 'confirmed' })
  })

  await t.test('C++ requirements combine partial sheet areas and support rotated details', async () => {
    await commit('order.save', { customer: 'Площ на детайли', notes: '', items: [{ ...item(1), width: 1000 }, { ...item(1), width: 1000 }] })
    const areaOrder = state.database.orders.at(-1).id
    await commit('order.status', { id: areaOrder, status: 'confirmed' })
    assert.deepEqual(state.database.orders.find(order => order.id === areaOrder).required, { [materialId]: 1 })
    assert.deepEqual(stock(state.database, materialId), { physical: 4, reserved: 1, available: 3 })
    await commit('order.status', { id: areaOrder, status: 'cancelled' })
    await commit('order.save', { customer: 'Завъртян детайл', notes: '', items: [{ materialId, width: 1000, height: 2000, quantity: 1 }] })
    const rotatedOrder = state.database.orders.at(-1).id
    await commit('order.status', { id: rotatedOrder, status: 'confirmed' })
    assert.deepEqual(state.database.orders.find(order => order.id === rotatedOrder).required, { [materialId]: 1 })
    assert.deepEqual(stock(state.database, materialId), { physical: 4, reserved: 1, available: 3 })
    await commit('order.status', { id: rotatedOrder, status: 'cancelled' })
  })

  await t.test('inventory detects intervening offsetting movements, accepts recount and rejects reserved shortages', async () => {
    await commit('check.save', { notes: 'Първо преброяване', counts: { [materialId]: 3 } })
    confirmedCheckId = state.database.checks.at(-1).id
    await commit('stock.change', { materialId, amount: 1, type: 'delivery', reason: 'After counting' })
    await commit('stock.change', { materialId, amount: 4, type: 'correction', reason: 'Offset movement' })
    assert.equal(stock(state.database, materialId).physical, 4)
    await reject('check.confirm', { id: confirmedCheckId })
    await commit('check.save', { id: confirmedCheckId, notes: 'Повторно преброяване', counts: { [materialId]: 3 } })
    await commit('check.confirm', { id: confirmedCheckId })
    assert.equal(stock(state.database, materialId).physical, 3)
    assert.equal(state.database.checks.find(value => value.id === confirmedCheckId).status, 'confirmed')
    assert.equal(state.database.movements.at(-1).type, 'inventory')
    await reject('check.save', { id: confirmedCheckId, notes: 'Edit confirmed', counts: { [materialId]: 4 } })
    await reject('check.save', { notes: 'No counts', counts: {} })
    await reject('check.save', { notes: 'Invalid count', counts: { [materialId]: -1 } })
    await commit('order.save', { customer: 'Запазена поръчка', notes: 'Трябва да остане след рестарт', items: [item(2)] })
    confirmedOrderId = state.database.orders.at(-1).id
    await commit('order.status', { id: confirmedOrderId, status: 'confirmed' })
    await commit('check.save', { notes: 'Чернова за следващо преброяване', counts: { [materialId]: 1 } })
    draftCheckId = state.database.checks.at(-1).id
    await reject('check.confirm', { id: draftCheckId })
    await reject('stock.change', { materialId, amount: 1, type: 'correction', reason: 'Below reservation' })
  })

  await t.test('archive blocks new orders and deliveries, preserves history and can be restored', async () => {
    await commit('material.save', { material: { name: 'Архивиран материал', type: 'Тестово стъкло', description: '', width: 1000, height: 1000, thickness: 6, minimum: 0, active: true } })
    const archivedId = state.database.materials.at(-1).id
    await commit('stock.change', { materialId: archivedId, amount: 2, type: 'delivery', reason: 'Archive fixture' })
    await commit('material.toggle', { id: archivedId })
    assert.equal(state.database.materials.find(value => value.id === archivedId).active, false)
    await reject('order.save', { customer: 'Archived input', notes: '', items: [{ materialId: archivedId, width: 1000, height: 1000, quantity: 1 }] })
    await reject('stock.change', { materialId: archivedId, amount: 1, type: 'delivery', reason: 'Archived delivery' })
    assert.equal(stock(state.database, archivedId).physical, 2)
    await commit('material.toggle', { id: archivedId })
    assert.equal(state.database.materials.find(value => value.id === archivedId).active, true)
    await commit('material.toggle', { id: archivedId })
  })

  await t.test('restarts from the same database with revision, types, warehouse, order statuses, reservations, counts and movements intact', async () => {
    const snapshot = structuredClone(state)
    await access(fixture.database)
    assert.ok((await readFile(fixture.database)).length > 0)
    await fixture.stop()
    await fixture.start()
    state = await readState()
    assert.deepEqual(state, snapshot)
    assert.equal(state.database.warehouse, 'Тестов склад София')
    assert.ok(state.database.types.includes('Тестово стъкло'), 'Existing material types must be preserved on restart')
    assert.equal(state.database.orders.find(order => order.id === completedOrderId).status, 'completed')
    assert.equal(state.database.orders.find(order => order.id === confirmedOrderId).status, 'confirmed')
    assert.equal(state.database.checks.find(check => check.id === confirmedCheckId).status, 'confirmed')
    assert.equal(state.database.checks.find(check => check.id === draftCheckId).status, 'draft')
    assert.deepEqual(stock(state.database, materialId), { physical: 3, reserved: 2, available: 1 })
    await commit('order.status', { id: confirmedOrderId, status: 'cancelled' })
    assert.deepEqual(stock(state.database, materialId), { physical: 3, reserved: 0, available: 3 })
    await commit('check.confirm', { id: draftCheckId })
    assert.equal(stock(state.database, materialId).physical, 1)
  })

  await t.test('a blocked SQLite write returns 500 without publishing unpersisted changes, then recovers', async () => {
    const snapshot = structuredClone(state)
    const connection = new DatabaseSync(fixture.database)
    connection.exec('BEGIN IMMEDIATE')
    try {
      const result = await send('type.add', { name: 'Must not survive failed write' })
      assert.equal(result.status, 500, result.body)
      assert.equal(typeof result.value.error, 'string')
      assert.deepEqual(await readState(), snapshot)
      const row = connection.prepare('SELECT snapshot FROM application_state WHERE id=1').get()
      assert.equal(JSON.parse(row.snapshot).revision, snapshot.revision)
    } finally {
      connection.exec('ROLLBACK')
      connection.close()
    }
    await commit('type.add', { name: 'Recovered after write failure' })
    assert.ok(state.database.types.includes('Recovered after write failure'))
    assert.ok(!state.database.types.includes('Must not survive failed write'))
    const persisted = structuredClone(state)
    await fixture.stop()
    await fixture.start()
    assert.deepEqual(await readState(), persisted)
  })

  await t.test('reviewed invoices atomically persist document and deliveries, reject duplicates and survive restart', async () => {
    state = await readState()
    const line = { description: 'Тестов артикул', quantity: 2.5, unit: 'м2', unitPrice: 10.2501, lineTotal: 25.63, materialId, stockSheets: 2 }
    const invoice = { supplier: 'Доставчик на материали', supplierTaxId: 'BG123456789', number: '0001000605', date: '2026-08-21', currency: 'EUR', subtotal: 743.42, tax: 148.68, total: 892.11, sourceName: 'invoice.png', sourceHash: 'a'.repeat(64), text: 'Locally extracted text', lines: [line] }
    await reject('invoice.record', { invoice, reviewed: false })
    await reject('invoice.record', { invoice: { ...invoice, total: 100 }, reviewed: true })
    await reject('invoice.record', { invoice: { ...invoice, lines: [line, { ...line, stockSheets: 1, materialId: '' }] }, reviewed: true })
    const before = stock(state.database, materialId).physical
    await commit('invoice.record', { invoice, reviewed: true })
    assert.equal(stock(state.database, materialId).physical, before + 2)
    assert.equal(state.database.invoices.length, 1)
    const savedInvoice = state.database.invoices[0]
    assert.equal(savedInvoice.lines[0].unit, 'м2')
    assert.equal(savedInvoice.lines[0].quantity, 2.5)
    assert.equal(savedInvoice.lines[0].unitPrice, 10.2501)
    assert.equal(savedInvoice.movementIds.length, 1)
    await reject('invoice.record', { invoice, reviewed: true })
    await reject('invoice.record', { invoice: { ...invoice, number: 'changed-number' }, reviewed: true })
    const snapshot = structuredClone(state)
    await fixture.stop(); await fixture.start()
    state = await readState(); assert.deepEqual(state, snapshot)
    await commit('invoice.record', { invoice: { ...invoice, number: 'manual-2', sourceHash: '', lines: [{ ...line, materialId: '', stockSheets: 0 }] }, reviewed: true })
    assert.equal(stock(state.database, materialId).physical, before + 2, 'Document-only import must not change stock')
  })
})
