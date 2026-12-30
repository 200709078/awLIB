/** Code 128 bar widths for values 0-105 (bar, space, bar, space, bar, space) and the stop pattern. */
const PATTERNS = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 '
  + '123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 '
  + '131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 '
  + '213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 '
  + '112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 '
  + '421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232').split(' ')
const STOP = '2331112'
const START_B = 104
const START_C = 105

/** Values for a text: code set C (two digits a symbol) for an even run of digits, otherwise set B. */
export function code128Values(text: string): number[] | null {
  let values: number[]
  if (/^(\d\d)+$/.test(text)) values = [START_C, ...text.match(/\d\d/g)!.map(Number)]
  else if (/^[ -~]+$/.test(text)) values = [START_B, ...[...text].map(letter => letter.charCodeAt(0) - 32)]
  else return null
  const check = values.reduce((sum, value, index) => sum + value * Math.max(index, 1), 0) % 103
  return [...values, check]
}

/** The bars as an SVG, with the quiet zone (10 modules) on both sides; null if the text cannot be encoded. */
export function code128Svg(text: string): { svg: string; modules: number } | null {
  const values = code128Values(text)
  if (!values) return null
  const widths = values.map(value => PATTERNS[value]!).join('') + STOP
  let x = 10
  let path = ''
  ;[...widths].forEach((digit, index) => {
    const width = Number(digit)
    if (index % 2 === 0) path += `M${x} 0h${width}v1h-${width}z`
    x += width
  })
  const modules = x + 10
  return {
    modules,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${modules} 1" preserveAspectRatio="none" shape-rendering="crispEdges"><path d="${path}" fill="#000"/></svg>`,
  }
}
