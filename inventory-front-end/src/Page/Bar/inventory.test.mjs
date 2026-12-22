import { test } from 'node:test'
import assert from 'node:assert/strict'
import { balance, changeOrder, confirmCheck, parseDatabase, requirements, saveCheck, saveMaterial, saveOrder, seedDatabase, stockChange, toggleMaterial } from './inventory.ts'

const fresh = () => { const db = seedDatabase(); db.orders = []; return db }
const item = (db, quantity = 1) => ({ materialId: db.materials[0].id, width: 3210, height: 2250, quantity })
test('confirm reserves, complete consumes actual usage and releases the remainder', () => {
  const db = fresh(), m = db.materials[0].id
  saveOrder(db, 'Client', [item(db, 10)], '')
  const o = db.orders[0]
  changeOrder(db, o.id, 'confirmed')
  assert.deepEqual(balance(db, m), { stock: 120, reserved: 10, available: 110 })
  changeOrder(db, o.id, 'production')
  changeOrder(db, o.id, 'completed', { [m]: 8 })
  assert.deepEqual(balance(db, m), { stock: 112, reserved: 0, available: 112 })
  assert.equal(db.movements.at(-1).orderId, o.id)
  assert.throws(() => changeOrder(db, o.id, 'completed', { [m]: 8 }))
})
test('reservations from other orders cannot be consumed', () => {
  const db = fresh(), m = db.materials[0].id
  saveOrder(db, 'A', [item(db, 100)], ''); changeOrder(db, db.orders[0].id, 'confirmed')
  saveOrder(db, 'B', [item(db, 20)], ''); changeOrder(db, db.orders[1].id, 'confirmed')
  const snapshot = JSON.stringify(db)
  assert.throws(() => changeOrder(db, db.orders[1].id, 'completed', { [m]: 21 }))
  assert.equal(JSON.stringify(db), snapshot)
  changeOrder(db, db.orders[0].id, 'cancelled')
  assert.equal(balance(db, m).reserved, 20)
})
test('confirmed order edits reuse its own reservation and reject oversubscription', () => {
  const db = fresh()
  saveOrder(db, 'A', [item(db, 120)], ''); const o = db.orders[0]; changeOrder(db, o.id, 'confirmed')
  saveOrder(db, 'Edited', [item(db, 110)], '', o.id)
  assert.equal(balance(db, db.materials[0].id).reserved, 110)
  assert.throws(() => saveOrder(db, 'Edited', [item(db, 121)], '', o.id))
  assert.equal(o.items[0].quantity, 110)
})
test('material requirements aggregate area, allow rotation and reject impossible dimensions', () => {
  const db = fresh(), m = db.materials[0].id
  assert.deepEqual(requirements(db, [{ materialId: m, width: 2250, height: 3210, quantity: 1 }]), { [m]: 1 })
  assert.deepEqual(requirements(db, [{ ...item(db), width: 1605 }, { ...item(db), width: 1605 }]), { [m]: 1 })
  assert.throws(() => requirements(db, [{ ...item(db), width: 9999 }]))
  assert.throws(() => requirements(db, [{ ...item(db), quantity: 1.5 }]))
  assert.throws(() => requirements(db, [{ ...item(db), height: NaN }]))
})
test('inventory rejects intervening offsetting movements until recounted', () => {
  const db = fresh(), m = db.materials[0].id
  saveCheck(db, 'Count', { [m]: 115 }); const c = db.checks[0]
  stockChange(db, m, 1, 'delivery', 'Received'); stockChange(db, m, 120, 'correction', 'Undo')
  assert.throws(() => confirmCheck(db, c.id), /движения/)
  saveCheck(db, 'Recount', { [m]: 115 }, c.id); confirmCheck(db, c.id)
  assert.equal(balance(db, m).stock, 115)
  assert.throws(() => confirmCheck(db, c.id))
})
test('stock corrections and counts cannot violate reservations', () => {
  const db = fresh(), m = db.materials[0].id
  saveOrder(db, 'A', [item(db, 20)], ''); changeOrder(db, db.orders[0].id, 'confirmed')
  assert.throws(() => stockChange(db, m, 19, 'correction', 'Shortage'))
  saveCheck(db, 'Shortage', { [m]: 19 }); assert.throws(() => confirmCheck(db, db.checks[0].id))
  assert.equal(balance(db, m).stock, 120)
})
test('archiving prevents new usage and retains history', () => {
  const db = fresh(), m = db.materials[0].id
  saveOrder(db, 'A', [item(db)], ''); assert.throws(() => toggleMaterial(db, m))
  changeOrder(db, db.orders[0].id, 'cancelled'); toggleMaterial(db, m)
  assert.throws(() => saveOrder(db, 'B', [item(db)], ''))
  assert.throws(() => stockChange(db, m, 1, 'delivery', 'Received'))
  assert.equal(balance(db, m).stock, 120)
  assert.equal(parseDatabase(JSON.stringify(db)).orders.length, 1)
})
test('materials validate names, formats and minimums', () => {
  const db = fresh(), m = db.materials[0]
  assert.throws(() => saveMaterial(db, { ...m, name: '  ' }))
  assert.throws(() => saveMaterial(db, { ...m, width: 100 }, m.id))
  assert.throws(() => saveMaterial(db, { ...m, minimum: -1 }, m.id))
})
test('stock input validates quantities, reasons and dates', () => {
  const db = fresh(), m = db.materials[0].id
  for (const n of [-1, 0, Infinity, 1.5]) assert.throws(() => stockChange(db, m, n, 'delivery', 'Delivery'))
  assert.throws(() => stockChange(db, m, 10, 'correction', '   '))
  assert.throws(() => stockChange(db, m, 1, 'delivery', 'Delivery', 'not a date'))
  assert.throws(() => stockChange(db, m, 1, 'delivery', 'Delivery', '2999-01-01'))
})
test('stored data roundtrips and invalid data is rejected', () => {
  const db = seedDatabase()
  assert.equal(JSON.stringify(parseDatabase(JSON.stringify(db))), JSON.stringify(db))
  assert.throws(() => parseDatabase('{'))
  assert.throws(() => parseDatabase('{"version":2}'))
  db.movements[0].delta = -999
  assert.throws(() => parseDatabase(JSON.stringify(db)))
})
