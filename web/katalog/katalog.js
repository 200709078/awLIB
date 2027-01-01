// Katalog sayfası: awLIB'in gönderdiği katalog.json'u okur; arama ve süzme tarayıcıda yapılır.
// Kitap: [ad, yazar, Dewey, ana konu, kopya, raftaki kopya, yerler, yayınevi, yıl, ISBN, kapak] (bkz. electron/catalog.ts).

const STEP = 50
const FOLD = { ı: 'i', ş: 's', ğ: 'g', ü: 'u', ö: 'o', ç: 'c' }
/** shared/text.ts'teki fold ile aynı: "Çalıkuşu" ve "CALIKUSU" aynı sayılır. */
const fold = text => text.toLocaleLowerCase('tr').replace(/[ışğüöç]/g, letter => FOLD[letter]).normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim()
const $ = id => document.getElementById(id)
const element = (tag, className, text) => {
  const made = document.createElement(tag)
  if (className) made.className = className
  made.textContent = text
  return made
}

let books = []
let found = []
let shown = 0

/** Konunun rengi; shared/cover.ts ile aynı. */
const COLORS = { '': '#64748b', 0: '#475569', 1: '#6d28d9', 2: '#0f766e', 3: '#b45309', 4: '#be185d', 5: '#15803d', 6: '#0e7490', 7: '#a21caf', 8: '#1d4ed8', 9: '#9a3412' }
/** Yazar yerine yazılan genel adlar: bunların "diğer kitapları" bir şey anlatmaz. */
const NOBODY = new Set(['', 'anonim', 'komisyon', 'kolektif', 'heyet', 'kurul', 'derleme'])

/** Kapak; yoksa ya da yüklenemezse konunun renginde, kitabın adı yazan sade bir kapak. */
function cover([title, , dewey, , , , , , , , image = ''], big) {
  const box = element('div', `cover cover--${big ? 'big' : 'small'}`, '')
  box.style.setProperty('--cover', COLORS[dewey.slice(0, 1)] ?? COLORS[''])
  const plain = element('span', '', big ? title : (title.match(/[\p{L}\d]/u)?.[0] ?? '').toLocaleUpperCase('tr'))
  box.setAttribute('aria-hidden', 'true')
  if (!image) {
    box.append(plain)
    return box
  }
  const picture = document.createElement('img')
  picture.alt = ''
  picture.loading = 'lazy'
  picture.decoding = 'async'
  picture.addEventListener('error', () => box.replaceChildren(plain))
  picture.src = `kapak/${image}.jpg`
  box.append(picture)
  return box
}

const state = ([, , , , copies, inside]) => element('span', `state state--${inside > 0 ? 'in' : 'out'}`, inside > 0 ? (copies > 1 ? `Rafta: ${inside} / ${copies}` : 'Rafta') : 'Ödünçte')
const button = (className, text, action) => {
  const made = element('button', className, text)
  made.type = 'button'
  made.addEventListener('click', action)
  return made
}

function row(entry) {
  const { book, topic } = entry
  const [title, author, dewey, , , , places] = book
  const item = document.createElement('li')
  const text = element('div', 'text', '')
  const head = element('div', 'head', '')
  const name = element('h2', '', '')
  name.append(button('open', title, () => go(entry)))
  head.append(name, state(book))
  text.append(head)
  if (author) text.append(element('p', '', author))
  if (dewey) text.append(element('p', 'muted', [dewey, topic].filter(Boolean).join(' ')))
  if (places.length > 0) text.append(element('p', 'place', places.join(', ')))
  item.append(cover(book, false), text)
  return item
}

// ---- Kitabın ayrıntısı ----
// Her açılan kitap tarayıcı geçmişine girer: telefonun geri tuşu önceki kitaba, sonra listeye döner.

const depth = () => history.state?.depth ?? 0
function go(entry) {
  history.pushState({ book: books.indexOf(entry), depth: depth() + 1 }, '')
  show(entry)
}
/** Pencereyi kapatır, açılan kitapları geçmişten geri sarar; `then` liste yerine gelince çalışır. */
function leave(then) {
  if (then) addEventListener('popstate', () => then(), { once: true })
  history.go(-depth())
}

function related(title, entries, all, current) {
  if (entries.length === 0) return ''
  const box = element('section', 'related', '')
  const heading = element('h3', '', title)
  // Kitabın sırasından başlanır: her kitapta başka öneriler çıkar. Raftakiler önce.
  const at = books.indexOf(current)
  const order = entry => (books.indexOf(entry) - at + books.length) % books.length
  const few = entries.map(entry => ({ entry, order: order(entry) })).sort((a, b) => Number(b.entry.book[5] > 0) - Number(a.entry.book[5] > 0) || a.order - b.order).slice(0, 5)
  if (entries.length > few.length) {
    heading.append(button('', `Hepsi (${entries.length + 1})`, () => leave(() => {
      $('query').value = all
      $('group').value = ''
      $('inside').checked = false
      search()
      scrollTo(0, 0)
    })))
  }
  const list = document.createElement('ul')
  for (const { entry } of few) {
    const item = document.createElement('li')
    const open = button('', '', () => go(entry))
    open.append(cover(entry.book, false), element('strong', '', entry.book[0]), state(entry.book))
    item.append(open)
    list.append(item)
  }
  box.append(heading, list)
  return box
}

