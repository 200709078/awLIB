import { showMoment } from '../../shared/dates'
import { LABEL_SHEETS, type LabelSheet } from '../../shared/labels'
import { api, type Settings, type Shelf } from '../api'
import { app, badge, heading, isAdmin } from '../app'
import { button, confirmDialog, field, formDialog, guard, h, openDialog, select, showError, table, toast } from '../ui/dom'
import { printNode } from '../ui/print'
import { aboutBox, askUpdate } from './about'

const ROLES = { admin: 'Yönetici', staff: 'Görevli' } as const
type Role = keyof typeof ROLES

const section = (title: string, ...children: (Node | string | false | null)[]): HTMLElement => h('section', { class: 'card' }, h('h2', {}, title), ...children)
const number = (value: number, low: number, high: number, step = '1'): HTMLInputElement => h('input', { type: 'number', value, min: low, max: high, step, required: true })

async function save(change: Partial<Settings>): Promise<void> {
  await api.settings.save(change)
  await app.refresh()
  toast('Kaydedildi.')
}

/** Shows a new recovery code; the window stays until the user says it was noted. */
export async function showRecoveryCode(code: string): Promise<void> {
  await openDialog('Kurtarma kodu', ({ close }) => [
    h('p', {}, 'Yönetici parolası unutulursa yeni parola yalnız bu kodla verilir. Kod bir daha gösterilmez; yazdırıp kilitli bir yerde saklayın.'),
    h('p', { class: 'code' }, code),
    h('footer', { class: 'actions' },
      button('Yazdır', () => printNode(h('section', { class: 'print-table' }, h('h1', {}, 'awLIB kurtarma kodu'), h('p', { class: 'code' }, code), h('p', {}, 'Giriş ekranında “Parolamı unuttum” bölümünde kullanılır. Bir kez geçer.')), 'size: A4 portrait; margin: 20mm')),
      button('Kodu sakladım', close, { kind: 'primary' })),
  ], { locked: true })
}

export function passwordForm(): HTMLElement {
  const current = h('input', { type: 'password', required: true, autocomplete: 'off' })
  const next = h('input', { type: 'password', required: true, minlength: 4, autocomplete: 'off' })
  const again = h('input', { type: 'password', required: true, autocomplete: 'off' })
  return h('form', {
    class: 'form', onsubmit: guard(async (event: Event) => {
      if (next.value !== again.value) throw new Error('Yeni parolalar aynı değil.')
      await api.session.changePassword(current.value, next.value)
      ;(event.target as HTMLFormElement).reset()
      toast('Parola değişti.')
    }),
  }, h('div', { class: 'grid' }, field('Şimdiki parola', current), field('Yeni parola', next), field('Yeni parola (yeniden)', again)), h('footer', { class: 'actions' }, h('button', { type: 'submit', class: 'button' }, 'Parolayı değiştir')))
}

async function editUser(user: { id: number; name: string; role: Role; active: number } | null): Promise<boolean> {
  const name = h('input', { type: 'text', value: user?.name ?? '', required: true, autocomplete: 'off' })
  const role = select(Object.entries(ROLES).map(([value, label]) => ({ value: value as Role, label })), user?.role ?? 'staff')
  const password = h('input', { type: 'password', autocomplete: 'off', minlength: 4, required: !user })
  const active = h('input', { type: 'checkbox', checked: user ? user.active === 1 : true })
  return formDialog(user ? 'Kullanıcıyı düzenle' : 'Yeni kullanıcı', [
    field('Adı', name), field('Yetkisi', role, 'Görevli ödünç, iade, kitap ve üye işlerini yapar. Yönetici ayrıca ayarları, kullanıcıları, Excel’den almayı ve geri yüklemeyi yönetir.'),
    field(user ? 'Yeni parola' : 'Parola', password, user ? 'Değişmeyecekse boş bırakın.' : 'En az 4 karakter.'),
    ...(user ? [h('label', { class: 'check' }, active, 'Etkin (kapalıysa giriş yapamaz; eski kayıtlarda adı kalır)')] : []),
  ], async () => {
    if (user) await api.settings.saveUser(user.id, { name: name.value, role: role.value as Role, active: active.checked, password: password.value || undefined })
    else await api.settings.createUser({ name: name.value, role: role.value as Role, password: password.value })
  })
}

