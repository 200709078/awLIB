import { deweyNumber } from '../shared/dewey.js'
import { barcodeKey, fold, isbn13 } from '../shared/text.js'
import { placeLabel, type Books } from './books.js'
import { UserError } from './errors.js'
import { headerKey, readSheets, type TemplateColumn } from './excel.js'
import type { Store } from './store.js'

/** Excel'den kitap alma: reads a list, shows what would happen, then adds the books. */
export type BookField = 'title' | 'author' | 'barcode' | 'isbn' | 'publisher' | 'year' | 'dewey' | 'cabinet' | 'shelf' | 'copies' | 'origin' | 'inventory' | 'note'
/** Column indexes, or null where the list has no such column. */
export type BookMap = Record<BookField, number | null>
export interface BookRow { line: number; sheet: string; cells: string[]; values: Record<BookField, string> }
export interface BookFile { rows: BookRow[]; columns: string[]; sample: string[][]; map: BookMap }

interface Place { cabinet: string; shelf: string }
interface NewCopy { barcode: string; origin: string; place: Place | null; inventory: string }
/** One book and its copies in the list; `bookId` when the library has it already. */
interface Group {
  bookId: number | null
  title: string; author: string; publisher: string; year: string; isbn: string; dewey: string
  /** The ISBN came from a column of its own, not from the barcode: another one means another edition. */
  ownIsbn: boolean
  mixed: string[]
  notes: string[]
  copies: NewCopy[]
}
interface Remark { row: BookRow; text: string }
export interface BookPlan { groups: Group[]; problems: Remark[]; warnings: Remark[]; already: number; newShelves: Place[] }

const HEADERS: Record<BookField, string[]> = {
  title: ['kitapadi', 'kitabinadi', 'materyaladi', 'eseradi', 'eserinadi', 'yayinadi', 'kitap', 'eser', 'baslik', 'adi', 'ad', 'title'],
  author: ['yazar', 'yazari', 'yazaradi', 'yazarinadi', 'yazarlar', 'yazaradisoyadi', 'esersahibi', 'author'],
  barcode: ['barkod', 'barkodno', 'barkodnumarasi', 'barkodu', 'barcode'],
  isbn: ['isbn', 'isbnno', 'isbnnumarasi', 'isbn13'],
  publisher: ['yayinevi', 'yayinci', 'yayimci', 'yayinlayan', 'yayinevininadi', 'publisher'],
  year: ['basimyili', 'baskiyili', 'yayinyili', 'yayimyili', 'basimtarihi', 'yayintarihi', 'yil', 'yili'],
  dewey: ['dewey', 'deweyno', 'deweykodu', 'deweynumarasi', 'deweylisteden', 'siniflamano', 'siniflandirmano', 'konukodu'],
  cabinet: ['dolap', 'dolapno', 'dolapadi', 'dolapnumarasi', 'kitaplik', 'kitaplikno'],
  shelf: ['raf', 'rafno', 'rafadi', 'rafnumarasi', 'yeri', 'yer', 'konum', 'rafyeri'],
  copies: ['adet', 'adedi', 'kopyasayisi', 'nushasayisi', 'kitapsayisi', 'miktar'],
  origin: ['neredengeldi', 'geldigiyer'],
  inventory: ['demirbasno', 'demirbasnumarasi', 'demirbas', 'dno', 'kayitno'],
  note: ['not', 'notlar', 'aciklama', 'aciklamalar'],
}
const FIELDS = Object.keys(HEADERS) as BookField[]
const MOST_COPIES = 200

