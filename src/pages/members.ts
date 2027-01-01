import { showDay } from '../../shared/dates'
import { api, type Member } from '../api'
import { app, badge, heading, isAdmin, listPage, MEMBER_TYPES, memberLine } from '../app'
import { button, confirmDialog, field, fillSelect, formDialog, guard, h, later, openDialog, select, showError, table, toast } from '../ui/dom'
import { historyTable } from './history'
import { openMemberCodes } from '../ui/labels'
import { chooseList, columnPicker, foldedList } from '../ui/listfile'

type MemberType = keyof typeof MEMBER_TYPES
const TYPE_OPTIONS = Object.entries(MEMBER_TYPES).map(([value, label]) => ({ value: value as MemberType, label }))

/** The member form; gives the member's id once saved, or null. */
export async function editMember(member: Member | null, start: Partial<Member> = {}): Promise<number | null> {
  const from = member ?? start
  const classes = await api.members.classes()
  const text = (name: 'name' | 'schoolNo' | 'className' | 'duty' | 'phone', props = {}): HTMLInputElement => h('input', { type: 'text', value: from[name] ?? '', autocomplete: 'off', ...props })
  const type = select(TYPE_OPTIONS, from.type ?? 'student')
  const name = text('name', { required: true })
  const schoolNo = text('schoolNo', { inputmode: 'numeric' })
  const className = text('className', { list: 'classes', placeholder: '9/A' })
  const duty = text('duty')
  const phone = text('phone', { inputmode: 'tel' })
  const note = h('textarea', { rows: 2 }, from.note ?? '')
  const student = h('div', { class: 'grid' }, field('Okul numarası', schoolNo), field('Sınıf', className))
  const staff = field('Görevi', duty)
  const noteField = field('Açıklama', note, 'Örneğin kimin velisi olduğu ya da hangi okuldan geldiği.')
  const fit = (): void => {
    student.hidden = type.value !== 'student'
    staff.hidden = type.value !== 'staff'
  }
  type.addEventListener('change', fit)
  fit()
  let id: number | null = null
  queueMicrotask(() => name.focus())
  const saved = await formDialog(member ? 'Üyeyi düzenle' : 'Yeni üye', [field('Tür', type), field('Ad soyad', name), student, staff, field('Telefon', phone), noteField, h('datalist', { id: 'classes' }, classes.map(value => h('option', { value })))], async () => {
    const input = { type: type.value as MemberType, name: name.value, schoolNo: schoolNo.value, className: className.value, duty: duty.value, phone: phone.value, note: note.value }
    if (member) await api.members.update(member.id, input)
    id = member?.id ?? await api.members.create(input)
  })
  if (saved) toast('Üye kaydedildi.')
  return saved ? id : null
}

/** Asks for one member, by name, school number or barcode; null when closed without one. */
export async function pickMember(title: string): Promise<number | null> {
  let picked: number | null = null
  await openDialog(title, ({ close }) => {
    const input = h('input', { type: 'text', placeholder: 'Okul numarası, ad soyad ya da üye barkodu', 'aria-label': 'Üye ara', autocomplete: 'off' })
    const list = h('div', { class: 'picker' })
    let asked = 0
    const search = async (): Promise<Member[]> => {
      const mine = ++asked
      const found = await api.desk.pick(input.value)
      if (mine === asked) {
        list.replaceChildren(...found.map(member => h('button', {
          type: 'button', onclick: () => {
            picked = member.id
            close()
          },
        }, h('strong', {}, memberLine(member)), h('span', { class: 'muted' }, [MEMBER_TYPES[member.type], member.schoolNo].filter(Boolean).join(' · ')))), input.value.trim() && found.length === 0 ? h('p', { class: 'muted' }, 'Üye bulunamadı.') : '')
      }
      return found
    }
    input.addEventListener('input', later(() => void search().catch(showError), 120))
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      void guard(async () => {
        const found = await search()
        // Enter takes only a certain one: the number itself, or the only one found.
        if (found[0] && (found.length === 1 || found[0].schoolNo === input.value.trim())) {
          picked = found[0].id
          close()
        }
      })()
    })
    queueMicrotask(() => input.focus())
    return [input, list]
  })
  return picked
}

