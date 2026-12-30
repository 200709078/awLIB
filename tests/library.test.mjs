import assert from 'node:assert/strict'
import test from 'node:test'
import { addBook, addStudent, open } from './helpers.mjs'

test('ödünç ve iade: son teslim, gecikme, kim verdi kim aldı', async t => {
  const lib = open(t)
  const { copyId } = addBook(lib, 'Çalıkuşu', { author: 'Reşat Nuri Güntekin' })
  const member = addStudent(lib, 'Ayşe Yılmaz', '123')
  const copy = await lib.call('desk.lend', copyId, member)
  assert.equal(copy.loan.dueOn, '2026-10-20')
  await assert.rejects(lib.call('desk.lend', copyId, member), /zaten ödünçte/)
  lib.day(10, 20, 23)
  assert.equal((await lib.call('reports.overdue')).length, 0, 'son gün gecikme sayılmaz')
  lib.day(10, 23)
  assert.equal((await lib.call('reports.overdue'))[0].loan.lateDays, 3)
  assert.equal((await lib.call('desk.standing', member)).copies[0].loan.lateDays, 3)
  await lib.call('desk.giveBack', copyId)
  const { history, lateReturns, longestLate } = await lib.call('members.get', member)
  assert.equal(history[0].loanedBy, 'Yönetici')
  assert.equal(history[0].returnedBy, 'Yönetici')
  assert.deepEqual([lateReturns, longestLate], [1, 3])
  await assert.rejects(lib.call('desk.giveBack', copyId), /görünmüyor/)
})

test('gecikme uyarısı yalnız son bir yıla bakar', async t => {
  const lib = open(t)
  const { copyId } = addBook(lib, 'Kitap')
  const member = addStudent(lib, 'Ali Kaya', '5')
  lib.library.loans.lend(copyId, member, null)
  lib.day(10, 30)
  lib.library.loans.giveBack(copyId, null)
  assert.equal(lib.library.members.standing(member).lateReturns, 1)
  lib.library.store.clock = () => new Date(2027, 9, 31)
  assert.equal(lib.library.members.standing(member).lateReturns, 0)
})

test('sınır ve gecikme ödüncü engellemez; pasif üye ve kayıp kitap engeller', async t => {
  const lib = open(t)
  const member = addStudent(lib, 'Ali Kaya', '5')
  for (let index = 0; index < 5; index++) await lib.call('desk.lend', addBook(lib, `Kitap ${index}`).copyId, member)
  assert.equal((await lib.call('desk.standing', member)).member.loans, 5)
  const { copyId } = addBook(lib, 'Son')
  await lib.call('books.setStatus', copyId, 'lost')
  await assert.rejects(lib.call('desk.lend', copyId, member), /Kayıp/)
  await lib.call('books.setStatus', copyId, 'active')
  await lib.call('members.setActive', member, false)
  await assert.rejects(lib.call('desk.lend', copyId, member), /pasif/)
})

test('bugünkü işlem geri alınır, sırayla', async t => {
  const lib = open(t)
  const { copyId } = addBook(lib, 'Kitap')
  const [ali, ece] = [addStudent(lib, 'Ali Kaya', '5'), addStudent(lib, 'Ece Kaya', '6')]
  const first = (await lib.call('desk.lend', copyId, ali)).loan.id
  await lib.call('desk.giveBack', copyId)
  await assert.rejects(lib.call('desk.undo', first, 'loan'), /başka işlem/)
  const second = (await lib.call('desk.lend', copyId, ece)).loan.id
  await assert.rejects(lib.call('desk.undo', first, 'return'), /başka işlem/)
  await lib.call('desk.undo', second, 'loan')
  await lib.call('desk.undo', first, 'return')
  assert.equal((await lib.call('desk.copy', copyId)).loan.member, 'Ali Kaya')
  assert.equal((await lib.call('members.get', ece)).history.length, 0, 'geri alınan ödünç geçmişte görünmez')
  lib.day(10, 6)
  assert.equal((await lib.call('desk.today')).length, 0)
  await assert.rejects(lib.call('desk.undo', first, 'loan'), /bugünkü/)
})

test('ödünçteki kitap kaybolursa kayıt kapanır; geri alınca ikisi de döner', async t => {
  const lib = open(t)
  const { copyId } = addBook(lib, 'Kitap')
  const loan = (await lib.call('desk.lend', copyId, addStudent(lib, 'Ali Kaya', '5'))).loan.id
  await assert.rejects(lib.call('books.setStatus', copyId, 'withdrawn'), /iade/)
  await lib.call('books.setStatus', copyId, 'lost')
  const lost = await lib.call('desk.copy', copyId)
  assert.deepEqual([lost.status, lost.loan], ['lost', null])
  await lib.call('desk.undo', loan, 'lost')
  const back = await lib.call('desk.copy', copyId)
  assert.deepEqual([back.status, back.loan.id], ['active', loan])
})

test('aynı barkod iki okulda olabilir, bir okulda olamaz', async t => {
  const lib = open(t)
  addBook(lib, 'Bizim', { barcode: '1001' })
  addBook(lib, 'Onların', { barcode: '1001', schoolId: lib.theirs })
  assert.equal((await lib.call('desk.find', '1001')).copies.length, 2)
  assert.throws(() => addBook(lib, 'Başka', { barcode: '1001' }), /başka bir kitabında/)
})

