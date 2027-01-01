// panels: chats (ctrl+o), copy (ctrl+y), settings (ctrl+s)
import {
  vars, B, C, DEFAULTS, HER, IT, P, box, cell, cfg, chatMarkdown, clock, codeBlocks, copyText, deleteChat, detectEngine, exportChat, gb, info,
  inputLayout, isHer, listChats, mix, newChat, note, oneLine, openChat, placeSparkles, put, putCells, readChat, renameChat, sass, saveCfg, saveTabs,
  say, setMouse, shortModel, splitThink, strW, switchModel, tabAllows, tabKind, titleOf, toCells, trunc, wrapCells,
} from './index.mjs'

// a panel takes over the chat side until esc. ui = { kind, sel, top, edit?, pick?, confirm?, flash? }
vars.ui = null
export const PANEL_KEYS = { 'ctrl-o': 'chats', 'ctrl-y': 'copy', 'ctrl-s': 'settings' }
function flash(text, err = false) { if (vars.ui) vars.ui.flash = { text, err, until: vars.t + 30 } }
async function copyAndFlash(text, what) {
  const ok = await copyText(text)
  flash(ok ? `copied ${what} ✧` : 'could not reach the clipboard', !ok)
  if (ok) say(sass(HER.done, 'copied~ ♡'))
}

