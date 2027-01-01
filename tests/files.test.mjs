import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import * as XLSX from 'xlsx'
import { Library } from '../dist-electron/electron/library.js'
import { addBook, addStudent, open } from './helpers.mjs'

function sheetFile(lib, name, ...sheets) {
  const book = XLSX.utils.book_new()
  sheets.forEach((rows, index) => XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), `S${index}`))
  const file = path.join(lib.folder, name)
  writeFileSync(file, XLSX.write(book, { type: 'buffer', bookType: path.extname(name).slice(1) }))
  lib.picks.file = file
}

test('Excel listesi: ekler, sınıf günceller, ayrılanı pasife alır, numara el değiştirmişse ayırır', async t => {
  const lib = open(t)
  const ali = addStudent(lib, 'Ali Kaya', '1', '9/A')
  addStudent(lib, 'Eski Mezun', '2', '12/A')
  const gone = addStudent(lib, 'Giden Kişi', '3', '10/B')
  addStudent(lib, 'Aynı Kalan', '4', '11/C')
  addStudent(lib, 'Aynı İki', '6', '11/C')
  sheetFile(lib, 'liste.xlsx', [['Okul No', 'Ad Soyad', 'Sınıf'], [1, 'Ali Kaya', '10-A'], [2, 'Zeynep Ak', '9-C'], [4, 'Aynı Kalan', '11/C'], [5, 'Yeni Öğrenci', '9 B'], [6, 'Aynı İki', '11/C']])
  const view = await lib.call('importing.open', 'student')
  assert.deepEqual([view.count, view.plan.add.length, view.plan.update.length, view.plan.reused.length, view.plan.same, view.plan.missing.length, view.plan.closeMissing], [5, 1, 1, 1, 2, 1, true])
  assert.equal(lib.library.members.one(ali).className, '9/A', 'önizleme kayıt değiştirmez')
  assert.deepEqual(await lib.call('importing.apply', true), { added: 2, updated: 1, closed: 2 })
  assert.equal(lib.library.members.one(ali).className, '10/A')
  assert.equal(lib.library.members.one(gone).active, 0)
  assert.equal(lib.library.members.pick('2')[0].name, 'Zeynep Ak')
  sheetFile(lib, 'tek.xlsx', [['No', 'Adı', 'Soyadı'], [1, 'Ali', 'Kaya']])
  const part = await lib.call('importing.open', 'student')
  assert.equal(part.plan.closeMissing, false, 'tek sınıflık liste okulun kalanını kapatmayı önermez')
  assert.equal(part.plan.same, 1, 'sınıf sütunu yoksa sınıf korunur')
})

for (const type of ['xls', 'xlsx']) {
  test(`e-Okul düzeni (${type}): sınıf başlıkları ve yinelenen başlık satırları`, async t => {
    const lib = open(t)
    const table = (title, ...rows) => [['T.C. MİLLÎ EĞİTİM BAKANLIĞI'], [`AL - ${title} Sınıf Listesi`], ['S.No', 'Öğrenci No', '', 'Adı', 'Soyadı', 'Cinsiyeti'], ...rows, ['Kız Öğrenci Sayısı: 1']]
    sheetFile(lib, `e-okul.${type}`,
      [...table('9. Sınıf / A Şubesi', [1, 101, '', 'AYŞE', 'ŞAHİN', 'Kız']), ...table('9. Sınıf / B Şubesi', [1, 102, '', 'ÖMER', 'ÇINAR', 'Erkek'])],
      table('10. Sınıf / C Şubesi', [1, 103, '', 'IŞIL', 'ĞÜÇ', 'Kız']))
    const view = await lib.call('importing.open', 'student')
    assert.deepEqual(view.plan.add.map(row => [row.schoolNo, row.name, row.className]), [['101', 'AYŞE ŞAHİN', '9/A'], ['102', 'ÖMER ÇINAR', '9/B'], ['103', 'IŞIL ĞÜÇ', '10/C']])
  })
}

