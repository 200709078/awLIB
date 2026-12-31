// Masaüstü uygulamasını gerçekten açıp baştan sona dener (grafik oturum gerekir): `npm run test:electron`.
// Kendi geçici profilinde çalışır; gerçek kayıtlara dokunmaz.
// Paketlenmiş uygulama için: AWLIB_ELECTRON_EXECUTABLE=/opt/awLIB/awlib node scripts/test-electron.mjs
// Ekran görüntüleri ve etiket PDF'i için: AWLIB_SHOTS=<klasör>
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron as electron } from '@playwright/test'
import * as XLSX from 'xlsx'

const executablePath = process.env.AWLIB_ELECTRON_EXECUTABLE
const shots = process.env.AWLIB_SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const profile = mkdtempSync(path.join(tmpdir(), 'awlib-profil-'))
const usb = mkdtempSync(path.join(tmpdir(), 'awlib-usb-'))
const env = { ...process.env, AWLIB_DEV_SERVER_URL: '', AWLIB_USER_DATA: profile }
delete env.ELECTRON_RUN_AS_NODE
const launch = () => electron.launch({ ...(executablePath ? { executablePath } : {}), args: executablePath ? [] : ['.'], env, timeout: 30_000 })

// A hung window (an error box of the system) must not hold the test: it takes about 20 seconds.
setTimeout(() => {
  console.error('Deneme 90 saniyede bitmedi.')
  application?.process().kill('SIGKILL')
  process.exit(1)
}, 90_000).unref()

const errors = []
let application
let page
async function start() {
  application = await launch()
  page = await application.firstWindow()
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.waitForLoadState('load')
}
const shot = async name => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }) }
const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
const box = (label, scope = page) => scope.getByLabel(label)
const dialog = () => page.locator('dialog[open]').last()
/** Types like the reader: fast, with or without Enter. */
const scan = async (code, enter = true) => {
  await page.keyboard.type(code, { delay: 4 })
  if (enter) await page.keyboard.press('Enter')
}
const settle = () => page.waitForTimeout(450)
const pickFile = file => application.evaluate(({ dialog }, value) => {
  dialog.showOpenDialog = async () => ({ canceled: !value, filePaths: value ? [value] : [] })
}, file)

