import { deweyLabel, deweyNumber, findSubjects, type Subject } from '../../shared/dewey'
import { h } from './dom'

/** A box for a Dewey number: typing a number or a subject lists the matches; any other number may be typed. */
export function deweyBox(value: string, label = 'Dewey'): { element: HTMLElement; read: () => string } {
  const input = h('input', { type: 'text', value: deweyLabel(value), autocomplete: 'off', placeholder: 'Numara ya da konu (813, roman…)', 'aria-label': label })
  const list = h('div', { class: 'combo__list', role: 'listbox', hidden: true })
  let found: Subject[] = []
  let at = 0
  const close = (): void => { list.hidden = true }
  const pick = (subject: Subject): void => {
    input.value = deweyLabel(subject.no)
    close()
  }
  const draw = (): void => {
    list.replaceChildren(...found.map((subject, index) => h('button', {
      type: 'button', role: 'option', tabindex: -1, 'aria-selected': String(index === at), class: index === at ? 'is-active' : '',
      // Before the box loses the focus.
      onmousedown: (event: Event) => {
        event.preventDefault()
        pick(subject)
      },
    }, h('strong', {}, subject.no), ` ${subject.name}`)))
    list.hidden = found.length === 0
    list.children[at]?.scrollIntoView({ block: 'nearest' })
  }
  const search = (): void => {
    at = 0
    found = findSubjects(input.value)
    draw()
  }
  input.addEventListener('input', search)
  input.addEventListener('focus', () => input.select())
  input.addEventListener('blur', close)
  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (list.hidden) return search()
      at = Math.max(0, Math.min(found.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))
      draw()
    } else if (event.key === 'Enter' && !list.hidden) {
      event.preventDefault()
      pick(found[at]!)
    } else if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  })
  return {
    element: h('div', { class: 'combo' }, input, list),
    // What is not a number goes on as it is; saving explains how it is written.
    read: () => deweyNumber(input.value) ?? input.value,
  }
}
