import { showDay } from '../shared/dates'
import { api, type SessionState } from './api'
import { confirmDialog, h } from './ui/dom'

export type PageName = 'desk' | 'books' | 'members' | 'overdue' | 'reports' | 'settings'

/** What the pages share: who is in, and how to move to another page. */
export const app: { state: SessionState; go: (page: PageName, part?: string) => void; refresh: () => Promise<void>; backupChanged: () => void } = {
  state: { phase: 'setup', problem: '', user: null, locked: false, users: [], settings: null },
  go: () => {},
  refresh: async () => {},
  backupChanged: () => {},
}

export const isAdmin = (): boolean => app.state.user?.role === 'admin'

export const MEMBER_TYPES = { student: 'Öğrenci', staff: 'Personel', guest: 'Dışarıdan' } as const

export const heading = (title: string, ...tools: (Node | false | null)[]): HTMLElement =>
  h('header', { class: 'page__header' }, h('h1', {}, title), h('div', { class: 'page__tools' }, tools))

/** A page whose top (title, filters, column names) stays in place while only the list moves. */
export function listPage(...parts: (Node | string)[]): HTMLElement {
  const list = h('div', { class: 'list' }, parts.pop()!)
  const page = h('div', { class: 'page page--list' }, parts, list)
  // Another filter is another list: it starts from its first row.
  for (const kind of ['input', 'change']) page.addEventListener(kind, event => {
    if (!list.contains(event.target as Node)) list.scrollTop = 0
  })
  return page
}

export const badge = (text: string, kind: 'ok' | 'warn' | 'bad' | 'plain' = 'plain'): HTMLElement => h('span', { class: `badge badge--${kind}` }, text)

/** A copy that is out of the library: ours was set apart, one from elsewhere was sent back. */
export const goneLabel = (copy: { origin: string }): string => (copy.origin ? 'Geri gönderildi' : 'Ayrılmış')

export const originText = (copy: { origin: string }): string => (copy.origin ? `Geldiği yer: ${copy.origin}` : '')

export function copyStatus(copy: { status: string; origin: string; loan: { member: string; className: string; dueOn: string; lateDays: number } | null }): HTMLElement {
  if (copy.status === 'lost') return badge('Kayıp', 'bad')
  if (copy.status === 'withdrawn') return badge(goneLabel(copy))
  if (!copy.loan) return badge('Rafta', 'ok')
  return copy.loan.lateDays > 0 ? badge(`${copy.loan.lateDays} gün gecikti`, 'bad') : badge(`Ödünçte, ${showDay(copy.loan.dueOn)}`, 'warn')
}

export const memberLine = (member: { name: string; className: string }): string => [member.name, member.className].filter(Boolean).join(' · ')

/** Shelves for a select box, with an empty choice. */
export async function shelfOptions(empty = 'Yeri belirtilmedi'): Promise<{ value: number; label: string }[]> {
  return [{ value: 0, label: empty }, ...(await api.books.shelves()).map(shelf => ({ value: shelf.id, label: shelf.label }))]
}

export const confirmLoss = (copy: { title: string; loan: { member: string } | null }): Promise<boolean> => confirmDialog('Kayıp olarak işaretle',
  copy.loan ? `“${copy.title}” ${copy.loan.member} üzerinde. Ödünç kaydı "kayboldu" olarak kapanır.` : `“${copy.title}” kayıp olarak işaretlensin mi? Bulununca geri alabilirsiniz.`, 'Kayıp', true)
