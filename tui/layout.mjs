// text layout
import { B, C, cw, withSwatches } from './index.mjs'

export function toCells(s, fg, at = 0) {
  const out = []
  for (const ch of s) { const w = cw(ch.codePointAt(0)); if (w) out.push({ ch, w, fg, at }) }
  return out
}
// **bold** and `code` inside a line
export function inline(s, fg, at) {
  const out = []
  let bold = false, code = false
  for (let i = 0; i < s.length;) {
    if (!code && s.startsWith('**', i)) { bold = !bold; i += 2; continue }
    if (s[i] === '`') { code = !code; i++; continue }
    const cp = s.codePointAt(i)
    const ch = String.fromCodePoint(cp)
    i += ch.length
    if (ch === '\t') { out.push({ ch: ' ', w: 1, fg, at }, { ch: ' ', w: 1, fg, at }); continue }
    const w = cw(cp)
    if (w) out.push({ ch, w, fg: code ? C.code : bold ? C.bright : fg, at: at | (bold ? B : 0) })
  }
  return withSwatches(out)
}
export function wrapCells(cells, width) {
  const lines = []
  let line = [], lw = 0, lastSpace = -1
  for (const c of cells) {
    if (lw + c.w > width) {
      if (c.ch === ' ') { lines.push(line); line = []; lw = 0; lastSpace = -1; continue }
      if (lastSpace > 0) {
        const rest = line.slice(lastSpace + 1)
        lines.push(line.slice(0, lastSpace))
        line = rest
      } else { lines.push(line); line = [] }
      lw = line.reduce((a, b) => a + b.w, 0)
      lastSpace = -1
      for (let k = 0; k < line.length; k++) if (line[k].ch === ' ') lastSpace = k
    }
    line.push(c); lw += c.w
    if (c.ch === ' ') lastSpace = line.length - 1
  }
  lines.push(line)
  return lines
}
export const cellsW = cells => cells.reduce((a, c) => a + c.w, 0)
export const sp = (fg = C.ghost) => ({ ch: ' ', w: 1, fg, at: 0 })
