import { readFileSync, writeFileSync } from 'node:fs'
import * as XLSX from 'xlsx'
import * as codepages from 'xlsx/dist/cpexcel.full.mjs'
import { clean, className, fold } from '../shared/text.js'
import { UserError } from './errors.js'

export interface ImportRow { schoolNo: string; name: string; className: string; duty: string }
/** Column indexes, or null where the list has no such column. */
export interface ColumnMap { schoolNo: number | null; name: number | null; surname: number | null; className: number | null; duty: number | null }
export interface ImportFile { rows: ImportRow[]; columns: string[]; sample: string[][]; map: ColumnMap }

type Sheet = string[][]

// Old .xls files carry their own (Turkish) code page.
XLSX.set_cptable(codepages)

const HEADERS: Record<keyof ColumnMap, string[]> = {
  schoolNo: ['okulno', 'ogrencino', 'okulnumarasi', 'ogrencinumarasi', 'numara', 'numarasi', 'no'],
  name: ['adsoyad', 'adisoyadi', 'adsoyadi', 'adivesoyadi', 'ogrenciadsoyad', 'ogrencininadisoyadi', 'ogrenciadisoyadi', 'isim', 'adi', 'ad'],
  surname: ['soyadi', 'soyad'],
  className: ['sinif', 'sinifi', 'sube', 'subesi', 'sinifsube', 'sinifisubesi', 'sinifisube'],
  duty: ['gorev', 'gorevi', 'unvan', 'unvani', 'brans', 'bransi'],
}

export const headerKey = (cell: string): string => fold(cell).replace(/[^a-z0-9]/g, '')

/** CSV from a Turkish Windows is either UTF-8 or windows-1254. */
function decodeText(data: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return new TextDecoder('windows-1254').decode(data)
  }
}

/** The sheet of our own templates that explains the columns; it is never read as data. */
const HELP_SHEET = 'Açıklama'

/** With `blank` the empty rows stay, so a row's place is its line in the file. */
export function readSheets(path: string, blank = false): { name: string; rows: Sheet; first: number }[] {
  try {
    const book = /\.(csv|txt)$/i.test(path)
      ? XLSX.read(decodeText(readFileSync(path)), { type: 'string', dense: true, raw: true })
      : XLSX.read(readFileSync(path), { dense: true })
    return book.SheetNames.filter(name => name !== HELP_SHEET).map(name => {
      const sheet = book.Sheets[name]!
      const read = (raw: boolean): unknown[][] => XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw, defval: '', blankrows: blank })
      const values = read(true)
      return {
        name,
        first: XLSX.utils.decode_range(sheet['!ref'] ?? 'A1').s.r + 1,
        // Excel shows a barcode kept as a number as 9.78605E+12; its digits are in the value.
        rows: read(false).map((row, at) => Array.from(row, (cell, index) => {
          const value = values[at]?.[index]
          return typeof value === 'number' && value >= 1e10 && Number.isSafeInteger(value) ? String(value) : clean(cell)
        })),
      }
    })
  } catch {
    throw new UserError('Dosya okunamadı. Excel (.xlsx, .xls) ya da CSV dosyası seçin.')
  }
}

function headerOf(row: string[], needsNumber: boolean): ColumnMap | null {
  const keys = row.map(headerKey)
  const find = (field: keyof ColumnMap): number | null => {
    for (const header of HEADERS[field]) if (keys.includes(header)) return keys.indexOf(header)
    return null
  }
  const map: ColumnMap = { schoolNo: find('schoolNo'), name: find('name'), surname: find('surname'), className: find('className'), duty: find('duty') }
  return map.name !== null && (!needsNumber || map.schoolNo !== null) ? map : null
}

/**
 * Reads a student or staff list. A plain table has one header row; e-Okul's class lists repeat a title
 * ("9. Sınıf / A Şubesi") and the header for each class, sometimes on sheets of their own.
 */