// --- settings
const onOff = v => (v ? 'on' : 'off')
const BOOL = [true, false]
export const tok = v => (v >= 1024 && v % 1024 === 0 ? `${v / 1024}k` : String(v))
const SETTINGS = [
  { sec: 'model' },
  { key: 'model', label: 'Model', pick: true, show: v => shortModel(v) || 'none', help: 'enter to pick one. switching unloads the others to free VRAM.' },
  { key: 'ctx', label: 'Context window', values: [null, 2048, 4096, 8192, 16384, 32768, 65536, 131072], show: v => (v ? `${tok(v)} tokens` : 'model default'), help: 'how much text the model can see at once (your chat + web pages). bigger needs more VRAM; applies on the next message.' },
  { key: 'memory', label: 'Chat memory', values: [0, 2, 4, 6, 10, 16, 24], show: v => (v ? `last ${v} messages` : 'whole chat'), help: 'how much of this chat is sent with each message. fewer = faster and fits small contexts, but she forgets older messages.' },
  { key: 'system', label: 'System prompt', text: true, multi: true, show: v => oneLine(v) || 'none', help: 'standing instructions sent before every chat. enter to edit, alt+enter for a new line, r to clear.' },
  { key: 'think', label: 'Thinking', values: [null, true, false], show: v => (v === null ? 'auto (model default)' : onOff(v)), help: 'for thinking models. off is much faster; auto if you get "does not support thinking".' },
  { key: 'showThinking', label: 'Show thinking', values: BOOL, show: onOff, help: 'show the thinking in full under each reply (ctrl+t).' },
  { sec: 'sampling' },
  { key: 'temperature', label: 'Temperature', values: [null, 0, 0.2, 0.4, 0.6, 0.7, 0.8, 1, 1.2, 1.5, 2], show: v => (v == null ? 'model default' : String(v)), help: 'randomness. low = focused and repeatable, high = creative and loose.' },
  { key: 'top_p', label: 'Top P', values: [null, 0.5, 0.7, 0.8, 0.9, 0.95, 1], show: v => (v == null ? 'model default' : String(v)), help: 'only pick from the most likely words that add up to this share.' },
  { key: 'top_k', label: 'Top K', values: [null, 1, 10, 20, 40, 64, 100], show: v => (v == null ? 'model default' : String(v)), help: 'only pick from this many most likely words.' },
  { key: 'repeat_penalty', label: 'Repeat penalty', values: [null, 1, 1.05, 1.1, 1.15, 1.2, 1.3], show: v => (v == null ? 'model default' : String(v)), help: 'pushes the model away from repeating itself. 1 = off.' },
  { key: 'num_predict', label: 'Max reply length', values: [null, 256, 512, 1024, 2048, 4096, 8192], show: v => (v == null ? 'no limit' : `${v} tokens`), help: 'cuts replies off after this many tokens (thinking counts too).' },
  { key: 'keep_alive', label: 'Keep model loaded', values: [null, '1m', '5m', '30m', '1h', -1, 0], show: v => (v == null ? 'ollama default (5m)' : v === -1 ? 'forever' : v === 0 ? 'unload after each reply' : v), help: 'how long the model stays in VRAM after a reply.' },
  { sec: 'internet' },
  { key: 'web', label: 'Web access', values: [true, 'always', false], show: v => (v === 'always' ? 'always search first' : v ? 'on (model decides)' : 'off'), help: 'on: the model searches when it wants. always: every message is searched first.' },
  { key: 'searxng', label: 'SearXNG address', text: true, show: v => v || 'auto (127.0.0.1:8888)', help: 'your local search engine. r resets it to auto.', apply: () => detectEngine() },
  { sec: 'look' },
  { key: 'mascot', label: 'Mascot', values: ['her', 'classic'], show: v => v, help: 'lilith or the classic mascot.', apply: () => { vars.fullRedraw = true; if (!isHer()) placeSparkles(vars.sprite) } },
  { key: 'intro', label: 'Startup intro', values: BOOL, show: onOff, help: 'the glitchy LILITH logo when she opens. any key skips it.' },
  { key: 'sass', label: 'Sass', values: BOOL, show: onOff, help: 'the model answers in her voice too (and swears).' },
  { key: 'cursive', label: 'Italic text', values: BOOL, show: onOff, help: 'slanted text in the chat, labels and notes. off = everything upright.', apply: () => { vars.fullRedraw = true } },
  { key: 'glass', label: 'See-through background', values: BOOL, show: onOff, help: 'lets a translucent terminal profile show through.', apply: () => { vars.fullRedraw = true } },
  { key: 'glasses', label: 'Her glasses', values: BOOL, show: onOff, help: 'ctrl+g' },
  { key: 'mouse', label: 'Mouse', values: BOOL, show: v => (v ? 'on (wheel scrolls, click picks)' : 'off (drag selects text)'), help: 'with the mouse on, hold shift and drag to select text.', apply: () => setMouse() },
  { sec: 'chats' },
  { key: 'resumeOnStart', label: 'Open last chat on start', values: BOOL, show: onOff, help: 'start where you left off instead of a fresh chat.' },
  { key: 'ding', label: 'Ding when a long reply is done', values: BOOL, show: onOff, help: 'rings the terminal bell when a reply took over 15 seconds, so you can look away.' },
]
function stepSetting(s, dir) {
  const vals = s.values, cur = cfg[s.key]
  let i = vals.findIndex(v => v === cur)
  if (i < 0) { // a value typed with a command, e.g. /ctx 12000: step from where it would sit
    const j = typeof cur === 'number' ? vals.findIndex(v => typeof v === 'number' && v > cur) : -1
    i = j < 0 ? (dir > 0 ? -1 : vals.length) : dir > 0 ? j - 1 : j
  }
  cfg[s.key] = vals[(i + dir + vals.length * 2) % vals.length]
  saveCfg(); s.apply?.()
}
function activateSetting(s) {
  if (s.pick) {
    if (!info.models.length) { flash('no models found. is ollama running?', true); return }
    const items = info.models.filter(m => tabAllows(m.name)).map(m => ({ label: m.name, meta: `${m.details?.parameter_size || '?'} · ${m.details?.quantization_level || '?'} · ${m.claude ? 'your claude plan' : gb(m.size)}`, value: m.name }))
    vars.ui.pick = { title: tabKind() === 'claude' ? 'pick a claude model' : 'pick a local model', items, sel: Math.max(0, items.findIndex(x => x.value === cfg.model)), top: 0,
      done: name => { if (name !== cfg.model) { if (vars.gen) vars.gen.ctrl.abort(); cfg.model = name; if (tabKind() === 'claude') cfg.claudeModel = name; else cfg.chatModel = name; saveCfg(); saveTabs(); say(sass(HER.switched(shortModel(name)), `switched to ${shortModel(name)} ✧`)); switchModel(name) } } }
    return
  }
  if (s.text) {
    vars.ui.edit = { label: s.label, buf: Array.from(cfg[s.key] || ''), cur: Array.from(cfg[s.key] || '').length, multi: s.multi,
      done: v => { cfg[s.key] = s.multi ? v.trim() : oneLine(v); saveCfg(); s.apply?.(); flash(`${s.label.toLowerCase()} saved`) } }
    return
  }
  stepSetting(s, 1)
}

