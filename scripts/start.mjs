import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { buildBackend, buildFrontend, executable, frontendRoot, root } from './runtime.mjs'

const argumentsMap = new Map()
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i]
  if (!['--port', '--database'].includes(key) || !process.argv[i + 1]) throw new Error('Поддържани параметри: --port <число> --database <път>')
  argumentsMap.set(key, process.argv[i + 1])
}
const port = Number(argumentsMap.get('--port') || 8080)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Невалиден порт.')
const database = path.resolve(root, argumentsMap.get('--database') || 'data/inventory.sqlite')
const staticDir = path.join(frontendRoot, 'dist')
try {
  if (!existsSync(executable())) await buildBackend()
  if (!existsSync(path.join(staticDir, 'index.html'))) await buildFrontend()
  const child = spawn(executable(), ['--port', String(port), '--database', database, '--static-dir', staticDir], { cwd: root, stdio: 'inherit', windowsHide: true })
  let exited = false
  child.on('error', error => { console.error(error.message); process.exitCode = 1; exited = true })
  child.on('exit', code => { exited = true; process.exitCode = code || 0 })
  const stop = () => { if (!exited) child.kill() }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  process.once('exit', stop)
  const deadline = Date.now() + 15000
  while (!exited && Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) })
      if (response.ok) {
        console.log(`\nInvenstory: http://127.0.0.1:${port}/\nSQLite: ${database}\nСпрете с Ctrl+C.\n`)
        break
      }
    } catch { /* The C++ process may still be initializing SQLite. */ }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
