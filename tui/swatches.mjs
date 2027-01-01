// colour swatches
import { C, mix } from './index.mjs'

// #f39, #ff3399, #ff339980, 0xff3399, rgb(255 51 153), rgba(…), hsl(330 100% 60%) get a little block of
// that colour drawn after them, in replies, code blocks, diffs and the input box (it updates as you type).
// 3- and 4-digit hex needs a letter in it, so issue numbers like #123 stay plain.
const COLOR_RE = /(?<![\w&#])#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?![\w-])|\b0x[\da-f]{6}(?![\w])|\b(?:rgba?|hsla?)\(\s*-?[\d.]+(?:deg|%)?(?:\s*[,\s]\s*[\d.]+%?){2}(?:\s*[,/]\s*[\d.]+%?)?\s*\)/gi
const mayHaveColor = s => /#|0x|rgb|hsl/i.test(s)
function parseColor(s) {
  let r, g, b, a = 1, m
  if ((m = /^#([\da-f]+)$/i.exec(s))) {
    let h = m[1]
    if (h.length <= 4) { if (!/[a-f]/i.test(h)) return null; h = [...h].map(c => c + c).join('') }
    r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16)
    if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255
  } else if ((m = /^0x([\da-f]{6})$/i.exec(s))) {
    const n = parseInt(m[1], 16); r = n >> 16; g = (n >> 8) & 255; b = n & 255
  } else if ((m = /^(rgba?|hsla?)\((.*)\)$/i.exec(s))) {
    const p = m[2].split(/[\s,/]+/).filter(Boolean)
    if (p.length < 3) return null
    const num = (v, max) => v.endsWith('%') ? parseFloat(v) / 100 * max : parseFloat(v)
    if (p[3] != null) a = num(p[3], 1)
    if (m[1][0].toLowerCase() === 'r') { r = num(p[0], 255); g = num(p[1], 255); b = num(p[2], 255) }
    else {
      const h = ((parseFloat(p[0]) % 360) + 360) % 360, sat = parseFloat(p[1]) / 100, l = parseFloat(p[2]) / 100
      const f = n => { const k = (n + h / 30) % 12; return 255 * (l - sat * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))) }
      r = f(0); g = f(8); b = f(4)
    }
  } else return null
  if ([r, g, b, a].some(Number.isNaN)) return null
  const c8 = v => Math.max(0, Math.min(255, Math.round(v)))
  const col = (c8(r) << 16) | (c8(g) << 8) | c8(b)
  return a < 1 ? mix(C.bg, col, Math.max(0, a)) : col
}
// a no-break space (so wrapping never splits it from its colour) and two solid cells
export const swatchCells = col => [{ ch: ' ', w: 1, fg: col, at: 0 }, { ch: '█', w: 1, fg: col, bg: col, at: 0 }, { ch: '█', w: 1, fg: col, bg: col, at: 0 }]
export function withSwatches(cells) {
  if (!cells.length) return cells
  const s = cells.map(c => c.ch).join('')
  if (!mayHaveColor(s)) return cells
  const at = new Map() // string offset -> cell index
  let off = 0
  cells.forEach((c, k) => { at.set(off, k); off += c.ch.length })
  at.set(off, cells.length)
  const out = []
  let k = 0
  for (const m of s.matchAll(COLOR_RE)) {
    const col = parseColor(m[0]), end = at.get(m.index + m[0].length)
    if (col == null || end == null) continue
    while (k < end) out.push(cells[k++])
    out.push(...swatchCells(col))
  }
  while (k < cells.length) out.push(cells[k++])
  return out
}
// the same for the input box: which code-point index each colour ends at
export function swatchEnds(inp) {
  const s = inp.join('')
  if (!mayHaveColor(s)) return null
  const at = new Map()
  let off = 0
  inp.forEach((ch, i) => { at.set(off, i); off += ch.length })
  at.set(off, inp.length)
  const ends = new Map()
  for (const m of s.matchAll(COLOR_RE)) { const col = parseColor(m[0]); if (col != null) ends.set(at.get(m.index + m[0].length), col) }
  return ends.size ? ends : null
}
// chat palette (lilith-colors.txt)
export const P = {
  bubble: 0x211b2c, // your messages
  bar: 0x831f42, // accent bar beside replies
  codeHead: 0x261d32, // code block header bar
  quote: 0x574974,
  inputBg: 0x180912,
}
