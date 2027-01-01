import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { answer, createApi } from '../dist-electron/electron/api.js'
import { Library } from '../dist-electron/electron/library.js'

/** A library in a folder of its own, set up, on 5 October 2026. */
export function open(t, { setup = true, fetchText, post, fetchBytes } = {}) {
  const folder = mkdtempSync(path.join(tmpdir(), 'awlib-test-'))
  const library = new Library(folder, fetchText, post, fetchBytes)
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
  if (setup) api.session.setup({ school: 'Bizim Lise', name: 'Yönetici', password: 'parola' })
  const day = (month, date, hour = 10) => { clock.now = new Date(month < 9 ? 2027 : 2026, month - 1, date, hour) }
  return { folder, library, api, call, picks, day, tick }
}

export function addBook(lib, title, options = {}) {
  return lib.library.books.create({ title, author: options.author ?? '', isbn: options.isbn ?? '', dewey: options.dewey ?? '' }, { origin: options.origin ?? '', barcode: options.barcode ?? '', shelfId: options.shelfId ?? null })
}

export const addStudent = (lib, name, schoolNo, className = '9/A') => lib.library.members.create({ type: 'student', name, schoolNo, className })

/** A small red JPEG; `mark` makes its content, and so its name, different. */
export const jpeg = (mark = '') => new Uint8Array(Buffer.concat([Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAAMAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCnRRRXOeuf/9k=', 'base64'), Buffer.from(mark.padEnd(1200, '.'))]))