test('başlığı tanınmayan liste sütun seçilerek okunur; CSV iki Türkçe kodlamada da okunur', async t => {
  const lib = open(t)
  sheetFile(lib, 'tuhaf.xlsx', [['Kod', 'Kişi', 'Yer'], [7, 'Işık Şen', '9A']])
  const view = await lib.call('importing.open', 'student')
  assert.equal(view.count, 0)
  const mapped = await lib.call('importing.remap', { schoolNo: 0, name: 1, surname: null, className: 2, duty: null })
  assert.deepEqual(mapped.plan.add.map(row => [row.name, row.className]), [['Işık Şen', '9/A']])
  const text = 'Okul No;Ad Soyad;Sınıf\n0012;Işık Şen;9/A\n'
  const legacy = Buffer.from([...text].map(letter => ({ ı: 0xfd, ş: 0xfe, Ş: 0xde })[letter] ?? letter.charCodeAt(0)))
  for (const data of [Buffer.from(text), legacy]) {
    lib.picks.file = path.join(lib.folder, 'liste.csv')
    writeFileSync(lib.picks.file, data)
    assert.deepEqual((await lib.call('importing.open', 'student')).plan.add.map(row => [row.schoolNo, row.name]), [['0012', 'Işık Şen']])
  }
  writeFileSync(lib.picks.file = path.join(lib.folder, 'gorevli.csv'), 'Adı Soyadı;Görevi\nHasan Usta;Memur\n')
  assert.equal((await lib.call('importing.open', 'staff')).plan.add[0].duty, 'Memur')
})

test('Excel çıktısı okunur', async t => {
  const lib = open(t)
  lib.picks.save = path.join(lib.folder, 'cikti.xlsx')
  await lib.call('reports.exportTable', { title: 'Geciken/ler', columns: ['Ad', 'Gün'], rows: [['=1+1', 3]] })
  const sheet = Object.values(XLSX.read(readFileSync(lib.picks.save)).Sheets)[0]
  assert.equal(sheet.A2.t, 's', 'formül gibi başlayan ad yazı olarak kalır')
  assert.equal(sheet.B2.v, 3)
})

test('yedek: günde bir dosya, son 30; ikinci yer; başka dosyalara dokunmaz', async t => {
  const lib = open(t)
  const second = path.join(lib.folder, 'usb')
  mkdirSync(second)
  writeFileSync(path.join(second, 'tatil.jpg'), 'x')
  lib.picks.folder = second
  await lib.call('backup.chooseFolder')
  for (let index = 0; index < 33; index++) {
    lib.library.store.clock = () => new Date(2026, 9, 6 + index, 9)
    await lib.call('backup.now')
    await lib.call('backup.now')
  }
  const names = readdirSync(lib.library.backups.folder)
  assert.equal(names.length, 30)
  assert.equal(names.sort().at(-1), 'awLIB_2026-11-07.awlib')
  assert.equal(readdirSync(second).length, 31)
  lib.library.store.db.exec(`UPDATE settings SET value = '"/yok/usb"' WHERE key = 'backupFolder'`)
  assert.match((await lib.call('backup.now')).secondProblem, /USB/)
  assert.match((await lib.call('backup.state')).secondProblem, /USB/)
})

test('geri yükleme eski hâli getirir, önceki hâli de saklar', async t => {
  const lib = open(t)
  addBook(lib, 'Önceki')
  await lib.call('backup.now')
  const [{ name }] = await lib.call('backup.list')
  addBook(lib, 'Sonraki')
  await lib.call('backup.restore', name)
  lib.tick()
  assert.equal(lib.library.user, null, 'geri yüklemeden sonra yeniden giriş gerekir')
  await lib.call('session.login', 1, 'parola')
  assert.deepEqual((await lib.call('books.list', {})).map(copy => copy.title), ['Önceki'])
  const safety = (await lib.call('backup.list')).find(file => file.kind === 'safety')
  await lib.call('backup.restore', safety.name)
  await lib.call('session.login', 1, 'parola')
  assert.equal((await lib.call('books.list', {})).length, 2)
  lib.picks.file = path.join(lib.folder, 'sahte.awlib')
  writeFileSync(lib.picks.file, 'bu bir yedek değil')
  await assert.rejects(lib.call('backup.restore', null), /yedeği değil/)
  assert.equal((await lib.call('books.list', {})).length, 2)
})

