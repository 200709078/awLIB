import { deweyLabel } from '../../shared/dewey'
import { api, type Copy, type IntakeRow } from '../api'
import { app, badge, heading } from '../app'
import { button, confirmDialog, field, formDialog, h, showError, table, toast } from '../ui/dom'
import { deweyBox } from '../ui/dewey'
import { catchTyping, listenScanner } from '../ui/scan'
import { bookFields, copyFields, newBook } from './books'
import { chooseCopy, noShelves, queue, scanBox, shelfSelect } from './shelf'

/** The shelf, subject and origin chosen stay while other pages are open. */
const target = { shelfId: 0, dewey: '', origin: '' }

async function editRow(row: IntakeRow): Promise<boolean> {
  const book = await bookFields(row)
  const copy = await copyFields({ barcode: row.barcode, origin: row.origin, shelfId: row.shelfId })
  queueMicrotask(() => { if (!row.title) book.title.focus() })
  return formDialog('Kitabı kaydet', [...book.nodes, h('h3', {}, row.copies > 1 ? `Kopyaların bilgileri (${row.copies} kopya)` : 'Bu kopyanın bilgileri'), ...copy.nodes], async () => {
    await api.intake.save(row.id, { book: book.read(), ...copy.read() })
    toast('Kaydedildi.')
  }, { wide: true })
}

