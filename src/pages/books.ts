import { isbn13 } from '../../shared/text'
import { api, ApiError, type BookDetail, type Copy } from '../api'
import { app, confirmLoss, copyStatus, heading, originText, shelfOptions } from '../app'
import { button, confirmDialog, field, formDialog, guard, h, later, openDialog, select, showError, table, toast } from '../ui/dom'
import { openLabels } from '../ui/labels'
import { historyTable } from './history'

/** The last origin and shelf given, so entering a shelf of books in a row is quick. */
const last = { origin: '', shelfId: 0 }

async function copyFields(copy: { barcode: string; origin: string; shelfId: number | null }) {
  const [origins, shelves] = await Promise.all([api.books.origins(), shelfOptions()])
  const barcode = h('input', { type: 'text', value: copy.barcode, autocomplete: 'off', placeholder: 'Boş bırakılırsa program numara verir' })
  // The reader's Enter must not save a half-filled form.
  barcode.addEventListener('keydown', event => {
    if (event.key === 'Enter') event.preventDefault()
  })
  const origin = h('input', { type: 'text', value: copy.origin, autocomplete: 'off', list: 'origins', placeholder: 'Kitap bizimse boş bırakın' })
  const shelf = select(shelves, copy.shelfId ?? 0)
  return {
    nodes: [h('div', { class: 'grid' }, field('Barkod', barcode), field('Yeri', shelf), field('Nereden geldi (isteğe bağlı)', origin)),
      h('datalist', { id: 'origins' }, origins.map(value => h('option', { value })))],
    barcode,
    read: () => {
      last.origin = origin.value
      last.shelfId = Number(shelf.value)
      return { origin: last.origin, barcode: barcode.value, shelfId: last.shelfId || null }
    },
  }
}

async function bookFields(book: Partial<BookDetail['book']>) {
  const genres = await api.books.genres()
  const input = (name: 'title' | 'author' | 'publisher' | 'year' | 'isbn' | 'genre', props = {}): HTMLInputElement => h('input', { type: 'text', value: book[name] ?? '', autocomplete: 'off', ...props })
  const title = input('title', { required: true })
  const author = input('author')
  const publisher = input('publisher')
  const year = input('year', { inputmode: 'numeric', maxlength: 10 })
  const isbn = input('isbn')
  isbn.addEventListener('keydown', event => {
    if (event.key === 'Enter') event.preventDefault()
  })
  const genre = input('genre', { list: 'genres' })
  const note = h('textarea', { rows: 2 }, book.note ?? '')
  return {
    title,
    nodes: [field('Kitap adı', title), field('Yazar', author),
      h('div', { class: 'grid' }, field('Yayınevi', publisher), field('Basım yılı', year), field('ISBN', isbn), field('Tür', genre)),
      field('Not', note), h('datalist', { id: 'genres' }, genres.map(value => h('option', { value })))],
    read: () => ({ title: title.value, author: author.value, publisher: publisher.value, year: year.value, isbn: isbn.value, genre: genre.value, note: note.value }),
  }
}

/** The new book form; gives the new copy's id, or null. */
export async function newBook(start: { barcode?: string; title?: string } = {}): Promise<number | null> {
  const book = await bookFields({ title: start.title ?? '', isbn: isbn13(start.barcode ?? '') })
  const copy = await copyFields({ barcode: start.barcode ?? '', origin: last.origin, shelfId: last.shelfId })
  let made: number | null = null
  const save = async (): Promise<void> => {
    const input = copy.read()
    try {
      made = (await api.books.create(book.read(), input, false)).copyId
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'similar') throw error
      const add = await confirmDialog('Bu kitap zaten kayıtlı', `${error.message}. Aynı kitabın yeni bir kopyası olarak eklensin mi?`, 'Kopya olarak ekle')
      if (!add) throw new Error('Eklenmedi. Farklı bir kitapsa adını ayırt edecek biçimde yazın (cilt, basım gibi).')
      made = await api.books.addCopy(error.data as number, input)
    }
  }
  queueMicrotask(() => book.title.focus())
  const saved = await formDialog('Yeni kitap', [...book.nodes, h('h3', {}, 'Bu kopyanın bilgileri'), ...copy.nodes], save, { wide: true })
  if (saved && made) {
    const added = await api.desk.copy(made)
    toast(`Kaydedildi: ${added.title} (${added.barcode})`)
  }
  return made
}

