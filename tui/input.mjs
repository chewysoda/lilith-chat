// input
import { readdirSync } from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import {
  vars, COMMANDS, HER, HIST_MAX, PANEL_KEYS, PERM_MODES, applyPop, ccCommands, cfg, closeTab, command, history, isHer, mood, newTab, note, openChat,
  openPanel, openPop, panelClick, panelKey, permName, pick, popKey, quit, render, runShell, sass, saveCfg, saveHist, say, send, setMood, snap,
  stepChat, switchTab, tabIdx, tabKind, tabs, welcomeRows,
} from './index.mjs'

let enterTimer = null
function insert(text) {
  if (vars.ui) { // a paste while a panel is open goes into its text field, if any
    if (vars.ui.edit) for (const ch of text.replace(/\r\n?/g, '\n')) panelKey(ch === '\n' ? 'newline' : 'char', ch)
    return
  }
  const chars = Array.from(text.replace(/\r\n?/g, '\n'))
  snap(chars.length === 1 && chars[0] !== ' ' && chars[0] !== '\n' ? 'type' : '')
  vars.input.splice(vars.cur, 0, ...chars)
  vars.cur += chars.length
}
// messages you send while a reply is still running wait in the tab's queue and go out, in order, when it's done
export const queueOf = () => (tabs[tabIdx] ? (tabs[tabIdx].queue ||= []) : (globalThis.soloQueue ||= []))
export function sendText(text) {
  if (text.startsWith('?') && text.length > 1) { const q = text.slice(1).trim(); return send(q, { search: q }) }
  return send(text)
}
// esc on a running reply: whatever was queued comes back into the input box instead of being sent
function unqueue() {
  const q = queueOf()
  if (!q.length) return
  snap('')
  const draft = vars.input.join('')
  vars.input = Array.from([...q, ...(draft ? [draft] : [])].join('\n')); vars.cur = vars.input.length
  q.length = 0
}
function submit() {
  const text = vars.input.join('').trim()
  if (!text) return
  vars.input = []; vars.cur = 0; vars.histIdx = -1; vars.undo = []
  if (history[0] !== text) { history.unshift(text); if (history.length > HIST_MAX) history.length = HIST_MAX }
  saveHist()
  if (text.startsWith('!') && text.length > 1) { runShell(text.slice(1).trim()); return }
  if (text.startsWith('/')) { command(text); return }
  if (vars.gen) { queueOf().push(text); return }
  sendText(text)
}
export function key(k, ch = '') {
  vars.lastInput = Date.now()
  if (vars.pop && !vars.ui && popKey(k)) return
  if (k.startsWith('tab:') && !vars.ui?.edit) {
    if (vars.ui) vars.ui = null
    const a = k.slice(4)
    if (a === 'new') newTab()
    else if (a.startsWith('close')) closeTab(a.includes(':') ? +a.split(':')[1] : tabIdx)
    else switchTab(+a)
    return
  }
  if (k === 'ctxpick' || k === 'temppick') { const kk = k === 'ctxpick' ? 'ctx' : 'temperature'; if (vars.pop?.key === kk) vars.pop = null; else if (!vars.ui) openPop(kk); return }
  if (PANEL_KEYS[k]) { const kind = PANEL_KEYS[k]; if (vars.ui?.kind === kind && !vars.ui.edit) vars.ui = null; else if (!vars.ui?.edit) openPanel(kind); return }
  if (vars.ui) { panelKey(k, ch); return }
  if (mood === 'sleepy') { setMood('surprised', 1); say(sass(HER.woke, pick(['huh? i\'m awake! ♡', '*yawns* hi~']))) }
  if (!vars.gen && mood === 'calm') { vars.glance = 'right'; vars.glanceUntil = vars.t + 14 }
  const nlBefore = i => (i > 0 ? vars.input.lastIndexOf('\n', i - 1) : -1) // the newline before position i, or -1
  const word = dir => {
    let i = vars.cur
    if (dir < 0) { while (i > 0 && vars.input[i - 1] === ' ') i--; while (i > 0 && vars.input[i - 1] !== ' ') i-- }
    else { while (i < vars.input.length && vars.input[i] === ' ') i++; while (i < vars.input.length && vars.input[i] !== ' ') i++ }
    return i
  }
  switch (k) {
    case 'enter':
      // a paste that arrives as keystrokes would send line by line: wait a beat, and if more text follows, it was a newline
      clearTimeout(enterTimer)
      enterTimer = setTimeout(() => { enterTimer = null; submit() }, 12)
      return
    case 'newline': insert('\n'); return
    case 'backspace': if (vars.cur > 0) { snap('del'); vars.input.splice(vars.cur - 1, 1); vars.cur-- } return
    case 'delete': if (vars.cur < vars.input.length) { snap('del'); vars.input.splice(vars.cur, 1) } return
    case 'ctrl-k': { // delete to the end of the line
      let e = vars.cur
      while (e < vars.input.length && vars.input[e] !== '\n') e++
      if (e === vars.cur && e < vars.input.length) e++ // at a line end: join the next line
      if (e > vars.cur) { snap(''); vars.input.splice(vars.cur, e - vars.cur) }
      return
    }
    case 'undo': { const u = vars.undo.pop(); if (u) { vars.input = u.input; vars.cur = Math.min(u.cur, vars.input.length); vars.undoKind = '' } return }
    case 'shifttab': { // cycle claude's permission mode, like Claude Code
      if (tabKind() !== 'claude') { note('shift+tab cycles the permission mode in the claude tab (alt+1).'); return }
      const order = ['ask', 'edits', 'plan', 'bypass']
      const next = order[(order.indexOf(permName()) + 1) % order.length]
      cfg.claudePerm = PERM_MODES[next]; saveCfg()
      vars.permFlash = vars.t + 25
      return
    }
    case 'left': vars.cur = Math.max(0, vars.cur - 1); return
    case 'right': vars.cur = Math.min(vars.input.length, vars.cur + 1); return
    case 'wordleft': vars.cur = word(-1); return
    case 'wordright': vars.cur = word(1); return
    case 'home': vars.cur = 0; return
    case 'end': vars.cur = vars.input.length; return
    case 'ctrl-w': { const s = word(-1); if (s < vars.cur) { snap(''); vars.input.splice(s, vars.cur - s); vars.cur = s } return }
    case 'ctrl-u': if (vars.input.length) { snap(''); vars.input = []; vars.cur = 0 } return
    case 'up': {
      // a queued message comes back to edit first (like Claude Code), then your history
      const q = queueOf()
      if (!vars.input.length && vars.histIdx < 0 && q.length) { vars.input = Array.from(q.pop()); vars.cur = vars.input.length; return }
      // in a multi-line draft, up/down move between its lines; at the top line it's history
      const lineStart = nlBefore(vars.cur)
      if (vars.input.includes('\n') && lineStart >= 0) { const col = vars.cur - lineStart - 1, prev = nlBefore(lineStart); vars.cur = Math.min(prev + 1 + col, lineStart); return }
      // (a multi-line entry you're browsing doesn't stop you going further back)
      if (history.length && (vars.histIdx >= 0 || !vars.input.includes('\n'))) { snap('hist'); vars.histIdx = Math.min(history.length - 1, vars.histIdx + 1); vars.input = Array.from(history[vars.histIdx]); vars.cur = vars.input.length }
      return
    }
    case 'down': {
      const next = vars.input.indexOf('\n', vars.cur)
      if (vars.input.includes('\n') && next >= 0) { const ls = nlBefore(vars.cur), col = vars.cur - ls - 1, end = vars.input.indexOf('\n', next + 1); vars.cur = Math.min(next + 1 + col, end < 0 ? vars.input.length : end); return }
      if (vars.histIdx >= 0) { vars.histIdx--; vars.input = vars.histIdx >= 0 ? Array.from(history[vars.histIdx]) : []; vars.cur = vars.input.length }
      return
    }
    case 'pgup': vars.scroll += Math.max(3, vars.H - 12); return
    case 'pgdn': vars.scroll = Math.max(0, vars.scroll - Math.max(3, vars.H - 12)); return
    case 'scrollup': vars.scroll += 3; return
    case 'scrolldown': vars.scroll = Math.max(0, vars.scroll - 3); return
    case 'esc': {
      const sh = vars.msgs.findLast(m => m.shell?.running)
      if (vars.gen) { vars.gen.ctrl.abort(); unqueue() }
      else if (sh) sh.shell.kill?.()
      else if (vars.input.length) { snap(''); vars.input = []; vars.cur = 0 }
      else if (vars.find) vars.find = null
      return
    }
    case 'findnext': if (vars.find) { vars.find.step = 1; vars.find.jump = true } return
    case 'findprev': if (vars.find) { vars.find.step = -1; vars.find.jump = true } return
    case 'chattop': vars.scroll = 1e9; return
    case 'chatbottom': vars.scroll = 0; return
    case 'ctrl-c':
      if (vars.gen) { vars.gen.ctrl.abort(); unqueue() }
      else if (vars.msgs.some(m => m.shell?.running)) vars.msgs.findLast(m => m.shell?.running).shell.kill?.()
      else if (vars.input.length) { snap(''); vars.input = []; vars.cur = 0 }
      else quit()
      return
    case 'ctrl-d': if (!vars.input.length && !vars.gen) quit(); return
    case 'ctrl-t': cfg.showThinking = !cfg.showThinking; saveCfg(); return
    case 'ctrl-g': cfg.glasses = !cfg.glasses; saveCfg(); say(isHer() ? pick(HER.glasses) : cfg.glasses ? 'glasses on~ now i can see your prompts ♱' : 'glasses off~ everything is blurry and cute'); return
    case 'ctrl-p': setMood('patted', 30); say(sass(HER.pat, pick(['ehehe~ ♡', 'h-hey! …do it again ♡', '*happy noises*', 'pat pat~ ♡']))); return
    case 'ctrl-l': vars.fullRedraw = true; return
    case 'ctrl-r': if (!vars.gen) command('/retry'); return
    case 'prevchat': stepChat(1); return
    case 'nextchat': stepChat(-1); return
  }
}
const CSI = {
  A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end', Z: 'shifttab',
  '1;5D': 'wordleft', '1;5C': 'wordright', '1;3D': 'wordleft', '1;3C': 'wordright',
  R: 'findnext', '1;2R': 'findprev', '13~': 'findnext', '13;2~': 'findprev', '1;5H': 'chattop', '1;5F': 'chatbottom',
  '1;5A': 'scrollup', '1;5B': 'scrolldown', '1;2A': 'scrollup', '1;2B': 'scrolldown',
  '1~': 'home', '4~': 'end', '7~': 'home', '8~': 'end', '3~': 'delete', '5~': 'pgup', '6~': 'pgdn',
  '5;5~': 'prevchat', '6;5~': 'nextchat', '1;3A': 'prevchat', '1;3B': 'nextchat',
}
let pasteBuf = null
export function onData(buf) {
  // a key during the intro just skips it (ctrl+c still goes through)
  if (vars.intro) { vars.intro = null; vars.fullRedraw = true; if (!buf.includes(3)) { render(); return } }
  let s = buf.toString('utf8')
  if (enterTimer && s.length) { clearTimeout(enterTimer); enterTimer = null; insert('\n') } // the "enter" was part of a paste
  if (pasteBuf !== null) {
    const end = s.indexOf('\x1b[201~')
    if (end < 0) { pasteBuf += s; return }
    insert(pasteBuf + s.slice(0, end)); pasteBuf = null; s = s.slice(end + 6)
  }
  for (let i = 0; i < s.length;) {
    const rest = s.slice(i)
    if (rest.startsWith('\x1b[200~')) {
      const end = rest.indexOf('\x1b[201~')
      if (end < 0) { pasteBuf = rest.slice(6); return }
      insert(rest.slice(6, end)); i += end + 6; continue
    }
    if (rest[0] === '\x1b') {
      let m
      if ((m = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(rest))) {
        const b = +m[1]
        const tabAt = (b === 0 || b === 1) && m[4] === 'M' && +m[3] === 1 ? vars.tabHits.find(h => +m[2] - 1 >= h.x0 && +m[2] - 1 < h.x1) : null
        if (b === 64) key('scrollup')
        else if (b === 65) key('scrolldown')
        else if (tabAt) key(tabAt.i < 0 ? 'tab:new' : b === 1 ? `tab:close:${tabAt.i}` : `tab:${tabAt.i}`)
        else if (b === 0 && m[4] === 'M' && !vars.ui && (vars.pop || vars.chips.some(c => c.y === +m[3] - 1 && +m[2] - 1 >= c.x0 && +m[2] - 1 < c.x1))) {
          const mx = +m[2] - 1, my = +m[3] - 1
          const chip = vars.chips.find(c => c.y === my && mx >= c.x0 && mx < c.x1)
          if (chip) { if (vars.pop?.key === chip.key) vars.pop = null; else openPop(chip.key) }
          else if (vars.pop.rows?.[my] != null && mx >= vars.pop.box.x && mx < vars.pop.box.x + vars.pop.box.w) { if (vars.pop.sel === vars.pop.rows[my]) applyPop(); else vars.pop.sel = vars.pop.rows[my] }
          else vars.pop = null
        }
        else if (b === 0 && m[4] === 'M' && vars.ui && !vars.ui.edit) panelClick(+m[3] - 1)
        else if (b === 0 && m[4] === 'M' && !vars.ui && !vars.msgs.some(x => x.role !== 'note') && welcomeRows[+m[3] - 1]) { const err = openChat(welcomeRows[+m[3] - 1]); if (err) note(err, true) }
        i += m[0].length; continue
      }
      if ((m = /^\x1b\[([0-9;?]*)([ -/]*)([@-~])/.exec(rest))) {
        const k = CSI[m[1] + m[3]] || CSI[m[3]] && !m[1] && CSI[m[3]]
        if (k) key(k)
        i += m[0].length; continue
      }
      if ((m = /^\x1bO([A-Za-z])/.exec(rest))) { const k = CSI[m[1]]; if (k) key(k); i += 3; continue }
      if (rest[1] === '\r' || rest[1] === '\n') { key('newline'); i += 2; continue }
      if (rest.length === 1) { key('esc'); i++; continue }
      if (rest[1] >= '1' && rest[1] <= '9') { key(`tab:${+rest[1] - 1}`); i += 2; continue }
      if (rest[1] === 'n' || rest[1] === 'N') { key('tab:new'); i += 2; continue }
      if (rest[1] === 'u' || rest[1] === 'U') { if (!vars.ui) command('/usage'); i += 2; continue }
      if (rest[1] === 'w' || rest[1] === 'W') { key('tab:close'); i += 2; continue }
      if (rest[1] === 'c' || rest[1] === 'C') { key('ctxpick'); i += 2; continue }
      if (rest[1] === 't' || rest[1] === 'T') { key('temppick'); i += 2; continue }
      if (rest[1] === 'b') { key('wordleft'); i += 2; continue }
      if (rest[1] === 'f') { key('wordright'); i += 2; continue }
      if (rest[1] === '\x7f') { key('ctrl-w'); i += 2; continue }
      i++ // lone escape before something else
      key('esc'); continue
    }
    const c = rest[0]
    const code = c.charCodeAt(0)
    if (c === '\r') { key(rest.length > 1 && i + 1 < s.length ? 'newline' : 'enter'); i++; continue } // text after the enter in one chunk: a paste
    if (c === '\n') { key('newline'); i++; continue }
    if (c === '\x7f' || c === '\b') { key('backspace'); i++; continue }
    if (c === '\t') { if (!vars.ui) completeCommand(); i++; continue }
    const ctrl = { 3: 'ctrl-c', 4: 'ctrl-d', 1: 'home', 5: 'end', 23: 'ctrl-w', 21: 'ctrl-u', 20: 'ctrl-t', 7: 'ctrl-g', 16: 'ctrl-p', 12: 'ctrl-l', 18: 'ctrl-r', 2: 'left', 6: 'right', 14: 'down', 15: 'ctrl-o', 19: 'ctrl-s', 25: 'ctrl-y', 11: 'ctrl-k', 26: 'undo', 31: 'undo' }[code]
    if (ctrl) { key(ctrl); i++; continue }
    if (code < 32) { i++; continue }
    const cp = rest.codePointAt(0)
    const ch = String.fromCodePoint(cp)
    vars.lastInput = Date.now()
    if (vars.pop && !vars.ui) vars.pop = null
    if (vars.ui) key('char', ch); else insert(ch)
    i += ch.length
  }
}
// @path completion, like Claude Code: tab finishes the file or folder name after an @ (relative to where lilith runs)
export function atToken() {
  const before = vars.input.slice(0, vars.cur).join('')
  const m = /(?:^|\s)@(?:"([^"]*)|([^\s"]*))$/.exec(before)
  if (!m) return null
  const quoted = m[1] != null, raw = quoted ? m[1] : m[2]
  return { quoted, raw, start: vars.cur - Array.from(raw).length - (quoted ? 1 : 0) } // start: just after the @
}
let pathMemo = { key: null, list: [] }
export function pathMatches(raw) {
  const cut = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\')) + 1
  const dirPart = raw.slice(0, cut), base = raw.slice(cut)
  if (pathMemo.key !== raw) {
    let dir = dirPart || '.'
    if (dir.startsWith('~')) dir = os.homedir() + dir.slice(1)
    const full = /^[A-Za-z]:[\\/]|^[\\/]/.test(dir) ? dir : join(process.cwd(), dir)
    let list = []
    try {
      const low = base.toLowerCase()
      list = readdirSync(full, { withFileTypes: true })
        .filter(d => d.name.toLowerCase().startsWith(low) && (base.startsWith('.') || !d.name.startsWith('.')) && d.name !== 'node_modules')
        .map(d => ({ name: d.name, dir: d.isDirectory() }))
        .sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name))
    } catch {}
    pathMemo = { key: raw, list }
  }
  return { dirPart, base, list: pathMemo.list }
}
function completePath(tok) {
  const { dirPart, base, list } = pathMatches(tok.raw)
  if (!list.length) return
  const one = list.length === 1 ? list[0] : null
  // several: finish as far as they all agree (ignoring case, like Windows does)
  const pre = list.map(x => x.name).reduce((a, b) => { let k = 0; while (k < a.length && k < b.length && a[k].toLowerCase() === b[k].toLowerCase()) k++; return a.slice(0, k) })
  if (!one && pre.length <= base.length) return // nothing to add: the hint line lists the choices
  const text = dirPart + (one ? one.name : pre) + (one?.dir ? '/' : '')
  const quote = tok.quoted || /\s/.test(text) // a name with spaces needs @"…"
  const rep = Array.from((quote ? '"' : '') + text + (one && !one.dir ? (quote ? '" ' : ' ') : ''))
  snap('')
  vars.input.splice(tok.start, vars.cur - tok.start, ...rep)
  vars.cur = tok.start + rep.length
}
export function completeCommand() {
  const tok = atToken()
  if (tok) { completePath(tok); return }
  const typed = vars.input.join('')
  if (!typed.startsWith('/') || typed.includes(' ')) return
  const m = allCommands().filter(([c]) => c.startsWith(typed.replace(/^\/\//, '/')))
  // one match: complete it; several: complete as far as they agree
  const pre = m.length ? m.map(([c]) => c).reduce((a, b) => { let k = 0; while (k < a.length && a[k] === b[k]) k++; return a.slice(0, k) }) : ''
  const full = m.length === 1 ? m[0][0] + ' ' : pre.length > typed.length ? pre : ''
  if (full) { vars.input = Array.from((typed.startsWith('//') ? '/' : '') + full); vars.cur = vars.input.length }
}
// lilith's commands, plus Claude Code's in the claude tab
export function allCommands() {
  if (tabKind() !== 'claude') return COMMANDS
  const own = new Set(COMMANDS.map(([c]) => c))
  return [...COMMANDS, ['/clear', 'fresh claude session (same as /new)'], ...ccCommands().filter(n => !own.has('/' + n) && n !== 'clear' && !n.startsWith('__')).map(n => ['/' + n, 'claude code'])]
}
