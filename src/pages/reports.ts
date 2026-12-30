import { addDays, dayOf, momentOf, schoolYearStart, showDay } from '../../shared/dates'
import { api } from '../api'
import { badge, heading } from '../app'
import { button, field, fillSelect, guard, h, select, showError, table, toast } from '../ui/dom'
import { printTable, type PrintTable } from '../ui/print'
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
  const school = h('select', { 'aria-label': 'Okul', onchange: () => draw() })
  const draw = (): void => {
    const kind = className.value
    shown = rows.filter(row => (!kind || (kind === '-' ? row.loan!.className === '' : row.loan!.className === kind)) && (!school.value || row.school === school.value))
    count.textContent = `${shown.length} kitap`
    box.replaceChildren(table<Row>([
      { title: 'Üye', cell: row => h('strong', {}, row.loan!.member) },
      { title: 'Sınıf', cell: row => row.loan!.className },
      { title: 'Telefon', cell: row => row.phone },
      { title: 'Kitap', cell: row => row.title },
      { title: 'Barkod', cell: row => row.barcode },
      { title: 'Kitabın okulu', cell: row => row.school },
      { title: 'Son teslim', cell: row => showDay(row.loan!.dueOn) },
      { title: 'Gecikme', number: true, cell: row => badge(`${row.loan!.lateDays} gün`, 'bad') },
    ], shown, { empty: 'Geciken kitap yok.', onrow: guard(row => openMember(row.loan!.memberId)) }))
  }
  const start = async (): Promise<void> => {
    rows = await api.reports.overdue()
    const classes = [...new Set(rows.map(row => row.loan!.className).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }))
    fillSelect(className, [{ value: '', label: 'Bütün üyeler' }, ...classes.map(value => ({ value, label: value })), { value: '-', label: 'Öğrenci olmayanlar' }], '')
    fillSelect(school, [{ value: '', label: 'Bütün okullar' }, ...[...new Set(rows.map(row => row.school))].map(value => ({ value, label: value }))], '')
    filters.append(className, school, count)
    draw()
  }
  start().catch(showError)
  // The printed list goes to class teachers, so the telephone stays on the screen only.
  const data = (): PrintTable => ({
    title: className.value && className.value !== '-' ? `Geciken kitaplar ${className.value}` : 'Geciken kitaplar',
    columns: ['Üye', 'Sınıf', 'Kitap', 'Barkod', 'Kitabın okulu', 'Son teslim', 'Gecikme (gün)'],
    rows: shown.map(row => [row.loan!.member, row.loan!.className, row.title, row.barcode, row.school, showDay(row.loan!.dueOn), row.loan!.lateDays]),
  })
  return h('div', { class: 'page' }, heading('Gecikenler', ...output(data)), filters, box)
}

const REPORTS = {
  summary: 'Okullara göre sayılar',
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
  const school = h('select', { 'aria-label': 'Okul' })

  let asked = 0
  const draw = async (): Promise<void> => {
    const mine = ++asked
    const report = kind.value as Report
    const ranked = report === 'books' || report === 'students' || report === 'classes'
    period.hidden = !ranked
    dates.hidden = !ranked || period.value !== 'own'
    school.hidden = report !== 'list' && report !== 'out'
    const title = REPORTS[report]
    let next: PrintTable
    if (report === 'summary') {
      const rows = await api.reports.summary()
      const total = (key: 'titles' | 'copies' | 'available' | 'out' | 'lost' | 'withdrawn'): number => rows.reduce((sum, row) => sum + row[key], 0)
      const line = (name: string, value: (key: 'copies' | 'available' | 'out' | 'lost' | 'withdrawn') => number): (string | number)[] => [name, value('copies'), value('available'), value('out'), value('lost'), value('withdrawn')]
      next = { title, columns: ['Okul', 'Kitap', 'Rafta', 'Ödünçte', 'Kayıp', 'Ayrılmış'], rows: [...rows.map(row => line(row.school, key => row[key])), ...(rows.length > 1 ? [line('Toplam', total)] : [])] }
    } else if (report === 'list' || report === 'out') {
      const rows = await api.books.list({ schoolId: Number(school.value), status: report === 'out' ? 'out' : '' })
      const states = { active: 'Rafta', lost: 'Kayıp', withdrawn: 'Ayrılmış' }
      next = report === 'out'
        ? { title, columns: ['Kitap', 'Barkod', 'Kitabın okulu', 'Üye', 'Sınıf', 'Son teslim'], rows: rows.map(row => [row.title, row.barcode, row.school, row.loan!.member, row.loan!.className, showDay(row.loan!.dueOn)]) }
        : { title, columns: ['Kitap', 'Yazar', 'Tür', 'Barkod', 'Okul', 'Yeri', 'Durum'], rows: rows.map(row => [row.title, row.author, row.genre, row.barcode, row.school, row.place, row.loan ? 'Ödünçte' : states[row.status]]) }
      if (school.value !== '0') next.note = school.selectedOptions[0]!.text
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
    fillSelect(school, [{ value: 0, label: 'Bütün okullar' }, ...(await api.books.schools()).map(item => ({ value: item.id, label: item.name }))], 0)
    for (const control of [kind, period, from, to, school]) control.addEventListener('change', () => draw().catch(showError))
    await draw()
  }
  start().catch(showError)
  return h('div', { class: 'page' }, heading('Raporlar', ...output(() => data)), h('div', { class: 'row' }, kind, period, school, dates), box)
}
