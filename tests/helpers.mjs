import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { answer, createApi } from '../dist-electron/electron/api.js'
import { Library } from '../dist-electron/electron/library.js'

/** A library in a folder of its own, set up with two schools, on 5 October 2026. */
export function open(t, { setup = true } = {}) {
  const folder = mkdtempSync(path.join(tmpdir(), 'awlib-test-'))
  const library = new Library(folder)
  const clock = { now: new Date(2026, 9, 5, 10, 0, 0) }
  const tick = () => { library.store.clock = () => clock.now }
  tick()
  const picks = { file: null, folder: null, save: null }
  const api = createApi(library, {
    openFile: async () => picks.file,
    openFolder: async () => picks.folder,
    saveFile: async () => picks.save,
    openExternal: async () => {},
    checkUpdate: async () => ({ kind: 'unknown', version: '0' }),
    installUpdate: async () => {},
  })
  const call = async (name, ...values) => {
    const result = await answer(api, library, name, values)
    if (!result.ok) throw Object.assign(new Error(result.message), { code: result.code, data: result.data })
    return result.value
  }
  t.after(() => {
    if (!library.problem) library.store.close()
    rmSync(folder, { recursive: true, force: true })
  })
  if (setup) api.session.setup({ schools: ['Bizim Lise', 'Öteki Lise'], name: 'Yönetici', password: 'parola' })
  const [ours, theirs] = setup ? library.books.schools().map(school => school.id) : []
  const day = (month, date, hour = 10) => { clock.now = new Date(month < 9 ? 2027 : 2026, month - 1, date, hour) }
  return { folder, library, api, call, picks, day, tick, ours, theirs }
}

export function addBook(lib, title, options = {}) {
  return lib.library.books.create({ title, author: options.author ?? '', isbn: options.isbn ?? '' }, { schoolId: options.schoolId ?? lib.ours, barcode: options.barcode ?? '', shelfId: options.shelfId ?? null })
}

export const addStudent = (lib, name, schoolNo, className = '9/A') => lib.library.members.create({ type: 'student', name, schoolNo, className })
