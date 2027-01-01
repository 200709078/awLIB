import { randomUUID } from 'node:crypto'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { dayOf, momentOf } from '../shared/dates.js'
import { UserError } from './errors.js'

/** "awLB": marks our own database files, so a restore refuses any other SQLite file. */
export const APPLICATION_ID = 0x61774c42

/**
 * One entry per released schema; an entry is never edited after release, a change is a new entry.
 * `uid` and `updated_at` are there for the web catalogue planned later.
 */
export const MIGRATIONS: string[] = [`
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE schools (
    id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE, name TEXT NOT NULL, updated_at TEXT NOT NULL
  ) STRICT;
  CREATE TABLE shelves (
    id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE, cabinet TEXT NOT NULL, shelf TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE (cabinet, shelf)
  ) STRICT;
  CREATE TABLE books (
    id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL, author TEXT NOT NULL DEFAULT '', publisher TEXT NOT NULL DEFAULT '', year TEXT NOT NULL DEFAULT '',
    isbn TEXT NOT NULL DEFAULT '', genre TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
    search TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX books_isbn ON books (isbn);
  CREATE TABLE copies (
    id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE,
    book_id INTEGER NOT NULL REFERENCES books (id), school_id INTEGER NOT NULL REFERENCES schools (id),
    barcode TEXT NOT NULL, barcode_key TEXT NOT NULL,
    shelf_id INTEGER REFERENCES shelves (id),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'lost', 'withdrawn')),
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX copies_barcode ON copies (barcode_key);
  CREATE INDEX copies_book ON copies (book_id);
  CREATE INDEX copies_shelf ON copies (shelf_id);
  CREATE TABLE members (
    id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL CHECK (type IN ('student', 'staff', 'guest')),
    name TEXT NOT NULL, school_no TEXT NOT NULL DEFAULT '', class_name TEXT NOT NULL DEFAULT '',
    duty TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1, search TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX members_no ON members (school_no);
  CREATE TABLE users (
    id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin', 'staff')), password TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  ) STRICT;
  CREATE TABLE logins (
    id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users (id), login_at TEXT NOT NULL, logout_at TEXT
  ) STRICT;
  CREATE TABLE loans (
    id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE,
    copy_id INTEGER NOT NULL REFERENCES copies (id), member_id INTEGER NOT NULL REFERENCES members (id),
    loaned_at TEXT NOT NULL, due_on TEXT NOT NULL, returned_at TEXT,
    outcome TEXT CHECK (outcome IN ('returned', 'lost')),
    loaned_by INTEGER REFERENCES users (id), returned_by INTEGER REFERENCES users (id),
    cancelled_at TEXT, cancelled_by INTEGER REFERENCES users (id), updated_at TEXT NOT NULL
  ) STRICT;
  CREATE UNIQUE INDEX loans_open ON loans (copy_id) WHERE returned_at IS NULL AND cancelled_at IS NULL;
  CREATE INDEX loans_copy ON loans (copy_id);
  CREATE INDEX loans_member ON loans (member_id);
`, `
  -- 2 (0.1.1): one library. The second school became a note on the copy, "origin"; empty means our own book.
  INSERT INTO settings (key, value) SELECT 'schoolName', json_quote(name) FROM schools ORDER BY id LIMIT 1;
  CREATE TABLE copies_new (
    id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE,
    book_id INTEGER NOT NULL REFERENCES books (id), origin TEXT NOT NULL DEFAULT '',
    barcode TEXT NOT NULL, barcode_key TEXT NOT NULL,
    shelf_id INTEGER REFERENCES shelves (id),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'lost', 'withdrawn')),
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  ) STRICT;
  INSERT INTO copies_new SELECT c.id, c.uid, c.book_id, CASE WHEN c.school_id = (SELECT min(id) FROM schools) THEN '' ELSE s.name END,
    c.barcode, c.barcode_key, c.shelf_id, c.status, c.created_at, c.updated_at FROM copies c JOIN schools s ON s.id = c.school_id;
  DROP TABLE copies;
  ALTER TABLE copies_new RENAME TO copies;
  CREATE INDEX copies_barcode ON copies (barcode_key);
  CREATE INDEX copies_book ON copies (book_id);
  CREATE INDEX copies_shelf ON copies (shelf_id);
  DROP TABLE schools;
`, `
  -- 3: the Dewey number takes the place of the free "genre", which is kept in the note.
  ALTER TABLE books ADD COLUMN dewey TEXT NOT NULL DEFAULT '';
  UPDATE books SET note = trim(note || char(10) || 'Tür: ' || genre, char(10)) WHERE genre <> '';
  ALTER TABLE books DROP COLUMN genre;
  -- A loan is extended once; extended_from is the day it was due before.
  ALTER TABLE loans ADD COLUMN extended_from TEXT;
  ALTER TABLE loans ADD COLUMN extended_at TEXT;
  ALTER TABLE loans ADD COLUMN extended_by INTEGER REFERENCES users (id);
  ALTER TABLE copies ADD COLUMN labelled_at TEXT;
  CREATE TABLE intake (
    id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE,
    isbn TEXT NOT NULL, barcode TEXT NOT NULL, copies INTEGER NOT NULL DEFAULT 1,
    shelf_id INTEGER NOT NULL REFERENCES shelves (id) ON DELETE CASCADE, dewey TEXT NOT NULL DEFAULT '', origin TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '', author TEXT NOT NULL DEFAULT '', publisher TEXT NOT NULL DEFAULT '', year TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL CHECK (state IN ('waiting', 'found', 'missing')),
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  ) STRICT;
`, `
  -- 4: members waiting for a book. loan_id is the loan that answered it, so undoing the loan brings the wait back.
  CREATE TABLE reservations (
    id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE,
    book_id INTEGER NOT NULL REFERENCES books (id), member_id INTEGER NOT NULL REFERENCES members (id),
    created_by INTEGER REFERENCES users (id), closed_at TEXT, loan_id INTEGER REFERENCES loans (id),
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  ) STRICT;
  CREATE UNIQUE INDEX reservations_open ON reservations (book_id, member_id) WHERE closed_at IS NULL;
  CREATE INDEX reservations_member ON reservations (member_id);
`, `
  -- 5: cover pictures. "none": asked and not found, or taken away; name is the file's name in the web catalogue.
  CREATE TABLE covers (
    book_id INTEGER PRIMARY KEY REFERENCES books (id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('web', 'own', 'none')),
    image BLOB, name TEXT NOT NULL, updated_at TEXT NOT NULL
  ) STRICT;
`]

