import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'
import { Backups, checkBackup } from './backup.js'
import { BookList } from './booklist.js'
import { Books } from './books.js'
import { Catalog, type CatalogPack, type PostFile, readLink, writeLink } from './catalog.js'
import { Covers } from './covers.js'
import { UserError } from './errors.js'
import { Intake } from './intake.js'
import type { FetchBytes, FetchText } from './lookup.js'
import { Loans } from './loans.js'
import { Members } from './members.js'
import { readSettings, readValue, writeValue } from './settings.js'
import { Store } from './store.js'
import { Users, type User } from './users.js'
import { WaitingList } from './waiting.js'

/** The open library: the database, its services, its backups and who is using it. */
export class Library {
  readonly file: string
  readonly backups: Backups
  readonly catalog: Catalog
  store!: Store
  users!: Users
  books!: Books
  bookList!: BookList
  members!: Members
  loans!: Loans
  intake!: Intake
  waiting!: WaitingList
  covers!: Covers
  readonly #fetchText: FetchText
  readonly #fetchBytes: FetchBytes
  user: User | null = null
  locked = false
  /** Why the database could not be opened; only a restore works then. */
  problem = ''

  /** `fetchText` reaches the internet for book information; without it every question goes unanswered. */
  constructor(folder: string, fetchText: FetchText = () => Promise.reject(new Error('offline')), post: PostFile = () => Promise.reject(new Error('offline')), fetchBytes: FetchBytes = () => Promise.reject(new Error('offline'))) {
    this.#fetchText = fetchText
    this.#fetchBytes = fetchBytes
    mkdirSync(folder, { recursive: true })
    this.file = path.join(folder, 'awlib.db')
    this.backups = new Backups(path.join(folder, 'yedekler'))
    this.catalog = new Catalog(folder, post)
    this.#open()
  }

  #open(): void {
    this.problem = ''
    this.user = null
    this.locked = false
    try {
      this.store = new Store(this.file)
    } catch (error) {
      this.problem = error instanceof UserError ? error.message : 'Kayıt dosyası açılamadı.'
      return
    }
    this.users = new Users(this.store)
    this.books = new Books(this.store)
    this.bookList = new BookList(this.store, this.books)
    this.members = new Members(this.store, this.books)
    this.loans = new Loans(this.store, this.books)
    this.waiting = new WaitingList(this.store, this.books)
    this.covers = new Covers(this.store, this.#fetchText, this.#fetchBytes)
    this.intake = new Intake(this.store, this.books, this.#fetchText)
  }

  get phase(): 'broken' | 'setup' | 'ready' {
    return this.problem ? 'broken' : this.users.any() ? 'ready' : 'setup'
  }

  // ---- Yedekleme ----

  /** Today's backup and its copy at the second place; the second one's failure is noted, not thrown. */
  backup(): { secondProblem: string } {
    const file = this.backups.daily(this.store)
    const folder = readSettings(this.store).backupFolder
    if (!folder) return { secondProblem: '' }
    let secondProblem = ''
    try {
      this.backups.copyTo(file, folder)
      writeValue(this.store, 'secondBackupAt', this.store.now())
    } catch (error) {
      secondProblem = (error as Error).message
    }
    writeValue(this.store, 'secondBackupProblem', secondProblem)
    return { secondProblem }
  }

  backupState(): { last: string; folder: string; secondLast: string; secondProblem: string } {
    return {
      last: this.backups.list().find(file => file.kind === 'daily')?.at ?? '',
      folder: readSettings(this.store).backupFolder,
      secondLast: readValue(this.store, 'secondBackupAt') ?? '',
      secondProblem: readValue(this.store, 'secondBackupProblem') ?? '',
    }
  }

  /** Puts a backup in the database's place. The state before it is kept, and comes back if the backup does not open. */
  restore(source: string): void {
    checkBackup(source)
    const wasBroken = this.problem !== ''
    // Copied and checked before anything is touched: the source may be on a stick that is pulled out.
    const incoming = `${this.file}.gelen`
    const aside = `${this.file}.once`
    rmSync(incoming, { force: true })
    this.#copy(source, incoming)
    // The key may have been renewed after the backup was taken; the computer that updates the catalogue keeps its own.
    const link = !wasBroken && this.catalog.state(this.store).active ? readLink(this.store) : null
    if (!wasBroken) {
      this.backups.safety(this.store)
      if (this.user) this.users.logout(this.user.id)
      this.store.close()
    }
    const kept = wasBroken ? `${this.file}.bozuk-${Date.now()}` : aside
    rmSync(aside, { force: true })
    // The write-ahead files belong to the old database; they must not meet the new one.
    for (const end of ['-wal', '-shm']) if (existsSync(this.file + end)) renameSync(this.file + end, kept + end)
    if (existsSync(this.file)) renameSync(this.file, kept)
    renameSync(incoming, this.file)
    this.#open()
    if (this.problem && !wasBroken) {
      const problem = this.problem
      for (const end of ['-wal', '-shm', '']) rmSync(this.file + end, { force: true })
      for (const end of ['-wal', '-shm', '']) if (existsSync(kept + end)) renameSync(kept + end, this.file + end)
      this.#open()
      throw new UserError(`Yedek açılamadı, eski kayıtlar geri kondu. ${problem}`)
    }
    if (!wasBroken) for (const end of ['-wal', '-shm', '']) rmSync(kept + end, { force: true })
    if (link) writeLink(this.store, link)
  }

  #copy(source: string, target: string): void {
    this.backups.copyFile(source, target)
    checkBackup(target)
  }

  /** Sends the web catalogue now; gives how many books it has. */
  async sendCatalog(): Promise<number> {
    return this.catalog.send(this.catalog.pack(this.store, this.books, this.covers))
  }

  /** A new key for the catalogue, and a backup that has it. */
  async renewCatalogKey(): Promise<void> {
    await this.catalog.renew(this.store)
    this.backup()
  }

  /** Closes the library and gives the catalogue that still has to be sent, if any: the records are safe before the internet is waited for. */
  closeWithCatalog(): CatalogPack | null {
    let pack: CatalogPack | null = null
    try {
      if (this.phase === 'ready') pack = this.catalog.prepare(this.store, this.books, this.covers)
    } catch (error) {
      console.error(error)
    }
    this.close()
    return pack
  }

  close(): void {
    if (this.problem) return
    if (this.phase === 'ready') {
      if (this.user) this.users.logout(this.user.id)
      try {
        this.backup()
      } catch (error) {
        console.error(error)
      }
    }
    this.store.close()
    this.problem = 'Kapandı.'
  }
}
