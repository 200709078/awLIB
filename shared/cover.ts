/** The colour of a book without a cover picture, by its main subject; web/katalog/katalog.js has the same list. */
const COLORS: Record<string, string> = { '': '#64748b', 0: '#475569', 1: '#6d28d9', 2: '#0f766e', 3: '#b45309', 4: '#be185d', 5: '#15803d', 6: '#0e7490', 7: '#a21caf', 8: '#1d4ed8', 9: '#9a3412' }

export const coverColor = (dewey: string): string => COLORS[dewey.slice(0, 1)] ?? COLORS['']!