export async function openMember(id: number): Promise<void> {
  const box = h('div', {})
  await openDialog('Üye kartı', ({ close }) => {
    const draw = async (): Promise<void> => {
      const [{ member, copies, history, lateReturns, longestLate }, waiting] = await Promise.all([api.members.get(id), api.desk.waitingOf(id)])
      const facts = [['Tür', MEMBER_TYPES[member.type]], ['Okul numarası', member.schoolNo], ['Sınıf', member.className], ['Görevi', member.duty], ['Telefon', member.phone], ['Açıklama', member.note],
        ['Gecikme', lateReturns > 0 ? `Son 1 yılda ${lateReturns} kez geç getirdi, en uzunu ${longestLate} gün.` : 'Son 1 yılda geç getirdiği kitap yok.']]
      box.replaceChildren(
        h('div', { class: 'card-title' }, h('h3', {}, member.name, ' ', !member.active && badge('Pasif')), h('div', { class: 'actions' },
          button('Düzenle', async () => {
            await editMember(member)
            await draw()
          }),
          button('Barkod bas', () => openMemberCodes([member])),
          button(member.active ? 'Pasife al' : 'Etkinleştir', async () => {
            if (member.active && !await confirmDialog('Pasife al', copies.length > 0 ? `Dikkat: üyenin üzerinde ${copies.length} kitap var. Yine de pasife alınsın mı?` : 'Üye listede görünmez ve kitap alamaz; geçmişi kalır.', 'Pasife al')) return
            await api.members.setActive(member.id, !member.active)
            await draw()
          }),
          history.length === 0 && button('Sil', async () => {
            if (!await confirmDialog('Üyeyi sil', `${member.name} silinsin mi? Bu işlem geri alınamaz.`, 'Sil', true)) return
            await api.members.remove(member.id)
            close()
          }, { kind: 'danger' }))),
        h('dl', { class: 'facts' }, facts.filter(([, value]) => value).flatMap(([name, value]) => [h('dt', {}, name!), h('dd', {}, value!)])),
        h('h3', {}, `Üzerindeki kitaplar (${copies.length})`),
        table([
          { title: 'Kitap', cell: copy => copy.title }, { title: 'Barkod', cell: copy => copy.barcode },
          { title: 'Son teslim', cell: copy => showDay(copy.loan!.dueOn) }, { title: '', cell: copy => [copy.loan!.lateDays > 0 && badge(`${copy.loan!.lateDays} gün gecikti`, 'bad'), copy.loan!.extended && badge('Uzatıldı')] },
          {
            title: '', number: true, cell: copy => app.state.settings!.extendDays > 0 && !copy.loan!.extended && button('Süreyi uzat', async () => {
              const extended = await api.desk.extend(copy.id)
              toast(`Yeni son teslim: ${showDay(extended.loan!.dueOn)}`)
              await draw()
            }, { kind: 'plain' }),
          },
        ], copies, { empty: 'Üzerinde kitap yok.' }),
        ...(waiting.length === 0 ? [] : [h('h3', {}, `Ayırttığı kitaplar (${waiting.length})`), table([
          { title: 'Kitap', cell: row => row.title }, { title: 'Ayırtma günü', cell: row => showDay(row.since) },
          {
            title: '', number: true, cell: row => button('Ayırtmayı kaldır', async () => {
              await api.desk.cancelWaiting(row.id)
              await draw()
            }, { kind: 'plain' }),
          },
        ], waiting)]),
        h('h3', {}, 'Ödünç geçmişi'), historyTable(history, 'member'))
    }
    draw().catch(error => {
      showError(error)
      close()
    })
    return [box]
  }, { wide: true })
}

// ---- Excel'den alma ----

type ImportView = NonNullable<Awaited<ReturnType<typeof api.importing.open>>>

