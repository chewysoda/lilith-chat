// drawing
import os from 'node:os'
import { elapsed } from '../quips.mjs'
import {
  vars, B, C, CCT, DEFAULTS, ENGINE_NAME, IT, MAX_TABS, P, allCommands, atToken, big, box, caps, cell, cfg, chipText, claudeCtx, clock, countFiles,
  cw, drawMascot, drawPanel, engine, highlight, info, isClaude, isHer, isLlama, levelColor, limitNow, llamaProc, messageLines, mix, modelInfo,
  oneLine, pathMatches, pctStr, permName, planPeak, portraitRows, portraitW, put, putCells, queueOf, recentChats, shortModel, speech, strW,
  swatchCells, swatchEnds, tabIdx, tabKind, tabs, toCells, trunc, untilStr, when, wrapCells,
} from './index.mjs'

export const gb = b => (b / 1024 ** 3).toFixed(1) + ' GB'
export const kfmt = n => (n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n))
function upt(sec) {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60)
  return [d && `${d}d`, h && `${h}h`, `${m}m`].filter(Boolean).join(' ')
}
// a smooth bar: eighth-blocks on a dim track, shading lavender → rose (rose → red when nearly full)
const EIGHTHS = ' ▏▎▍▌▋▊▉█'
function bar(frac, width) {
  frac = Math.max(0, Math.min(1, frac || 0))
  const track = mix(C.bg, C.faint, 0.75), units = Math.round(frac * width * 8), segs = []
  for (let i = 0; i < width; i++) {
    const u = Math.max(0, Math.min(8, units - i * 8)), k = width > 1 ? i / (width - 1) : 0
    segs.push({ t: EIGHTHS[u], fg: frac > 0.85 ? mix(C.rose, C.blood, k) : mix(C.lav, C.rose, k), bg: track })
  }
  return segs
}
// a sparkline of recent values; max null = scale to the biggest value
const SPARK = '▁▂▃▄▅▆▇█'
function spark(vals, width, max = 100) {
  const v = vals.slice(-width), m = max ?? Math.max(1, ...v)
  return [{ t: '·'.repeat(width - v.length), fg: C.faint },
    ...v.map(x => { const k = Math.max(0, Math.min(1, x / m)); return { t: SPARK[Math.round(k * 7)], fg: mix(C.lav, C.rose, k) } })]
}

// moon phase for the clock row: 0 = new, 0.5 = full (synodic month counted from a known new moon)
function moon(ms = Date.now()) {
  const k = ((((ms - Date.UTC(2000, 0, 6, 18, 14)) / 864e5 / 29.530588853) % 1) + 1) % 1
  const i = Math.round(k * 8) % 8
  return { k, name: ['new moon', 'waxing crescent', 'first quarter', 'waxing gibbous', 'full moon', 'waning gibbous', 'last quarter', 'waning crescent'][i], icon: ['○', '☽', '◐', '◉', '●', '◉', '◑', '☾'][i] }
}
// a line from her under the name plate, changing every ten minutes
const TAGLINES = ['the night is young, darling', 'sleep is for mortals', 'your gpu is my altar', 'powered by spite & silicon', 'speak softly, compute loudly',
  'black coffee, blacker terminal', 'i read the whole internet. twice.', 'all tokens lead to me', 'mascara on, fans spinning', 'no cloud. just shadows.']
const CUTE_TAGLINES = ['hi hi~ ready when you are', 'beep boop, local & cozy', 'tiny model, big heart', 'snacks for your gpu ♡']
const spaced = s => [...s.toUpperCase()].join(' ') // "S Y S T E M"

