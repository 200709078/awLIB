import type { LabelSheet } from '../shared/labels.js'
import type { BookInput, CopyInput, CopyStatus } from './books.js'
import { UserError } from './errors.js'
import { readList, writeTable, type ColumnMap, type ImportFile, type Table } from './excel.js'
import type { Library } from './library.js'
import type { Operation } from './loans.js'
import type { MemberInput, MemberType } from './members.js'
import { readSettings, saveSettings, type Settings } from './settings.js'
import type { UpdateState } from './updater.js'
import type { Role } from './users.js'

/** What only the desktop shell can do; tests give their own. */
export interface Shell {
  openFile(title: string, filters: { name: string; extensions: string[] }[]): Promise<string | null>
  openFolder(title: string): Promise<string | null>
  saveFile(title: string, name: string, filters: { name: string; extensions: string[] }[]): Promise<string | null>
  openExternal(url: string): Promise<void>
  checkUpdate(): Promise<UpdateState>
  installUpdate(): Promise<void>
}

export type { LabelSheet }

const EXCEL = [{ name: 'Excel ve CSV', extensions: ['xlsx', 'xls', 'csv'] }]
const BACKUP = [{ name: 'awLIB yedeği', extensions: ['awlib'] }]

/** Every call the page can make. `OPEN` and `ADMIN` below say who may make it. */
export function createApi(library: Library, shell: Shell) {
  const userId = (): number | null => library.user?.id ?? null
  /** The list being taken in; the page only sees what was read from it. */
  let imported: { path: string; type: 'student' | 'staff'; file: ImportFile } | null = null
  const importView = () => {
    if (!imported) throw new UserError('Önce dosya seçin.')
    const { rows, ...file } = imported.file
    return { ...file, type: imported.type, count: rows.length, plan: library.members.plan(imported.type, rows) }
  }

  const session = {
    state: () => {
      const { phase } = library
      if (phase !== 'ready') return { phase, problem: library.problem, user: null, locked: false, users: [], settings: null }
      return { phase, problem: '', user: library.user, locked: library.locked, users: library.users.names(), settings: readSettings(library.store) }
    },
    setup: (input: { schools: string[]; name: string; password: string }) => {
      if (library.phase !== 'setup') throw new UserError('Kurulum zaten yapılmış.')
      return library.store.tx(() => {
        const names = input.schools.filter(name => name.trim())
        if (names.length === 0) throw new UserError('Okulun adını yazın.')
        for (const name of names) library.books.saveSchool(null, name)
        const id = library.users.create({ name: input.name, role: 'admin', password: input.password })
        const code = library.users.newRecoveryCode()
        library.user = library.users.login(id, input.password)
        return { code }
      })
    },
    login: (id: number, password: string) => {
      const user = library.users.login(id, password)
      if (library.user) library.users.logout(library.user.id)
      library.user = user
      library.locked = false
    },
    logout: () => {
      if (library.user) library.users.logout(library.user.id)
      library.user = null
      library.locked = false
    },
    lock: () => {
      if (library.user) library.locked = true
    },
    unlock: (password: string) => {
      if (!library.user) throw new UserError('Giriş yapın.')
      library.users.verify(library.user.id, password)
      library.locked = false
    },
    recover: (code: string, password: string) => library.users.recover(code, password),
    changePassword: (current: string, next: string) => {
      if (!library.user) throw new UserError('Giriş yapın.')
      library.users.changePassword(library.user.id, current, next)
    },
    /** For a database that does not open: the backups on this computer, and putting one back. */
    rescueList: () => (library.phase === 'broken' ? library.backups.list() : []),
    rescue: async (name: string | null) => {
      if (library.phase !== 'broken') throw new UserError('Kayıtlar açık.')
      const file = name === null ? await shell.openFile('Yedek dosyası seçin', BACKUP) : library.backups.list().find(item => item.name === name)?.path
      if (!file) return false
      library.restore(file)
      return true
    },
    openSite: () => shell.openExternal('https://www.madematik.com'),
  }

  const desk = {
    find: (code: string) => library.books.find(code),
    copy: (id: number) => library.books.copy(id),
    pick: (query: string) => library.members.pick(query),
    standing: (memberId: number) => library.members.standing(memberId),
    dueOn: () => library.loans.dueOn(),
    lend: (copyId: number, memberId: number) => library.loans.lend(copyId, memberId, userId()),
    giveBack: (copyId: number) => library.loans.giveBack(copyId, userId()),
    today: () => library.loans.today(),
    undo: (loanId: number, kind: Operation['kind']) => library.loans.undo(loanId, kind, userId()),
  }

  const books = {
    list: (filter: Parameters<typeof library.books.list>[0]) => library.books.list(filter),
    get: (id: number) => library.books.get(id),
    genres: () => library.books.genres(),
    create: (book: BookInput, copy: CopyInput, evenIfSimilar: boolean) => library.books.create(book, copy, evenIfSimilar),
    update: (id: number, book: BookInput) => library.books.update(id, book),
    addCopy: (bookId: number, copy: CopyInput) => library.books.addCopy(bookId, copy),
    updateCopy: (id: number, copy: CopyInput) => library.books.updateCopy(id, copy),
    setStatus: (id: number, status: CopyStatus) => library.books.setStatus(id, status, userId()),
    removeCopy: (id: number) => library.books.removeCopy(id),
    schools: () => library.books.schools(),
    shelves: () => library.books.shelves(),
    place: (copyId: number, shelfId: number | null) => library.books.place(copyId, shelfId),
    count: (shelfId: number, copyIds: number[]) => library.books.count(shelfId, copyIds),
  }

  const members = {
    list: (filter: Parameters<typeof library.members.list>[0]) => library.members.list(filter),
    get: (id: number) => library.members.get(id),
    classes: () => library.members.classes(),
    create: (input: MemberInput) => library.members.create(input),
    update: (id: number, input: MemberInput) => library.members.update(id, input),
    setActive: (id: number, active: boolean) => library.members.setActive(id, active),
    remove: (id: number) => library.members.remove(id),
  }

  const importing = {
    open: async (type: Exclude<MemberType, 'guest'>) => {
      const path = await shell.openFile('Listeyi seçin', EXCEL)
      if (!path) return null
      imported = { path, type, file: readList(path, type) }
      return importView()
    },
    remap: (map: ColumnMap) => {
      if (!imported) throw new UserError('Önce dosya seçin.')
      imported.file = readList(imported.path, imported.type, map)
      return importView()
    },
    apply: (closeMissing: boolean) => {
      if (!imported) throw new UserError('Önce dosya seçin.')
      if (imported.file.rows.length === 0) throw new UserError('Listede alınacak kişi yok.')
      library.backups.safety(library.store)
      const result = library.members.apply(imported.type, imported.file.rows, closeMissing)
      imported = null
      return result
    },
  }

  const reports = {
    overdue: () => library.books.overdue(),
    summary: () => library.books.summary(),
    ranking: (kind: 'books' | 'students' | 'classes', from: string, to: string) => library.books.ranking(kind, from, to),
    exportTable: async (table: Table) => {
      const path = await shell.saveFile('Excel dosyası olarak kaydet', `${table.title}.xlsx`, [{ name: 'Excel', extensions: ['xlsx'] }])
      if (!path) return false
      try {
        writeTable(path, table)
      } catch {
        throw new UserError('Dosya yazılamadı. Aynı dosya Excel\'de açık olabilir.')
      }
      return true
    },
  }

  const settings = {
    save: (change: Partial<Settings>) => {
      if ('backupFolder' in change) throw new UserError('İkinci yedek yeri klasör seçilerek değiştirilir.')
      return saveSettings(library.store, change)
    },
    saveSchool: (id: number | null, name: string) => library.books.saveSchool(id, name),
    removeSchool: (id: number) => library.books.removeSchool(id),
    addCabinet: (cabinet: string, count: number) => library.books.addCabinet(cabinet, count),
    removeShelf: (id: number) => library.books.removeShelf(id),
    users: () => library.users.list(),
    createUser: (input: { name: string; role: Role; password: string }) => library.users.create(input),
    saveUser: (id: number, input: { name: string; role: Role; active: boolean; password?: string }) => {
      library.users.save(id, input)
      if (library.user?.id === id) library.user = library.users.list().find(user => user.id === id && user.active) ?? null
    },
    logins: () => library.users.logins(),
    newRecoveryCode: () => library.users.newRecoveryCode(),
  }

  const backup = {
    state: () => library.backupState(),
    now: () => library.backup(),
    list: () => library.backups.list(),
    chooseFolder: async () => {
      const folder = await shell.openFolder('İkinci yedek yeri (USB bellek ya da ağ klasörü)')
      if (!folder) return null
      saveSettings(library.store, { backupFolder: folder })
      return library.backup()
    },
    clearFolder: () => {
      saveSettings(library.store, { backupFolder: '' })
    },
    /** A backup of this computer by name, or a file the administrator picks. */
    restore: async (name: string | null) => {
      const file = name === null ? await shell.openFile('Yedek dosyası seçin', BACKUP) : library.backups.list().find(item => item.name === name)?.path
      if (!file) return false
      library.restore(file)
      return true
    },
  }

  const update = {
    check: () => shell.checkUpdate(),
    install: () => shell.installUpdate(),
  }

  return { session, desk, books, members, importing, reports, settings, backup, update }
}

