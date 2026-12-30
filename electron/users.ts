import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto'
import { clean, compareText, fold } from '../shared/text.js'
import { UserError } from './errors.js'
import { readValue, writeValue } from './settings.js'
import type { Store } from './store.js'

export type Role = 'admin' | 'staff'
export interface User { id: number; name: string; role: Role; active: number }

const RECOVERY = 'recovery'
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export function hashPassword(password: string): string {
  const salt = randomBytes(16)
  return `scrypt$${salt.toString('base64')}$${scryptSync(password, salt, 32).toString('base64')}`
}

export function checkPassword(password: string, stored: string): boolean {
  const [kind, salt, hash] = stored.split('$')
  if (kind !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64')
  return timingSafeEqual(scryptSync(password, Buffer.from(salt, 'base64'), expected.length), expected)
}

export class Users {
  readonly #store: Store
  /** Wrong tries by user, kept in memory: five in a row stop that user for half a minute. */
  readonly #tries = new Map<number, { count: number; until: number }>()

  constructor(store: Store) {
    this.#store = store
  }

  any(): boolean {
    return this.#store.get('SELECT 1 FROM users LIMIT 1') !== undefined
  }

  list(): User[] {
    return this.#store.all<User>('SELECT id, name, role, active FROM users')
      .sort((a, b) => b.active - a.active || compareText(a.name, b.name))
  }

  /** What the login screen shows. */
  names(): { id: number; name: string }[] {
    return this.list().filter(user => user.active).map(({ id, name }) => ({ id, name }))
  }

  login(id: number, password: string): User {
    const user = this.#check(id, password)
    this.#store.run('INSERT INTO logins (user_id, login_at) VALUES (?, ?)', id, this.#store.now())
    return user
  }

  /** The password of an active user, for a login or to open the lock. */
  verify(id: number, password: string): User {
    return this.#check(id, password)
  }

  #check(id: number, password: string): User {
    const now = this.#store.clock().getTime()
    const tries = this.#tries.get(id)
    if (tries && tries.until > now) throw new UserError(`Çok fazla yanlış deneme. ${Math.ceil((tries.until - now) / 1000)} saniye sonra yeniden deneyin.`)
    const row = this.#store.get<User & { password: string }>('SELECT id, name, role, active, password FROM users WHERE id = ? AND active = 1', id)
    if (!row || !checkPassword(password, row.password)) {
      const count = (tries?.count ?? 0) + 1
      this.#tries.set(id, { count: count >= 5 ? 0 : count, until: count >= 5 ? now + 30_000 : 0 })
      throw new UserError('Parola yanlış.')
    }
    this.#tries.delete(id)
    const { password: _password, ...user } = row
    return user
  }

  logout(id: number): void {
    this.#store.run(`UPDATE logins SET logout_at = ? WHERE id = (SELECT id FROM logins WHERE user_id = ? ORDER BY id DESC LIMIT 1) AND logout_at IS NULL`, this.#store.now(), id)
  }

  logins(limit = 200): { name: string; loginAt: string; logoutAt: string | null }[] {
    return this.#store.all('SELECT u.name, l.login_at AS loginAt, l.logout_at AS logoutAt FROM logins l JOIN users u ON u.id = l.user_id ORDER BY l.id DESC LIMIT ?', limit)
  }

  create(input: { name: string; role: Role; password: string }): number {
    return this.#store.insert('users', { ...this.#fields(input), password: this.#password(input.password) })
  }

  save(id: number, input: { name: string; role: Role; active: boolean; password?: string }): void {
    this.#store.tx(() => {
      const row = { ...this.#fields(input, id), active: input.active ? 1 : 0 }
      this.#store.update('users', id, input.password ? { ...row, password: this.#password(input.password) } : row)
      if (!this.#store.get(`SELECT 1 FROM users WHERE role = 'admin' AND active = 1`)) throw new UserError('En az bir etkin yönetici kalmalı.')
    })
  }

  changePassword(id: number, current: string, next: string): void {
    this.#check(id, current)
    this.#store.update('users', id, { password: this.#password(next) })
  }

  #fields(input: { name: string; role: Role }, id = 0): { name: string; role: Role } {
    const name = clean(input.name)
    if (!name) throw new UserError('Kullanıcı adı boş olamaz.')
    if (input.role !== 'admin' && input.role !== 'staff') throw new UserError('Yetki tanınmadı.')
    if (this.list().some(user => user.id !== id && fold(user.name) === fold(name))) throw new UserError('Bu adla bir kullanıcı var.')
    return { name, role: input.role }
  }

  #password(password: string): string {
    if (typeof password !== 'string' || password.length < 4) throw new UserError('Parola en az 4 karakter olmalı.')
    return hashPassword(password)
  }

  /** Makes a new recovery code, for an administrator who forgets the password; only its hash is kept. */
  newRecoveryCode(): string {
    const code = Array.from({ length: 16 }, () => LETTERS[randomInt(LETTERS.length)]).join('')
    writeValue(this.#store, RECOVERY, hashPassword(code))
    return code.match(/.{4}/g)!.join('-')
  }

  /** Gives an administrator a new password with the recovery code; the code is then replaced. */
  recover(code: string, password: string): { name: string; code: string } {
    const stored = readValue(this.#store, RECOVERY)
    const text = code.toLocaleUpperCase('en').replace(/[^A-Z0-9]/g, '')
    if (!stored || !checkPassword(text, stored)) throw new UserError('Kurtarma kodu yanlış.')
    const admin = this.#store.get<User>(`SELECT id, name FROM users WHERE role = 'admin' AND active = 1 ORDER BY id LIMIT 1`)
    if (!admin) throw new UserError('Etkin yönetici bulunamadı.')
    return this.#store.tx(() => {
      this.#store.update('users', admin.id, { password: this.#password(password) })
      this.#tries.delete(admin.id)
      return { name: admin.name, code: this.newRecoveryCode() }
    })
  }
}
