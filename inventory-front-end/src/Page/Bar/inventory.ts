import type { Invoice } from './invoices'
export type Material = { id: string; name: string; type: string; description: string; width: number; height: number; thickness: number; minimum: number; active: boolean }
export type Item = { materialId: string; width: number; height: number; quantity: number }
export type OrderStatus = 'new' | 'confirmed' | 'production' | 'completed' | 'cancelled'
export type Order = { id: string; customer: string; notes: string; items: Item[]; status: OrderStatus; created: string; used?: Record<string, number>; required?: Record<string, number> }
export type Movement = { id: string; materialId: string; orderId?: string; type: 'delivery' | 'correction' | 'usage' | 'inventory'; delta: number; before: number; after: number; reason: string; date: string }
export type Count = { materialId: string; system: number; counted: number; lastMovement: string }
export type Check = { id: string; notes: string; date: string; status: 'draft' | 'confirmed'; counts: Count[] }
export type StockBalance = { stock: number; reserved: number; available: number }
export type Database = { version: 1; materials: Material[]; orders: Order[]; movements: Movement[]; checks: Check[]; types: string[]; warehouse: string; balances?: Record<string, StockBalance>; invoices?: Invoice[] }
export const statusLabels: Record<OrderStatus, string> = { new: 'Нова', confirmed: 'Потвърдена', production: 'В производство', completed: 'Завършена', cancelled: 'Отказана' }
export const movementLabels: Record<Movement['type'], string> = { delivery: 'Доставка', correction: 'Корекция', usage: 'Изписване', inventory: 'Инвентаризация' }
const now = () => new Date().toISOString()
const id = (prefix: string, entries: { id: string }[]) => `${prefix}-${String(Math.max(0, ...entries.map(e => Number(e.id.split('-').at(-1)) || 0)) + 1).padStart(4, '0')}`
function requireThat(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }
function quantity(n: number) { requireThat(Number.isSafeInteger(n) && n >= 0 && n <= 2147483647, 'Количеството трябва да е цяло число между 0 и 2 147 483 647.') }
function positive(n: number) { requireThat(Number.isFinite(n) && n > 0 && n <= 1000000, 'Размерите трябва да са положителни числа до 1 000 000 mm.') }
export function materialById(db: Database, materialId: string) { const m = db.materials.find(m => m.id === materialId); requireThat(m, 'Материалът не е намерен.'); return m }
export function requirements(db: Database, items: Item[]) {
  requireThat(items.length, 'Добавете поне един детайл.'); const area: Record<string, number> = {}
  items.forEach(item => {
    const m = materialById(db, item.materialId)
    requireThat(m.active, `${m.name}: материалът е архивиран.`)
    positive(item.width); positive(item.height); quantity(item.quantity); requireThat(item.quantity > 0, 'Броят детайли трябва да е поне 1.')
    requireThat((item.width <= m.width && item.height <= m.height) || (item.height <= m.width && item.width <= m.height), `${m.name}: детайлът не се побира в лист ${m.width} × ${m.height} mm.`)
    area[m.id] = (area[m.id] || 0) + item.width / m.width * (item.height / m.height) * item.quantity
  })
  return Object.fromEntries(Object.entries(area).map(([key, n]) => { const result = Math.ceil(n); quantity(result); return [key, result] }))
}
export function balance(db: Database, materialId: string, excludingOrder?: string) {
  const saved = db.balances?.[materialId]
  if (saved) {
    const own = db.orders.find(o => o.id === excludingOrder && ['confirmed', 'production'].includes(o.status))
    const release = own ? (own.required || requirements(db, own.items))[materialId] || 0 : 0
    return { stock: saved.stock, reserved: saved.reserved - release, available: saved.available + release }
  }
  const stock = db.movements.filter(m => m.materialId === materialId).reduce((sum, m) => sum + m.delta, 0)
  const reserved = db.orders.filter(o => o.id !== excludingOrder && ['confirmed', 'production'].includes(o.status)).reduce((sum, o) => sum + (requirements(db, o.items)[materialId] || 0), 0)
  return { stock, reserved, available: stock - reserved }
}
function move(db: Database, materialId: string, next: number, type: Movement['type'], reason: string, orderId?: string, date = now()) {
  materialById(db, materialId); quantity(next)
  const before = balance(db, materialId).stock
  db.movements.push({ id: id('MOV', db.movements), materialId, orderId, type, delta: next - before, before, after: next, reason, date })
}
export function saveMaterial(db: Database, data: Omit<Material, 'id'>, materialId?: string) {
  requireThat(data.name.trim(), 'Въведете име на материала.'); requireThat(db.types.includes(data.type), 'Изберете вид материал.')
  quantity(data.minimum); positive(data.width); positive(data.height); positive(data.thickness)
  requireThat(!db.materials.some(m => m.id !== materialId && m.name.toLowerCase() === data.name.trim().toLowerCase()), 'Вече съществува материал с това име.')
  if (materialId) {
    const old = materialById(db, materialId)
    requireThat(old.width === data.width && old.height === data.height && old.thickness === data.thickness && old.type === data.type, 'Размерите и видът на съществуващ материал не могат да се променят.')
    Object.assign(old, data, { name: data.name.trim() })
  } else db.materials.push({ ...data, name: data.name.trim(), id: id('MAT', db.materials) })
}
export function toggleMaterial(db: Database, materialId: string) {
  const m = materialById(db, materialId)
  requireThat(!m.active || !db.orders.some(o => !['completed', 'cancelled'].includes(o.status) && o.items.some(i => i.materialId === materialId)), 'Материалът участва в незавършена поръчка. Приключете или откажете поръчката преди архивиране.')
  m.active = !m.active
}
export function saveOrder(db: Database, customer: string, items: Item[], notes: string, orderId?: string) {
  requireThat(customer.trim(), 'Въведете клиент.'); const needed = requirements(db, items)
  const old = db.orders.find(o => o.id === orderId)
  if (orderId) requireThat(old, 'Поръчката не е намерена.')
  if (old) {
    requireThat(['new', 'confirmed'].includes(old.status), 'Може да редактирате само нови и потвърдени поръчки.')
    if (old.status === 'confirmed') Object.entries(needed).forEach(([m, n]) => requireThat(balance(db, m, old.id).available >= n, `${materialById(db, m).name}: недостатъчна наличност.`))
    Object.assign(old, { customer: customer.trim(), items, notes })
  } else db.orders.push({ id: id('ORD', db.orders), customer: customer.trim(), items, notes, status: 'new', created: now() })
}
export function changeOrder(db: Database, orderId: string, next: OrderStatus, used?: Record<string, number>) {
  const o = db.orders.find(o => o.id === orderId); requireThat(o, 'Поръчката не е намерена.')
  const allowed: Record<OrderStatus, OrderStatus[]> = { new: ['confirmed', 'cancelled'], confirmed: ['production', 'completed', 'cancelled'], production: ['completed', 'cancelled'], completed: [], cancelled: [] }
  requireThat(allowed[o.status].includes(next), 'Преходът към този статус не е разрешен.')
  const needed = next === 'cancelled' ? {} : requirements(db, o.items)
  if (next === 'confirmed') Object.entries(needed).forEach(([m, n]) => requireThat(balance(db, m, o.id).available >= n, `${materialById(db, m).name}: недостатъчна наличност за резервиране.`))
  if (next === 'completed') {
    requireThat(used && Object.keys(used).length === Object.keys(needed).length, 'Посочете реално изразходваните листове за всеки материал.')
    Object.keys(needed).forEach(m => { quantity(used[m]); requireThat(used[m] <= balance(db, m, o.id).available, `${materialById(db, m).name}: изписването засяга резервирани за друга поръчка листове.`) })
    Object.keys(needed).forEach(m => { if (used[m]) move(db, m, balance(db, m).stock - used[m], 'usage', 'Завършена поръчка', o.id) }); o.used = used
  }
  o.status = next
}
export function stockChange(db: Database, materialId: string, amount: number, type: 'delivery' | 'correction', reason: string, date?: string) {
  const m = materialById(db, materialId); quantity(amount)
  requireThat(reason.trim(), 'Въведете основание или документ.')
  if (date) requireThat(Number.isFinite(Date.parse(date)) && Date.parse(date) <= Date.now(), 'Изберете валидна дата, която не е в бъдещето.')
  const b = balance(db, materialId)
  if (type === 'delivery') { requireThat(m.active, 'Материалът е архивиран.'); requireThat(amount > 0, 'Доставката трябва да е поне 1 лист.') }
  const next = type === 'delivery' ? b.stock + amount : amount
  requireThat(next >= b.reserved, 'Наличността не може да падне под резервираните листове.')
  move(db, materialId, next, type, reason.trim(), undefined, date)
}
const lastMovement = (db: Database, m: string) => db.movements.filter(v => v.materialId === m).at(-1)?.id || ''
export function saveCheck(db: Database, notes: string, counts: Record<string, number>, checkId?: string) {
  requireThat(Object.keys(counts).length, 'Въведете поне едно преброено количество.')
  const entries = Object.entries(counts).map(([m, n]) => { materialById(db, m); quantity(n); return { materialId: m, system: balance(db, m).stock, counted: n, lastMovement: lastMovement(db, m) } })
  const old = db.checks.find(c => c.id === checkId)
  if (checkId) requireThat(old, 'Инвентаризацията не е намерена.')
  if (old) { requireThat(old.status === 'draft', 'Инвентаризацията е потвърдена.'); old.notes = notes; old.counts = entries }
  else db.checks.push({ id: id('INV', db.checks), date: now(), status: 'draft', notes, counts: entries })
}
export function confirmCheck(db: Database, checkId: string) {
  const c = db.checks.find(c => c.id === checkId); requireThat(c && c.status === 'draft', 'Инвентаризацията не е чернова.')
  c.counts.forEach(item => {
    requireThat(lastMovement(db, item.materialId) === item.lastMovement, `${materialById(db, item.materialId).name}: има движения след преброяването. Отворете черновата и пребройте отново.`)
    requireThat(item.counted >= balance(db, item.materialId).reserved, 'Преброеното количество е под резервираното. Освободете резервациите преди потвърждаване.')
  })
  c.counts.forEach(item => move(db, item.materialId, item.counted, 'inventory', c.id + (c.notes ? ': ' + c.notes : ''))); c.status = 'confirmed'
}
export function seedDatabase(): Database {
  const db: Database = { version: 1, materials: [], orders: [], movements: [], checks: [], types: ['Стъкло', 'Огледало'], warehouse: 'Основен склад' }
  const names = ['Флоатно стъкло', 'Закалено стъкло', 'Матирано стъкло', 'Сребърно огледало', 'Ламинирано стъкло']
  names.forEach((name, i) => {
    saveMaterial(db, { name, type: i === 3 ? 'Огледало' : 'Стъкло', description: '', width: 3210, height: 2250, thickness: [4, 8, 6, 4, 10][i], minimum: [30, 20, 15, 20, 10][i], active: true })
    stockChange(db, db.materials[i].id, [120, 48, 18, 64, 12][i], 'delivery', 'Начална примерна наличност')
  })
  ;['Норд Интериор', 'Студио Форма', 'Клиървю Проект'].forEach((customer, i) => {
    saveOrder(db, customer, [{ materialId: db.materials[i + 2].id, width: 1500, height: 2000, quantity: [24, 12, 8][i] }], 'Примерна поръчка')
    if (i < 2) changeOrder(db, db.orders[i].id, 'confirmed')
    if (i === 0) changeOrder(db, db.orders[i].id, 'production')
  })
  return db
}
function validateInvoices(db: Database) {
  if (db.invoices !== undefined) {
    requireThat(Array.isArray(db.invoices) && new Set(db.invoices.map(i => i.id)).size === db.invoices.length, 'Невалидни фактури.')
    db.invoices.forEach(i => {
      requireThat(typeof i.id === 'string' && typeof i.supplier === 'string' && typeof i.supplierTaxId === 'string' && typeof i.number === 'string' && typeof i.date === 'string' && ['BGN', 'EUR'].includes(i.currency) && typeof i.sourceName === 'string' && typeof i.sourceHash === 'string' && typeof i.text === 'string' && Array.isArray(i.lines) && Array.isArray(i.movementIds) && Number.isFinite(Date.parse(i.created)), 'Невалидна фактура.')
      for (const n of [i.subtotal, i.tax, i.total]) requireThat(n === null || Number.isFinite(n) && n >= 0, 'Невалидна сума по фактура.')
      requireThat(i.total !== null, 'Липсва обща сума.')
      i.lines.forEach(line => { requireThat(typeof line.description === 'string' && typeof line.unit === 'string' && Number.isFinite(line.quantity) && line.quantity > 0, 'Невалидна позиция.'); quantity(line.stockSheets); if (line.materialId) materialById(db, line.materialId) })
    })
  }
  return db
}
export const STORAGE_KEY = 'invenstory.workspace.v1'
export function parseDatabase(raw: string): Database {
  const db = JSON.parse(raw) as Database
  requireThat(db && db.version === 1 && Array.isArray(db.materials) && Array.isArray(db.orders) && Array.isArray(db.movements) && Array.isArray(db.checks) && Array.isArray(db.types) && typeof db.warehouse === 'string', 'Неразпознат формат на запазените данни.')
  requireThat(db.types.every(t => typeof t === 'string' && t.trim()), 'Невалидни видове материали.')
  for (const list of [db.materials, db.orders, db.movements, db.checks]) requireThat(list.every(e => typeof e.id === 'string') && new Set(list.map(e => e.id)).size === list.length, 'Невалидни идентификатори.')
  db.materials.forEach(m => { requireThat(typeof m.name === 'string' && typeof m.description === 'string' && typeof m.active === 'boolean' && db.types.includes(m.type), 'Невалиден материал.'); positive(m.width); positive(m.height); positive(m.thickness); quantity(m.minimum) })
  if (db.balances !== undefined) {
    requireThat(db.balances && typeof db.balances === 'object' && !Array.isArray(db.balances) && Object.keys(db.balances).length === db.materials.length, 'Невалидни наличности от сървъра.')
    db.materials.forEach(m => { const b = db.balances![m.id]; requireThat(b, 'Липсва наличност за материал.'); quantity(b.stock); quantity(b.reserved); quantity(b.available); requireThat(b.available === b.stock - b.reserved, 'Невалидна свободна наличност.') })
  }
  db.orders.forEach(o => {
    requireThat(Object.hasOwn(statusLabels, o.status) && typeof o.customer === 'string' && typeof o.notes === 'string' && Number.isFinite(Date.parse(o.created)) && Array.isArray(o.items) && o.items.length, 'Невалидна поръчка.')
    o.items.forEach(i => { materialById(db, i.materialId); positive(i.width); positive(i.height); quantity(i.quantity); requireThat(i.quantity > 0, 'Невалиден детайл.') })
    if (o.required !== undefined) {
      requireThat(o.required && typeof o.required === 'object' && !Array.isArray(o.required), 'Невалидни количества за поръчка.')
      const materialIds = new Set(o.items.map(i => i.materialId))
      requireThat(Object.keys(o.required).length === materialIds.size, 'Непълни количества за поръчка.')
      Object.entries(o.required).forEach(([m, n]) => { requireThat(materialIds.has(m), 'Невалиден материал в поръчка.'); quantity(n); requireThat(n > 0, 'Невалиден разход по поръчка.') })
    } else if (['confirmed', 'production'].includes(o.status)) requirements(db, o.items)
  })
  const running: Record<string, number> = {}
  db.movements.forEach(m => { materialById(db, m.materialId); quantity(m.before); quantity(m.after); requireThat(Object.hasOwn(movementLabels, m.type) && typeof m.reason === 'string' && Number.isFinite(Date.parse(m.date)) && m.after - m.before === m.delta && (running[m.materialId] || 0) === m.before, 'Невалидно складово движение.'); running[m.materialId] = m.after })
  db.materials.forEach(m => requireThat(balance(db, m.id).available >= 0, 'Недостатъчна наличност за запазените резервации.'))
  db.checks.forEach(c => { requireThat(['draft', 'confirmed'].includes(c.status) && typeof c.notes === 'string' && Number.isFinite(Date.parse(c.date)) && Array.isArray(c.counts), 'Невалидна инвентаризация.'); c.counts.forEach(i => { materialById(db, i.materialId); quantity(i.system); quantity(i.counted); requireThat(typeof i.lastMovement === 'string', 'Невалидно преброяване.') }) })
  return validateInvoices(db)
}
