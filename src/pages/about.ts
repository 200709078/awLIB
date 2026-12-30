import { api } from '../api'
import { confirmDialog, guard, h, openDialog, toast } from '../ui/dom'

export function aboutBox(): HTMLElement {
  return h('div', { class: 'about' },
    h('img', { src: './img/app-icon.svg', alt: '', width: 72, height: 72 }),
    h('div', {},
      h('p', {}, h('strong', {}, 'awLIB'), ` sürüm ${__APP_VERSION__}`),
      h('p', {}, 'Okul kütüphanesi takip programı. Kayıtlar bu bilgisayarda durur; internet gerekmez.'),
      h('p', {}, 'mADEMatik Solutions · ', h('button', { type: 'button', class: 'link', onclick: guard(() => api.session.openSite()) }, 'madematik.com')),
      h('p', {}, 'İletişim: ', h('span', { class: 'selectable' }, 'ademvarol@madematik.com')),
      h('p', { class: 'muted' }, 'Lisans: MIT')))
}

/** Looks for a new version; by hand it also says when there is none. */
export async function askUpdate(byHand: boolean): Promise<void> {
  const state = await api.update.check()
  if (state.kind !== 'available') {
    if (byHand) toast(state.kind === 'current' ? 'Program güncel.' : 'Yeni sürüm bilgisi alınamadı. İnternet bağlantısını denetleyin.', state.kind === 'current' ? 'ok' : 'error')
    return
  }
  if (!state.installable) {
    if (byHand) toast(`Yeni sürüm var (${state.version}), ama bu kurulum kendiliğinden güncellenemiyor. madematik.com’dan indirin.`)
    return
  }
  if (!await confirmDialog('Yeni sürüm var', `awLIB ${state.version} çıktı (sizdeki ${__APP_VERSION__}). İndirilip kurulsun mu? Önce yedek alınır, sonra program yeniden açılır.`, 'Güncelle')) return
  let failed: unknown = null
  await openDialog('Güncelleniyor', ({ close }) => {
    // On success the program closes by itself.
    api.update.install().catch(error => {
      failed = error
      close()
    })
    return [h('p', {}, 'Yeni sürüm indiriliyor ve kuruluyor. Programı kapatmayın; yönetici parolası sorulursa yazın.'), h('progress', {})]
  }, { locked: true })
  if (failed) throw failed
}
