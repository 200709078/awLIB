import { showMoment } from '../../shared/dates'
import { api } from '../api'
import { app } from '../app'
import { button, field, formDialog, guard, h, openDialog, select, table, toast } from '../ui/dom'
import { showRecoveryCode } from './settings'

const frame = (title: string, ...children: (Node | string | false)[]): HTMLElement => h('main', { class: 'entry' }, h('div', { class: 'card entry__card' }, h('img', { src: './img/app-icon.svg', alt: '', width: 88, height: 88 }), h('h1', {}, title), ...children))
const password = (props = {}): HTMLInputElement => h('input', { type: 'password', required: true, autocomplete: 'off', ...props })

export function setupPage(): HTMLElement {
  const own = h('input', { type: 'text', required: true })
  const other = h('input', { type: 'text' })
  const name = h('input', { type: 'text', required: true, autocomplete: 'off' })
  const first = password({ minlength: 4 })
  const again = password()
  queueMicrotask(() => own.focus())
  return frame('awLIB’e hoş geldiniz', h('p', { class: 'muted' }, 'Başlamak için okulu ve yönetici olacak kişiyi yazın. Hepsi sonra Ayarlar’dan değiştirilebilir.'), h('form', {
    class: 'form', onsubmit: guard(async () => {
      if (first.value !== again.value) throw new Error('Parolalar aynı değil.')
      const { code } = await api.session.setup({ schools: [own.value, other.value], name: name.value, password: first.value })
      await showRecoveryCode(code)
      await app.refresh()
      app.go('settings', 'backup')
    }),
  }, field('Okulunuzun adı', own), field('Kitapları olan öteki okul (varsa)', other), field('Yöneticinin adı', name),
  h('div', { class: 'grid' }, field('Parola', first, 'En az 4 karakter.'), field('Parola (yeniden)', again)), h('button', { type: 'submit', class: 'button button--primary' }, 'Başla')))
}

async function recover(): Promise<void> {
  const code = h('input', { type: 'text', required: true, autocomplete: 'off', placeholder: 'XXXX-XXXX-XXXX-XXXX' })
  const next = password({ minlength: 4 })
  const done: { value: { name: string; code: string } | null } = { value: null }
  await formDialog('Parolamı unuttum', [
    h('p', {}, 'Görevliyseniz yönetici Ayarlar → Kullanıcılar’dan size yeni parola verebilir. Yöneticiyseniz ilk kurulumda yazdırılan kurtarma kodunu yazın.'),
    field('Kurtarma kodu', code), field('Yöneticinin yeni parolası', next),
  ], async () => { done.value = await api.session.recover(code.value, next.value) }, { yes: 'Parolayı yenile' })
  if (!done.value) return
  toast(`${done.value.name} için parola yenilendi.`)
  await showRecoveryCode(done.value.code)
}

export function loginForm(after: () => Promise<void>): HTMLElement {
  const user = select(app.state.users.map(item => ({ value: item.id, label: item.name })), Number(localStorage.getItem('lastUser')) || null)
  const pass = password()
  queueMicrotask(() => pass.focus())
  return h('form', {
    class: 'form', onsubmit: guard(async () => {
      try {
        await api.session.login(Number(user.value), pass.value)
      } finally {
        pass.value = ''
        pass.focus()
      }
      localStorage.setItem('lastUser', user.value)
      await after()
    }),
  }, field('Kullanıcı', user), field('Parola', pass), h('button', { type: 'submit', class: 'button button--primary' }, 'Giriş'), button('Parolamı unuttum', recover, { kind: 'plain' }))
}

export const loginPage = (): HTMLElement => frame('awLIB', loginForm(() => app.refresh()))

/** An administrator's (or any) login while the program is used without one. */
export async function loginDialog(): Promise<void> {
  await openDialog('Giriş', ({ close }) => [loginForm(async () => {
    close()
    await app.refresh()
  })])
}

export function lockPage(): HTMLElement {
  const pass = password({ 'aria-label': 'Parola' })
  queueMicrotask(() => pass.focus())
  return frame('Ekran kilitli', h('p', {}, h('strong', {}, app.state.user?.name ?? '')), h('form', {
    class: 'form', onsubmit: guard(async () => {
      try {
        await api.session.unlock(pass.value)
      } finally {
        pass.value = ''
        pass.focus()
      }
      await app.refresh()
    }),
  }, field('Parola', pass), h('button', { type: 'submit', class: 'button button--primary' }, 'Kilidi aç'), button('Kullanıcı değiştir', async () => {
    await api.session.logout()
    await app.refresh()
  }, { kind: 'plain' })))
}

/** The database does not open: only putting a backup back is possible. */
export function rescuePage(): HTMLElement {
  const box = h('div', {})
  const restore = (name: string | null) => async (): Promise<void> => {
    if (!await api.session.rescue(name)) return
    await app.refresh()
    toast('Yedek geri yüklendi.')
  }
  void guard(async () => {
    box.replaceChildren(table([
      { title: 'Yedek', cell: file => showMoment(file.at) },
      { title: '', number: true, cell: file => button('Geri yükle', restore(file.name), { kind: 'plain' }) },
    ], await api.session.rescueList(), { empty: 'Bu bilgisayarda yedek bulunamadı.', step: 10 }))
  })()
  return frame('Kayıtlar açılamadı', h('p', { class: 'warning warning--bad' }, app.state.problem), h('p', {}, 'Son yedeği geri yükleyerek devam edebilirsiniz. Açılamayan dosya silinmez, yanında saklanır.'), box, button('Dosyadan geri yükle…', restore(null)))
}
