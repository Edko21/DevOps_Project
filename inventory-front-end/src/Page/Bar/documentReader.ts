import { createWorker, OEM, PSM } from 'tesseract.js'
import type { Worker } from 'tesseract.js'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { cleanScan, ocrRows } from './ocrLayout'

GlobalWorkerOptions.workerSrc = pdfWorker
type Progress = (message: string) => void
function cancelled(signal: AbortSignal) { if (signal.aborted) throw new DOMException('Отказано', 'AbortError') }
const MAX_SIZE = 20 * 1024 * 1024
const statuses: Record<string, string> = { 'loading tesseract core': 'Зареждане на разпознаването', 'loading language traineddata': 'Зареждане на български и английски', 'initializing tesseract': 'Подготовка на разпознаването', 'recognizing text': 'Разчитане на текста' }

export async function readDocument(file: File, progress: Progress, signal: AbortSignal): Promise<{ text: string; hash: string; confidence: number | null }> {
  if (file.size > MAX_SIZE) throw new Error('Документът трябва да е до 20 MB.')
  const data = new Uint8Array(await file.arrayBuffer()); cancelled(signal)
  const hashBytes = await crypto.subtle.digest('SHA-256', data)
  const hash = Array.from(new Uint8Array(hashBytes), b => b.toString(16).padStart(2, '0')).join('')
  let worker: Worker | null = null
  let confidenceSum = 0, recognized = 0
  const abort = () => { void worker?.terminate() }
  signal.addEventListener('abort', abort, { once: true })
  async function ocr(canvas: HTMLCanvasElement) {
    cancelled(signal)
    if (!worker) {
      worker = await createWorker(['bul', 'eng'], OEM.LSTM_ONLY, { workerPath: '/document-reader/worker.min.js', corePath: '/document-reader/core', langPath: '/document-reader/lang', gzip: false, workerBlobURL: false, cacheMethod: 'none', errorHandler: () => {}, logger: m => { if (!signal.aborted) progress(`${statuses[m.status] || 'Подготовка'} · ${Math.round(m.progress * 100)}%`) } })
      cancelled(signal)
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, preserve_interword_spaces: '1' })
    }
    cleanScan(canvas.getContext('2d', { willReadFrequently: true })!, canvas.width, canvas.height)
    const result = await worker.recognize(canvas, {}, { text: true, tsv: true }); cancelled(signal)
    confidenceSum += result.data.confidence; recognized++
    return ocrRows(result.data.tsv, result.data.text)
  }
  try {
    let text = ''
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      if (new TextDecoder().decode(data.slice(0, 5)) !== '%PDF-') throw new Error('Файлът не е валиден PDF.')
      progress('Отваряне на PDF…')
      const task = getDocument({ data, cMapUrl: '/document-reader/pdf/cmaps/', cMapPacked: true, standardFontDataUrl: '/document-reader/pdf/standard_fonts/', wasmUrl: '/document-reader/pdf/wasm/', isImageDecoderSupported: false })
      const abortPdf = () => { void task.destroy() }; signal.addEventListener('abort', abortPdf, { once: true })
      try {
        const doc = await task.promise; cancelled(signal)
        if (doc.numPages > 15) throw new Error('Поддържат се документи до 15 страници. Разделете по-големия PDF.')
        for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
          cancelled(signal); progress(`Страница ${pageNumber} от ${doc.numPages}`)
          const page = await doc.getPage(pageNumber), content = await page.getTextContent()
          const rows = new Map<number, { x: number; value: string }[]>()
          for (const item of content.items) if ('str' in item) { const y = Math.round(item.transform[5] / 3) * 3; const row = rows.get(y) || []; row.push({ x: item.transform[4], value: item.str }); rows.set(y, row) }
          let pageText = [...rows.entries()].sort((a, b) => b[0] - a[0]).map(([, row]) => row.sort((a, b) => a.x - b.x).map(i => i.value).join('  ')).join('\n')
          if ((pageText.match(/[\p{L}\p{N}]/gu) || []).length < 40) {
            const original = page.getViewport({ scale: 1 }), scale = Math.min(3, 2600 / Math.max(original.width, original.height))
            const viewport = page.getViewport({ scale }), canvas = document.createElement('canvas')
            canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height)
            const render = page.render({ canvas, viewport }); const abortRender = () => render.cancel(); signal.addEventListener('abort', abortRender, { once: true })
            try { await render.promise; pageText = await ocr(canvas) } finally { signal.removeEventListener('abort', abortRender); canvas.width = canvas.height = 0 }
          }
          text += pageText + '\n'; page.cleanup()
        }
      } finally { signal.removeEventListener('abort', abortPdf); await task.destroy() }
    } else {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Изберете PDF, JPG, PNG или WebP.')
      const bitmap = await createImageBitmap(file)
      try {
        if (bitmap.width * bitmap.height > 40000000) throw new Error('Снимката е твърде голяма. Използвайте изображение до 40 мегапиксела.')
        const canvas = document.createElement('canvas'), scale = Math.min(3, 2400 / bitmap.width)
        canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale)
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        // Remove phone/browser chrome when a large light document band is visible.
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
        let start = 0, current = 0, bestStart = 0, bestLength = 0, darkRun = 0
        for (let y = 0; y < canvas.height; y++) {
          let light = 0, sampled = 0
          for (let x = 0; x < canvas.width; x += 8) { const i = (y * canvas.width + x) * 4; if (pixels[i] > 205 && pixels[i + 1] > 205 && pixels[i + 2] > 205) light++; sampled++ }
          if (light / sampled > 0.68) {
            if (!current) start = y
            current++; darkRun = 0
            if (current > bestLength) { bestStart = start; bestLength = current }
          } else if (current && darkRun < 18) { darkRun++; current++ } else { current = 0; darkRun = 0 }
        }
        let target = canvas
        if (bestLength > canvas.height * 0.2 && bestLength < canvas.height * 0.85) {
          const crop = document.createElement('canvas'); crop.width = canvas.width; crop.height = bestLength; crop.getContext('2d')!.drawImage(canvas, 0, bestStart, canvas.width, bestLength, 0, 0, canvas.width, bestLength); target = crop
        }
        text = await ocr(target); target.width = target.height = 0; canvas.width = canvas.height = 0
      } finally { bitmap.close() }
    }
    cancelled(signal)
    if (!text.trim()) throw new Error('Не е открит четим текст. Използвайте по-ясна снимка или оригиналния PDF.')
    if (text.length > 200000) throw new Error('Разчетеният текст е твърде голям. Разделете документа.')
    return { text, hash, confidence: recognized ? confidenceSum / recognized : null }
  } catch (error) {
    if (signal.aborted) throw new DOMException('Отказано', 'AbortError')
    if (error instanceof Error && error.name === 'PasswordException') throw new Error('PDF е защитен с парола. Използвайте отключено копие.')
    throw error
  } finally { signal.removeEventListener('abort', abort); await (worker as Worker | null)?.terminate() }
}
