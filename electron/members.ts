import { memberIdOf } from '../shared/labels.js'
import { clean, className, compareText, fold } from '../shared/text.js'
import type { Books, Copy, HistoryRow } from './books.js'
import { UserError } from './errors.js'
import type { ImportRow } from './excel.js'
import { addYears } from './loans.js'
import type { Store } from './store.js'

export type MemberType = 'student' | 'staff' | 'guest'
export interface MemberInput { type: MemberType; name: string; schoolNo?: string; className?: string; duty?: string; phone?: string; note?: string }
export interface Member extends Required<MemberInput> { id: number; active: number; loans: number; late: number }

export interface ImportPlan {
  add: ImportRow[]
  update: { id: number; name: string; before: string; after: string; row: ImportRow }[]
  same: number
  /** The number now belongs to someone else: the old member is closed, a new one is added. */
  reused: { id: number; before: string; row: ImportRow }[]
  /** Active students that are not in the list. */
  missing: { id: number; name: string; className: string; loans: number }[]
  problems: string[]
  /** False when the list looks like a part of the school (one class). */
  closeMissing: boolean
}

const MEMBER_SQL = `
  SELECT m.id, m.type, m.name, m.school_no AS schoolNo, m.class_name AS className, m.duty, m.phone, m.note, m.active, m.search,
    (SELECT count(*) FROM loans l WHERE l.member_id = m.id AND l.returned_at IS NULL AND l.cancelled_at IS NULL) AS loans,
    (SELECT count(*) FROM loans l WHERE l.member_id = m.id AND l.returned_at IS NULL AND l.cancelled_at IS NULL AND l.due_on < ?) AS late
  FROM members m`

export class Members {
  readonly #store: Store
  readonly #books: Books

  constructor(store: Store, books: Books) {
    this.#store = store
    this.#books = books
  }

  list(filter: { query?: string; type?: MemberType | ''; className?: string; active?: boolean } = {}): Member[] {
    const words = fold(filter.query ?? '').split(' ').filter(Boolean)
    const wanted = filter.active === false ? 0 : 1
    return this.#store.all<Member & { search: string }>(MEMBER_SQL, this.#store.today())
      .filter(row => row.active === wanted
        && (!filter.type || row.type === filter.type)
        && (!filter.className || row.className === filter.className)
        && words.every(word => (/^\d+$/.test(word) ? row.schoolNo.startsWith(word) || row.phone.includes(word) : row.search.includes(word))))
      .map(({ search: _search, ...member }) => member)
      .sort((a, b) => compareText(a.className, b.className) || compareText(a.name, b.name))
  }

  /** The picker on the lending screen: an exact school number comes first. */
  pick(query: string): Member[] {
    const text = clean(query)
    if (!text) return []
    const scanned = this.byCode(text)
    if (scanned) return [scanned]
    return this.list({ query: text }).sort((a, b) => Number(b.schoolNo === text) - Number(a.schoolNo === text)).slice(0, 12)
  }

  /** The member whose card or list barcode this is, or null. */
  byCode(code: string): Member | null {
    const id = memberIdOf(clean(code))
    return id && this.#store.get('SELECT 1 FROM members WHERE id = ?', id) ? this.one(id) : null
  }

  one(id: number): Member {
    const row = this.#store.get<Member & { search: string }>(`${MEMBER_SQL} WHERE m.id = ?`, this.#store.today(), id)
    if (!row) throw new UserError('Üye bulunamadı.')
    const { search: _search, ...member } = row
    return member
  }