// --- copy: every message, newest last
function copyItems() {
  return vars.msgs.filter(m => m.role === 'user' || (m.role === 'assistant' && m.content) || (m.shell && !m.shell.running)).map(m => {
    if (m.shell) return { who: 'shell', user: false, text: m.content, code: m.shell.out ? [m.shell.out] : [], thinking: '' }
    const text = m.role === 'user' ? m.content : splitThink(m).content
    return { who: m.role === 'user' ? 'you' : shortModel(m.model), user: m.role === 'user', text, code: codeBlocks(text), thinking: m.role === 'user' ? '' : splitThink(m).thinking }
  }).filter(x => x.text.trim())
}

// --- chats
export const when = ms => {
  const d = new Date(ms), now = new Date()
  if (d.toDateString() === now.toDateString()) return clock(ms)
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
}
function chatView() {
  const f = (vars.ui.filter || '').toLowerCase().trim()
  return f ? vars.ui.list.filter(c => c.title.toLowerCase().includes(f) || c.text.includes(f)) : vars.ui.list
}

export function openPanel(kind) {
  if (kind === 'copy') {
    const items = copyItems()
    if (!items.length) { note('nothing to copy yet'); return }
    vars.ui = { kind, items, sel: items.length - 1, top: 0 }
  } else if (kind === 'chats') {
    const list = listChats()
    vars.ui = { kind, list, filter: '', marked: new Set(), sel: Math.max(0, list.findIndex(c => c.id === vars.chat.id)), top: 0 }
  } else vars.ui = { kind, sel: SETTINGS.findIndex(s => s.key), top: 0 }
}
const panelLen = () => !vars.ui ? 0 : vars.ui.pick ? vars.ui.pick.items.length : vars.ui.kind === 'copy' ? vars.ui.items.length : vars.ui.kind === 'chats' ? chatView().length : SETTINGS.length
function moveSel(d, abs = null) {
  const u = vars.ui.pick || vars.ui, n = panelLen()
  if (!n) return
  let s = Math.max(0, Math.min(n - 1, abs ?? u.sel + d))
  if (!vars.ui.pick && vars.ui.kind === 'settings') { // skip the section headings
    const dir = d < 0 ? -1 : 1
    while (SETTINGS[s]?.sec) { s += dir; if (s < 0 || s >= n) { s = u.sel; break } }
  }
  u.sel = s
}

function editKey(k, ch) {
  const e = vars.ui.edit
  const changed = () => e.change?.(e.buf.join(''))
  switch (k) {
    case 'char': e.buf.splice(e.cur, 0, ch); e.cur++; changed(); return
    case 'newline': if (e.multi) { e.buf.splice(e.cur, 0, '\n'); e.cur++ } return
    case 'backspace': if (e.cur > 0) { e.buf.splice(e.cur - 1, 1); e.cur--; changed() } return
    case 'delete': if (e.cur < e.buf.length) { e.buf.splice(e.cur, 1); changed() } return
    case 'left': e.cur = Math.max(0, e.cur - 1); return
    case 'right': e.cur = Math.min(e.buf.length, e.cur + 1); return
    case 'home': e.cur = 0; return
    case 'end': e.cur = e.buf.length; return
    case 'ctrl-u': e.buf = []; e.cur = 0; changed(); return
    case 'enter': vars.ui.edit = null; e.done(e.buf.join('')); return
    case 'esc': case 'ctrl-c': vars.ui.edit = null; e.cancel?.(); return
  }
}