function infoRows(valW) {
  const rows = []
  const kv = (k, icon, ...v) => rows.push({ k, icon, v })
  const v = (t, fg = C.ghost) => ({ t, fg })
  const sec = (name, glyph) => rows.push({ section: name, glyph })
  const bw = Math.max(6, Math.min(14, valW - 14))
  const pct = n => v(` ${String(Math.round(n)).padStart(3)}%`, C.lav)
  const now = new Date(), mo = moon()
  sec('system', '†')
  kv('os', '◈', v(info.os))
  kv('kernel', '◈', v(info.kernel))
  kv('uptime', '◈', v(upt(os.uptime())))
  kv('time', '◈', v(`${now.toLocaleDateString('en', { weekday: 'short' })} ${now.getDate()} ${now.toLocaleDateString('en', { month: 'short' })} · ${clock(now)}`.toLowerCase()), v(` · ${mo.icon} ${mo.name}`, C.lav))
  sec('hardware', '‡')
  kv('cpu', '◆', v(info.cpu), v(` · ${info.threads} threads`, C.dim))
  kv('', '', ...spark(info.cpuHist, bw), pct(info.cpuPct))
  if (info.gpu) {
    kv('gpu', '◆', v(info.gpuName), v(` · ${info.gpu.temp}°C${Number.isFinite(info.gpu.power) ? ` · ${Math.round(info.gpu.power)}W` : ''}`, C.dim))
    kv('', '', ...spark(info.gpuHist, bw), pct(info.gpu.util))
    kv('vram', '◆', ...bar(info.gpu.used / info.gpu.total, bw), v(` ${info.gpu.used.toFixed(1)}/${info.gpu.total.toFixed(0)} GiB`))
  } else if (info.gpuName) kv('gpu', '◆', v(info.gpuName))
  const used = (os.totalmem() - os.freemem()) / 1024 ** 3, tot = os.totalmem() / 1024 ** 3
  kv('memory', '◆', ...bar(used / tot, bw), v(` ${used.toFixed(1)}/${tot.toFixed(0)} GiB`))
  sec('model', '☾')
  kv('ollama', '◇', info.offline ? v('offline', C.blood) : v(info.ollama ? `v${info.ollama} · ${info.models.length} models` : 'connecting…'))
  kv('model', '◇', v(shortModel(cfg.model) || 'none', C.rose))
  const mi = modelInfo(cfg.model)
  if (mi) kv('params', '◇', v(`${mi.details?.parameter_size || '?'} · ${mi.details?.quantization_level || '?'} · ${mi.claude ? 'your claude plan' : gb(mi.size)}`))
  const ps = info.ps.find(p => p.name === cfg.model)
  if (isClaude(cfg.model)) {
    // claude tab: plan windows and this chat's context instead of ollama, VRAM and num_ctx
    rows.splice(rows.findIndex(r => r.section === 'model') + 1) // drop the ollama/model/params rows above
    kv('model', '◇', v(shortModel(cfg.model), C.rose), v(' · your claude plan', C.dim))
    const L = cfg.claudeLimits
    const lim = (name, lw) => {
      const n = limitNow(lw)
      if (!n) return kv(name, '◇', v('—', C.dim))
      if (n.reset) return kv(name, '◇', v('reset · fresh', C.teal))
      kv(name, '◇', ...bar(n.used ?? 0, bw), v(` ${pctStr(n.used)}`, levelColor(n.used)), v(n.resets ? ` · ${untilStr(n.resets)}` : '', C.dim))
    }
    if (L) { lim('5-hour', L.five); lim('7-day', L.week) }
    else kv('plan', '◇', v('shows after the first reply', C.dim))
    kv('speed', '◇', v(info.speed ? `${info.speed.toFixed(1)} tok/s ` : '—'), v(info.ttft != null ? ` · ${info.ttft.toFixed(2)}s` : '', C.dim))
    const { used, max } = claudeCtx()
    if (used && max) kv('context', '◇', ...bar(used / max, bw), v(` ${kfmt(used)}/${big(max)}`, levelColor(used / max)))
    else kv('context', '◇', v(used ? kfmt(used) : '—'), v(max ? ` / ${big(max)} tok` : ' tok', C.dim))
    if (vars.chat.claude?.turns) kv('session', '◇', v(`${vars.chat.claude.turns} repl${vars.chat.claude.turns === 1 ? 'y' : 'ies'}`), v(` · ~$${(vars.chat.claude.cost || 0).toFixed(2)} api-equiv`, C.dim))
    // (the chat's title is on its tab, so the chats row makes way for the permission mode)
    const pm = permName()
    kv('perms', '◇', v(pm, pm === 'bypass' ? C.gold : C.teal), v(pm === 'bypass' ? ' · no questions asked · /perm' : ' · /perm to change', C.dim))
    return rows
  }
  if (isLlama(cfg.model)) {
    const up = llamaProc?.name === cfg.model
    kv('loaded', '◇', up ? v(llamaProc.ready ? 'llama.cpp · GPU' : 'loading…', llamaProc.ready ? C.teal : C.gold) : v('asleep · wakes when you talk', C.dim), v(up ? ` · ctx ${kfmt(llamaProc.ctx)}` : ''))
  } else if (ps) {
    const pct = ps.size ? Math.round((ps.size_vram / ps.size) * 100) : 0
    kv('loaded', '◇', v(pct >= 100 ? '100% GPU' : pct <= 0 ? '100% CPU' : `${pct}% GPU / ${100 - pct}% CPU`, pct >= 100 ? C.teal : C.gold), v(ps.context_length ? ` · ctx ${kfmt(ps.context_length)}` : ''))
  } else kv('loaded', '◇', v(vars.gen ? 'loading…' : 'asleep · wakes when you talk', C.dim))
  kv('speed', '◇', v(info.speed ? `${info.speed.toFixed(1)} tok/s ` : '—'), ...(info.speedHist.length > 1 ? spark(info.speedHist, Math.min(8, info.speedHist.length), null) : []), v(info.ttft != null ? ` · ${info.ttft.toFixed(2)}s` : '', C.dim))
  if (info.ctx && cfg.ctx) kv('context', '◇', ...bar(info.ctx / cfg.ctx, bw), v(` ${kfmt(info.ctx)}/${kfmt(cfg.ctx)}`))
  else kv('context', '◇', v('—'), v(cfg.ctx ? ` / ${kfmt(cfg.ctx)} tok` : ' tok', C.dim))
  const noTools = caps.has(cfg.model) && !caps.get(cfg.model).includes('tools')
  kv('web', '◇', cfg.web ? (noTools ? v('on · model has no tools', C.gold) : v(`${cfg.web === 'always' ? 'always' : 'on'} · ${ENGINE_NAME[engine]}`, C.teal)) : v('off', C.dim),
    v(cfg.think === null ? '' : ` · think ${cfg.think ? 'on' : 'off'}`, C.dim))
  if (cfg.study) kv('study', '◇', v(trunc(cfg.study, 28), C.teal))
  kv('chats', '◇', v(`${recentChats().length} saved`), v(vars.chat.id ? ` · “${trunc(vars.chat.title, 22)}”` : ' · new chat', C.dim))
  return rows
}

