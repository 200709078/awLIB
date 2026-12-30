const FOLD: Record<string, string> = { ı: 'i', ş: 's', ğ: 'g', ü: 'u', ö: 'o', ç: 'c' }

/** Search form: "Çalıkuşu" and "CALIKUSU" both become "calikusu". */
export function fold(text: string): string {
  return text
    .toLocaleLowerCase('tr')
    .replace(/[ışğüöç]/g, letter => FOLD[letter]!)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Collapses the spaces a hand-typed or pasted value carries. */
export function clean(text: unknown): string {
  return typeof text === 'string' || typeof text === 'number' ? String(text).replace(/\s+/g, ' ').trim() : ''
}

/**
 * How barcodes are compared. The reader types like a keyboard: on a Turkish layout "i" arrives as "ı"
 * and "-" as "*", so those are treated as equal. Leading zeros are kept.
 */
export function barcodeKey(code: string): string {
  return code.replace(/\s+/g, '').replace(/[ıiİ]/g, 'I').toUpperCase().replace(/\*/g, '-')
}

/** The digits of a valid ISBN-13 or ISBN-10 (as ISBN-13), or ''. */
export function isbn13(code: string): string {
  const text = code.replace(/[\s-]/g, '').toUpperCase()
  const check = (body: string): number => (10 - ([...body].reduce((sum, digit, index) => sum + Number(digit) * (index % 2 ? 3 : 1), 0) % 10)) % 10
  if (/^97[89]\d{10}$/.test(text)) return check(text.slice(0, 12)) === Number(text[12]) ? text : ''
  if (/^\d{9}[\dX]$/.test(text)) {
    const sum = [...text].reduce((total, digit, index) => total + (digit === 'X' ? 10 : Number(digit)) * (10 - index), 0)
    const body = `978${text.slice(0, 9)}`
    return sum % 11 === 0 ? `${body}${check(body)}` : ''
  }
  return ''
}

/** "9-A", "9 A", "AL - 9. Sınıf / A Şubesi (...)" → "9/A"; anything else stays as written. */
export function className(value: unknown): string {
  const text = clean(value)
  const match = text.match(/^(?:.*\s)?(\d{1,2})\s*\.?\s*s[ıi]n[ıi]f\s*[-/]?\s*([a-zçğıöşü])\s+şube/iu)
    ?? text.match(/^(\d{1,2})\s*\.?\s*[-/ ]?\s*([a-zçğıöşü])$/iu)
  return match ? `${Number(match[1])}/${match[2]!.toLocaleUpperCase('tr')}` : text
}

const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' })
/** Turkish order, numbers by value; empty values last. */
export const compareText = (a: string | null, b: string | null): number => {
  if (!a || !b) return a ? -1 : b ? 1 : 0
  return collator.compare(a, b)
}
