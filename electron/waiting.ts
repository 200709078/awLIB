import type { Books } from './books.js'
import { UserError } from './errors.js'
import type { Store } from './store.js'

/** A member waiting for a book (any copy of it); the oldest comes first. */
export interface Waiting {
  id: number
  bookId: number
  title: string
  author: string
  memberId: number
  member: string
  className: string
  since: string
  by: string | null
}

/** Ayırtma: a waiting list only warns, it never stops a loan (like every other warning). */
export class WaitingList {
  readonly #store: Store
  readonly #books: Books

  constructor(store: Store, books: Books) {
    this.#store = store
    this.#books = books
  }

  #rows(where: string, ...values: number[]): Waiting[] {
    return this.#store.all<Waiting>(`
      SELECT r.id, r.book_id AS bookId, b.title, b.author, r.member_id AS memberId, m.name AS member, m.class_name AS className, r.created_at AS since, u.name AS "by"
      FROM reservations r JOIN books b ON b.id = r.book_id JOIN members m ON m.id = r.member_id LEFT JOIN users u ON u.id = r.created_by
      WHERE r.closed_at IS NULL AND m.active = 1 AND ${where} ORDER BY r.created_at, r.id`, ...values)
  }

  ofBook(bookId: number): Waiting[] {
    return this.#rows('r.book_id = ?', bookId)
  }

  ofMember(memberId: number): Waiting[] {
    return this.#rows('r.member_id = ?', memberId)
  }

  /** Every waiting member, with what the book's copies are doing now. */
  all(): (Waiting & { inside: number; dueOn: string })[] {
    return this.#rows('1').map(row => {
      const copies = this.#books.copies(`c.book_id = ? AND c.status = 'active'`, row.bookId)
      return { ...row, inside: copies.filter(copy => !copy.loan).length, dueOn: copies.flatMap(copy => copy.loan?.dueOn ?? []).sort()[0] ?? '' }
    })
  }

  add(bookId: number, memberId: number, userId: number | null): void {
    this.#store.tx(() => {
      const { copies } = this.#books.get(bookId)
      const member = this.#store.get<{ active: number }>('SELECT active FROM members WHERE id = ?', memberId)
      if (!member) throw new UserError('Üye bulunamadı.')
      if (!member.active) throw new UserError('Üye pasif. Önce üyeyi etkinleştirin.')
      const usable = copies.filter(copy => copy.status === 'active')
      if (usable.length === 0) throw new UserError('Bu kitabın kütüphanede kopyası yok; ayırtılamaz.')
      if (usable.some(copy => copy.loan?.memberId === memberId)) throw new UserError('Kitap zaten bu üyenin üzerinde.')
      const waiting = this.ofBook(bookId)
      if (waiting.some(row => row.memberId === memberId)) throw new UserError('Bu üye kitabı zaten ayırtmış.')
      if (usable.filter(copy => !copy.loan).length > waiting.length) throw new UserError('Kitap rafta; ayırtmaya gerek yok, ödünç verebilirsiniz.')
      this.#store.insert('reservations', { book_id: bookId, member_id: memberId, created_by: userId })
    })
  }

  cancel(id: number): void {
    this.#store.run('UPDATE reservations SET closed_at = ?, updated_at = ? WHERE id = ? AND closed_at IS NULL', this.#store.now(), this.#store.now(), id)
  }
}