async function editBook(book: BookDetail['book']): Promise<boolean> {
  const fields = await bookFields(book)
  return formDialog('Kitabı düzenle', fields.nodes, () => api.books.update(book.id, fields.read()), { wide: true })
}

async function editCopy(bookId: number, copy: Copy | null): Promise<boolean> {
  const fields = await copyFields(copy ?? { barcode: '', origin: last.origin, shelfId: last.shelfId })
  return formDialog(copy ? 'Kopyayı düzenle' : 'Yeni kopya', fields.nodes, async () => {
    const input = fields.read()
    if (copy) await api.books.updateCopy(copy.id, { ...input, barcode: input.barcode || copy.barcode })
    else await api.books.addCopy(bookId, input)
  }, { wide: true })
}

/** The book's card: its fields, copies and loans. */
export async function openBook(bookId: number): Promise<void> {
  const box = h('div', {})
  await openDialog('Kitap kartı', ({ close }) => {
    const draw = async (): Promise<void> => {
      const { book, copies, history } = await api.books.get(bookId)
      const after = (work: () => Promise<unknown>) => async (): Promise<void> => {
        await work()
        await draw()
      }
      const rows = [['Yazar', book.author], ['Yayınevi', book.publisher], ['Basım yılı', book.year], ['ISBN', book.isbn], ['Tür', book.genre], ['Not', book.note]]
      box.replaceChildren(
        h('div', { class: 'card-title' }, h('h3', {}, book.title), button('Düzenle', after(() => editBook(book)))),
        h('dl', { class: 'facts' }, rows.filter(([, value]) => value).flatMap(([name, value]) => [h('dt', {}, name!), h('dd', {}, value!)])),
        h('div', { class: 'card-title' }, h('h3', {}, copies.length > 1 ? `Kopyalar (${copies.length})` : 'Kopya'), h('div', { class: 'actions' }, button('Etiket bas', () => openLabels(copies)), button('Kopya ekle', after(() => editCopy(bookId, null))))),
        table<Copy>([
          { title: 'Barkod', cell: copy => copy.barcode },
          ...(copies.some(copy => copy.origin) ? [{ title: 'Nereden geldi', cell: (copy: Copy) => copy.origin }] : []),
          { title: 'Yeri', cell: copy => copy.place },
          { title: 'Durum', cell: copy => [copyStatus(copy), copy.loan ? ` ${copy.loan.member}` : ''] },
          {
            title: '', number: true, cell: copy => h('div', { class: 'actions' },
              button('Düzenle', after(() => editCopy(bookId, copy)), { kind: 'plain' }),
              copy.status === 'active'
                ? [
                    button('Kayıp', after(async () => {
                      if (await confirmLoss(copy)) await api.books.setStatus(copy.id, 'lost')
                    }), { kind: 'plain' }),
                    !copy.loan && button('Ayır', after(async () => {
                      if (await confirmDialog('Kütüphaneden ayır', 'Kitap artık ödünç verilmeyecek; kaydı ve geçmişi kalır. İstediğinizde geri alabilirsiniz.', 'Ayır')) await api.books.setStatus(copy.id, 'withdrawn')
                    }), { kind: 'plain' }),
                  ].filter(Boolean) as Node[]
                : button('Yeniden rafta say', after(() => api.books.setStatus(copy.id, 'active')), { kind: 'plain' }),
              !history.some(row => row.copyId === copy.id) && button('Sil', async () => {
                if (!await confirmDialog('Kopyayı sil', `${copy.barcode} numaralı kopya silinsin mi? Bu işlem geri alınamaz.`, 'Sil', true)) return
                const { bookRemoved } = await api.books.removeCopy(copy.id)
                toast('Silindi.')
                if (bookRemoved) close()
                else await draw()
              }, { kind: 'plain' })),
          },
        ], copies),
        h('h3', {}, 'Ödünç geçmişi'), historyTable(history, 'book', copies.length))
    }
    draw().catch(error => {
      showError(error)
      close()
    })
    return [box]
  }, { wide: true })
}

