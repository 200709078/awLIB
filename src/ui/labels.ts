import { showDay } from '../../shared/dates'
import { code128Svg } from '../../shared/code128'
import { LABEL_SHEETS, memberCode, spineLines, type LabelSheet } from '../../shared/labels'
import { api, type Copy, type Member } from '../api'
import { button, confirmDialog, field, guard, h, openDialog, select, toast } from './dom'
import { printNode } from './print'

const PADDING = 3

/** `tight`: the number whose bars do not fit, or ''. */
interface Made { node: HTMLElement; tight: string }
/** One kind of label for a set of things; `place` offers to print the shelf too. */
interface Job {
  name: string
  sheet: string
  place?: boolean
  note?: string
  items: ((sheet: LabelSheet, withPlace: boolean) => Made)[]
  /** After the print window; true closes the dialog. */
  after?: () => Promise<boolean>
}

function bars(code: string, space: number): { node: HTMLElement; tight: string } {
  const drawn = code128Svg(code)
  // 0,33 mm is the usual width of a thin bar; readers have trouble below about 0,19 mm.
  const module = drawn ? Math.min(0.4, space / drawn.modules) : 0
  const node = h('div', { class: 'label__bars', style: drawn ? `width: ${(module * drawn.modules).toFixed(2)}mm` : '' })
  if (drawn) node.innerHTML = drawn.svg
  return { node, tight: !drawn || module < 0.19 ? code : '' }
}

const frame = (sheet: LabelSheet, kind: string, ...children: (Node | string | false)[]): HTMLElement =>
  h('div', { class: `label ${kind}`, style: `width: ${sheet.width}mm; height: ${sheet.height}mm; padding: 2mm ${PADDING}mm` }, children)

const bookLabel = (copy: Copy, school: string) => (sheet: LabelSheet, withPlace: boolean): Made => {
  const code = bars(copy.barcode, sheet.width - 2 * PADDING)
  return {
    tight: code.tight,
    node: frame(sheet, '',
      h('div', { class: 'label__school' }, copy.origin || school),
      h('div', { class: `label__title${sheet.height > 34 ? ' label__title--two' : ''}` }, copy.title),
      code.node,
      h('div', { class: 'label__number' }, copy.barcode, copy.dewey && ` · ${copy.dewey}`, withPlace && copy.place ? ` · ${copy.place}` : '')),
  }
}

const spineLabel = (copy: Copy) => (sheet: LabelSheet, withPlace: boolean): Made => ({
  tight: '',
  node: frame(sheet, 'label--spine',
    ...spineLines(copy).map(line => h('div', { class: 'label__line' }, line)),
    withPlace && copy.place !== '' && h('div', { class: 'label__number' }, copy.place)),
})

const memberDetail = (member: Member): string => [member.className || member.duty, member.schoolNo].filter(Boolean).join(' · ')

const memberLabel = (member: Member, school: string) => (sheet: LabelSheet): Made => {
  const code = bars(memberCode(member.id), sheet.width - 2 * PADDING)
  return {
    tight: code.tight,
    node: frame(sheet, '', h('div', { class: 'label__school' }, school), h('div', { class: 'label__title' }, member.name), code.node,
      h('div', { class: 'label__number' }, [memberDetail(member), memberCode(member.id)].filter(Boolean).join(' · '))),
  }
}

/** The sheets as pages; the first `skip` places of the first sheet stay empty. */
function labelPages(job: Job, sheet: LabelSheet, skip: number, withPlace: boolean): { pages: HTMLElement; tight: string[] } {
  const perPage = sheet.columns * sheet.rows
  const pages = h('div', { class: 'label-pages' })
  const tight: string[] = []
  let page: HTMLElement | null = null
  job.items.forEach((make, index) => {
    const place = (index + skip) % perPage
    if (!page || place === 0) {
      page = h('div', { class: 'label-page' })
      pages.append(page)
    }
    const made = make(sheet, withPlace)
    if (made.tight) tight.push(made.tight)
    made.node.style.left = `${sheet.left + (place % sheet.columns) * (sheet.width + sheet.gapX)}mm`
    made.node.style.top = `${sheet.top + Math.floor(place / sheet.columns) * (sheet.height + sheet.gapY)}mm`
    page.append(made.node)
  })
  return { pages, tight }
}

