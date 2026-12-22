export function cleanScan(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const image = ctx.getImageData(0, 0, width, height), pixels = image.data
  const horizontal: number[] = [], vertical: number[] = []
  const dark = (i: number) => pixels[i] + pixels[i + 1] + pixels[i + 2] < 450
  for (let y = 0; y < height; y++) { let count = 0; for (let x = 0; x < width; x++) if (dark((y * width + x) * 4)) count++; if (count > width * 0.65) horizontal.push(y) }
  for (let x = 0; x < width; x++) { let run = 0, max = 0; for (let y = 0; y < height; y++) { run = dark((y * width + x) * 4) ? run + 1 : 0; max = Math.max(max, run) }; if (max > Math.max(150, height * 0.1)) vertical.push(x) }
  for (const y of horizontal) for (let x = 0; x < width; x++) { const i = (y * width + x) * 4; pixels[i] = pixels[i + 1] = pixels[i + 2] = 255 }
  for (const x of vertical) for (let y = 0; y < height; y++) { const i = (y * width + x) * 4; pixels[i] = pixels[i + 1] = pixels[i + 2] = 255 }
  ctx.putImageData(image, 0, 0)
}
export function ocrRows(tsv: string | null, fallback: string) {
  if (!tsv) return fallback
  const words = tsv.split('\n').slice(1).map(row => row.split('\t')).filter(c => c[0] === '5' && c[11]?.trim()).map(c => ({ x: Number(c[6]), y: Number(c[7]), h: Number(c[9]), text: c.slice(11).join('\t').trim() })).filter(w => Number.isFinite(w.x + w.y + w.h))
  if (!words.length) return fallback
  words.sort((a, b) => a.y + a.h / 2 - b.y - b.h / 2)
  const rows: { y: number; h: number; words: typeof words }[] = []
  for (const word of words) {
    const center = word.y + word.h / 2
    const previous = rows.at(-1)
    if (previous && Math.abs(previous.y - center) <= Math.max(previous.h, word.h) * 0.5) previous.words.push(word)
    else rows.push({ y: center, h: word.h, words: [word] })
  }
  const text = rows.map(row => row.words.sort((a, b) => a.x - b.x).map(w => w.text).join('  ')).join('\n')
  const supplierLabel = words.find(w => /^достав/i.test(w.text))
  if (supplierLabel) {
    const supplierRow = rows.find(row => row.y > supplierLabel.y + supplierLabel.h && row.words.some(w => w.x >= supplierLabel.x - 25))
    if (supplierRow) return 'Доставчик: ' + supplierRow.words.filter(w => w.x >= supplierLabel.x - 25).map(w => w.text).join(' ') + '\n' + text
  }
  return text
}
