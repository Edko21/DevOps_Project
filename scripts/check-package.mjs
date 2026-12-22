import assert from 'node:assert/strict'
import { cp, mkdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { once } from 'node:events'
import path from 'node:path'
import { root, run } from './runtime.mjs'

const source = process.argv[2]
if (!source) throw new Error('Pass the packaged Invenstory directory.')
const testRoot = path.join(root, 'release', 'package-check-' + Date.now(), 'Тест склад с интервали')
await mkdir(testRoot, { recursive: true })
if (source.toLowerCase().endsWith('.zip')) {
  const extracted = path.join(path.dirname(testRoot), 'extracted')
  await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts', 'extract.ps1'), '-Archive', path.resolve(source), '-Destination', extracted])
  await cp(path.join(extracted, 'Invenstory'), testRoot, { recursive: true })
} else await cp(path.resolve(source), testRoot, { recursive: true })
const listener = createServer()
listener.listen(0, '127.0.0.1'); await once(listener, 'listening')
const port = listener.address().port
await new Promise(resolve => listener.close(resolve))
const start = () => run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(testRoot, 'Start-Invenstory.ps1'), '-NoBrowser', '-Port', String(port)])
const stop = () => run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(testRoot, 'Stop-Invenstory.ps1')])
let url
let envelope
async function getState() { const response = await fetch(url + '/api/state'); assert.equal(response.status, 200); return response.json() }
async function command(command, payload) {
  const response = await fetch(url + '/api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url }, body: JSON.stringify({ revision: envelope.revision, command, payload }) })
  const value = await response.json(); assert.equal(response.status, 200, value.error); envelope = value
}
try {
  await start()
  const saved = JSON.parse((await readFile(path.join(testRoot, '.runtime', 'server.json'), 'utf8')).replace(/^\uFEFF/, ''))
  url = saved.url
  envelope = await getState()
  assert.equal(envelope.database.materials.length, 0, 'The delivery package must contain no user/demo data')
  assert.deepEqual(envelope.database.types, [], 'The delivery package must contain no predefined material types')
  const index = await fetch(url + '/'); assert.equal(index.status, 200)
  const html = await index.text()
  const asset = html.match(/src="([^"]+\.js)"/)[1]
  assert.equal((await fetch(url + asset)).status, 200)
  for (const resource of ['/document-reader/worker.min.js', '/document-reader/core/tesseract-core-lstm.wasm.js', '/document-reader/core/tesseract-core-simd-lstm.wasm.js', '/document-reader/core/tesseract-core-relaxedsimd-lstm.wasm.js', '/document-reader/lang/bul.traineddata', '/document-reader/lang/eng.traineddata', '/document-reader/pdf/standard_fonts/LiberationSans-Regular.ttf']) {
    const response = await fetch(url + resource); assert.equal(response.status, 200, `Offline resource missing: ${resource}`)
    assert.ok((await response.arrayBuffer()).byteLength > 1000)
  }
  const csp = index.headers.get('content-security-policy')
  assert.ok(csp.includes("worker-src 'self'") && csp.includes("'wasm-unsafe-eval'"), 'Offline workers and WebAssembly must be permitted')
  await command('type.add', { name: 'Стъкло' })
  await command('material.save', { material: { name: 'Стъкло за тест', type: 'Стъкло', description: '', width: 3210, height: 2250, thickness: 4, minimum: 10, active: true } })
  const materialId = envelope.database.materials[0].id
  await command('stock.change', { materialId, amount: 12, type: 'delivery', reason: 'Проверка на преносимия пакет' })
  await start() // A second click reuses the same process, not another database writer.
  const afterSecondStart = JSON.parse((await readFile(path.join(testRoot, '.runtime', 'server.json'), 'utf8')).replace(/^\uFEFF/, ''))
  assert.equal(afterSecondStart.pid, saved.pid)
  await stop()
  await start()
  assert.deepEqual(await getState(), envelope, 'SQLite data must survive native package restart')
  console.log('Portable package verified: Windows launcher, Cyrillic/spaced paths, static app, offline OCR assets, commands, repeated launch and SQLite restart persistence.')
} finally { await stop() }