async function importList(type: 'student' | 'staff'): Promise<void> {
  const title = type === 'student' ? 'Öğrenci listesini al' : 'Personel listesini al'
  const view = await chooseList(title, type === 'student' ? 'Öğrenci listenizi seçin; e-Okul’dan alınan sınıf listeleri de olur.' : 'Personel listenizi seçin.', () => api.importing.open(type), () => api.importing.template(type))
  if (!view) return
  await openDialog(title, ({ close }) => {
    const box = h('div', {})
    const draw = (current: ImportView): void => {
      const { plan } = current
      const names: [keyof ImportView['map'], string][] = type === 'student' ? [['schoolNo', 'Okul no'], ['name', 'Ad'], ['surname', 'Soyad (ayrıysa)'], ['className', 'Sınıf']] : [['name', 'Ad'], ['surname', 'Soyad (ayrıysa)'], ['duty', 'Görev']]
      const closeMissing = h('input', { type: 'checkbox', checked: plan.closeMissing })
      const line = (row: { schoolNo: string; name: string; className: string; duty: string }): string => [row.schoolNo, row.name, row.className, row.duty].filter(Boolean).join(' · ')
      const withBooks = plan.missing.filter(item => item.loans > 0)
      box.replaceChildren(
        columnPicker(names, current, async map => draw(await api.importing.remap(map))),
        current.count === 0 ? h('p', { class: 'warning warning--bad' }, 'Listede kişi bulunamadı. Sütunları yukarıdan seçin.') : h('p', {}, `Dosyada ${current.count} kişi okundu. Onaylayana kadar hiçbir kayıt değişmez.`),
        ...plan.problems.map(problem => h('p', { class: 'warning' }, problem)),
        foldedList('Eklenecek', plan.add.map(line)),
        foldedList('Güncellenecek', plan.update.map(item => `${item.before} → ${item.after}`)),
        foldedList('Numarası başka öğrenciye geçmiş (eski üye pasife alınır, yenisi eklenir)', plan.reused.map(item => `${item.before} → ${line(item.row)}`)),
        h('p', { class: 'muted' }, `Değişmeyen: ${plan.same}`),
        plan.missing.length > 0 ? h('div', {},
          h('label', { class: 'check' }, closeMissing, `Listede olmayan ${plan.missing.length} öğrenciyi pasife al (mezun, nakil)`),
          !plan.closeMissing && h('p', { class: 'warning' }, 'Kayıtlı öğrencilerin çoğu bu listede yok. Liste okulun tamamı değilse işaretlemeyin.'),
          withBooks.length > 0 && h('p', { class: 'warning warning--bad' }, 'Listede olmayıp üzerinde kitap görünenler: ', withBooks.map(item => `${item.name} (${item.loans})`).join(', ')),
          foldedList('Listede olmayanlar', plan.missing.map(item => [item.name, item.className].filter(Boolean).join(' · ')))) : '',
        h('footer', { class: 'actions' }, button('Vazgeç', close), button('Uygula', async () => {
          const result = await api.importing.apply(closeMissing.checked)
          toast(`${result.added} eklendi, ${result.updated} güncellendi, ${result.closed} pasife alındı.`)
          close()
        }, { kind: 'primary', disabled: current.count === 0 })))
    }
    draw(view)
    return [box]
  }, { wide: true })
}

export function membersPage(): HTMLElement {
  const query = h('input', { type: 'search', placeholder: 'Ad soyad, okul numarası ya da telefon', 'aria-label': 'Üye ara' })
  const type = select([{ value: '', label: 'Bütün türler' }, ...TYPE_OPTIONS], '', { 'aria-label': 'Tür' })
  const active = select([{ value: 1, label: 'Etkin' }, { value: 0, label: 'Pasif' }], 1, { 'aria-label': 'Etkinlik' })
  const className = h('select', { 'aria-label': 'Sınıf' })
  const count = h('span', { class: 'muted' })
  const box = h('section', {})
  const fillClasses = async (): Promise<void> => {
    const chosen = className.value
    fillSelect(className, [{ value: '', label: 'Bütün sınıflar' }, ...(await api.members.classes()).map(value => ({ value, label: value }))], chosen)
  }
  let shown: Member[] = []
  let asked = 0
  const draw = async (): Promise<void> => {
    const mine = ++asked
    const rows = await api.members.list({ query: query.value, type: type.value as MemberType, className: className.value, active: active.value === '1' })
    if (mine !== asked) return
    shown = rows
    count.textContent = `${rows.length} üye`
    box.replaceChildren(table<Member>([
      { title: 'Ad soyad', cell: member => h('strong', {}, member.name) },
      { title: 'Tür', cell: member => MEMBER_TYPES[member.type] },
      { title: 'Okul no', cell: member => member.schoolNo },
      { title: 'Sınıf / görev', cell: member => member.className || member.duty },
      { title: 'Üzerindeki', cell: member => [member.loans > 0 && `${member.loans} kitap `, member.late > 0 && badge('Geciken var', 'bad')] },
    ], rows, {
      empty: 'Üye yok.',
      onrow: guard(async member => {
        await openMember(member.id)
        await draw()
      }),
    }))
  }
  for (const control of [type, active, className]) control.addEventListener('change', () => draw().catch(showError))
  query.addEventListener('input', later(() => draw().catch(showError)))
  const redraw = async (): Promise<void> => {
    await fillClasses()
    await draw()
  }
  redraw().catch(showError)
  queueMicrotask(() => query.focus())
  const take = (kind: 'student' | 'staff') => async (): Promise<void> => {
    if (!isAdmin()) throw new Error('Excel’den alma için yönetici girişi gerekir.')
    await importList(kind)
    await redraw()
  }
  return listPage(heading('Üyeler', isAdmin() && button('Excel’den öğrenci al', take('student')), isAdmin() && button('Excel’den personel al', take('staff')), button('Barkod bas', () => openMemberCodes(shown), { title: 'Listede görünen üyelerin barkodları' }), button('Yeni üye', async () => {
    if (await editMember(null)) await redraw()
  }, { kind: 'primary' })), h('div', { class: 'row' }, query, type, className, active, count), box)
}
