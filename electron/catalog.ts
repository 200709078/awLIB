import { createHash } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { deweyName, GROUPS, groupOf } from '../shared/dewey.js'
import { clean, compareText } from '../shared/text.js'
import type { Books } from './books.js'
import type { Covers } from './covers.js'
import { UserError } from './errors.js'
import { readSettings } from './settings.js'
import type { Store } from './store.js'

/** Sends the packed catalogue; gives the answer's status and text. Throws when there is no connection. */
export type PostFile = (url: string, key: string, body: Uint8Array<ArrayBuffer>) => Promise<{ status: number; text: string }>

/** [title, author, Dewey number, main group, copies, copies on the shelf, places, publisher, year, ISBN, cover's name] */
export type CatalogBook = [string, string, string, string, number, number, string[], string, string, string, string]
export interface CatalogFile { version: 2; school: string; at: string; groups: [string, string][]; topics: Record<string, string>; books: CatalogBook[] }
/** The list and every cover picture in it, by name. */
export interface CatalogPack { file: CatalogFile; images: Map<string, Uint8Array> }

/** Cover pictures sent in one request, before packing. */
const PART_BYTES = 1_000_000

interface Saved { address: string; key: string; auto: boolean; sentAt: string; sentHash: string; problem: string }
const EMPTY: Saved = { address: 'https://www.madematik.com/kutuphane/', key: '', auto: true, sentAt: '', sentHash: '', problem: '' }

/**
 * What the web catalogue shows. Everyone can read it, so nothing about members, loans, barcodes, notes or
 * where a book came from goes in; only how many copies are on the shelf.
 */
export function catalogFile(store: Store, books: Books, covers: Covers): CatalogFile {
  const names = covers.names()
  const details = new Map(store.all<{ id: number; publisher: string; year: string; isbn: string }>('SELECT id, publisher, year, isbn FROM books').map(row => [row.id, row]))
  const byBook = new Map<number, CatalogBook>()
  const topics: Record<string, string> = {}
  for (const copy of books.copies(`c.status = 'active'`)) {
    let book = byBook.get(copy.bookId)
    if (!book) {
      const { publisher, year, isbn } = details.get(copy.bookId)!
      book = [copy.title, copy.author, copy.dewey, groupOf(copy.dewey), 0, 0, [], publisher, year, isbn, names.get(copy.bookId) ?? '']
      byBook.set(copy.bookId, book)
      if (copy.dewey) topics[copy.dewey] = deweyName(copy.dewey)
    }
    book[4]++
    if (!copy.loan) book[5]++
    if (copy.place && !book[6].includes(copy.place)) book[6].push(copy.place)
  }
  const list = [...byBook.values()].sort((a, b) => compareText(a[0], b[0]) || compareText(a[1], b[1]))
  for (const book of list) book[6].sort(compareText)
  const used = new Set(list.map(book => book[3]))
  return {
    version: 2, school: readSettings(store).schoolName, at: store.now(),
    groups: GROUPS.filter(group => used.has(group.no)).map(group => [group.no, group.no === '800' ? 'Edebiyat (Türkçe dışında)' : group.name]),
    topics, books: list,
  }
}

export const catalogPack = (store: Store, books: Books, covers: Covers): CatalogPack => ({ file: catalogFile(store, books, covers), images: covers.images() })

/**
 * The link to the web catalogue. It is kept in a file of this computer, not in the library: a backup must not
 * carry the key, and a copy of the library on another computer must not write over the catalogue.
 */
export class Catalog {
  readonly #file: string
  readonly #post: PostFile

  constructor(folder: string, post: PostFile) {
    this.#file = path.join(folder, 'katalog.json')
    this.#post = post
  }