export function readList(path: string, type: 'student' | 'staff', chosen?: ColumnMap): ImportFile {
  const needsNumber = type === 'student'
  const rows: ImportRow[] = []
  let first: { map: ColumnMap; columns: string[]; sheet: Sheet; at: number } | null = null
  const sheets = readSheets(path).map(sheet => sheet.rows).filter(rows => rows.length > 0)
  if (sheets.length === 0) throw new UserError('Dosyada dolu bir sayfa yok.')

  for (const sheet of sheets) {
    let map: ColumnMap | null = chosen ?? null
    let title = ''
    sheet.forEach((row, at) => {
      const header = headerOf(row, needsNumber)
      if (header) {
        map = chosen ?? header
        first ??= { map, columns: row, sheet, at }
        return
      }
      const heading = row.map(cell => cell.match(/\d{1,2}\s*\.?\s*s[ıi]n[ıi]f.*şube/iu) ? className(cell) : '').find(cell => /^\d+\/\p{L}$/u.test(cell))
      if (heading) {
        title = heading
        return
      }
      if (!map) return
      const cell = (index: number | null): string => (index === null ? '' : row[index] ?? '')
      const name = clean(`${cell(map.name)} ${cell(map.surname)}`)
      const schoolNo = cell(map.schoolNo).replace(/\.0+$/, '')
      if (!/\p{L}{2}/u.test(name) || (needsNumber && !/^\d+$/.test(schoolNo))) return
      rows.push({ schoolNo: needsNumber ? schoolNo : '', name, className: needsNumber ? className(cell(map.className)) || title : '', duty: needsNumber ? '' : cell(map.duty) })
    })
  }
  const shown = first ?? { map: chosen ?? { schoolNo: null, name: null, surname: null, className: null, duty: null }, columns: sheets[0]![0]!, sheet: sheets[0]!, at: -1 }
  const sample = shown.sheet.slice(shown.at + 1, shown.at + 7)
  const width = Math.max(shown.columns.length, ...sample.map(row => row.length))
  return {
    rows,
    map: shown.map,
    columns: Array.from({ length: width }, (_, index) => shown.at >= 0 && shown.columns[index] ? shown.columns[index] : `Sütun ${XLSX.utils.encode_col(index)}`),
    sample,
  }
}

export interface Table { title: string; columns: string[]; rows: (string | number)[][] }

export function writeTable(path: string, table: Table): void {
  const sheet = XLSX.utils.aoa_to_sheet([table.columns, ...table.rows])
  sheet['!cols'] = table.columns.map((column, index) => ({
    wch: Math.min(50, Math.max(column.length, ...table.rows.slice(0, 500).map(row => String(row[index] ?? '').length)) + 2),
  }))
  sheet['!autofilter'] = { ref: sheet['!ref']! }
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, table.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Liste')
  writeFileSync(path, XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer)
}

export interface TemplateColumn { title: string; about: string; examples: string[]; width?: number }

/** An empty list to fill in, and a second sheet that explains its columns with a few example rows. */
export function writeTemplate(path: string, title: string, columns: TemplateColumn[]): void {
  const names = columns.map(column => column.title)
  const sheet = XLSX.utils.aoa_to_sheet([names])
  sheet['!cols'] = columns.map(column => ({ wch: column.width ?? 16 }))
  // Cells kept as text, so Excel leaves long barcodes and leading zeros alone.
  const lines = 5000
  for (let row = 1; row <= lines; row++) for (let column = 0; column < columns.length; column++) sheet[XLSX.utils.encode_cell({ r: row, c: column })] = { t: 's', v: '', z: '@' }
  sheet['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: lines, c: columns.length - 1 } })
  const help = XLSX.utils.aoa_to_sheet([
    ['Sütun', 'Ne yazılır?'], ...columns.map(column => [column.title, column.about]),
    [], ['Yıldızlı sütunlar zorunlu, ötekiler boş bırakılabilir. Bu sayfa okunmaz.'],
    [], ['Örnek:'], names, ...columns[0]!.examples.map((_, index) => columns.map(column => column.examples[index] ?? '')),
  ])
  help['!cols'] = [{ wch: 26 }, { wch: 70 }, ...columns.slice(2).map(() => ({ wch: 16 }))]
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, title)
  XLSX.utils.book_append_sheet(book, help, HELP_SHEET)
  writeFileSync(path, XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer)
}

export const MEMBER_TEMPLATES: Record<'student' | 'staff', TemplateColumn[]> = {
  student: [
    { title: 'Okul no *', about: 'Öğrencinin okul numarası.', examples: ['125', '126'] },
    { title: 'Ad soyad *', about: 'Ad ve soyad birlikte.', examples: ['Ayşe Yılmaz', 'Mehmet Kaya'], width: 32 },
    { title: 'Sınıf', about: '9/A gibi.', examples: ['9/A', '10/B'] },
  ],
  staff: [
    { title: 'Ad soyad *', about: 'Ad ve soyad birlikte.', examples: ['Elif Demir', 'Hasan Çelik'], width: 32 },
    { title: 'Görevi', about: 'Branş ya da görev.', examples: ['Matematik öğretmeni', 'Memur'], width: 28 },
  ],
}
