import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'
import { Backups, checkBackup } from './backup.js'
import { Books } from './books.js'
import { UserError } from './errors.js'
import { Loans } from './loans.js'
import { Members } from './members.js'
import { readSettings, readValue, writeValue } from './settings.js'
import { Store } from './store.js'
import { Users, type User } from './users.js'

/** The open library: the database, its services, its backups and who is using it. */
export class Library {
  readonly file: string
  readonly backups: Backups
  store!: Store
  users!: Users
  books!: Books
  members!: Members
  loans!: Loans
  user: User | null = null
  locked = false
  /** Why the database could not be opened; only a restore works then. */
  problem = ''

  constructor(folder: string) {
    mkdirSync(folder, { recursive: true })
    this.file = path.join(folder, 'awlib.db')
    this.backups = new Backups(path.join(folder, 'yedekler'))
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
    this.members = new Members(this.store, this.books)
    this.loans = new Loans(this.store, this.books)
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
  }

  #copy(source: string, target: string): void {
    this.backups.copyFile(source, target)
    checkBackup(target)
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
