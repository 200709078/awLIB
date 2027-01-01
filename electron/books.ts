import { addDays, daysBetween } from '../shared/dates.js'
import { deweyName, deweyNumber, GROUPS, groupOf } from '../shared/dewey.js'
import { barcodeKey, clean, compareText, fold, isbn13 } from '../shared/text.js'
import { UserError } from './errors.js'
import { readValue, writeValue } from './settings.js'
import type { Store } from './store.js'

export type CopyStatus = 'active' | 'lost' | 'withdrawn'

export interface BookInput {
  title: string
  author?: string
  publisher?: string
  year?: string
  isbn?: string
  dewey?: string
  note?: string
}
/** `origin`: where a book that is not ours came from; empty for our own. */
export interface CopyInput { origin?: string; barcode?: string; shelfId?: number | null }

export interface Copy {
  id: number
  bookId: number
  title: string
  author: string
  isbn: string
  dewey: string
  barcode: string
  origin: string
  shelfId: number | null
  place: string
  status: CopyStatus
  loan: { id: number; memberId: number; member: string; className: string; loanedAt: string; dueOn: string; lateDays: number; extended: boolean } | null
}

/** What a change of many books at once replaced, for undoing it. */
export interface BulkChange { copies: { id: number; from: number | null; to: number | null }[]; books: { id: number; from: string; to: string }[] }

export interface Shelf { id: number; cabinet: string; shelf: string; label: string; copies: number }
export interface HistoryRow {
  id: number
  copyId: number
  title: string
  barcode: string
  memberId: number
  member: string
  className: string
  loanedAt: string
  dueOn: string
  returnedAt: string | null
  outcome: 'returned' | 'lost' | null
  extendedFrom: string | null
  extendedAt: string | null
  extendedBy: string | null
  loanedBy: string | null
  returnedBy: string | null
  lateDays: number
}

export const placeLabel = (cabinet: string | null, shelf: string | null): string => (cabinet === null ? '' : `Dolap ${cabinet} / Raf ${shelf}`)

const FIRST_NUMBER = 70_000_001

/** Shelf order: number, then author; books without a number last. */
const compareDewey = (a: Copy, b: Copy): number => (a.dewey === b.dewey ? 0 : !a.dewey ? 1 : !b.dewey ? -1 : a.dewey < b.dewey ? -1 : 1) || compareText(a.author, b.author)

const COPY_SQL = `
  SELECT c.id, c.book_id AS bookId, b.title, b.author, b.isbn, b.dewey, b.search, c.barcode, c.origin,
    c.shelf_id AS shelfId, h.cabinet, h.shelf, c.status,
    l.id AS loanId, l.member_id AS memberId, m.name AS member, m.class_name AS className, l.loaned_at AS loanedAt, l.due_on AS dueOn, l.extended_from AS extendedFrom
  FROM copies c
  JOIN books b ON b.id = c.book_id
  LEFT JOIN shelves h ON h.id = c.shelf_id
  LEFT JOIN loans l ON l.copy_id = c.id AND l.returned_at IS NULL AND l.cancelled_at IS NULL
  LEFT JOIN members m ON m.id = l.member_id`

type CopyRow = Omit<Copy, 'loan' | 'place'> & {
  search: string; cabinet: string | null; shelf: string | null
  loanId: number | null; memberId: number; member: string; className: string; loanedAt: string; dueOn: string; extendedFrom: string | null
}

export class Books {
  readonly #store: Store

  constructor(store: Store) {
    this.#store = store
  }

