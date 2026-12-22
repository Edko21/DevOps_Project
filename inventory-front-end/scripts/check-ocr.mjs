import { createWorker, OEM, PSM } from 'tesseract.js'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { parseInvoice } from '../src/Page/Bar/invoices.ts'
import { cleanScan, ocrRows } from '../src/Page/Bar/ocrLayout.ts'

const source = process.argv[2]
const image = await loadImage(await readFile(source))
const canvas = createCanvas(Math.round(image.width * 3), Math.round(image.height * 3)), ctx = canvas.getContext('2d')
ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
let start = 0, current = 0, bestStart = 0, bestLength = 0, darkRun = 0
for (let y = 0; y < canvas.height; y++) {
  let light = 0, sampled = 0
  for (let x = 0; x < canvas.width; x += 8) { const i = (y * canvas.width + x) * 4; if (pixels[i] > 205 && pixels[i + 1] > 205 && pixels[i + 2] > 205) light++; sampled++ }
  if (light / sampled > 0.68) { if (!current) start = y; current++; darkRun = 0; if (current > bestLength) { bestStart = start; bestLength = current } }
  else if (current && darkRun < 18) { darkRun++; current++ } else { current = 0; darkRun = 0 }
}
let target = canvas
if (bestLength > canvas.height * 0.2 && bestLength < canvas.height * 0.85) { target = createCanvas(canvas.width, bestLength); target.getContext('2d').drawImage(canvas, 0, bestStart, canvas.width, bestLength, 0, 0, canvas.width, bestLength) }
const worker = await createWorker(['bul', 'eng'], OEM.LSTM_ONLY, { langPath: path.resolve('public/document-reader/lang'), gzip: false, cacheMethod: 'none' })
try {
  cleanScan(target.getContext('2d'), target.width, target.height)
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, preserve_interword_spaces: '1' })
  const { data } = await worker.recognize(target.toBuffer('image/png'), {}, { text: true, tsv: true })
  const text = ocrRows(data.tsv, data.text)
  const parsed = parseInvoice(text)
  await mkdir('tmp/ocr', { recursive: true })
  await writeFile('tmp/ocr/reference-text.txt', text)
  console.log(JSON.stringify({ confidence: data.confidence, crop: { width: target.width, height: target.height }, number: parsed.number, date: parsed.date, supplier: parsed.supplier, currency: parsed.currency, subtotal: parsed.subtotal, tax: parsed.tax, total: parsed.total, lines: parsed.lines.length }, null, 2))
} finally { await worker.terminate() }