/** Toplu kayıt: choose a shelf, scan its books; saved ones are placed, new ones are looked up and saved together. */
export function intakePage(): HTMLElement {
  const page = h('div', { class: 'page page--list' })
  const start = async (): Promise<void> => {
    const [shelves, origins] = await Promise.all([api.books.shelves(), api.books.origins()])
    if (shelves.length === 0) return page.replaceWith(noShelves('Toplu kayıt'))
    const shelf = shelfSelect(shelves, target.shelfId)
    const dewey = deweyBox(target.dewey, 'Raftaki kitapların Dewey grubu')
    const origin = h('input', { type: 'text', value: target.origin, autocomplete: 'off', list: 'intake-origins', placeholder: 'Bizimse boş bırakın' })
    const scan = scanBox()
    const notices = h('div', { class: 'stack' })
    const box = h('section', {})
    const doneBox = h('section', {})
    const done: { copy: Copy; text: string; undo?: () => Promise<unknown> }[] = []
    const placeOf = (id: number | null): string => shelves.find(item => item.id === id)?.label ?? ''
    let offline = false
    let asking = false

    /** A question that does not stop the scanning; it goes when answered. */
    const notice = (text: string, ...answers: [string, () => Promise<unknown>][]): void => {
      const element = h('div', { class: 'warning notice' }, h('span', {}, text), h('div', { class: 'actions' },
        answers.map(([label, work]) => button(label, async () => {
          await work()
          element.remove()
          await draw()
          scan.focus()
        })), button('Kapat', () => {
          element.remove()
          scan.focus()
        }, { kind: 'plain' })))
      notices.prepend(element)
    }
    const drawDone = (): void => doneBox.replaceChildren(...(done.length === 0 ? [] : [h('h2', {}, `Bu oturumda işlenenler (${done.length})`), table([
      { title: 'Kitap', cell: item => item.copy.title }, { title: 'Barkod', cell: item => item.copy.barcode }, { title: 'İşlem', cell: item => item.text },
      {
        title: '', number: true, cell: item => item.undo && button('Geri al', async () => {
          await item.undo!()
          item.undo = undefined
          item.text = 'Geri alındı'
          drawDone()
          scan.focus()
        }, { kind: 'plain' }),
      },
    ], done, { step: 30 })]))
    const placed = (copy: Copy, from: number | null): void => {
      done.unshift({ copy, text: `Yeri: ${copy.place}`, undo: () => api.books.place(copy.id, from) })
      drawDone()
    }

    const state = (row: IntakeRow): HTMLElement => (row.state === 'found' ? badge('Bulundu', 'ok') : row.state === 'missing' ? badge('Bilgi girilecek', 'warn') : badge(offline ? 'İnternet bekleniyor' : 'Aranıyor…'))
    const draw = async (): Promise<void> => {
      const rows = await api.intake.list()
      const ready = rows.filter(row => row.state === 'found')
      box.replaceChildren(
        h('div', { class: 'page__header' }, h('h2', {}, `Kaydedilecekler (${rows.length})`), h('div', { class: 'actions' },
          rows.some(row => row.state === 'missing' && row.isbn) && button('Bulunamayanları yeniden ara', async () => {
            await api.intake.askAgain()
            await draw()
            void ask()
          }),
          ready.length > 0 && button(`Bulunanları kaydet (${ready.length})`, async () => {
            if (!await confirmDialog('Bulunanları kaydet', `İnternetten gelen adlarda yanlış ya da eksik harf olabilir. Listeye göz attıysanız ${ready.length} kitap kaydedilsin mi?`, 'Kaydet')) return
            const count = await api.intake.saveFound(ready.map(row => row.id))
            toast(`${count} kitap kaydedildi.`)
            await draw()
            scan.focus()
          }, { kind: 'primary' }))),
        table<IntakeRow>([
          { title: 'Kitap adı', cell: row => [row.title ? h('strong', {}, row.title) : h('span', { class: 'muted' }, 'Adı yok'), row.copies > 1 && h('div', { class: 'muted' }, `${row.copies} kopya`)] },
          { title: 'Yazar', cell: row => row.author },
          { title: 'Yayınevi', cell: row => [row.publisher, row.year].filter(Boolean).join(', ') },
          { title: 'Dewey', cell: row => deweyLabel(row.dewey) },
          { title: 'ISBN / barkod', cell: row => row.isbn || row.barcode },
          { title: 'Yeri', cell: row => placeOf(row.shelfId) },
          { title: 'Durum', cell: state },
          {
            title: '', number: true, cell: row => h('div', { class: 'actions' }, button(row.title ? 'Düzenle ve kaydet' : 'Bilgileri gir', async () => {
              await editRow(row)
              await draw()
              scan.focus()
            }, { kind: 'plain' }), button('Çıkar', async () => {
              if (!await confirmDialog('Listeden çıkar', `${row.title || row.isbn || row.barcode} listeden çıkarılsın mı?`, 'Çıkar')) return
              await api.intake.remove(row.id)
              await draw()
              scan.focus()
            }, { kind: 'plain' })),
          },
        ], rows, { empty: 'Raf seçip kitapları peş peşe okutun. Kayıtlı kitap bu rafa yerleşir; yeni kitabın bilgisi internette aranır.' }),
        offline ? h('p', { class: 'warning' }, 'İnternetten yanıt alınamadı. Okutmayı sürdürebilirsiniz; bağlantı gelince aranır. Bilgileri elle de girebilirsiniz.') : '')
    }
    /** Runs until nothing waits; after a failure it tries again a little later. */
    const ask = async (): Promise<void> => {
      if (asking) return
      asking = true
      try {
        while (page.isConnected && (await api.intake.list()).some(row => row.state === 'waiting')) {
          const before = offline
          offline = !await api.intake.ask()
          if (!offline || !before) await draw()
          if (offline) await new Promise(resolve => setTimeout(resolve, 20_000))
        }
      } finally {
        asking = false
      }
    }

    const onCode = queue(async code => {
      scan.value = ''
      target.dewey = dewey.read()
      target.origin = origin.value
      const result = await api.intake.scan(code, target)
      if (result.kind === 'added') {
        await draw()
        ask().catch(showError)
      } else if (result.kind === 'again') {
        notice(`${result.row.title || code} az önce okutuldu. Rafta aynı kitaptan bir tane daha mı var?`, ['Evet, bir kopya daha', () => api.intake.addCopy(result.row.id)])
      } else if (result.kind === 'here') toast(`Zaten bu rafta: ${result.copy.title}`)
      else if (result.kind === 'placed') placed(result.copy, result.from)
      else if (result.kind === 'choose') {
        const copy = await chooseCopy(result.copies)
        scan.focus()
        if (!copy) return
        await api.books.place(copy.id, target.shelfId)
        placed(await api.desk.copy(copy.id), copy.shelfId)
      } else {
        const shelfId = target.shelfId
        const input = { origin: target.origin, shelfId }
        const here = result.copies.filter(copy => copy.shelfId === shelfId).length
        const single = result.copies.length === 1 && here === 0 ? result.copies[0]! : null
        const where = result.copies.map(copy => copy.place).join(', ')
        notice(`${result.copies[0]!.title} kayıtlı (${where}). ${single ? 'Kitabın yeri mi değişti, yoksa başka bir kopya mı?' : 'Bu, başka bir kopya mı?'}`,
          ...(single ? [['Yeri değişti, bu rafa al', async () => {
            await api.books.place(single.id, shelfId)
            placed(await api.desk.copy(single.id), single.shelfId)
          }] as [string, () => Promise<unknown>]] : []),
          ['Yeni kopya olarak ekle', async () => {
            const copy = await api.desk.copy(await api.books.addCopy(result.copies[0]!.bookId, input))
            done.unshift({ copy, text: `Yeni kopya, yeri: ${copy.place}` })
            drawDone()
          }])
      }
    })
    listenScanner(scan, onCode)
    catchTyping(scan)
    shelf.addEventListener('change', () => {
      target.shelfId = Number(shelf.value)
      scan.focus()
    })
    page.append(heading('Toplu kayıt', button('Barkodu olmayan kitap', async () => {
      if (!target.shelfId) throw new Error('Önce raf seçin.')
      const id = await newBook({ dewey: dewey.read(), shelfId: target.shelfId, origin: origin.value })
      if (id) {
        const copy = await api.desk.copy(id)
        done.unshift({ copy, text: `Kaydedildi, yeri: ${copy.place}` })
        drawDone()
      }
      scan.focus()
    }), button('Kitaplar', () => app.go('books'))),
    h('div', { class: 'grid' }, field('Raf', shelf), field('Bu raftakilerin Dewey grubu (isteğe bağlı)', dewey.element), field('Nereden geldi (isteğe bağlı)', origin)),
    h('datalist', { id: 'intake-origins' }, origins.map(value => h('option', { value }))),
    scan, notices, h('div', { class: 'list' }, h('div', { class: 'stack' }, box, doneBox)))
    await draw()
    ask().catch(showError)
    if (target.shelfId) scan.focus()
    else shelf.focus()
  }
  start().catch(showError)
  return page
}