export const SCHEMA_VERSION = MIGRATIONS.length

type Row = Record<string, SQLInputValue>

/** The open database, with the few query shapes the services use. */
export class Store {
  readonly path: string
  readonly db: DatabaseSync
  /** Tests replace the clock. */
  clock: () => Date = () => new Date()
  #inTransaction = false

  constructor(path: string) {
    this.path = path
    this.db = new DatabaseSync(path)
    try {
      // Foreign keys are off while a migration rebuilds a table; the pragma does nothing inside a transaction.
      this.db.exec('PRAGMA foreign_keys = OFF; PRAGMA busy_timeout = 3000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL')
      this.#migrate()
      this.db.exec('PRAGMA foreign_keys = ON')
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  #migrate(): void {
    const version = this.get<{ user_version: number }>('PRAGMA user_version')!.user_version
    if (version > SCHEMA_VERSION) throw new UserError('Bu kayıtlar awLIB\'in daha yeni bir sürümüyle oluşturulmuş. Önce programı güncelleyin.', 'newer')
    if (version > 0) {
      if (this.get<{ application_id: number }>('PRAGMA application_id')!.application_id !== APPLICATION_ID) throw new UserError('Dosya bir awLIB veritabanı değil.')
      if (this.get<{ quick_check: string }>('PRAGMA quick_check(1)')!.quick_check !== 'ok') throw new UserError('Veritabanı dosyası bozulmuş.')
    }
    for (let index = version; index < SCHEMA_VERSION; index++) {
      this.tx(() => {
        this.db.exec(MIGRATIONS[index]!)
        if (this.get('PRAGMA foreign_key_check')) throw new Error(`Migration ${index + 1} broke a reference.`)
        this.db.exec(`PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = ${index + 1}`)
      })
    }
  }

  close(): void {
    this.db.close()
  }

  all<T>(sql: string, ...values: SQLInputValue[]): T[] {
    return this.db.prepare(sql).all(...values).map(row => ({ ...row })) as T[]
  }

  get<T>(sql: string, ...values: SQLInputValue[]): T | undefined {
    const row = this.db.prepare(sql).get(...values)
    return row ? { ...row } as T : undefined
  }

  run(sql: string, ...values: SQLInputValue[]): number {
    return Number(this.db.prepare(sql).run(...values).changes)
  }

  /** Adds a row; `uid` and the stamps are filled in. Returns its id. */
  insert(table: string, row: Row, hasCreated = true): number {
    const full: Row = { ...row, uid: randomUUID(), updated_at: this.now() }
    if (hasCreated) full.created_at = this.now()
    const names = Object.keys(full)
    const result = this.db.prepare(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...Object.values(full))
    return Number(result.lastInsertRowid)
  }

  update(table: string, id: number, row: Row): void {
    const full: Row = { ...row, updated_at: this.now() }
    this.db.prepare(`UPDATE ${table} SET ${Object.keys(full).map(name => `${name} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(full), id)
  }

  /** All or nothing; a nested call joins the outer transaction. */
  tx<T>(work: () => T): T {
    if (this.#inTransaction) return work()
    this.db.exec('BEGIN IMMEDIATE')
    this.#inTransaction = true
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    } finally {
      this.#inTransaction = false
    }
  }

  now(): string {
    return momentOf(this.clock())
  }

  today(): string {
    return dayOf(this.clock())
  }
}
