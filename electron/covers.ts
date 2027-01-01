import { createHash } from 'node:crypto'
import { UserError } from './errors.js'
import { lookUpCovers, type FetchBytes, type FetchText } from './lookup.js'
import type { Store } from './store.js'

/** Books asked about in one call, and pictures fetched side by side. */
const BATCH = 20
const AT_ONCE = 4
/** The page shrinks pictures before they come here; the web catalogue's server has the same limit. */
const MAX_BYTES = 200_000

export interface Cover { source: 'web' | 'own' | 'none' | ''; url: string }
export interface Asked { online: boolean; found: number; last: number | null }

const isJpeg = (image: Uint8Array): boolean => image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff
export const coverName = (image: Uint8Array): string => createHash('sha256').update(image).digest('hex').slice(0, 20)

/**
 * Cover pictures. A book has one row once it was asked about: its picture, or "none" when there is none or it
 * was taken away, so it is not asked about again.
 */
export class Covers {
  readonly #store: Store
  readonly #fetchText: FetchText
  readonly #fetchBytes: FetchBytes

  constructor(store: Store, fetchText: FetchText, fetchBytes: FetchBytes) {
    this.#store = store
    this.#fetchText = fetchText
    this.#fetchBytes = fetchBytes
  }

  get(bookId: number): Cover {
    const row = this.#store.get<{ source: Cover['source']; image: Uint8Array | null }>('SELECT source, image FROM covers WHERE book_id = ?', bookId)
    return row ? { source: row.source, url: row.image ? `data:image/jpeg;base64,${Buffer.from(row.image).toString('base64')}` : '' } : { source: '', url: '' }
  }

  /** A picture the user chose, already shrunk to a JPEG by the page. */
  set(bookId: number, image: Uint8Array): void {
    if (!(image instanceof Uint8Array) || !isJpeg(image)) throw new UserError('Resim okunamadı.')
    if (image.length > MAX_BYTES) throw new UserError('Resim çok büyük.')
    if (!this.#store.get('SELECT 1 FROM books WHERE id = ?', bookId)) throw new UserError('Kitap bulunamadı.')
    this.#write(bookId, 'own', image, true)
  }

  remove(bookId: number): void {
    this.#write(bookId, 'none', null, true)
  }

  #write(bookId: number, source: Cover['source'], image: Uint8Array | null, replace: boolean): void {
    this.#store.run(`INSERT INTO covers (book_id, source, image, name, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (book_id) DO ${replace ? 'UPDATE SET source = excluded.source, image = excluded.image, name = excluded.name, updated_at = excluded.updated_at' : 'NOTHING'}`,
      bookId, source, image, image ? coverName(image) : '', this.#store.now())
  }

  counts(): { covers: number; left: number } {
    return this.#store.get(`SELECT (SELECT count(*) FROM covers WHERE image IS NOT NULL) AS covers,
      (SELECT count(*) FROM books WHERE isbn <> '' AND id NOT IN (SELECT book_id FROM covers)) AS left`)!
  }

  /** Asks about the next books that were never asked about, after the book `after`; `last` is where to go on, null at the end. */
  async askNext(after: number): Promise<Asked> {
    const rows = this.#store.all<{ id: number; isbn: string }>(`SELECT id, isbn FROM books WHERE isbn <> '' AND id > ? AND id NOT IN (SELECT book_id FROM covers) ORDER BY id LIMIT ${BATCH}`, after)
    const result = await this.#ask(rows, false)
    return { ...result, last: rows.length === BATCH ? rows.at(-1)!.id : null }
  }

  /** One book. `again`: also when it was asked about before; a picture that is found takes the old one's place. */
  async askOne(bookId: number, again = false): Promise<Asked> {
    const rows = this.#store.all<{ id: number; isbn: string }>(`SELECT id, isbn FROM books WHERE id = ? AND isbn <> ''${again ? '' : ' AND id NOT IN (SELECT book_id FROM covers)'}`, bookId)
    return { ...await this.#ask(rows, again), last: null }
  }

  async #ask(rows: { id: number; isbn: string }[], replace: boolean): Promise<{ online: boolean; found: number }> {
    if (rows.length === 0) return { online: true, found: 0 }
    let ids: Map<string, string>
    try {
      ids = await lookUpCovers([...new Set(rows.map(row => row.isbn))], this.#fetchText)
    } catch {
      return { online: false, found: 0 }
    }
    let found = 0
    const queue = [...rows]
    const work = async (): Promise<void> => {
      for (let row = queue.shift(); row; row = queue.shift()) {
        const id = ids.get(row.isbn)
        // A picture that does not arrive stays unasked and is tried the next time.
        const image = id ? await this.#fetchBytes(`https://covers.openlibrary.org/b/id/${id}-M.jpg`).catch(() => undefined) : null
        if (image === undefined) continue
        const good = image !== null && isJpeg(image) && image.length > 1000 && image.length <= MAX_BYTES
        // The book may have been deleted or given another ISBN meanwhile.
        if (!this.#store.get('SELECT 1 FROM books WHERE id = ? AND isbn = ?', row.id, row.isbn)) continue
        if (good) {
          this.#write(row.id, 'web', image, replace)
          found++
        } else this.#write(row.id, 'none', null, false)
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, work))
    return { online: true, found }
  }

  /** The name of each book's picture, as the web catalogue uses it. */
  names(): Map<number, string> {
    return new Map(this.#store.all<{ id: number; name: string }>(`SELECT book_id AS id, name FROM covers WHERE image IS NOT NULL`).map(row => [row.id, row.name]))
  }

  images(): Map<string, Uint8Array> {
    return new Map(this.#store.all<{ name: string; image: Uint8Array }>('SELECT name, image FROM covers WHERE image IS NOT NULL').map(row => [row.name, row.image]))
  }
}
