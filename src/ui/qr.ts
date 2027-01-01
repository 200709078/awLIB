import qrcode from 'qrcode-generator'
import { button, field, h, openDialog, select } from './dom'
import { printNode } from './print'

/** How many fit on an A4 page, side by side and below each other. */
const SIZES = {
  poster: { name: 'A4 afiş (duvar, kapı)', columns: 1, rows: 1 },
  half: { name: 'Yarım sayfa (sayfada 2)', columns: 1, rows: 2 },
  card: { name: 'Küçük kart (sayfada 8; masa, raf)', columns: 2, rows: 4 },
}
type Size = keyof typeof SIZES

/** The address as a QR code; level M still reads when a corner is worn or dirty. */
function qrSvg(text: string): SVGSVGElement {
  const code = qrcode(0, 'M')
  code.addData(text)
  code.make()
  const count = code.getModuleCount()
  // Four empty modules around it are part of the standard; readers need them.
  const side = count + 8
  let path = ''
  for (let row = 0; row < count; row++) for (let column = 0; column < count; column++) if (code.isDark(row, column)) path += `M${column + 4} ${row + 4}h1v1h-1z`
  const make = (tag: string, attributes: Record<string, string>): SVGElement => {
    const element = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
    return element
  }
  const svg = make('svg', { viewBox: `0 0 ${side} ${side}`, 'shape-rendering': 'crispEdges', role: 'img', 'aria-label': 'Katalog QR kodu' })
  svg.append(make('rect', { width: String(side), height: String(side), fill: '#fff' }), make('path', { d: path, fill: '#000' }))
  return svg as SVGSVGElement
}

/** A page for the wall, or cards to cut, that open the web catalogue on a telephone. */
export async function openQr(address: string, school: string): Promise<void> {
  const shown = address.replace(/^https?:\/\//, '').replace(/\/$/, '')
  const title = h('input', { type: 'text', value: 'Kitabını telefonundan ara', maxlength: 60, autocomplete: 'off' })
  const sheet = (size: Size): HTMLElement => h('div', { class: `qr qr--${size}` },
    h('div', { class: 'qr__school' }, `${school} Kütüphanesi`),
    title.value.trim() && h('div', { class: 'qr__title' }, title.value.trim()),
    qrSvg(address),
    h('div', { class: 'qr__hint' }, 'Telefonunun kamerasını koda tut; kitap rafta mı, hemen gör.'),
    h('div', { class: 'qr__address' }, shown))
  const size = select(Object.entries(SIZES).map(([value, item]) => ({ value, label: item.name })), 'poster')
  const preview = h('div', { class: 'qr-preview' })
  const draw = (): void => preview.replaceChildren(sheet('card'))
  title.addEventListener('input', draw)
  draw()
  await openDialog('Katalog QR kodu', () => [
    preview,
    field('Boyut', size), field('Başlık', title, 'İstemezseniz boş bırakın.'),
    h('footer', { class: 'actions' }, button('Yazdır', () => {
      const kind = size.value as Size
      const { columns, rows } = SIZES[kind]
      printNode(h('div', { class: 'qr-page', style: `grid-template: repeat(${rows}, 1fr) / repeat(${columns}, 1fr)` },
        Array.from({ length: columns * rows }, () => sheet(kind))), 'size: A4 portrait; margin: 0')
    }, { kind: 'primary' })),
  ])
}