  #read(): Saved {
    if (!existsSync(this.#file)) return { ...EMPTY }
    try {
      return { ...EMPTY, ...JSON.parse(readFileSync(this.#file, 'utf8')) as Partial<Saved> }
    } catch {
      return { ...EMPTY }
    }
  }

  #write(change: Partial<Saved>): void {
    const partial = `${this.#file}.yazılıyor`
    writeFileSync(partial, JSON.stringify({ ...this.#read(), ...change }), { mode: 0o600 })
    renameSync(partial, this.#file)
  }

  /** The key itself never goes back to the page. */
  state(): { address: string; connected: boolean; auto: boolean; sentAt: string; problem: string } {
    const { address, key, auto, sentAt, problem } = this.#read()
    return { address, connected: key !== '', auto, sentAt, problem }
  }

  save(input: { address: string; key?: string; auto: boolean }): void {
    let url: URL
    try {
      url = new URL(clean(input.address))
    } catch {
      throw new UserError('Katalog adresi https:// ile başlayan bir adres olmalı.')
    }
    if (url.protocol !== 'https:' && url.hostname !== '127.0.0.1') throw new UserError('Katalog adresi https:// ile başlamalı.')
    const address = `${url.origin}${url.pathname.replace(/\/*$/, '/')}`
    const key = clean(input.key)
    const before = this.#read()
    if (!key && !before.key) throw new UserError('Katalog anahtarını yazın.')
    // A key is given for one address; it must not be sent to another one.
    if (!key && address !== before.address) throw new UserError('Adres değişince anahtarı yeniden yazın.')
    this.#write({ address, auto: input.auto, ...(key ? { key, sentHash: '', problem: '' } : {}) })
  }

  disconnect(): void {
    rmSync(this.#file, { force: true })
  }

  /** What sending as the program closes needs, read while the library is still open; null when there is nothing to send. */
  prepare(store: Store, books: Books, covers: Covers): CatalogPack | null {
    const { key, auto, sentHash, sentAt } = this.#read()
    if (!key || !auto) return null
    const file = catalogFile(store, books, covers)
    return hashOf(file) === sentHash && sentAt.slice(0, 10) === store.today() ? null : { file, images: covers.images() }
  }

  /** Sends the list, then the pictures the site says it does not have yet. */
  async send({ file, images }: CatalogPack): Promise<number> {
    const { address, key } = this.#read()
    if (!key) throw new UserError('Önce katalog bağlantısını kurun.')
    try {
      const answer = await this.#ask(address, key, file)
      if (answer.books !== file.books.length) throw new UserError('Site kataloğu kaydetmedi.')
      let part: Record<string, string> = {}
      let size = 0
      const sendPart = async (): Promise<void> => {
        const count = Object.keys(part).length
        if (count > 0 && (await this.#ask(address, key, { version: 2, covers: part })).covers !== count) throw new UserError('Site kapak görsellerini kaydetmedi.')
        part = {}
        size = 0
      }
      for (const name of Array.isArray(answer.missing) ? answer.missing : []) {
        const image = images.get(name as string)
        if (!image) continue
        part[name as string] = Buffer.from(image).toString('base64')
        size += image.length
        if (size >= PART_BYTES) await sendPart()
      }
      await sendPart()
    } catch (error) {
      this.#write({ problem: (error as Error).message })
      throw error
    }
    this.#write({ sentAt: file.at, sentHash: hashOf(file), problem: '' })
    return file.books.length
  }

  async #ask(address: string, key: string, value: unknown): Promise<{ books?: unknown; missing?: unknown; covers?: unknown }> {
    let answer: { status: number; text: string }
    try {
      answer = await this.#post(`${address}guncelle.php`, key, new Uint8Array(gzipSync(JSON.stringify(value))))
    } catch {
      throw new UserError('Siteye ulaşılamadı. İnternet bağlantısını denetleyin.')
    }
    if (answer.status === 403) throw new UserError('Site anahtarı kabul etmedi. Anahtarı denetleyin.')
    try {
      const read: unknown = JSON.parse(answer.text)
      if (answer.status === 200 && read && typeof read === 'object') return read
    } catch { /* not our answer */ }
    throw new UserError(`Site kataloğu kaydetmedi (${answer.status}).`)
  }
}

const hashOf = (file: CatalogFile): string => createHash('sha256').update(JSON.stringify({ ...file, at: '' })).digest('hex')
