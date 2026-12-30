import { showDay } from '../../shared/dates'
import { api, type Member } from '../api'
import { badge, heading, isAdmin, MEMBER_TYPES } from '../app'
import { button, confirmDialog, field, fillSelect, formDialog, guard, h, later, openDialog, select, showError, table, toast } from '../ui/dom'
import { historyTable } from './history'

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

export async function openMember(id: number): Promise<void> {
  const box = h('div', {})
  await openDialog('Üye kartı', ({ close }) => {
    const draw = async (): Promise<void> => {
      const { member, copies, history, lateReturns, longestLate } = await api.members.get(id)
      const facts = [['Tür', MEMBER_TYPES[member.type]], ['Okul numarası', member.schoolNo], ['Sınıf', member.className], ['Görevi', member.duty], ['Telefon', member.phone], ['Açıklama', member.note],
        ['Gecikme', lateReturns > 0 ? `Son 1 yılda ${lateReturns} kez geç getirdi, en uzunu ${longestLate} gün.` : 'Son 1 yılda geç getirdiği kitap yok.']]
      box.replaceChildren(
        h('div', { class: 'card-title' }, h('h3', {}, member.name, ' ', !member.active && badge('Pasif')), h('div', { class: 'actions' },
          button('Düzenle', async () => {
            await editMember(member)
            await draw()
          }),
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
          { title: 'Kitap', cell: copy => copy.title }, { title: 'Barkod', cell: copy => copy.barcode }, { title: 'Okul', cell: copy => copy.school },
          { title: 'Son teslim', cell: copy => showDay(copy.loan!.dueOn) }, { title: '', cell: copy => copy.loan!.lateDays > 0 && badge(`${copy.loan!.lateDays} gün gecikti`, 'bad') },
        ], copies, { empty: 'Üzerinde kitap yok.' }),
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
  let view = await api.importing.open(type)
  if (!view) return
  await openDialog(type === 'student' ? 'Öğrenci listesini al' : 'Personel listesini al', ({ close }) => {
    const box = h('div', {})
    const draw = (current: ImportView): void => {
      const { plan, map } = current
      const names: [keyof typeof map, string][] = type === 'student' ? [['schoolNo', 'Okul no'], ['name', 'Ad'], ['surname', 'Soyad (ayrıysa)'], ['className', 'Sınıf']] : [['name', 'Ad'], ['surname', 'Soyad (ayrıysa)'], ['duty', 'Görev']]
      const columns = [{ value: -1, label: '—' }, ...current.columns.map((label, value) => ({ value, label }))]
      const controls = names.map(([key, label]) => {
        const control = select(columns, map[key] ?? -1)
        control.addEventListener('change', guard(async () => {
          view = await api.importing.remap({ ...map, [key]: Number(control.value) === -1 ? null : Number(control.value) })
          draw(view)
        }))
        return field(label, control)
      })
      const closeMissing = h('input', { type: 'checkbox', checked: plan.closeMissing })
      const part = (title: string, lines: string[]): HTMLElement | '' => (lines.length === 0 ? '' : h('details', {}, h('summary', {}, `${title}: ${lines.length}`), h('ul', {}, lines.map(line => h('li', {}, line)))))
      const line = (row: { schoolNo: string; name: string; className: string; duty: string }): string => [row.schoolNo, row.name, row.className, row.duty].filter(Boolean).join(' · ')
      const withBooks = plan.missing.filter(item => item.loans > 0)
      box.replaceChildren(
        h('details', { open: current.count === 0 }, h('summary', {}, 'Sütunlar'), h('div', { class: 'grid' }, controls), table(current.columns.map((title, index) => ({ title, cell: (row: string[]) => row[index] ?? '' })), current.sample)),
        current.count === 0 ? h('p', { class: 'warning warning--bad' }, 'Listede kişi bulunamadı. Sütunları yukarıdan seçin.') : h('p', {}, `Dosyada ${current.count} kişi okundu. Onaylayana kadar hiçbir kayıt değişmez.`),
        ...plan.problems.map(problem => h('p', { class: 'warning' }, problem)),
        part('Eklenecek', plan.add.map(line)),
        part('Güncellenecek', plan.update.map(item => `${item.before} → ${item.after}`)),
        part('Numarası başka öğrenciye geçmiş (eski üye pasife alınır, yenisi eklenir)', plan.reused.map(item => `${item.before} → ${line(item.row)}`)),
        h('p', { class: 'muted' }, `Değişmeyen: ${plan.same}`),
        plan.missing.length > 0 ? h('div', {},
          h('label', { class: 'check' }, closeMissing, `Listede olmayan ${plan.missing.length} öğrenciyi pasife al (mezun, nakil)`),
          !plan.closeMissing && h('p', { class: 'warning' }, 'Kayıtlı öğrencilerin çoğu bu listede yok. Liste okulun tamamı değilse işaretlemeyin.'),
          withBooks.length > 0 && h('p', { class: 'warning warning--bad' }, 'Listede olmayıp üzerinde kitap görünenler: ', withBooks.map(item => `${item.name} (${item.loans})`).join(', ')),
          part('Listede olmayanlar', plan.missing.map(item => [item.name, item.className].filter(Boolean).join(' · ')))) : '',
        h('footer', { class: 'actions' }, button('Vazgeç', close), button('Uygula', async () => {
          const result = await api.importing.apply(closeMissing.checked)
          toast(`${result.added} eklendi, ${result.updated} güncellendi, ${result.closed} pasife alındı.`)
          close()
        }, { kind: 'primary', disabled: current.count === 0 })))
    }
    draw(view!)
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
  let asked = 0
  const draw = async (): Promise<void> => {
    const mine = ++asked
    const rows = await api.members.list({ query: query.value, type: type.value as MemberType, className: className.value, active: active.value === '1' })
    if (mine !== asked) return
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
  return h('div', { class: 'page' }, heading('Üyeler', isAdmin() && button('Excel’den öğrenci al', take('student')), isAdmin() && button('Excel’den personel al', take('staff')), button('Yeni üye', async () => {
    if (await editMember(null)) await redraw()
  }, { kind: 'primary' })), h('div', { class: 'row' }, query, type, className, active, count), box)
}
