import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { gunzipSync, gzipSync } from 'node:zlib'
import { Catalog } from '../dist-electron/electron/catalog.js'
import { addBook, addStudent, jpeg, open } from './helpers.mjs'

const ADDRESS = 'https://ornek.test/kutuphane/'
const good = sent => async (url, key, body) => {
  const file = JSON.parse(gunzipSync(body))
  sent.push({ url, key, file })
  return { status: 200, text: JSON.stringify({ books: file.books.length }) }
}

test('katalogda yalnız kitap bilgisi vardır; üye, barkod ve not gitmez', async t => {
  const sent = []
  const lib = open(t, { post: good(sent) })
  await lib.call('settings.addCabinet', '1', 1)
  const [shelf] = await lib.call('books.shelves')
  const a = lib.library.books.create({ title: 'Çalıkuşu', author: 'Reşat Nuri Güntekin', dewey: '813', publisher: 'İnkılâp', year: '2020', note: 'GİZLİ NOT' }, { barcode: 'BARKOD-1', origin: 'KOMŞU LİSE', shelfId: shelf.id })
  lib.library.books.addCopy(a.bookId, { barcode: 'BARKOD-2' })
  const lost = addBook(lib, 'Kayıp Kitap')
  await lib.call('books.setStatus', lost.copyId, 'lost')
  const member = addStudent(lib, 'GİZLİ ÖĞRENCİ', '987654', '9/Z')
  await lib.call('desk.lend', a.copyId, member)
  await assert.rejects(lib.call('catalog.send'), /güncellemiyor/)
  await lib.call('catalog.save', { address: 'https://ornek.test/kutuphane', key: 'anahtar', active: true, auto: true })
  assert.equal(await lib.call('catalog.send'), 1)
  const [{ url, key, file }] = sent
  assert.deepEqual([url, key], [`${ADDRESS}guncelle.php`, 'anahtar'])
  assert.deepEqual(Object.keys(file), ['version', 'school', 'at', 'groups', 'topics', 'books'])
  assert.deepEqual(file.books, [['Çalıkuşu', 'Reşat Nuri Güntekin', '813', '810', 2, 1, ['Dolap 1 / Raf 1'], 'İnkılâp', '2020', '', '']])
  const text = JSON.stringify(file)
  for (const secret of ['GİZLİ', '987654', '9/Z', 'BARKOD', 'KOMŞU', 'Kayıp', 'Yönetici']) assert.ok(!text.includes(secret), secret)
})

test('bağlantı: anahtar sayfaya verilmez, yedekle taşınır; kataloğu yalnız seçilen bilgisayar günceller', async t => {
  const lib = open(t, { post: good([]) })
  const link = { address: ADDRESS, active: true, auto: true }
  await assert.rejects(lib.call('catalog.save', { ...link, address: 'http://ornek.test/', key: 'x' }), /https/)
  await assert.rejects(lib.call('catalog.save', link), /anahtarını yazın/)
  await lib.call('catalog.save', { ...link, key: 'cok-gizli-anahtar' })
  await assert.rejects(lib.call('catalog.save', { ...link, address: 'https://baska.test/' }), /yeniden yazın/)
  await lib.call('catalog.save', { ...link, auto: false })
  const state = await lib.call('catalog.state')
  assert.deepEqual([state.hasKey, state.active, state.auto], [true, true, false])
  assert.ok(!JSON.stringify([state, await lib.call('session.state'), await lib.call('backup.state')]).includes('gizli'))
  const backup = lib.library.backups.safety(lib.library.store)
  const other = open(t, { post: good([]) })
  other.library.restore(backup)
  const moved = other.library.catalog.state(other.library.store)
  assert.deepEqual([moved.hasKey, moved.active], [true, false], 'başka bilgisayarda kapalı gelir')
  assert.equal(other.library.catalog.prepare(other.library.store, other.library.books, other.library.covers), null)
  await assert.rejects(other.library.sendCatalog(), /güncellemiyor/)
  other.library.catalog.save(other.library.store, link)
  assert.equal(await other.library.sendCatalog(), 0, 'anahtar yazmadan açılır')
  await lib.call('catalog.save', { ...link, active: false })
  assert.equal((await lib.call('catalog.state')).active, false)
  const id = await lib.call('settings.createUser', { name: 'Görevli', role: 'staff', password: '1234' })
  await lib.call('session.login', id, '1234')
  for (const name of ['catalog.state', 'catalog.save', 'catalog.send', 'catalog.renewKey']) await assert.rejects(lib.call(name, {}), error => error.code === 'admin')
  assert.equal((await lib.call('backup.state')).catalogLate, false)
})