export function panelKey(k, ch = '') {
  if (k === 'ctrl-l') { vars.fullRedraw = true; return }
  if (vars.ui.edit) return editKey(k, ch)
  if (vars.ui.confirm) { // delete asks twice
    const c = vars.ui.confirm; vars.ui.confirm = null
    if (ch === 'd' || ch === 'y') {
      const ids = c.ids || [c.id]
      for (const id of ids) deleteChat(id)
      vars.ui.marked?.clear(); vars.ui.list = listChats(); moveSel(0)
      flash(c.ids ? `deleted ${ids.length} chats` : `deleted “${c.title}”`)
    } else flash(c.ids ? 'kept them' : 'kept it')
    return
  }
  const n = panelLen(), page = Math.max(3, vars.H - 14)
  switch (k) {
    case 'up': case 'scrollup': moveSel(-1); return
    case 'down': case 'scrolldown': moveSel(1); return
    case 'pgup': moveSel(-page); return
    case 'pgdn': moveSel(page); return
    case 'home': moveSel(1, 0); return
    case 'end': moveSel(-1, n - 1); return
    case 'esc': case 'ctrl-c':
      if (vars.ui.pick) vars.ui.pick = null
      else if (vars.ui.kind === 'chats' && vars.ui.filter) { vars.ui.filter = ''; vars.ui.sel = 0 }
      else if (vars.ui.kind === 'chats' && vars.ui.marked.size) { vars.ui.marked.clear(); flash('unmarked all') }
      else vars.ui = null
      return
  }
  if (vars.ui.pick) {
    if (k === 'enter') { const p = vars.ui.pick; vars.ui.pick = null; p.done(p.items[p.sel].value) }
    return
  }
  const key = k === 'char' ? ch.toLowerCase() : k
  if (vars.ui.kind === 'settings') {
    const s = SETTINGS[vars.ui.sel]
    if (!s || s.sec) return
    if (key === 'left' && s.values) stepSetting(s, -1)
    else if ((key === 'right' || key === ' ') && s.values) stepSetting(s, 1)
    else if (key === 'enter' || key === 'right' || key === ' ') activateSetting(s)
    else if (key === 'r' || key === 'backspace' || key === 'delete') {
      cfg[s.key] = DEFAULTS[s.key]; saveCfg(); s.apply?.(); flash(`${s.label.toLowerCase()} reset to ${s.show(cfg[s.key])}`)
    }
    return
  }
  if (vars.ui.kind === 'copy') {
    const it = vars.ui.items[vars.ui.sel]
    if (!it) return
    if (key === 'enter') copyAndFlash(it.text, `${it.user ? 'your message' : 'the reply'} (${it.text.split('\n').length} lines)`)
    else if (key === 'c') it.code.length ? copyAndFlash(it.code.join('\n\n'), it.code.length > 1 ? `${it.code.length} code blocks` : 'the code block') : flash('no code in this message', true)
    else if (/^[1-9]$/.test(key)) { const b = it.code[+key - 1]; b ? copyAndFlash(b, `code block ${key}`) : flash(`there's no code block ${key}`, true) }
    else if (key === 't') it.thinking ? copyAndFlash(it.thinking, 'the thinking') : flash('no thinking in this message', true)
    else if (key === 'a') copyAndFlash(chatMarkdown(vars.msgs, vars.chat.title || titleOf(vars.msgs)), 'the whole chat as markdown')
    else if (key === 'e' && !it.user) { vars.ui = null; vars.input = Array.from(it.text); vars.cur = vars.input.length } // put it in the input box to quote or edit
    return
  }
  // chats
  const view = chatView(), c = view[vars.ui.sel]
  if (key === 'n') { vars.ui = null; newChat(); return }
  if (key === 'a' && view.length) { // mark everything shown (the search results, if searching); again to unmark
    const all = view.every(v => vars.ui.marked.has(v.id))
    for (const v of view) all ? vars.ui.marked.delete(v.id) : vars.ui.marked.add(v.id)
    flash(all ? 'unmarked all' : `marked ${view.length} chat${view.length === 1 ? '' : 's'} · d deletes them`)
    return
  }
  if (key === 'd' && vars.ui.marked.size) {
    const ids = [...vars.ui.marked].filter(id => vars.ui.list.some(x => x.id === id))
    if (ids.length) { vars.ui.confirm = { ids, title: `${ids.length} chat${ids.length === 1 ? '' : 's'}` }; return }
    vars.ui.marked.clear()
  }
  if (key === '/' || key === 'f') {
    const before = vars.ui.filter
    vars.ui.edit = { label: 'search chats', buf: Array.from(vars.ui.filter), cur: vars.ui.filter.length, change: v => { vars.ui.filter = v; vars.ui.sel = 0 }, done: () => {}, cancel: () => { vars.ui.filter = before; vars.ui.sel = 0 } }
    return
  }
  if (!c) return
  if (key === ' ') { vars.ui.marked.has(c.id) ? vars.ui.marked.delete(c.id) : vars.ui.marked.add(c.id); moveSel(1); return }
  if (key === 'enter') { const err = c.id === vars.chat.id ? '' : openChat(c.id); if (err) flash(err, true); else vars.ui = null }
  else if (key === 'r') vars.ui.edit = { label: 'rename chat', buf: Array.from(c.title), cur: Array.from(c.title).length, done: v => { renameChat(c.id, v); vars.ui.list = listChats(); flash('renamed ✧') } }
  else if (key === 'd') vars.ui.confirm = c
  else if (key === 'e') { const f = exportChat(c.id); flash(f ? `saved ${f.split(/[\\/]/).pop()} in chats\\` : 'nothing to save', !f) }
  else if (key === 'c') { const j = c.id === vars.chat.id ? { msgs: vars.msgs, title: vars.chat.title } : readChat(c.id); j?.msgs ? copyAndFlash(chatMarkdown(j.msgs, j.title), 'the chat as markdown') : flash("couldn't read it", true) }
}
export function panelClick(y) {
  const i = vars.ui.rowAt?.[y]
  if (i == null) return
  const u = vars.ui.pick || vars.ui
  if (u.sel === i) panelKey('enter'); else u.sel = i
}

