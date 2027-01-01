import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { deweyName, GROUPS, groupOf } from '../shared/dewey.js'
import { clean, compareText } from '../shared/text.js'
import type { Books } from './books.js'
import type { Covers } from './covers.js'
import { UserError } from './errors.js'
import { readSettings, readValue, writeValue } from './settings.js'
import type { Store } from './store.js'

/** Sends the packed catalogue; gives the answer's status and text. Throws when there is no connection. */
export type PostFile = (url: string, key: string, body: Uint8Array<ArrayBuffer>) => Promise<{ status: number; text: string }>

/** [title, author, Dewey number, main group, copies, copies on the shelf, places, publisher, year, ISBN, cover's name] */
export type CatalogBook = [string, string, string, string, number, number, string[], string, string, string, string]
export interface CatalogFile { version: 2; school: string; at: string; groups: [string, string][]; topics: Record<string, string>; books: CatalogBook[] }
/** Where the catalogue is and what opens it. `nextKey`: a new key the site may or may not have taken yet. */
export interface CatalogLink { address: string; key: string; nextKey: string }

/** All that sending needs, so it also works after the library was closed: the list and every cover picture in it, by name. */
export interface CatalogPack { link: CatalogLink; file: CatalogFile; images: Map<string, Uint8Array> }

/** Cover pictures sent in one request, before packing. */
const PART_BYTES = 1_000_000

const ADDRESS = 'https://www.madematik.com/kutuphane/'

/** This computer's part. `active`: this is the computer that updates the catalogue. */
interface Saved { active: boolean; auto: boolean; sentAt: string; sentHash: string; problem: string }
const EMPTY: Saved = { active: false, auto: true, sentAt: '', sentHash: '', problem: '' }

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

export function readLink(store: Store): CatalogLink {
  return { address: readValue(store, 'catalogAddress') ?? ADDRESS, key: readValue(store, 'catalogKey') ?? '', nextKey: readValue(store, 'catalogNextKey') ?? '' }
}

export function writeLink(store: Store, link: CatalogLink): void {
  store.tx(() => {
    writeValue(store, 'catalogAddress', link.address)
    writeValue(store, 'catalogKey', link.key)
    writeValue(store, 'catalogNextKey', link.nextKey)
  })
}

/**
 * The web catalogue. Its address and key are kept with the records, so a backup brings them back. Which computer
 * updates it is kept in a file of that computer: a copy of the library elsewhere must not write over the catalogue.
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
    const { active, auto, sentAt, sentHash, problem } = { ...this.#read(), ...change }
    writeFileSync(partial, JSON.stringify({ active, auto, sentAt, sentHash, problem }), { mode: 0o600 })
    renameSync(partial, this.#file)
  }

  /** The key itself never goes to the page. */
  state(store: Store): { address: string; hasKey: boolean; active: boolean; auto: boolean; sentAt: string; problem: string } {
    const { address, key } = readLink(store)
    const { active, auto, sentAt, problem } = this.#read()
    return { address, hasKey: key !== '', active: active && key !== '', auto, sentAt, problem }
  }

  save(store: Store, input: { address: string; key?: string; active: boolean; auto: boolean }): void {
    let url: URL
    try {
      url = new URL(clean(input.address))
    } catch {
      throw new UserError('Katalog adresi https:// ile başlayan bir adres olmalı.')
    }
    if (url.protocol !== 'https:' && url.hostname !== '127.0.0.1') throw new UserError('Katalog adresi https:// ile başlamalı.')
    const address = `${url.origin}${url.pathname.replace(/\/*$/, '/')}`
    const key = clean(input.key)
    const before = readLink(store)
    if (input.active && !key && !before.key) throw new UserError('Katalog anahtarını yazın.')
    // A key is given for one address; it must not be sent to another one.
    if (!key && before.key && address !== before.address) throw new UserError('Adres değişince anahtarı yeniden yazın.')
    writeLink(store, key ? { address, key, nextKey: '' } : { ...before, address })
    // Another computer may have updated the catalogue while this one did not: the next list goes in any case.
    const fresh = key || !this.#read().active
    this.#write({ active: input.active, auto: input.auto, ...(fresh ? { sentHash: '', problem: '' } : {}) })
  }

  /** Gives the site a new key; the old one, also in old backups, opens nothing any more. */
  async renew(store: Store): Promise<void> {
    if (!this.state(store).active) throw new UserError('Anahtarı yalnız kataloğu güncelleyen bilgisayar yeniler.')
    const link = readLink(store)
    // Written down before it is sent: if the answer is lost on the way, both keys are there to try.
    if (!link.nextKey) {
      link.nextKey = randomBytes(20).toString('hex').match(/.{8}/g)!.join('-')
      writeLink(store, link)
    }
    try {
      const answer = await this.#ask(link, { version: 2, key_hash: createHash('sha256').update(link.nextKey).digest('hex') })
      if (answer.key !== true) throw new UserError('Site yeni anahtarı kaydetmedi.')
    } catch (error) {
      if (error instanceof UserError && error.code === 'key') writeLink(store, { ...link, nextKey: '' })
      throw error
    }
    writeLink(store, { ...link, key: link.nextKey, nextKey: '' })
  }

  pack(store: Store, books: Books, covers: Covers): CatalogPack {
    if (!this.state(store).active) throw new UserError('Kataloğu bu bilgisayar güncellemiyor.')
    return { link: readLink(store), file: catalogFile(store, books, covers), images: covers.images() }
  }

  /** What sending as the program closes needs, read while the library is still open; null when there is nothing to send. */
  prepare(store: Store, books: Books, covers: Covers): CatalogPack | null {
    const { auto, sentHash, sentAt } = this.#read()
    if (!auto || !this.state(store).active) return null
    const pack = this.pack(store, books, covers)
    return hashOf(pack.file) === sentHash && sentAt.slice(0, 10) === store.today() ? null : pack
  }

  /** Sends the list, then the pictures the site says it does not have yet. */
  async send({ link, file, images }: CatalogPack): Promise<number> {
    try {
      const answer = await this.#ask(link, file)
      if (answer.books !== file.books.length) throw new UserError('Site kataloğu kaydetmedi.')
      let part: Record<string, string> = {}
      let size = 0
      const sendPart = async (): Promise<void> => {
        const count = Object.keys(part).length
        if (count > 0 && (await this.#ask(link, { version: 2, covers: part })).covers !== count) throw new UserError('Site kapak görsellerini kaydetmedi.')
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

  async #ask(link: CatalogLink, value: unknown): Promise<{ books?: unknown; missing?: unknown; covers?: unknown; key?: unknown }> {
    const body = new Uint8Array(gzipSync(JSON.stringify(value)))
    for (const key of [link.key, link.nextKey].filter(Boolean)) {
      let answer: { status: number; text: string }
      try {
        answer = await this.#post(`${link.address}guncelle.php`, key, body)
      } catch {
        throw new UserError('Siteye ulaşılamadı. İnternet bağlantısını denetleyin.')
      }
      if (answer.status === 403) continue
      try {
        const read: unknown = JSON.parse(answer.text)
        if (answer.status === 200 && read && typeof read === 'object') return read
      } catch { /* not our answer */ }
      throw new UserError(`Site kataloğu kaydetmedi (${answer.status}).`)
    }
    throw new UserError('Site anahtarı kabul etmedi. Anahtar yenilendiyse yenisi, yenilemeden sonra alınan yedeklerdedir.', 'key')
  }
}

const hashOf = (file: CatalogFile): string => createHash('sha256').update(JSON.stringify({ ...file, at: '' })).digest('hex')
