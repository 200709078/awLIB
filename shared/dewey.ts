import { fold } from './text.js'

/**
 * Subjects of the Dewey Decimal Classification as the National Library of Turkey uses it in the Turkish
 * National Bibliography: 410 is Turkish and 810 is Turkish literature (494.35 and 894.35 in the original).
 * The ten main groups, their divisions and the sections a school library meets; any other number can be typed.
 */
const LIST = `
000 Genel konular|004 Bilgisayar bilimi|005 Bilgisayar programlama|010 Bibliyografya|020 Kütüphanecilik, bilgi bilimi|030 Ansiklopediler|050 Süreli yayınlar, dergiler|060 Genel kuruluşlar, müzecilik|070 Gazetecilik, haber|080 Genel koleksiyonlar|090 El yazmaları, nadir eserler
100 Felsefe ve psikoloji|110 Metafizik|120 Bilgi kuramı, insan|130 Olağanüstü olaylar, rüyalar|140 Felsefe okulları|150 Psikoloji|153 Zekâ, öğrenme, bellek|155 Gelişim psikolojisi|158 Uygulamalı psikoloji, kişisel gelişim|160 Mantık|170 Ahlak, etik|180 Antik, Orta Çağ ve Doğu felsefesi|181 Doğu felsefesi|190 Modern Batı felsefesi
200 Din|210 Din felsefesi|220 Kitabı Mukaddes|230 Hristiyanlık|240 Hristiyan ahlakı ve ibadeti|250 Hristiyan kiliseleri|260 Hristiyan toplumu|270 Hristiyanlık tarihi|280 Hristiyan mezhepleri|290 Öteki dinler|291 Karşılaştırmalı din, mitoloji|296 Yahudilik|297 İslam
300 Toplum bilimleri|301 Sosyoloji, antropoloji|302 Toplumsal etkileşim, iletişim|305 Toplumsal gruplar|306 Kültür ve kurumlar|310 İstatistik|320 Siyaset bilimi|323 İnsan hakları, yurttaşlık|327 Uluslararası ilişkiler|330 Ekonomi|340 Hukuk|342 Anayasa hukuku|350 Kamu yönetimi|355 Askerlik|360 Toplumsal hizmetler ve sorunlar|370 Eğitim|371 Okul, öğretim, rehberlik|372 İlköğretim|373 Ortaöğretim|378 Yükseköğretim|380 Ticaret, iletişim, ulaşım|390 Gelenekler, görgü|394 Bayramlar, törenler|398 Halk bilimi, masal, efsane, atasözü
400 Dil ve dil bilimi|410 Türk dili|411 Türkçe yazı ve ses bilgisi|413 Türkçe sözlükler|415 Türkçe dil bilgisi|417 Türkçenin tarihî gelişimi|418 Türkçenin kullanımı|419 Osmanlıca ve öteki Türk dilleri|420 İngilizce|423 İngilizce sözlükler|425 İngilizce dil bilgisi|428 İngilizcenin kullanımı|430 Almanca|440 Fransızca|450 İtalyanca|460 İspanyolca|470 Latince|480 Yunanca|490 Öteki diller|491 Rusça, Farsça ve yakın diller|492 Arapça ve yakın diller
500 Doğa bilimleri ve matematik|510 Matematik|512 Cebir|515 Analiz|516 Geometri|519 Olasılık, istatistik|520 Astronomi|530 Fizik|540 Kimya|550 Yer bilimleri|551 Jeoloji, iklim, hava|560 Fosiller, paleontoloji|570 Yaşam bilimleri|574 Biyoloji|577 Ekoloji|580 Bitkiler|590 Hayvanlar
600 Teknoloji, uygulamalı bilimler|610 Tıp, sağlık|612 İnsan fizyolojisi|613 Sağlıklı yaşam|616 Hastalıklar|620 Mühendislik|621 Elektrik, elektronik, makine|629 Taşıtlar, havacılık, uzay|630 Tarım|636 Hayvancılık|640 Ev ekonomisi, aile yaşamı|641 Yemek|646 Dikiş, giyim, kişisel bakım|649 Çocuk yetiştirme|650 Yönetim ve yardımcı hizmetler|658 İşletme yönetimi|660 Kimya mühendisliği|670 İmalat|680 Belirli ürünlerin imalatı|690 Yapı, inşaat
700 Sanat, spor, eğlence|709 Sanat tarihi|710 Kent ve peyzaj|720 Mimarlık|730 Heykel, plastik sanatlar|740 Çizim, dekoratif sanatlar|741 Çizim, karikatür, çizgi roman|745 El sanatları|750 Resim|760 Grafik sanatlar, baskı|770 Fotoğraf|780 Müzik|790 Eğlence, gösteri sanatları|791 Sinema, televizyon|792 Tiyatro, sahne sanatları|793 Oyunlar, bilmeceler|794 Satranç, zekâ oyunları|796 Spor
800 Edebiyat|801 Edebiyat kuramı|808 Yazma sanatı, derlemeler|809 Edebiyat tarihi ve eleştirisi|810 Türkçe edebiyat|811 Türkçe şiir|812 Türkçe tiyatro|813 Türkçe roman ve hikâye|814 Türkçe deneme|815 Türkçe söylev|816 Türkçe mektup|817 Türkçe mizah ve hiciv|818 Türkçe çeşitli eserler, anı, günlük|819 Osmanlıca edebiyat|820 İngilizce edebiyat|821 İngilizce şiir|822 İngilizce tiyatro|823 İngilizce roman ve hikâye|824 İngilizce deneme|830 Almanca edebiyat|831 Almanca şiir|832 Almanca tiyatro|833 Almanca roman ve hikâye|840 Fransızca edebiyat|841 Fransızca şiir|842 Fransızca tiyatro|843 Fransızca roman ve hikâye|844 Fransızca deneme|850 İtalyanca edebiyat|853 İtalyanca roman ve hikâye|860 İspanyolca ve Portekizce edebiyat|863 İspanyolca roman ve hikâye|869 Portekizce edebiyat|870 Latince edebiyat|880 Yunanca edebiyat|890 Öteki dillerin edebiyatı|891 Rusça, Farsça ve yakın dillerin edebiyatı|891.73 Rusça roman ve hikâye|892 Arapça ve yakın dillerin edebiyatı|895 Doğu Asya edebiyatı (Çince, Japonca, Korece)
900 Coğrafya ve tarih|909 Dünya tarihi|910 Coğrafya, gezi|912 Atlaslar, haritalar|920 Biyografi|929 Soy, adlar, bayraklar|930 Eski Çağ tarihi|940 Avrupa tarihi|949 Avrupa’nın öteki ülkeleri, Balkanlar|950 Asya tarihi|956 Orta Doğu ve Türkiye tarihi|960 Afrika tarihi|970 Kuzey Amerika tarihi|980 Güney Amerika tarihi|990 Öteki bölgelerin tarihi`