// --- drawing
export const HL = mix(C.bg, C.rose, 0.2)
function keepVisible(u, height, n) {
  if (u.sel < u.top) u.top = u.sel
  if (u.sel >= u.top + height) u.top = u.sel - height + 1
  u.top = Math.max(0, Math.min(u.top, Math.max(0, n - height)))
  return u.top
}
function fillRow(x, y, w, bg) { for (let i = 0; i < w; i++) cell(x + i, y, ' ', C.ghost, bg) }
function rule(ix, y, inner, label = '') {
  let x = label ? put(ix, y, `† ${label} `, C.lav, null, IT, ix + inner) : ix
  put(x, y, '─'.repeat(Math.max(0, ix + inner - x)), mix(C.faint, C.bg, 0.2), null, 0, ix + inner)
}
// a row: text on the left, meta on the right, highlighted when selected
function row(ix, y, inner, sel, left, right = '', lfg = C.ghost, at = 0) {
  if (sel) fillRow(ix - 1, y, inner + 2, HL)
  const bg = sel ? HL : null
  put(ix, y, sel ? '❯' : ' ', C.rose, bg, B)
  const rw = right ? strW(right) + 2 : 0
  put(ix + 2, y, trunc(left, Math.max(4, inner - 2 - rw)), sel ? C.bright : lfg, bg, at, ix + inner - rw)
  if (right) put(ix + inner - rw + 2, y, right, sel ? C.ghost : C.dim, bg, 0, ix + inner)
}
// the text field shown at the bottom while typing in a panel; returns the row above it
function drawEdit(ix, inner, bottom) {
  const e = vars.ui.edit
  const lay = inputLayout(inner - 2, e.buf, e.cur)
  const rows = Math.min(6, lay.rows.length)
  const first = Math.max(0, Math.min(lay.cr - rows + 1, lay.rows.length - rows))
  const top = bottom - rows + 1
  rule(ix, top - 1, inner, e.label + (e.multi ? ' · enter save · alt+enter new line · esc cancel' : ' · enter save · esc cancel'))
  for (let r = 0; r < rows; r++) {
    fillRow(ix - 1, top + r, inner + 2, P.inputBg)
    if (r === 0) put(ix, top, '❯', C.rose, null, B)
    putCells(ix + 2, top + r, lay.rows[first + r] || [], ix + inner)
  }
  const cy = top + lay.cr - first, cx = ix + 2 + lay.cc
  if (cy >= top && cy < top + rows && cx < ix + inner) cell(cx, cy, vars.CH[cy * vars.W + cx] || ' ', C.bg, C.rose)
  return top - 2
}
function footer(ix, inner, hint) {
  const f = vars.ui.flash && vars.t < vars.ui.flash.until ? vars.ui.flash : null
  if (vars.ui.confirm) put(ix, vars.H - 2, trunc(vars.ui.confirm.ids ? `delete ${vars.ui.confirm.title}? press d again to delete them, any other key keeps them` : `delete “${vars.ui.confirm.title}”? press d again to delete, any other key keeps it`, inner), C.blood, null, B, ix + inner)
  else put(ix, vars.H - 2, trunc(f ? f.text : hint, inner), f ? (f.err ? C.blood : C.gold) : C.dim, null, f ? IT : 0, ix + inner)
}