export const BOOK_TEMPLATE: TemplateColumn[] = [
  { title: 'Kitap adı *', about: 'Zorunlu tek sütun.', examples: ['Çalıkuşu', 'Çalıkuşu', 'Küçük Prens'], width: 40 },
  { title: 'Yazar', about: 'Aynı ad ve yazarla yazılan satırlar tek kitabın kopyaları sayılır.', examples: ['Reşat Nuri Güntekin', 'Reşat Nuri Güntekin', 'Antoine de Saint-Exupéry'], width: 28 },
  { title: 'Barkod', about: 'Kitabın üstündeki numara. Boş bırakılırsa program numara verir.', examples: ['10000123', '10000124', ''], width: 18 },
  { title: 'ISBN', about: 'Boşsa ve barkod 978 ya da 979 ile başlıyorsa barkoddan alınır.', examples: ['', '', '9789750719387'], width: 18 },
  { title: 'Yayınevi', about: 'İsteğe bağlı.', examples: ['İnkılâp', 'İnkılâp', 'Can'], width: 20 },
  { title: 'Basım yılı', about: 'İsteğe bağlı.', examples: ['2015', '2015', '2018'], width: 12 },
  { title: 'Dewey', about: '813 ya da 813.42 gibi.', examples: ['813', '813', '843'], width: 10 },
  { title: 'Dolap', about: 'Dolabın adı ya da numarası; raf ile birlikte yazılır. Programda yoksa onayınızla açılır.', examples: ['1', '1', '2'], width: 10 },
  { title: 'Raf', about: 'Rafın adı ya da numarası.', examples: ['3', '3', '1'], width: 10 },
  { title: 'Adet', about: 'Boşsa 1. Kopyaların barkodu ayrıysa her kopyayı kendi satırına yazın.', examples: ['', '', '4'], width: 8 },
  { title: 'Nereden geldi', about: 'Kitap okulunuzunsa boş bırakın; başka yerden geldiyse yerin adı.', examples: ['', '', ''], width: 20 },
  { title: 'Demirbaş no', about: 'İsteğe bağlı; kitabın notuna yazılır.', examples: ['451', '452', ''], width: 14 },
  { title: 'Not', about: 'İsteğe bağlı.', examples: ['', '', 'Bağış'], width: 30 },
]

function headerOf(row: string[]): BookMap | null {
  const keys = row.map(headerKey)
  const map = Object.fromEntries(FIELDS.map(field => [field, HEADERS[field].map(header => keys.indexOf(header)).find(index => index >= 0) ?? null])) as BookMap
  // A lone "Kitap" cell may be a title over the table.
  return map.title !== null && FIELDS.some(field => field !== 'title' && map[field] !== null) ? map : map.title !== null && row.filter(Boolean).length === 1 && keys[map.title] === 'kitapadi' ? map : null
}

export function readBooks(path: string, chosen?: BookMap): BookFile {
  const sheets = readSheets(path, true).filter(sheet => sheet.rows.some(row => row.some(Boolean)))
  if (sheets.length === 0) throw new UserError('Dosyada dolu bir sayfa yok.')
  const rows: BookRow[] = []
  let first: { map: BookMap; columns: string[]; rows: string[][] } | null = null
  for (const sheet of sheets) {
    let map: BookMap | null = null
    // Without a header that is known, the columns are chosen by hand and every row is data.
    const start = sheet.rows.findIndex(row => headerOf(row))
    if (start >= 0) map = headerOf(sheet.rows[start]!)
    first ??= start >= 0 ? { map: chosen ?? map!, columns: sheet.rows[start]!, rows: sheet.rows.slice(start + 1) } : null
    map = chosen ?? map
    if (!map) continue
    const reading = map
    sheet.rows.forEach((cells, at) => {
      if (at <= start || !cells.some(Boolean) || headerOf(cells)) return
      const values = Object.fromEntries(FIELDS.map(field => [field, reading[field] === null ? '' : cells[reading[field]] ?? ''])) as BookRow['values']
      if (FIELDS.some(field => values[field])) rows.push({ line: sheet.first + at, sheet: sheets.length > 1 ? sheet.name : '', cells, values })
    })
  }
  const empty = Object.fromEntries(FIELDS.map(field => [field, null])) as BookMap
  const shown = first ?? { map: chosen ?? empty, columns: [], rows: sheets[0]!.rows }
  const sample = shown.rows.filter(row => row.some(Boolean)).slice(0, 6)
  const width = Math.max(shown.columns.length, ...sample.map(row => row.length))
  return { rows, map: shown.map, sample, columns: Array.from({ length: width }, (_, index) => shown.columns[index] || `Sütun ${index + 1}`) }
}

const nameOf = (text: string, word: string): string => text.replace(new RegExp(`^${word}\\s*[:.]?\\s+`, 'iu'), '')

/** "Dolap 3 / Raf 2" or "A-3" in one cell stands for both. */
function placeOf(values: BookRow['values']): Place | null | 'half' {
  let cabinet = nameOf(values.cabinet, 'dolap')
  let shelf = nameOf(values.shelf, 'raf')
  const both = !cabinet && nameOf(shelf, 'dolap').match(/^(.+?)\s*[/-]\s*(?:raf\s+)?(.+)$/iu)
  if (both) [cabinet, shelf] = [both[1]!, both[2]!]
  if (!cabinet && !shelf) return null
  return cabinet && shelf ? { cabinet, shelf } : 'half'
}

const bookKey = (title: string, author: string): string => `${fold(title)}\n${fold(author)}`
const placeKey = (place: Place): string => `${fold(place.cabinet)}\n${fold(place.shelf)}`

export class BookList {
  readonly #store: Store
  readonly #books: Books

