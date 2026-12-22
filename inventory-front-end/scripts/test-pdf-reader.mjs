import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { parseInvoice } from '../src/Page/Bar/invoices.ts'

function textPDF(lines) {
  const stream = 'BT /F1 12 Tf 50 790 Td ' + lines.map((line, i) => (i ? '0 -20 Td ' : '') + '(' + line + ') Tj').join('\n') + ' ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ]
  let body = '%PDF-1.4\n'; const offsets = [0]
  objects.forEach((o, n) => { offsets.push(Buffer.byteLength(body)); body += `${n + 1} 0 obj\n${o}\nendobj\n` })
  const xref = Buffer.byteLength(body)
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('') + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return new Uint8Array(Buffer.from(body))
}
test('real PDF.js extracts a digital invoice locally without OCR or network', async () => {
  const task = getDocument({ data: textPDF(['Invoice No 00042', 'Supplier: Example Ltd', 'Date: 2026-08-21', 'Clear glass 2 pcs 10.00 20.00', 'Subtotal: 20.00', 'VAT: 4.00', 'Total due: 24.00 EUR']), useSystemFonts: true })
  try {
    const doc = await task.promise
    const page = await doc.getPage(1)
    const content = await page.getTextContent()
    const rows = new Map()
    for (const item of content.items) if ('str' in item) { const y = Math.round(item.transform[5] / 3) * 3; const row = rows.get(y) || []; row.push({ x: item.transform[4], value: item.str }); rows.set(y, row) }
    const text = [...rows.entries()].sort((a, b) => b[0] - a[0]).map(([, row]) => row.sort((a, b) => a.x - b.x).map(i => i.value).join('  ')).join('\n')
    const invoice = parseInvoice(text)
    assert.equal(invoice.number, '00042')
    assert.equal(invoice.supplier, 'Example Ltd')
    assert.equal(invoice.date, '2026-08-21')
    assert.equal(invoice.total, 24)
    assert.equal(invoice.tax, 4)
    assert.equal(invoice.lines.length, 1)
    assert.equal(invoice.lines[0].quantity, 2)
  } finally { await task.destroy() }
})
