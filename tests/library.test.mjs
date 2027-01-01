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
    INSERT INTO books (id, uid, title, genre, note, search, created_at, updated_at) VALUES (1, 'c', 'Kitap', 'Roman', 'Eski not', 'kitap', '${at}', '${at}');
    INSERT INTO copies VALUES (1, 'd', 1, 1, '5', '5', NULL, 'active', '${at}', '${at}'), (2, 'e', 1, 2, '5', '5', NULL, 'lost', '${at}', '${at}');
    INSERT INTO members (id, uid, type, name, search, created_at, updated_at) VALUES (1, 'f', 'guest', 'Veli', 'veli', '${at}', '${at}');
    INSERT INTO loans (id, uid, copy_id, member_id, loaned_at, due_on, updated_at) VALUES (1, 'g', 1, 1, '${at}', '2027-01-14', '${at}')`)
  old.close()
  const store = new Store(file)
  t.after(() => store.close())
  assert.equal(readSettings(store).schoolName, 'Bizim "Lise"')
  const copies = new Books(store).copies()
  assert.deepEqual(copies.map(copy => [copy.id, copy.origin, copy.status, copy.loan?.member]), [[1, '', 'active', 'Veli'], [2, 'Öteki Lise', 'lost', undefined]])
  assert.equal(new Books(store).get(1).book.note, 'Eski not\nTür: Roman', 'eski tür notta saklanır')
  assert.throws(() => store.run('DELETE FROM copies WHERE id = 1'), /FOREIGN KEY/, 'bağlar denetleniyor')
  assert.equal(store.get('PRAGMA user_version').user_version, MIGRATIONS.length)
})

test('süre bir kez uzatılır; önceki gecikme silinmez; geri alınır', async t => {
  const lib = open(t)
  const { copyId } = addBook(lib, 'Kitap')
  const member = addStudent(lib, 'Ali Kaya', '5')
  await assert.rejects(lib.call('desk.extend', copyId), /görünmüyor/)
  const loan = (await lib.call('desk.lend', copyId, member)).loan
  assert.deepEqual([loan.dueOn, loan.extended], ['2026-10-20', false])
  lib.day(10, 23)
  const extended = (await lib.call('desk.extend', copyId)).loan
  assert.deepEqual([extended.dueOn, extended.extended, extended.lateDays], ['2026-11-04', true, 0])
  await assert.rejects(lib.call('desk.extend', copyId), /bir kez/)
  assert.deepEqual((await lib.call('desk.today')).map(row => [row.kind, row.undoable, row.by]), [['extend', true, 'Yönetici']])
  await lib.call('desk.undo', loan.id, 'extend')
  assert.equal((await lib.call('desk.copy', copyId)).loan.dueOn, '2026-10-20')
  await lib.call('settings.save', { extendDays: 7 })
  assert.equal((await lib.call('desk.extend', copyId)).loan.dueOn, '2026-10-27')
  lib.day(10, 25)
  await lib.call('desk.giveBack', copyId)
  const { history, lateReturns } = await lib.call('members.get', member)
  assert.deepEqual([history[0].lateDays, history[0].extendedBy, lateReturns], [3, 'Yönetici', 1], 'uzatmadan önceki 3 gün gecikme kayıtlı')
  await lib.call('desk.lend', copyId, member)
  lib.day(12, 20)
  await assert.rejects(lib.call('desk.extend', copyId), /çok gecikmiş/)
  await lib.call('settings.save', { extendDays: 0 })
  await assert.rejects(lib.call('desk.extend', copyId), /kapatılmış/)
})

test('Dewey: yazım, süzme, raf sırası, sayılar', async t => {
  const lib = open(t)
  const add = (title, author, dewey) => addBook(lib, title, { author, dewey })
  add('Son', 'Zeki', '813.42'); add('İlk', 'Ali', '813.42'); add('Fizik', '', '530'); add('Hamlet', '', '822'); add('Boş', '', '')
  assert.throws(() => add('X', '', 'roman'), /813\.42 gibi/)
  const titles = async filter => (await lib.call('books.list', filter)).map(copy => copy.title)
  assert.deepEqual(await titles({ sort: 'dewey' }), ['Fizik', 'İlk', 'Son', 'Hamlet', 'Boş'])
  assert.deepEqual(await titles({ dewey: '810', sort: 'dewey' }), ['İlk', 'Son'])
  assert.deepEqual((await titles({ dewey: '800' })).length, 3, '800 süzgeci Türkçe edebiyatı da içerir')
  assert.deepEqual(await titles({ dewey: 'none' }), ['Boş'])
  assert.deepEqual((await titles({ query: 'roman' })).length, 2, 'konu adıyla aranır')
  assert.deepEqual((await lib.call('reports.bySubject')).map(row => [row.no, row.count]), [['500', 1], ['800', 1], ['810', 2], ['', 1]])
})

test('etiket gerekenler: ISBN yoksa ya da kopya birden çoksa, basılana kadar', async t => {
  const lib = open(t)
  addBook(lib, 'Tek, ISBN var', { isbn: '9780306406157' })
  addBook(lib, 'Kendi barkodu var', { barcode: 'OKUL-1' })
  const none = addBook(lib, 'ISBN yok').copyId
  const two = addBook(lib, 'İki kopya', { isbn: '9789753638029' })
  const second = await lib.call('books.addCopy', two.bookId, {})
  const need = async () => (await lib.call('books.list', { status: 'label' })).map(copy => copy.id).sort()
  assert.deepEqual(await need(), [none, two.copyId, second].sort())
  await lib.call('books.setLabelled', [none, second])
  assert.deepEqual(await need(), [two.copyId])
  await lib.call('books.setStatus', second, 'lost')
  assert.deepEqual(await need(), [], 'tek kalan kopya ISBN ile okunur')
})

const [KNOWN, UNKNOWN] = ['9789753638029', '9786259786285']
const answerFor = isbn => ({ [`ISBN:${isbn}`]: { title: 'Kürk Mantolu Madonna', authors: [{ name: 'Sabahattin Ali' }], publishers: [{ name: 'YKY' }], publish_date: 'Jun 13, 2022' } })

test('toplu kayıt: okutma, internetten doldurma, kaydetme', async t => {
  const asked = []
  let online = false
  const lib = open(t, { fetchText: async url => {
    asked.push(url)
    if (!online) throw new Error('offline')
    return JSON.stringify(answerFor(KNOWN))
  } })
  await lib.call('settings.addCabinet', '1', 2)
  const [one, two] = await lib.call('books.shelves')
  const target = { shelfId: one.id, dewey: '813', origin: '' }
  await assert.rejects(lib.call('intake.scan', KNOWN, { shelfId: 0 }), /raf seçin/)
  const { row } = await lib.call('intake.scan', KNOWN, target)
  assert.deepEqual([row.state, row.dewey, row.shelfId], ['waiting', '813', one.id])
  await lib.call('intake.scan', UNKNOWN, target)
  assert.equal((await lib.call('intake.scan', 'ESKI-7', target)).row.state, 'missing', 'ISBN olmayan barkod da listeye girer')
  assert.equal((await lib.call('intake.scan', KNOWN, target)).kind, 'again')
  assert.equal(await lib.call('intake.ask'), false)
  assert.equal((await lib.call('intake.list')).filter(item => item.state === 'waiting').length, 2, 'internet yokken bekler')
  online = true
  assert.equal(await lib.call('intake.ask'), true)
  assert.match(asked.at(-1), /^https:\/\/openlibrary\.org\/api\/books\?bibkeys=ISBN:\d+,ISBN:\d+&/)
  const rows = Object.fromEntries((await lib.call('intake.list')).map(item => [item.isbn || item.barcode, item]))
  assert.deepEqual([rows[KNOWN].state, rows[KNOWN].title, rows[KNOWN].author, rows[KNOWN].year, rows[UNKNOWN].state], ['found', 'Kürk Mantolu Madonna', 'Sabahattin Ali', '2022', 'missing'])
  await assert.rejects(lib.call('settings.removeShelf', one.id), /bekleyen/)

  await lib.call('intake.addCopy', rows[KNOWN].id)
  assert.equal(await lib.call('intake.saveFound', [rows[KNOWN].id]), 1)
  const { copies } = await lib.call('desk.find', KNOWN)
  assert.deepEqual(copies.map(copy => [copy.dewey, copy.place]), [['813', 'Dolap 1 / Raf 1'], ['813', 'Dolap 1 / Raf 1']])
  await assert.rejects(lib.call('intake.save', rows['ESKI-7'].id, {}), /adı boş/)
  assert.equal((await lib.call('intake.list')).length, 2, 'kaydedilemeyen kitap listede kalır')
  const [saved] = await lib.call('intake.save', rows['ESKI-7'].id, { book: { title: 'Eski', isbn: '', dewey: '900' }, barcode: 'ESKI-7', shelfId: two.id, origin: 'Öteki' })
  assert.deepEqual([saved.barcode, saved.place, saved.origin], ['ESKI-7', 'Dolap 1 / Raf 2', 'Öteki'])

  const placed = await lib.call('intake.scan', 'ESKI-7', target)
  assert.deepEqual([placed.kind, placed.from, placed.copy.shelfId], ['placed', two.id, one.id])
  assert.equal((await lib.call('intake.scan', 'ESKI-7', target)).kind, 'here')
  assert.equal((await lib.call('intake.scan', KNOWN, target)).kind, 'known', 'ISBN ile okunan kayıtlı kitap için sorulur')
  assert.equal((await lib.call('intake.info', KNOWN)).title, 'Kürk Mantolu Madonna')
  assert.equal(await lib.call('intake.info', UNKNOWN), null)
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