export interface Subject { no: string; name: string }
export const SUBJECTS: Subject[] = LIST.trim().split(/[|\n]/).map(line => ({ no: line.slice(0, line.indexOf(' ')), name: line.slice(line.indexOf(' ') + 1) }))
const NAMES = new Map(SUBJECTS.map(subject => [subject.no, subject.name]))

/** What the filters and the counts group by; Turkish literature stands apart from the rest of 800. */
export const GROUPS: Subject[] = SUBJECTS.filter(subject => subject.no.endsWith('00') || subject.no === '810')

/** '' for an empty value, the number for "813", "813.42" or "813 Türkçe roman…", null for anything else. */
export function deweyNumber(text: string): string | null {
  const value = text.trim().replace(',', '.')
  if (!value) return ''
  return value.match(/^(\d{3}(?:\.\d{1,8})?)(?=\s|$)/)?.[1] ?? null
}

/** The closest listed subject: 813.42 → 813, 514 → 510. */
export function deweyName(no: string): string {
  if (!no) return ''
  for (const part of [no, no.slice(0, 6), no.slice(0, 3), `${no.slice(0, 2)}0`, `${no.slice(0, 1)}00`]) {
    const name = NAMES.get(part)
    if (name) return name
  }
  return ''
}

export const deweyLabel = (no: string): string => (no ? `${no} ${deweyName(no)}` : '')

export const groupOf = (no: string): string => (!no ? '' : no.startsWith('81') ? '810' : `${no[0]}00`)

/** Subjects for what was typed: a number's beginning, or words of the name. */
export function findSubjects(text: string): Subject[] {
  const query = fold(text)
  if (!query) return GROUPS
  if (/^\d/.test(query)) return SUBJECTS.filter(subject => subject.no.startsWith(query.split(' ')[0]!))
  const words = query.split(' ')
  return SUBJECTS.filter(subject => words.every(word => fold(subject.name).includes(word)))
}