/** One tab: `draw` fills the box and is run again after a change. */
type Part = (redraw: () => Promise<void>) => Promise<HTMLElement[]>

const loanPart: Part = async () => {
  const settings = app.state.settings!
  const days = number(settings.loanDays, 1, 365)
  const max = number(settings.maxLoans, 1, 100)
  return [section('Ödünç', h('form', { class: 'form', onsubmit: guard(() => save({ loanDays: Number(days.value), maxLoans: Number(max.value) })) },
    h('div', { class: 'grid' }, field('Ödünç süresi (gün)', days, 'Yeni ödünçlerde geçerli olur.'), field('Bir kişide en çok kitap', max, 'Aşılınca program uyarır, engellemez.')),
    h('footer', { class: 'actions' }, h('button', { type: 'submit', class: 'button button--primary' }, 'Kaydet'))))]
}

const placesPart: Part = async redraw => {
  const [schools, shelves] = await Promise.all([api.books.schools(), api.books.shelves()])
  const editSchool = (id: number | null, value = '') => async (): Promise<void> => {
    const name = h('input', { type: 'text', value, required: true })
    if (await formDialog(id === null ? 'Okul ekle' : 'Okulun adı', [field('Okulun adı', name)], () => api.settings.saveSchool(id, name.value))) await redraw()
  }
  const cabinet = h('input', { type: 'text', required: true, placeholder: '3' })
  const count = number(5, 1, 50)
  return [
    section('Okullar', h('p', { class: 'muted' }, 'Her kitap bir okula aittir; listeler ve raporlar okula göre ayrılabilir.'), table([
      { title: 'Okul', cell: school => school.name }, { title: 'Kitap', cell: school => school.copies, number: true },
      {
        title: '', number: true, cell: school => h('div', { class: 'actions' }, button('Adını değiştir', editSchool(school.id, school.name), { kind: 'plain' }), school.copies === 0 && button('Sil', async () => {
          await api.settings.removeSchool(school.id)
          await redraw()
        }, { kind: 'plain' })),
      },
    ], schools), h('footer', { class: 'actions' }, button('Okul ekle', editSchool(null)))),
    section('Dolaplar ve raflar',
      h('form', {
        class: 'row row--end', onsubmit: guard(async () => {
          toast(`${await api.settings.addCabinet(cabinet.value, Number(count.value))} raf eklendi.`)
          await redraw()
        }),
      }, field('Dolap adı ya da numarası', cabinet), field('Raf sayısı', count), h('button', { type: 'submit', class: 'button button--primary' }, 'Dolabı ekle')),
      h('p', { class: 'muted' }, 'Var olan bir dolaba raf eklemek için aynı adı ve yeni toplam raf sayısını yazın.'),
      table<Shelf>([{ title: 'Yer', cell: shelf => shelf.label }, { title: 'Kitap', cell: shelf => shelf.copies, number: true }, {
        title: '', number: true, cell: shelf => shelf.copies === 0 && button('Sil', async () => {
          await api.settings.removeShelf(shelf.id)
          await redraw()
        }, { kind: 'plain' }),
      }], shelves, { empty: 'Henüz dolap yok.' })),
  ]
}

