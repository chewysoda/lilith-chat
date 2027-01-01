// startup intro (any key skips it; settings → Startup intro turns it off)
import { HW, HH } from '../her.mjs'
import {
  vars, C, DIM, IT, SNAPSHOT, SPRITES, cell, cfg, clearBuf, drawLeft, drawPop, drawRight, flush, isHer, mix, placeSparkles, portraitW, put, rowsOf,
  strW,
} from './index.mjs'

const LOGO = [
  '██╗     ██╗██╗     ██╗████████╗██╗  ██╗',
  '██║     ██║██║     ██║╚══██╔══╝██║  ██║',
  '██║     ██║██║     ██║   ██║   ███████║',
  '██║     ██║██║     ██║   ██║   ██╔══██║',
  '███████╗██║███████╗██║   ██║   ██║  ██║',
  '╚══════╝╚═╝╚══════╝╚═╝   ╚═╝   ╚═╝  ╚═╝',
].map(l => [...l])
const INTRO_TAG = '† terminal witchcraft for your local models †'
const INTRO_MS = 2700, INTRO_FADE = 450, GLITCH = '░▒▓†‡✝☾'
// INTRO=ms with --snapshot renders the intro frame at that moment
vars.intro = SNAPSHOT ? (process.env.INTRO ? { t0: Date.now() - +process.env.INTRO } : null) : cfg.intro ? { t0: Date.now() } : null
const nz = (x, y, k = 0) => {
  let h = (x * 374761393 + y * 668265263 + k * 1442695041) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
function drawIntro() {
  const ms = Date.now() - vars.intro.t0
  if (ms >= INTRO_MS) { vars.intro = null; vars.fullRedraw = true; return false }
  const fade = Math.max(0, (ms - (INTRO_MS - INTRO_FADE)) / INTRO_FADE)
  const f = Math.floor(ms / 90)
  const dk = c => mix(c, C.bg, fade)
  const lw = LOGO[0].length, lh = LOGO.length
  const ox = Math.floor((vars.W - lw) / 2), oy = Math.max(1, Math.floor((vars.H - lh) / 2) - 3)
  // twinkling dust
  for (let y = 0; y < vars.H; y++) for (let x = 0; x < vars.W; x++) {
    const n = nz(x, y)
    if (n > 0.986) cell(x, y, n > 0.997 ? '✦' : '·', dk(mix(C.faint, C.lav, nz(x, y, f >> 2) * 0.55)), null)
  }
  // the logo decodes left to right out of glitch noise, then flashes in
  for (let y = 0; y < lh; y++) {
    const shift = ms < 1300 && nz(y, f, 3) > 0.88 ? (nz(y, f, 4) > 0.5 ? 1 : -1) : 0
    for (let x = 0; x < lw; x++) {
      const ch = LOGO[y][x]
      if (ch === ' ') continue
      const r = 150 + (x / lw) * 700 + nz(x, y, 7) * 350
      const px = ox + x + shift, py = oy + y
      if (ms < r - 260) continue
      if (ms < r) { cell(px, py, GLITCH[Math.floor(nz(x, y, f) * GLITCH.length)], dk(nz(x, f, 5) > 0.8 ? C.blood : C.wine), null); continue }
      const block = ch === '█'
      let fg = block ? mix(C.rose, C.wine, (y / (lh - 2)) * 0.75) : mix(C.lav, C.faint, 0.45)
      if (ms - r < 110) fg = C.bright
      cell(px, py, ch, dk(fg), null, block ? 0 : DIM)
    }
  }
  // blood drips off the bottom of the letters
  for (let x = 0; x < lw; x++) {
    if (LOGO[4][x] !== '█' || nz(x, 0, 9) < 0.7) continue
    const len = Math.min(1 + Math.floor(nz(x, 1, 9) * 4), Math.floor((ms - 1100 - nz(x, 2, 9) * 500) / 130))
    for (let i = 0; i < len; i++) cell(ox + x, oy + lh + i, i === len - 1 ? '•' : '┃', dk(i === len - 1 ? C.blood : mix(C.blood, C.wine, i / 4)), null)
  }
  // tagline types itself out, then the hint
  const ty = oy + lh + 6
  const shown = Math.max(0, Math.floor((ms - 1300) / 22))
  if (shown) put(Math.floor((vars.W - strW(INTRO_TAG)) / 2), ty, [...INTRO_TAG].slice(0, shown).join(''), dk(C.lav), null, IT)
  if (ms > 1900) { const h = 'press any key'; put(Math.floor((vars.W - h.length) / 2), Math.min(vars.H - 2, ty + 3), h, dk(C.dim), null) }
  return true
}

export function render() {
  clearBuf()
  if (vars.intro && drawIntro()) { flush(); return }
  // left panel width: the biggest portrait that leaves room for the chat and the info block
  const infoNeeded = 27 // speech, name, sections and rows, swatches (the portrait gets the rest; extras only show when there's room)
  const maxLeft = Math.floor(vars.W * 0.42)
  if (isHer()) {
    // biggest scale that fits the width and still shows her down to the shoulders; taller windows show more of her
    const maxRows = Math.max(4, vars.H - infoNeeded)
    const scales = [2, 1, 0.75, 0.5, 0.375]
    const fitsW = s => Math.round(HW * s) + 4 <= maxLeft
    // her face runs from her hairline (row ~8) to her chin (row ~46) in her.json
    const s = scales.find(s => fitsW(s) && (maxRows * 2) / s >= 44) ?? 0.375
    const rows = Math.min(Math.ceil(Math.round(HH * s) / 2), maxRows)
    const seen = (rows * 2) / s // source rows on screen
    // short window: crop around her eyes and mouth instead of showing just the top of her head
    const top = seen >= 44 ? 0 : Math.max(0, Math.round((27 - seen / 2) * s / 2) * 2)
    vars.herView = { s, w: Math.round(HW * s), rows, top }
  } else {
    const fits = SPRITES.filter(s => s.w + 4 <= maxLeft && rowsOf(s) + infoNeeded <= vars.H)
    const want = fits.sort((a, b) => b.w - a.w)[0] || SPRITES[SPRITES.length - 1]
    if (want !== vars.sprite) { vars.sprite = want; placeSparkles(vars.sprite) }
  }
  const lw = Math.max(portraitW(), 40) + 4
  drawLeft(lw)
  drawRight(lw)
  if (vars.pop && !vars.ui && vars.popAnchor) drawPop(vars.popAnchor.ix, vars.popAnchor.inner, vars.popAnchor.inputTop)
  flush()
}