  constructor(store: Store, books: Books) {
    this.#store = store
    this.#books = books
  }

  /** What taking the rows would do; changes nothing. `origin` is for the rows that do not say where they came from. */
  plan(rows: BookRow[], origin = ''): BookPlan {
    const plan: BookPlan = { groups: [], problems: [], warnings: [], already: 0, newShelves: [] }
    const byKey = new Map<string, Group[]>()
    const byIsbn = new Map<string, Group>()
    const remember = (group: Group): void => {
      const key = bookKey(group.title, group.author)
      byKey.set(key, [...(byKey.get(key) ?? []), group])
      if (group.isbn && !byIsbn.has(group.isbn)) byIsbn.set(group.isbn, group)
    }
    for (const book of this.#store.all<{ id: number; title: string; author: string; isbn: string }>('SELECT id, title, author, isbn FROM books ORDER BY id')) {
      remember({ bookId: book.id, title: book.title, author: book.author, isbn: book.isbn, publisher: '', year: '', dewey: '', ownIsbn: false, mixed: [], notes: [], copies: [] })
    }
    const numberKey = (from: string, barcode: string): string => `${fold(from)}\n${barcodeKey(barcode)}`
    const present = new Map(this.#store.all<{ origin: string; barcode: string; title: string }>('SELECT c.origin, c.barcode, b.title FROM copies c JOIN books b ON b.id = c.book_id').map(row => [numberKey(row.origin, row.barcode), row.title]))
    const numbers = new Map<string, BookRow>()
    const shelves = new Map(this.#books.shelves().map(shelf => [placeKey(shelf), null as Place | null]))
    const used = new Set<Group>()

    for (const row of rows) {
      const { values } = row
      const problem = (text: string): void => void plan.problems.push({ row, text })
      const warn = (text: string): void => void plan.warnings.push({ row, text })
      if (!values.title) {
        problem('Kitap adı yok.')
        continue
      }
      const { barcode } = values
      const from = values.origin || origin
      if (/^\d([.,]\d+)?E\+\d+$/i.test(barcode) || /^\d{16,}$/.test(barcode)) {
        problem(`Barkod Excel'de bozulmuş (${barcode}). Sütunu "Metin" yapıp numarayı yeniden yazın.`)
        continue
      }
      if (barcode) {
        const key = numberKey(from, barcode)
        const known = present.get(key)
        if (known !== undefined) {
          if (fold(known) === fold(values.title)) plan.already++
          else problem(`${barcode} barkodu programda başka bir kitapta: ${known}.`)
          continue
        }
        const earlier = numbers.get(key)
        if (earlier) {
          problem(`${barcode} barkodu listede bir kez daha var: ${earlier.sheet ? `${earlier.sheet}, ` : ''}${earlier.line}. satır, ${earlier.values.title}.`)
          continue
        }
        numbers.set(key, row)
      }

      const written = isbn13(values.isbn)
      if (values.isbn && !written) warn(`ISBN geçerli değil (${values.isbn}), boş bırakılır.`)
      const isbn = written || (/^97[89]/.test(barcode) ? isbn13(barcode) : '')
      // Excel drops the zeros of 004 when the column is a number.
      const dewey = deweyNumber(values.dewey.replace(/^\d{1,2}(?=$|[.,]\d)/, part => part.padStart(3, '0')))
      if (dewey === null) warn(`Dewey numarası anlaşılmadı (${values.dewey}), boş bırakılır.`)
      let count = 1
      if (values.copies) {
        count = Number(values.copies.replace(/[.,]0+$/, ''))
        if (!Number.isInteger(count) || count < 1 || count > MOST_COPIES) {
          warn(`Adet anlaşılmadı (${values.copies}), 1 sayılır.`)
          count = 1
        }
      }
      let place = placeOf(values)
      if (place === 'half') {
        warn(`${values.cabinet ? 'Raf' : 'Dolap'} yazılmamış, kitabın yeri boş bırakılır.`)
        place = null
      }
      if (place) {
        const key = placeKey(place)
        if (!shelves.has(key)) {
          shelves.set(key, place)
          plan.newShelves.push(place)
        }
        place = shelves.get(key) ?? place
      }

      let group = written ? byIsbn.get(written) : undefined
      group ??= byKey.get(bookKey(values.title, values.author))?.find(item => !written || !item.isbn || !(item.ownIsbn || item.bookId !== null) || item.isbn === written)
      if (!group) {
        group = { bookId: null, title: values.title, author: values.author, publisher: '', year: '', isbn, dewey: '', ownIsbn: written !== '', mixed: [], notes: [], copies: [] }
        remember(group)
      }
      if (!used.has(group)) {
        used.add(group)
        plan.groups.push(group)
      }
      if (group.bookId === null) {
        if (isbn && (!group.isbn || (written && !group.ownIsbn))) {
          group.isbn = isbn
          group.ownIsbn = written !== ''
          if (!byIsbn.has(isbn)) byIsbn.set(isbn, group)
        }
        // One record cannot name two editions; what the copies disagree on stays empty.
        for (const [field, label] of [['publisher', 'yayınevi'], ['year', 'basım yılı']] as const) {
          if (!values[field] || group.mixed.includes(field)) continue
          if (group[field] && fold(group[field]) !== fold(values[field])) {
            warn(`Bu kitabın kopyalarında ${label} farklı (${group[field]}, ${values[field]}), boş bırakılır.`)
            group[field] = ''
            group.mixed.push(field)
          } else group[field] ||= values[field]
        }
        group.dewey ||= dewey ?? ''
      }
      if (values.note && !group.notes.includes(values.note)) group.notes.push(values.note)
      for (let index = 0; index < count; index++) group.copies.push({ barcode: index === 0 ? barcode : '', origin: from, place, inventory: index === 0 ? values.inventory : '' })
    }
    return plan
  }

  /** The plan as the page shows it. */
  view(rows: BookRow[], origin = '') {
    const { groups, problems, warnings, already, newShelves } = this.plan(rows, origin)
    const line = ({ title, author, copies }: Group): string => `${[title, author].filter(Boolean).join(' · ')}${copies.length > 1 ? ` (${copies.length} kopya)` : ''}`
    const remark = ({ row, text }: Remark): string => `${row.sheet ? `${row.sheet}, ` : ''}${row.line}. satır${row.values.title ? `, ${row.values.title}` : ''}: ${text}`
    const copies = groups.flatMap(group => group.copies)
    return {
      add: groups.filter(group => group.bookId === null).map(line),
      extend: groups.filter(group => group.bookId !== null).map(line),
      copies: copies.length,
      unnumbered: copies.filter(copy => !copy.barcode).length,
      placed: copies.filter(copy => copy.place).length,
      already,
      newShelves: newShelves.map(place => placeLabel(place.cabinet, place.shelf)),
      problems: problems.map(remark),
      warnings: warnings.map(remark),
    }
  }

  /** All or nothing. Books that are there only get copies and the list's notes; their other fields stay. */
  apply(rows: BookRow[], origin: string, newShelves: boolean): { books: number; copies: number; shelves: number } {
    return this.#store.tx(() => {
      const plan = this.plan(rows, origin)
      if (newShelves) for (const place of plan.newShelves) this.#books.addShelf(place.cabinet, place.shelf)
      const shelves = new Map(this.#books.shelves().map(shelf => [placeKey(shelf), shelf.id]))
      const ids = new Map<Group, number>()
      let books = 0
      // The written barcodes first, so that no number the program gives takes one of them.
      const all = plan.groups.flatMap(group => group.copies.map(copy => ({ group, copy })))
      for (const { group, copy } of [...all.filter(item => item.copy.barcode), ...all.filter(item => !item.copy.barcode)]) {
        const input = { barcode: copy.barcode, origin: copy.origin, shelfId: copy.place ? shelves.get(placeKey(copy.place)) ?? null : null }
        const bookId = ids.get(group) ?? group.bookId
        if (bookId !== null) {
          ids.set(group, bookId)
          this.#books.addCopy(bookId, input)
          continue
        }
        ids.set(group, this.#books.create({ title: group.title, author: group.author, publisher: group.publisher, year: group.year, isbn: group.isbn, dewey: group.dewey, note: noteOf(group) }, input, true).bookId)
        books++
      }
      for (const group of plan.groups) {
        const added = group.bookId === null ? '' : noteOf(group)
        if (added) this.#store.run(`UPDATE books SET note = trim(note || char(10) || ?, char(10)), updated_at = ? WHERE id = ?`, added, this.#store.now(), group.bookId)
      }
      return { books, copies: all.length, shelves: newShelves ? plan.newShelves.length : 0 }
    })
  }
}

/** The list's notes, and the inventory numbers with the copy each belongs to. */
function noteOf(group: Group): string {
  const numbered = group.copies.filter(copy => copy.inventory)
  const numbers = numbered.map(copy => (group.copies.length > 1 && copy.barcode ? `${copy.inventory} (${copy.barcode})` : copy.inventory))
  return [...group.notes, numbers.length > 0 ? `Demirbaş no: ${numbers.join(', ')}` : ''].filter(Boolean).join('\n')
}