const usersPart: Part = async redraw => {
  const settings = app.state.settings!
  const [users, logins] = await Promise.all([api.settings.users(), api.settings.logins()])
  const required = h('input', { type: 'checkbox', checked: settings.loginRequired })
  const minutes = number(settings.lockMinutes, 0, 240)
  return [
    section('Kullanıcılar', table([
      { title: 'Adı', cell: user => h('strong', {}, user.name) }, { title: 'Yetkisi', cell: user => ROLES[user.role] }, { title: '', cell: user => !user.active && badge('Pasif') },
    ], users, {
      onrow: guard(async user => {
        if (!await editUser(user)) return
        await app.refresh()
        if (isAdmin()) await redraw()
      }),
    }), h('footer', { class: 'actions' }, button('Kullanıcı ekle', async () => {
      if (await editUser(null)) await redraw()
    }, { kind: 'primary' }))),
    section('Giriş ve kilit', h('form', { class: 'form', onsubmit: guard(() => save({ loginRequired: required.checked, lockMinutes: Number(minutes.value) })) },
      h('label', { class: 'check' }, required, 'Program açılınca giriş istensin'),
      h('p', { class: 'muted' }, 'Kapalıysa herkes ödünç ve iade yapabilir, kimin yaptığı kaydedilmez. Ayarlar yine yönetici girişi ister.'),
      field('Kaç dakika kullanılmazsa kilitlensin', minutes, '0 yazılırsa kilitlenmez.'),
      h('footer', { class: 'actions' }, h('button', { type: 'submit', class: 'button button--primary' }, 'Kaydet')))),
    section('Kurtarma kodu', h('p', {}, 'Kod kaybolduysa ya da başkası gördüyse yenisini alın; eskisi geçersiz olur.'), h('footer', { class: 'actions' }, button('Yeni kod al', async () => {
      if (await confirmDialog('Yeni kurtarma kodu', 'Eski kod geçersiz olacak. Devam edilsin mi?', 'Yeni kod al')) await showRecoveryCode(await api.settings.newRecoveryCode())
    }))),
    section('Giriş kayıtları', table([
      { title: 'Kullanıcı', cell: login => login.name }, { title: 'Giriş', cell: login => showMoment(login.loginAt) }, { title: 'Çıkış', cell: login => showMoment(login.logoutAt) },
    ], logins, { step: 20 })),
  ]
}

const backupPart: Part = async redraw => {
  const [state, files] = await Promise.all([api.backup.state(), api.backup.list()])
  app.backupChanged()
  const restore = (name: string | null, when = '') => async (): Promise<void> => {
    if (!await confirmDialog('Yedekten geri yükle', `${when ? `${when} yedeği` : 'Seçeceğiniz yedek'} şimdiki kayıtların yerine konacak. Şimdiki kayıtlar önce ayrıca yedeklenir. Sonra yeniden giriş yapmanız gerekir.`, 'Geri yükle', true)) return
    if (!await api.backup.restore(name)) return
    await app.refresh()
    toast('Yedek geri yüklendi.')
  }
  const tell = ({ secondProblem }: { secondProblem: string }): void => (secondProblem ? toast(secondProblem, 'error') : toast('Yedek alındı.'))
  return [
    section('Yedekleme', h('p', {}, 'Her gün ve program kapanırken kendiliğinden yedek alınır; son 30 günün yedeği saklanır.'),
      h('dl', { class: 'facts' }, h('dt', {}, 'Son yedek'), h('dd', {}, showMoment(state.last) || 'Henüz yok'),
        h('dt', {}, 'İkinci yer'), h('dd', {}, state.folder || 'Seçilmedi'),
        ...(state.folder ? [h('dt', {}, 'İkinci yerdeki son yedek'), h('dd', {}, showMoment(state.secondLast) || 'Henüz yok')] : [])),
      state.secondProblem ? h('p', { class: 'warning warning--bad' }, state.secondProblem) : '',
      !state.folder && h('p', { class: 'warning' }, 'Bilgisayar bozulursa yalnız ikinci yerdeki yedek kurtarır. USB bellek ya da ağ klasörü seçin.'),
      h('p', { class: 'muted' }, 'Yedeklerde öğrenci bilgileri vardır; USB belleği kilitli yerde saklayın.'),
      h('footer', { class: 'actions' }, state.folder && button('İkinci yeri kaldır', async () => {
        await api.backup.clearFolder()
        await redraw()
      }), button('İkinci yer seç', async () => {
        const result = await api.backup.chooseFolder()
        if (!result) return
        tell(result)
        await redraw()
      }), button('Şimdi yedekle', async () => {
        tell(await api.backup.now())
        await redraw()
      }, { kind: 'primary' }))),
    section('Geri yükleme', table([
      { title: 'Yedek', cell: file => showMoment(file.at) }, { title: '', cell: file => (file.kind === 'safety' ? badge('Değişiklik öncesi') : '') },
      { title: 'Boyut', number: true, cell: file => `${Math.max(1, Math.round(file.size / 1024)).toLocaleString('tr')} KB` },
      { title: '', number: true, cell: file => button('Geri yükle', restore(file.name, showMoment(file.at)), { kind: 'plain' }) },
    ], files, { empty: 'Yedek yok.', step: 10 }), h('footer', { class: 'actions' }, button('Dosyadan geri yükle…', restore(null)))),
  ]
}

