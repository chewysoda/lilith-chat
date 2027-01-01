// quick selectors: context window and temperature
import {
  vars, B, C, HL, big, cell, cfg, claudeCtx, command, info, kfmt, limitNow, mix, note, pctStr, put, sass, saveCfg, say, strW, tabKind, tok,
} from './index.mjs'

// chips on the rule above the input ("ctx 16k ▾  temp 0.7 ▾"): click one, or alt+c / alt+t, to open a small menu
vars.popAnchor = null
vars.pop = null // { key, title, items: [{ value, label, hint }], sel, top }
vars.chips = [] // where the chips are on screen, for clicks: { x0, x1, y, key }
const CTX_MENU = [
  [null, 'model default', 'usually 4k–8k'], [2048, '2k', 'tiny · fastest'], [4096, '4k', 'short chats'], [8192, '8k', 'everyday'],
  [16384, '16k', 'web pages fit · recommended'], [32768, '32k', 'long chats, big files'], [65536, '64k', 'needs lots of VRAM'], [131072, '128k', 'huge · slow on most GPUs'],
]
const TEMP_MENU = [
  [null, 'model default', 'what the model ships with'], [0, '0', 'exact · same answer every time'], [0.2, '0.2', 'precise · code, facts'],
  [0.4, '0.4', 'focused'], [0.6, '0.6', 'balanced'], [0.7, '0.7', 'balanced, a bit livelier'], [0.8, '0.8', 'chatty'],
  [1, '1.0', 'creative'], [1.2, '1.2', 'very creative'], [1.5, '1.5', 'wild'], [2, '2.0', 'chaos · may ramble'],
]
export const chipText = {
  ctx: () => `ctx ${info.ctx && cfg.ctx ? kfmt(info.ctx) + '/' : ''}${cfg.ctx ? tok(cfg.ctx) : 'auto'} ▾`,
  temperature: () => `temp ${cfg.temperature == null ? 'auto' : cfg.temperature} ▾`,
  cctx: () => { const { used, max } = claudeCtx(); return `ctx ${used ? kfmt(used) : '0'}/${max ? big(max) : '?'}${used && max ? ' · ' + pctStr(used / max) : ''}` },
  plan: () => {
    const L = cfg.claudeLimits
    if (!L) return 'plan ?'
    const f = limitNow(L.five), w = limitNow(L.week)
    return `5h ${f ? pctStr(f.used) : '?'} · 7d ${w ? pctStr(w.used) : '?'}`
  },
}
// the fuller of the two plan windows (for the chip's colour)
export function planPeak() {
  const L = cfg.claudeLimits
  if (!L) return null
  const xs = [limitNow(L.five)?.used, limitNow(L.week)?.used].filter(x => x != null)
  return xs.length ? Math.max(...xs) : null
}
export function openPop(key) {
  if (key === 'cctx' || key === 'plan') { command('/usage'); return }
  if (tabKind() === 'claude') { note("context size and temperature don't apply to claude. claude code picks them. /usage shows what it's using.", false); return }
  const menu = key === 'ctx' ? CTX_MENU : TEMP_MENU
  const items = menu.map(([value, label, hint]) => ({ value, label, hint }))
  // a value set some other way (e.g. /ctx 12000) shows at the top so it isn't lost
  if (!items.some(i => i.value === cfg[key])) items.splice(1, 0, { value: cfg[key], label: key === 'ctx' ? tok(cfg[key]) : String(cfg[key]), hint: 'current (custom)' })
  vars.pop = { key, title: key === 'ctx' ? 'context window' : 'temperature', items, sel: Math.max(0, items.findIndex(i => i.value === cfg[key])), top: 0 }
}
export function applyPop() {
  const it = vars.pop.items[vars.pop.sel], key = vars.pop.key
  vars.pop = null
  if (cfg[key] === it.value) return
  cfg[key] = it.value; saveCfg()
  if (key === 'ctx') note(`context window: ${it.value ? tok(it.value) + ' tokens' : 'model default'} (applies on the next message; bigger uses more VRAM)`)
  else note(`temperature: ${it.value == null ? 'model default' : it.value} · ${it.hint}`)
  say(sass(['fine, tweaked. happy now? ♱', 'dial turned. try me ✧', "settings changed. don't break me."], 'tweaked~ ✧'))
}
export function popKey(k) {
  const n = vars.pop.items.length
  switch (k) {
    case 'up': case 'scrollup': case 'left': vars.pop.sel = (vars.pop.sel - 1 + n) % n; return true
    case 'down': case 'scrolldown': case 'right': vars.pop.sel = (vars.pop.sel + 1) % n; return true
    case 'home': vars.pop.sel = 0; return true
    case 'end': vars.pop.sel = n - 1; return true
    case 'enter': applyPop(); return true
    case 'esc': case 'ctrl-c': vars.pop = null; return true
    case 'ctxpick': case 'temppick': return false // switch menus
  }
  return true // other keys are swallowed while the menu is open
}
// the menu sits above the input box, under its chip
export function drawPop(ix, inner, inputTop) {
  const items = vars.pop.items
  const w = Math.min(inner, 4 + Math.max(...items.map(i => strW(i.label) + strW(i.hint) + 5), strW(vars.pop.title) + 6))
  const h = items.length + 2
  const chip = vars.chips.find(c => c.key === vars.pop.key)
  const x = Math.max(ix - 1, Math.min((chip?.x0 ?? ix) - 1, ix + inner - w))
  const y0 = Math.max(1, inputTop - 1 - h)
  const bg = mix(C.bg, C.lav, 0.1)
  put(x, y0, '╭' + '─'.repeat(w - 2) + '╮', C.rose, bg)
  put(x + 2, y0, ` ${vars.pop.title} `, C.rose, bg, B)
  vars.pop.rows = {}
  items.forEach((it, k) => {
    const y = y0 + 1 + k
    if (y >= inputTop - 1) return
    vars.pop.rows[y] = k
    const sel = k === vars.pop.sel, cur = it.value === cfg[vars.pop.key], rb = sel ? HL : bg
    put(x, y, '│', C.rose, bg)
    for (let i = 1; i < w - 1; i++) cell(x + i, y, ' ', C.ghost, rb)
    put(x + 1, y, sel ? '❯' : ' ', C.rose, rb, B)
    const lx = put(x + 3, y, (cur ? '◆ ' : '  ') + it.label, sel ? C.bright : cur ? C.rose : C.ghost, rb, sel || cur ? B : 0, x + w - 1)
    put(Math.max(lx + 2, x + w - 2 - strW(it.hint)), y, it.hint, sel ? C.ghost : C.dim, rb, 0, x + w - 1)
    put(x + w - 1, y, '│', C.rose, bg)
  })
  const by = Math.min(inputTop - 2, y0 + 1 + items.length)
  put(x, by, '╰' + '─'.repeat(w - 2) + '╯', C.rose, bg)
  put(x + 2, by, ' ↑↓ enter esc ', C.dim, bg)
  vars.pop.box = { x, y0, w, y1: by }
}

// find in chat
vars.find = null // { term, pos, count, step, jump }
vars.permFlash = 0 // the permission mode glows for a moment after shift+tab
export function highlight(ix, top, inner, rows, term) {
  const hl = mix(C.bg, C.gold, 0.55)
  for (let y = top; y < top + rows; y++) {
    const xs = [], chars = []
    for (let x = ix; x < ix + inner; x++) { const c = vars.CH[y * vars.W + x]; if (c === '') continue; xs.push(x); chars.push(c) }
    const line = chars.join('').toLowerCase()
    // map string offsets back to cells (a character may be more than one UTF-16 unit)
    const offs = []; let o = 0
    for (const c of chars) { offs.push(o); o += c.length }
    for (let at = line.indexOf(term); at >= 0; at = line.indexOf(term, at + 1)) {
      for (let k = 0; k < chars.length; k++) if (offs[k] >= at && offs[k] < at + term.length) { const i = y * vars.W + xs[k]; vars.BG[i] = hl; vars.FG[i] = C.bright }
    }
  }
}
