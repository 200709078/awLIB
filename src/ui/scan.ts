/** Characters closer than this were typed by the reader, not by a hand. */
const FAST = 40
const SHORTEST = 5
const SILENCE = 150

/**
 * Listens to a box for barcodes. The reader types like a keyboard; most end with Enter, some do not, so a
 * burst of characters followed by silence counts as a barcode too. `onCode` also gets what was typed by
 * hand and sent with Enter, with `fast` false.
 */
export function listenScanner(input: HTMLInputElement, onCode: (code: string, fast: boolean) => void): void {
  let times: number[] = []
  let timer = 0
  const isFast = (): boolean => times.length >= SHORTEST && (times.at(-1)! - times[0]!) / (times.length - 1) < FAST
  const send = (fast: boolean): void => {
    clearTimeout(timer)
    times = []
    const code = input.value.trim()
    if (code) onCode(code, fast)
  }
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      const fast = isFast()
      if (input.value.trim()) event.preventDefault()
      send(fast)
    } else if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
      const last = times.at(-1)
      if (last !== undefined && event.timeStamp - last > SILENCE) times = []
      times.push(event.timeStamp)
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (isFast() && input.isConnected && input.value.trim().length >= times.length) send(true)
      }, SILENCE)
    }
  })
}

/** Characters typed while no box has the focus go to this one, so the reader works wherever the focus is. */
export function catchTyping(input: HTMLInputElement): void {
  const handler = (event: KeyboardEvent): void => {
    if (!input.isConnected) {
      document.removeEventListener('keydown', handler, true)
      return
    }
    if (event.key.length !== 1 || event.key === ' ' || event.ctrlKey || event.altKey || event.metaKey) return
    if (document.querySelector('dialog[open]') || (event.target as Element).closest?.('input, select, textarea') || input.closest('[inert]')) return
    input.value = ''
    input.focus()
  }
  document.addEventListener('keydown', handler, true)
}