function show(entry) {
  const { book, topic } = entry
  const [title, author, dewey, , copies, inside, places, publisher = '', year = '', isbn = ''] = book
  const top = element('div', 'top-part', '')
  const text = document.createElement('div')
  const name = element('h2', '', title)
  name.id = 'book-title'
  text.append(name)
  if (author) text.append(element('p', '', author))
  text.append(state(book))
  if (places.length > 0) text.append(element('p', 'place place--big', places.join(', ')))
  top.append(cover(book, true), text)
  const facts = element('dl', 'facts', '')
  const count = copies > 1 ? `${copies} kopya; ${inside === copies ? 'hepsi rafta' : inside > 0 ? `${inside} tanesi rafta` : 'hepsi ödünçte'}` : ''
  for (const [label, value] of [['Konu', [dewey, topic].filter(Boolean).join(' ')], ['Kopya', count], ['Yayınevi', publisher], ['Basım yılı', year], ['ISBN', isbn]]) {
    if (value) facts.append(element('dt', '', label), element('dd', '', value))
  }
  const writer = fold(author)
  const byAuthor = NOBODY.has(writer) ? [] : books.filter(other => other !== entry && fold(other.book[1]) === writer)
  const byTopic = dewey ? books.filter(other => other !== entry && other.book[2] === dewey && !byAuthor.includes(other)) : []
  $('detail').replaceChildren(top, ...(facts.childElementCount > 0 ? [facts] : []), related('Bu yazarın diğer kitapları', byAuthor, author, entry), related('Aynı konudaki kitaplar', byTopic, topic, entry))
  if (!$('book').open) $('book').showModal()
  $('book').scrollTop = 0
}

addEventListener('popstate', () => {
  const entry = books[history.state?.book]
  if (entry) show(entry)
  else $('book').close()
})
$('close').addEventListener('click', () => leave())
$('book').addEventListener('cancel', event => {
  event.preventDefault()
  leave()
})
// Pencerenin dışına tıklamak da kapatır.
$('book').addEventListener('click', event => { if (event.target === $('book')) leave() })
// Yenilenen sayfa listeyle başlar.
history.replaceState(null, '')

function more() {
  const part = found.slice(shown, shown + STEP)
  $('list').append(...part.map(row))
  shown += part.length
  $('more').hidden = shown >= found.length
  $('more').textContent = `Daha fazla göster (${(found.length - shown).toLocaleString('tr')} kitap daha)`
}

function search() {
  const words = fold($('query').value).split(' ').filter(Boolean)
  const group = $('group').value
  const inside = $('inside').checked
  found = books.filter(({ book, text }) => (!group || (group === '-' ? !book[3] : book[3] === group)) && (!inside || book[5] > 0) && words.every(word => text.includes(word)))
  // Adı aranan sözle başlayan kitap önce gelir.
  if (words.length > 0) found.sort((a, b) => Number(b.text.startsWith(words[0])) - Number(a.text.startsWith(words[0])))
  shown = 0
  $('list').replaceChildren()
  // Aşağıdayken arama değişirse yeni liste baştan görünür.
  if (scrollY > $('search').offsetTop) scrollTo(0, 0)
  $('count').textContent = found.length > 0 ? `${found.length.toLocaleString('tr')} kitap` : 'Aramanıza uyan kitap yok.'
  more()
}

try {
  const response = await fetch('katalog.json', { cache: 'no-cache' })
  if (response.status === 404) throw new Error('Katalog henüz yayımlanmadı.')
  if (!response.ok) throw new Error('Katalog şu anda açılamıyor. Biraz sonra yeniden deneyin.')
  const data = await response.json()
  books = data.books.map(book => {
    const topic = data.topics[book[2]] ?? ''
    return { book, topic, text: fold(`${book[0]} ${book[1]} ${topic}`) }
  })
  if (data.school) {
    $('school').textContent = `${data.school} Kütüphanesi`
    document.title = `${data.school} Kütüphanesi`
  }
  for (const [no, name] of data.groups) $('group').append(new Option(name, no))
  if (books.some(({ book }) => !book[3])) $('group').append(new Option('Konusu yazılmamış', '-'))
  const [day, time] = data.at.split('T')
  $('at').textContent = `Son güncelleme: ${day.split('-').reverse().join('.')} ${time.slice(0, 5)}. Kitabın durumu o zamandan sonra değişmiş olabilir.`
  let timer = 0
  $('query').addEventListener('input', () => {
    clearTimeout(timer)
    timer = setTimeout(search, 120)
  })
  $('group').addEventListener('change', search)
  $('inside').addEventListener('change', search)
  $('more').addEventListener('click', more)
  $('search').addEventListener('submit', event => {
    event.preventDefault()
    $('query').blur()
  })
  search()
} catch (error) {
  $('count').textContent = error instanceof TypeError || error instanceof SyntaxError ? 'Katalog açılamadı. İnternet bağlantınızı denetleyin.' : error.message
}