  /** What the lending screen warns about: books out, overdue ones, and late returns within the last year. */
  standing(id: number): { member: Member; copies: Copy[]; lateReturns: number; longestLate: number } {
    const since = addYears(this.#store.today(), -1)
    const late = this.#books.history(`l.member_id = ? AND l.outcome = 'returned' AND l.returned_at >= ?`, id, since).filter(row => row.lateDays > 0)
    return {
      member: this.one(id),
      copies: this.#books.copies('l.member_id = ?', id),
      lateReturns: late.length,
      longestLate: Math.max(0, ...late.map(row => row.lateDays)),
    }
  }

  get(id: number): ReturnType<Members['standing']> & { history: HistoryRow[] } {
    return { ...this.standing(id), history: this.#books.history('l.member_id = ?', id) }
  }

  /**
   * İlişik kesme: who still has books. `group` is a class, "passive" (left or graduated), "staff", "guest" or
   * "" for every active student. A lost book counts until the copy is found again.
   */
  clearance(group: string): { id: number; name: string; schoolNo: string; className: string; active: number; books: string[]; lost: string[] }[] {
    const kinds: Record<string, { type?: MemberType; active: boolean }> = { passive: { active: false }, staff: { type: 'staff', active: true }, guest: { type: 'guest', active: true } }
    const members = this.list(kinds[group] ?? { type: 'student', className: group, active: true })
    const collect = (rows: { memberId: number; title: string }[]): Map<number, string[]> => {
      const byMember = new Map<number, string[]>()
      for (const row of rows) byMember.set(row.memberId, [...byMember.get(row.memberId) ?? [], row.title])
      return byMember
    }
    const out = collect(this.#books.copies('l.id IS NOT NULL').map(copy => ({ memberId: copy.loan!.memberId, title: copy.title })))
    const lost = collect(this.#store.all(`
      SELECT l.member_id AS memberId, b.title FROM loans l JOIN copies c ON c.id = l.copy_id JOIN books b ON b.id = c.book_id
      WHERE l.outcome = 'lost' AND l.cancelled_at IS NULL AND c.status = 'lost'
        AND l.id = (SELECT max(o.id) FROM loans o WHERE o.copy_id = c.id AND o.cancelled_at IS NULL)`))
    return members.map(({ id, name, schoolNo, className, active }) => ({ id, name, schoolNo, className, active, books: out.get(id) ?? [], lost: lost.get(id) ?? [] }))
  }

  classes(): string[] {
    return this.#store.all<{ name: string }>(`SELECT DISTINCT class_name AS name FROM members WHERE class_name <> '' AND active = 1`).map(row => row.name).sort(compareText)
  }

  #fields(input: MemberInput, id = 0) {
    const name = clean(input.name)
    if (!name) throw new UserError('Ad soyad boş olamaz.')
    if (!['student', 'staff', 'guest'].includes(input.type)) throw new UserError('Üye türünü seçin.')
    const student = input.type === 'student'
    const schoolNo = student ? clean(input.schoolNo) : ''
    if (student && !schoolNo) throw new UserError('Öğrencinin okul numarasını yazın.')
    if (student) {
      const other = this.#store.get<{ name: string }>(`SELECT name FROM members WHERE type = 'student' AND active = 1 AND school_no = ? AND id <> ?`, schoolNo, id)
      if (other) throw new UserError(`${schoolNo} numarası başka bir öğrencide: ${other.name}`)
    }
    if (input.type === 'guest' && !clean(input.phone)) throw new UserError('Dışarıdan gelen üyenin telefonunu yazın.')
    return {
      type: input.type,
      name,
      school_no: schoolNo,
      class_name: student ? className(input.className) : '',
      duty: input.type === 'staff' ? clean(input.duty) : '',
      phone: clean(input.phone),
      note: (input.note ?? '').trim(),
      search: fold(name),
    }
  }

  create(input: MemberInput): number {
    return this.#store.insert('members', this.#fields(input))
  }

  update(id: number, input: MemberInput): void {
    this.one(id)
    this.#store.update('members', id, this.#fields(input, id))
  }

  setActive(id: number, active: boolean): void {
    const member = this.one(id)
    if (active) this.#fields(member, id)
    this.#store.update('members', id, { active: active ? 1 : 0 })
  }

  remove(id: number): void {
    if (this.#store.get('SELECT 1 FROM loans WHERE member_id = ?', id)) throw new UserError('Ödünç geçmişi olan üye silinmez. Pasife alabilirsiniz.')
    this.#store.tx(() => {
      this.#store.run('DELETE FROM reservations WHERE member_id = ?', id)
      this.#store.run('DELETE FROM members WHERE id = ?', id)
    })
  }

  // ---- Excel'den alma ----

  plan(type: 'student' | 'staff', rows: ImportRow[]): ImportPlan {
    const plan: ImportPlan = { add: [], update: [], same: 0, reused: [], missing: [], problems: [], closeMissing: false }
    // An active record wins over an old closed one with the same number.
    const members = this.#store.all<Member & { search: string }>(`${MEMBER_SQL} WHERE m.type = ? ORDER BY m.active, m.id`, this.#store.today(), type)
    const keyOf = (row: { schoolNo: string; name: string }): string => (type === 'student' ? row.schoolNo : fold(row.name))
    const byKey = new Map(members.map(member => [keyOf(member), member]))
    const seen = new Map<string, ImportRow>()
    for (const row of rows) {
      const key = keyOf(row)
      const earlier = seen.get(key)
      if (earlier) {
        if (fold(earlier.name) !== fold(row.name)) plan.problems.push(`${row.schoolNo} numarası listede iki kişide: ${earlier.name}, ${row.name}. İlki alınır.`)
        continue
      }
      seen.set(key, row)
      const member = byKey.get(key)
      if (!member) {
        plan.add.push(row)
        continue
      }
      const words = new Set(member.search.split(' '))
      if (type === 'student' && !fold(row.name).split(' ').some(word => words.has(word))) {
        plan.reused.push({ id: member.id, before: `${member.name}${member.className ? ` (${member.className})` : ''}`, row })
        continue
      }
      const describe = (name: string, detail: string): string => [name, detail].filter(Boolean).join(', ')
      const detail = type === 'student' ? member.className : member.duty
      // An empty cell keeps what is recorded.
      const nextDetail = (type === 'student' ? row.className : row.duty) || detail
      const before = describe(member.name, detail) + (member.active ? '' : ' (pasif)')
      const after = describe(row.name, nextDetail)
      if (before === after) plan.same++
      else plan.update.push({ id: member.id, name: row.name, before, after, row })
    }
    if (type === 'student') {
      const reused = new Set(plan.reused.map(item => item.id))
      const active = members.filter(member => member.active)
      plan.missing = active.filter(member => !seen.has(member.schoolNo) && !reused.has(member.id))
        .map(({ id, name, className, loans }) => ({ id, name, className, loans }))
        .sort((a, b) => compareText(a.className, b.className) || compareText(a.name, b.name))
      plan.closeMissing = plan.missing.length <= active.length * 0.4
    }
    return plan
  }

  apply(type: 'student' | 'staff', rows: ImportRow[], closeMissing: boolean): { added: number; updated: number; closed: number } {
    return this.#store.tx(() => {
      const plan = this.plan(type, rows)
      const values = (row: ImportRow) => ({
        name: row.name,
        search: fold(row.name),
        ...(type === 'student' && row.className ? { class_name: row.className } : {}),
        ...(type === 'staff' && row.duty ? { duty: row.duty } : {}),
      })
      const close = [...plan.reused.map(item => item.id), ...(closeMissing ? plan.missing.map(item => item.id) : [])]
      for (const id of close) this.#store.update('members', id, { active: 0 })
      for (const item of plan.update) this.#store.update('members', item.id, { ...values(item.row), active: 1 })
      const added = [...plan.add, ...plan.reused.map(item => item.row)]
      for (const row of added) this.#store.insert('members', { type, school_no: type === 'student' ? row.schoolNo : '', ...values(row) })
      return { added: added.length, updated: plan.update.length, closed: close.length }
    })
  }
}