async function openSheets(title: string, jobs: Job[], custom: LabelSheet, shelf: boolean): Promise<void> {
  let job = jobs[0]!
  let kind = job.sheet
  let skip = 0
  const sheetOf = (): LabelSheet => (kind === 'custom' ? custom : LABEL_SHEETS[kind]!)
  const place = h('input', { type: 'checkbox', checked: shelf })
  const placeRow = h('label', { class: 'check' }, place, 'Dolap ve rafı da yaz')
  const map = h('div', { class: 'label-map' })
  const info = h('p', { class: 'muted' })
  const note = h('p', { class: 'warning' })
  const paper = select([...Object.entries(LABEL_SHEETS).map(([value, sheet]) => ({ value, label: sheet.name })), { value: 'custom', label: 'Özel ölçü (Ayarlar’dan)' }], kind, {
    onchange: () => {
      kind = paper.value
      draw()
    },
  })
  const draw = (): void => {
    const sheet = sheetOf()
    const perPage = sheet.columns * sheet.rows
    const count = job.items.length
    skip = Math.min(skip, perPage - 1)
    placeRow.hidden = !job.place
    note.hidden = !job.note
    note.textContent = job.note ?? ''
    map.style.gridTemplateColumns = `repeat(${sheet.columns}, 1fr)`
    map.replaceChildren(...Array.from({ length: perPage }, (_, index) => h('button', {
      type: 'button', title: `${index + 1}. etiketten başla`, 'aria-label': `${index + 1}. etiketten başla`,
      class: index < skip ? 'is-used' : index < skip + count ? 'is-full' : '',
      onclick: () => {
        skip = index
        draw()
      },
    }, index + 1)))
    info.textContent = `${count} etiket, ${Math.ceil((count + skip) / perPage)} sayfa. Kâğıt yarım kaldıysa ilk boş etikete tıklayın.`
  }
  const what = select(jobs.map((item, index) => ({ value: index, label: item.name })), 0, {
    onchange: () => {
      job = jobs[Number(what.value)]!
      kind = job.sheet
      paper.value = kind
      skip = 0
      draw()
    },
  })
  draw()
  await openDialog(title, ({ close }) => [
    jobs.length > 1 && field('Ne basılacak', what),
    field('Etiket kâğıdı (A4)', paper),
    placeRow, note, map, info,
    h('p', { class: 'muted' }, 'Yazıcı penceresinde ölçek %100 (gerçek boyut) olmalı. Önce düz kâğıda basıp etiket kâğıdıyla üst üste tutarak deneyin.'),
    h('footer', { class: 'actions' }, button('Yazdır', () => {
      const { pages, tight } = labelPages(job, sheetOf(), skip, place.checked)
      if (tight.length > 0) toast(`Bu etikete sığmayan ya da basılamayan numara var: ${tight.slice(0, 3).join(', ')}. Daha geniş etiket seçin.`, 'error')
      const { after } = job
      printNode(pages, 'size: A4 portrait; margin: 0', after && guard(async () => {
        if (await after()) close()
      }))
    }, { kind: 'primary' })),
  ])
}