test('anahtar yenileme: yanıt yolda kaybolsa da bağlantı kopmaz; eski yedek yüklenince yeni anahtar kalır', async t => {
  let site = createHash('sha256').update('eski').digest('hex')
  let lose = false
  const post = async (url, key, body) => {
    if (createHash('sha256').update(key).digest('hex') !== site) return { status: 403, text: '{}' }
    const value = JSON.parse(gunzipSync(body))
    if (value.key_hash) {
      site = value.key_hash
      if (lose) throw new Error('bağlantı koptu')
      return { status: 200, text: '{"key":true}' }
    }
    return { status: 200, text: JSON.stringify({ books: value.books.length, missing: [] }) }
  }
  const lib = open(t, { post })
  const link = { address: ADDRESS, active: true, auto: true }
  await assert.rejects(lib.call('catalog.renewKey'), /yalnız kataloğu güncelleyen/)
  await lib.call('catalog.save', { ...link, key: 'yanlis' })
  await assert.rejects(lib.call('catalog.renewKey'), /kabul etmedi/)
  await lib.call('catalog.save', { ...link, key: 'eski' })
  // Saat sabit olduğundan sonraki güvenlik yedeği aynı adı alır; eski yedek ayrı yerde durur.
  const old = path.join(lib.folder, 'eski.awlib')
  copyFileSync(lib.library.backups.safety(lib.library.store), old)
  const before = site
  await lib.call('catalog.renewKey')
  assert.notEqual(site, before)
  assert.equal(await lib.call('catalog.send'), 0)
  lose = true
  await assert.rejects(lib.call('catalog.renewKey'), /ulaşılamadı/)
  assert.equal(await lib.call('catalog.send'), 0, 'iki anahtar da denenir')
  lose = false
  await lib.call('catalog.renewKey')
  lib.library.restore(old)
  lib.tick()
  assert.equal(await lib.library.sendCatalog(), 0, 'eski yedek yeni anahtarı ezmez')
  const other = open(t, { post })
  other.library.restore(old)
  other.library.catalog.save(other.library.store, link)
  await assert.rejects(other.library.sendCatalog(), /yenilemeden sonra alınan yedeklerdedir/)
})

test('kapanırken yalnız gerekince gönderilir; hata kaydedilir', async t => {
  const sent = []
  let answer = good(sent)
  const lib = open(t, { post: (...values) => answer(...values) })
  const { catalog, store, books, covers } = lib.library
  addBook(lib, 'A')
  assert.equal(catalog.prepare(store, books, covers), null, 'bağlantı yokken gönderilmez')
  catalog.save(store, { address: ADDRESS, key: 'k', active: true, auto: true })
  await catalog.send(catalog.prepare(store, books, covers))
  assert.equal(catalog.prepare(store, books, covers), null, 'değişmeyen liste aynı gün yeniden gitmez')
  addBook(lib, 'B')
  assert.equal(catalog.prepare(store, books, covers).file.books.length, 2)
  for (const [reply, error] of [[async () => { throw new Error('x') }, /ulaşılamadı/], [async () => ({ status: 403, text: '{}' }), /kabul etmedi/], [async () => ({ status: 200, text: '<html>' }), /kaydetmedi/]]) {
    answer = reply
    await assert.rejects(lib.call('catalog.send'), error)
    assert.match((await lib.call('catalog.state')).problem, error)
  }
  assert.equal((await lib.call('backup.state')).catalogLate, false)
  lib.day(10, 20)
  assert.equal((await lib.call('backup.state')).catalogLate, true, 'bir hafta güncellenemezse söylenir')
  catalog.save(store, { address: ADDRESS, active: true, auto: false })
  assert.equal(catalog.prepare(store, books, covers), null)
  const last = lib.library.closeWithCatalog()
  assert.equal(last, null)
})

