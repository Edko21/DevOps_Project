import { cp, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'

const target = path.resolve('public/document-reader')
await mkdir(path.join(target, 'core'), { recursive: true })
await mkdir(path.join(target, 'lang'), { recursive: true })
await cp('node_modules/tesseract.js/dist/worker.min.js', path.join(target, 'worker.min.js'))
for (const name of await readdir('node_modules/tesseract.js-core')) {
  if (name.endsWith('.wasm.js') && name.includes('lstm')) await cp(path.join('node_modules/tesseract.js-core', name), path.join(target, 'core', name))
}
for (const name of ['cmaps', 'standard_fonts', 'wasm']) await cp(path.join('node_modules/pdfjs-dist', name), path.join(target, 'pdf', name), { recursive: true })
const languages = ['bul', 'eng']
const expectedHashes = { bul: 'aebc9b0fcc8cfaf8a9f38a02bb7b85052bd850744696a2c11cf0081820e5b21e', eng: '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2' }
for (const lang of languages) {
  const destination = path.join(target, 'lang', `${lang}.traineddata`)
  const valid = existsSync(destination) && (await stat(destination)).size >= 100000 && createHash('sha256').update(await readFile(destination)).digest('hex') === expectedHashes[lang]
  if (!valid) {
    const response = await fetch(`https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/4.1.0/${lang}.traineddata`)
    if (!response.ok) throw new Error(`Language ${lang}: HTTP ${response.status}`)
    const data = Buffer.from(await response.arrayBuffer())
    if (data.length < 100000) throw new Error(`Invalid language asset: ${lang}`)
    if (createHash('sha256').update(data).digest('hex') !== expectedHashes[lang]) throw new Error(`Language checksum mismatch: ${lang}`)
    await writeFile(destination, data)
    console.log(`${lang}: ${data.length} bytes; SHA256 ${createHash('sha256').update(data).digest('hex')}`)
  }
}
for (const [packageName, name] of [['tesseract.js', 'tesseract.LICENSE'], ['tesseract.js-core', 'tesseract-core.LICENSE'], ['pdfjs-dist', 'pdfjs.LICENSE']]) {
  const license = existsSync(`node_modules/${packageName}/LICENSE`) ? 'LICENSE' : 'LICENSE.md'
  await cp(`node_modules/${packageName}/${license}`, path.join(target, name))
}
if (!existsSync(path.join(target, 'tessdata.LICENSE'))) {
  const response = await fetch('https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/4.1.0/LICENSE')
  if (!response.ok) throw new Error('Cannot fetch tessdata license')
  await writeFile(path.join(target, 'tessdata.LICENSE'), await response.text())
}
await writeFile(path.join(target, 'manifest.json'), JSON.stringify({ languages, model: 'tessdata_fast/4.1.0', checksums: expectedHashes }, null, 2))
console.log('Offline document reader assets ready.')
