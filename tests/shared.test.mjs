import assert from 'node:assert/strict'
import test from 'node:test'
import { deweyName, deweyNumber, findSubjects, SUBJECTS } from '../dist-electron/shared/dewey.js'
import { code128Svg, code128Values } from '../dist-electron/shared/code128.js'
import { addDays, daysBetween, schoolYearStart, showDay } from '../dist-electron/shared/dates.js'
import { LABEL_SHEETS, sheetProblem } from '../dist-electron/shared/labels.js'
import { barcodeKey, className, compareText, fold, isbn13 } from '../dist-electron/shared/text.js'
import { isNewer, sumOf } from '../dist-electron/electron/updater.js'

test('arama Türkçe harflere ve büyük/küçük harfe takılmaz', () => {
  assert.equal(fold('  ÇALIKUŞU  Işık '), 'calikusu isik')
  assert.equal(fold('İstanbul Âlemi'), 'istanbul alemi')
})

test('barkod karşılaştırması klavye farkını hoş görür, baştaki sıfırı korur', () => {
  assert.equal(barcodeKey('kit*01ı'), barcodeKey('KIT-01i'))
  assert.notEqual(barcodeKey('00012'), barcodeKey('12'))
})

test('ISBN denetimi', () => {
  assert.equal(isbn13('978-975-08-0294-0'), isbn13('9789750802940'))
  assert.equal(isbn13('0-306-40615-2'), '9780306406157')
  assert.equal(isbn13('9780306406158'), '')
  assert.equal(isbn13('70000001'), '')
})

test('sınıf adları tek biçime gelir', () => {
  for (const text of ['9-A', '9 A', '9A', '9/a', '09/A', 'AL - 9. Sınıf / A Şubesi (ALANI YOK)', '9. Sınıf / A Şubesi']) assert.equal(className(text), '9/A', text)
  assert.equal(className('12/ı'), '12/I')
  assert.equal(className('Hazırlık'), 'Hazırlık')
  assert.deepEqual(['10/A', '9/B', '9/A'].sort(compareText), ['9/A', '9/B', '10/A'])
})

test('günler', () => {
  assert.equal(addDays('2026-12-30', 15), '2027-01-14')
  assert.equal(daysBetween('2027-03-27', '2027-03-29'), 2)
  assert.equal(showDay('2026-12-30T10:00:00'), '30.12.2026')
  assert.equal(schoolYearStart('2027-01-05'), '2026-09-01')
  assert.equal(schoolYearStart('2026-09-01'), '2026-09-01')
})

test('Code 128 bilinen değerleri verir', () => {
  assert.deepEqual(code128Values('70000001'), [105, 70, 0, 0, 1, (105 + 70 + 4) % 103])
  assert.equal(code128Values('ş1'), null)
  assert.equal(code128Svg('70000001').modules, 11 * 6 + 13 + 20)
})

test('hazır etiket kâğıtları A4\'e sığar', () => {
  for (const sheet of Object.values(LABEL_SHEETS)) assert.equal(sheetProblem(sheet), '', sheet.name)
  assert.notEqual(sheetProblem({ ...LABEL_SHEETS['3x8'], columns: 4 }), '')
})

test('güncelleme: sürüm karşılaştırma ve sağlama', () => {
  assert.ok(isNewer('v0.1.10', '0.1.9'))
  assert.ok(!isNewer('v0.1.9', '0.1.9'))
  assert.ok(!isNewer('yeni', '0.1.9'))
  const hash = 'a'.repeat(64)
  assert.equal(sumOf(`${hash}  awLIB-win-x64.exe\n`, 'awLIB-win-x64.exe'), hash)
  assert.equal(sumOf(`${hash}  baska.exe\n`, 'awLIB-win-x64.exe'), '')
})

test('Dewey listesi ve numaralar', () => {
  assert.equal(new Set(SUBJECTS.map(subject => subject.no)).size, SUBJECTS.length)
  assert.deepEqual(SUBJECTS.map(subject => subject.no), SUBJECTS.map(subject => subject.no).sort())
  assert.ok(SUBJECTS.every(subject => deweyNumber(subject.no) === subject.no && subject.name))
  for (let no = 0; no < 100; no++) if (no !== 4) assert.ok(SUBJECTS.some(subject => subject.no === `${String(no).padStart(2, '0')}0`), `${no}0 bölümü`)
  assert.deepEqual(['', ' 813 ', '813,42', '813 Türkçe roman', '81', 'roman', '8134'].map(deweyNumber), ['', '813', '813.42', '813', null, null, null])
  assert.deepEqual([deweyName('813.42'), deweyName('514'), deweyName('891.733')], ['Türkçe roman ve hikâye', 'Matematik', 'Rusça roman ve hikâye'])
  assert.ok(findSubjects('turkce roman').some(subject => subject.no === '813'))
  assert.deepEqual(findSubjects('813').map(subject => subject.no), ['813'])
})
