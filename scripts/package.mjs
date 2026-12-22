import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { buildBackend, buildFrontend, executable, frontendRoot, root, run } from './runtime.mjs'

try {
  if (process.platform !== 'win32') throw new Error('Този пакет се компилира на Windows за Windows x64.')
  if (!process.argv.includes('--skip-build')) { await buildBackend(); await buildFrontend() }
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, '-')
  const release = path.join(root, 'release', stamp)
  const app = path.join(release, 'Invenstory')
  await mkdir(path.join(app, 'data'), { recursive: true })
  await cp(executable(), path.join(app, 'inventory-api.exe'))
  await cp(path.join(frontendRoot, 'dist'), path.join(app, 'web'), { recursive: true })
  await cp(path.join(root, 'portable'), app, { recursive: true })
  await mkdir(path.join(app, 'licenses'), { recursive: true })
  const vendor = path.join(root, 'inventory_system', 'inventory_system', 'vendor')
  if (existsSync(vendor)) {
    for (const name of ['httplib.LICENSE', 'json.LICENSE', 'THIRD_PARTY.md']) {
      if (existsSync(path.join(vendor, name))) await cp(path.join(vendor, name), path.join(app, 'licenses', name))
    }
  }
  for (const name of ['react', 'react-dom', 'tesseract.js', 'tesseract.js-core', 'pdfjs-dist']) {
    const dir = path.join(frontendRoot, 'node_modules', name)
    const license = path.join(dir, existsSync(path.join(dir, 'LICENSE')) ? 'LICENSE' : 'LICENSE.md')
    if (existsSync(license)) await cp(license, path.join(app, 'licenses', `${name}.LICENSE`))
  }
  // Windows PowerShell 5.1 needs a BOM to read Cyrillic script literals reliably.
  for (const name of ['Start-Invenstory.ps1', 'Stop-Invenstory.ps1']) {
    const content = await readFile(path.join(app, name), 'utf8')
    await writeFile(path.join(app, name), '\uFEFF' + content.replace(/^\uFEFF/, ''))
  }
  const archive = path.join(release, 'Invenstory-Windows-x64.zip')
  await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts', 'archive.ps1'), '-Source', app, '-Destination', archive])
  const delivery = path.join(root, 'release', 'Invenstory-Windows-x64.zip')
  await cp(archive, delivery)
  const checksum = createHash('sha256').update(await readFile(delivery)).digest('hex')
  await writeFile(path.join(root, 'release', 'Invenstory-Windows-x64.sha256'), `${checksum}  Invenstory-Windows-x64.zip\n`)
  console.log(`Пакет за изпращане: ${delivery}`)
  console.log(`Готов пакет: ${archive}`)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