export function drawLeft(lw) {
  box(0, 0, lw, vars.H, '† lilith †', '☾')
  const inner = lw - 4
  let y = 1
  const sx = 2 + Math.floor((inner - portraitW()) / 2)
  drawMascot(sx, y)
  y += portraitRows()
  // her speech line, with how long she's been at it while the reply hasn't started
  const text = speech.slice(0, vars.shown) + (vars.gen && vars.gen.phase !== 'answer' && vars.shown >= speech.length ? elapsed(Date.now() - vars.gen.start) : '')
  const lines = wrapCells(toCells(text, C.ghost, IT), inner - 2).slice(0, 2)
  lines.forEach((l, i) => {
    const w = l.reduce((a, c) => a + c.w, 0)
    putCells(2 + Math.floor((inner - w) / 2), y + i, l)
  })
  y += 2
  const avail = lw - 2
  // name plate: ‡ user ☾ host ‡, centred, a rose ↔ lavender shimmer drifting slowly across it
  const plate = `${info.user} ☾ ${info.host.toLowerCase()}`
  const px = 2 + Math.max(0, Math.floor((inner - strW(plate) - 4) / 2))
  const drift = (Math.sin(vars.t / 18) + 1) / 2
  let x = put(px, y, '‡ ', C.wine, null, B, avail)
  const chars = Array.from(plate)
  chars.forEach((ch, i) => {
    const k = (i / Math.max(1, chars.length - 1) + drift * 0.6) % 1
    x = put(x, y, ch, ch === '☾' ? C.gold : mix(C.rose, C.lav, Math.abs(k * 2 - 1)), null, ch === '☾' ? 0 : B, avail)
  })
  put(x, y, ' ‡', C.wine, null, B, avail)
  y++
  // ornamental rule: ╾━━━━━━ · ◆ · ━━━━━━╼, fading from the middle out
  const mid = Math.floor(inner / 2)
  for (let i = 0; i < inner; i++) {
    const d = Math.abs(i - mid) / Math.max(1, mid)
    const ch = i === mid ? '◆' : i === 0 ? '╾' : i === inner - 1 ? '╼' : Math.abs(i - mid) === 2 ? '·' : Math.abs(i - mid) === 1 ? ' ' : '━'
    put(2 + i, y, ch, i === mid ? C.rose : mix(mix(C.rose, C.lav, d), C.bg, 0.25 + d * 0.5), null, 0, avail)
  }
  y++
  // the spare rows decide the extras: her tagline first, then a blank line before each section
  const rows = infoRows(avail - 12)
  const spare = vars.H - 3 - y - rows.length - 2 // 2 = the swatch row and the gap above it
  const gaps = spare >= 1 + rows.filter(r => r.section).length
  if (spare >= 1) {
    const tags = isHer() ? TAGLINES : CUTE_TAGLINES
    const tag = `« ${tags[Math.floor(Date.now() / 6e5) % tags.length]} »`
    put(2 + Math.max(0, Math.floor((inner - strW(tag)) / 2)), y, trunc(tag, inner), C.dim, null, IT, avail)
    y++
  }
  for (const r of rows) {
    if (y >= vars.H - 3) break
    if (r.section) {
      // ╾─ † S Y S T E M † ──────╼  (a blank line before it when there's room)
      if (gaps) y++
      let sx2 = put(2, y, '╾─ ', C.wine, null, 0, avail)
      sx2 = put(sx2, y, r.glyph + ' ', C.rose, null, B, avail)
      const name = Array.from(spaced(r.section))
      name.forEach((ch, i) => { sx2 = put(sx2, y, ch, mix(C.lav, C.rose, i / Math.max(1, name.length - 1)), null, B, avail) })
      sx2 = put(sx2, y, ' ' + r.glyph + ' ', C.rose, null, B, avail)
      const n = Math.max(0, avail - sx2 - 1)
      for (let i = 0; i < n; i++) put(sx2 + i, y, '─', mix(C.wine, C.bg, (i / Math.max(1, n)) * 0.7), null, 0, avail)
      put(sx2 + n, y, '╼', mix(C.wine, C.bg, 0.6), null, 0, avail)
      y++; continue
    }
    // ◈ key ····· value   (icons pulse softly between wine and rose; dots lead to the value)
    let kx = 2
    if (r.k) {
      kx = put(kx, y, r.icon + ' ', mix(C.wine, C.rose, (Math.sin(vars.t / 9 + y * 0.7) + 1) / 2), null, 0, avail)
      kx = put(kx, y, r.k, mix(C.rose, C.lav, 0.35), null, B, avail)
      kx = put(kx, y, ' ' + '·'.repeat(Math.max(1, 8 - r.k.length)) + ' ', C.faint, null, 0, avail)
    } else kx = put(kx, y, '  ┊        ', C.faint, null, 0, avail)
    for (const seg of r.v) kx = put(kx, y, trunc(seg.t, Math.max(1, avail - kx)), seg.fg, seg.bg ?? null, 0, avail)
    y++
  }
  // colour swatches as a row of gems: ⟦ ▀▀ ▀▀ … ⟧
  if (y < vars.H - 2) {
    y = Math.max(y + 1, Math.min(vars.H - 3, y + 1))
    // the claude tab: her lavender palette (the same colours her portrait wears there)
    const sw = tabKind() === 'claude' ? [CCT.deep, CCT.accent, CCT.orchid, CCT.soft, CCT.bone, CCT.error, CCT.net, CCT.night]
      : [C.wine, C.rose, C.lav, C.ghost, C.gold, C.teal, C.code, C.blood]
    let gx = put(2 + Math.max(0, Math.floor((inner - (sw.length * 3 + 3)) / 2)), y, '⟦ ', C.wine, null, 0, avail)
    sw.forEach(c => { gx = put(gx, y, '▀▀', c, mix(c, C.bg, 0.45), 0, avail); gx = put(gx, y, ' ', C.ghost, null, 0, avail) })
    put(gx - 1, y, ' ⟧', C.wine, null, 0, avail)
  }
}

