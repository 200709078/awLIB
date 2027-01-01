import { coverColor } from '../../shared/cover'
import { api } from '../api'
import { button, guard, h, openDialog, showError, toast } from './dom'

interface Book { id: number; title: string; dewey: string; isbn: string }

/** The book's cover; until it comes, or without one, a plain one in the colour of its subject. */
export function coverBox(book: Omit<Book, 'isbn'>, url?: string): HTMLElement {
  const box = h('div', { class: 'cover', style: `--cover: ${coverColor(book.dewey)}`, 'aria-hidden': 'true' }, h('span', {}, book.title))
  const show = (source: string): void => {
    if (source) box.replaceChildren(h('img', { src: source, alt: '' }))
  }
  if (url === undefined) api.covers.get(book.id).then(cover => show(cover.url)).catch(showError)
  else show(url)
  return box
}

const WIDTH = 360
const HEIGHT = 540

/** Any picture the browser can read, made small enough for the records and the web. */
async function shrink(file: Blob): Promise<Uint8Array> {
  const picture = await createImageBitmap(file).catch(() => {
    throw new Error('Bu dosya bir resim olarak açılamadı.')
  })
  const scale = Math.min(1, WIDTH / picture.width, HEIGHT / picture.height)
  const canvas = h('canvas', {})
  canvas.width = Math.max(1, Math.round(picture.width * scale))
  canvas.height = Math.max(1, Math.round(picture.height * scale))
  const context = canvas.getContext('2d')!
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingQuality = 'high'
  context.drawImage(picture, 0, 0, canvas.width, canvas.height)
  picture.close()
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', .82))
  if (!blob) throw new Error('Resim hazırlanamadı.')
  return new Uint8Array(await blob.arrayBuffer())
}

/** Chooses, pastes, fetches or removes a cover. */
export async function editCover(book: Book): Promise<void> {
  const current = await api.covers.get(book.id)
  await openDialog('Kapak görseli', ({ close, element }) => {
    const use = guard(async (file: Blob) => {
      await api.covers.set(book.id, await shrink(file))
      toast('Kapak kaydedildi.')
      close()
    })
    const input = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': 'Kapak dosyası', onchange: () => { if (input.files?.[0]) void use(input.files[0]) } })
    element.addEventListener('paste', event => {
      event.preventDefault()
      const file = [...event.clipboardData?.files ?? []].find(item => item.type.startsWith('image/'))
      if (file) void use(file)
      else toast('Panoda resim yok. Resme sağ tıklayıp “Resmi kopyala”yı seçin.', 'error')
    })
    return [
      h('div', { class: 'cover-edit' }, coverBox(book, current.url),
        h('div', {}, h('p', {}, 'Bilgisayardan bir resim seçin ya da başka yerde kopyaladığınız resmi burada Ctrl+V ile yapıştırın.'),
          h('p', { class: 'muted' }, 'Kapak web kataloğunda da görünür.'))),
      input,
      h('footer', { class: 'actions' },
        current.url && button('Kapağı kaldır', async () => {
          await api.covers.remove(book.id)
          toast('Kapak kaldırıldı.')
          close()
        }),
        book.isbn && button('İnternetten getir', async () => {
          const { online, found } = await api.covers.askOne(book.id, true)
          if (!online) throw new Error('İnternete ulaşılamadı.')
          if (!found) throw new Error('Bu kitabın kapağı internette bulunamadı.')
          toast('Kapak kaydedildi.')
          close()
        }),
        button('Dosya seç', () => input.click(), { kind: 'primary' })),
    ]
  })
}

/** Fetches the covers of every book that was not asked about yet; can be stopped and gone on with later. */
export async function fetchCovers(): Promise<void> {
  const { left, covers } = await api.covers.counts()
  let going = true
  await openDialog('Kapakları getir', ({ close }) => {
    const line = h('p', { role: 'status' }, left > 0 ? `${left.toLocaleString('tr')} kitabın kapağı henüz aranmadı.` : 'ISBN’i olan bütün kitapların kapağı arandı.')
    const bar = h('progress', { max: left, hidden: true })
    const start = button('Başla', async () => {
      start.hidden = true
      bar.hidden = false
      let after: number | null = 0
      let found = 0
      let online = true
      while (going && online && after !== null) {
        const answer: Awaited<ReturnType<typeof api.covers.askNext>> = await api.covers.askNext(after)
        ;({ online, last: after } = answer)
        found += answer.found
        const rest = (await api.covers.counts()).left
        bar.value = left - rest
        line.textContent = `${(left - rest).toLocaleString('tr')} / ${left.toLocaleString('tr')} kitaba bakıldı, ${found.toLocaleString('tr')} kapak bulundu.`
        if (after === null && rest > 0) line.textContent += ` ${rest} kapak indirilemedi; sonra yeniden deneyin.`
      }
      if (!online) line.textContent += ' İnternete ulaşılamadı; kaldığı yerden sonra sürdürebilirsiniz.'
      bar.hidden = true
      stop.textContent = 'Kapat'
    }, { kind: 'primary', disabled: left === 0 })
    const stop = button('Vazgeç', close)
    return [
      h('p', {}, 'ISBN’i olan kitapların kapağı Open Library’den alınır; yalnız ISBN gönderilir. Türkçe kitapların bir bölümü orada yoktur. Çok kitapta uzun sürebilir; durdurup sonra sürdürebilirsiniz.'),
      covers > 0 && h('p', { class: 'muted' }, `Kapağı olan kitap: ${covers.toLocaleString('tr')}`),
      line, bar, h('footer', { class: 'actions' }, stop, start),
    ]
  })
  going = false
}