test('verilen numara kullanılan numaraları atlar; ISBN okutulunca kopyalar bulunur', async t => {
  const lib = open(t)
  addBook(lib, 'Elle', { barcode: '70000001' })
  const { bookId, copyId } = addBook(lib, 'Kitap', { isbn: '978-0-306-40615-7' })
  assert.equal(lib.library.books.copy(copyId).barcode, '70000002')
  await lib.call('books.addCopy', bookId, { schoolId: lib.theirs })
  const found = await lib.call('desk.find', '9780306406157')
  assert.deepEqual([found.by, found.copies.length], ['isbn', 2])
  assert.equal((await lib.call('desk.find', '999')).by, 'none')
  assert.equal((await lib.call('desk.find', 'KİTAP')).by, 'text')
  await assert.rejects(lib.call('books.create', { title: 'KITAP' }, { schoolId: lib.ours }, false), error => error.code === 'similar' && error.data === bookId)
})

test('ödünç geçmişi olan kitap silinmez, olmayan son kopyasıyla silinir', async t => {
  const lib = open(t)
  const { bookId, copyId } = addBook(lib, 'Kitap')
  const second = lib.library.books.addCopy(bookId, { schoolId: lib.ours })
  await lib.call('desk.lend', copyId, addStudent(lib, 'Ali Kaya', '5'))
  await assert.rejects(lib.call('books.removeCopy', copyId), /silinmez/)
  assert.equal((await lib.call('books.removeCopy', second)).bookRemoved, false)
  const other = addBook(lib, 'Tek')
  assert.equal((await lib.call('books.removeCopy', other.copyId)).bookRemoved, true)
})

test('raf sayımı beş durumu ayırır ve kayıt değiştirmez', async t => {
  const lib = open(t)
  await lib.call('settings.addCabinet', 'Dolap 3', 2)
  const [one, two] = await lib.call('books.shelves')
  assert.equal(one.label, 'Dolap 3 / Raf 1')
  const add = (title, shelfId) => addBook(lib, title, { shelfId }).copyId
  const [found, missing, misplaced, onLoan, outElsewhere, lost] = [add('Bulunan', one.id), add('Eksik', one.id), add('Yanlış', two.id), add('Ödünçte rafta', one.id), add('Ödünçte', one.id), add('Kayıp', one.id)]
  const member = addStudent(lib, 'Ali Kaya', '5')
  await lib.call('desk.lend', onLoan, member)
  await lib.call('desk.lend', outElsewhere, member)
  await lib.call('books.setStatus', lost, 'lost')
  const result = await lib.call('books.count', one.id, [found, misplaced, onLoan, lost])
  const titles = Object.fromEntries(Object.entries(result).map(([key, copies]) => [key, copies.map(copy => copy.title)]))
  assert.deepEqual(titles, { found: ['Bulunan'], missing: ['Eksik'], misplaced: ['Yanlış'], onLoan: ['Ödünçte rafta'], closed: ['Kayıp'] })
  assert.equal(lib.library.books.copy(misplaced).shelfId, two.id)
  await assert.rejects(lib.call('settings.removeShelf', one.id), /kitap var/)
  assert.equal(missing > 0, true)
})

test('üye kuralları', async t => {
  const lib = open(t)
  addStudent(lib, 'Ali Kaya', '5')
  assert.throws(() => addStudent(lib, 'Veli Can', '5'), /başka bir öğrencide/)
  await assert.rejects(lib.call('members.create', { type: 'guest', name: 'Veli' }), /telefon/)
  await lib.call('members.create', { type: 'guest', name: 'Fatma Şen', phone: '0555 111 22 33' })
  assert.equal((await lib.call('desk.pick', 'sen fatma')).length, 1)
  addStudent(lib, 'Can Beş', '55')
  assert.deepEqual((await lib.call('desk.pick', '5')).map(member => member.schoolNo).slice(0, 2), ['5', '55'])
})

test('raporlar', async t => {
  const lib = open(t)
  const [a, b] = [addBook(lib, 'A'), addBook(lib, 'B', { schoolId: lib.theirs })]
  const member = addStudent(lib, 'Ali Kaya', '5')
  await lib.call('desk.lend', a.copyId, member)
  await lib.call('desk.giveBack', a.copyId)
  await lib.call('desk.lend', a.copyId, member)
  await lib.call('desk.lend', b.copyId, member)
  assert.deepEqual((await lib.call('reports.ranking', 'books', '2026-09-01', '2026-10-05')).map(row => [row.name, row.count]), [['A', 2], ['B', 1]])
  assert.equal((await lib.call('reports.ranking', 'classes', '2026-09-01', '2026-10-05'))[0].count, 3)
  assert.equal((await lib.call('reports.ranking', 'books', '2026-10-06', '2026-10-07')).length, 0)
  const [ours] = await lib.call('reports.summary')
  assert.deepEqual([ours.copies, ours.available, ours.out], [1, 0, 1])
})
