import type { Material } from './inventory'

export type InvoiceLine = { description: string; quantity: number; unit: string; unitPrice: number | null; lineTotal: number | null; materialId: string; stockSheets: number }
export type InvoiceDraft = { supplier: string; supplierTaxId: string; number: string; date: string; currency: 'BGN' | 'EUR'; subtotal: number | null; tax: number | null; total: number | null; sourceName: string; sourceHash: string; text: string; lines: InvoiceLine[] }
export type Invoice = Omit<InvoiceDraft, 'total'> & { total: number; id: string; created: string; movementIds: string[] }
const clean = (value: string) => value.replace(/\u00a0/g, ' ').trim()
export function decimal(value: string): number | null {
  let s = clean(value).replace(/\s/g, '').replace(/(?:лв\.?|BGN|EUR|€)$/i, '')
  if (!/^\d+(?:[.,]\d+)*$/.test(s)) return null
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replaceAll('.', '').replace(',', '.')
    else s = s.replaceAll(',', '')
  } else if (s.includes(',')) s = s.replace(',', '.')
  const n = Number(s); return Number.isFinite(n) && n >= 0 ? n : null
}
export function documentDate(value: string) {
  const iso = value.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1]
  if (iso) { const d = new Date(iso + 'T00:00:00Z'); if (Number.isFinite(d.getTime()) && d.toISOString().startsWith(iso)) return iso }
  const match = value.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/)
  if (!match) return ''
  const result = `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`
  const d = new Date(result + 'T00:00:00Z')
  return Number.isFinite(d.getTime()) && d.toISOString().startsWith(result) ? result : ''
}
const normalized = (s: string) => s.toLocaleLowerCase('bg').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
function matchMaterial(description: string, materials: Material[]) {
  const words = normalized(description)
  return materials.filter(m => m.active && normalized(m.name).length >= 4 && words.includes(normalized(m.name))).sort((a, b) => b.name.length - a.name.length)[0]?.id || ''
}
export function parseInvoice(text: string, materials: Material[] = []): InvoiceDraft {
  const rows = text.replace(/\r/g, '').split('\n').map(clean).filter(Boolean)
  const number = text.match(/(?:фактура|invoice|разписка)[^\n]{0,40}?(?:№|No\.?|номер|#)\s*[:.]?\s*([\w/-]+)/iu)?.[1]
    || text.match(/(?:№|\bNo\.?|номер|Ме|Не)\s*[:.]?\s*(\d[\w/-]*)/iu)?.[1] || ''
  const supplierIndex = rows.findIndex(r => /доставчик|supplier|seller/i.test(r))
  let supplier = supplierIndex >= 0 ? rows[supplierIndex].replace(/^.*?(?:доставчик|supplier|seller)\s*[:-]?\s*/i, '') : ''
  if (!supplier && supplierIndex >= 0) supplier = rows[supplierIndex + 1] || ''
  supplier = supplier.replace(/\s+(?:получател|recipient|buyer).*$/i, '').replace(/^\d{1,6}\s+(?=\p{L})/u, '')
  const supplierTaxId = text.match(/(?:ЕИК|БУЛСТАТ|VAT\s*(?:ID|No)|идент\.?\s*номер)\s*[:.]?\s*((?:BG)?\d{9,13})/i)?.[1] || ''
  const currency = /\bEUR\b|€/i.test(text) ? 'EUR' : 'BGN'
  const valuesOn = (line: string) => (line.match(/\d+(?:[.,]\d+)?/g) || []).map(decimal).filter((n): n is number => n !== null)
  function afterLabel(pattern: RegExp): number | null {
    for (let i = rows.length - 1; i >= 0; i--) {
      if (!pattern.test(rows[i])) continue
      const withoutLabel = rows[i].replace(pattern, '')
      const numbers = valuesOn(withoutLabel)
      if (numbers.length === 1 && !withoutLabel.includes('%')) return numbers[0]
      const amounts = withoutLabel.match(/\d+[.,]\d{2,4}/g)?.map(decimal).filter((n): n is number => n !== null) || []
      if (amounts.length) return amounts.at(-1)!
      if (i + 1 < rows.length) { const next = valuesOn(rows[i + 1]); if (next.length === 1) return next[0] }
    }
    return null
  }
  let subtotal = afterLabel(/данъчна основа|основа за ддс|subtotal|net total/i)
  let tax = afterLabel(/(?:начислен\s+)?ддс(?:\s*20\s*%)?|VAT(?:\s*20\s*%)?/i)
  let total = afterLabel(/за плащане|общо с ддс|сума с ддс|обща сума|grand total|total due|amount due/i)
  // A Bulgarian goods receipt commonly puts Net / VAT / Gross in one summary row.
  const summary = rows.findLastIndex(r => /без\s*ддс|данъчна основа/i.test(r) && /(?:с\s*ддс|общо)/i.test(r))
  if (summary >= 0) for (const r of rows.slice(summary + 1, summary + 4)) {
    const amounts = r.match(/\d+[.,]\d{2,4}/g)?.map(decimal).filter((n): n is number => n !== null) || []
    if (amounts.length >= 3) { [subtotal, tax, total] = amounts.slice(-3).map(n => Math.round(n * 100) / 100); break }
  }
  const lines: InvoiceLine[] = []
  for (const row of rows) {
    if (/^(?:общо|total|стойност|без ддс|с ддс|ддс|VAT|данъчна)/i.test(row)) continue
    const unitMatch = row.match(/(?:\s|(?<=\d))(бр\.?|листа?|лист|м2|м²|m2|m²|pcs?|sheets?|kg|кг)(?=\s|$)/i)
    if (!unitMatch || unitMatch.index === undefined) continue
    const head = row.slice(0, unitMatch.index).trim()
    const tailNumbers = valuesOn(row.slice(unitMatch.index + unitMatch[0].length))
    const headQty = head.match(/[\s|](\d+(?:[.,]\d+)?)$/)
    const quantity = headQty ? decimal(headQty[1]) : tailNumbers.shift()
    const description = (headQty ? head.slice(0, headQty.index) : head).replace(/^\d+[.)]?\s+/, '').trim()
    if (!description || !quantity || !/\p{L}/u.test(description)) continue
    const unitPrice = tailNumbers.length >= 2 ? Math.round(tailNumbers[0] * 10000) / 10000 : null
    const lineTotal = tailNumbers.length >= 2 ? Math.round(tailNumbers[1] * 100) / 100 : null
    lines.push({ description, quantity, unit: unitMatch[1], unitPrice, lineTotal, materialId: matchMaterial(description, materials), stockSheets: 0 })
  }
  // Some receipts use a multi-line summary header: quantity / Net / VAT / Gross.
  if (total === null || subtotal === null || tax === null) {
    for (const row of rows.slice(-10).reverse()) {
      const amounts = row.match(/\d+[.,]\d{2,4}/g)?.map(decimal).filter((n): n is number => n !== null) || []
      if (amounts.length === 3 && Math.abs(amounts[0] + amounts[1] - amounts[2]) <= 0.03) { [subtotal, tax, total] = amounts.map(n => Math.round(n * 100) / 100); break }
    }
  }
  return { supplier, supplierTaxId, number, date: documentDate(text), currency, subtotal, tax, total, sourceName: '', sourceHash: '', text, lines }
}
export function invoiceTotals(invoices: Invoice[]) {
  return ['BGN', 'EUR'].map(currency => {
    const selected = invoices.filter(i => i.currency === currency)
    return { currency, count: selected.length, taxKnownCount: selected.filter(i => i.tax !== null).length, total: selected.reduce((n, i) => n + Math.round(i.total * 100), 0) / 100, tax: selected.reduce((n, i) => n + Math.round((i.tax || 0) * 100), 0) / 100 }
  }).filter(group => group.count)
}
