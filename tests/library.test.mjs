import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { Books } from '../dist-electron/electron/books.js'
import { readSettings } from '../dist-electron/electron/settings.js'
import { APPLICATION_ID, MIGRATIONS, Store } from '../dist-electron/electron/store.js'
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

test('aynı barkod yalnız başka yerden gelen kitapta olabilir', async t => {
  const lib = open(t)
  addBook(lib, 'Bizim', { barcode: '1001' })
  assert.throws(() => addBook(lib, 'Başka', { barcode: '1001' }), /başka bir kitapta: Bizim.*Nereden geldi/)
  addBook(lib, 'Onların', { barcode: '1001', origin: 'Öteki Lise' })
  assert.throws(() => addBook(lib, 'Onların 2', { barcode: '1001', origin: ' öteki  lise ' }), /başka bir kitapta/)
  addBook(lib, 'Onların 3', { origin: 'ÖTEKİ LİSE' })
  assert.deepEqual(await lib.call('books.origins'), ['Öteki Lise'], 'aynı ad ayrı yazılsa da tek yer sayılır')
  assert.equal((await lib.call('desk.find', '1001')).copies.length, 2)
  assert.equal((await lib.call('books.list', { query: 'oteki' })).length, 2)
})

test('başka yerden gelenler topluca geri gönderilir, geri alınır', async t => {
  const lib = open(t)
  const origin = 'Öteki Lise'
  const ours = addBook(lib, 'Bizim', { barcode: '1' }).copyId
  const [shelf, out, lost] = [addBook(lib, 'Rafta', { barcode: '1', origin }), addBook(lib, 'Ödünçte', { origin }), addBook(lib, 'Kayıp', { origin })].map(made => made.copyId)
  const member = addStudent(lib, 'Ali Kaya', '5')
  await lib.call('desk.lend', out, member)
  await lib.call('books.setStatus', lost, 'lost')
  const ids = await lib.call('books.sendBack', origin)
  assert.deepEqual(ids, [shelf])
  assert.deepEqual((await lib.call('desk.find', '1')).copies.map(copy => copy.id), [ours], 'giden kitabın numarası artık soru sormaz')
  assert.equal((await lib.call('books.list', {})).length, 3)
  assert.equal((await lib.call('books.list', { status: 'withdrawn' })).length, 1)
  const sum = await lib.call('reports.summary')
  assert.deepEqual([sum.copies, sum.available, sum.out, sum.lost, sum.withdrawn, sum.borrowed, sum.sentBack], [3, 1, 1, 1, 0, 2, 1])
  await assert.rejects(lib.call('books.sendBack', origin), /kitap yok/)
  await assert.rejects(lib.call('books.sendBack', ''), /nereden/)
  assert.equal((await lib.call('books.fromOrigin', origin)).length, 3)
  await lib.call('books.undoSendBack', ids)
  assert.equal((await lib.call('desk.find', '1')).copies.length, 2)
})

test('0.1.0 kayıtları yeni düzene kayıpsız geçer', t => {
  const folder = mkdtempSync(path.join(tmpdir(), 'awlib-eski-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const file = path.join(folder, 'awlib.db')
  const old = new DatabaseSync(file)
  old.exec(MIGRATIONS[0])
  const at = '2026-12-30 10:00:00'
  old.exec(`PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = 1;
    INSERT INTO schools VALUES (1, 'a', 'Bizim "Lise"', '${at}'), (2, 'b', 'Öteki Lise', '${at}');
    INSERT INTO books (id, uid, title, search, created_at, updated_at) VALUES (1, 'c', 'Kitap', 'kitap', '${at}', '${at}');
    INSERT INTO copies VALUES (1, 'd', 1, 1, '5', '5', NULL, 'active', '${at}', '${at}'), (2, 'e', 1, 2, '5', '5', NULL, 'lost', '${at}', '${at}');
    INSERT INTO members (id, uid, type, name, search, created_at, updated_at) VALUES (1, 'f', 'guest', 'Veli', 'veli', '${at}', '${at}');
    INSERT INTO loans (id, uid, copy_id, member_id, loaned_at, due_on, updated_at) VALUES (1, 'g', 1, 1, '${at}', '2027-01-14', '${at}')`)
  old.close()
  const store = new Store(file)
  t.after(() => store.close())
  assert.equal(readSettings(store).schoolName, 'Bizim "Lise"')
  const copies = new Books(store).copies()
  assert.deepEqual(copies.map(copy => [copy.id, copy.origin, copy.status, copy.loan?.member]), [[1, '', 'active', 'Veli'], [2, 'Öteki Lise', 'lost', undefined]])
  assert.throws(() => store.run('DELETE FROM copies WHERE id = 1'), /FOREIGN KEY/, 'bağlar denetleniyor')
  assert.equal(store.get('PRAGMA user_version').user_version, MIGRATIONS.length)
})

test('verilen numara kullanılan numaraları atlar; ISBN okutulunca kopyalar bulunur', async t => {
  const lib = open(t)
  addBook(lib, 'Elle', { barcode: '70000001' })
  const { bookId, copyId } = addBook(lib, 'Kitap', { isbn: '978-0-306-40615-7' })
  assert.equal(lib.library.books.copy(copyId).barcode, '70000002')
  await lib.call('books.addCopy', bookId, { origin: 'Öteki Lise' })
  const found = await lib.call('desk.find', '9780306406157')
  assert.deepEqual([found.by, found.copies.length], ['isbn', 2])
  assert.equal((await lib.call('desk.find', '999')).by, 'none')
  assert.equal((await lib.call('desk.find', 'KİTAP')).by, 'text')
  await assert.rejects(lib.call('books.create', { title: 'KITAP' }, {}, false), error => error.code === 'similar' && error.data === bookId)
})

test('ödünç geçmişi olan kitap silinmez, olmayan son kopyasıyla silinir', async t => {
  const lib = open(t)
  const { bookId, copyId } = addBook(lib, 'Kitap')
  const second = lib.library.books.addCopy(bookId, {})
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
  const [a, b] = [addBook(lib, 'A'), addBook(lib, 'B', { origin: 'Öteki Lise' })]
  const member = addStudent(lib, 'Ali Kaya', '5')
  await lib.call('desk.lend', a.copyId, member)
  await lib.call('desk.giveBack', a.copyId)
  await lib.call('desk.lend', a.copyId, member)
  await lib.call('desk.lend', b.copyId, member)
  assert.deepEqual((await lib.call('reports.ranking', 'books', '2026-09-01', '2026-10-05')).map(row => [row.name, row.count]), [['A', 2], ['B', 1]])
  assert.equal((await lib.call('reports.ranking', 'classes', '2026-09-01', '2026-10-05'))[0].count, 3)
  assert.equal((await lib.call('reports.ranking', 'books', '2026-10-06', '2026-10-07')).length, 0)
  const sum = await lib.call('reports.summary')
  assert.deepEqual([sum.titles, sum.copies, sum.available, sum.out, sum.borrowed], [2, 2, 0, 2, 1])
})
