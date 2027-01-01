import { showDay } from '../../shared/dates'
import { api, type Copy, type Member, type Standing } from '../api'
import { app, badge, heading, listPage, MEMBER_TYPES, memberLine, originText } from '../app'
import { button, guard, h, later, showError, table, toast } from '../ui/dom'
import { coverBox } from '../ui/cover'
import { catchTyping, listenScanner } from '../ui/scan'
import { newBook, openBook, reserve } from './books'
import { editMember, openMember } from './members'

/** Without a new book for this long, the chosen member is let go, so the next person's book is not lent to them. */
const FORGET_AFTER = 90_000
/** A reader may send Enter twice; the second one must not press the button that just appeared. */
const SETTLE = 400

export function deskPage(): HTMLElement {
  let standing: Standing | null = null
  let forgetTimer = 0
  /** Only the newest scan may draw the card. */
  let turn = 0
  /** The book on the card that still looks for a member; a member barcode is read for it. */
  let pending: Copy | null = null

  const scan = h('input', { type: 'text', class: 'scan', placeholder: 'Kitabın barkodunu okutun ya da kitap adı yazıp Enter’a basın', 'aria-label': 'Kitap barkodu ya da adı', autocomplete: 'off' })
  const card = h('section', { class: 'card desk__card', 'aria-live': 'polite' })
  const memberBox = h('section', { class: 'card desk__member' })
  const todayBox = h('section', {})

  const idle = (): void => {
    pending = null
    card.replaceChildren(h('p', { class: 'desk__idle' }, 'Kitap okutulunca burada görünür. Raftaysa ödünç verilir, ödünçteyse iade alınır. Üye barkodu okutulursa üye seçilir.'))
  }

  const primary = (label: string, action: () => unknown): HTMLButtonElement => {
    const drawnAt = performance.now()
    return button(label, () => (performance.now() - drawnAt < SETTLE ? undefined : action()), { kind: 'primary' })
  }

  // ---- Üye ----

  const letGo = (): void => {
    clearTimeout(forgetTimer)
    standing = null
    drawMember()
  }
  const keep = (): void => {
    clearTimeout(forgetTimer)
    forgetTimer = window.setTimeout(() => {
      if (memberBox.isConnected && !document.querySelector('dialog[open]') && !card.querySelector('.desk__lend')) letGo()
    }, FORGET_AFTER)
  }
  const choose = async (memberId: number, copy?: Copy): Promise<void> => {
    standing = await api.desk.standing(memberId)
    keep()
    drawMember()
    if (copy) await show(copy)
    else scan.focus()
  }

  const warnings = (value: Standing): HTMLElement => {
    const late = value.copies.filter(copy => copy.loan!.lateDays > 0)
    const { maxLoans } = app.state.settings!
    return h('div', { class: 'warnings' },
      late.length > 0 && h('p', { class: 'warning warning--bad' }, `Üzerinde süresi geçmiş ${late.length} kitap var: `, late.map(copy => `${copy.title} (${copy.loan!.lateDays} gün)`).join(', ')),
      value.copies.length >= maxLoans && h('p', { class: 'warning' }, `Üzerinde ${value.copies.length} kitap var; sınır ${maxLoans}.`),
      value.lateReturns > 0 && h('p', { class: 'warning warning--info' }, `Son 1 yılda ${value.lateReturns} kez geç getirdi, en uzunu ${value.longestLate} gün.`),
      !value.member.active && h('p', { class: 'warning warning--bad' }, 'Bu üye pasif.'))
  }

  const drawMember = (): void => {
    memberBox.hidden = !standing
    if (!standing) return
    const { member, copies } = standing
    memberBox.replaceChildren(
      h('div', { class: 'desk__person' },
        h('div', {}, h('small', {}, 'Seçili üye'), h('strong', {}, memberLine(member)), h('span', { class: 'muted' }, [MEMBER_TYPES[member.type], member.schoolNo].filter(Boolean).join(' · '))),
        h('div', { class: 'actions' }, button('Kartı', () => openMember(member.id)), button('Bırak', () => {
          letGo()
          idle()
          scan.focus()
        }))),
      warnings(standing),
      copies.length > 0 ? h('p', { class: 'muted' }, 'Üzerindekiler: ', copies.map(copy => `${copy.title} (${showDay(copy.loan!.dueOn)})`).join(', ')) : '')
  }

  const picker = (copy: Copy): HTMLElement => {
    const input = h('input', { type: 'text', placeholder: 'Okul numarası ya da ad soyad', 'aria-label': 'Üye', autocomplete: 'off' })
    const list = h('div', { class: 'picker', role: 'listbox' })
    let found: Member[] = []
    let at = 0
    const newMember = guard(async () => {
      const id = await editMember(null, /\d/.test(input.value) ? { type: 'guest' } : { type: 'guest', name: input.value })
      if (id) await choose(id, copy)
    })
    const draw = (): void => list.replaceChildren(
      ...found.map((member, index) => h('button', { type: 'button', role: 'option', 'aria-selected': String(index === at), class: index === at ? 'is-active' : '', onclick: guard(() => choose(member.id, copy)) },
        h('strong', {}, memberLine(member)), h('span', { class: 'muted' }, [MEMBER_TYPES[member.type], member.schoolNo].filter(Boolean).join(' · ')),
        member.late > 0 ? badge('Geciken kitabı var', 'bad') : member.loans > 0 && badge(`${member.loans} kitap`))),
      input.value.trim() && found.length === 0 ? h('p', { class: 'muted' }, 'Üye bulunamadı.') : '')
    let asked = 0
    const search = async (): Promise<void> => {
      const mine = ++asked
      const result = await api.desk.pick(input.value)
      if (mine !== asked) return
      found = result
      at = 0
      draw()
    }
    input.addEventListener('input', later(() => search().catch(showError), 120))
    input.addEventListener('keydown', event => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      at = Math.max(0, Math.min(found.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))
      draw()
    })
    listenScanner(input, (code, fast) => {
      // Another book was read while the member box had the focus.
      if (fast && code.length >= 5) {
        input.value = ''
        void look(code)
        return
      }
      void guard(async () => {
        await search()
        const member = found[at]
        // Enter takes the marked member only when it is certain: the number itself, or the only one found.
        if (member && (member.schoolNo === code || found.length === 1 || at > 0)) await choose(member.id, copy)
      })()
    })
    queueMicrotask(() => input.focus())
    return h('div', { class: 'desk__picker' }, h('div', { class: 'row' }, input, button('Yeni üye', newMember)), list)
  }

  // ---- Kitap ----

  const bookHead = (copy: Copy): HTMLElement => h('div', { class: 'desk__book' }, coverBox({ id: copy.bookId, title: copy.title, dewey: copy.dewey }), h('div', {},
    h('h2', {}, copy.title), h('p', {}, [copy.author, originText(copy)].filter(Boolean).join(' · ')),
    h('p', { class: 'muted' }, `Barkod ${copy.barcode}`, copy.place && ` · Yeri: ${copy.place}`),
  ))

  const names = (rows: { member: string; className: string; since: string }[]): string => rows.map(row => `${memberLine({ name: row.member, className: row.className })} (${showDay(row.since)})`).join(', ')

  const show = async (copy: Copy): Promise<void> => {
    const waiting = await api.desk.waiting(copy.bookId)
    pending = null
    const tools = (...buttons: (Node | false)[]): HTMLElement => h('div', { class: 'actions' }, button('Kitap kartı', async () => {
      await openBook(copy.bookId)
      await reload(copy.id)
    }), ...buttons)
    if (copy.status !== 'active') {
      card.replaceChildren(bookHead(copy), h('p', { class: 'warning warning--bad' }, copy.status === 'lost' ? 'Bu kitap kayıp olarak işaretli.' : copy.origin ? `Bu kitap geldiği yere geri gönderilmiş görünüyor (${copy.origin}).` : 'Bu kitap kütüphaneden ayrılmış olarak işaretli.'),
        tools(primary('Yeniden rafta say', async () => {
          await api.books.setStatus(copy.id, 'active')
          await reload(copy.id)
        })))
      card.querySelector<HTMLElement>('.button--primary')!.focus()
      return
    }
    if (copy.loan) {
      const { loan } = copy
      const back = primary('İade al', async () => {
        const returned = await api.desk.giveBack(copy.id)
        toast(`İade alındı: ${copy.title}`)
        letGo()
        await drawToday()
        const next = waiting.find(row => row.memberId !== loan.memberId)
        card.replaceChildren(h('p', { class: 'done' }, '✓ İade alındı'), bookHead(returned),
          next ? h('p', { class: 'warning' }, `Rafa koymayın, bu kitabı bekleyen var: ${names(waiting)}`) : h('p', { class: 'desk__place' }, copy.place ? `Yeri: ${copy.place}` : 'Yeri kayıtlı değil.'),
          next ? h('div', { class: 'actions' }, button(`${next.member} için ödünç ver`, async () => choose(next.memberId, await api.desk.copy(copy.id)))) : '')
        scan.focus()
      })
      card.replaceChildren(bookHead(copy),
        h('p', { class: loan.lateDays > 0 ? 'warning warning--bad' : 'warning warning--info' }, h('strong', {}, memberLine({ name: loan.member, className: loan.className })),
          ` üzerinde. Veriliş ${showDay(loan.loanedAt)}, son teslim ${showDay(loan.dueOn)}`, loan.extended && ' (uzatıldı)', loan.lateDays > 0 ? `; ${loan.lateDays} gün gecikti.` : '.'),
        waiting.length > 0 ? h('p', { class: 'warning' }, `Bekleyenler: ${names(waiting)}`) : '',
        tools(button('Ayırt', async () => {
          await reserve(copy.bookId)
          await reload(copy.id)
        }), app.state.settings!.extendDays > 0 && !loan.extended && button('Süreyi uzat', async () => {
          const extended = await api.desk.extend(copy.id)
          toast(`Süre uzatıldı. Yeni son teslim: ${showDay(extended.loan!.dueOn)}`)
          await Promise.all([show(extended), drawToday()])
        }), back))
      back.focus()
      return
    }
    pending = copy
    const others = waiting.length > 0 && !waiting.some(row => row.memberId === standing?.member.id) ? h('p', { class: 'warning' }, `Bu kitabı bekleyen var: ${names(waiting)}`) : ''
    if (!standing) {
      card.replaceChildren(bookHead(copy), others, h('p', {}, 'Kitap rafta. Kime verilecek?'), picker(copy), tools())
      return
    }
    const { member } = standing
    const due = await api.desk.dueOn()
    const lend = primary('Ödünç ver', async () => {
      await api.desk.lend(copy.id, member.id)
      toast(`Ödünç verildi: ${copy.title} → ${member.name}`)
      idle()
      await Promise.all([choose(member.id), drawToday()])
    })
    card.replaceChildren(bookHead(copy),
      h('p', { class: 'desk__lend' }, h('strong', {}, memberLine(member)), ' alacak. Son teslim ', h('strong', {}, showDay(due))), others,
      tools(button('Başka üye', async () => {
        letGo()
        await show(copy)
      }), lend))
    lend.focus()
  }

  const reload = async (copyId: number): Promise<void> => {
    // The copy may have been deleted on its card.
    const copy = await api.desk.copy(copyId).catch(() => null)
    if (copy) await show(copy)
    else idle()
  }

  const look = guard(async (code: string) => {
    const mine = ++turn
    scan.value = ''
    const { by, copies } = await api.desk.find(code)
    if (mine !== turn) return
    if (by === 'none') {
      const member = await api.desk.memberByCode(code)
      if (member) {
        const copy = pending
        if (!copy) idle()
        return choose(member.id, copy ?? undefined)
      }
    }
    pending = null
    keep()
    if (copies.length === 1 && by !== 'text') return show(copies[0]!)
    if (copies.length > 0) {
      const why = by === 'barcode' ? 'Bu barkod birden çok kitapta var. Hangisi?' : by === 'isbn' ? 'Arka kapaktaki ISBN okundu. Hangi kopya? (Etiketindeki numaraya bakın.)' : `“${code}” için bulunanlar`
      card.replaceChildren(h('p', {}, why), h('div', { class: 'choices' }, copies.map(copy => h('button', { type: 'button', onclick: guard(() => show(copy)) },
        h('strong', {}, copy.title), h('span', {}, [copy.author, originText(copy)].filter(Boolean).join(' · ')),
        h('span', { class: 'muted' }, [copy.barcode, copy.place, copy.loan ? `${copy.loan.member} üzerinde` : ''].filter(Boolean).join(' · '))))))
      card.querySelector<HTMLElement>('.choices button')!.focus()
      return
    }
    card.replaceChildren(h('p', { class: 'warning' }, `“${code}” kayıtlı değil.`), h('div', { class: 'actions' }, button('Yeni kitap ekle', async () => {
      const copyId = await newBook(/\d/.test(code) ? { barcode: code } : { title: code })
      if (copyId) await reload(copyId)
    })))
    scan.focus()
  })
  listenScanner(scan, code => void look(code))
  catchTyping(scan)

  // ---- Bugünkü işlemler ----

  const drawToday = async (): Promise<void> => {
    const rows = await api.desk.today()
    const count = (kind: string): number => rows.filter(row => row.kind === kind).length
    todayBox.replaceChildren(h('h2', {}, 'Bugünkü işlemler ', h('small', { class: 'muted' }, `${count('loan')} ödünç, ${count('return')} iade`)), table([
      { title: 'Saat', cell: row => row.at.slice(11, 16) },
      { title: 'İşlem', cell: row => ({ loan: badge('Ödünç', 'warn'), return: badge('İade', 'ok'), lost: badge('Kayıp', 'bad'), extend: badge('Uzatma') })[row.kind] },
      { title: 'Kitap', cell: row => row.title },
      { title: 'Üye', cell: row => memberLine({ name: row.member, className: row.className }) },
      { title: 'Görevli', cell: row => row.by ?? '' },
      {
        title: '', number: true, cell: row => row.undoable && button('Geri al', async () => {
          await api.desk.undo(row.loanId, row.kind)
          toast('İşlem geri alındı.')
          letGo()
          idle()
          await drawToday()
          scan.focus()
        }, { kind: 'plain' }),
      },
    ], rows, { empty: 'Bugün işlem yapılmadı.', step: 50 }))
  }

  idle()
  drawMember()
  drawToday().catch(showError)
  queueMicrotask(() => scan.focus())
  return listPage(heading('Ödünç / İade'), scan, memberBox, card, todayBox)
}
