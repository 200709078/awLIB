import { memberIdOf } from '../shared/labels.js'
import { deweyNumber } from '../shared/dewey.js'
import { barcodeKey, clean, isbn13 } from '../shared/text.js'
import type { BookInput, Books, Copy } from './books.js'
import { UserError } from './errors.js'
import { lookUp, type BookInfo, type FetchText } from './lookup.js'
import type { Store } from './store.js'

/** `waiting`: not asked yet; `found`: filled from the internet; `missing`: to be filled by hand. */
export type IntakeState = 'waiting' | 'found' | 'missing'
export interface IntakeRow extends BookInfo {
  id: number
  isbn: string
  barcode: string
  copies: number
  shelfId: number
  dewey: string
  origin: string
  state: IntakeState
}
export type Scanned =
  | { kind: 'placed'; copy: Copy; from: number | null }
  | { kind: 'here'; copy: Copy }
  | { kind: 'choose'; copies: Copy[] }
  | { kind: 'known'; copies: Copy[] }
  | { kind: 'added'; row: IntakeRow }
  | { kind: 'again'; row: IntakeRow }

/** Books asked about in one request. */
const BATCH = 10

/** Toplu kayıt: scanned books wait here, also after the program is closed, until they are saved. */
export class Intake {
  readonly #store: Store
  readonly #books: Books
  readonly #fetchText: FetchText
  #asking: Promise<boolean> | null = null

  constructor(store: Store, books: Books, fetchText: FetchText) {
    this.#store = store
    this.#books = books
    this.#fetchText = fetchText
  }

  list(): IntakeRow[] {
    return this.#store.all('SELECT id, isbn, barcode, copies, shelf_id AS shelfId, dewey, origin, title, author, publisher, year, state FROM intake ORDER BY id DESC')
  }

  #row(id: number): IntakeRow {
    const row = this.list().find(item => item.id === id)
    if (!row) throw new UserError('Kitap listede yok; kaydedilmiş ya da silinmiş olabilir.')
    return row
  }

  /** One scanned code. A saved book goes to the shelf; an unknown one joins the list; nothing here waits for the internet. */
  scan(code: string, target: { shelfId: number; dewey?: string; origin?: string }): Scanned {
    const text = clean(code)
    if (!text) throw new UserError('Kod boş.')
    if (!this.#books.shelves().some(shelf => shelf.id === target.shelfId)) throw new UserError('Önce raf seçin.')
    const isbn = isbn13(text)
    const { by, copies } = this.#books.find(text)
    if (by === 'barcode' && copies.length > 1) return { kind: 'choose', copies }
    if (by === 'barcode' || by === 'isbn') {
      // By its ISBN the book may be another copy, so only one that has no place yet is placed without asking.
      const copy = by === 'barcode' ? copies[0]! : copies.find(item => item.shelfId === null)
      if (!copy) return { kind: 'known', copies }
      if (copy.shelfId === target.shelfId) return { kind: 'here', copy }
      this.#books.place(copy.id, target.shelfId)
      return { kind: 'placed', copy: this.#books.copy(copy.id), from: copy.shelfId }
    }
    if (!isbn && memberIdOf(text) && this.#store.get('SELECT 1 FROM members WHERE id = ?', memberIdOf(text))) throw new UserError('Bu bir üye barkodu, kitap barkodu değil.')
    const key = barcodeKey(text)
    const present = this.list().find(row => (isbn ? row.isbn === isbn : row.barcode !== '' && barcodeKey(row.barcode) === key))
    if (present) return { kind: 'again', row: present }
    const id = this.#store.insert('intake', {
      isbn, barcode: isbn ? '' : text, shelf_id: target.shelfId, dewey: this.#dewey(target.dewey), origin: clean(target.origin), state: isbn ? 'waiting' : 'missing',
    })
    return { kind: 'added', row: this.#row(id) }
  }

  #dewey(value = ''): string {
    const dewey = deweyNumber(value)
    if (dewey === null) throw new UserError('Dewey numarası 813 ya da 813.42 gibi yazılır. Listeden seçin ya da boş bırakın.')
    return dewey
  }

  addCopy(id: number): void {
    const row = this.#row(id)
    if (!row.isbn) throw new UserError('Barkodu aynı olan ikinci kopya kaydedilemez.')
    this.#store.update('intake', id, { copies: row.copies + 1 })
  }

  remove(id: number): void {
    this.#store.run('DELETE FROM intake WHERE id = ?', id)
  }

  /** Asks about the next waiting books. False when the internet did not answer; they keep waiting. */
  ask(): Promise<boolean> {
    this.#asking ??= this.#askNow().finally(() => { this.#asking = null })
    return this.#asking
  }

  async #askNow(): Promise<boolean> {
    const isbns = this.list().filter(row => row.state === 'waiting').slice(-BATCH).map(row => row.isbn)
    if (isbns.length === 0) return true
    let found: Map<string, BookInfo>
    try {
      found = await lookUp(isbns, this.#fetchText)
    } catch {
      return false
    }
    this.#store.tx(() => {
      // A row may have been saved or removed meanwhile.
      for (const row of this.list()) {
        if (row.state !== 'waiting' || !isbns.includes(row.isbn)) continue
        const info = found.get(row.isbn)
        this.#store.update('intake', row.id, info ? { ...info, state: 'found' } : { state: 'missing' })
      }
    })
    return true
  }

  askAgain(): void {
    this.#store.run(`UPDATE intake SET state = 'waiting' WHERE state = 'missing' AND isbn <> ''`)
  }

  /** One book, for the ordinary new book form; null when it is not found or there is no internet. */
  async info(code: string): Promise<BookInfo | null> {
    const isbn = isbn13(code)
    if (!isbn) return null
    return await lookUp([isbn], this.#fetchText).then(found => found.get(isbn) ?? null, () => null)
  }

  /** Saves one book of the list, with what the form changed; its copies go to its shelf. */
  save(id: number, change: { book?: BookInput; barcode?: string; shelfId?: number | null; origin?: string } = {}): Copy[] {
    const row = this.#row(id)
    const book = change.book ?? row
    const place = { origin: change.origin ?? row.origin, shelfId: change.shelfId === undefined ? row.shelfId : change.shelfId }
    const barcode = change.barcode ?? row.barcode
    return this.#store.tx(() => {
      const isbn = isbn13(book.isbn ?? '')
      const known = isbn ? this.#store.get<{ id: number }>('SELECT id FROM books WHERE isbn = ?', isbn)?.id : undefined
      const made: number[] = []
      let bookId = known
      for (let index = 0; index < row.copies; index++) {
        const copy = { ...place, barcode: index === 0 ? barcode : '' }
        if (bookId === undefined) {
          const created = this.#books.create({ title: book.title, author: book.author, publisher: book.publisher, year: book.year, isbn: book.isbn, dewey: book.dewey, note: change.book?.note }, copy, true)
          bookId = created.bookId
          made.push(created.copyId)
        } else made.push(this.#books.addCopy(bookId, copy))
      }
      this.remove(id)
      return made.map(copyId => this.#books.copy(copyId))
    })
  }

  /** Saves every book whose information came from the internet. */
  saveFound(ids: number[]): number {
    return this.#store.tx(() => ids.map(id => this.save(id)).length)
  }
}