export function booksPage(part = ''): HTMLElement {
  const selected = new Map<number, Copy>()
  const query = h('input', { type: 'search', placeholder: 'Ad, yazar, yayınevi, tür ya da barkod', 'aria-label': 'Kitap ara' })
  const box = h('section', {})
  const count = h('span', { class: 'muted' })
  const filters = h('div', { class: 'row' })
  const labels = button('Etiket bas', () => openLabels([...selected.values()]))
  let shelf: HTMLSelectElement
  const status = select([{ value: '', label: 'Bütün durumlar' }, { value: 'in', label: 'Rafta' }, { value: 'out', label: 'Ödünçte' }, { value: 'lost', label: 'Kayıp' }, { value: 'withdrawn', label: 'Ayrılmış / geri gönderilmiş' }], part, { 'aria-label': 'Durum' })

  // Only there while the library holds books from elsewhere.
  const origins = button('Başka yerden gelenler', () => app.go('books', 'origins'))
  origins.hidden = true

  const showSelected = (): void => {
    labels.textContent = selected.size > 0 ? `Etiket bas (${selected.size})` : 'Etiket bas'
    labels.disabled = selected.size === 0
  }
  let asked = 0
  const draw = async (): Promise<void> => {
    const mine = ++asked
    const rows = await api.books.list({
      query: query.value, status: status.value as 'in',
      shelfId: shelf.value === '-1' ? 'none' : Number(shelf.value),
    })
    if (mine !== asked) return
    for (const id of selected.keys()) if (!rows.some(row => row.id === id)) selected.delete(id)
    showSelected()
    origins.hidden = (await api.books.origins()).length === 0
    count.textContent = `${rows.length} kitap`
    const boxes = new Map<number, HTMLInputElement>()
    const all = h('input', {
      type: 'checkbox', 'aria-label': 'Listedekilerin tümünü seç', onchange: () => {
        selected.clear()
        if (all.checked) for (const row of rows) selected.set(row.id, row)
        for (const [id, check] of boxes) check.checked = selected.has(id)
        showSelected()
      },
    })
    box.replaceChildren(table<Copy>([
      {
        title: '', cell: copy => {
          const check = h('input', {
            type: 'checkbox', checked: selected.has(copy.id), 'aria-label': `${copy.title} seç`, onchange: () => {
              if (check.checked) selected.set(copy.id, copy)
              else selected.delete(copy.id)
              showSelected()
            },
          })
          boxes.set(copy.id, check)
          return check
        },
      },
      { title: 'Kitap adı', cell: copy => [h('strong', {}, copy.title), copy.origin && h('div', { class: 'muted' }, originText(copy))] },
      { title: 'Yazar', cell: copy => copy.author },
      { title: 'Barkod', cell: copy => copy.barcode },
      { title: 'Yeri', cell: copy => copy.place },
      { title: 'Durum', cell: copyStatus },
    ], rows, {
      empty: query.value ? 'Aramaya uyan kitap yok.' : 'Kitap yok.',
      onrow: guard(async copy => {
        await openBook(copy.bookId)
        await draw()
      }),
    }))
    box.querySelector('th')?.append(all)
  }
  const start = async (): Promise<void> => {
    const shelves = await shelfOptions('Bütün yerler')
    shelf = select([...shelves, { value: -1, label: 'Yeri belirtilmemiş' }], 0, { 'aria-label': 'Yer' })
    for (const control of [status, shelf]) control.addEventListener('change', () => draw().catch(showError))
    query.addEventListener('input', later(() => draw().catch(showError)))
    filters.append(query, status, shelf, count)
    await draw()
    query.focus()
  }
  start().catch(showError)
  showSelected()
  return h('div', { class: 'page' }, heading('Kitaplar', origins, button('Toplu yerleştirme', () => app.go('books', 'place')), button('Raf sayımı', () => app.go('books', 'count')), labels, button('Yeni kitap', async () => {
    // One after another until the form is closed without saving.
    while (await newBook()) await draw()
  }, { kind: 'primary' })), filters, box)
}

