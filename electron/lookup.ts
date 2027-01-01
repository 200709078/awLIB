import { clean } from '../shared/text.js'

export interface BookInfo { title: string; author: string; publisher: string; year: string }
export type FetchText = (url: string) => Promise<string>

const names = (value: unknown): string[] => (Array.isArray(value) ? value.map(item => clean((item as { name?: unknown })?.name)).filter(Boolean) : [])

/** Reads Open Library's answer; a book without a title counts as not found. */
export function readAnswer(text: string, isbns: string[]): Map<string, BookInfo> {
  const answer = JSON.parse(text) as Record<string, Record<string, unknown>>
  const found = new Map<string, BookInfo>()
  for (const isbn of isbns) {
    const book = answer[`ISBN:${isbn}`]
    const title = clean(book?.title)
    if (!book || !title) continue
    found.set(isbn, {
      title: [title, clean(book.subtitle)].filter(Boolean).join(': ').slice(0, 300),
      author: names(book.authors).join(', ').slice(0, 200),
      publisher: (names(book.publishers)[0] ?? '').slice(0, 200),
      year: clean(book.publish_date).match(/\b(1[5-9]|20)\d{2}\b/)?.[0] ?? '',
    })
  }
  return found
}

/** Asks Open Library about a few books at once; only their ISBNs are sent. Throws when there is no answer. */
export async function lookUp(isbns: string[], fetchText: FetchText): Promise<Map<string, BookInfo>> {
  const keys = isbns.map(isbn => `ISBN:${isbn}`).join(',')
  return readAnswer(await fetchText(`https://openlibrary.org/api/books?bibkeys=${keys}&format=json&jscmd=data`), isbns)
}

export type FetchBytes = (url: string) => Promise<Uint8Array>

/** Open Library's numbers of the cover pictures; a book that is missing there, or has no picture, is left out. */
export async function lookUpCovers(isbns: string[], fetchText: FetchText): Promise<Map<string, string>> {
  const keys = isbns.map(isbn => `ISBN:${isbn}`).join(',')
  const answer = JSON.parse(await fetchText(`https://openlibrary.org/api/books?bibkeys=${keys}&format=json&jscmd=data`)) as Record<string, { cover?: { medium?: unknown } }>
  return new Map(isbns.flatMap(isbn => {
    const id = clean(answer[`ISBN:${isbn}`]?.cover?.medium).match(/\/b\/id\/(\d+)-M\.jpg$/)?.[1]
    return id ? [[isbn, id] as const] : []
  }))
}