const labelPart: Part = async () => {
  const settings = app.state.settings!
  const kind = select([...Object.entries(LABEL_SHEETS).map(([value, sheet]) => ({ value, label: sheet.name })), { value: 'custom', label: 'Özel ölçü' }], settings.labelSheet)
  const place = h('input', { type: 'checkbox', checked: settings.labelShelf })
  const names: [keyof LabelSheet, string][] = [['columns', 'Sütun'], ['rows', 'Satır'], ['width', 'Etiket genişliği (mm)'], ['height', 'Etiket yüksekliği (mm)'], ['left', 'Sol boşluk (mm)'], ['top', 'Üst boşluk (mm)'], ['gapX', 'Yan aralık (mm)'], ['gapY', 'Alt aralık (mm)']]
  const inputs = names.map(([key, label]) => ({ key, label, input: number(settings.labelCustom[key], 0, 297, key === 'columns' || key === 'rows' ? '1' : '0.1') }))
  const custom = h('div', { class: 'grid' }, inputs.map(({ label, input }) => field(label, input)))
  const fit = (): void => { custom.hidden = kind.value !== 'custom' }
  kind.addEventListener('change', fit)
  fit()
  return [section('Etiket kâğıdı', h('form', {
    class: 'form', onsubmit: guard(() => save({
      labelSheet: kind.value, labelShelf: place.checked,
      labelCustom: Object.fromEntries(inputs.map(({ key, input }) => [key, Number(input.value)])) as unknown as LabelSheet,
    })),
  }, field('A4 etiket kâğıdı', kind), custom, h('label', { class: 'check' }, place, 'Etikete dolap ve rafı da yaz (kitap taşınırsa etiket eskir)'), h('footer', { class: 'actions' }, h('button', { type: 'submit', class: 'button button--primary' }, 'Kaydet'))))]
}

const programPart: Part = async () => [
  ...(app.state.user ? [section('Parolam', passwordForm())] : []),
  section('Güncelleme', h('p', {}, 'İnternet varsa program açılırken yeni sürüme bakar ve sormadan kurmaz.'), h('footer', { class: 'actions' }, button('Şimdi denetle', () => askUpdate(true)))),
  section('Hakkında', aboutBox()),
]

const PARTS: Record<string, { title: string; admin: boolean; part: Part }> = {
  loans: { title: 'Ödünç', admin: true, part: loanPart },
  places: { title: 'Okullar ve raflar', admin: true, part: placesPart },
  users: { title: 'Kullanıcılar', admin: true, part: usersPart },
  backup: { title: 'Yedekleme', admin: true, part: backupPart },
  labels: { title: 'Etiket', admin: true, part: labelPart },
  program: { title: 'Program', admin: false, part: programPart },
}

export function settingsPage(wanted = ''): HTMLElement {
  const allowed = Object.entries(PARTS).filter(([, part]) => !part.admin || isAdmin())
  const [name, current] = allowed.find(([key]) => key === wanted) ?? allowed[0]!
  const box = h('div', { class: 'stack' })
  const draw = async (): Promise<void> => box.replaceChildren(...await current.part(draw))
  draw().catch(showError)
  return h('div', { class: 'page' }, heading('Ayarlar'), h('nav', { class: 'tabs', 'aria-label': 'Ayar bölümleri' }, allowed.map(([key, part]) => h('button', {
    type: 'button', class: key === name ? 'is-active' : '', 'aria-current': key === name ? 'page' : undefined, onclick: () => app.go('settings', key),
  }, part.title))),
  !isAdmin() && h('p', { class: 'muted' }, 'Öteki ayarlar için yönetici girişi gerekir.'), box)
}
