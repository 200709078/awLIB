/** Dates are local: the program runs on one computer. Days are "YYYY-MM-DD", moments "YYYY-MM-DDTHH:mm:ss". */
const two = (value: number): string => String(value).padStart(2, '0')

export function dayOf(date: Date): string {
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

export function momentOf(date: Date): string {
  return `${dayOf(date)}T${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
}

export function addDays(day: string, count: number): string {
  const [year, month, date] = day.split('-').map(Number)
  return dayOf(new Date(year!, month! - 1, date! + count))
}

/** Whole days from one day to another; summer time does not matter. */
export function daysBetween(from: string, to: string): number {
  const utc = (day: string): number => {
    const [year, month, date] = day.slice(0, 10).split('-').map(Number)
    return Date.UTC(year!, month! - 1, date!)
  }
  return Math.round((utc(to) - utc(from)) / 86_400_000)
}

/** "2026-12-30" → "30.12.2026" */
export function showDay(value: string | null | undefined): string {
  return value ? value.slice(0, 10).split('-').reverse().join('.') : ''
}

export function showMoment(value: string | null | undefined): string {
  return value ? `${showDay(value)} ${value.slice(11, 16)}` : ''
}

/** The school year's first day: 1 September. */
export function schoolYearStart(today: string): string {
  const year = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 9 ? 1 : 0)
  return `${year}-09-01`
}
