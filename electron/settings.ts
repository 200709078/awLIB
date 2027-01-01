import { LABEL_SHEETS, sheetProblem, type LabelSheet } from '../shared/labels.js'
import { clean } from '../shared/text.js'
import { UserError } from './errors.js'
import type { Store } from './store.js'

export interface Settings {
  /** Printed on the labels. */
  schoolName: string
  loanDays: number
  /** Added once to a loan's due day; 0 means loans are not extended. */
  extendDays: number
  maxLoans: number
  loginRequired: boolean
  /** Minutes without use before the screen locks; 0 never locks. */
  lockMinutes: number
  backupFolder: string
  labelSheet: string
  labelCustom: LabelSheet
  labelShelf: boolean
  /** The sheet for the labels on the spines. */
  spineSheet: string
}

const DEFAULTS: Settings = {
  schoolName: '',
  loanDays: 15,
  extendDays: 15,
  maxLoans: 3,
  loginRequired: true,
  lockMinutes: 10,
  backupFolder: '',
  labelSheet: '3x8',
  labelCustom: { columns: 3, rows: 8, width: 70, height: 37, left: 0, top: 0.5, gapX: 0, gapY: 0 },
  labelShelf: false,
  spineSheet: '5x13',
}

export function readValue(store: Store, key: string): string | undefined {
  return store.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value
}

export function writeValue(store: Store, key: string, value: string): void {
  store.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value)
}

export function readSettings(store: Store): Settings {
  const saved: Record<string, unknown> = {}
  for (const key of Object.keys(DEFAULTS)) {
    const value = readValue(store, key)
    if (value !== undefined) saved[key] = JSON.parse(value)
  }
  return { ...DEFAULTS, ...saved }
}

const whole = (value: unknown, low: number, high: number): boolean => Number.isInteger(value) && (value as number) >= low && (value as number) <= high

export function saveSettings(store: Store, change: Partial<Settings>): Settings {
  const next = { ...readSettings(store), ...change }
  next.schoolName = clean(next.schoolName)
  if ('schoolName' in change && !next.schoolName) throw new UserError('Okulun adını yazın.')
  if (!whole(next.loanDays, 1, 365)) throw new UserError('Ödünç süresi 1 ile 365 gün arasında olmalı.')
  if (!whole(next.extendDays, 0, 365)) throw new UserError('Uzatma süresi 0 ile 365 gün arasında olmalı.')
  if (!whole(next.maxLoans, 1, 100)) throw new UserError('En çok kitap sayısı 1 ile 100 arasında olmalı.')
  if (!whole(next.lockMinutes, 0, 240)) throw new UserError('Kilit süresi 0 ile 240 dakika arasında olmalı.')
  if ([next.labelSheet, next.spineSheet].some(name => name !== 'custom' && !LABEL_SHEETS[name])) throw new UserError('Etiket kâğıdı tanınmadı.')
  if ([next.labelSheet, next.spineSheet].includes('custom') && sheetProblem(next.labelCustom)) throw new UserError(sheetProblem(next.labelCustom))
  store.tx(() => {
    for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
      if (key in change) writeValue(store, key, JSON.stringify(next[key]))
    }
  })
  return readSettings(store)
}
