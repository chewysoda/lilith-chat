// screen buffer (diffed redraws)
import { vars, B, C, DIM, IT, cfg, cw, strW } from './index.mjs'

vars.W = 0; vars.H = 0; vars.CH = undefined; vars.FG = undefined; vars.BG = undefined; vars.AT = undefined; vars.pCH = undefined; vars.pFG = undefined; vars.pBG = undefined; vars.pAT = undefined; vars.fullRedraw = true
export function alloc() {
  vars.W = Math.max(60, process.stdout.columns || 140)
  vars.H = Math.max(24, process.stdout.rows || 42)
  const n = vars.W * vars.H
  vars.CH = new Array(n); vars.FG = new Int32Array(n); vars.BG = new Int32Array(n); vars.AT = new Uint8Array(n)
  vars.pCH = new Array(n).fill(null); vars.pFG = new Int32Array(n); vars.pBG = new Int32Array(n); vars.pAT = new Uint8Array(n)
  vars.fullRedraw = true
}
export function clearBuf() { vars.CH.fill(' '); vars.FG.fill(C.ghost); vars.BG.fill(C.bg); vars.AT.fill(0) }
export function cell(x, y, ch, fg, bg, at = 0) {
  if (x < 0 || y < 0 || x >= vars.W || y >= vars.H) return
  const i = y * vars.W + x
  vars.CH[i] = ch; vars.FG[i] = fg; if (bg != null) vars.BG[i] = bg; vars.AT[i] = at
}
export function put(x, y, text, fg = C.ghost, bg = null, at = 0, maxX = vars.W) {
  if (y < 0 || y >= vars.H) return x
  for (const ch of text) {
    const w = cw(ch.codePointAt(0))
    if (w === 0) continue
    if (x + w > maxX) break
    if (x >= 0) {
      cell(x, y, ch, fg, bg, at)
      if (w === 2) cell(x + 1, y, '', fg, bg, at)
    }
    x += w
  }
  return x
}
export function putCells(x, y, cells, maxX = vars.W, bg = null) {
  for (const c of cells) {
    if (x + c.w > maxX) break
    cell(x, y, c.ch, c.fg, c.bg ?? bg, c.at)
    if (c.w === 2) cell(x + 1, y, '', c.fg, c.bg ?? bg, c.at)
    x += c.w
  }
  return x
}
const rgb = (n, k) => `${k};2;${(n >> 16) & 255};${(n >> 8) & 255};${n & 255}`
function sgr(fg, bg, at) {
  let s = '\x1b[0'
  if (at & B) s += ';1'
  if (at & DIM) s += ';2'
  if (at & IT && cfg.cursive) s += ';3' // italics off = no slanted text anywhere
  // glass: leave the plain background to the terminal (49 = default), so a translucent profile shows through
  return s + ';' + rgb(fg, 38) + ';' + (cfg.glass && bg === C.bg ? '49' : rgb(bg, 48)) + 'm'
}
export function flush() {
  let out = '', cx = -1, cy = -1, cur = ''
  for (let y = 0; y < vars.H; y++) {
    for (let x = 0; x < vars.W; x++) {
      const i = y * vars.W + x
      if (!vars.fullRedraw && vars.CH[i] === vars.pCH[i] && vars.FG[i] === vars.pFG[i] && vars.BG[i] === vars.pBG[i] && vars.AT[i] === vars.pAT[i]) continue
      vars.pCH[i] = vars.CH[i]; vars.pFG[i] = vars.FG[i]; vars.pBG[i] = vars.BG[i]; vars.pAT[i] = vars.AT[i]
      if (vars.CH[i] === '') continue // right half of a wide character
      if (cx !== x || cy !== y) out += `\x1b[${y + 1};${x + 1}H`
      const s = sgr(vars.FG[i], vars.BG[i], vars.AT[i])
      if (s !== cur) { out += s; cur = s }
      out += vars.CH[i]
      cx = x + cw(vars.CH[i].codePointAt(0)); cy = y
    }
  }
  if (vars.fullRedraw) out = '\x1b[0m\x1b[2J' + out
  vars.fullRedraw = false
  if (out) process.stdout.write('\x1b[?2026h' + out + '\x1b[?2026l')
}

export function box(x0, y0, w, h, title = '', titleRight = '') {
  const fg = C.wine
  put(x0, y0, '╒' + '═'.repeat(w - 2) + '╕', fg)
  for (let y = y0 + 1; y < y0 + h - 1; y++) { cell(x0, y, '│', fg); cell(x0 + w - 1, y, '│', fg) }
  put(x0, y0 + h - 1, '╘' + '═'.repeat(w - 2) + '╛', fg)
  if (title) put(x0 + 2, y0, ` ${title} `, C.rose, null, B | IT, x0 + w - 2)
  if (titleRight) put(x0 + w - 3 - strW(titleRight), y0, ` ${titleRight} `, C.dim, null, IT, x0 + w - 1)
}
