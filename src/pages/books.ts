import { showDay } from '../../shared/dates'
import { deweyLabel, GROUPS } from '../../shared/dewey'
import { isbn13 } from '../../shared/text'
import { api, ApiError, type BookDetail, type Copy } from '../api'
import { app, confirmLoss, copyStatus, heading, isAdmin, listPage, memberLine, originText, shelfOptions } from '../app'
import { button, confirmDialog, field, formDialog, guard, h, later, openDialog, select, showError, table, toast } from '../ui/dom'
import { coverBox, editCover } from '../ui/cover'
import { deweyBox } from '../ui/dewey'
import { openLabels } from '../ui/labels'
import { importBooks } from './bookimport'
import { historyTable } from './history'
import { pickMember } from './members'

/** The last origin and shelf given, so entering a shelf of books in a row is quick. */
const last = { origin: '', shelfId: 0 }

export async function copyFields(copy: { barcode: string; origin: string; shelfId: number | null }) {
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

export async function bookFields(book: Partial<BookDetail['book']>) {
  const input = (name: 'title' | 'author' | 'publisher' | 'year' | 'isbn', props = {}): HTMLInputElement => h('input', { type: 'text', value: book[name] ?? '', autocomplete: 'off', ...props })
  const title = input('title', { required: true })
  const author = input('author')
  const publisher = input('publisher')
  const year = input('year', { inputmode: 'numeric', maxlength: 10 })
  const isbn = input('isbn')
  isbn.addEventListener('keydown', event => {
    if (event.key === 'Enter') event.preventDefault()
  })
  const dewey = deweyBox(book.dewey ?? '')
  const note = h('textarea', { rows: 2 }, book.note ?? '')
  const info = h('p', { class: 'muted', hidden: true })
  /** Fills the empty boxes from the internet; what was typed meanwhile stays. */
  const lookUp = async (): Promise<void> => {
    if (!isbn.value) return
    info.hidden = false
    info.textContent = 'Kitabın bilgisi internette aranıyor… Beklemeden yazabilirsiniz.'
    const found = await api.intake.info(isbn.value).catch(() => null)
    info.textContent = found ? 'Bilgiler internetten geldi; kaydetmeden önce göz atın.' : 'Bu kitabın bilgisi internette bulunamadı; elle yazın.'
    if (!found) return
    for (const [box, value] of [[title, found.title], [author, found.author], [publisher, found.publisher], [year, found.year]] as const) if (!box.value) box.value = value
  }
  return {
    title,
    lookUp,
    nodes: [info, field('Kitap adı', title), field('Yazar', author),
      h('div', { class: 'grid' }, field('Yayınevi', publisher), field('Basım yılı', year), field('ISBN', isbn), field('Dewey (konu)', dewey.element)),
      field('Not', note)],
    read: () => ({ title: title.value, author: author.value, publisher: publisher.value, year: year.value, isbn: isbn.value, dewey: dewey.read(), note: note.value }),
  }
}

/** The new book form; gives the new copy's id, or null. */
export async function newBook(start: { barcode?: string; title?: string; dewey?: string; shelfId?: number; origin?: string } = {}): Promise<number | null> {
  const book = await bookFields({ title: start.title ?? '', isbn: isbn13(start.barcode ?? ''), dewey: start.dewey })
  const copy = await copyFields({ barcode: isbn13(start.barcode ?? '') ? '' : start.barcode ?? '', origin: start.origin ?? last.origin, shelfId: start.shelfId ?? last.shelfId })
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
  void book.lookUp()
  const saved = await formDialog('Yeni kitap', [...book.nodes, h('h3', {}, 'Bu kopyanın bilgileri'), ...copy.nodes], save, { wide: true })
  if (saved && made) {
    const added = await api.desk.copy(made)
    // The cover comes by itself when it can; nobody waits for it.
    void api.covers.askOne(added.bookId).catch(() => {})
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

/** Puts a member on the book's waiting list. */
export async function reserve(bookId: number): Promise<void> {
  const memberId = await pickMember('Kitabı kim bekliyor?')
  if (!memberId) return
  await api.desk.reserve(bookId, memberId)
  toast('Ayırtıldı. Kitap iade edilince program hatırlatır.')
}

type BulkChange = Awaited<ReturnType<typeof api.books.bulk>>

/** One shelf or Dewey number for many books; gives what was replaced, or null. */
async function changeMany(copies: Copy[]): Promise<BulkChange | null> {
  const shelf = select([{ value: -1, label: 'Değişmesin' }, ...await shelfOptions()], -1)
  const dewey = deweyBox('', 'Yeni Dewey')
  const onlyEmpty = h('input', { type: 'checkbox', checked: true })
  const titles = new Set(copies.map(copy => copy.bookId)).size
  const made: BulkChange[] = []
  await formDialog('Topluca değiştir', [
    h('p', {}, `Seçili ${copies.length} kitap${titles < copies.length ? ` (${titles} farklı ad)` : ''} birlikte değişir.`),
    field('Yeni yeri', shelf), field('Yeni Dewey (konu)', dewey.element, 'Boş bırakılırsa değişmez. Dewey kitabın bütün kopyalarında geçerlidir.'),
    h('label', { class: 'check' }, onlyEmpty, 'Dewey’i yalnız boş olan kitaplara yaz'),
  ], async () => {
    made.push(await api.books.bulk(copies.map(copy => copy.id), { shelfId: shelf.value === '-1' ? undefined : Number(shelf.value) || null, dewey: dewey.read() || undefined, onlyEmpty: onlyEmpty.checked }))
  }, { yes: 'Değiştir' })
  return made[0] ?? null
}

/** The book's card: its fields, copies and loans. */
export async function openBook(bookId: number): Promise<void> {
  const box = h('div', {})
  await openDialog('Kitap kartı', ({ close }) => {
    const draw = async (): Promise<void> => {
      const [{ book, copies, history }, waiting, cover] = await Promise.all([api.books.get(bookId), api.desk.waiting(bookId), api.covers.get(bookId)])
      const after = (work: () => Promise<unknown>) => async (): Promise<void> => {
        await work()
        await draw()
      }
      const rows = [['Yazar', book.author], ['Yayınevi', book.publisher], ['Basım yılı', book.year], ['ISBN', book.isbn], ['Dewey', deweyLabel(book.dewey)], ['Not', book.note]]
      box.replaceChildren(
        h('div', { class: 'book-head' }, coverBox(book, cover.url), h('div', {},
          h('div', { class: 'card-title' }, h('h3', {}, book.title), h('div', { class: 'actions' }, button(cover.url ? 'Kapağı değiştir' : 'Kapak ekle', after(() => editCover(book))), button('Düzenle', after(() => editBook(book))))),
          h('dl', { class: 'facts' }, rows.filter(([, value]) => value).flatMap(([name, value]) => [h('dt', {}, name!), h('dd', {}, value!)])))),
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
        ...(waiting.length > 0 || copies.some(copy => copy.loan) ? [
          h('div', { class: 'card-title' }, h('h3', {}, `Bekleyenler (${waiting.length})`), button('Ayırt', after(() => reserve(bookId)))),
          table([
            { title: 'Üye', cell: row => memberLine({ name: row.member, className: row.className }) }, { title: 'Ayırtma günü', cell: row => showDay(row.since) },
            { title: '', number: true, cell: row => button('Ayırtmayı kaldır', after(() => api.desk.cancelWaiting(row.id)), { kind: 'plain' }) },
          ], waiting, { empty: 'Bu kitabı bekleyen yok.' }),
        ] : []),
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
  const query = h('input', { type: 'search', placeholder: 'Ad, yazar, yayınevi, konu ya da barkod', 'aria-label': 'Kitap ara' })
  const box = h('section', {})
  const count = h('span', { class: 'muted' })
  const filters = h('div', { class: 'row' })
  const hint = h('p', { class: 'muted' }, 'ISBN’i olmayan ya da birden çok kopyası olan, etiketi henüz basılmamış kitaplar. Ötekiler arka kapaktaki ISBN ile okutulur.')
  const labels = button('Etiket bas', async () => {
    await openLabels([...selected.values()])
    await draw()
  })
  let changed: BulkChange | null = null
  const undo = button('Değişikliği geri al', async () => {
    if (!changed) return
    await api.books.undoBulk(changed)
    changed = null
    undo.hidden = true
    toast('Değişiklik geri alındı.')
    await draw()
  })
  undo.hidden = true
  const many = button('Topluca değiştir', async () => {
    const done = await changeMany([...selected.values()])
    if (!done) return
    const parts = [done.copies.length > 0 && `${done.copies.length} kitabın yeri`, done.books.length > 0 && `${done.books.length} kitabın Dewey’i`].filter(Boolean)
    toast(parts.length > 0 ? `${parts.join(' ve ')} değişti.` : 'Değişen kitap yok.')
    if (parts.length > 0) {
      changed = done
      undo.hidden = false
    }
    await draw()
  })
  let shelf: HTMLSelectElement
  const dewey = select([{ value: '', label: 'Bütün konular' }, ...GROUPS.map(group => ({ value: group.no, label: `${group.no} ${group.name}` })), { value: 'none', label: 'Dewey numarası boş' }], '', { 'aria-label': 'Konu' })
  const status = select([{ value: '', label: 'Bütün durumlar' }, { value: 'in', label: 'Rafta' }, { value: 'out', label: 'Ödünçte' }, { value: 'lost', label: 'Kayıp' }, { value: 'withdrawn', label: 'Ayrılmış / geri gönderilmiş' }, { value: 'label', label: 'Etiket gerekenler' }], part, { 'aria-label': 'Durum' })

  // Only there while the library holds books from elsewhere.
  const origins = button('Başka yerden gelenler', () => app.go('books', 'origins'))
  origins.hidden = true

  const showSelected = (): void => {
    labels.textContent = selected.size > 0 ? `Etiket bas (${selected.size})` : 'Etiket bas'
    labels.disabled = selected.size === 0
    many.disabled = selected.size === 0
  }
  let asked = 0
  const draw = async (): Promise<void> => {
    const mine = ++asked
    const rows = await api.books.list({
      query: query.value, status: status.value as 'in',
      shelfId: shelf.value === '-1' ? 'none' : Number(shelf.value), dewey: dewey.value, sort: dewey.value ? 'dewey' : 'title',
    })
    if (mine !== asked) return
    for (const id of selected.keys()) if (!rows.some(row => row.id === id)) selected.delete(id)
    showSelected()
    origins.hidden = (await api.books.origins()).length === 0
    count.textContent = `${rows.length} kitap`
    hint.hidden = status.value !== 'label'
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
      { title: 'Dewey', cell: copy => h('span', { title: deweyLabel(copy.dewey) }, copy.dewey) },
      { title: 'Yeri', cell: copy => copy.place },
      { title: 'Durum', cell: copyStatus },
    ], rows, {
      empty: status.value === 'label' ? 'Etiket basılması gereken kitap yok.' : query.value ? 'Aramaya uyan kitap yok.' : 'Kitap yok.',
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
    for (const control of [status, shelf, dewey]) control.addEventListener('change', () => draw().catch(showError))
    query.addEventListener('input', later(() => draw().catch(showError)))
    filters.append(query, status, dewey, shelf, count)
    await draw()
    query.focus()
  }
  start().catch(showError)
  showSelected()
  return listPage(heading('Kitaplar', origins, isAdmin() && button('Excel’den kitap al', async () => {
    if (await importBooks()) app.go('books')
  }), button('Toplu kayıt', () => app.go('books', 'intake')), button('Raf sayımı', () => app.go('books', 'count')), undo, many, labels, button('Yeni kitap', async () => {
    // One after another until the form is closed without saving.
    while (await newBook()) await draw()
  }, { kind: 'primary' })), filters, hint, box)
}

