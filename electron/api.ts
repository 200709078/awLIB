import { daysBetween } from '../shared/dates.js'
import type { LabelSheet } from '../shared/labels.js'
import { clean } from '../shared/text.js'
import { BOOK_TEMPLATE, readBooks, type BookFile, type BookMap } from './booklist.js'
import type { BookInput, CopyInput, CopyStatus } from './books.js'
import { UserError } from './errors.js'
import { MEMBER_TEMPLATES, readList, writeTable, writeTemplate, type ColumnMap, type ImportFile, type Table } from './excel.js'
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

  let bookFile: { path: string; file: BookFile; origin: string } | null = null
  const openBooks = () => {
    if (!bookFile) throw new UserError('Önce dosya seçin.')
    return bookFile
  }
  const bookView = () => {
    const { file, origin } = openBooks()
    const { rows, ...rest } = file
    return { ...rest, origin, count: rows.length, plan: library.bookList.view(rows, origin) }
  }
  const save = async (title: string, name: string, write: (path: string) => void): Promise<boolean> => {
    const path = await shell.saveFile(title, name, [{ name: 'Excel', extensions: ['xlsx'] }])
    if (!path) return false
    try {
      write(path)
    } catch {
      throw new UserError('Dosya yazılamadı. Aynı dosya Excel\'de açık olabilir.')
    }
    return true
  }

  const session = {
    state: () => {
      const { phase } = library
      if (phase !== 'ready') return { phase, problem: library.problem, user: null, locked: false, users: [], settings: null }
      return { phase, problem: '', user: library.user, locked: library.locked, users: library.users.names(), settings: readSettings(library.store) }
    },
    setup: (input: { school: string; name: string; password: string }) => {
      if (library.phase !== 'setup') throw new UserError('Kurulum zaten yapılmış.')
      return library.store.tx(() => {
        saveSettings(library.store, { schoolName: input.school })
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
    memberByCode: (code: string) => library.members.byCode(code),
    standing: (memberId: number) => library.members.standing(memberId),
    dueOn: () => library.loans.dueOn(),
    lend: (copyId: number, memberId: number) => library.loans.lend(copyId, memberId, userId()),
    giveBack: (copyId: number) => library.loans.giveBack(copyId, userId()),
    extend: (copyId: number) => library.loans.extend(copyId, userId()),
    today: () => library.loans.today(),
    waiting: (bookId: number) => library.waiting.ofBook(bookId),
    waitingOf: (memberId: number) => library.waiting.ofMember(memberId),
    reserve: (bookId: number, memberId: number) => library.waiting.add(bookId, memberId, userId()),
    cancelWaiting: (id: number) => library.waiting.cancel(id),
    undo: (loanId: number, kind: Operation['kind']) => library.loans.undo(loanId, kind, userId()),
  }

  const books = {
    list: (filter: Parameters<typeof library.books.list>[0]) => library.books.list(filter),
    get: (id: number) => library.books.get(id),
    create: (book: BookInput, copy: CopyInput, evenIfSimilar: boolean) => library.books.create(book, copy, evenIfSimilar),
    update: (id: number, book: BookInput) => library.books.update(id, book),
    bulk: (copyIds: number[], change: Parameters<typeof library.books.bulk>[1]) => library.books.bulk(copyIds, change),
    undoBulk: (done: Parameters<typeof library.books.undoBulk>[0]) => library.books.undoBulk(done),
    addCopy: (bookId: number, copy: CopyInput) => library.books.addCopy(bookId, copy),
    updateCopy: (id: number, copy: CopyInput) => library.books.updateCopy(id, copy),
    setStatus: (id: number, status: CopyStatus) => library.books.setStatus(id, status, userId()),
    setLabelled: (ids: number[]) => library.books.setLabelled(ids),
    removeCopy: (id: number) => library.books.removeCopy(id),
    origins: () => library.books.origins(),
    fromOrigin: (origin: string) => library.books.fromOrigin(origin),
    sendBack: (origin: string) => library.books.sendBack(origin),
    undoSendBack: (ids: number[]) => library.books.undoSendBack(ids),
    shelves: () => library.books.shelves(),
    place: (copyId: number, shelfId: number | null) => library.books.place(copyId, shelfId),
    count: (shelfId: number, copyIds: number[]) => library.books.count(shelfId, copyIds),
  }

  const covers = {
    get: (bookId: number) => library.covers.get(bookId),
    set: (bookId: number, image: Uint8Array) => library.covers.set(bookId, image),
    remove: (bookId: number) => library.covers.remove(bookId),
    counts: () => library.covers.counts(),
    askNext: (after: number) => library.covers.askNext(after),
    askOne: (bookId: number, again?: boolean) => library.covers.askOne(bookId, again),
  }

  const intake = {
    list: () => library.intake.list(),
    scan: (code: string, target: Parameters<typeof library.intake.scan>[1]) => library.intake.scan(code, target),
    addCopy: (id: number) => library.intake.addCopy(id),
    remove: (id: number) => library.intake.remove(id),
    ask: () => library.intake.ask(),
    askAgain: () => library.intake.askAgain(),
    info: (code: string) => library.intake.info(code),
    save: (id: number, change: Parameters<typeof library.intake.save>[1]) => library.intake.save(id, change),
    saveFound: (ids: number[]) => library.intake.saveFound(ids),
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
    template: (type: 'student' | 'staff') => {
      const name = type === 'student' ? 'Öğrenciler' : 'Personel'
      return save('Boş şablonu kaydet', `awLIB ${name} şablonu.xlsx`, path => writeTemplate(path, name, MEMBER_TEMPLATES[type]))
    },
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

  const bookList = {
    template: () => save('Boş şablonu kaydet', 'awLIB Kitaplar şablonu.xlsx', path => writeTemplate(path, 'Kitaplar', BOOK_TEMPLATE)),
    open: async () => {
      const path = await shell.openFile('Kitap listesini seçin', EXCEL)
      if (!path) return null
      bookFile = { path, file: readBooks(path), origin: '' }
      return bookView()
    },
    remap: (map: BookMap) => {
      const open = openBooks()
      open.file = readBooks(open.path, map)
      return bookView()
    },
    /** Where the rows that say nothing about it came from. */
    setOrigin: (origin: string) => {
      openBooks().origin = clean(origin)
      return bookView()
    },
    /** The rows that will not be taken, with the reason, to be corrected and read again. */
    saveProblems: () => {
      const { file, origin } = openBooks()
      const { problems } = library.bookList.plan(file.rows, origin)
      const lines = new Map(problems.map(problem => [problem.row, problem.text]))
      return save('Alınmayacak satırları kaydet', 'Alınmayan kitaplar.xlsx', path => writeTable(path, {
        title: 'Alınmayan kitaplar', columns: [...file.columns, 'Sorun'],
        rows: [...lines].map(([row, text]) => [...file.columns.map((_, index) => row.cells[index] ?? ''), text]),
      }))
    },
    apply: (newShelves: boolean) => {
      const { file, origin } = openBooks()
      if (library.bookList.plan(file.rows, origin).groups.length === 0) throw new UserError('Listede alınacak kitap yok.')
      library.backups.safety(library.store)
      const result = library.bookList.apply(file.rows, origin, newShelves)
      bookFile = null
      return result
    },
  }

  const reports = {
    overdue: () => library.books.overdue(),
    waiting: () => library.waiting.all(),
    clearance: (group: string) => library.members.clearance(group),
    summary: () => library.books.summary(),
    bySubject: () => library.books.bySubject(),
    ranking: (kind: 'books' | 'students' | 'classes', from: string, to: string) => library.books.ranking(kind, from, to),
    exportTable: (table: Table) => save('Excel dosyası olarak kaydet', `${table.title}.xlsx`, path => writeTable(path, table)),
  }

  const settings = {
    save: (change: Partial<Settings>) => {
      if ('backupFolder' in change) throw new UserError('İkinci yedek yeri klasör seçilerek değiştirilir.')
      return saveSettings(library.store, change)
    },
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
    state: () => {
      const { active, auto, sentAt, problem } = library.catalog.state(library.store)
      // A computer without internet for a day is no news; a week is.
      const old = !sentAt || daysBetween(sentAt, library.store.today()) >= 7
      return { ...library.backupState(), catalogLate: active && auto && problem !== '' && old }
    },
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

  /** The web catalogue; only an administrator sets it up. */
  const catalog = {
    state: () => library.catalog.state(library.store),
    save: (input: Parameters<typeof library.catalog.save>[1]) => library.catalog.save(library.store, input),
    send: () => library.sendCatalog(),
    renewKey: () => library.renewCatalogKey(),
    open: () => shell.openExternal(library.catalog.state(library.store).address),
  }

  const update = {
    check: () => shell.checkUpdate(),
    install: () => shell.installUpdate(),
  }

  return { session, desk, books, covers, intake, members, importing, bookList, reports, settings, backup, catalog, update }
}

export type Api = ReturnType<typeof createApi>

/** Calls that work before a login or while the screen is locked. */
const OPEN = new Set(['session.state', 'session.setup', 'session.login', 'session.logout', 'session.unlock', 'session.recover', 'session.rescueList', 'session.rescue', 'session.openSite'])
const ADMIN = new Set([
  'importing.template', 'importing.open', 'importing.remap', 'importing.apply',
  'bookList.template', 'bookList.open', 'bookList.remap', 'bookList.setOrigin', 'bookList.saveProblems', 'bookList.apply',
  'backup.list', 'backup.chooseFolder', 'backup.clearFolder', 'backup.restore',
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
      if ((group === 'settings' || group === 'catalog' || ADMIN.has(name as string)) && library.user?.role !== 'admin') throw new UserError('Bu işlem için yönetici girişi gerekir.', 'admin')
    }
    return { ok: true, value: await calls[group]![method]!(...values) }
  } catch (error) {
    if (error instanceof UserError) return { ok: false, message: error.message, code: error.code, data: error.data }
    console.error(name, error)
    return { ok: false, message: 'Beklenmeyen bir hata oldu; işlem yapılmadı.', code: 'unexpected', data: null }
  }
}
