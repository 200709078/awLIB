import assert from 'node:assert/strict'
import test from 'node:test'
import { memberCode, memberIdOf, spineLines } from '../dist-electron/shared/labels.js'
import { addBook, addStudent, open } from './helpers.mjs'

test('sırt etiketi: Dewey, soyadın üç harfi, kitap adının ilk harfi', () => {
  const lines = (title, author, dewey = '813') => spineLines({ title, author, dewey }).join(' ')
  assert.equal(lines('ÇALIKUŞU', 'REŞAT NURİ GÜNTEKİN'), '813 GÜN ç')
  assert.equal(lines('İnce Memed', 'Yaşar Kemal'), '813 KEM i')
  assert.equal(lines('... Ve Gazel', 'İskender Pala', ''), 'PAL v')
  assert.equal(lines('Kitap', 'ATTAR - CEMAL AYDIN'), '813 ATT k')
  assert.equal(lines('Kitap', 'CHRIS FREEMAN VE LUC SOETE'), '813 FRE k')
  assert.equal(lines('Dede Korkut', 'Anonim'), '813 DED')
  assert.equal(lines('Dede Korkut', ''), '813 DED')
})

test('üye barkodu: üyeyi bulur, kitap numarasıyla karışmaz', async t => {
  const lib = open(t)
  const id = addStudent(lib, 'Ayşe Yılmaz', '123')
  assert.equal(memberIdOf(memberCode(id)), id)
  assert.equal((await lib.call('desk.memberByCode', memberCode(id))).name, 'Ayşe Yılmaz')
  assert.deepEqual((await lib.call('desk.pick', memberCode(id))).map(member => member.id), [id])
  for (const code of ['60009999', '70000001', '123', '']) assert.equal(await lib.call('desk.memberByCode', code), null)
  await lib.call('settings.addCabinet', '1', 1)
  const [shelf] = await lib.call('books.shelves')
  await assert.rejects(lib.call('intake.scan', memberCode(id), { shelfId: shelf.id }), /üye barkodu/)
})

test('topluca değiştirme: raf ve Dewey, dolu Dewey korunur, geri alınır', async t => {
  const lib = open(t)
  await lib.call('settings.addCabinet', '1', 2)
  const [one, two] = await lib.call('books.shelves')
  const a = addBook(lib, 'A', { shelfId: one.id })
  const b = addBook(lib, 'B', { dewey: '297' })
  const second = lib.library.books.addCopy(a.bookId, {})
  const ids = [a.copyId, second, b.copyId]
  await assert.rejects(lib.call('books.bulk', ids, {}), /bir bilgi seçin/)
  await assert.rejects(lib.call('books.bulk', ids, { dewey: 'roman' }), /Dewey/)
  await assert.rejects(lib.call('books.bulk', ids, { shelfId: 999 }), /Raf bulunamadı/)
  const done = await lib.call('books.bulk', ids, { shelfId: two.id, dewey: '813', onlyEmpty: true })
  assert.deepEqual([done.copies.length, done.books.length], [3, 1], 'iki kopyalı kitap bir kez sayılır')
  assert.deepEqual(ids.map(id => lib.library.books.copy(id)).map(copy => [copy.shelfId, copy.dewey]), [[two.id, '813'], [two.id, '813'], [two.id, '297']])
  assert.equal((await lib.call('books.list', { query: 'hikaye' })).length, 2, 'konu adıyla aranır')
  await lib.call('books.place', b.copyId, null)
  await lib.call('books.undoBulk', done)
  assert.deepEqual(ids.map(id => lib.library.books.copy(id)).map(copy => [copy.shelfId, copy.dewey]), [[one.id, ''], [null, ''], [null, '297']], 'sonradan değişen yer korunur')
  assert.equal((await lib.call('books.bulk', [b.copyId], { dewey: '810', onlyEmpty: false })).books.length, 1)
})

test('ayırtma: sıra, engeller, ödünçle kapanır, geri alınınca döner', async t => {
  const lib = open(t)
  const { bookId, copyId } = addBook(lib, 'Çalıkuşu')
  const [ali, ayse, can] = [addStudent(lib, 'Ali', '1'), addStudent(lib, 'Ayşe', '2'), addStudent(lib, 'Can', '3')]
  await assert.rejects(lib.call('desk.reserve', bookId, ayse), /rafta/)
  await lib.call('desk.lend', copyId, ali)
  await assert.rejects(lib.call('desk.reserve', bookId, ali), /üzerinde/)
  await lib.call('desk.reserve', bookId, ayse)
  lib.day(10, 6)
  await lib.call('desk.reserve', bookId, can)
  await assert.rejects(lib.call('desk.reserve', bookId, can), /zaten ayırtmış/)
  const names = async () => (await lib.call('desk.waiting', bookId)).map(row => row.member)
  assert.deepEqual(await names(), ['Ayşe', 'Can'])
  assert.deepEqual((await lib.call('reports.waiting')).map(row => [row.inside, row.dueOn]), [[0, '2026-10-20'], [0, '2026-10-20']])
  await lib.call('desk.giveBack', copyId)
  assert.equal((await lib.call('reports.waiting'))[0].inside, 1)
  await lib.call('desk.lend', copyId, ayse)
  assert.deepEqual(await names(), ['Can'])
  const loan = (await lib.call('desk.today')).find(row => row.kind === 'loan')
  await lib.call('desk.undo', loan.loanId, 'loan')
  assert.deepEqual(await names(), ['Ayşe', 'Can'], 'ödünç geri alınınca sırası döner')
  await lib.call('desk.cancelWaiting', (await lib.call('desk.waitingOf', can))[0].id)
  assert.deepEqual(await names(), ['Ayşe'])
  await lib.call('members.setActive', ayse, false)
  assert.deepEqual(await names(), [], 'pasif üye sırada görünmez')
  await lib.call('members.remove', can)
})

test('ayırtılmış kitap ve ayırtan üye silinebilir', async t => {
  const lib = open(t)
  const { bookId, copyId } = addBook(lib, 'Kitap')
  const id = addStudent(lib, 'Ali', '1')
  lib.library.store.insert('reservations', { book_id: bookId, member_id: id })
  assert.equal((await lib.call('books.removeCopy', copyId)).bookRemoved, true)
  await lib.call('members.remove', id)
})

test('ilişik kesme: üzerindeki ve kaybettiği kitaplar, pasif üyeler', async t => {
  const lib = open(t)
  const [ali, ayse, can] = [addStudent(lib, 'Ali', '1', '12/A'), addStudent(lib, 'Ayşe', '2', '12/A'), addStudent(lib, 'Can', '3', '9/A')]
  const [a, b] = [addBook(lib, 'A').copyId, addBook(lib, 'B').copyId]
  await lib.call('desk.lend', a, ali)
  await lib.call('desk.lend', b, can)
  await lib.call('books.setStatus', b, 'lost')
  const list = async group => (await lib.call('reports.clearance', group)).map(row => [row.name, row.books, row.lost])
  assert.deepEqual(await list('12/A'), [['Ali', ['A'], []], ['Ayşe', [], []]])
  assert.deepEqual(await list('9/A'), [['Can', [], ['B']]])
  await lib.call('members.setActive', ali, false)
  assert.deepEqual(await list('passive'), [['Ali', ['A'], []]])
  assert.equal((await list('')).length, 2)
  await lib.call('books.setStatus', b, 'active')
  assert.deepEqual(await list('9/A'), [['Can', [], []]], 'bulunan kitap ilişik sayılmaz')
  assert.ok(ayse)
})
