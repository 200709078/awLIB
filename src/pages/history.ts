import { showDay, showMoment } from '../../shared/dates'
import type { BookDetail } from '../api'
import { badge, memberLine } from '../app'
import { table } from '../ui/dom'

type Row = BookDetail['history'][number]

/** Loans of a book or of a member, newest first, with who gave and who took back. */
export function historyTable(rows: Row[], of: 'book' | 'member', copies = 1): HTMLElement {
  return table<Row>([
    of === 'book' ? { title: 'Üye', cell: row => memberLine({ name: row.member, className: row.className }) } : { title: 'Kitap', cell: row => row.title },
    ...(of === 'member' || copies > 1 ? [{ title: 'Barkod', cell: (row: Row) => row.barcode }] : []),
    { title: 'Veriliş', cell: row => showMoment(row.loanedAt) },
    { title: 'Veren', cell: row => row.loanedBy ?? '' },
    { title: 'Son teslim', cell: row => [showDay(row.dueOn), row.extendedAt && ` (uzatıldı${row.extendedBy ? `: ${row.extendedBy}` : ''})`] },
    { title: 'İade', cell: row => (row.outcome === 'lost' ? badge('Kayboldu', 'bad') : row.returnedAt ? showMoment(row.returnedAt) : badge('Üzerinde', 'warn')) },
    { title: 'Alan', cell: row => row.returnedBy ?? '' },
    { title: 'Gecikme', cell: row => (row.lateDays > 0 && row.outcome !== 'lost' ? `${row.lateDays} gün` : ''), number: true },
  ], rows, { empty: 'Henüz ödünç kaydı yok.', step: 30 })
}