try {
  await start()
  assert.equal(page.url(), 'awlib://app/index.html')
  const web = await application.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    return { ...window.webContents.getLastWebPreferences(), full: window.isFullScreen() }
  })
  assert.deepEqual([web.nodeIntegration, web.contextIsolation, web.sandbox, web.full], [false, true, true, false])

  // ---- Kurulum ----
  await box('Okulunuzun adı').fill('Atatürk Anadolu Lisesi')
  assert.equal(await page.getByText('öteki okul').count(), 0)
  await box('Yöneticinin adı').fill('Adem')
  await box('Parola', page).first().fill('parola')
  await box('Parola (yeniden)').fill('parola')
  await shot('01-kurulum')
  await button('Başla').click()
  assert.match(await dialog().locator('.code').textContent(), /^(\w{4}-){3}\w{4}$/)
  await page.keyboard.press('Escape')
  assert.equal(await dialog().count(), 1, 'kurtarma kodu penceresi Escape ile kapanmaz')
  await button('Kodu sakladım').click()

  // ---- İkinci yedek yeri, dolap ----
  await pickFile(usb)
  await button('İkinci yer seç').click()
  await page.getByText('Yedek alındı.').waitFor()
  assert.equal(readdirSync(usb).length, 1)
  await shot('02-yedekleme')
  await button('Okul ve raflar').click()
  await box('Dolap adı ya da numarası').fill('3')
  await button('Dolabı ekle').click()
  await page.getByText('Dolap 3 / Raf 5').waitFor()

  // ---- Öğrenci listesi ----
  const list = path.join(usb, 'liste.xlsx')
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Okul No', 'Ad Soyad', 'Sınıf'], [101, 'Ayşe Şahin', '9/A'], [102, 'Ömer Çınar', '9/B'], [1015, 'Işıl Güç', '10/C']]), 'Liste')
  writeFileSync(list, XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }))
  await page.keyboard.press('F3')
  await pickFile(list)
  await button('Excel’den öğrenci al').click()
  await page.getByText('Eklenecek: 3').waitFor()
  await shot('03-excel')
  await button('Uygula').click()
  await page.getByRole('cell', { name: 'Işıl Güç' }).waitFor()

  // ---- Kitap: okutulan kayıtsız barkoddan ----
  await page.keyboard.press('F1')
  await page.getByText('Bugün işlem yapılmadı.').waitFor()
  await scan('9780306406157')
  await button('Yeni kitap ekle').click()
  assert.equal(await box('ISBN', dialog()).inputValue(), '9780306406157')
  await box('Kitap adı', dialog()).fill('Çalıkuşu')
  await box('Yazar', dialog()).fill('Reşat Nuri Güntekin')
  await box('Barkod', dialog()).fill('')
  await box('Yeri', dialog()).selectOption({ label: 'Dolap 3 / Raf 2' })
  await shot('04-yeni-kitap')
  await button('Kaydet', dialog()).click()
  await page.getByText('Barkod 70000001').waitFor()

  // ---- Ödünç: okul numarası, ardından aynı üyeye ikinci kitap ----
  await page.keyboard.type('101')
  await page.getByRole('option').first().waitFor()
  await page.keyboard.press('Enter')
  await page.getByText('alacak. Son teslim').waitFor()
  await settle()
  await shot('05-odunc')
  await page.keyboard.press('Enter')
  await page.getByText('1 ödünç, 0 iade').waitFor()
  assert.equal(await page.locator('.desk__member strong').first().textContent(), 'Ayşe Şahin · 9/A')
  await page.keyboard.press('F2')
  await button('Yeni kitap').click()
  await box('Kitap adı', dialog()).fill('Kürk Mantolu Madonna')
  await box('Barkod', dialog()).fill('KIT-15')
  await button('Kaydet', dialog()).click()
  await page.getByRole('heading', { name: 'Yeni kitap' }).waitFor()
  await page.getByText('Kaydedildi: Kürk Mantolu').waitFor()
  await button('Vazgeç', dialog()).click()
  await page.getByRole('cell', { name: 'Kürk Mantolu Madonna', exact: true }).waitFor()
  await shot('06-kitaplar')

  // ---- Aynı kitabın kopyası ----
  await button('Yeni kitap').click()
  await box('Kitap adı', dialog()).fill('ÇALIKUŞU')
  await box('Yazar', dialog()).fill('Reşat Nuri Güntekin')
  await box('Nereden geldi (isteğe bağlı)', dialog()).fill('Cumhuriyet Lisesi')
  await button('Kaydet', dialog()).click()
  await button('Kopya olarak ekle').click()
  await page.getByText('Kaydedildi: Çalıkuşu (70000002)').waitFor()
  await button('Vazgeç', dialog()).click()

  // ---- Başka yerden gelenler: toplu işaret ve geri alma ----
  await button('Başka yerden gelenler').click()
  await page.getByRole('cell', { name: '70000002' }).waitFor()
  await button('Hepsi geri gönderildi').click()
  await button('İşaretle').click()
  await page.getByRole('cell', { name: 'Geri gönderildi' }).waitFor()
  await shot('06b-gelenler')
  await button('İşareti geri al').click()
  await page.getByRole('cell', { name: 'Rafta' }).waitFor()

  // ---- İade: Enter göndermeyen okuyucu, klavyenin bozduğu harf ----
  await page.keyboard.press('F1')
  await scan('70000001', false)
  await button('İade al').waitFor()
  await settle()
  await shot('07-iade')
  await button('İade al').click()
  await page.getByText('Yeri: Dolap 3 / Raf 2').last().waitFor()
  await scan('kıt*15')
  await page.getByText('Kitap rafta. Kime verilecek?').waitFor()
  // Üye kutusundayken başka kitap okutulursa ona geçilir.
  await scan('70000002')
  await page.getByText('Barkod 70000002').waitFor()
  await box('Üye').pressSequentially('omer', { delay: 80 })
  await page.getByRole('option').first().waitFor()
  await page.keyboard.press('Enter')
  await settle()
  await button('Ödünç ver').click()
  await page.getByText('2 ödünç, 1 iade').waitFor()
  await scan('9780306406157')
  await page.getByText('Hangi kopya?').waitFor()
  assert.equal(await page.locator('.choices button').count(), 2)
  await button('Geri al').first().click()
  await page.getByText('1 ödünç, 1 iade').waitFor()

  // ---- Raf sayımı ----
  await page.keyboard.press('F2')
  await button('Raf sayımı').click()
  await box('Raf', page).first().selectOption({ label: 'Dolap 3 / Raf 2' })
  await page.locator('.tile').first().waitFor()
  await page.locator('.scan').focus()
  await scan('70000001')
  await scan('123456')
  await page.getByText('Kayıtsız barkodlar (1)').waitFor()
  await shot('08-sayim')

  // ---- Etiket ----
  await page.keyboard.press('F2')
  await box('Listedekilerin tümünü seç').check()
  await button('Etiket bas (3)').click()
  await button('5. etiketten başla').click()
  await shot('09-etiket')
  await page.evaluate(() => { window.print = () => {} })
  await button('Yazdır', dialog()).click()
  assert.equal(await page.locator('#print .label').count(), 3)
  if (shots) {
    const pdf = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.printToPDF({ preferCSSPageSize: true, printBackground: true })).toString('base64'))
    writeFileSync(path.join(shots, 'etiket.pdf'), Buffer.from(pdf, 'base64'))
  }
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await button('Kapat', dialog()).click()

  // ---- Öteki ekranlar ----
  await page.keyboard.press('F4')
  await page.getByText('Geciken kitap yok.').waitFor()
  await page.keyboard.press('F5')
  await page.getByRole('cell', { name: 'Toplam', exact: true }).waitFor()
  await box('Rapor').selectOption({ label: 'En çok okuyan öğrenciler' })
  await page.getByRole('cell', { name: 'Ayşe Şahin' }).waitFor()
  await shot('10-rapor')
  await page.keyboard.press('F3')
  await page.getByRole('cell', { name: 'Ayşe Şahin' }).click()
  await page.getByText('Ödünç geçmişi').waitFor()
  await shot('11-uye')
  await page.keyboard.press('Escape')
  for (const tab of ['Ödünç', 'Kullanıcılar', 'Etiket', 'Program']) {
    await page.keyboard.press('F6')
    await page.locator('.tabs').getByRole('button', { name: tab, exact: true }).click()
    await page.locator('.content .card').first().waitFor()
    await shot(`12-ayar-${tab}`)
  }

  // ---- Görevli, kilit ----
  await page.keyboard.press('F6')
  await button('Kullanıcılar').click()
  await button('Kullanıcı ekle').click()
  await box('Adı', dialog()).fill('Görevli')
  await box('Parola', dialog()).fill('1234')
  await button('Kaydet', dialog()).click()
  await page.getByRole('cell', { name: 'Görevli' }).first().waitFor()
  await page.keyboard.press('Control+l')
  await page.getByText('Ekran kilitli').waitFor()
  assert.equal(await page.locator('.shell').isVisible(), false)
  await shot('13-kilit')
  await button('Kullanıcı değiştir').click()
  await box('Kullanıcı', page).selectOption({ label: 'Görevli' })
  await box('Parola').fill('1234')
  await button('Giriş').click()
  await page.getByText('Bugünkü işlemler').waitFor()
  await page.keyboard.press('F6')
  await page.locator('.tabs').waitFor()
  assert.equal(await page.locator('.tabs button').count(), 1, 'görevli yalnız Program bölümünü görür')

  // ---- Kapanış yedeği ve yeniden açılış ----
  await application.close()
  assert.ok(readdirSync(path.join(profile, 'yedekler')).length >= 1)
  assert.ok(!existsSync(path.join(profile, 'awlib.db-wal')), 'veritabanı düzgün kapanmalı')
  await start()
  await box('Parola').waitFor()
  await box('Kullanıcı', page).selectOption({ label: 'Adem' })
  await box('Parola').fill('parola')
  await page.keyboard.press('Enter')
  await page.getByText('1 ödünç, 1 iade').waitFor()

  // ---- Bozuk kayıt dosyası ----
  await application.close()
  writeFileSync(path.join(profile, 'awlib.db'), 'bozuk'.repeat(2000))
  await start()
  await page.getByText('Kayıtlar açılamadı').waitFor()
  await shot('14-bozuk')
  await button('Geri yükle').first().click()
  await box('Parola').waitFor()

  assert.deepEqual(errors, [])
  console.log('Masaüstü denemesi geçti.')
} catch (error) {
  if (page && shots) await shot('hata').catch(() => {})
  console.error('Sayfa hataları:', errors)
  throw error
} finally {
  await application?.close().catch(() => {})
  rmSync(profile, { recursive: true, force: true })
  rmSync(usb, { recursive: true, force: true })
}
