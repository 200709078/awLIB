import { code128Svg } from '../../shared/code128'
import { LABEL_SHEETS, type LabelSheet } from '../../shared/labels'
import { api, type Copy } from '../api'
import { button, field, h, openDialog, select, toast } from './dom'
import { printNode } from './print'

const PADDING = 3

function label(copy: Copy, sheet: LabelSheet, school: string, withPlace: boolean): { node: HTMLElement; tight: boolean } {
  const bars = code128Svg(copy.barcode)
  const space = sheet.width - 2 * PADDING
  // 0,33 mm is the usual width of a thin bar; readers have trouble below about 0,19 mm.
  const module = bars ? Math.min(0.4, space / bars.modules) : 0
  const code = h('div', { class: 'label__bars', style: bars ? `width: ${(module * bars.modules).toFixed(2)}mm` : '' })
  if (bars) code.innerHTML = bars.svg
  return {
    tight: !bars || module < 0.19,
    node: h('div', { class: 'label', style: `width: ${sheet.width}mm; height: ${sheet.height}mm; padding: 2mm ${PADDING}mm` },
      h('div', { class: 'label__school' }, copy.origin || school),
      h('div', { class: `label__title${sheet.height > 34 ? ' label__title--two' : ''}` }, copy.title),
      code,
      h('div', { class: 'label__number' }, copy.barcode, withPlace && copy.place ? ` · ${copy.place}` : '')),
  }
}

/** The sheets as pages; the first `skip` places of the first sheet stay empty. */
export function labelPages(copies: Copy[], sheet: LabelSheet, school: string, skip: number, withPlace: boolean): { pages: HTMLElement; tight: string[] } {
  const perPage = sheet.columns * sheet.rows
  const pages = h('div', { class: 'label-pages' })
  const tight: string[] = []
  let page: HTMLElement | null = null
  copies.forEach((copy, index) => {
    const place = (index + skip) % perPage
    if (!page || place === 0) {
      page = h('div', { class: 'label-page' })
      pages.append(page)
    }
    const made = label(copy, sheet, school, withPlace)
    if (made.tight) tight.push(copy.barcode)
    made.node.style.left = `${sheet.left + (place % sheet.columns) * (sheet.width + sheet.gapX)}mm`
    made.node.style.top = `${sheet.top + Math.floor(place / sheet.columns) * (sheet.height + sheet.gapY)}mm`
    page.append(made.node)
  })
  return { pages, tight }
}

export async function openLabels(copies: Copy[]): Promise<void> {
  if (copies.length === 0) throw new Error('Önce etiketi basılacak kitapları seçin.')
  const settings = (await api.session.state()).settings!
  let kind = settings.labelSheet
  let skip = 0
  const sheetOf = (): LabelSheet => (kind === 'custom' ? settings.labelCustom : LABEL_SHEETS[kind]!)
  const place = h('input', { type: 'checkbox', checked: settings.labelShelf })
  const map = h('div', { class: 'label-map' })
  const info = h('p', { class: 'muted' })
  const draw = (): void => {
    const sheet = sheetOf()
    const perPage = sheet.columns * sheet.rows
    skip = Math.min(skip, perPage - 1)
    map.style.gridTemplateColumns = `repeat(${sheet.columns}, 1fr)`
    map.replaceChildren(...Array.from({ length: perPage }, (_, index) => h('button', {
      type: 'button', title: `${index + 1}. etiketten başla`, 'aria-label': `${index + 1}. etiketten başla`,
      class: index < skip ? 'is-used' : index < skip + copies.length ? 'is-full' : '',
      onclick: () => {
        skip = index
        draw()
      },
    }, index + 1)))
    info.textContent = `${copies.length} etiket, ${Math.ceil((copies.length + skip) / perPage)} sayfa. Kâğıt yarım kaldıysa ilk boş etikete tıklayın.`
  }
  draw()
  const kinds = [...Object.entries(LABEL_SHEETS).map(([value, sheet]) => ({ value, label: sheet.name })), { value: 'custom', label: 'Özel ölçü (Ayarlar’dan)' }]
  await openDialog('Etiket bas', () => [
    field('Etiket kâğıdı (A4)', select(kinds, kind, {
      onchange: (event: Event) => {
        kind = (event.target as HTMLSelectElement).value
        draw()
      },
    })),
    h('label', { class: 'check' }, place, 'Dolap ve rafı da yaz'),
    map, info,
    h('p', { class: 'muted' }, 'Yazıcı penceresinde ölçek %100 (gerçek boyut) olmalı. Önce düz kâğıda basıp etiket kâğıdıyla üst üste tutarak deneyin.'),
    h('footer', { class: 'actions' }, button('Yazdır', () => {
      const { pages, tight } = labelPages(copies, sheetOf(), settings.schoolName, skip, place.checked)
      if (tight.length > 0) toast(`Bu etikete sığmayan ya da basılamayan numara var: ${tight.slice(0, 3).join(', ')}. Daha geniş etiket seçin.`, 'error')
      printNode(pages, 'size: A4 portrait; margin: 0')
    }, { kind: 'primary' })),
  ])
}