/** Barcode or spine labels of books. */
export async function openLabels(copies: Copy[]): Promise<void> {
  if (copies.length === 0) throw new Error('Önce etiketi basılacak kitapları seçin.')
  const settings = (await api.session.state()).settings!
  const bare = copies.filter(copy => !copy.dewey).length
  await openSheets('Etiket bas', [{
    name: 'Barkod etiketi', sheet: settings.labelSheet, place: true, items: copies.map(copy => bookLabel(copy, settings.schoolName)),
    after: async () => {
      if (!await confirmDialog('Etiketler basıldı mı?', `Basıldıysa ${copies.length} kitap “Etiket gerekenler” listesinden çıkar.`, 'Evet, basıldı')) return false
      await api.books.setLabelled(copies.map(copy => copy.id))
      return true
    },
  }, {
    name: 'Sırt etiketi (Dewey, yazar, kitap adı)', sheet: settings.spineSheet, place: true, items: copies.map(copy => spineLabel(copy)),
    note: bare > 0 ? `${bare} kitabın Dewey numarası boş; etiketinde yalnız harfler olur.` : undefined,
  }], settings.labelCustom, settings.labelShelf)
}

/** Member barcodes: a list on plain paper to keep at the desk, or a label for each member's card. */
export async function openMemberCodes(members: Member[]): Promise<void> {
  if (members.length === 0) throw new Error('Listede üye yok.')
  const settings = (await api.session.state()).settings!
  let choice = ''
  await openDialog('Üye barkodları', ({ close }) => {
    const pick = (value: string) => () => {
      choice = value
      close()
    }
    return [
      h('p', {}, `Listedeki ${members.length} üye için basılır. Kitap verirken ad aramak yerine bu barkod okutulur.`),
      h('p', { class: 'muted' }, 'Liste düz A4 kâğıda, her sınıf ayrı sayfaya basılır ve masada durur. Etiketler öğrenci kartına yapıştırılır.'),
      h('footer', { class: 'actions' }, button('Etiket olarak', pick('labels')), button('Sınıf listesi olarak', pick('list'), { kind: 'primary' })),
    ]
  })
  if (choice === 'labels') return openSheets('Üye etiketleri', [{ name: '', sheet: settings.labelSheet, items: members.map(member => memberLabel(member, settings.schoolName)) }], settings.labelCustom, false)
  if (choice !== 'list') return
  const groups = new Map<string, Member[]>()
  for (const member of members) {
    const name = member.className || { student: 'Sınıfı yazılmamış', staff: 'Personel', guest: 'Dışarıdan' }[member.type]
    groups.set(name, [...groups.get(name) ?? [], member])
  }
  printNode(h('div', {}, [...groups].map(([name, list]) => h('section', { class: 'code-list' },
    h('h1', {}, `${settings.schoolName} Kütüphanesi · ${name}`),
    h('div', { class: 'code-list__grid' }, list.map(member => h('div', { class: 'code-list__item' },
      h('strong', {}, member.name), h('span', {}, [member.schoolNo || member.duty, memberCode(member.id)].filter(Boolean).join(' · ')), bars(memberCode(member.id), 52).node)))))),
  'size: A4 portrait; margin: 12mm')
}

/** A small note for each member with overdue books, to be cut and handed out. */
export function printNotes(copies: Copy[], school: string, today: string): void {
  if (copies.length === 0) throw new Error('Geciken kitap yok.')
  const members = new Map<number, Copy[]>()
  for (const copy of copies) members.set(copy.loan!.memberId, [...members.get(copy.loan!.memberId) ?? [], copy])
  printNode(h('div', { class: 'notes' }, [...members.values()].map(list => h('section', { class: 'note' },
    h('header', {}, h('span', {}, `${school} Kütüphanesi`), h('span', {}, showDay(today))),
    h('h1', {}, [list[0]!.loan!.member, list[0]!.loan!.className].filter(Boolean).join(' · ')),
    h('p', {}, list.length > 1 ? 'Aşağıdaki kitapların süresi doldu:' : 'Aşağıdaki kitabın süresi doldu:'),
    h('ul', {}, list.map(copy => h('li', {}, h('strong', {}, copy.title), ` (son teslim ${showDay(copy.loan!.dueOn)})`))),
    h('p', {}, `Lütfen ${list.length > 1 ? 'kitapları' : 'kitabı'} en kısa sürede kütüphaneye getir${list[0]!.loan!.className ? '' : 'iniz'}.`)))), 'size: A4 portrait; margin: 10mm')
}
