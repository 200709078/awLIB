import { addDays, dayOf, momentOf, schoolYearStart, showDay } from '../../shared/dates'
import { api, type Copy } from '../api'
import { app, badge, copyStatus, goneLabel, heading } from '../app'
import { button, confirmDialog, field, fillSelect, guard, h, select, showError, table, toast } from '../ui/dom'
import { printTable, type PrintTable } from '../ui/print'
import { openBook } from './books'
import { openMember } from './members'

const output = (make: () => PrintTable): HTMLElement[] => [
  button('Excel’e aktar', async () => {
    const { title, columns, rows } = make()
    if (await api.reports.exportTable({ title, columns, rows })) toast('Dosya kaydedildi.')
  }),
  button('Yazdır', () => printTable(make(), momentOf(new Date()))),
]

export function overduePage(): HTMLElement {
  const box = h('section', {})
  const filters = h('div', { class: 'row' })
  const count = h('span', { class: 'muted' })
  type Row = Awaited<ReturnType<typeof api.reports.overdue>>[number]
  let rows: Row[] = []
  let shown: Row[] = []
  const className = h('select', { 'aria-label': 'Sınıf', onchange: () => draw() })
  const draw = (): void => {
    const kind = className.value
    shown = rows.filter(row => !kind || (kind === '-' ? row.loan!.className === '' : row.loan!.className === kind))
    count.textContent = `${shown.length} kitap`
    box.replaceChildren(table<Row>([
      { title: 'Üye', cell: row => h('strong', {}, row.loan!.member) },
      { title: 'Sınıf', cell: row => row.loan!.className },
      { title: 'Telefon', cell: row => row.phone },
      { title: 'Kitap', cell: row => row.title },
      { title: 'Barkod', cell: row => row.barcode },
      { title: 'Son teslim', cell: row => showDay(row.loan!.dueOn) },
      { title: 'Gecikme', number: true, cell: row => badge(`${row.loan!.lateDays} gün`, 'bad') },
    ], shown, { empty: 'Geciken kitap yok.', onrow: guard(row => openMember(row.loan!.memberId)) }))
  }
  const start = async (): Promise<void> => {
    rows = await api.reports.overdue()
    const classes = [...new Set(rows.map(row => row.loan!.className).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }))
    fillSelect(className, [{ value: '', label: 'Bütün üyeler' }, ...classes.map(value => ({ value, label: value })), { value: '-', label: 'Öğrenci olmayanlar' }], '')
    filters.append(className, count)
    draw()
  }
  start().catch(showError)
  // The printed list goes to class teachers, so the telephone stays on the screen only.
  const data = (): PrintTable => ({
    title: className.value && className.value !== '-' ? `Geciken kitaplar ${className.value}` : 'Geciken kitaplar',
    columns: ['Üye', 'Sınıf', 'Kitap', 'Barkod', 'Son teslim', 'Gecikme (gün)'],
    rows: shown.map(row => [row.loan!.member, row.loan!.className, row.title, row.barcode, showDay(row.loan!.dueOn), row.loan!.lateDays]),
  })
  return h('div', { class: 'page' }, heading('Gecikenler', ...output(data)), filters, box)
}

const REPORTS = {
  summary: 'Kitap sayıları',
  list: 'Kitap listesi',
  out: 'Ödünçteki kitaplar',
  books: 'En çok okunan kitaplar',
  students: 'En çok okuyan öğrenciler',
  classes: 'En çok okuyan sınıflar',
} as const
type Report = keyof typeof REPORTS

export function reportsPage(): HTMLElement {
  const today = dayOf(new Date())
  const box = h('section', {})
  let data: PrintTable = { title: '', columns: [], rows: [] }
  const kind = select(Object.entries(REPORTS).map(([value, label]) => ({ value, label })), 'summary', { 'aria-label': 'Rapor' })
  const period = select([{ value: 'year', label: 'Bu öğretim yılı' }, { value: 'month', label: 'Son 30 gün' }, { value: 'all', label: 'Bütün kayıtlar' }, { value: 'own', label: 'Tarih seç' }], 'year', { 'aria-label': 'Dönem' })
  const from = h('input', { type: 'date', value: schoolYearStart(today) })
  const to = h('input', { type: 'date', value: today })
  const dates = h('div', { class: 'row' }, field('Başlangıç', from), field('Bitiş', to))

  let asked = 0
  const draw = async (): Promise<void> => {
    const mine = ++asked
    const report = kind.value as Report
    const ranked = report === 'books' || report === 'students' || report === 'classes'
    period.hidden = !ranked
    dates.hidden = !ranked || period.value !== 'own'
    const title = REPORTS[report]
    let next: PrintTable
    if (report === 'summary') {
      const sum = await api.reports.summary()
      const rows: [string, number][] = [['Rafta', sum.available], ['Ödünçte', sum.out], ['Kayıp', sum.lost], ['Ayrılmış', sum.withdrawn], ['Toplam', sum.copies], ['Farklı kitap adı', sum.titles]]
      if (sum.borrowed > 0) rows.push(['Toplamın içinde başka yerden gelen', sum.borrowed])
      if (sum.sentBack > 0) rows.push(['Geldiği yere geri gönderilen (toplamda yok)', sum.sentBack])
      next = { title, columns: ['Durum', 'Kitap'], rows }
    } else if (report === 'list' || report === 'out') {
      const rows = await api.books.list({ status: report === 'out' ? 'out' : '' })
      const states = { active: 'Rafta', lost: 'Kayıp', withdrawn: 'Ayrılmış' }
      next = report === 'out'
        ? { title, columns: ['Kitap', 'Barkod', 'Üye', 'Sınıf', 'Son teslim'], rows: rows.map(row => [row.title, row.barcode, row.loan!.member, row.loan!.className, showDay(row.loan!.dueOn)]) }
        : { title, columns: ['Kitap', 'Yazar', 'Tür', 'Barkod', 'Yeri', 'Durum'], rows: rows.map(row => [row.title, row.author, row.genre, row.barcode, row.place, row.loan ? 'Ödünçte' : states[row.status]]) }
    } else {
      const range = { year: [schoolYearStart(today), today], month: [addDays(today, -29), today], all: ['2000-01-01', today], own: [from.value, to.value] }[period.value]!
      if (!range[0] || !range[1] || range[0] > range[1]) throw new Error('Başlangıç günü bitişten sonra olamaz.')
      const rows = await api.reports.ranking(report, range[0], range[1])
      next = {
        title, note: period.value === 'all' ? 'Bütün kayıtlar' : `${showDay(range[0])} – ${showDay(range[1])}`,
        columns: ['Sıra', { books: 'Kitap', students: 'Öğrenci', classes: 'Sınıf' }[report], { books: 'Yazar', students: 'Sınıf', classes: 'Okuyan' }[report], 'Ödünç sayısı'],
        rows: rows.map((row, index) => [index + 1, row.name, row.detail, row.count]),
      }
    }
    if (mine !== asked) return
    data = next
    box.replaceChildren(data.note ? h('p', { class: 'muted' }, data.note) : '', table(data.columns.map((title, index) => ({ title, number: typeof data.rows[0]?.[index] === 'number', cell: (row: (string | number)[]) => row[index]! })), data.rows))
  }
  const start = async (): Promise<void> => {
    for (const control of [kind, period, from, to]) control.addEventListener('change', () => draw().catch(showError))
    await draw()
  }
  start().catch(showError)
  return h('div', { class: 'page' }, heading('Raporlar', ...output(() => data)), h('div', { class: 'row' }, kind, period, dates), box)
}