export function inputLayout(width, inp = vars.input, at = vars.cur) {
  // wrap the input (or a panel's text field) into rows; returns rows of cells and the cursor row/col
  const rows = []
  let row = [], rw = 0, cr = 0, cc = 0
  const pushRow = () => { rows.push(row); row = []; rw = 0 }
  const ends = swatchEnds(inp)
  for (let i = 0; i <= inp.length; i++) {
    // a colour you're typing gets its swatch right away (drawn before the cursor, so the cursor stays after it)
    if (ends?.has(i)) for (const c of swatchCells(ends.get(i))) { if (rw + c.w > width) pushRow(); row.push(c); rw += c.w }
    if (i === at) { cr = rows.length; cc = rw }
    if (i === inp.length) break
    const ch = inp[i]
    if (ch === '\n') { row.push({ ch: '↵', w: 1, fg: C.faint, at: 0 }); pushRow(); continue }
    const w = cw(ch.codePointAt(0)) || 1
    if (rw + w > width) pushRow()
    row.push({ ch, w, fg: C.bright, at: 0 }); rw += w
  }
  rows.push(row)
  if (cc >= width) { cr++; cc = 0 }
  return { rows, cr, cc }
}

export function drawRight(x0) {
  if (vars.ui) return drawPanel(x0)
  const w = vars.W - x0
  const mi = modelInfo(cfg.model)
  const params = mi ? `${mi.details?.parameter_size || ''} ${mi.details?.quantization_level || ''}`.trim() : ''
  if (tabs.length) { box(x0, 0, w, vars.H, '', params); drawTabs(x0, w, strW(params) + 4) }
  else box(x0, 0, w, vars.H, `☾ ${shortModel(cfg.model) || 'no model'}`, params)
  const inner = w - 4
  const ix = x0 + 2
  // input area
  const lay = inputLayout(inner - 2)
  const shellMode = vars.input[0] === '!'
  const shownRows = Math.min(5, lay.rows.length)
  const firstRow = Math.max(0, Math.min(lay.cr - shownRows + 1, lay.rows.length - shownRows))
  const inputTop = vars.H - 3 - shownRows
  put(x0, inputTop - 1, '╞' + '═'.repeat(w - 2) + '╡', C.wine)
  vars.chips = []
  let chx = ix
  // claude tab: context and plan meters (click = /usage); other tabs: the ctx and temperature pickers
  for (const key of tabKind() === 'claude' ? ['cctx', 'plan'] : ['ctx', 'temperature']) {
    const t = ` ${chipText[key]()} `
    const on = vars.pop?.key === key
    const custom = key === 'temperature' ? cfg.temperature != null : cfg.ctx !== DEFAULTS.ctx
    const meter = key === 'cctx' ? (claudeCtx().max ? claudeCtx().used / claudeCtx().max : null) : key === 'plan' ? planPeak() : undefined
    const fg = meter !== undefined ? levelColor(meter) : custom ? C.rose : C.lav
    put(chx, inputTop - 1, t, on ? C.bg : fg, on ? C.rose : mix(C.bg, meter !== undefined ? fg : C.lav, 0.12), on ? B : 0)
    vars.chips.push({ x0: chx, x1: chx + strW(t), y: inputTop - 1, key })
    chx += strW(t) + 1
  }
  if (vars.input.length > 0 && vars.input[0] !== '/') {
    const words = vars.input.join('').trim().split(/\s+/).filter(Boolean).length
    const files = countFiles(vars.input.join(''))
    const ct = ` ${files ? `+${files} file${files > 1 ? 's' : ''} · ` : ''}${words} word${words === 1 ? '' : 's'} · ~${Math.ceil(vars.input.length / 4)} tok `
    put(x0 + w - 3 - strW(ct), inputTop - 1, ct, files ? C.teal : C.dim, null, 0, x0 + w - 1)
  }
  for (let y = inputTop; y < inputTop + shownRows; y++) for (let x = x0 + 1; x < x0 + w - 1; x++) cell(x, y, ' ', C.ghost, P.inputBg)
  for (let r = 0; r < shownRows; r++) {
    const y = inputTop + r
    // ! shell mode: the prompt turns Claude Code's bash-mode pink
    if (r === 0) put(ix, y, '❯', shellMode ? CCT.bashBorder : vars.gen ? C.faint : C.rose, null, B)
    putCells(ix + 2, y, lay.rows[firstRow + r] || [], ix + inner)
  }
  if (!vars.input.length) put(ix + 2, inputTop, vars.gen ? 'type to queue the next message · esc stops the reply…' : `whisper to ${shortModel(cfg.model) || 'a model'}… (! runs a shell command · @ attaches a file)`, C.faint, null, IT, ix + inner)
  // cursor: a soft rose block that breathes
  const cy = inputTop + lay.cr - firstRow, cxp = ix + 2 + lay.cc
  if (cy >= inputTop && cy < inputTop + shownRows) {
    const i = cy * vars.W + cxp
    const on = Math.floor(vars.t / 6) % 2 === 0 || Date.now() - vars.lastInput < 600
    if (on && cxp < x0 + w - 1) cell(cxp, cy, vars.CH[i] === ' ' ? ' ' : vars.CH[i], C.bg, C.rose)
  }
  // hint line: command suggestions while typing a slash command
  const hy = vars.H - 2
  const typed = vars.input.join('')
  let hint, hfg = C.dim
  const tok = atToken()
  if (typed.startsWith('/') && !typed.includes(' ')) {
    const m = allCommands().filter(([c]) => c.startsWith(typed.replace(/^\/\//, '/')))
    hint = m.length ? m.map(([c, d]) => `${c} ${d.split('  ')[0]}`).join('   ') : tabKind() === 'claude' ? 'not a lilith or claude code command · /help' : 'unknown command · /help'
  } else if (tok) {
    // @path: the files that match, tab completes
    const { list } = pathMatches(tok.raw)
    hint = list.length ? `tab ↹ ${list.slice(0, 12).map(x => x.name + (x.dir ? '/' : '')).join('  ')}${list.length > 12 ? `  +${list.length - 12}` : ''}` : 'no file or folder by that name here'
    hfg = list.length ? C.lav : C.blood
  } else if (shellMode) {
    hint = `! shell mode · enter runs it in ${process.platform === 'win32' ? 'powershell' : 'your shell'} here · the output goes to the model with your next message`
    hfg = CCT.bashBorder
  } else {
    const q = queueOf().length
    hint = vars.gen ? `${q ? `${q} queued · ↑ edits it · ` : 'enter queues a message · '}esc stop · ctrl+t thinking · pgup/pgdn scroll` : 'enter send · ! shell · @ file · ctrl+o chats · ctrl+s settings · ctrl+y copy · ctrl+z undo · /help'
  }
  let hx = ix
  // claude tab: the permission mode, cycled with shift+tab
  if (tabKind() === 'claude' && !(typed.startsWith('/') && !typed.includes(' ')) && !tok) {
    const pm = permName(), glow = vars.t < vars.permFlash
    const label = `⏵⏵ ${pm === 'bypass' ? 'bypass permissions' : pm === 'edits' ? 'accept edits' : pm === 'plan' ? 'plan mode' : 'ask first'}${glow ? ' (shift+tab to cycle)' : ''}`
    // Claude Code's mode colours: bypass = error red, accept edits = purple, plan = teal, ask = permission blue
    const pfg = pm === 'bypass' ? CCT.error : pm === 'edits' ? CCT.autoAccept : pm === 'plan' ? CCT.planMode : CCT.permission
    hx = put(ix, hy, label, glow ? C.bg : pfg, glow ? pfg : null, B, ix + inner)
    hx = put(hx, hy, ' · ', C.faint, null, 0, ix + inner)
  }
  put(hx, hy, trunc(hint, Math.max(1, inner - (hx - ix))), hfg, null, 0, ix + inner)
  if (vars.find) {
    const fl = vars.find.count == null ? ` ⌕ “${trunc(vars.find.term, 16)}” … ` : vars.find.count ? ` ⌕ “${trunc(vars.find.term, 16)}” ${vars.find.pos + 1}/${vars.find.count} · f3 next · esc ` : ` ⌕ “${trunc(vars.find.term, 16)}” not found · esc `
    const fx = x0 + w - 2 - strW(fl)
    for (let x = fx; x < x0 + w - 1; x++) cell(x, hy, ' ', C.ghost, C.bg)
    put(fx, hy, fl, vars.find.count !== 0 ? C.gold : C.blood, null, 0, x0 + w - 1)
  } else if (vars.scroll > 0) put(x0 + w - 3 - 14, hy, ` ↓ ${vars.scroll} lines `, C.gold, null, 0, x0 + w - 1)
  // messages
  const top = 1, bottom = inputTop - 2
  const height = bottom - top + 1
  const all = []
  for (const m of vars.msgs) for (const l of messageLines(m, inner)) all.push(l)
  // queued messages wait under the reply, dimmed, until it's done
  for (const q of queueOf()) for (const l of wrapCells([...toCells('⏵ queued  ', C.gold, B), ...toCells(oneLine(q), C.dim, IT)], inner - 2).slice(0, 2)) all.push({ x: 2, cells: l })
  const maxScroll = Math.max(0, all.length - height)
  vars.scroll = Math.min(vars.scroll, maxScroll)
  const start = Math.max(0, all.length - height - vars.scroll)
  let view = all.slice(start, start + height)
  if (vars.find?.jump) {
    const hits = []
    all.forEach((l, i) => { if (l.cells.map(c => c.ch).join('').toLowerCase().includes(vars.find.term)) hits.push(i) })
    vars.find.count = hits.length
    if (hits.length) {
      // first jump: the newest match; f3 = older, shift+f3 = newer
      vars.find.pos = vars.find.pos < 0 ? hits.length - 1 : (vars.find.pos - vars.find.step + hits.length) % hits.length
      const want = Math.max(0, hits[vars.find.pos] - Math.floor(height / 2))
      vars.scroll = Math.max(0, Math.min(maxScroll, all.length - height - want))
    } else vars.find.pos = -1
    vars.find.jump = false; vars.find.step = 0
    const st = Math.max(0, all.length - height - vars.scroll)
    view = all.slice(st, st + height)
  }
  view.forEach((l, i) => {
    const y = top + i
    const lx = ix + (l.x || 0)
    if (l.lead) putCells(ix, y, l.lead, ix + inner)
    if (l.bg != null) for (let x = lx; x < Math.min(ix + inner, lx + (l.bw ?? inner - (l.x || 0))); x++) cell(x, y, ' ', C.ghost, l.bg)
    putCells(lx, y, l.cells, ix + inner, l.bg)
  })
  if (vars.find) highlight(ix, top, inner, view.length, vars.find.term)
  vars.popAnchor = { ix, inner, inputTop } // the menu is drawn last, over everything
  // welcome card while nothing has been said yet
  if (!vars.msgs.some(m => m.role !== 'note')) {
    const tips = [['?question', 'search the web, then answer'], ['ctrl+pgup', 'previous chat'], ['ctrl+o', 'all your saved chats'], ['ctrl+s', 'settings: model, context…'], ['ctrl+y', 'copy a message'], ['ctrl+p', 'pat her']]
    const cardW = Math.min(inner, 56)
    const cx = ix + Math.floor((inner - cardW) / 2)
    const prev = recentChats().filter(c => c.id !== vars.chat.id).slice(0, Math.max(0, Math.min(4, height - tips.length - 12)))
    const cardH = tips.length + 5 + (prev.length ? prev.length + 2 : 0)
    let cy = top + Math.max(view.length + 1, Math.floor((height - cardH) / 2))
    if (cy + cardH <= bottom + 1) {
      const title = isHer() ? '† speak, mortal †' : '✦ say something~'
      put(cx + Math.floor((cardW - strW(title)) / 2), cy, title, C.rose, null, B | IT)
      cy += 2
      put(cx, cy++, '▗' + '▄'.repeat(cardW - 2) + '▖', P.bubble)
      for (const [k, d] of tips) {
        for (let x = cx; x < cx + cardW; x++) cell(x, cy, ' ', C.ghost, P.bubble)
        const xx = put(cx + 3, cy, k.padEnd(12), C.rose, P.bubble, B)
        put(xx, cy, d, C.ghost, P.bubble, IT, cx + cardW - 1)
        cy++
      }
      put(cx, cy, '▝' + '▀'.repeat(cardW - 2) + '▘', P.bubble)
      // your previous chats: click one (or ctrl+pgup for the latest)
      welcomeRows = {}
      if (prev.length) {
        cy += 2
        put(cx + 1, cy++, '↶ previous chats · click to open', C.lav, null, B | IT, cx + cardW)
        for (const c of prev) {
          welcomeRows[cy] = c.id
          const meta = ` ${c.n} msg · ${when(c.saved)}`
          put(cx + 3, cy, trunc(c.title, cardW - 4 - strW(meta)), C.ghost, null, 0, cx + cardW)
          put(cx + cardW - strW(meta), cy, meta, C.dim, null, 0, cx + cardW)
          cy++
        }
      }
    }
  }
}
export let welcomeRows = {}

// the tab strip, drawn into the top border of the chat box: ✦ claude first, then your local chats, then +
function drawTabs(x0, w, reserve) {
  vars.tabHits = []
  const maxX = x0 + w - 1 - reserve
  const labels = tabs.map((tb, i) => {
    const model = i === tabIdx ? cfg.model : tb.model
    const title = (i === tabIdx ? vars.chat : tb.chat).title
    const name = tb.kind === 'claude' ? `✦ claude ${(model || '').replace(/^claude:/, '')}` : `${i + 1} ${shortModel(model) || 'no model'}`
    const busy = i === tabIdx ? vars.gen : tb.gen // still answering (maybe in the background): a spinner
    return ` ${busy ? '◐◓◑◒'[Math.floor(vars.t / 3) % 4] + ' ' : tb.unread ? '● ' : ''}${name}${title ? ' · ' + title : ''}`
  })
  // squeeze the labels until they all fit (the open tab keeps the most room)
  let room = Math.max(8, maxX - x0 - 2 - 4)
  let cap = 34
  const width = c => labels.reduce((s, l, i) => s + Math.min(strW(l), i === tabIdx ? c + 6 : c) + 2, 0)
  while (cap > 6 && width(cap) > room) cap--
  let x = x0 + 2
  labels.forEach((l, i) => {
    const on = i === tabIdx, claude = tabs[i].kind === 'claude'
    const text = trunc(l, on ? cap + 6 : cap) + ' '
    if (x + strW(text) >= maxX - 3) return
    const fg = on ? C.bg : claude ? CCT.accent : C.lav
    const bg = on ? (claude ? CCT.accent : C.rose) : mix(C.bg, claude ? CCT.accent : C.lav, 0.12)
    const end = put(x, 0, text, fg, bg, on ? B : 0, maxX)
    vars.tabHits.push({ x0: x, x1: end, i })
    x = end + 1
  })
  if (tabs.length < MAX_TABS && x + 3 < maxX) { const end = put(x, 0, ' + ', C.dim, mix(C.bg, C.lav, 0.08), 0, maxX); vars.tabHits.push({ x0: x, x1: end, i: -1 }) }
}
