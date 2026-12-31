import { api, type Copy, type Shelf } from '../api'
import { app, confirmLoss, goneLabel, heading, memberLine, originText } from '../app'
import { button, confirmDialog, guard, h, openDialog, select, showError, table, toast } from '../ui/dom'
import { catchTyping, listenScanner } from '../ui/scan'

/** Asks which copy was meant when a code belongs to more than one. */
async function chooseCopy(copies: Copy[]): Promise<Copy | null> {
  if (copies.length === 1) return copies[0]!
  let chosen: Copy | null = null
  await openDialog('Hangi kitap?', ({ close }) => [h('div', { class: 'choices' }, copies.map(copy => h('button', {
    type: 'button', onclick: () => {
      chosen = copy
      close()
    },
  }, h('strong', {}, copy.title), copy.origin && h('span', {}, originText(copy)), h('span', { class: 'muted' }, [copy.barcode, copy.place].filter(Boolean).join(' · ')))))])
  return chosen
}

/** Unfinished counts stay while other pages are open. */
const counting: { shelfId: number; copies: Map<number, Copy>; unknown: Set<string> } = { shelfId: 0, copies: new Map(), unknown: new Set() }

function noShelves(title: string): HTMLElement {
  return h('div', { class: 'page' }, heading(title, button('Kitaplar', () => app.go('books'))), h('p', { class: 'empty' }, 'Önce dolap ve raflar tanımlanmalı: Ayarlar → Dolaplar ve raflar (yönetici girişi gerekir).'))
}

function shelfSelect(shelves: Shelf[], value: number): HTMLSelectElement {
  return select([{ value: 0, label: 'Raf seçin' }, ...shelves.map(shelf => ({ value: shelf.id, label: shelf.label }))], value, { 'aria-label': 'Raf' })
}

const scanBox = (): HTMLInputElement => h('input', { type: 'text', class: 'scan', placeholder: 'Raftaki kitapları peş peşe okutun', 'aria-label': 'Barkod', autocomplete: 'off' })

/** Codes are handled one after another, however fast they are read. */
function queue(work: (code: string) => Promise<void>): (code: string) => void {
  let line = Promise.resolve()
  return code => { line = line.then(() => work(code)).catch(showError) }
}

/** Toplu yerleştirme: choose a shelf, scan its books. */
export function placePage(): HTMLElement {
  const page = h('div', { class: 'page' })
  const start = async (): Promise<void> => {
    const shelves = await api.books.shelves()
    if (shelves.length === 0) return page.replaceWith(noShelves('Toplu yerleştirme'))
    const shelf = shelfSelect(shelves, 0)
    const scan = scanBox()
    const list = h('section', {})
    const placed: { copy: Copy; to: string; undone: boolean }[] = []
    const draw = (): void => list.replaceChildren(h('h2', {}, `Yerleştirilenler (${placed.filter(item => !item.undone).length})`), table([
      { title: 'Kitap', cell: item => item.copy.title },
      { title: 'Barkod', cell: item => item.copy.barcode },
      { title: 'Eski yeri', cell: item => item.copy.place || '—' },
      { title: 'Yeni yeri', cell: item => (item.undone ? 'Geri alındı' : item.to) },
      {
        title: '', number: true, cell: item => !item.undone && button('Geri al', async () => {
          await api.books.place(item.copy.id, item.copy.shelfId)
          item.undone = true
          draw()
          scan.focus()
        }, { kind: 'plain' }),
      },
    ], placed, { empty: 'Raf seçip kitapları okutun; her okutulan kitabın yeri hemen kaydedilir.' }))
    const onCode = queue(async code => {
      scan.value = ''
      const target = shelves.find(item => item.id === Number(shelf.value))
      if (!target) throw new Error('Önce raf seçin.')
      const { by, copies } = await api.desk.find(code)
      if (by === 'none' || by === 'text') throw new Error(`“${code}” kayıtlı değil.`)
      const copy = await chooseCopy(copies)
      scan.focus()
      if (!copy) return
      if (copy.shelfId === target.id) return toast(`Zaten bu rafta: ${copy.title}`)
      await api.books.place(copy.id, target.id)
      placed.unshift({ copy, to: target.label, undone: false })
      draw()
    })
    listenScanner(scan, onCode)
    catchTyping(scan)
    shelf.addEventListener('change', () => scan.focus())
    draw()
    page.append(heading('Toplu yerleştirme', button('Kitaplar', () => app.go('books'))), h('div', { class: 'row' }, shelf), scan, list)
    shelf.focus()
  }
  start().catch(showError)
  return page
}

