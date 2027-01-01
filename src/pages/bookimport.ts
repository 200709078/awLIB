import { api } from '../api'
import { button, confirmDialog, field, guard, h, openDialog, toast } from '../ui/dom'
import { chooseList, columnPicker, foldedList } from '../ui/listfile'

type View = NonNullable<Awaited<ReturnType<typeof api.bookList.open>>>

const NAMES: [keyof View['map'], string][] = [
  ['title', 'Kitap adı'], ['author', 'Yazar'], ['barcode', 'Barkod'], ['isbn', 'ISBN'], ['publisher', 'Yayınevi'], ['year', 'Basım yılı'], ['dewey', 'Dewey'],
  ['cabinet', 'Dolap'], ['shelf', 'Raf'], ['copies', 'Adet'], ['origin', 'Nereden geldi'], ['inventory', 'Demirbaş no'], ['note', 'Not'],
]

/** Excel'den kitap al. Resolves true once books were added. */
export async function importBooks(): Promise<boolean> {
  const first = await chooseList('Excel’den kitap al', 'Kitap listenizi seçin. Önce ne olacağı gösterilir; siz onaylamadan hiçbir kitap kaydedilmez.', api.bookList.open, api.bookList.template)
  if (!first) return false
  let done = false
  await openDialog('Kitap listesini al', ({ close }) => {
    const box = h('div', {})
    const draw = (current: View): void => {
      const { plan } = current
      const origin = h('input', { type: 'text', value: current.origin, autocomplete: 'off', placeholder: 'Kitaplar bizimse boş bırakın' })
      origin.addEventListener('change', guard(async () => draw(await api.bookList.setOrigin(origin.value))))
      const shelves = h('input', { type: 'checkbox', checked: true })
      box.replaceChildren(
        columnPicker(NAMES, current, async map => draw(await api.bookList.remap(map))),
        current.count === 0
          ? h('p', { class: 'warning warning--bad' }, 'Listede kitap bulunamadı. Sütunları yukarıdan seçin.')
          : h('p', {}, `Dosyada ${current.count} satır okundu: ${plan.add.length} yeni kitap, toplam ${plan.copies} kopya. Aynı ad ve yazar tek kitabın kopyaları sayılır.`),
        field('Nereden geldi (listede yazmayanlar için)', origin),
        ...[
          plan.already > 0 && `${plan.already} satır programda zaten kayıtlı, yeniden eklenmez.`,
          plan.unnumbered > 0 && `${plan.unnumbered} kopyanın barkodu yok, numarasını program verir.`,
          plan.placed < plan.copies && `${plan.copies - plan.placed} kopyanın yeri belli değil. Sonra “Toplu kayıt” ile rafına okutabilirsiniz.`,
        ].filter(Boolean).map(text => h('p', { class: 'muted' }, text as string)),
        plan.newShelves.length > 0 ? h('div', {},
          h('label', { class: 'check' }, shelves, `Programda olmayan ${plan.newShelves.length} rafı aç (işaretlenmezse bu kitapların yeri boş kalır)`),
          foldedList('Açılacak raflar', plan.newShelves, plan.newShelves.length <= 10)) : '',
        foldedList('Eklenecek kitaplar', plan.add),
        foldedList('Programda olan kitaba eklenecek kopyalar', plan.extend),
        foldedList('Dikkat: alınır ama bir bilgisi boş kalır', plan.warnings),
        plan.problems.length > 0 ? h('div', { class: 'warning warning--bad' },
          foldedList('Alınmayacak satırlar', plan.problems, plan.problems.length <= 10),
          button('Bu satırları Excel’e kaydet', async () => {
            if (await api.bookList.saveProblems()) toast('Kaydedildi. Düzelttikten sonra o dosyayı da buradan alabilirsiniz.')
          })) : '',
        h('footer', { class: 'actions' }, button('Vazgeç', close), button('Uygula', async () => {
          if (!await confirmDialog('Kitaplar kaydedilsin mi?', `${plan.add.length} yeni kitap ve toplam ${plan.copies} kopya kaydedilecek. Önce yedek alınır.`, 'Kaydet')) return
          const result = await api.bookList.apply(shelves.checked)
          done = true
          close()
          toast(`${result.books} kitap, ${result.copies} kopya kaydedildi.${result.shelves > 0 ? ` ${result.shelves} raf açıldı.` : ''}`)
        }, { kind: 'primary', disabled: plan.copies === 0 })))
    }
    draw(first)
    return [box]
  }, { wide: true })
  return done
}
