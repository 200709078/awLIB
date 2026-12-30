import assert from 'node:assert/strict'
import test from 'node:test'
import { addBook, open } from './helpers.mjs'

test('görevli günlük işi yapar, ayarlara ve aktarmaya giremez', async t => {
  const lib = open(t)
  const id = await lib.call('settings.createUser', { name: 'Görevli', role: 'staff', password: '1234' })
  await lib.call('session.logout')
  await assert.rejects(lib.call('books.list', {}), /Giriş/)
  await assert.rejects(lib.call('session.login', id, 'yanlış'), /Parola yanlış/)
  await lib.call('session.login', id, '1234')
  await lib.call('books.list', {})
  for (const name of ['settings.users', 'settings.logins', 'settings.save', 'importing.open', 'backup.restore', 'backup.list']) {
    await assert.rejects(lib.call(name, {}), error => error.code === 'admin', name)
  }
  for (const name of ['session.constructor', 'yok.yok', '__proto__.toString', 5]) await assert.rejects(lib.call(name), /Bilinmeyen/)
})

test('kilitli ekranda yalnız kilit açılır', async t => {
  const lib = open(t)
  await lib.call('session.lock')
  await assert.rejects(lib.call('desk.today'), /kilitli/)
  await assert.rejects(lib.call('session.unlock', 'x'), /yanlış/)
  await lib.call('session.unlock', 'parola')
  await lib.call('desk.today')
})

test('beş yanlış parola yarım dakika bekletir', async t => {
  const lib = open(t)
  const { id } = lib.library.user
  for (let index = 0; index < 5; index++) await assert.rejects(lib.call('session.login', id, 'x'), /Parola yanlış/)
  await assert.rejects(lib.call('session.login', id, 'parola'), /Çok fazla/)
  lib.day(10, 5, 11)
  await lib.call('session.login', id, 'parola')
})

test('giriş zorunluluğu kapalıyken günlük iş adsız kaydedilir, ayarlar yine yönetici ister', async t => {
  const lib = open(t)
  await lib.call('settings.save', { loginRequired: false })
  await lib.call('session.logout')
  const { copyId } = addBook(lib, 'Kitap')
  const member = await lib.call('members.create', { type: 'staff', name: 'Öğretmen' })
  await lib.call('desk.lend', copyId, member)
  assert.equal((await lib.call('books.get', 1)).history[0].loanedBy, null)
  await assert.rejects(lib.call('settings.users'), error => error.code === 'admin')
})

test('son yönetici kapatılamaz; kurtarma kodu parolayı yeniler ve bir kez geçer', async t => {
  const lib = open(t, { setup: false })
  const { code } = await lib.call('session.setup', { schools: ['Okul'], name: 'Yönetici', password: 'parola' })
  await assert.rejects(lib.call('session.setup', { schools: ['X'], name: 'Y', password: 'zzzz' }), /yapılmış/)
  const { id } = lib.library.user
  await assert.rejects(lib.call('settings.saveUser', id, { name: 'Yönetici', role: 'staff', active: true }), /yönetici/)
  await lib.call('session.logout')
  await assert.rejects(lib.call('session.recover', 'AAAA', 'yeni1'), /yanlış/)
  await lib.call('session.recover', code.toLowerCase(), 'yeni1')
  await assert.rejects(lib.call('session.recover', code, 'yeni2'), /yanlış/)
  await lib.call('session.login', id, 'yeni1')
  await assert.rejects(lib.call('settings.save', { loanDays: 0 }), /365/)
})