/** Raf sayımı: scan what is on the shelf, then see what differs from the records. */
export function countPage(): HTMLElement {
  const page = h('div', { class: 'page' })
  const start = async (): Promise<void> => {
    const shelves = await api.books.shelves()
    if (shelves.length === 0) return page.replaceWith(noShelves('Raf sayımı'))
    const shelf = shelfSelect(shelves, counting.shelfId)
    const scan = scanBox()
    const box = h('section', {})

    const draw = async (): Promise<void> => {
      if (!counting.shelfId) {
        box.replaceChildren(h('p', { class: 'empty' }, 'Raf seçip o raftaki bütün kitapları okutun. Sayım kendiliğinden kayıt değiştirmez; farkları listeler.'))
        return
      }
      const result = await api.books.count(counting.shelfId, [...counting.copies.keys()])
      const label = shelves.find(item => item.id === counting.shelfId)!.label
      const fix = (label: string, work: (copy: Copy) => Promise<unknown>) => (copy: Copy) => button(label, async () => {
        await work(copy)
        await draw()
        scan.focus()
      }, { kind: 'plain' })
      const part = (title: string, text: string, copies: Copy[], detail: (copy: Copy) => string, action: (copy: Copy) => Node): HTMLElement | '' => (copies.length === 0 ? '' : h('section', {},
        h('h2', {}, `${title} (${copies.length})`), h('p', { class: 'muted' }, text),
        table<Copy>([{ title: 'Kitap', cell: copy => copy.title }, { title: 'Barkod', cell: copy => copy.barcode }, { title: '', cell: detail }, { title: '', number: true, cell: action }], copies)))
      box.replaceChildren(
        h('div', { class: 'tiles' },
          ...([['Okutulan', counting.copies.size + counting.unknown.size], ['Yerinde', result.found.length], ['Eksik', result.missing.length], ['Yanlış rafta', result.misplaced.length], ['Kayıtsız', counting.unknown.size]] as const)
            .map(([name, value]) => h('div', { class: 'tile' }, h('strong', {}, value), h('span', {}, name)))),
        part('Ödünçte görünüyor ama rafta', 'İadesi işlenmemiş olabilir.', result.onLoan, copy => `${memberLine({ name: copy.loan!.member, className: copy.loan!.className })} üzerinde`, fix('İade al', copy => api.desk.giveBack(copy.id))),
        part('Yanlış rafta', 'Kitabı yerine götürün ya da kaydını bu rafa taşıyın.', result.misplaced, copy => (copy.place ? `Yeri: ${copy.place}` : 'Yeri belirtilmemiş'), fix('Bu rafa taşı', copy => api.books.place(copy.id, counting.shelfId))),
        part('Kayıp ya da ayrılmış görünüyor ama rafta', '', result.closed, copy => (copy.status === 'lost' ? 'Kayıp' : goneLabel(copy)), fix('Yeniden rafta say', copy => api.books.setStatus(copy.id, 'active'))),
        counting.unknown.size > 0 ? h('section', {}, h('h2', {}, `Kayıtsız barkodlar (${counting.unknown.size})`), h('p', {}, [...counting.unknown].join(', '))) : '',
        part('Eksik', `Kaydı ${label} olan, ödünçte olmayan ama okutulmayan kitaplar.`, result.missing, () => '', fix('Kayıp', async copy => {
          if (await confirmLoss(copy)) await api.books.setStatus(copy.id, 'lost')
        })))
    }
    const clear = (): void => {
      counting.copies.clear()
      counting.unknown.clear()
    }
    const onCode = queue(async code => {
      scan.value = ''
      if (!counting.shelfId) throw new Error('Önce raf seçin.')
      const { by, copies } = await api.desk.find(code)
      if (by === 'none' || by === 'text') counting.unknown.add(code)
      else {
        const copy = await chooseCopy(copies)
        scan.focus()
        if (!copy) return
        counting.copies.set(copy.id, copy)
      }
      await draw()
    })
    listenScanner(scan, onCode)
    catchTyping(scan)
    shelf.addEventListener('change', guard(async () => {
      const next = Number(shelf.value)
      if (counting.copies.size + counting.unknown.size > 0 && !await confirmDialog('Başka rafa geç', 'Bu rafın sayımı silinip yeni rafa geçilsin mi?', 'Geç')) {
        shelf.value = String(counting.shelfId)
        return
      }
      clear()
      counting.shelfId = next
      await draw()
      scan.focus()
    }))
    page.append(heading('Raf sayımı', button('Sayımı sıfırla', async () => {
      if (!await confirmDialog('Sayımı sıfırla', 'Okutulanlar listesi boşaltılsın mı?', 'Sıfırla')) return
      clear()
      await draw()
      scan.focus()
    }), button('Kitaplar', () => app.go('books'))), h('div', { class: 'row' }, shelf), scan, box)
    await draw()
    if (counting.shelfId) scan.focus()
    else shelf.focus()
  }
  start().catch(showError)
  return page
}
