import { showMoment } from '../shared/dates'
import { api, sessionLost } from './api'
import { app, type PageName } from './app'
import { askUpdate } from './pages/about'
import { booksPage } from './pages/books'
import { deskPage } from './pages/desk'
import { lockPage, loginDialog, loginPage, rescuePage, setupPage } from './pages/entry'
import { membersPage } from './pages/members'
import { originsPage, overduePage, reportsPage } from './pages/reports'
import { settingsPage } from './pages/settings'
import { intakePage } from './pages/intake'
import { countPage } from './pages/shelf'
import { guard, h, showError } from './ui/dom'
import './style.css'

const PAGES: Record<PageName, { title: string; key: string; build: (part: string) => HTMLElement }> = {
  desk: { title: 'Ödünç / İade', key: 'F1', build: deskPage },
  books: { title: 'Kitaplar', key: 'F2', build: part => (part === 'intake' ? intakePage() : part === 'count' ? countPage() : part === 'origins' ? originsPage() : booksPage(part)) },
  members: { title: 'Üyeler', key: 'F3', build: membersPage },
  overdue: { title: 'Gecikenler', key: 'F4', build: overduePage },
  reports: { title: 'Raporlar', key: 'F5', build: reportsPage },
  settings: { title: 'Ayarlar', key: 'F6', build: settingsPage },
}
const LOCK_KEY = 'Ctrl+L'

const root = document.querySelector<HTMLElement>('#app')!
/** The working screen; it stays, hidden, under the lock (open windows are closed). */
let shell: HTMLElement | null = null
let shellUser: number | null | undefined
let page: PageName = 'desk'
let updateAsked = false

const menu = h('nav', { class: 'menu', 'aria-label': 'Ana menü' })
const content = h('main', { class: 'content' })
const backupLine = h('button', { type: 'button', class: 'side__backup', onclick: () => app.go('settings', 'backup') })

async function drawBackup(): Promise<void> {
  const state = await api.backup.state()
  const problem = !state.last ? 'Henüz yedek yok' : !state.folder ? 'İkinci yedek yeri seçilmedi' : state.secondProblem ? 'İkinci yedek alınamadı' : state.catalogLate ? 'Web kataloğu güncellenemiyor' : ''
  backupLine.classList.toggle('is-problem', problem !== '')
  backupLine.replaceChildren(`Son yedek: ${showMoment(state.last) || '—'}`, ...(problem ? [h('br'), `⚠ ${problem}`] : []))
}

app.backupChanged = () => void drawBackup().catch(showError)

app.go = (name, part = '') => {
  page = name
  menu.replaceChildren(...(Object.keys(PAGES) as PageName[]).map(key => h('button', {
    type: 'button', class: key === page ? 'is-active' : '', 'aria-current': key === page ? 'page' : undefined, 'aria-keyshortcuts': PAGES[key].key, onclick: () => app.go(key),
  }, h('span', {}, PAGES[key].title), h('kbd', {}, PAGES[key].key))))
  content.replaceChildren(PAGES[name].build(part))
  content.scrollTop = 0
  app.backupChanged()
}

const lock = guard(async () => {
  if (!app.state.user || app.state.locked) return
  await api.session.lock()
  await app.refresh()
})
const leave = async (): Promise<void> => {
  await api.session.logout()
  await app.refresh()
}

function buildShell(): HTMLElement {
  const { user, settings } = app.state
  const command = (label: string, key: string, action: () => unknown): HTMLElement => h('button', { type: 'button', onclick: guard(action) }, h('span', {}, label), key && h('kbd', {}, key))
  return h('div', { class: 'shell' }, h('aside', { class: 'side' },
    h('div', { class: 'side__brand' }, h('img', { src: './img/app-icon.svg', alt: '', width: 40, height: 40 }), h('strong', {}, 'awLIB')),
    menu, h('div', { class: 'side__end' }, backupLine,
      h('div', { class: 'menu' }, user
        ? [h('p', { class: 'side__user' }, user.name), command('Kilitle', LOCK_KEY, lock), command(settings!.loginRequired ? 'Kullanıcı değiştir' : 'Çıkış', '', leave)]
        : command('Giriş', '', loginDialog)))), content)
}

app.refresh = async () => {
  const state = await api.session.state()
  app.state = state
  const ready = state.phase === 'ready' && (state.user !== null || !state.settings!.loginRequired)
  // Windows over the page belong to the user who opened them.
  if (!ready || (shell && shellUser !== (state.user?.id ?? null))) for (const dialog of document.querySelectorAll('dialog')) dialog.close()
  if (!ready) {
    shell = null
    root.replaceChildren(state.phase === 'broken' ? rescuePage() : state.phase === 'setup' ? setupPage() : loginPage())
    return
  }
  if (state.locked) {
    if (root.querySelector('.entry')) return
    for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) {
      dialog.close()
    }
    if (shell) shell.hidden = true
    root.append(lockPage())
    return
  }
  const id = state.user?.id ?? null
  if (!shell || shellUser !== id) {
    shellUser = id
    shell = buildShell()
    root.replaceChildren(shell)
    app.go('desk')
  } else {
    root.replaceChildren(shell)
    shell.hidden = false
  }
  if (!updateAsked) {
    updateAsked = true
    setTimeout(() => void guard(() => askUpdate(false))(), 3000)
  }
}
sessionLost.handler = () => void app.refresh().catch(showError)

document.addEventListener('keydown', event => {
  if (event.repeat || !shell || shell.hidden || !shell.isConnected || document.querySelector('dialog[open]')) return
  if (event.ctrlKey && event.key.toLocaleLowerCase('tr') === 'l') {
    event.preventDefault()
    void lock()
    return
  }
  if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return
  const name = (Object.keys(PAGES) as PageName[]).find(key => PAGES[key].key === event.key)
  if (!name) return
  event.preventDefault()
  app.go(name)
})

// ---- Kendiliğinden kilit ----
let usedAt = Date.now()
for (const name of ['pointerdown', 'pointermove', 'keydown', 'wheel']) document.addEventListener(name, () => { usedAt = Date.now() }, { capture: true, passive: true })
setInterval(() => {
  const minutes = app.state.settings?.lockMinutes ?? 0
  if (minutes > 0 && app.state.user && !app.state.locked && shell && Date.now() - usedAt > minutes * 60_000) void lock()
}, 10_000)

app.refresh().catch(showError)
