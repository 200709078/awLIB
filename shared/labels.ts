/** An A4 sheet of labels; every measure is in millimetres. */
export interface LabelSheet {
  columns: number
  rows: number
  width: number
  height: number
  left: number
  top: number
  gapX: number
  gapY: number
}

export const LABEL_SHEETS: Record<string, LabelSheet & { name: string }> = {
  '3x8': { name: '24 etiket (3 × 8) — 70 × 37 mm', columns: 3, rows: 8, width: 70, height: 37, left: 0, top: 0.5, gapX: 0, gapY: 0 },
  '3x7': { name: '21 etiket (3 × 7) — 63,5 × 38,1 mm', columns: 3, rows: 7, width: 63.5, height: 38.1, left: 7.2, top: 15.1, gapX: 2.5, gapY: 0 },
  '2x7': { name: '14 etiket (2 × 7) — 99,1 × 38,1 mm', columns: 2, rows: 7, width: 99.1, height: 38.1, left: 4.7, top: 15.1, gapX: 2.5, gapY: 0 },
  '4x10': { name: '40 etiket (4 × 10) — 52,5 × 29,7 mm', columns: 4, rows: 10, width: 52.5, height: 29.7, left: 0, top: 0, gapX: 0, gapY: 0 },
  '5x13': { name: '65 etiket (5 × 13) — 38,1 × 21,2 mm', columns: 5, rows: 13, width: 38.1, height: 21.2, left: 4.7, top: 10.7, gapX: 2.5, gapY: 0 },
}

/** Says why a sheet does not fit on A4, or ''. */
export function sheetProblem(sheet: LabelSheet): string {
  const values = [sheet.columns, sheet.rows, sheet.width, sheet.height, sheet.left, sheet.top, sheet.gapX, sheet.gapY]
  if (values.some(value => !Number.isFinite(value) || value < 0)) return 'Ölçüler sıfır ya da daha büyük sayılar olmalı.'
  if (!Number.isInteger(sheet.columns) || !Number.isInteger(sheet.rows) || sheet.columns < 1 || sheet.rows < 1) return 'Sütun ve satır sayısı en az 1 olmalı.'
  if (sheet.width < 25 || sheet.height < 15) return 'Etiket en az 25 × 15 mm olmalı.'
  if (sheet.left + sheet.columns * sheet.width + (sheet.columns - 1) * sheet.gapX > 210.5) return 'Etiketler sayfanın genişliğine (210 mm) sığmıyor.'
  if (sheet.top + sheet.rows * sheet.height + (sheet.rows - 1) * sheet.gapY > 297.5) return 'Etiketler sayfanın yüksekliğine (297 mm) sığmıyor.'
  return ''
}