export function drawPanel(x0) {
  const w = vars.W - x0, inner = w - 4, ix = x0 + 2
  vars.ui.rowAt = {}
  const titles = { chats: ['† chats †', `${vars.ui.list?.length ?? 0} saved`], copy: ['† copy †', `${vars.ui.items?.length ?? 0} messages`], settings: ['† settings †', 'saved as you go'] }
  box(x0, 0, w, vars.H, ...titles[vars.ui.kind])
  let bottom = vars.H - 4
  if (vars.ui.edit) bottom = drawEdit(ix, inner, vars.H - 4)
  if (vars.ui.pick) return drawPick(ix, inner, bottom)
  if (vars.ui.kind === 'chats') drawChats(ix, inner, bottom)
  else if (vars.ui.kind === 'copy') drawCopy(ix, inner, bottom)
  else drawSettings(ix, inner, bottom)
}

function drawPick(ix, inner, bottom) {
  const p = vars.ui.pick
  rule(ix, 2, inner, p.title)
  const y0 = 3, height = bottom - y0 + 1
  const top = keepVisible(p, height, p.items.length)
  p.items.slice(top, top + height).forEach((it, k) => {
    const i = top + k, y = y0 + k
    vars.ui.rowAt[y] = i
    row(ix, y, inner, i === p.sel, (it.value === cfg.model ? '✦ ' : '  ') + it.label, it.meta)
  })
  footer(ix, inner, '↑↓ choose · enter pick · esc back')
}

function drawChats(ix, inner, bottom) {
  const view = chatView()
  const nm = vars.ui.marked.size
  const head = (vars.ui.filter ? `search: “${vars.ui.filter}” · ${view.length} found` : vars.chat.id ? `this chat: ${vars.chat.title}` : 'this chat is new (saved after the first reply)') + (nm ? ` · † ${nm} marked` : '')
  put(ix, 2, trunc(head, inner), nm ? C.blood : vars.ui.filter ? C.gold : C.lav, null, IT, ix + inner)
  rule(ix, 3, inner)
  const y0 = 4, height = bottom - y0 + 1
  if (!view.length) put(ix + 2, y0 + 1, vars.ui.filter ? 'no chat matches. esc clears the search.' : 'no saved chats yet. they appear here after the first reply.', C.dim, null, IT, ix + inner)
  const top = keepVisible(vars.ui, height, view.length)
  view.slice(top, top + height).forEach((c, k) => {
    const i = top + k, y = y0 + k
    vars.ui.rowAt[y] = i
    const meta = `${c.n} msg · ${shortModel(c.model).slice(0, 18)} · ${when(c.saved)}`
    const mk = vars.ui.marked.has(c.id)
    row(ix, y, inner, i === vars.ui.sel, (mk ? '† ' : c.id === vars.chat.id ? '✦ ' : '  ') + c.title, meta, mk ? C.blood : c.id === vars.chat.id ? C.rose : C.ghost)
  })
  if (view.length > height) put(ix + inner - 12, bottom + 1, `${vars.ui.sel + 1}/${view.length}`.padStart(12), C.faint, null, 0, ix + inner)
  footer(ix, inner, nm
    ? `${nm} marked · space mark · a all · d delete marked · esc unmark`
    : 'enter open · space mark · a all · n new · r rename · d delete · / search · e export · c copy · esc close')
}

