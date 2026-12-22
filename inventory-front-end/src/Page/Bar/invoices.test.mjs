import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decimal, documentDate, invoiceTotals, parseInvoice } from './invoices.ts'
import { ocrRows } from './ocrLayout.ts'

test('Bulgarian goods receipt extracts number, supplier, columns and rounded summary', () => {
  const receipt = `СТОКОВА РАЗПИСКА № 0001000605 / 21.08.2026 г.
Доставчик: 3132 АВРИ ДИЗАЙН - ЕООД
111700 РЕВИЗИОНЕН ОТВОР 2.2.1 20/30 2 БР 22.5700 45.14 27.0840 EUR 694
104623 РЕВИЗИОНЕН ОТВОР ГК 25x25 С МЕХАНИЗЪМ 4БР 18.8100 75.24 22.5720 EUR
Общо кол. Без ДДС ДДС С ДДС Вал.
32 743.42 148.68 892.11 EUR`
  const parsed = parseInvoice(receipt)
  assert.equal(parsed.number, '0001000605')
  assert.equal(parsed.date, '2026-08-21')
  assert.equal(parsed.supplier, 'АВРИ ДИЗАЙН - ЕООД')
  assert.equal(parsed.currency, 'EUR')
  assert.deepEqual([parsed.subtotal, parsed.tax, parsed.total], [743.42, 148.68, 892.11])
  assert.equal(parsed.lines.length, 2)
  assert.deepEqual(parsed.lines.map(l => [l.quantity, l.unitPrice, l.lineTotal]), [[2, 22.57, 45.14], [4, 18.81, 75.24]])
  assert.ok(parsed.lines.every(l => l.stockSheets === 0), 'Document quantities must not silently become warehouse sheets')
})
test('decimal area quantities preserve units and only suggest matching materials', () => {
  const parsed = parseInvoice('Фактура № 44\nДоставчик: Фирма\nСтъкло 2,5 м2 10,2500 25,63\nЗа плащане: 30,76 EUR', [{ id: 'MAT-0001', name: 'Стъкло', active: true }])
  assert.equal(parsed.lines[0].quantity, 2.5)
  assert.equal(parsed.lines[0].unit, 'м2')
  assert.equal(parsed.lines[0].materialId, 'MAT-0001')
  assert.equal(parsed.lines[0].stockSheets, 0)
  assert.equal(parsed.total, 30.76)
})
test('local number formats and dates reject malformed values', () => {
  assert.equal(decimal('1 234,56'), 1234.56)
  assert.equal(decimal('1.234,56'), 1234.56)
  assert.equal(decimal('1,234.56'), 1234.56)
  assert.equal(decimal('22.5700'), 22.57)
  assert.equal(decimal('abc'), null)
  assert.equal(documentDate('31.02.2026'), '')
  assert.equal(documentDate('2026-08-21'), '2026-08-21')
})
test('partial OCR leaves unknown values empty rather than inventing totals', () => {
  const parsed = parseInvoice('Доставчик: Пример\nДДС | 14868 | 892 | 8\nНе 00012345 / 21.08.2026')
  assert.equal(parsed.number, '00012345')
  assert.equal(parsed.total, null)
  assert.equal(parsed.tax, null)
  assert.equal(parsed.lines.length, 0)
})
test('financial analysis separates currencies and unknown VAT', () => {
  const totals = invoiceTotals([{ currency: 'EUR', total: 0.1, tax: 0.02 }, { currency: 'EUR', total: 0.2, tax: null }, { currency: 'BGN', total: 10, tax: 2 }])
  const euros = totals.find(t => t.currency === 'EUR')
  assert.equal(euros.total, 0.3)
  assert.equal(euros.taxKnownCount, 1)
  assert.equal(totals.find(t => t.currency === 'BGN').total, 10)
})
test('OCR word coordinates reconstruct table rows instead of vertical columns', () => {
  const tsv = 'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n' +
    ['5\t1\t1\t1\t1\t1\t10\t10\t100\t12\t90\tМатериал', '5\t1\t2\t1\t1\t1\t200\t11\t20\t12\t90\t2', '5\t1\t2\t1\t2\t1\t240\t10\t20\t12\t90\tБР'].join('\n')
  assert.equal(ocrRows(tsv, ''), 'Материал  2  БР')
})