const php = spawnSync('php', ['-v']).status === 0
test('sunucu: anahtarı ve içeriği denetler, listeyi bütün olarak yazar', { skip: !php && 'php yok' }, async t => {
  const folder = mkdtempSync(path.join(tmpdir(), 'awlib-katalog-'))
  const port = 20_000 + Math.floor(Math.random() * 20_000)
  for (const name of ['guncelle.php', 'index.html']) copyFileSync(new URL(`../web/katalog/${name}`, import.meta.url), path.join(folder, name))
  const server = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', folder], { stdio: 'ignore' })
  t.after(() => {
    server.kill()
    rmSync(folder, { recursive: true, force: true })
  })
  const address = `http://127.0.0.1:${port}/`
  for (let wait = 0; wait < 50 && !await fetch(address).catch(() => null); wait++) await new Promise(resolve => setTimeout(resolve, 100))
  const requests = []
  const post = async (url, key, body) => {
    requests.push(url)
    const response = await fetch(url, { method: 'POST', body, headers: { 'x-katalog-anahtar': key } })
    return { status: response.status, text: await response.text() }
  }
  const lib = open(t, { post })
  addBook(lib, 'Çalıkuşu', { author: 'Reşat Nuri', dewey: '813' })
  addBook(lib, '<b>"Tırnak" & işaret</b>')
  const list = path.join(folder, 'katalog.json')
  await lib.call('catalog.save', { address, key: 'dogru', active: true, auto: true })
  await assert.rejects(lib.call('catalog.send'), /kabul etmedi/, 'ayarsız sunucu kimseyi kabul etmez')
  writeFileSync(path.join(folder, 'ayar.php'), `<?php return ['key_hash' => '${createHash('sha256').update('dogru').digest('hex')}'];`)
  await lib.call('catalog.save', { address, key: 'yanlis', active: true, auto: true })
  await assert.rejects(lib.call('catalog.send'), /kabul etmedi/)
  assert.equal(existsSync(list), false)
  await lib.call('catalog.save', { address, key: 'dogru', active: true, auto: true })
  assert.equal(await lib.call('catalog.send'), 2)
  const saved = JSON.parse(readFileSync(list, 'utf8'))
  assert.deepEqual(saved.books.map(book => book[0]), ['<b>"Tırnak" & işaret</b>', 'Çalıkuşu'])
  assert.equal(saved.topics['813'], 'Türkçe roman ve hikâye')
  // Kapaklar: yalnız eksik olan gider, listeden çıkan silinir.
  const kapak = () => readdirSync(path.join(folder, 'kapak')).sort()
  const [first, second] = lib.library.books.list().map(copy => copy.bookId)
  await lib.call('covers.set', first, jpeg('bir'))
  await lib.call('covers.set', second, jpeg('iki'))
  const sentBefore = requests.length
  await lib.call('catalog.send')
  assert.equal(requests.length - sentBefore, 2)
  assert.deepEqual(kapak(), JSON.parse(readFileSync(list, 'utf8')).books.map(book => `${book[10]}.jpg`).sort())
  assert.deepEqual(new Uint8Array(await (await fetch(`${address}kapak/${kapak()[0]}`)).arrayBuffer()).slice(0, 3), new Uint8Array([0xff, 0xd8, 0xff]))
  await lib.call('catalog.send')
  assert.equal(requests.length - sentBefore, 3, 'sunucudaki kapak yeniden gitmez')
  await lib.call('covers.remove', first)
  await lib.call('catalog.send')
  assert.equal(kapak().length, 1)
  const before = readFileSync(list, 'utf8')
  const raw = (value, packed = true) => post(`${address}guncelle.php`, 'dogru', packed ? gzipSync(JSON.stringify(value)) : value)
  for (const bad of [{}, { ...saved, version: 1 }, { ...saved, books: [['yalnız ad']] }, { ...saved, books: [['A', 'B', '', '', -1, 0, [], '', '', '', '']] }, { ...saved, books: [['A', 'B', '', '', 1, 1, [{ uye: 'Ali' }], '', '', '', '']] }, { ...saved, books: [['A', 'B', '', '', 1, 1, [], '', '', '', '../ayar']] }]) assert.equal((await raw(bad)).status, 422)
  assert.equal((await raw('bozuk', false)).status, 422)
  const name = image => createHash('sha256').update(image).digest('hex').slice(0, 20)
  const script = Buffer.from('<?php echo 1;')
  const packedCover = (key, image) => ({ version: 2, covers: { [key]: Buffer.from(image).toString('base64') } })
  for (const bad of [packedCover(name(script), script), packedCover('0'.repeat(20), jpeg()), packedCover('../../ayar', jpeg()), { version: 2, covers: { a: 1 } }]) assert.equal((await raw(bad)).status, 422)
  assert.equal(kapak().length, 1)
  assert.equal(readFileSync(list, 'utf8'), before, 'hatalı istek listeyi bozmaz')
  await raw({ ...saved, members: ['Ali'] })
  assert.ok(!readFileSync(list, 'utf8').includes('Ali'), 'bilinmeyen alan yazılmaz')
  await raw({ ...saved, topics: {}, books: [] })
  assert.match(readFileSync(list, 'utf8'), /"topics":\{\}/)
  assert.equal((await fetch(`${address}guncelle.php`)).status, 405)
  assert.equal((await raw({ version: 2, key_hash: "'];evil();" })).status, 422)
  await lib.call('catalog.renewKey')
  assert.equal((await raw(saved)).status, 403, 'eski anahtar geçmez')
  assert.equal(await lib.call('catalog.send'), 2)
  assert.deepEqual(readdirSync(folder).filter(name => name.endsWith('.tmp')), [])
  assert.ok(Catalog)
})