function drawCopy(ix, inner, bottom) {
  const items = vars.ui.items, it = items[vars.ui.sel]
  const listH = Math.max(3, Math.min(items.length, Math.floor((bottom - 2) * 0.4)))
  const y0 = 2
  const top = keepVisible(vars.ui, listH, items.length)
  items.slice(top, top + listH).forEach((m, k) => {
    const i = top + k, y = y0 + k
    vars.ui.rowAt[y] = i
    const tags = [m.code.length && `${m.code.length} code`, `${m.text.split('\n').length} ln`].filter(Boolean).join(' · ')
    row(ix, y, inner, i === vars.ui.sel, `${m.user ? 'you' : '☾ ' + m.who}: ${oneLine(m.text)}`, tags, m.user ? C.lav : C.ghost)
  })
  // preview of the selected message, as it will be copied
  const py = y0 + listH + 1
  rule(ix, py, inner, 'preview')
  const lines = []
  for (const raw of it.text.split('\n')) for (const l of wrapCells(toCells(raw, C.ghost), inner - 2)) lines.push(l)
  const room = bottom - py
  lines.slice(0, room).forEach((l, k) => putCells(ix + 2, py + 1 + k, l, ix + inner))
  if (lines.length > room && room > 0) {
    fillRow(ix, py + room, inner, C.bg)
    put(ix + 2, py + room, `… ${lines.length - room + 1} more lines`, C.dim, null, IT, ix + inner)
  }
  const code = it.code.length ? ` · c code${it.code.length > 1 ? ` · 1-${Math.min(9, it.code.length)} one block` : ''}` : ''
  footer(ix, inner, `enter copy${code}${it.thinking ? ' · t thinking' : ''} · a whole chat${it.user ? '' : ' · e to input box'} · esc close`)
}

function drawSettings(ix, inner, bottom) {
  const s = SETTINGS[vars.ui.sel]
  // help for the selected setting sits above the footer
  const help = wrapCells(toCells(s?.help || '', C.dim, IT), inner - 2).slice(0, 2)
  const helpTop = bottom - help.length + 1
  help.forEach((l, k) => putCells(ix + 2, helpTop + k, l, ix + inner))
  const y0 = 2, height = helpTop - 1 - y0
  const top = keepVisible(vars.ui, height, SETTINGS.length)
  const labelW = Math.min(26, Math.max(16, Math.floor(inner * 0.4)))
  SETTINGS.slice(top, top + height).forEach((it, k) => {
    const i = top + k, y = y0 + k
    if (it.sec) { rule(ix, y, inner, it.sec); return }
    vars.ui.rowAt[y] = i
    const sel = i === vars.ui.sel, bg = sel ? HL : null
    if (sel) fillRow(ix - 1, y, inner + 2, HL)
    put(ix, y, sel ? '❯' : ' ', C.rose, bg, B)
    put(ix + 2, y, it.label.padEnd(labelW), sel ? C.bright : C.ghost, bg, 0, ix + inner)
    const changed = cfg[it.key] !== DEFAULTS[it.key]
    const val = trunc(it.show(cfg[it.key]), Math.max(4, inner - labelW - 8))
    const vx = ix + 2 + labelW
    if (sel && it.values) put(put(put(vx, y, '‹ ', C.rose, bg, B), y, val, C.bright, bg, B), y, ' ›', C.rose, bg, B)
    else put(vx, y, val + (sel && (it.text || it.pick) ? '  ↵' : ''), changed ? C.rose : C.lav, bg, sel ? B : 0, ix + inner)
  })
  footer(ix, inner, '↑↓ move · ←→ change · enter edit/pick · r reset · esc close')
}
