type Child = Node | string | number | null | undefined | false
type Props = Record<string, unknown>

/** Builds an element: `on…` are listeners, `class` and attributes as in HTML, other known properties are set. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (name.startsWith('on')) element.addEventListener(name.slice(2), value as EventListener)
    else if (name === 'value' || name === 'checked' || name === 'disabled') (element as unknown as Props)[name] = value
    else element.setAttribute(name, value === true ? '' : String(value))
  }
  element.append(...children.flat().filter(child => child !== null && child !== undefined && child !== false).map(child => (typeof child === 'number' ? String(child) : child as Node | string)))
  return element
}

export function toast(message: string, kind: 'ok' | 'error' = 'ok'): void {
  const element = h('div', { class: `toast toast--${kind}`, onclick: () => element.remove() }, message)
  const host = document.querySelector('#toasts')!
  // Open dialogs sit on the browser's top layer; the messages go into the last one so they stay visible.
  const dialog = [...document.querySelectorAll('dialog[open]')].at(-1)
  ;(dialog ?? document.body).append(host)
  host.append(element)
  while (host.children.length > 2) host.firstElementChild!.remove()
  setTimeout(() => element.remove(), kind === 'error' ? 8000 : 4000)
}

export const showError = (error: unknown): void => toast(error instanceof Error ? error.message : String(error), 'error')

/** Runs an action once at a time and shows what went wrong. */
export function guard<Values extends unknown[]>(work: (...values: Values) => unknown): (...values: Values) => Promise<void> {
  let running = false
  return async (...values) => {
    if (running) return
    running = true
    try {
      await work(...values)
    } catch (error) {
      showError(error)
    } finally {
      running = false
    }
  }
}

export function button(label: string, action: () => unknown, options: { kind?: 'primary' | 'danger' | 'plain'; title?: string; disabled?: boolean } = {}): HTMLButtonElement {
  return h('button', { type: 'button', class: `button button--${options.kind ?? 'normal'}`, title: options.title, disabled: options.disabled, onclick: guard(action) }, label)
}

export function field(label: string, control: HTMLElement, hint = ''): HTMLElement {
  return h('label', { class: 'field' }, h('span', { class: 'field__label' }, label), control, hint && h('span', { class: 'field__hint' }, hint))
}

type Choice = { value: string | number; label: string }

/** Replaces a select box's choices; the chosen value is set last, once every choice is in its place. */
export function fillSelect(element: HTMLSelectElement, options: Choice[], value: string | number | null): void {
  element.replaceChildren(...options.map(option => h('option', { value: String(option.value) }, option.label)))
  element.value = String(value ?? '')
  if (element.selectedIndex < 0) element.selectedIndex = 0
}

export function select(options: Choice[], value: string | number | null, props: Props = {}): HTMLSelectElement {
  const element = h('select', props)
  fillSelect(element, options, value)
  return element
}

export interface DialogControls { close: () => void; element: HTMLDialogElement }

/** A window over the page; Escape and × close it. Resolves when it is closed. */
export function openDialog(title: string, build: (controls: DialogControls) => (Node | false | null)[], options: { wide?: boolean; locked?: boolean } = {}): Promise<void> {
  return new Promise(resolve => {
    const element = h('dialog', { class: `dialog${options.wide ? ' dialog--wide' : ''}`, 'aria-label': title })
    const close = (): void => element.close()
    element.append(
      h('header', { class: 'dialog__header' }, h('h2', {}, title), !options.locked && h('button', { type: 'button', class: 'icon-button', title: 'Kapat', 'aria-label': 'Kapat', onclick: close }, '×')),
      h('div', { class: 'dialog__body' }, build({ close, element }).filter(Boolean) as Node[]),
    )
    if (options.locked) element.addEventListener('cancel', event => event.preventDefault())
    element.addEventListener('close', () => {
      document.body.append(document.querySelector('#toasts')!)
      element.remove()
      resolve()
    })
    document.body.append(element)
    element.showModal()
  })
}

export async function confirmDialog(title: string, message: string, yes: string, danger = false): Promise<boolean> {
  let answer = false
  await openDialog(title, ({ close }) => [
    h('p', { class: 'dialog__text' }, message),
    h('footer', { class: 'actions' }, button('Vazgeç', close), button(yes, () => {
      answer = true
      close()
    }, { kind: danger ? 'danger' : 'primary' })),
  ])
  return answer
}

/** A form in a window: `save` runs on Enter or the button; an error leaves the form open. Resolves true once saved. */
export async function formDialog(title: string, fields: Node[], save: () => Promise<unknown>, options: { yes?: string; wide?: boolean; extra?: Node[] } = {}): Promise<boolean> {
  let saved = false
  await openDialog(title, ({ close }) => [
    h('form', {
      class: 'form',
      onsubmit: guard(async () => {
        await save()
        saved = true
        close()
      }),
    }, ...fields, h('footer', { class: 'actions' }, ...(options.extra ?? []), button('Vazgeç', close), h('button', { type: 'submit', class: 'button button--primary' }, options.yes ?? 'Kaydet'))),
  ], { wide: options.wide })
  return saved
}
// Forms never load a page.
document.addEventListener('submit', event => event.preventDefault(), true)

export interface Column<Row> { title: string; cell: (row: Row) => Child | Child[]; number?: boolean }

/** A table that shows long lists in parts. */
export function table<Row>(columns: Column<Row>[], rows: Row[], options: { empty?: string; onrow?: (row: Row) => unknown; step?: number; mark?: (row: Row) => string } = {}): HTMLElement {
  if (rows.length === 0) return h('p', { class: 'empty' }, options.empty ?? 'Kayıt yok.')
  const step = options.step ?? 200
  const body = h('tbody')
  const more = button('', () => add(), { kind: 'plain' })
  let shown = 0
  const add = (): void => {
    const part = rows.slice(shown, shown + step)
    body.append(...part.map(row => {
      const open = options.onrow && ((): unknown => options.onrow!(row))
      return h('tr', {
        class: `${options.mark?.(row) ?? ''}${open ? ' is-clickable' : ''}`,
        tabindex: open ? 0 : undefined,
        onclick: open && ((event: Event) => {
          if (!(event.target as Element).closest('button, input, a')) open()
        }),
        onkeydown: open && ((event: KeyboardEvent) => {
          if (event.key === 'Enter' && event.target === event.currentTarget) open()
        }),
      }, columns.map(column => h('td', { class: column.number ? 'is-number' : undefined }, ...[column.cell(row)].flat())))
    }))
    shown += part.length
    more.hidden = shown >= rows.length
    more.textContent = `Daha fazla göster (${rows.length - shown} kayıt daha)`
  }
  add()
  return h('div', { class: 'table-box' }, h('table', {}, h('thead', {}, h('tr', {}, columns.map(column => h('th', { class: column.number ? 'is-number' : undefined }, column.title)))), body), more)
}

/** Waits until typing stops. */
export function later(work: () => unknown, delay = 200): () => void {
  let timer = 0
  return () => {
    clearTimeout(timer)
    timer = window.setTimeout(() => void work(), delay)
  }
}
