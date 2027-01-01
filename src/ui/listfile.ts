import { button, h, openDialog, select, field, guard, table, toast } from './dom'

/** The first step of taking an Excel list: choose the file, or save the empty template. Gives what was read, or null. */
export async function chooseList<View>(title: string, about: string, open: () => Promise<View | null>, template: () => Promise<boolean>): Promise<View | null> {
  let view: View | null = null
  await openDialog(title, ({ close }) => [
    h('p', { class: 'dialog__text' }, about),
    h('p', { class: 'muted' }, 'Şablon, başlıkları hazır boş bir Excel dosyasıdır. Elinizdeki listeyi ona göre düzenleyebilir ya da olduğu gibi seçip sütunlarını sonraki ekranda gösterebilirsiniz.'),
    h('footer', { class: 'actions' }, button('Boş şablonu kaydet', async () => {
      if (await template()) toast('Şablon kaydedildi.')
    }), button('Dosya seç', async () => {
      view = await open()
      if (view) close()
    }, { kind: 'primary' })),
  ])
  return view
}

/** The boxes that say which column holds what, over the first rows of the file. */
export function columnPicker<Map extends object>(names: [keyof Map & string, string][], current: { columns: string[]; sample: string[][]; map: Map; count: number }, change: (map: Map) => Promise<unknown>): HTMLElement {
  const columns = [{ value: -1, label: '—' }, ...current.columns.map((label, value) => ({ value, label }))]
  const controls = names.map(([key, label]) => {
    const control = select(columns, (current.map[key] as number | null) ?? -1)
    control.addEventListener('change', guard(() => change({ ...current.map, [key]: Number(control.value) === -1 ? null : Number(control.value) })))
    return field(label, control)
  })
  return h('details', { open: current.count === 0 }, h('summary', {}, 'Sütunlar'), h('div', { class: 'grid' }, controls),
    table(current.columns.map((title, index) => ({ title, cell: (row: string[]) => row[index] ?? '' })), current.sample))
}

/** A folded list with its count; long ones show their beginning. */
export function foldedList(title: string, lines: string[], open = false): HTMLElement | '' {
  const most = 500
  if (lines.length === 0) return ''
  return h('details', { open }, h('summary', {}, `${title}: ${lines.length}`), h('ul', {}, lines.slice(0, most).map(line => h('li', {}, line)), lines.length > most ? [h('li', { class: 'muted' }, `… ${lines.length - most} satır daha`)] : []))
}
