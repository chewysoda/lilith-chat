// lifecycle
import { vars, cfg, openChat, openPanel, render, saveCfg, saveTabs, tabs } from './index.mjs'

export function setMouse() { process.stdout.write(cfg.mouse ? '\x1b[?1000h\x1b[?1006h' : '\x1b[?1000l\x1b[?1006l') }
let quitting = false
export function restore() {
  process.stdout.write('\x1b[?1000l\x1b[?1006l\x1b[?2004l\x1b[?7h\x1b[0m\x1b[?25h\x1b[?1049l')
  try { process.stdin.setRawMode?.(false) } catch {}
}
vars.byeLine = ''
export function quit() {
  if (quitting) return
  quitting = true
  if (vars.gen) vars.gen.ctrl.abort()
  for (const tb of tabs) tb.gen?.ctrl.abort()
  for (const m of vars.msgs) m.shell?.kill?.()
  saveTabs() // with the half-typed messages
  saveCfg()
  restore()
  process.stdout.write((vars.byeLine || 'bye~ ♡') + '\n')
  process.exit(0)
}

export function snapshot() {
  // plain-text dump of one frame, for checking the layout without a terminal
  vars.W = +(process.env.COLS || 150); vars.H = +(process.env.ROWS || 44)
  const n = vars.W * vars.H
  vars.CH = new Array(n); vars.FG = new Int32Array(n); vars.BG = new Int32Array(n); vars.AT = new Uint8Array(n)
  vars.pCH = new Array(n).fill(null); vars.pFG = new Int32Array(n); vars.pBG = new Int32Array(n); vars.pAT = new Uint8Array(n)
  process.stdout.write = () => true
  if (process.env.OPEN_CHAT) openChat(process.env.OPEN_CHAT)
  if (process.env.PANEL) openPanel(process.env.PANEL)
  render()
  const lines = []
  for (let y = 0; y < vars.H; y++) lines.push(vars.CH.slice(y * vars.W, y * vars.W + vars.W).join(''))
  // FG=word: the colours of the first row containing word (checks syntax colours without a terminal)
  if (process.env.FG) {
    const y = lines.findLastIndex(l => l.includes(process.env.FG))
    if (y >= 0) { const runs = []; for (let x = 0; x < vars.W; x++) { const i = y * vars.W + x, h = vars.FG[i].toString(16).padStart(6, '0'); if (vars.CH[i] && vars.CH[i] !== ' ') { if (runs.at(-1)?.h === h) runs.at(-1).s += vars.CH[i]; else runs.push({ h, s: vars.CH[i] }) } } process.stderr.write('FG ' + runs.map(r => `${r.s}=${r.h}`).join(' ') + '\n') }
  }
  return lines.join('\n')
}