  #copy(row: CopyRow): Copy {
    const { search: _search, cabinet, shelf, loanId, memberId, member, className, loanedAt, dueOn, extendedFrom, ...copy } = row
    return {
      ...copy,
      place: placeLabel(cabinet, shelf),
      loan: loanId === null ? null : { id: loanId, memberId, member, className, loanedAt, dueOn, lateDays: Math.max(0, daysBetween(dueOn, this.#store.today())), extended: extendedFrom !== null },
    }
  }

  copies(where = '1', ...values: (string | number)[]): Copy[] {
    return this.#store.all<CopyRow>(`${COPY_SQL} WHERE ${where}`, ...values).map(row => this.#copy(row))
  }

  copy(id: number): Copy {
    const copy = this.copies('c.id = ?', id)[0]
    if (!copy) throw new UserError('Kitap bulunamadı.')
    return copy
  }

  /** Copies sent back to where they came from appear only when "withdrawn" is asked for. */
  list(filter: { query?: string; status?: 'in' | 'out' | 'lost' | 'withdrawn' | 'label' | ''; shelfId?: number | 'none'; dewey?: string; sort?: 'title' | 'dewey' } = {}): Copy[] {
    const needLabel = filter.status === 'label' ? this.#needLabel() : null
    const words = fold(filter.query ?? '').split(' ').filter(Boolean)
    const key = barcodeKey(filter.query ?? '')
    return this.#store.all<CopyRow>(COPY_SQL)
      .filter(row => {
        if (filter.shelfId === 'none' ? row.shelfId !== null : filter.shelfId && row.shelfId !== filter.shelfId) return false
        if (filter.dewey && (filter.dewey === 'none' ? row.dewey !== '' : filter.dewey === '800' ? row.dewey[0] !== '8' : groupOf(row.dewey) !== filter.dewey)) return false
        if (needLabel) {
          if (!needLabel.has(row.id)) return false
        } else if (filter.status) {
          const status = row.status !== 'active' ? row.status : row.loanId === null ? 'in' : 'out'
          if (status !== filter.status) return false
        } else if (row.status === 'withdrawn' && row.origin) return false
        const search = `${row.search} ${fold(row.origin)}`
        return words.every(word => search.includes(word)) || (key !== '' && barcodeKey(row.barcode).startsWith(key))
      })
      .map(row => this.#copy(row))
      .sort((a, b) => (filter.sort === 'dewey' ? compareDewey(a, b) : 0) || compareText(a.title, b.title) || compareText(a.barcode, b.barcode))
  }

  /**
   * Copies that cannot be read without a label from this program: they carry a number it gave, and the ISBN
   * on the cover is missing or shared with another copy. Printed ones are left out.
   */
  #needLabel(): Set<number> {
    const next = this.#nextNumber()
    return new Set(this.#store.all<{ id: number; barcode: string }>(`
      SELECT c.id, c.barcode FROM copies c JOIN books b ON b.id = c.book_id
      WHERE c.status = 'active' AND c.labelled_at IS NULL
        AND (b.isbn = '' OR (SELECT count(*) FROM copies o JOIN books x ON x.id = o.book_id WHERE o.status = 'active' AND x.isbn = b.isbn) > 1)`)
      .filter(row => /^\d{8}$/.test(row.barcode) && Number(row.barcode) >= FIRST_NUMBER && Number(row.barcode) < next).map(row => row.id))
  }

  /** Remembers that the labels of these copies were printed. */
  setLabelled(ids: number[]): void {
    this.#store.tx(() => { for (const id of ids) this.#store.update('copies', id, { labelled_at: this.#store.now() }) })
  }

  /** What a scanned or typed code points to: a copy's barcode first, then the ISBN on the back cover, then words. */
  find(code: string): { by: 'barcode' | 'isbn' | 'text' | 'none'; copies: Copy[] } {
    const text = clean(code)
    if (!text) return { by: 'none', copies: [] }
    // A copy that left the library must not make every reading of its number a question.
    const present = (copies: Copy[]): Copy[] => {
      const here = copies.filter(copy => copy.status !== 'withdrawn')
      return here.length > 0 ? here : copies
    }
    const byBarcode = present(this.copies('c.barcode_key = ?', barcodeKey(text)))
    if (byBarcode.length > 0) return { by: 'barcode', copies: byBarcode }
    const isbn = isbn13(text)
    if (isbn) {
      const byIsbn = present(this.copies('b.isbn = ?', isbn))
      return { by: byIsbn.length > 0 ? 'isbn' : 'none', copies: byIsbn }
    }
    if (!/\p{L}{2}/u.test(text)) return { by: 'none', copies: [] }
    const copies = this.list({ query: text })
    return { by: copies.length > 0 ? 'text' : 'none', copies: copies.slice(0, 50) }
  }

  get(bookId: number): { book: Required<BookInput> & { id: number }; copies: Copy[]; history: HistoryRow[] } {
    const book = this.#store.get<Required<BookInput> & { id: number }>('SELECT id, title, author, publisher, year, isbn, dewey, note FROM books WHERE id = ?', bookId)
    if (!book) throw new UserError('Kitap bulunamadı.')
    return { book, copies: this.copies('c.book_id = ?', bookId), history: this.history('c.book_id = ?', bookId) }
  }

  history(where: string, ...values: (string | number)[]): HistoryRow[] {
    const today = this.#store.today()
    return this.#store.all<HistoryRow>(`
      SELECT l.id, l.copy_id AS copyId, b.title, c.barcode, l.member_id AS memberId, m.name AS member, m.class_name AS className,
        l.loaned_at AS loanedAt, l.due_on AS dueOn, l.returned_at AS returnedAt, l.outcome, u1.name AS loanedBy, u2.name AS returnedBy,
        l.extended_from AS extendedFrom, l.extended_at AS extendedAt, u3.name AS extendedBy
      FROM loans l JOIN copies c ON c.id = l.copy_id JOIN books b ON b.id = c.book_id JOIN members m ON m.id = l.member_id
      LEFT JOIN users u1 ON u1.id = l.loaned_by LEFT JOIN users u2 ON u2.id = l.returned_by
      LEFT JOIN users u3 ON u3.id = l.extended_by
      WHERE l.cancelled_at IS NULL AND ${where} ORDER BY l.loaned_at DESC, l.id DESC`, ...values)
      .map(row => ({
        ...row,
        // An extension does not wipe out the days it was already late.
        lateDays: Math.max(0, daysBetween(row.dueOn, row.returnedAt ?? today), row.extendedFrom && row.extendedAt ? daysBetween(row.extendedFrom, row.extendedAt) : 0),
      }))
  }

  #bookFields(input: BookInput): Required<BookInput> & { search: string } {
    const title = clean(input.title)
    if (!title) throw new UserError('Kitap adı boş olamaz.')
    const isbnText = clean(input.isbn)
    const isbn = isbnText ? isbn13(isbnText) : ''
    if (isbnText && !isbn) throw new UserError('ISBN geçerli değil. Yanlışsa düzeltin ya da boş bırakın.')
    const dewey = deweyNumber(input.dewey ?? '')
    if (dewey === null) throw new UserError('Dewey numarası 813 ya da 813.42 gibi yazılır. Listeden seçin ya da boş bırakın.')
    const book = { title, author: clean(input.author), publisher: clean(input.publisher), year: clean(input.year), isbn, dewey, note: (input.note ?? '').trim() }
    return { ...book, search: fold([book.title, book.author, book.publisher, deweyName(book.dewey), book.isbn].join(' ')) }
  }

  /** A new book with its first copy. The same title and author stops with "similar", so a copy can be added instead. */
  create(book: BookInput, copy: CopyInput, evenIfSimilar = false): { bookId: number; copyId: number } {
    const fields = this.#bookFields(book)
    if (!evenIfSimilar) {
      const similar = this.#store.all<{ id: number; title: string; author: string; isbn: string }>('SELECT id, title, author, isbn FROM books')
        .find(row => (fields.isbn && row.isbn === fields.isbn) || (fold(row.title) === fold(fields.title) && fold(row.author) === fold(fields.author)))
      if (similar) throw new UserError(`Bu kitap zaten kayıtlı: ${similar.title}`, 'similar', similar.id)
    }
    return this.#store.tx(() => {
      const bookId = this.#store.insert('books', { ...fields })
      return { bookId, copyId: this.addCopy(bookId, copy) }
    })
  }

  update(bookId: number, book: BookInput): void {
    const before = this.get(bookId).book
    const fields = this.#bookFields(book)
    this.#store.tx(() => {
      this.#store.update('books', bookId, { ...fields })
      // What was found by another ISBN is another book's cover.
      if (fields.isbn !== before.isbn) this.#store.run(`DELETE FROM covers WHERE book_id = ? AND source <> 'own'`, bookId)
    })
  }

  /**
   * Gives many copies a shelf, or their books a Dewey number, at once. What is undefined stays; `onlyEmpty`
   * leaves the books that have a number alone. Gives back what was replaced.
   */
  bulk(copyIds: number[], change: { shelfId?: number | null; dewey?: string; onlyEmpty?: boolean }): BulkChange {
    const dewey = change.dewey === undefined ? undefined : deweyNumber(change.dewey)
    if (dewey === null) throw new UserError('Dewey numarası 813 ya da 813.42 gibi yazılır. Listeden seçin.')
    const { shelfId } = change
    if (shelfId && !this.#store.get('SELECT 1 FROM shelves WHERE id = ?', shelfId)) throw new UserError('Raf bulunamadı.')
    if (shelfId === undefined && dewey === undefined) throw new UserError('Değiştirilecek bir bilgi seçin.')
    return this.#store.tx(() => {
      const chosen = copyIds.map(id => this.copy(id))
      const done: BulkChange = { copies: [], books: [] }
      if (shelfId !== undefined) done.copies = chosen.filter(copy => copy.shelfId !== shelfId).map(copy => ({ id: copy.id, from: copy.shelfId, to: shelfId }))
      if (dewey !== undefined) {
        const books = new Map(chosen.map(copy => [copy.bookId, copy.dewey]))
        done.books = [...books].filter(([, from]) => from !== dewey && !(change.onlyEmpty && from)).map(([id, from]) => ({ id, from, to: dewey }))
      }
      for (const { id, to } of done.copies) this.#store.update('copies', id, { shelf_id: to })
      for (const { id, to } of done.books) this.#setDewey(id, to)
      return done
    })
  }

  /** Puts the old values back, except where something else was written since. */
  undoBulk(done: BulkChange): void {
    this.#store.tx(() => {
      for (const { id, from, to } of done.copies) {
        if (this.#store.get('SELECT 1 FROM copies WHERE id = ? AND shelf_id IS ?', id, to)) this.#store.update('copies', id, { shelf_id: from })
      }
      for (const { id, from, to } of done.books) if (this.#store.get('SELECT 1 FROM books WHERE id = ? AND dewey = ?', id, to)) this.#setDewey(id, from)
    })
  }

  #setDewey(bookId: number, dewey: string): void {
    this.#store.update('books', bookId, { ...this.#bookFields({ ...this.get(bookId).book, dewey }) })
  }

  addCopy(bookId: number, input: CopyInput): number {
    return this.#store.tx(() => this.#store.insert('copies', { book_id: bookId, ...this.#copyFields(input) }))
  }

  updateCopy(copyId: number, input: CopyInput): void {
    this.copy(copyId)
    this.#store.tx(() => this.#store.update('copies', copyId, this.#copyFields(input, copyId)))
  }

  #copyFields(input: CopyInput, id = 0): { origin: string; barcode: string; barcode_key: string; shelf_id: number | null } {
    const written = clean(input.origin)
    const origin = this.origins().find(name => fold(name) === fold(written)) ?? written
    const barcode = clean(input.barcode) || this.#nextBarcode()
    const key = barcodeKey(barcode)
    const other = this.copies('c.barcode_key = ? AND c.origin = ? AND c.id <> ?', key, origin, id)[0]
    if (other) throw new UserError(`${barcode} numarası başka bir kitapta: ${other.title}.${origin ? '' : ' Bu kitap başka yerden geldiyse “Nereden geldi” kutusunu doldurun.'}`)
    return { origin, barcode, barcode_key: key, shelf_id: input.shelfId || null }
  }

  #nextNumber(): number {
    return Number(readValue(this.#store, 'nextBarcode') ?? FIRST_NUMBER)
  }

  /** Eight digits, so the bars are short and a Turkish keyboard cannot change them; never a number in use. */
  #nextBarcode(): string {
    let next = this.#nextNumber()
    while (this.#store.get('SELECT 1 FROM copies WHERE barcode_key = ?', String(next))) next++
    writeValue(this.#store, 'nextBarcode', String(next + 1))
    return String(next)
  }

  /** "Kayıp" closes an open loan as lost; "ayrılmış" needs the book back first. */
  setStatus(copyId: number, status: CopyStatus, userId: number | null): void {
    const copy = this.copy(copyId)
    if (!['active', 'lost', 'withdrawn'].includes(status)) throw new UserError('Durum tanınmadı.')
    if (copy.loan && status === 'withdrawn') throw new UserError('Kitap ödünçte. Önce iade alın.')
    this.#store.tx(() => {
      if (copy.loan && status === 'lost') this.#store.update('loans', copy.loan.id, { returned_at: this.#store.now(), outcome: 'lost', returned_by: userId })
      this.#store.update('copies', copyId, { status })
    })
  }

  /** Only a copy that was never lent goes away; its book goes with its last copy. */
  removeCopy(copyId: number): { bookRemoved: boolean } {
    const copy = this.copy(copyId)
    if (this.#store.get('SELECT 1 FROM loans WHERE copy_id = ?', copyId)) {
      throw new UserError('Ödünç geçmişi olan kitap silinmez. "Kayıp" ya da "Ayrılmış" yapabilirsiniz.')
    }
    return this.#store.tx(() => {
      this.#store.run('DELETE FROM copies WHERE id = ?', copyId)
      const bookRemoved = !this.#store.get('SELECT 1 FROM copies WHERE book_id = ?', copy.bookId)
      if (bookRemoved) {
        this.#store.run('DELETE FROM reservations WHERE book_id = ?', copy.bookId)
        this.#store.run('DELETE FROM books WHERE id = ?', copy.bookId)
      }
      return { bookRemoved }
    })
  }

  // ---- Başka yerden gelenler ----

  origins(): string[] {
    return this.#store.all<{ origin: string }>(`SELECT DISTINCT origin FROM copies WHERE origin <> ''`).map(row => row.origin).sort(compareText)
  }

  /** Every copy that came from a place, the ones sent back included. */
  fromOrigin(origin: string): Copy[] {
    return this.copies('c.origin = ?', origin).sort((a, b) => compareText(a.title, b.title) || compareText(a.barcode, b.barcode))
  }

  /** Marks the copies of a place as sent back, except the lent and lost ones; gives the marked ids, for undoing. */
  sendBack(origin: string): number[] {
    if (!clean(origin)) throw new UserError('Kitapların nereden geldiğini seçin.')
    const ids = this.fromOrigin(origin).filter(copy => copy.status === 'active' && !copy.loan).map(copy => copy.id)
    if (ids.length === 0) throw new UserError('Geri gönderilecek kitap yok.')
    this.#store.tx(() => { for (const id of ids) this.#store.update('copies', id, { status: 'withdrawn' }) })
    return ids
  }

  undoSendBack(ids: number[]): void {
    this.#store.tx(() => {
      for (const id of ids) if (this.copy(id).status === 'withdrawn') this.#store.update('copies', id, { status: 'active' })
    })
  }

  // ---- Dolaplar ve raflar ----

  shelves(): Shelf[] {
    return this.#store.all<Omit<Shelf, 'label'>>('SELECT h.id, h.cabinet, h.shelf, (SELECT count(*) FROM copies c WHERE c.shelf_id = h.id) AS copies FROM shelves h')
      .map(row => ({ ...row, label: placeLabel(row.cabinet, row.shelf) }))
      .sort((a, b) => compareText(a.cabinet, b.cabinet) || compareText(a.shelf, b.shelf))
  }

  /** Adds a cabinet with shelves 1…count, or the missing shelves of one that exists. */
  addCabinet(cabinetName: string, count: number): number {
    const cabinet = clean(cabinetName).replace(/^dolap\s+/iu, '')
    if (!cabinet) throw new UserError('Dolap adı ya da numarası yazın.')
    if (!Number.isInteger(count) || count < 1 || count > 50) throw new UserError('Raf sayısı 1 ile 50 arasında olmalı.')
    const present = new Set(this.shelves().filter(row => fold(row.cabinet) === fold(cabinet)).map(row => row.shelf))
    let added = 0
    this.#store.tx(() => {
      for (let shelf = 1; shelf <= count; shelf++) {
        if (present.has(String(shelf))) continue
        this.#store.insert('shelves', { cabinet, shelf: String(shelf) }, false)
        added++
      }
    })
    if (added === 0) throw new UserError('Bu dolabın rafları zaten kayıtlı.')
    return added
  }

  /** One shelf by its names; gives the one that is there already. */
  addShelf(cabinet: string, shelf: string): number {
    const present = this.shelves().find(row => fold(row.cabinet) === fold(cabinet) && fold(row.shelf) === fold(shelf))
    return present?.id ?? this.#store.insert('shelves', { cabinet, shelf }, false)
  }

  removeShelf(id: number): void {
    if (this.#store.get('SELECT 1 FROM copies WHERE shelf_id = ?', id)) throw new UserError('Rafta kayıtlı kitap var. Önce kitapların yerini değiştirin.')
    if (this.#store.get('SELECT 1 FROM intake WHERE shelf_id = ?', id)) throw new UserError('Toplu kayıtta bu raf için bekleyen kitap var.')
    this.#store.run('DELETE FROM shelves WHERE id = ?', id)
  }

  place(copyId: number, shelfId: number | null): void {
    this.copy(copyId)
    if (shelfId !== null && !this.#store.get('SELECT 1 FROM shelves WHERE id = ?', shelfId)) throw new UserError('Raf bulunamadı.')
    this.#store.update('copies', copyId, { shelf_id: shelfId })
  }

  /** Raf sayımı: compares what was scanned on a shelf with the records; changes nothing. */
  count(shelfId: number, copyIds: number[]): { found: Copy[]; missing: Copy[]; misplaced: Copy[]; onLoan: Copy[]; closed: Copy[] } {
    const scanned = [...new Set(copyIds)].map(id => this.copy(id))
    const ids = new Set(copyIds)
    const here = this.copies('c.shelf_id = ?', shelfId)
    const byTitle = (a: Copy, b: Copy): number => compareText(a.title, b.title)
    return {
      found: scanned.filter(copy => copy.status === 'active' && !copy.loan && copy.shelfId === shelfId).sort(byTitle),
      missing: here.filter(copy => copy.status === 'active' && !copy.loan && !ids.has(copy.id)).sort(byTitle),
      misplaced: scanned.filter(copy => copy.status === 'active' && !copy.loan && copy.shelfId !== shelfId).sort(byTitle),
      onLoan: scanned.filter(copy => copy.loan).sort(byTitle),
      closed: scanned.filter(copy => copy.status !== 'active').sort(byTitle),
    }
  }

  // ---- Raporlar ----

  overdue(): (Copy & { phone: string; memberType: string })[] {
    const today = this.#store.today()
    const contacts = new Map(this.#store.all<{ id: number; phone: string; type: string }>('SELECT id, phone, type FROM members').map(row => [row.id, row]))
    return this.copies('l.due_on < ?', today)
      .map(copy => ({ ...copy, phone: contacts.get(copy.loan!.memberId)?.phone ?? '', memberType: contacts.get(copy.loan!.memberId)?.type ?? '' }))
      .sort((a, b) => b.loan!.lateDays - a.loan!.lateDays || compareText(a.loan!.className, b.loan!.className) || compareText(a.loan!.member, b.loan!.member))
  }

  /** Counts by state; copies sent back are no longer the library's and stay out of `copies`. */
  summary(): { titles: number; copies: number; available: number; out: number; lost: number; withdrawn: number; borrowed: number; sentBack: number } {
    const gone = `(c.status = 'withdrawn' AND c.origin <> '')`
    return this.#store.get(`
      SELECT count(DISTINCT CASE WHEN NOT ${gone} THEN c.book_id END) AS titles, coalesce(sum(NOT ${gone}), 0) AS copies,
        coalesce(sum(c.status = 'active' AND l.id IS NULL), 0) AS available, count(l.id) AS out,
        coalesce(sum(c.status = 'lost'), 0) AS lost, coalesce(sum(c.status = 'withdrawn' AND c.origin = ''), 0) AS withdrawn,
        coalesce(sum(c.origin <> '' AND NOT ${gone}), 0) AS borrowed, coalesce(sum(${gone}), 0) AS sentBack
      FROM copies c LEFT JOIN loans l ON l.copy_id = c.id AND l.returned_at IS NULL AND l.cancelled_at IS NULL`)!
  }

  /** Books of the library by main subject; the last row is those without a number. */
  bySubject(): { no: string; name: string; count: number }[] {
    const counts = new Map<string, number>()
    for (const copy of this.list()) counts.set(groupOf(copy.dewey), (counts.get(groupOf(copy.dewey)) ?? 0) + 1)
    return [...GROUPS.map(group => ({ ...group, name: group.no === '800' ? 'Edebiyat (Türkçe dışında)' : group.name })), { no: '', name: 'Dewey numarası boş' }]
      .map(group => ({ ...group, count: counts.get(group.no) ?? 0 })).filter(group => group.count > 0)
  }

  /** Most read books, and the members and classes that read most, between two days (both included). */
  ranking(kind: 'books' | 'students' | 'classes', from: string, to: string): { name: string; detail: string; count: number }[] {
    const range = 'l.cancelled_at IS NULL AND l.loaned_at >= ? AND l.loaned_at < ?'
    const joined = 'FROM loans l JOIN copies c ON c.id = l.copy_id JOIN books b ON b.id = c.book_id JOIN members m ON m.id = l.member_id'
    const sql = {
      books: `SELECT b.title AS name, b.author AS detail, count(*) AS count ${joined} WHERE ${range} GROUP BY b.id`,
      students: `SELECT m.name AS name, m.class_name AS detail, count(*) AS count ${joined} WHERE ${range} AND m.type = 'student' GROUP BY m.id`,
      classes: `SELECT m.class_name AS name, count(DISTINCT m.id) || ' öğrenci' AS detail, count(*) AS count ${joined} WHERE ${range} AND m.type = 'student' AND m.class_name <> '' GROUP BY m.class_name`,
    }[kind]
    if (!sql) throw new UserError('Rapor tanınmadı.')
    return this.#store.all<{ name: string; detail: string; count: number }>(sql, from, addDays(to, 1))
      .sort((a, b) => b.count - a.count || compareText(a.name, b.name)).slice(0, 100)
  }
}
