import assert from 'node:assert/strict'
import test from 'node:test'
import { addBook, jpeg, open } from './helpers.mjs'

const A = '9789753638029'
const B = '9780306406157'
const answer = ids => JSON.stringify(Object.fromEntries(Object.entries(ids).map(([isbn, id]) => [`ISBN:${isbn}`, { title: 'x', cover: id && { medium: `https://covers.openlibrary.org/b/id/${id}-M.jpg` } }])))

test('kapak: internetten bir kez aranır, bulunmayan yeniden sorulmaz', async t => {
  const asked = []
  const pictures = []
  const lib = open(t, {
    fetchText: async url => { asked.push(url); return answer({ [A]: 11, [B]: null }) },
    fetchBytes: async url => { pictures.push(url); return jpeg('a') },
  })
  const a = addBook(lib, 'A', { isbn: A })
  const b = addBook(lib, 'B', { isbn: B })
  addBook(lib, 'ISBN yok')
  assert.deepEqual(await lib.call('covers.counts'), { covers: 0, left: 2 })
  assert.deepEqual(await lib.call('covers.askNext', 0), { online: true, found: 1, last: null })
  assert.deepEqual(pictures, ['https://covers.openlibrary.org/b/id/11-M.jpg'])
  assert.match((await lib.call('covers.get', a.bookId)).url, /^data:image\/jpeg;base64,/)
  assert.deepEqual(await lib.call('covers.get', b.bookId), { source: 'none', url: '' })
  assert.deepEqual(await lib.call('covers.counts'), { covers: 1, left: 0 })
  await lib.call('covers.askNext', 0)
  await lib.call('covers.askOne', b.bookId)
  assert.equal(asked.length, 1)
  await lib.call('covers.askOne', b.bookId, true)
  assert.equal(asked.length, 2, 'elle istenince yeniden sorulur')
})

test('kapak: internet yoksa ya da resim bozuksa kayıt bozulmaz', async t => {
  let text = async () => { throw new Error('offline') }
  let bytes = async () => { throw new Error('offline') }
  const lib = open(t, { fetchText: (...v) => text(...v), fetchBytes: (...v) => bytes(...v) })
  const { bookId } = addBook(lib, 'A', { isbn: A })
  assert.equal((await lib.call('covers.askNext', 0)).online, false)
  text = async () => answer({ [A]: 5 })
  assert.deepEqual(await lib.call('covers.askNext', 0), { online: true, found: 0, last: null })
  assert.equal((await lib.call('covers.counts')).left, 1, 'inmeyen resim sonra yeniden denenir')
  bytes = async () => new TextEncoder().encode('<html>'.repeat(300))
  await lib.call('covers.askNext', 0)
  assert.equal((await lib.call('covers.get', bookId)).source, 'none')
})

test('kapak: elle konan korunur, kaldırılan geri gelmez, ISBN değişince internetten gelen düşer', async t => {
  const lib = open(t, { fetchText: async url => answer({ [url.includes(A) ? A : B]: 7 }), fetchBytes: async () => jpeg('web') })
  const { bookId, copyId } = addBook(lib, 'A', { isbn: A })
  await assert.rejects(lib.call('covers.set', bookId, new Uint8Array([1, 2, 3])), /okunamadı/)
  await assert.rejects(lib.call('covers.set', bookId, new Uint8Array([...jpeg(), ...new Uint8Array(200_000)])), /büyük/)
  await assert.rejects(lib.call('covers.set', 999, jpeg()), /bulunamadı/)
  await lib.call('covers.set', bookId, jpeg('own'))
  await lib.call('covers.askNext', 0)
  const input = (await lib.call('books.get', bookId)).book
  await lib.call('books.update', bookId, { ...input, isbn: B })
  assert.equal((await lib.call('covers.get', bookId)).source, 'own')
  await lib.call('covers.remove', bookId)
  await lib.call('covers.askNext', 0)
  assert.equal((await lib.call('covers.get', bookId)).source, 'none')
  await lib.call('covers.askOne', bookId, true)
  assert.equal((await lib.call('covers.get', bookId)).source, 'web')
  await lib.call('books.update', bookId, { ...input, isbn: A })
  assert.equal((await lib.call('covers.get', bookId)).source, '')
  await lib.call('covers.set', bookId, jpeg())
  assert.deepEqual(await lib.call('books.removeCopy', copyId), { bookRemoved: true })
  assert.deepEqual(await lib.call('covers.counts'), { covers: 0, left: 0 })
})

test('kapak: yirmiden çok kitap parça parça sorulur', async t => {
  const lib = open(t, { fetchText: async () => '{}' })
  const isbn = n => { const d = `978${String(n).padStart(9, '0')}`; return d + (10 - [...d].reduce((s, c, i) => s + c * (i % 2 ? 3 : 1), 0) % 10) % 10 }
  for (let n = 1; n <= 23; n++) addBook(lib, `K${n}`, { isbn: isbn(n) })
  const first = await lib.call('covers.askNext', 0)
  assert.ok(first.last)
  assert.equal((await lib.call('covers.askNext', first.last)).last, null)
  assert.equal((await lib.call('covers.counts')).left, 0)
})
