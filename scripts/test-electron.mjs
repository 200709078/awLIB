// Masaüstü uygulamasını gerçekten açıp baştan sona dener (grafik oturum gerekir): `npm run test:electron`.
// Kendi geçici profilinde çalışır; gerçek kayıtlara dokunmaz.
// Paketlenmiş uygulama için: AWLIB_ELECTRON_EXECUTABLE=/opt/awLIB/awlib node scripts/test-electron.mjs
// Bilgisayar kullanılırken: AWLIB_HEADLESS=1 pencereyi ekranda göstermez, yazılanlar denemeye karışmaz.
// Ekran görüntüleri ve etiket PDF'i için: AWLIB_SHOTS=<klasör>
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync } from 'node:zlib'
import { _electron as electron } from '@playwright/test'
import * as XLSX from 'xlsx'

const executablePath = process.env.AWLIB_ELECTRON_EXECUTABLE
const shots = process.env.AWLIB_SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const profile = mkdtempSync(path.join(tmpdir(), 'awlib-profil-'))
const usb = mkdtempSync(path.join(tmpdir(), 'awlib-usb-'))
const env = { ...process.env, AWLIB_DEV_SERVER_URL: '', AWLIB_USER_DATA: profile }
delete env.ELECTRON_RUN_AS_NODE
const launch = () => electron.launch({ ...(executablePath ? { executablePath } : {}), args: [...(process.env.AWLIB_HEADLESS ? ['--ozone-platform=headless', '--ozone-override-screen-size=1400,900'] : []), ...(executablePath ? [] : ['.'])], env, timeout: 30_000 })

// A hung window (an error box of the system) must not hold the test: it takes about 20 seconds.
setTimeout(() => {
  console.error('Deneme 110 saniyede bitmedi.')
  application?.process().kill('SIGKILL')
  process.exit(1)
}, 110_000).unref()

/** Stands in for the site of the web catalogue. */
const received = []
const site = createServer(async (request, response) => {
  const parts = []
  for await (const part of request) parts.push(part)
  const file = JSON.parse(gunzipSync(Buffer.concat(parts)))
  received.push({ url: request.url, key: request.headers['x-katalog-anahtar'], file })
  response.end(JSON.stringify(file.covers ? { covers: Object.keys(file.covers).length } : { books: file.books.length, missing: received.length === 1 ? file.books.map(item => item[10]).filter(Boolean) : [] }))
})
await new Promise(resolve => site.listen(0, '127.0.0.1', resolve))
site.unref()