test('bozuk kayıt dosyası: program açılır, yedekten kurtarılır, bozuk dosya saklanır', async t => {
  const lib = open(t)
  addBook(lib, 'Kitap')
  await lib.call('backup.now')
  lib.library.store.close()
  for (const end of ['-wal', '-shm']) assert.equal(existsSync(lib.library.file + end), false)
  writeFileSync(lib.library.file, 'bozuk'.repeat(1000))
  const broken = new Library(lib.folder)
  assert.equal(broken.phase, 'broken')
  broken.restore(broken.backups.list()[0].path)
  assert.equal(broken.phase, 'ready')
  assert.equal(broken.books.list().length, 1)
  assert.ok(readdirSync(lib.folder).some(name => name.includes('bozuk-')))
  broken.store.close()
  lib.library.problem = 'kapalı'
})

test('kapanınca günün yedeği yenilenir', t => {
  const lib = open(t)
  lib.library.backup()
  addBook(lib, 'Akşam eklenen')
  const { file, backups } = lib.library
  lib.library.close()
  const again = new Library(path.dirname(file))
  again.restore(backups.list()[0].path)
  assert.equal(again.books.list().length, 1)
  again.store.close()
})

test('Excel’den kitap: kopyaları toplar, sorunlu satırı ayırır, rafı onayla açar, yeniden alınca eklemez', async t => {
  const lib = open(t)
  lib.library.books.addCabinet('A', 2)
  addBook(lib, 'Kayıtlı Kitap', { author: 'Eski Yazar', barcode: 'VAR-1' })
  sheetFile(lib, 'kitap.xlsx', [
    ['S. No', 'Barkod No', 'D. No', 'Materyal Adı', 'Eser Sahibi', 'Dewey (listeden)', 'Dolap', 'Raf', 'Adet', 'ISBN'],
    [1, 9789750719387, 11, 'Küçük Prens', 'Saint-Exupéry', 843, 'Dolap a', '1', '', ''],
    [2, '9789750719387', 12, 'Başka Ad', 'Biri', '', '', '', '', ''],
    [3, '70000001', 13, 'KÜÇÜK PRENS', 'Saint-Exupéry', '', 'B', 'Raf 4', '', ''],
    [4, '', 14, 'Üç Kopya', '', '4', 'B', '4', 3, '123'],
    [5, 'X-5', 15, '', 'Adsız', '', '', '', '', ''],
    [6, 'VAR-1', 16, 'Kayıtlı Kitap', 'Eski Yazar', '', '', '', '', ''],
    [7, 'VAR-2', 17, 'Kayıtlı Kitap', 'Eski Yazar', 'abc', 'B', '', '', ''],
    [],
    [8, 'VAR-1', 18, 'Bambaşka', '', '', '', '', '', ''],
  ])
  const view = await lib.call('bookList.open')
  const { plan } = view
  assert.equal(view.count, 8)
  assert.deepEqual([plan.add, plan.extend, plan.copies, plan.unnumbered, plan.already, plan.newShelves],
    [['Küçük Prens · Saint-Exupéry (2 kopya)', 'Üç Kopya (3 kopya)'], ['Kayıtlı Kitap · Eski Yazar'], 6, 3, 1, ['Dolap B / Raf 4']])
  assert.deepEqual(plan.problems.map(text => text.split(':')[0]), ['3. satır, Başka Ad', '6. satır', '10. satır, Bambaşka'])
  assert.equal(plan.warnings.length, 3)
  assert.equal(lib.library.books.shelves().length, 2, 'önizleme kayıt değiştirmez')

  lib.picks.save = path.join(lib.folder, 'sorunlu.xlsx')
  assert.equal(await lib.call('bookList.saveProblems'), true)
  const saved = XLSX.utils.sheet_to_json(XLSX.read(readFileSync(lib.picks.save)).Sheets['Alınmayan kitaplar'], { header: 1, defval: '' })
  assert.deepEqual([saved.length, saved[1][1], saved[1][3], saved[0].at(-1)], [4, '9789750719387', 'Başka Ad', 'Sorun'])

  assert.deepEqual(await lib.call('bookList.apply', true), { books: 2, copies: 6, shelves: 1 })
  const rows = lib.library.store.all('SELECT b.title, b.isbn, b.dewey, b.note, c.barcode, s.cabinet, s.shelf FROM copies c JOIN books b ON b.id = c.book_id LEFT JOIN shelves s ON s.id = c.shelf_id ORDER BY b.id, c.id')
  const prens = rows.filter(row => row.title === 'Küçük Prens')
  assert.deepEqual(prens.map(row => [row.barcode, row.cabinet, row.shelf]), [['9789750719387', 'A', '1'], ['70000001', 'B', '4']])
  assert.deepEqual([prens[0].isbn, prens[0].dewey, prens[0].note], ['9789750719387', '843', 'Demirbaş no: 11 (9789750719387), 13 (70000001)'])
  const three = rows.filter(row => row.title === 'Üç Kopya')
  assert.deepEqual([three.length, new Set(three.map(row => row.barcode)).size, three[0].dewey, three.some(row => row.barcode === '70000001')], [3, 3, '004', false])
  await assert.rejects(lib.call('bookList.apply', true), /dosya seçin/)
})

