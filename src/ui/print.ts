import { showMoment } from '../../shared/dates'
import { h } from './dom'

/** Prints a node by itself; the page style is written for this print only. */
export function printNode(node: Node, pageStyle: string, after?: () => void): void {
  const host = document.querySelector('#print')!
  const style = h('style', {}, `@page { ${pageStyle} }`)
  host.replaceChildren(style, node)
  const title = document.title
  window.addEventListener('afterprint', () => {
    host.replaceChildren()
    document.title = title
    after?.()
  }, { once: true })
  window.print()
}

export interface PrintTable { title: string; note?: string; columns: string[]; rows: (string | number)[][] }

export function printTable(data: PrintTable, now: string): void {
  printNode(h('section', { class: 'print-table' },
    h('h1', {}, data.title),
    h('p', {}, [data.note, `${data.rows.length} kayıt`, showMoment(now)].filter(Boolean).join(' · ')),
    h('table', {},
      h('thead', {}, h('tr', {}, data.columns.map(column => h('th', {}, column)))),
      h('tbody', {}, data.rows.map(row => h('tr', {}, row.map(cell => h('td', {}, cell)))))),
  ), `size: A4 ${data.columns.length > 6 ? 'landscape' : 'portrait'}; margin: 12mm`)
}