/** Books from elsewhere: a list to hand over with them, and one step to mark them as sent back. */
export function originsPage(): HTMLElement {
  const box = h('section', {})
  const count = h('span', { class: 'muted' })
  const origin = h('select', { 'aria-label': 'Nereden geldi' })
  let rows: Copy[] = []
  let marked: number[] = []
  const undo = button('İşareti geri al', async () => {
    await api.books.undoSendBack(marked)
    marked = []
    await draw()
    toast('İşaret geri alındı.')
  })
  const send = button('Hepsi geri gönderildi', async () => {
    const ready = rows.filter(copy => copy.status === 'active' && !copy.loan).length
    const out = rows.filter(copy => copy.loan).length
    const lost = rows.filter(copy => copy.status === 'lost').length
    const rest = [out > 0 && `ödünçteki ${out} kitap`, lost > 0 && `kayıp ${lost} kitap`].filter(Boolean).join(' ve ')
    if (!await confirmDialog('Geri gönderildi', `${origin.value}: raftaki ${ready} kitap geri gönderildi olarak işaretlensin mi? Kitap listesinden çıkarlar, geçmişleri kalır.${rest ? ` İşaretlenmeyecek: ${rest}.` : ''}`, 'İşaretle')) return
    marked = await api.books.sendBack(origin.value)
    await draw()
    toast(`${marked.length} kitap geri gönderildi olarak işaretlendi.`)
  }, { kind: 'primary' })
  const draw = async (): Promise<void> => {
    rows = origin.value ? await api.books.fromOrigin(origin.value) : []
    const out = rows.filter(copy => copy.loan).length
    count.textContent = `${rows.length} kitap${out > 0 ? `, ${out} tanesi ödünçte` : ''}`
    undo.hidden = marked.length === 0
    send.disabled = !rows.some(copy => copy.status === 'active' && !copy.loan)
    box.replaceChildren(table<Copy>([
      { title: 'Kitap', cell: copy => h('strong', {}, copy.title) },
      { title: 'Yazar', cell: copy => copy.author },
      { title: 'Barkod', cell: copy => copy.barcode },
      { title: 'Yeri', cell: copy => copy.place },
      { title: 'Durum', cell: copyStatus },
      { title: 'Üye', cell: copy => copy.loan?.member ?? '' },
    ], rows, {
      empty: 'Başka yerden gelen kitap yok.',
      onrow: guard(async copy => {
        await openBook(copy.bookId)
        await fill()
      }),
    }))
  }
  // A card may have changed or emptied an origin.
  const fill = async (): Promise<void> => {
    const chosen = origin.value
    const names = await api.books.origins()
    fillSelect(origin, names.map(value => ({ value, label: value })), names.includes(chosen) ? chosen : names[0] ?? '')
    await draw()
  }
  origin.addEventListener('change', () => {
    marked = []
    draw().catch(showError)
  })
  fill().catch(showError)
  // Handed over with the books, so it names no borrower.
  const data = (): PrintTable => ({
    title: `Geri gidecek kitaplar ${origin.value}`.trim(),
    columns: ['Kitap', 'Yazar', 'Barkod', 'Durum'],
    rows: rows.map(copy => [copy.title, copy.author, copy.barcode, copy.loan ? 'Ödünçte' : { active: 'Rafta', lost: 'Kayıp', withdrawn: goneLabel(copy) }[copy.status]]),
  })
  return h('div', { class: 'page' }, heading('Başka yerden gelenler', button('Kitaplar', () => app.go('books')), ...output(data), undo, send), h('div', { class: 'row' }, origin, count), box)
}