const COVER = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAAMAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCnRRRXOeuf/9k='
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
  // The test never asks the real internet about books; one ISBN is known here.
  await application.evaluate(({ net }, picture) => {
    const real = net.fetch.bind(net)
    net.fetch = async (url, init) => (String(url).startsWith('awlib:') || String(url).startsWith('file:') || String(url).startsWith('http://127.0.0.1:') ? real(url, init)
      : String(url).startsWith('https://covers.openlibrary.org/') ? new Response(Buffer.concat([Buffer.from(picture, 'base64'), Buffer.alloc(1200)]))
      : String(url).includes('openlibrary.org') ? new Response(JSON.stringify(String(url).includes('9789753638029')
        ? { 'ISBN:9789753638029': { title: 'Saatleri Ayarlama Enstitüsü', authors: [{ name: 'Ahmet Hamdi Tanpınar' }], publishers: [{ name: 'Deneme Yayınları' }], publish_date: '2022', cover: { medium: 'https://covers.openlibrary.org/b/id/7-M.jpg' } } } : {}))
        : Promise.reject(new Error('offline')))
  }, COVER)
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
  await shot('03a-dosya-sec')
  const template = path.join(usb, 'sablon.xlsx')
  await application.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }) }, template)
  await button('Boş şablonu kaydet').click()
  await page.getByText('Şablon kaydedildi.').waitFor()
  assert.deepEqual(XLSX.read(readFileSync(template)).SheetNames, ['Öğrenciler', 'Açıklama'])
  await button('Dosya seç').click()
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
  assert.equal(await box('Barkod', dialog()).inputValue(), '', 'ISBN barkod kutusuna yazılmaz')
  await page.getByText('internette bulunamadı').waitFor()
  await box('Dewey', dialog()).pressSequentially('turkce roman')
  await page.getByRole('option', { name: '813' }).waitFor()
  await shot('04a-dewey')
  await page.keyboard.press('Enter')
  assert.equal(await box('Dewey', dialog()).inputValue(), '813 Türkçe roman ve hikâye')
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

  // ---- Süre uzatma ----
  await scan('70000002')
  await page.getByText('Kitap rafta. Kime verilecek?').waitFor()
  await box('Üye').pressSequentially('102', { delay: 80 })
  await page.getByRole('option').first().waitFor()
  await page.keyboard.press('Enter')
  await settle()
  await button('Ödünç ver').click()
  await page.getByText('2 ödünç, 1 iade').waitFor()
  await scan('70000002')
  await button('Süreyi uzat').click()
  await page.getByText('(uzatıldı)').waitFor()
  assert.equal(await button('Süreyi uzat').count(), 0)
  await shot('07b-uzatma')
  await button('Geri al').first().click()
  await page.getByText('İşlem geri alındı.').waitFor()
  await scan('70000002')
  await button('Süreyi uzat').waitFor()
  await settle()
  await button('İade al').click()
  await page.getByText('2 ödünç, 2 iade').waitFor()

  // ---- Toplu kayıt ----
  await page.keyboard.press('F2')
  await button('Toplu kayıt').click()
  await box('Raf', page).first().selectOption({ label: 'Dolap 3 / Raf 1' })
  await box('Raftaki kitapların Dewey grubu').pressSequentially('813')
  await page.keyboard.press('Enter')
  await page.locator('.scan').focus()
  await scan('9789753638029')
  await scan('9786259786285')
  await scan('9789753638029')
  await page.getByRole('cell', { name: 'Saatleri Ayarlama Enstitüsü' }).waitFor()
  await page.getByRole('cell', { name: 'Bilgi girilecek' }).waitFor()
  await button('Evet, bir kopya daha').click()
  await page.getByText('2 kopya').waitFor()
  await scan('KIT-15')
  await page.getByRole('cell', { name: 'Yeri: Dolap 3 / Raf 1' }).waitFor()
  await shot('08a-toplu')
  await button('Bulunanları kaydet (1)').click()
  await button('Kaydet', dialog()).click()
  await page.getByText('1 kitap kaydedildi.').waitFor()
  await button('Bilgileri gir').click()
  await box('Kitap adı', dialog()).fill('Elle Yazılan')
  await button('Kaydet', dialog()).click()
  await page.getByText('Kaydedilecekler (0)').waitFor()
  await scan('9786259786285')
  await page.getByText('Zaten kayıtlı').or(page.getByText('Elle Yazılan kayıtlı')).first().waitFor()
  await button('Kapat').click()

  // ---- Kapaklar: internetten, yapıştırarak, dosyadan ----
  await page.keyboard.press('F6')
  await page.locator('.tabs').getByRole('button', { name: 'Web kataloğu', exact: true }).click()
  await button('Kapakları getir').click()
  await dialog().getByText('2 kitabın kapağı henüz aranmadı.').waitFor()
  await button('Başla').click()
  await page.getByText('1 kapak bulundu.').waitFor()
  await shot('08d-kapaklari-getir')
  await button('Kapat', dialog()).last().click()
  await page.getByText('1 kitabın kapağı var.').waitFor()
  await shot('08d2-ayar')
  await page.keyboard.press('F2')
  await page.locator('td strong', { hasText: 'Saatleri Ayarlama' }).first().click()
  await dialog().locator('.cover img').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('td strong', { hasText: 'Kürk Mantolu' }).click()
  assert.equal(await dialog().locator('.cover img').count(), 0)
  await shot('08e-kapaksiz')
  await button('Kapak ekle').click()
  await dialog().evaluate(async element => {
    const canvas = document.createElement('canvas')
    canvas.width = 900
    canvas.height = 1400
    const context = canvas.getContext('2d')
    context.fillStyle = '#146'
    context.fillRect(0, 0, 900, 1400)
    context.fillStyle = '#fc3'
    context.font = 'bold 120px sans-serif'
    context.fillText('KÜRK', 200, 500)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
    const data = new DataTransfer()
    data.items.add(new File([blob], 'kapak.png', { type: 'image/png' }))
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await page.getByText('Kapak kaydedildi.').first().waitFor()
  await dialog().locator('.cover img').waitFor()
  assert.deepEqual(await dialog().locator('.cover img').evaluate(async image => { await image.decode(); return [image.naturalWidth, image.naturalHeight] }), [347, 540])
  await shot('08f-kapakli')
  await button('Kapağı değiştir').click()
  await shot('08g-kapak-penceresi')
  await button('Kapağı kaldır').click()
  await button('Kapak ekle').click()
  await page.locator('input[type=file]').setInputFiles({ name: 'k.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(COVER, 'base64') })
  await button('Kapağı değiştir').waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('F1')
  await page.getByText('Bugünkü işlemler').waitFor()
  await scan('KIT-15')
  await page.locator('.desk__book .cover img').waitFor()
  await shot('08h-odunc-kapak')
  await page.keyboard.press('F2')

  // ---- Etiket gerekenler ----
  await box('Durum').selectOption({ label: 'Etiket gerekenler' })
  await page.getByText('4 kitap').waitFor()
  await shot('08b-etiket-gerekenler')
  await box('Durum').selectOption({ label: 'Bütün durumlar' })
  await box('Konu').selectOption({ label: '810 Türkçe edebiyat' })
  await shot('08c-konu')
  await box('Konu').selectOption({ label: 'Bütün konular' })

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
  await button('Etiket bas (6)').click()
  await button('5. etiketten başla').click()
  await shot('09-etiket')
  await page.evaluate(() => { window.print = () => {} })
  await button('Yazdır', dialog()).click()
  assert.equal(await page.locator('#print .label').count(), 6)
  if (shots) {
    const pdf = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.printToPDF({ preferCSSPageSize: true, printBackground: true })).toString('base64'))
    writeFileSync(path.join(shots, 'etiket.pdf'), Buffer.from(pdf, 'base64'))
  }
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await button('Evet, basıldı').click()
  await page.locator('dialog[open]').waitFor({ state: 'detached' })
  await box('Durum').selectOption({ label: 'Etiket gerekenler' })
  await page.getByText('Etiket basılması gereken kitap yok.').waitFor()

  // ---- Sırt etiketi, topluca değiştirme ----
  const pdf = async name => {
    if (!shots) return
    const data = await application.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.printToPDF({ preferCSSPageSize: true, printBackground: true })).toString('base64'))
    writeFileSync(path.join(shots, `${name}.pdf`), Buffer.from(data, 'base64'))
  }
  const printed = () => page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await box('Durum').selectOption({ label: 'Bütün durumlar' })
  await page.getByText('6 kitap').waitFor()
  await box('Listedekilerin tümünü seç').check()
  await button('Etiket bas (6)').click()
  await box('Ne basılacak').selectOption({ label: 'Sırt etiketi (Dewey, yazar, kitap adı)' })
  await shot('09b-sirt')
  await button('Yazdır', dialog()).click()
  assert.equal(await page.locator('#print .label--spine').count(), 6)
  assert.deepEqual(await page.locator('#print .label--spine').first().locator('.label__line').allTextContents(), ['813', 'GÜN', 'ç'])
  await pdf('sirt')
  await printed()
  await page.keyboard.press('Escape')
  await button('Topluca değiştir').click()
  await box('Yeni yeri', dialog()).selectOption({ label: 'Dolap 3 / Raf 4' })
  await box('Yeni Dewey', dialog()).fill('810')
  await shot('09c-toplu-degistir')
  await button('Değiştir', dialog()).click()
  await page.getByText('kitabın yeri ve').waitFor()
  assert.equal(await page.getByRole('cell', { name: 'Dolap 3 / Raf 4' }).count(), 6)
  await shot('09d-degisti')
  await button('Değişikliği geri al').click()
  await page.getByText('Değişiklik geri alındı.').waitFor()
  await page.getByRole('cell', { name: 'Dolap 3 / Raf 2' }).first().waitFor()

  // ---- Üye barkodu ve ayırtma ----
  await page.keyboard.press('F3')
  await page.getByRole('cell', { name: 'Işıl Güç' }).waitFor()
  await button('Barkod bas').click()
  await shot('11a-uye-barkod')
  await button('Sınıf listesi olarak').click()
  await page.locator('#print .code-list').first().waitFor({ state: 'attached' })
  assert.equal(await page.locator('#print .code-list').count(), 3)
  const codes = await page.locator('#print .code-list__item span').allTextContents()
  const codeOf = no => codes.find(text => text.startsWith(`${no} `)).split(' · ')[1]
  await pdf('uye-listesi')
  await printed()
  await page.keyboard.press('F1')
  await page.getByText('Bugünkü işlemler').waitFor()
  await scan(codeOf(101))
  await page.getByText('Seçili üye').waitFor()
  await scan('70000001')
  await settle()
  await button('Ödünç ver').click()
  await page.getByText('3 ödünç, 2 iade').waitFor()
  await button('Bırak').click()
  // Two copies exist and one is in: nothing to wait for until both are out.
  await scan('70000002')
  await page.getByText('Kime verilecek?').waitFor()
  await scan(codeOf(102))
  await page.getByText('alacak. Son teslim').waitFor()
  await settle()
  await button('Ödünç ver').click()
  await page.getByText('4 ödünç, 2 iade').waitFor()
  await scan('70000001')
  await button('Ayırt').click()
  await box('Üye ara', dialog()).fill('1015')
  await page.keyboard.press('Enter')
  await page.getByText('Bekleyenler: Işıl Güç').waitFor()
  await shot('07c-ayirt')
  await settle()
  await button('İade al').click()
  await page.getByText('Rafa koymayın').waitFor()
  await shot('07d-bekleyen')
  await button('Işıl Güç için ödünç ver').click()
  await page.getByText('alacak. Son teslim').waitFor()
  await settle()
  await button('Ödünç ver').click()
  await page.getByText('5 ödünç, 3 iade').waitFor()

  // ---- Gecikme notu, ilişik kesme ----
  await application.close()
  const store = new DatabaseSync(path.join(profile, 'awlib.db'))
  store.exec(`UPDATE loans SET due_on = '2020-01-01' WHERE returned_at IS NULL AND cancelled_at IS NULL`)
  store.close()
  await start()
  await box('Parola').fill('parola')
  await button('Giriş').click()
  await page.getByText('Bugünkü işlemler').waitFor()
  await page.evaluate(() => { window.print = () => {} })
  await page.keyboard.press('F4')
  await page.getByText('2 kitap').waitFor()
  await button('Gecikme notu bas').click()
  assert.equal(await page.locator('#print .note').count(), 2)
  await pdf('gecikme-notu')
  await printed()
  await page.keyboard.press('F5')
  await box('Rapor').selectOption({ label: 'İlişik kesme listesi' })
  await page.getByText('3 kişi, 2 kişinin ilişiği var').waitFor()
  await shot('10b-ilisik')
  await page.keyboard.press('F1')
  for (const code of ['70000001', '70000002']) {
    await scan(code)
    await button('İade al').waitFor()
    await settle()
    await button('İade al').click()
    await page.getByText('✓ İade alındı').waitFor()
  }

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

  // ---- Web kataloğu: bağlantı, elle ve kapanırken gönderme ----
  await page.keyboard.press('F6')
  await page.locator('.tabs').getByRole('button', { name: 'Web kataloğu', exact: true }).click()
  await box('Katalog adresi').fill(`http://127.0.0.1:${site.address().port}/kutuphane`)
  await box('Anahtar').fill('deneme-anahtari')
  await box('Kataloğu bu bilgisayar güncellesin').check()
  await button('Kaydet').click()
  await button('Şimdi güncelle').click()
  await page.getByText('Katalog güncellendi: 4 kitap.').waitFor()
  assert.deepEqual([received.length, Object.keys(received[1].file.covers).length], [2, 2], 'kapaklar listeden sonra gider')
  await shot('12b-katalog')
  await button('QR kod yazdır').click()
  await shot('12c-qr')
  for (const [name, count] of [['A4 afiş (duvar, kapı)', 1], ['Yarım sayfa (sayfada 2)', 2], ['Küçük kart (sayfada 8; masa, raf)', 8]]) {
    await box('Boyut', dialog()).selectOption({ label: name })
    await button('Yazdır', dialog()).click()
    assert.equal(await page.locator('#print .qr svg').count(), count)
    await pdf(`qr-${count}`)
    await printed()
  }
  await page.keyboard.press('Escape')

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
  await page.getByText('5 ödünç, 5 iade').waitFor()

  // ---- Excel'den kitap ----
  const bookFile = path.join(usb, 'kitaplar.xlsx')
  const books = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(books, XLSX.utils.aoa_to_sheet([['Kitap adı', 'Yazar', 'Barkod', 'Dolap', 'Raf'], ['Sefiller', 'Victor Hugo', 'H-1', 'Z', '1'], ['Sefiller', 'Victor Hugo', 'H-2', 'Z', '1'], ['', 'Adsız', 'H-3', '', '']]), 'Liste')
  writeFileSync(bookFile, XLSX.write(books, { type: 'buffer', bookType: 'xlsx' }))
  await page.keyboard.press('F2')
  await pickFile(bookFile)
  await button('Excel’den kitap al').click()
  await button('Dosya seç').click()
  await page.getByText('1 yeni kitap, toplam 2 kopya').waitFor()
  await page.getByText('Alınmayacak satırlar: 1').waitFor()
  await box('Nereden geldi (listede', dialog()).fill('X Lisesi')
  await box('Nereden geldi (listede', dialog()).press('Tab')
  await settle()
  await shot('13-kitap-listesi')
  await button('Uygula', dialog()).click()
  await button('Kaydet', dialog()).click()
  await page.getByText('1 kitap, 2 kopya kaydedildi. 1 raf açıldı.').waitFor()
  await page.getByRole('cell', { name: 'H-2' }).waitFor()
  await settle()
  await shot('13b-kitaplar')

  // ---- Liste kayarken üst kısım sabit ----
  const tops = () => page.evaluate(() => ['.page h1', '.list th', '.list tbody tr'].map(name => document.querySelector(name).getBoundingClientRect().top))
  await page.evaluate(() => {
    const body = document.querySelector('.list tbody')
    for (let copy = 0; copy < 60; copy++) body.append(body.rows[0].cloneNode(true))
  })
  const still = await tops()
  for (const to of [1, 2, 3, 7.5, 40, 333, 900]) {
    await page.evaluate(value => { document.querySelector('.list').scrollTop = value }, to)
    assert.deepEqual((await tops()).slice(0, 2), still.slice(0, 2), `başlık ve sütun adları hiç oynamaz (${to})`)
  }
  assert.ok((await tops())[2] < still[2] - 800, 'liste kayar')
  const gap = await page.evaluate(() => document.querySelector('.list th').getBoundingClientRect().top - document.querySelector('.list').getBoundingClientRect().top)
  assert.ok(gap <= 0, `sütun adlarının üstünden satır görünmez (${gap})`)
  await shot('13c-kaymis')

  // Pencere kapanınca değişen liste kendiliğinden gider, sonra program biter.
  const ended = new Promise(resolve => application.process().once('exit', resolve))
  await page.evaluate(() => window.close())
  await ended
  assert.deepEqual(received.map(item => [item.url, item.key]), Array(3).fill(['/kutuphane/guncelle.php', 'deneme-anahtari']))
  assert.equal(received[2].file.books.length, 5)
  assert.ok(!JSON.stringify(received).includes('Ayşe'), 'üye bilgisi gitmez')

  // ---- Bozuk kayıt dosyası ----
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