export type Api = ReturnType<typeof createApi>

/** Calls that work before a login or while the screen is locked. */
const OPEN = new Set(['session.state', 'session.setup', 'session.login', 'session.logout', 'session.unlock', 'session.recover', 'session.rescueList', 'session.rescue', 'session.openSite'])
const ADMIN = new Set([
  'importing.open', 'importing.remap', 'importing.apply', 'backup.list', 'backup.chooseFolder', 'backup.clearFolder', 'backup.restore',
])

export type Answer = { ok: true; value: unknown } | { ok: false; message: string; code: string; data: unknown }

/** Runs one call from the page: checks the name and the right, and turns errors into answers. */
export async function answer(api: Api, library: Library, name: unknown, values: unknown[]): Promise<Answer> {
  try {
    const [group, method] = typeof name === 'string' ? name.split('.') : []
    const calls = api as unknown as Record<string, Record<string, (...values: unknown[]) => unknown>>
    if (!group || !method || !Object.hasOwn(calls, group) || !Object.hasOwn(calls[group]!, method)) throw new UserError('Bilinmeyen işlem.')
    if (!OPEN.has(name as string)) {
      if (library.phase !== 'ready') throw new UserError('Kayıtlar açık değil.', 'session')
      if (library.locked) throw new UserError('Ekran kilitli.', 'session')
      if (!library.user && readSettings(library.store).loginRequired) throw new UserError('Giriş yapın.', 'session')
      if ((group === 'settings' || ADMIN.has(name as string)) && library.user?.role !== 'admin') throw new UserError('Bu işlem için yönetici girişi gerekir.', 'admin')
    }
    return { ok: true, value: await calls[group]![method]!(...values) }
  } catch (error) {
    if (error instanceof UserError) return { ok: false, message: error.message, code: error.code, data: error.data }
    console.error(name, error)
    return { ok: false, message: 'Beklenmeyen bir hata oldu; işlem yapılmadı.', code: 'unexpected', data: null }
  }
}
