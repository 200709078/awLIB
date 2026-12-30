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

const headerKey = (cell: string): string => fold(cell).replace(/[^a-z0-9]/g, '')

/** CSV from a Turkish Windows is either UTF-8 or windows-1254. */
function decodeText(data: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return new TextDecoder('windows-1254').decode(data)
  }
}

function readSheets(path: string): Sheet[] {
  try {
    const book = /\.(csv|txt)$/i.test(path)
      ? XLSX.read(decodeText(readFileSync(path)), { type: 'string', dense: true, raw: true })
      : XLSX.read(readFileSync(path), { dense: true })
    return book.SheetNames
      .map(name => XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name]!, { header: 1, raw: false, defval: '', blankrows: false }))
      .map(rows => rows.map(row => Array.from(row, clean)))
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
  const sheets = readSheets(path).filter(sheet => sheet.length > 0)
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
