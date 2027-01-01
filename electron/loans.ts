import { addDays } from '../shared/dates.js'
import type { Books, Copy } from './books.js'
import { UserError } from './errors.js'
import { readSettings } from './settings.js'
import type { Store } from './store.js'

/** The same day some years away; 29 February becomes 1 March. */
export function addYears(day: string, count: number): string {
  return addDays(`${Number(day.slice(0, 4)) + count}${day.slice(4)}`, 0)
}

export interface Operation {
  loanId: number
  kind: 'loan' | 'return' | 'lost' | 'extend'
  at: string
  title: string
  barcode: string
  member: string
  className: string
  by: string | null
  undoable: boolean
}

export class Loans {
  readonly #store: Store
  readonly #books: Books

  constructor(store: Store, books: Books) {
    this.#store = store
    this.#books = books
  }

  dueOn(): string {
    return addDays(this.#store.today(), readSettings(this.#store).loanDays)
  }

  /** Warnings (overdue books, the limit) are the screen's; they never stop a loan. */
  lend(copyId: number, memberId: number, userId: number | null): Copy {
    return this.#store.tx(() => {
      const copy = this.#books.copy(copyId)
      if (copy.loan) throw new UserError(`Kitap zaten ödünçte: ${copy.loan.member}`)
      if (copy.status !== 'active') throw new UserError('Kayıp ya da ayrılmış kitap ödünç verilmez. Önce durumunu düzeltin.')
      const member = this.#store.get<{ active: number }>('SELECT active FROM members WHERE id = ?', memberId)
      if (!member) throw new UserError('Üye bulunamadı.')
      if (!member.active) throw new UserError('Üye pasif. Önce üyeyi etkinleştirin.')
      const loanId = this.#store.insert('loans', { copy_id: copyId, member_id: memberId, loaned_at: this.#store.now(), due_on: this.dueOn(), loaned_by: userId }, false)
      // The member got the book they were waiting for.
      this.#store.run('UPDATE reservations SET closed_at = ?, loan_id = ?, updated_at = ? WHERE book_id = ? AND member_id = ? AND closed_at IS NULL', this.#store.now(), loanId, this.#store.now(), copy.bookId, memberId)
      return this.#books.copy(copyId)
    })
  }

  giveBack(copyId: number, userId: number | null): Copy {
    return this.#store.tx(() => {
      const copy = this.#books.copy(copyId)
      if (!copy.loan) throw new UserError('Kitap ödünçte görünmüyor.')
      this.#store.update('loans', copy.loan.id, { returned_at: this.#store.now(), outcome: 'returned', returned_by: userId })
      return copy
    })
  }

  /** Moves the due day once; the days are added to the old due day, not to today. */
  extend(copyId: number, userId: number | null): Copy {
    return this.#store.tx(() => {
      const { loan } = this.#books.copy(copyId)
      const { extendDays } = readSettings(this.#store)
      if (!loan) throw new UserError('Kitap ödünçte görünmüyor.')
      if (extendDays === 0) throw new UserError('Süre uzatma ayarlardan kapatılmış.')
      if (loan.extended) throw new UserError('Süre bir kez uzatılabilir; bu ödünç uzatılmış.')
      const due = addDays(loan.dueOn, extendDays)
      if (due < this.#store.today()) throw new UserError('Kitap çok gecikmiş; süre uzatılsa da bugünden önce bitiyor.')
      this.#store.update('loans', loan.id, { due_on: due, extended_from: loan.dueOn, extended_at: this.#store.now(), extended_by: userId })
      return this.#books.copy(copyId)
    })
  }

  /** Today's loans and returns, newest first. */
  today(): Operation[] {
    const today = this.#store.today()
    const rows = this.#books.history('(l.loaned_at >= ?1 OR l.returned_at >= ?1 OR l.extended_at >= ?1)', today)
    const open = new Set(this.#store.all<{ id: number }>('SELECT copy_id AS id FROM loans WHERE returned_at IS NULL AND cancelled_at IS NULL').map(row => row.id))
    return rows.flatMap(row => {
      const base = { loanId: row.id, title: row.title, barcode: row.barcode, member: row.member, className: row.className }
      const operations: Operation[] = []
      if (row.returnedAt && row.returnedAt >= today) {
        operations.push({ ...base, kind: row.outcome === 'lost' ? 'lost' : 'return', at: row.returnedAt, by: row.returnedBy, undoable: !open.has(row.copyId) })
      }
      if (row.extendedAt && row.extendedAt >= today) operations.push({ ...base, kind: 'extend', at: row.extendedAt, by: row.extendedBy, undoable: row.returnedAt === null })
      if (row.loanedAt >= today) operations.push({ ...base, kind: 'loan', at: row.loanedAt, by: row.loanedBy, undoable: row.returnedAt === null && row.extendedAt === null })
      return operations
    }).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.loanId - a.loanId))
  }

  /** Takes back a loan or a return made today by mistake. */
  undo(loanId: number, kind: Operation['kind'], userId: number | null): void {
    this.#store.tx(() => {
      const operation = this.today().find(item => item.loanId === loanId && item.kind === kind)
      if (!operation) throw new UserError('Yalnız bugünkü işlemler geri alınabilir.')
      if (!operation.undoable) throw new UserError('Bu işlemden sonra kitapla başka işlem yapılmış. Önce onu geri alın.')
      if (kind === 'loan') {
        this.#store.update('loans', loanId, { cancelled_at: this.#store.now(), cancelled_by: userId })
        // Unless the member asked for the book again meanwhile.
        this.#store.run(`UPDATE reservations SET closed_at = NULL, loan_id = NULL, updated_at = ? WHERE loan_id = ?
          AND NOT EXISTS (SELECT 1 FROM reservations o WHERE o.book_id = reservations.book_id AND o.member_id = reservations.member_id AND o.closed_at IS NULL)`, this.#store.now(), loanId)
        return
      }
      if (kind === 'extend') {
        const { from } = this.#store.get<{ from: string }>('SELECT extended_from AS "from" FROM loans WHERE id = ?', loanId)!
        this.#store.update('loans', loanId, { due_on: from, extended_from: null, extended_at: null, extended_by: null })
        return
      }
      this.#store.update('loans', loanId, { returned_at: null, outcome: null, returned_by: null })
      if (kind === 'lost') {
        const { copyId } = this.#store.get<{ copyId: number }>('SELECT copy_id AS copyId FROM loans WHERE id = ?', loanId)!
        this.#store.update('copies', copyId, { status: 'active' })
      }
    })
  }
}
