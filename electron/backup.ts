import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { momentOf } from '../shared/dates.js'
import { UserError } from './errors.js'
import { APPLICATION_ID, SCHEMA_VERSION, type Store } from './store.js'

export interface BackupFile { path: string; name: string; at: string; size: number; kind: 'daily' | 'safety' }

const DAILY = /^awLIB_\d{4}-\d{2}-\d{2}\.awlib$/
const SAFETY = /^awLIB_once_\d{4}-\d{2}-\d{2}_\d{6}\.awlib$/
const KEEP_DAILY = 30
const KEEP_SAFETY = 5

/** Our own files of one kind in a folder, newest first. Files of other names are never touched. */
function files(folder: string, pattern: RegExp): string[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder).filter(name => pattern.test(name)).sort().reverse()
}

/** Writes a whole, checked copy: first beside the target, then in its place. */
export function writeBackup(store: Store, target: string): void {
  const partial = `${target}.yazılıyor`
  rmSync(partial, { force: true })
  try {
    store.db.prepare('VACUUM INTO ?').run(partial)
    checkBackup(partial)
    renameSync(partial, target)
  } finally {
    rmSync(partial, { force: true })
  }
}

/** Throws unless the file is a sound awLIB database this version can open. */
export function checkBackup(file: string): void {
  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(file, { readOnly: true })
    const value = (name: string): unknown => Object.values(db!.prepare(`PRAGMA ${name}`).get()!)[0]
    if (value('application_id') !== APPLICATION_ID) throw new UserError('Dosya bir awLIB yedeği değil.')
    if ((value('user_version') as number) > SCHEMA_VERSION) throw new UserError('Yedek, awLIB\'in daha yeni bir sürümüyle alınmış. Önce programı güncelleyin.')
    if (value('integrity_check') !== 'ok') throw new UserError('Yedek dosyası bozuk.')
  } catch (error) {
    if (error instanceof UserError) throw error
    throw new UserError('Dosya bir awLIB yedeği değil ya da okunamıyor.')
  } finally {
    db?.close()
  }
}

export class Backups {
  readonly folder: string
  constructor(folder: string) {
    this.folder = folder
  }

  list(folder = this.folder): BackupFile[] {
    const describe = (name: string, kind: BackupFile['kind']): BackupFile => {
      const file = path.join(folder, name)
      const stat = statSync(file)
      return { path: file, name, at: momentOf(stat.mtime), size: stat.size, kind }
    }
    return [...files(folder, DAILY).map(name => describe(name, 'daily')), ...files(folder, SAFETY).map(name => describe(name, 'safety'))]
      .sort((a, b) => (a.at < b.at ? 1 : -1))
  }

  /** Today's backup; a later one on the same day replaces it. The last 30 stay. */
  daily(store: Store): string {
    mkdirSync(this.folder, { recursive: true })
    const target = path.join(this.folder, `awLIB_${store.today()}.awlib`)
    writeBackup(store, target)
    this.#prune(this.folder, DAILY, KEEP_DAILY)
    return target
  }

  hasToday(store: Store): boolean {
    return existsSync(path.join(this.folder, `awLIB_${store.today()}.awlib`))
  }

  /** The state just before a restore or an update. */
  safety(store: Store): string {
    mkdirSync(this.folder, { recursive: true })
    const target = path.join(this.folder, `awLIB_once_${store.now().replace('T', '_').replaceAll(':', '')}.awlib`)
    writeBackup(store, target)
    this.#prune(this.folder, SAFETY, KEEP_SAFETY)
    return target
  }

  /** Copies a daily backup to the second place (a USB stick, a network folder). */
  copyTo(file: string, folder: string): void {
    if (!existsSync(folder)) throw new UserError('İkinci yedek yeri bulunamadı. USB bellek takılı mı?')
    const target = path.join(folder, path.basename(file))
    const partial = `${target}.yazılıyor`
    try {
      copyFileSync(file, partial)
      checkBackup(partial)
      renameSync(partial, target)
      this.#prune(folder, DAILY, KEEP_DAILY)
    } catch (error) {
      rmSync(partial, { force: true })
      throw error instanceof UserError ? error : new UserError('İkinci yedek yerine yazılamadı. Yer dolu ya da korumalı olabilir.')
    }
  }

  copyFile(source: string, target: string): void {
    try {
      copyFileSync(source, target)
    } catch {
      throw new UserError('Yedek dosyası okunamadı.')
    }
  }

  #prune(folder: string, pattern: RegExp, keep: number): void {
    for (const name of files(folder, pattern).slice(keep)) rmSync(path.join(folder, name), { force: true })
  }
}