test('kitap şablonu boş liste olarak iner, doldurulunca sorunsuz okunur; üye şablonları da öyle', async t => {
  const lib = open(t)
  lib.picks.save = lib.picks.file = path.join(lib.folder, 'sablon.xlsx')
  const fill = (...rows) => {
    const book = XLSX.read(readFileSync(lib.picks.save))
    assert.equal(book.SheetNames[1], 'Açıklama')
    XLSX.utils.sheet_add_aoa(book.Sheets[book.SheetNames[0]], rows, { origin: 'A2' })
    writeFileSync(lib.picks.file, XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }))
  }
  await lib.call('bookList.template')
  assert.equal((await lib.call('bookList.open')).count, 0, 'örnek satırlar kitap sayılmaz')
  fill(['Sefiller', 'Victor Hugo', '', '9789750719387', 'İş', '2010', '843', '1', '2', '2', 'X Lisesi', '77', 'Bağış'])
  const view = await lib.call('bookList.open')
  assert.ok(Object.values(view.map).every(index => index !== null), 'şablonun her sütunu tanınır')
  assert.deepEqual([view.plan.add, view.plan.problems, view.plan.warnings], [['Sefiller · Victor Hugo (2 kopya)'], [], []])
  await lib.call('importing.template', 'student')
  fill(['12', 'Ayşe Şahin', '9/A'])
  assert.deepEqual((await lib.call('importing.open', 'student')).plan.add.map(row => [row.schoolNo, row.name, row.className]), [['12', 'Ayşe Şahin', '9/A']])
  await lib.call('importing.template', 'staff')
  fill(['Elif Demir', 'Memur'])
  assert.deepEqual((await lib.call('importing.open', 'staff')).plan.add.map(row => [row.name, row.duty]), [['Elif Demir', 'Memur']])
})

test('kitap listesinde kopyaların yayınevi farklıysa boş kalır, aynıysa yazılır', async t => {
  const lib = open(t)
  sheetFile(lib, 'kitap.xlsx', [['Kitap adı', 'Yazar', 'Yayınevi', 'Basım yılı'], ['Nutuk', 'Atatürk', 'Can', 2001], ['Nutuk', 'Atatürk', 'Alfa', 2001], ['NUTUK', 'Atatürk', 'Can', 2001]])
  assert.equal((await lib.call('bookList.open')).plan.warnings.length, 1)
  await lib.call('bookList.apply', true)
  assert.deepEqual({ ...lib.library.store.get('SELECT publisher, year FROM books') }, { publisher: '', year: '2001' })
})
