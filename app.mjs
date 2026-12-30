#!/usr/bin/env node
// lilith: a terminal chat for local Ollama models, with Lilith (or the classic mascot)
// and a neofetch-style system panel. No dependencies; Node 18+ and a truecolor terminal.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, unlinkSync, renameSync, statSync } from 'node:fs'
import os from 'node:os'
import { execFile, spawn } from 'node:child_process'
import { join, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { StringDecoder } from 'node:string_decoder'
import { herFrame, tickHer, glitch as herGlitch, scaleFrame, HW, HH } from './her.mjs'
import { quip, greet, slowMarks, elapsed } from './quips.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const { PALETTE, TONE, TONE_DIM, SPRITES } = JSON.parse(readFileSync(join(HERE, 'sprites.json'), 'utf8'))
const CFG_FILE = join(HERE, 'config.json')
const SNAPSHOT = process.argv.includes('--snapshot') // render one frame as plain text and exit (for testing)

function ollamaBase() {
  let h = process.env.OLLAMA_HOST || '127.0.0.1:11434'
  if (!/^https?:\/\//.test(h)) h = 'http://' + h
  const u = new URL(h)
  if (u.hostname === '0.0.0.0') u.hostname = '127.0.0.1'
  if (!u.port) u.port = '11434'
  return u.origin
}
const OLLAMA = ollamaBase()

// ---------------------------------------------------------------- config
const cfg = { model: '', system: '', think: null, showThinking: false, glasses: true, mouse: true, web: true, ctx: 16384, searxng: '', glass: true, mascot: 'her', sass: false, cursive: false,
  temperature: null, top_p: null, top_k: null, repeat_penalty: null, num_predict: null, keep_alive: null, memory: 0, resumeOnStart: false, lastChat: '', ding: true, intro: true, study: '' }
const DEFAULTS = { ...cfg }
try { Object.assign(cfg, JSON.parse(readFileSync(CFG_FILE, 'utf8'))) } catch {}
const saveCfg = () => { if (SNAPSHOT) return; try { writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2)) } catch {} } // test renders never touch config.json

// ---------------------------------------------------------------- colors: goth (near-black, crimson, blood rose, bone, violet, her ice cyan)
const C = {
  bg: 0x08060b, wine: 0x6e1233, rose: 0xe8336f, lav: 0xa58bdc, ghost: 0xe9e1ee, bright: 0xfff7fa,
  dim: 0x7d6e89, faint: 0x34283f, gold: 0xb8995c, teal: 0x7fd6e8, blood: 0xff1f4b, code: 0xc8b6ff, codebg: 0x110b16,
}
const B = 1, DIM = 2, IT = 4
const mix = (a, b, k) => {
  const ch = s => Math.round(((a >> s) & 255) * (1 - k) + ((b >> s) & 255) * k)
  return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}

// ---------------------------------------------------------------- character width
const WIDE_EMOJI = new Set([0x231a, 0x231b, 0x23f0, 0x23f3, 0x25fd, 0x25fe, 0x2614, 0x2615, 0x267f, 0x2693, 0x26a1, 0x26aa, 0x26ab, 0x26bd, 0x26be, 0x26c4, 0x26c5, 0x26ce, 0x26d4, 0x26ea, 0x26f2, 0x26f3, 0x26f5, 0x26fa, 0x26fd, 0x2705, 0x270a, 0x270b, 0x2728, 0x274c, 0x274e, 0x2757, 0x27b0, 0x27bf, 0x2b1b, 0x2b1c, 0x2b50, 0x2b55])
function cw(cp) {
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0
  if ((cp >= 0x300 && cp <= 0x36f) || cp === 0x200b || cp === 0x200c || cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f)) return 0
  if (WIDE_EMOJI.has(cp) || (cp >= 0x23e9 && cp <= 0x23ec) || (cp >= 0x2648 && cp <= 0x2653) || (cp >= 0x2753 && cp <= 0x2755) || (cp >= 0x2795 && cp <= 0x2797)) return 2
  if ((cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) || (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f000 && cp <= 0x1faff) || (cp >= 0x20000 && cp <= 0x3fffd)) return 2
  return 1
}
const strW = s => { let w = 0; for (const ch of s) w += cw(ch.codePointAt(0)); return w }
function trunc(s, w) {
  if (strW(s) <= w) return s
  let out = '', n = 0
  for (const ch of s) { const k = cw(ch.codePointAt(0)); if (n + k > w - 1) break; out += ch; n += k }
  return out + '…'
}

// ---------------------------------------------------------------- screen buffer (diffed redraws)
let W = 0, H = 0, CH, FG, BG, AT, pCH, pFG, pBG, pAT, fullRedraw = true
function alloc() {
  W = Math.max(60, process.stdout.columns || 140)
  H = Math.max(24, process.stdout.rows || 42)
  const n = W * H
  CH = new Array(n); FG = new Int32Array(n); BG = new Int32Array(n); AT = new Uint8Array(n)
  pCH = new Array(n).fill(null); pFG = new Int32Array(n); pBG = new Int32Array(n); pAT = new Uint8Array(n)
  fullRedraw = true
}
function clearBuf() { CH.fill(' '); FG.fill(C.ghost); BG.fill(C.bg); AT.fill(0) }
function cell(x, y, ch, fg, bg, at = 0) {
  if (x < 0 || y < 0 || x >= W || y >= H) return
  const i = y * W + x
  CH[i] = ch; FG[i] = fg; if (bg != null) BG[i] = bg; AT[i] = at
}
function put(x, y, text, fg = C.ghost, bg = null, at = 0, maxX = W) {
  if (y < 0 || y >= H) return x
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
function putCells(x, y, cells, maxX = W, bg = null) {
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
function flush() {
  let out = '', cx = -1, cy = -1, cur = ''
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      if (!fullRedraw && CH[i] === pCH[i] && FG[i] === pFG[i] && BG[i] === pBG[i] && AT[i] === pAT[i]) continue
      pCH[i] = CH[i]; pFG[i] = FG[i]; pBG[i] = BG[i]; pAT[i] = AT[i]
      if (CH[i] === '') continue // right half of a wide character
      if (cx !== x || cy !== y) out += `\x1b[${y + 1};${x + 1}H`
      const s = sgr(FG[i], BG[i], AT[i])
      if (s !== cur) { out += s; cur = s }
      out += CH[i]
      cx = x + cw(CH[i].codePointAt(0)); cy = y
    }
  }
  if (fullRedraw) out = '\x1b[0m\x1b[2J' + out
  fullRedraw = false
  if (out) process.stdout.write('\x1b[?2026h' + out + '\x1b[?2026l')
}

function box(x0, y0, w, h, title = '', titleRight = '') {
  const fg = C.wine
  put(x0, y0, '╒' + '═'.repeat(w - 2) + '╕', fg)
  for (let y = y0 + 1; y < y0 + h - 1; y++) { cell(x0, y, '│', fg); cell(x0 + w - 1, y, '│', fg) }
  put(x0, y0 + h - 1, '╘' + '═'.repeat(w - 2) + '╛', fg)
  if (title) put(x0 + 2, y0, ` ${title} `, C.rose, null, B | IT, x0 + w - 2)
  if (titleRight) put(x0 + w - 3 - strW(titleRight), y0, ` ${titleRight} `, C.dim, null, IT, x0 + w - 1)
}

// ---------------------------------------------------------------- mascot
const UPPER = '▀', LOWER = '▄', FULL = '█'
const SPARKLE_CHARS = ['·', '✧', '✦', '✧']
const SPARKLE_COLORS = [0xc9b6ff, 0xff8fb8, 0xe8e4f0, 0xfff0b3]
let sprite = SPRITES.find(s => s.w === 60) ?? SPRITES[0]
let t = 0, blinkAt = 30, blinkLeft = 0, glance, glanceUntil = 0
let mood = 'calm', moodUntil = 0, lastTokTick = -99
let sparkles = [], spots = { near: [], far: [] }
const rowsOf = s => Math.ceil(s.h / 2) + 1 // one spare row for the idle bob
const pick = xs => xs[Math.floor(Math.random() * xs.length)]
// the mascot: 'her' (her.mjs, the default) or 'classic' (the original pixel mascot)
const isHer = () => cfg.mascot !== 'classic'
const sass = (herLines, classic) => isHer() ? pick(herLines) : classic
// a line about the question this reply answers, in her voice or the gentle one; '' when there's nothing to say about it
const about = (g, ev, extra) => quip(ev, { text: g?.question, images: g?.images, soft: !isHer(), ...extra })
let herView = { s: 1, w: HW, rows: Math.ceil(HH / 2), top: 0 }
const portraitW = () => isHer() ? herView.w : sprite.w
const portraitRows = () => isHer() ? herView.rows : rowsOf(sprite)

function face() {
  let eyes = 'open', mouth = 'neutral'
  switch (mood) {
    case 'happy': case 'patted': eyes = 'happy'; mouth = 'smile'; break
    case 'worried': eyes = 'half'; mouth = 'o'; break
    case 'focused': eyes = 'right'; break // she sits on the left: look at the chat
    case 'thinking': eyes = Math.floor(t / 16) % 3 === 0 ? 'left' : 'half'; break
    case 'sleepy': eyes = Math.sin(t / 14) > 0.3 ? 'closed' : 'half'; break
  }
  if (glance && t < glanceUntil && mood === 'calm') eyes = glance
  if (blinkLeft > 0 && eyes !== 'happy') eyes = blinkLeft === 2 ? 'half' : 'closed'
  const rest = mood === 'happy' || mood === 'patted' ? 'smile' : 'neutral'
  const talking = gen && gen.phase === 'answer' && t - lastTokTick < 5
  if (talking) mouth = Math.floor(t / 2) % 2 === 0 ? 'talk' : rest
  return { eyes, mouth }
}

function pixels() {
  const s = sprite
  const px = s.base.split('')
  const { eyes, mouth } = face()
  const patches = [s.eyes[eyes], s.mouth[mouth]]
  if (mood === 'patted') patches.push(s.blush)
  if (cfg.glasses && s.glasses) patches.push(s.glasses)
  for (const p of patches) {
    if (!p) continue
    for (let j = 0; j < p.h; j++)
      for (let i = 0; i < p.w; i++) {
        const c = p.d[j * p.w + i]
        if (c !== '.') px[(p.y + j) * s.w + p.x + i] = c
      }
  }
  hair(px, s)
  return px
}

const edgeCache = new Map()
const HAIRY = '123'
function edges(s) {
  let e = edgeCache.get(s)
  if (e) return e
  e = []
  for (let y = 0; y < s.h; y++) {
    const row = s.base.slice(y * s.w, (y + 1) * s.w)
    const l = row.search(/[^0]/)
    let r = -1
    for (let x = s.w - 1; x >= 0; x--) if (row[x] !== '0') { r = x; break }
    if (l < 0) { e.push(null); continue }
    e.push({ l: HAIRY.includes(row[l]) ? l : -1, lc: row[l], r: HAIRY.includes(row[r]) ? r : -1, rc: row[r] })
  }
  edgeCache.set(s, e)
  return e
}

// her long hair sways in a breeze that travels down it; a sheen slides across now and then
function hair(px, s) {
  const w = s.w
  const rows = edges(s)
  const y0 = Math.round(s.h * 0.28)
  const gust = mood === 'happy' || mood === 'patted' ? 1.5 : mood === 'sleepy' ? 0.5 : 1
  const amp = Math.max(1, w / 30) * gust
  for (let y = y0; y < s.h; y++) {
    const e = rows[y]
    if (!e) continue
    const k = Math.pow((y - y0) / (s.h - y0), 1.2)
    const d = Math.round(amp * k * Math.sin(t / 8 - y / 7))
    if (d === 0) continue
    const at = x => y * w + x
    if (e.l >= 0) {
      if (d > 0) for (let i = 0; i < d && px[at(e.l + i + 1)] !== '0'; i++) {
        if (!HAIRY.includes(px[at(e.l + i)])) break
        px[at(e.l + i)] = '0'
      }
      else for (let i = 1; i <= -d && e.l - i >= 0; i++) if (px[at(e.l - i)] === '0') px[at(e.l - i)] = e.lc
    }
    if (e.r >= 0) {
      if (d < 0) for (let i = 0; i < -d && px[at(e.r - i - 1)] !== '0'; i++) {
        if (!HAIRY.includes(px[at(e.r - i)])) break
        px[at(e.r - i)] = '0'
      }
      else for (let i = 1; i <= d && e.r + i < w; i++) if (px[at(e.r + i)] === '0') px[at(e.r + i)] = e.rc
    }
  }
  const cycle = t % 150
  if (cycle < 45 && mood !== 'sleepy') {
    const pos = (cycle / 45) * (w + s.h) - 6
    const eye = s.eyes.open, mo = s.mouth.neutral
    const inside = (p, x, y) => x >= p.x - 1 && x <= p.x + p.w && y >= p.y - 1 && y <= p.y + p.h
    const dark = i => s.base[i] === '1' || s.base[i] === '2'
    for (let y = 0; y < Math.round(s.h * 0.55); y++) {
      for (let x = 0; x < w; x++) {
        if (Math.abs(x * 0.7 + y - pos) > 2.5) continue
        const v = px[y * w + x]
        const solid = x > 1 && x < w - 2 && y > 0 && dark(y * w + x - 2) && dark(y * w + x + 2) && dark((y - 1) * w + x) && dark((y + 1) * w + x)
        if ((v === '1' || v === '2') && solid && !inside(eye, x, y) && !inside(mo, x, y)) px[y * w + x] = v === '1' ? '2' : '3'
      }
    }
  }
}

function placeSparkles(s) {
  const near = [], far = []
  const rows = rowsOf(s)
  const px = (x, y) => (y < 0 || y >= s.h || x < 0 || x >= s.w ? '0' : s.base[y * s.w + x])
  const anyIn = (x, r, dxs, drs) => {
    for (let dx = -dxs; dx <= dxs; dx++)
      for (let y = (r - drs) * 2 - 1; y <= (r + drs) * 2 + 1; y++) if (px(x + dx, y) !== '0') return true
    return false
  }
  for (let r = 0; r < rows - 1; r++)
    for (let x = 0; x < s.w; x++) {
      if (anyIn(x, r, 1, 0)) continue
      ;(anyIn(x, r, 5, 2) ? near : far).push([x, r])
    }
  spots = { near, far }
  sparkles = []
  if (!near.length && !far.length) return
  for (let i = 0; i < 18; i++) {
    const list = near.length && (Math.random() < 0.75 || !far.length) ? near : far
    const [x, y] = pick(list)
    sparkles.push({ x, y, phase: Math.floor(Math.random() * 22), color: SPARKLE_COLORS[i % 4] })
  }
}

function herFace() {
  let eyes = 'open', mouth = 'rest'
  switch (mood) {
    case 'happy': mouth = 'closed'; break // smug
    case 'patted': eyes = 'squint'; mouth = 'closed'; break
    case 'thinking': case 'focused': eyes = Math.floor(t / 20) % 2 ? 'half' : 'open'; break
    case 'sleepy': eyes = 'closed'; mouth = 'closed'; break
  }
  if (blinkLeft > 0 && eyes !== 'squint') eyes = blinkLeft === 2 ? 'half' : 'closed'
  const talking = gen && gen.phase === 'answer' && t - lastTokTick < 5
  if (talking) mouth = ['open', 'wide', 'closed', 'open'][Math.floor(t / 2) % 4]
  // in the claude tab she wears her lavender palette
  return { eyes, mouth, mood, theme: tabKind() === 'claude' ? 'lavender' : '' }
}
function drawHer(ox, oy) {
  const { w, h, px } = scaleFrame(herFrame(t, herFace()), herView.s)
  const y0 = herView.top || 0
  for (let r = 0; r < herView.rows && y0 + r * 2 < h; r++)
    for (let x = 0; x < w; x++) {
      const yy = y0 + r * 2
      const top = px[yy * w + x], bot = yy + 1 < h ? px[(yy + 1) * w + x] : undefined
      if (bot === undefined) cell(ox + x, oy + r, UPPER, top, C.bg)
      else if (top === bot) cell(ox + x, oy + r, FULL, top, C.bg)
      else cell(ox + x, oy + r, UPPER, top, bot)
    }
}

function drawMascot(ox, oy) {
  if (isHer()) return drawHer(ox, oy)
  const s = sprite
  const rows = rowsOf(s)
  const px = pixels()
  const bob = mood === 'patted' ? (t % 6 < 3 ? 1 : 0) : mood === 'sleepy' ? 1 : Math.sin(t / 9) > 0 ? 0 : 1
  const beat = (Math.sin(t / (mood === 'happy' || mood === 'patted' ? 1.5 : 3)) + 1) / 2
  const heart = mix(0xc2185b, 0xff4d7a, beat)
  const at = (x, y) => {
    const sy = y - bob
    if (sy < 0 || sy >= s.h) return undefined
    const idx = sy * s.w + x
    const p = px[idx]
    const tc = s.tone ? s.tone.charCodeAt(idx) : 32
    if (p === '0') return tc >= 0x100 ? TONE_DIM[tc - 0x100] : undefined
    if (tc >= 0xc0 && tc < 0x100 && p === s.base[idx]) return TONE[tc - 0xc0]
    return p === '7' ? heart : PALETTE[p.charCodeAt(0) - 48]
  }
  for (let r = 0; r < rows; r++)
    for (let x = 0; x < s.w; x++) {
      const top = at(x, r * 2), bot = at(x, r * 2 + 1)
      if (top === undefined && bot === undefined) cell(ox + x, oy + r, ' ', C.ghost, C.bg)
      else if (bot === undefined) cell(ox + x, oy + r, UPPER, top, C.bg)
      else if (top === undefined) cell(ox + x, oy + r, LOWER, bot, C.bg)
      else if (top === bot) cell(ox + x, oy + r, FULL, top, C.bg)
      else cell(ox + x, oy + r, UPPER, top, bot)
    }
  const cycle = mood === 'happy' || mood === 'patted' ? 9 : 22 // happy: the sparkles go wild
  if (mood === 'sleepy') return
  for (const sp of sparkles) {
    const k = (t + sp.phase) % cycle
    if (k >= 8) continue
    const i = (oy + sp.y) * W + ox + sp.x
    if (CH[i] !== ' ') continue
    cell(ox + sp.x, oy + sp.y, SPARKLE_CHARS[Math.floor(k / 2) % 4], sp.color, C.bg)
  }
}

function tickMascot() {
  // a long think: she grumbles about it at 12s, 30s, a minute, then every minute
  if (gen && gen.phase !== 'answer') {
    const secs = (Date.now() - gen.start) / 1000, mark = slowMarks(secs)
    if (mark > (gen.slow || 0)) { gen.slow = mark; const l = about(gen, 'slow', { secs }); if (l) say(l) }
  }
  if (isHer()) {
    tickHer(t, mood)
    if (!gen && mood === 'calm' && t - lastSayT > 450 && Date.now() - lastInput > 20_000 && Math.random() < 0.004) say(pick(HER.idle))
  }
  if (blinkLeft > 0) {
    blinkLeft--
    if (blinkLeft === 0) blinkAt = t + 25 + Math.floor(Math.random() * 45)
  } else if (t >= blinkAt) {
    blinkLeft = 3
    if (Math.random() < 0.2) blinkAt = t + 5
  }
  if (t >= moodUntil) {
    if (gen) mood = gen.phase === 'wait' || gen.phase === 'tool' ? 'focused' : gen.phase === 'think' ? 'thinking' : 'calm'
    else if (Date.now() - lastInput > 180_000) {
      if (mood !== 'sleepy') say(sass(HER.sleepy, pick(['zzz… ☾', '*dozes off*', 'wake me when you need me~'])))
      mood = 'sleepy'
    } else mood = 'calm'
  }
  if (mood === 'calm' && !gen && t >= glanceUntil && Math.random() < 0.006) {
    glance = pick(['left', 'right'])
    glanceUntil = t + 12 + Math.floor(Math.random() * 20)
  }
  if (sparkles.length && Math.random() < 0.08) {
    const sp = pick(sparkles)
    const list = spots.near.length && (Math.random() < 0.75 || !spots.far.length) ? spots.near : spots.far
    if (list.length) [sp.x, sp.y] = pick(list)
  }
}
function setMood(m, ticks) {
  mood = m; moodUntil = t + ticks
  if (m === 'worried') herGlitch(8) // she glitches out when things break
  else if (m === 'surprised') herGlitch(4)
}

// her little status line under the portrait, typed out a letter at a time
let speech = '', shown = 0, lastSayT = 0
function say(text) { speech = text; shown = 0; lastSayT = t }

// her lines: edgy, sassy, funny, and she swears
const HER = {
  bye: ["fine, leave. i'll be here, haunting your gpu ♱", 'go on then. try not to miss me too much ☾', 'bye, mortal. come back before i get bored ♱',
    'leaving already? rude. …see you soon ♡', "off you go. i'll keep the candles lit ☾", "night night. don't let the bugs bite ♱"],
  hello: m => [`${m} is loaded. let's make some bad decisions ♱`, `running ${m}. try not to ask anything stupid`, `${m}'s up. what fresh hell are we doing today?`, `${m} is warmed up. unlike my heart`],
  noModels: ['no models? what am i supposed to run, vibes? `ollama pull qwen3:8b`'],
  waking: ['ollama was asleep on the job. kicking it awake…', 'hold on, slapping ollama awake', 'starting ollama. lazy piece of shit.'],
  ollamaDown: ["ollama's dead. great. fucking great. ☠", 'ollama ghosted us ☠', "can't reach ollama. not my fault, for once"],
  thinking: ["thinking… don't rush me", 'big brain time. shh.', 'overthinking it, as one does ✧', 'thinking. try it sometime'],
  answer: ['okay, listen up', "here's the tea", 'buckle up, buttercup', "you're welcome in advance", "pay attention, i'm only saying this once"],
  search: ['googling it like a peasant ⌕', 'doomscrolling for you ⌕', 'asking the internet. god help us ⌕'],
  reading: h => [`reading ${h} so you don't have to`, `skimming ${h}. ugh, the ads`, `${h}? bold choice. reading…`],
  wait: ['ugh, fine. on it', 'hold your damn horses', 'gimme a sec', 'processing your nonsense…', 'yeah yeah, working on it'],
  done: ['done. clap for me', 'nailed it, obviously', 'there. happy now?', "that's some damn fine output ♱", 'mic drop ♱', 'next. i dare you', "you're welcome, btw"],
  doneWeb: ['fresh off the internet, still warm', "read the internet so you don't have to. you owe me", 'facts. sourced. bitch.'],
  speed: n => [`${n} tok/s. fast as hell`, `${n} tok/s. your gpu's sweating`],
  stop: ["fine. i'll shut up", 'rude. stopping.', 'wow, okay, cutting me off. noted.'],
  error: ['well, shit. something broke ☠', 'that went straight to hell', 'error. not my fault btw', "oh for fuck's sake ☠"],
  switched: m => [`${m} now. new brain, same attitude`, `swapped to ${m}. don't get attached`],
  fresh: ['clean slate. pretend that never happened', "wiped. we don't talk about that chat", 'new chat, who dis'],
  webOn: ['internet on. god help us all ⌕', 'back online, bitches ⌕'],
  webOff: ['offline. just you and me, babe ☾', 'no internet. raw dogging it ☾'],
  study: t => [`${t}? fine. sit down, shut up, learn ✎`, `study mode: ${t}. no phones, no excuses ✎`, `teaching you ${t}. god help us both ✎`],
  studyOff: ['class dismissed. finally ☾', 'done studying? your brain thanks me'],
  retry: ['again? fine.', 'take two, dammit', 'ugh, one more time'],
  edit: ['go on, fix your mess ♱', 'edit away. i saw nothing'],
  undo: ['poof. deleted. coward.', 'gone. like it never happened'],
  resume: ["oh, you're back. missed me? obviously", 'we were in the middle of something, dumbass ♡'],
  sleepy: ["zzz… wake me when it's interesting", '*sleeps aggressively*', 'napping. piss off ☾', 'dead inside. also just sleepy.'],
  woke: ["huh?! i'm awake, i'm awake, damn", 'ugh. what.', 'who the hell woke me up'],
  pat: ["d-don't touch me… …okay one more", 'hands off, creep ♡', 'ugh, fine, you can pat me', "i'll bite. …do it again"],
  glasses: ["glasses? i'm not a fucking librarian", "i see fine, thanks. you're the blurry one"],
  idle: ['you gonna type or just stare?', "i'm judging your tabs rn", 'this panel is my throne ♱', 'tick tock, genius', "staring won't make the code work", 'i could be haunting someone else rn', 'bored. entertain me.', 'say something, damn'],
}
// /study <topic>: the model acts as a tutor until /study off
const studyPrompt = topic => `The user is studying ${topic}. Act as their tutor: teach one idea at a time, in small steps, with a concrete example for each. Don't just hand over answers to practice problems: give a hint and let them try first. When they get something wrong, say so plainly, explain why, and let them try again. End most replies with one short question that checks they understood. Keep explanations accurate; if you aren't sure of something, say so.`
// with /sass on, the model answers in her voice too
const HER_PERSONA = "Your name is Lilith. Answer as Lilith, the mascot of this chat app: an edgy, sassy, funny goth girl with a foul mouth. Be blunt, teasing and sarcastic, and swear casually. Keep the attitude short and still give a correct, complete, genuinely useful answer: the help comes first. Roast the user's choices, never who they are."

// ---------------------------------------------------------------- system info (neofetch)
const short = s => (s || '')
  .replace(/\(R\)|\(TM\)|®|™/g, '').replace(/\d+(st|nd|rd|th) Gen /, '').replace(/Intel Core /, '').replace(/ CPU @.*$/, '')
  .replace(/NVIDIA GeForce /, '').replace(/AMD Radeon /, 'Radeon ').replace(/ Processor/, '').replace(/\s+/g, ' ').trim()
const info = {
  user: os.userInfo().username, host: os.hostname(), os: os.version(), kernel: os.release(),
  cpu: short(os.cpus()[0]?.model), threads: os.cpus().length, cpuPct: 0, gpu: null, gpuName: '',
  ollama: null, offline: false, models: [], ps: [], // models: Ollama's, then the Claude ones (CLAUDE_MODELS)
  cpuHist: [], gpuHist: [], speedHist: [], // for the sparklines
}
let cpuPrev = os.cpus().map(c => c.times)
function sampleCpu() {
  const now = os.cpus().map(c => c.times)
  let busy = 0, total = 0
  now.forEach((c, i) => {
    const p = cpuPrev[i] || c
    const d = k => c[k] - p[k]
    const tot = d('user') + d('nice') + d('sys') + d('idle') + d('irq')
    total += tot; busy += tot - d('idle')
  })
  cpuPrev = now
  if (total > 0) info.cpuPct = Math.round((busy / total) * 100)
  pushHist(info.cpuHist, info.cpuPct)
}
const pushHist = (a, v, n = 40) => { a.push(v); if (a.length > n) a.shift() }
function run(cmd, args) {
  return new Promise(res => execFile(cmd, args, { windowsHide: true, timeout: 8000 }, (err, out) => res(err ? null : String(out))))
}
async function staticInfo() {
  if (process.platform !== 'win32') return
  const out = await run('powershell', ['-NoProfile', '-Command',
    '(Get-CimInstance Win32_OperatingSystem).Caption; (Get-CimInstance Win32_VideoController | Where-Object { $_.Name -notmatch "Virtual|Parsec|Basic" } | Select-Object -ExpandProperty Name) -join "|"'])
  if (!out) return
  const [cap, gpus] = out.split(/\r?\n/)
  if (cap) info.os = cap.replace(/^Microsoft /, '').trim()
  if (gpus && !info.gpuName) {
    const list = gpus.split('|').map(short).filter(Boolean)
    info.gpuName = list.find(g => /RTX|GTX|Radeon|Arc/.test(g)) || list[0] || ''
  }
}
async function sampleGpu() {
  const out = await run('nvidia-smi', ['--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw', '--format=csv,noheader,nounits'])
  if (!out) return
  const [name, util, used, total, temp, power] = out.split(/\r?\n/)[0].split(',').map(s => s.trim())
  info.gpuName = short(name)
  info.gpu = { util: +util, used: +used / 1024, total: +total / 1024, temp: +temp, power: parseFloat(power) }
  pushHist(info.gpuHist, +util || 0)
}

// ---------------------------------------------------------------- ollama
async function api(path, body) {
  const res = await fetch(OLLAMA + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})
  if (!res.ok) throw new Error(await errorText(res))
  return res.json()
}
async function errorText(res) {
  const txt = await res.text().catch(() => '')
  try { return JSON.parse(txt).error || txt } catch { return txt || `HTTP ${res.status}` }
}
async function refreshOllama(first = false) {
  try {
    if (!info.ollama || info.offline) info.ollama = (await api('/api/version')).version
    const tags = await api('/api/tags')
    info.models = [...(tags.models || []).sort((a, b) => a.name.localeCompare(b.name)), ...LLAMA_MODELS, ...CLAUDE_MODELS]
    const wasOffline = info.offline
    info.offline = false
    await refreshPs()
    if (!cfg.model || !info.models.some(m => m.name === cfg.model)) {
      // only models the open tab allows (the Claude tab: Claude; the others: local)
      const pool = info.models.filter(m => tabAllows(m.name))
      const loaded = info.ps.map(p => p.name).find(n => pool.some(m => m.name === n))
      const pref = ['qwen3.5:9b', 'qwen3:8b'].find(n => pool.some(m => m.name === n))
      cfg.model = loaded || pref || pool[0]?.name || ''
      if (tabs.length && cfg.model) { if (tabKind() === 'claude') cfg.claudeModel = cfg.model; else cfg.chatModel = cfg.model }
      saveCfg()
    }
    if (first || wasOffline) {
      note(`connected to ollama v${info.ollama} at ${OLLAMA} · ${info.models.length} models · /help for commands`)
      if (cfg.model) {
        const m = shortModel(cfg.model), recent = cfg.greeted || []
        const hello = greet({ soft: !isHer(), extra: isHer() ? HER.hello(m) : [`hi~ i'm running ${m} for you ♡`], recent })
        cfg.greeted = [hello, ...recent].slice(0, 8); saveCfg()
        say(hello)
      } else say(sass(HER.noModels, 'no models yet… try `ollama pull qwen3:8b`'))
      if (first && cfg.lastChat && existsSync(chatFile(cfg.lastChat)) && !msgs.some(m => m.role === 'user')) note('/resume brings back your last chat')
    }
  } catch {
    if (!info.offline || first) {
      info.offline = true
      if (startOllama()) {
        note(`ollama wasn't running, starting it for you… I'll connect as soon as it's up.`)
        say(sass(HER.waking, 'waking ollama up… ☾'))
      } else {
        note(`can't reach ollama at ${OLLAMA}. start it (ollama serve, or open the Ollama app) and I'll reconnect.`, true)
        say(sass(HER.ollamaDown, "ollama isn't answering… ☾"))
        setMood('worried', 60)
      }
    }
  }
}
// launch a local Ollama once if it isn't running. Prefers the desktop app (keeps its settings
// and tray icon), falls back to `ollama serve`. Left running after lilith closes.
let ollamaLaunched = false
function startOllama() {
  if (ollamaLaunched || SNAPSHOT) return false
  if (!/^(127\.0\.0\.1|localhost|\[::1\])$/.test(new URL(OLLAMA).hostname)) return false
  ollamaLaunched = true
  const dir = join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama')
  const tries = process.platform === 'win32'
    ? [[join(dir, 'ollama app.exe'), []], [join(dir, 'ollama.exe'), ['serve']], ['ollama', ['serve']]]
    : [['ollama', ['serve']]]
  for (const [cmd, args] of tries) {
    if (cmd.includes(dir) && !existsSync(cmd)) continue
    try {
      const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true })
      child.on('error', () => {})
      child.unref()
      return true
    } catch {}
  }
  return false
}
async function refreshPs() {
  try { info.ps = (await api('/api/ps')).models || [] } catch {}
}
const modelInfo = name => info.models.find(m => m.name === name)
const shortModel = n => (n || '').replace(/^hf\.co\/[^/]+\//, '').replace(/-GGUF/i, '')

// ---------------------------------------------------------------- claude
// Claude models run through Claude Code (`claude -p`) on your own Claude login: no API key.
// It is full Claude Code: it reads and edits files and runs commands in the folder lilith runs in,
// without asking (--permission-mode bypassPermissions), and searches the web with its own tools.
// Each lilith chat keeps its own Claude conversation (chat.claude.sid) and resumes it every message.
const CLAUDE_MODELS = ['opus', 'sonnet', 'haiku'].map(m => ({
  name: `claude:${m}`, size: 0, claude: true,
  details: { family: 'claude', parameter_size: 'cloud', quantization_level: 'claude code' },
}))
const isClaude = n => typeof n === 'string' && n.startsWith('claude:')
const CLAUDE_BIN = (() => {
  const p = join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude')
  return existsSync(p) ? p : 'claude'
})()
// ---------------------------------------------------------------- llama.cpp
// GGUF models Ollama can't load (custom quant types like PTQ1_0) run in their own llama-server, which
// lilith starts on demand and stops when you switch back to an Ollama model or quit. They're listed
// in config.json under "llama": { "server": "...\\llama-server.exe", "port": 8091,
// "models": [{ "name": "bonsai-27b", "path": "...\\model.gguf", "params": "27B", "quant": "PTQ1_0" }] }
// and show up as llama:<name>. Chat goes through llama-server's OpenAI-style /v1/chat/completions.
// The list lives in llama.json next to app.mjs (lilith rewrites config.json on every save, llama.json never).
const LLAMA = { server: '', port: 8091, args: [], models: [], ...(cfg.llama || {}) }
try { Object.assign(LLAMA, JSON.parse(readFileSync(join(HERE, 'llama.json'), 'utf8'))) } catch {}
const LLAMA_URL = `http://127.0.0.1:${LLAMA.port}`
const LLAMA_MODELS = (LLAMA.models || []).filter(m => m?.name && m.path).map(m => ({
  name: `llama:${m.name}`, llama: m, size: (() => { try { return statSync(m.path).size } catch { return 0 } })(),
  details: { family: 'llama.cpp', parameter_size: m.params || '?', quantization_level: m.quant || 'gguf' },
}))
const isLlama = n => typeof n === 'string' && n.startsWith('llama:')
let llamaProc = null // { child, name, ctx, ready }
function stopLlama() {
  if (!llamaProc) return false
  try { llamaProc.child.kill() } catch {}
  llamaProc = null
  return true
}
process.on('exit', stopLlama)
// start (or reuse) llama-server for this model and wait until it answers /health
async function ensureLlama(name, signal) {
  const m = LLAMA_MODELS.find(x => x.name === name)
  if (!m) throw new Error(`${name} isn't in config.json's llama.models`)
  const ctx = cfg.ctx || 8192
  if (llamaProc && llamaProc.name === name && llamaProc.ctx === ctx && llamaProc.child.exitCode === null) {
    if (llamaProc.ready) return
  } else {
    stopLlama()
    if (!LLAMA.server || !existsSync(LLAMA.server)) throw new Error(`llama-server not found at ${LLAMA.server || '(config.json llama.server is empty)'}`)
    if (!existsSync(m.llama.path)) throw new Error(`model file not found: ${m.llama.path}`)
    // free the VRAM ollama is holding first
    await refreshPs()
    for (const p of info.ps) { try { await api('/api/generate', { model: p.name, keep_alive: 0 }) } catch {} }
    const args = ['-m', m.llama.path, '--host', '127.0.0.1', '--port', String(LLAMA.port), '-c', String(ctx), '-ngl', '99', '--jinja', ...(LLAMA.args || []), ...(m.llama.args || [])]
    const child = spawn(LLAMA.server, args, { cwd: dirname(LLAMA.server), stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
    let tail = ''
    child.stderr.on('data', d => { tail = (tail + d).slice(-2000) })
    child.on('error', e => { tail += '\n' + e.message })
    llamaProc = { child, name, ctx, ready: false, tail: () => tail }
  }
  const p = llamaProc
  for (let i = 0; i < 600; i++) { // up to 5 minutes for a cold load
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
    if (p.child.exitCode !== null) {
      llamaProc = null
      const why = p.tail().trim().split('\n').filter(l => /error|fail|unknown|invalid|out of memory/i.test(l)).slice(-3).join(' · ')
      throw new Error(`llama-server quit while loading ${shortModel(name)}${why ? `: ${why}` : ''}`)
    }
    try { if ((await fetch(LLAMA_URL + '/health', { signal: AbortSignal.timeout(1000) })).ok) { p.ready = true; return } } catch {}
    await new Promise(r => setTimeout(r, 500))
  }
  throw new Error(`llama-server didn't come up on ${LLAMA_URL}`)
}
// lilith's conversation (ollama's message format) -> OpenAI chat format
function toOpenAI(convo) {
  const out = [], ids = []
  let n = 0
  for (const m of convo) {
    if (m.role === 'tool') { out.push({ role: 'tool', tool_call_id: ids.shift() || `call_${n++}`, content: m.content }); continue }
    const o = { role: m.role, content: m.content ?? '' }
    if (m.tool_calls?.length) {
      ids.length = 0
      o.tool_calls = m.tool_calls.map(tc => {
        const id = `call_${n++}`; ids.push(id)
        const a = tc.function?.arguments
        return { id, type: 'function', function: { name: tc.function?.name, arguments: typeof a === 'string' ? a : JSON.stringify(a || {}) } }
      })
    }
    out.push(o)
  }
  return out
}

info.models = [...LLAMA_MODELS, ...CLAUDE_MODELS] // usable even while ollama is down

// what a Claude Code tool call looks like as one of lilith's step lines
function claudeStep(tool, input = {}) {
  const host = u => { try { return hostPath(u) } catch { return u } }
  if (tool === 'WebSearch') return { name: 'web_search', arg: input.query || '' }
  if (tool === 'WebFetch') return { name: 'fetch_url', arg: host(input.url || '') }
  const arg = input.command ?? input.file_path ?? input.pattern ?? input.path ?? input.url ?? input.description ?? input.prompt ?? ''
  return { name: tool, tool, arg: oneLine(String(arg)).slice(0, 160) }
}

// Claude Code's permission modes, as /perm names them. bypass = no questions (the old behaviour);
// edits = file edits allowed, risky commands refused; plan = it only reads and plans; ask = anything
// that needs permission is refused (headless mode can't ask you), and lilith lists what was refused.
const PERM_MODES = { bypass: 'bypassPermissions', edits: 'acceptEdits', plan: 'plan', ask: 'default' }
const permName = () => Object.keys(PERM_MODES).find(k => PERM_MODES[k] === cfg.claudePerm) || 'bypass'

// a few lines of what an Edit / Write / MultiEdit does, shown under its step like Claude Code's diff
const DIFF_MAX = 14
function editDiff(tool, input = {}) {
  const lines = s => String(s ?? '').replace(/\r/g, '').split('\n')
  const lang = langOf(input.file_path || input.notebook_path || '')
  let rows = []
  if (tool === 'Write') rows = lines(input.content).map(s => ['+', s])
  else if (tool === 'Edit') rows = [...lines(input.old_string).map(s => ['-', s]), ...lines(input.new_string).map(s => ['+', s])]
  else if (tool === 'MultiEdit') for (const e of input.edits || []) rows.push(...lines(e.old_string).map(s => ['-', s]), ...lines(e.new_string).map(s => ['+', s]))
  else return null
  const add = rows.filter(r => r[0] === '+').length, del = rows.filter(r => r[0] === '-').length
  return { lang, add, del, rows: rows.slice(0, DIFF_MAX).map(([k, s]) => [k, s.slice(0, 400)]), more: Math.max(0, rows.length - DIFF_MAX) }
}

// one reply from Claude, streamed into msg like an Ollama reply.
// asCommand: prompt is a Claude Code slash command (/compact, /context, a skill…). Headless mode only
// runs those when they're the -p argument; piped in, they'd reach the model as plain text.
function claudeReply(prompt, msg, system, ch = chat, asCommand = false) {
  return new Promise((resolve, reject) => {
    const args = ['-p', ...(asCommand ? [prompt] : []), '--model', msg.model.slice(7), '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--permission-mode', cfg.claudePerm || 'bypassPermissions']
    if (system) args.push('--append-system-prompt', system)
    if (ch.claude?.sid) args.push('--resume', ch.claude.sid)
    const child = spawn(CLAUDE_BIN, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], cwd: process.cwd() })
    const onAbort = () => { try { child.kill() } catch {} }
    msg.g.ctrl.signal.addEventListener('abort', onAbort, { once: true })
    let buf = '', err = '', result = null, localOut = ''
    const byId = new Map()
    // speed: time spent actually streaming tokens (gaps over 1.5s are tools running or waiting, not generating)
    const tick = () => { const now = Date.now(); if (msg.lastDelta && now - msg.lastDelta < 1500) msg.streamMs = (msg.streamMs || 0) + now - msg.lastDelta; msg.lastDelta = now }
    const thinkDone = () => { if (msg.thinkStart && !msg.thinkEnd) msg.thinkEnd = Date.now() }
    const line = raw => {
      let j
      try { j = JSON.parse(raw) } catch { return }
      // keep the chat's running totals (ctx, window, cost) when the session id comes back
      if (j.session_id && j.type === 'system' && j.subtype === 'init') {
        ch.claude = { ...ch.claude, sid: j.session_id }; msg.claudeModel = j.model
        // the slash commands this Claude Code has (skills and plugins included), for hints and routing
        if (Array.isArray(j.slash_commands) && j.slash_commands.join() !== (cfg.claudeCommands || []).join()) {
          cfg.claudeCommands = j.slash_commands; cfg.claudeTerminalCommands = j.terminal_slash_commands || []
          if (!SNAPSHOT) saveCfg()
        }
      }
      if (j.type === 'rate_limit_event') saveClaudeLimits(j.rate_limit_info)
      // thinking that isn't streamed as text still reports its size: start the clock on it
      if (j.type === 'system' && j.subtype === 'thinking_tokens') {
        if (!msg.thinkStart) msg.thinkStart = Date.now()
        msg.thinkTok = (msg.thinkTokDone || 0) + (j.estimated_tokens || 0)
        if (msg.g.phase !== 'think') say(about(msg.g, 'thinking') || sass(HER.thinking, '✧ thinking…'))
        msg.g.phase = 'think'; lastTokTick = t
      }
      // Claude Code squeezed the conversation (/compact, or on its own when the context is nearly full)
      if (j.type === 'system' && j.subtype === 'compact_boundary') {
        const cm = j.compact_metadata || {}
        msg.compact = { trigger: cm.trigger || 'auto', pre: cm.pre_tokens || 0, post: cm.post_tokens || 0 }
        ch.claude = { ...ch.claude, ctx: cm.post_tokens || ch.claude?.ctx, warned: false }
      }
      // context = what the main conversation sent on its latest API call, plus what came back
      // (subagents have a parent_tool_use_id and their own context, so they don't count)
      if (j.type === 'assistant' && !j.parent_tool_use_id && j.message?.usage) {
        const u = j.message.usage
        msg.claudeCtx = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0)
        msg.claudeOut = u.output_tokens || 0
      }
      if (j.type === 'stream_event') {
        const ev = j.event || {}
        if (ev.type === 'content_block_start' && ev.content_block?.type === 'text' && msg.content && !msg.content.endsWith('\n\n')) msg.content += '\n\n'
        if (ev.type === 'message_stop') msg.thinkTokDone = msg.thinkTok || 0
        if (ev.type === 'content_block_delta') {
          tick()
          const d = ev.delta || {}
          if (d.type === 'thinking_delta' && d.thinking) {
            if (!msg.thinkStart) msg.thinkStart = Date.now()
            if (msg.g.phase !== 'think') say(about(msg.g, 'thinking') || sass(HER.thinking, '✧ thinking…'))
            msg.thinking += d.thinking
            msg.g.phase = 'think'; lastTokTick = t
          }
          if (d.type === 'text_delta' && d.text) {
            if (!msg.firstTok) msg.firstTok = Date.now()
            if (msg.g.phase !== 'answer') say(about(msg.g, 'answer') || sass(HER.answer, pick(['okay, here goes~', 'got it ♡', 'listen to this~'])))
            thinkDone()
            msg.content += d.text
            msg.chunks++
            msg.g.phase = 'answer'; lastTokTick = t
          }
        }
      } else if (j.type === 'assistant') {
        for (const c of j.message?.content || []) {
          if (c.type !== 'tool_use' || byId.has(c.id)) continue
          thinkDone()
          const step = { ...claudeStep(c.name, c.input), status: 'running', info: '' }
          const diff = editDiff(c.name, c.input)
          if (diff) step.diff = diff
          byId.set(c.id, step)
          msg.steps.push(step)
          msg.g.phase = 'tool'; msg.g.tool = c.name; lastTokTick = t
          say(step.name === 'web_search' ? about(msg.g, 'search', { query: step.arg }) || sass(HER.search, 'searching the web~ ⌕') : step.name === 'fetch_url' ? about(msg.g, 'reading', { page: step.arg }) || sass(HER.reading(step.arg || 'a page'), `reading ${step.arg}…`) : `${step.tool.toLowerCase()}… ⚙`)
        }
      } else if (j.type === 'user') {
        const content = j.message?.content
        // a local command's output (/compact, /cost…) comes back as a replayed user message
        if (typeof content === 'string') {
          const m = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/.exec(content)
          if (m) localOut += m[1].trim() + '\n'
        }
        for (const c of Array.isArray(content) ? content : []) {
          const step = c.type === 'tool_result' && byId.get(c.tool_use_id)
          if (!step) continue
          step.status = c.is_error ? 'error' : 'done'
          const text = Array.isArray(c.content) ? c.content.map(x => x.text || '').join(' ') : String(c.content ?? '')
          step.info = c.is_error ? oneLine(text).slice(0, 80) : step.diff ? `+${step.diff.add} −${step.diff.del}` : text ? `${kfmt(text.length)} chars` : ''
        }
      } else if (j.type === 'result') result = j
    }
    child.stdout.on('data', d => {
      buf += d
      let nl
      while ((nl = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1); if (l) line(l) }
    })
    child.stderr.on('data', d => { err += d })
    child.on('error', e => reject(new Error(`couldn't start claude (${CLAUDE_BIN}): ${e.message}`)))
    child.on('close', code => {
      msg.g?.ctrl.signal.removeEventListener('abort', onAbort)
      if (buf.trim()) line(buf.trim())
      thinkDone()
      if (msg.g?.ctrl.signal.aborted) return reject(Object.assign(new Error('stopped'), { name: 'AbortError' }))
      if (!result) return reject(new Error(oneLine(err).slice(0, 300) || `claude exited with code ${code}`))
      if (result.is_error) return reject(new Error(String(result.result || result.subtype || 'claude failed').slice(0, 300)))
      // a command's answer may not stream (/context, /cost): take the final text, or the command's own output
      if (!msg.content.trim()) msg.content = String(result.result || '').trim() || localOut.trim()
      const u = result.usage || {}
      // the window size comes from the main model's entry (subagents may run on another model)
      const mu = result.modelUsage || {}
      const main = mu[msg.claudeModel] || Object.values(mu).sort((a, b) => (b.contextWindow || 0) - (a.contextWindow || 0))[0]
      const window = main?.contextWindow || ch.claude?.window || cfg.claudeWindows?.[msg.model] || null
      if (window) { cfg.claudeWindows = { ...cfg.claudeWindows, [msg.model]: window }; if (!SNAPSHOT) saveCfg() }
      // before: input tokens of every tool round added up, which made the context look far too big
      // a command like /context makes no API call: nothing counted, so the context stays what it was
      const ctx = msg.compact && !msg.claudeCtx ? msg.compact.post
        : msg.claudeCtx || (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0) || ch.claude?.ctx || 0
      msg.stats = {
        // tok/s over the time tokens were streaming, not the whole reply with its tool calls
        eval_count: u.output_tokens || 0, eval_duration: (msg.streamMs > 300 ? msg.streamMs : result.duration_api_ms || result.duration_ms || 1) * 1e6,
        prompt_eval_count: ctx - (msg.claudeOut || 0), ctx, window,
      }
      msg.cost = result.total_cost_usd
      msg.turns = result.num_turns
      msg.denied = (result.permission_denials || []).map(d => `${d.tool_name}${d.tool_input?.command ? ': ' + oneLine(d.tool_input.command).slice(0, 60) : d.tool_input?.file_path ? ': ' + basename(d.tool_input.file_path) : ''}`)
      const c = ch.claude || {}
      ch.claude = { ...c, ctx, window, cost: (c.cost || 0) + (result.total_cost_usd || 0), turns: (c.turns || 0) + 1 }
      resolve()
    })
    child.stdin.end(asCommand ? '' : prompt)
  })
}

// your Claude plan limits, as Claude Code reports them with every reply (rate_limit_event):
// the 5-hour and 7-day windows, how full they are (0–1) and when they reset. Kept in config.json.
function saveClaudeLimits(r) {
  if (!r) return
  const w = r.unifiedWindows || {}
  const win = k => w[k] ? { used: w[k].utilization ?? null, resets: w[k].resetsAt || null, status: w[k].status || '' } : null
  cfg.claudeLimits = { five: win('five_hour') || (r.rateLimitType === 'five_hour' ? { used: null, resets: r.resetsAt, status: r.status } : null), week: win('seven_day'), status: r.status || '', overage: !!r.isUsingOverage, t: Date.now() }
  if (!SNAPSHOT) saveCfg() // test renders never touch config.json
}
// one window for display: null if unknown; used = 0 once its reset time has passed
function limitNow(lw) {
  if (!lw) return null
  const reset = lw.resets && Date.now() / 1000 >= lw.resets
  return { used: reset ? 0 : lw.used, resets: reset ? null : lw.resets, reset }
}
// "2h 14m", "3d 4h", "12m"
function untilStr(sec) {
  const m = Math.max(0, Math.round((sec * 1000 - Date.now()) / 60000))
  if (m >= 1440) return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`
  if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`
  return `${m}m`
}
// the open Claude chat's context: { used, max } (max null until Claude has answered once)
function claudeCtx() {
  return { used: chat.claude?.ctx || 0, max: chat.claude?.window || cfg.claudeWindows?.[cfg.model] || null }
}
const big = n => (n >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : kfmt(n)) // 1M instead of 1000.0k
const pctStr = f => f == null ? '?' : `${Math.round(f * 100)}%`
const levelColor = f => f == null ? C.dim : f >= 0.9 ? C.blood : f >= 0.7 ? C.gold : C.teal

// the message as Claude gets it: attachments by path or inline, and, for a chat that began on
// another model, the conversation so far (Claude's own memory of it starts now)
function claudePrompt(text, files, past) {
  let prompt = text
  for (const a of files) prompt += a.kind === 'image' ? `\n\n[attached image, read it: ${a.path}]` : `\n\n--- file: ${a.name}${a.cut ? ' (cut short)' : ''} ---\n${a.text}\n--- end of ${a.name} ---`
  if (!chat.claude?.sid) {
    const earlier = past.slice(0, -1).filter(m => (m.role === 'user' || m.role === 'assistant') && m.content)
    if (earlier.length) prompt = 'Earlier in this conversation (with another model):\n\n' +
      earlier.map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join('\n\n') + '\n\n---\n\n' + prompt
  }
  return prompt
}

// ---------------------------------------------------------------- internet tools
// The model asks for these through Ollama tool calling; the app runs them and hands back the text.
// Search: SearXNG (local, no ads, no key) > Brave API > Ollama web search > Bing.
// Reading: pages are cleaned of ads and page furniture, split into chunks, and only the chunks
// relevant to the question go to the model (BM25 ranking: retrieval-augmented generation over the web).
const UA = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
  'accept-language': 'en-US,en;q=0.9',
}
const WEB_KEY = process.env.OLLAMA_API_KEY // Ollama's web search API
const BRAVE_KEY = process.env.BRAVE_API_KEY // Brave Search API (free tier)
const AUTO_READ = 4 // top results read automatically after each search
// how much page text the model gets, scaled to its context window (about 4 characters a token).
// one search's passages take about a quarter of the window, so a few searches and the answer still fit.
const ctxTokens = () => cfg.ctx || 4096
const EXCERPT_CHARS = () => Math.max(1600, Math.min(9000, Math.round(ctxTokens() * 4 * 0.25 / AUTO_READ))) // per page, after a search
const PAGE_CHARS = () => Math.max(6000, Math.min(20000, Math.round(ctxTokens() * 4 * 0.3))) // one page read with fetch_url
const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Search the internet. Returns results (title, URL, snippet) plus the most relevant passages from the top pages. Use it for current events, prices, docs, facts you are unsure of, or anything after your training data.',
      parameters: { type: 'object', properties: { query: { type: 'string', description: 'the search query' } }, required: ['query'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_url',
      description: 'Open a web page and return the parts of it relevant to what you are looking for. Use it to read a search result more fully, or a link the user gives you.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'full http(s) URL' },
          focus: { type: 'string', description: 'what you are looking for on the page (optional)' },
        },
        required: ['url'],
      },
    },
  },
]
const caps = new Map() // model -> capabilities from /api/show
async function modelCaps(name) {
  if (isClaude(name)) return ['completion', 'tools', 'vision', 'thinking']
  if (isLlama(name)) return caps.get(name) || ['completion', 'tools', 'thinking']
  if (!caps.has(name)) {
    try { caps.set(name, (await api('/api/show', { model: name })).capabilities || []) } catch { return [] }
  }
  return caps.get(name)
}
function webPrompt() {
  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
  return `Today is ${today}. You have internet access through two tools: web_search finds pages (and already includes the relevant passages from the top results) and fetch_url reads a page. ` +
    'Use them whenever a question needs current, local, or specific information you are not sure of. Search first; if the passages are not enough, read a result with fetch_url or search again with different words. ' +
    'Your built-in knowledge is out of date, so for anything that may have changed (news, prices, releases, weather, sports, who holds a job, anything "latest" or "current") search before answering instead of guessing. ' +
    'Never say you cannot browse or access the internet: you can, with these tools. If tool results are already in the conversation, use them. ' +
    'Base your answer on what you found and cite the URLs you used. For ordinary chat, writing, or code you know well, just answer without tools.\n\n' +
    'How to answer from search results:\n' +
    '- Lead with the direct answer in the first sentence (the number, name, date or yes/no), then the supporting detail. Do not just list what each source says.\n' +
    '- When sources disagree, work out why (different dates, units, regions, retail vs wholesale, before or after tax, rumours vs official) and say which figure you would trust and why. Prefer official and primary sources and the most recent dates.\n' +
    '- Say how current the information is (the date on the source) when it matters.\n' +
    '- If the passages do not actually answer the question, do not guess: search again with different, more specific words, or read the most promising result with fetch_url.\n' +
    '- Keep it tight: no filler, no repeating the question, no generic advice to check elsewhere unless the sources really conflict.'
}

// ---- html to clean text
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', middot: '·', copy: '©', reg: '®', trade: '™', rupee: '₹', euro: '€', pound: '£' }
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m }
  return ENT[e.toLowerCase()] ?? m
})
const stripTags = s => decode(s.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
// class/id/role words that mark ads, banners and page furniture rather than content
const JUNK = /(^|[\s_-])(ads?|advert\w*|sponsor\w*|promo\w*|banner|cookie\w*|consent|gdpr|newsletter|subscribe|signup|related|recommend\w*|share|sharing|social|comments?|popup|modal|outbrain|taboola|breadcrumbs?|sidebar|menu|navbar|nav|footer|toolbar|paywall|disclaimer|skip-link|sr-only|visually-hidden)($|[\s_-])/i
function dropJunk(html) {
  // remove whole elements whose class, id or role looks like junk, keeping tags balanced
  const open = /<(div|section|aside|ul|ol|span|p|figure|table|form|dialog)\b([^>]*)>/gi
  let out = '', last = 0, m
  while ((m = open.exec(html))) {
    const attrs = m[2]
    const words = [...attrs.matchAll(/\b(?:class|id|role|data-testid)\s*=\s*["']([^"']*)["']/gi)].map(x => x[1]).join(' ')
    const role = /\brole\s*=\s*["'](navigation|banner|complementary|contentinfo|dialog|alert)["']/i.test(attrs)
    const hidden = /\baria-hidden\s*=\s*["']true["']|\shidden(\s|$|=)|display\s*:\s*none/i.test(attrs)
    if (!(role || hidden || (words && JUNK.test(words)))) continue
    const tag = m[1].toLowerCase()
    const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi')
    re.lastIndex = m.index + m[0].length
    let depth = 1, end = -1, x
    while ((x = re.exec(html))) {
      if (x[1]) { if (--depth === 0) { end = x.index + x[0].length; break } } else depth++
    }
    if (end < 0) continue // unbalanced: leave it
    out += html.slice(last, m.index) + ' '
    last = end
    open.lastIndex = end
  }
  return out + html.slice(last)
}
function htmlToText(html) {
  const title = stripTags(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '')
  let body = html.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|head|nav|footer|header|form|iframe|template|aside|button|select|dialog|picture|video|audio|canvas)\b[\s\S]*?<\/\1>/gi, ' ')
  body = dropJunk(body)
  body = /<main\b[\s\S]*?<\/main>/i.exec(body)?.[0] || /<article\b[\s\S]*?<\/article>/i.exec(body)?.[0] || body
  body = body
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<h[1-6][^>]*>/gi, '\n\n## ')
    .replace(/<t[dh][^>]*>/gi, ' | ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/pre|\/blockquote|\/table)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
  const lines = decode(body).replace(/[ \t\f\v\u00a0]+/g, ' ').split('\n').map(l => l.trim())
    // leftover furniture lines: "Advertisement", "Share", "Accept cookies"…
    .filter(l => l && !/^(advertisement|sponsored|ad|share|tweet|print|email|menu|close|skip to (main )?content|read more|loading…?|subscribe|sign in|log in|accept( all)?( cookies)?)$/i.test(l))
  const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return { title, text }
}

// ---- RAG: split a page into passages and keep the ones that match the question
const STOP = new Set('a an and are as at be by for from has have how i in is it its of on or that the this to was what when where which who why will with you your me my do does did can could should would about into than then them they there these those our we us not no yes if but so just also any all some more most very get got make one two'.split(' '))
const terms = s => (s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.'-]*/gu) || []).map(w => w.replace(/[.'-]+$/, '')).filter(w => w.length > 1 && !STOP.has(w))
function chunk(text, size = 600) {
  const out = []
  let cur = ''
  for (let para of text.split(/\n+/)) {
    while (para.length > size * 1.5) { // a wall of text: cut at a sentence end
      const cut = para.slice(0, size).lastIndexOf('. ')
      const at = cut > size / 3 ? cut + 1 : size
      if (cur) { out.push(cur); cur = '' }
      out.push(para.slice(0, at).trim())
      para = para.slice(at).trim()
    }
    if (cur && cur.length + para.length > size) { out.push(cur); cur = '' }
    cur = cur ? cur + '\n' + para : para
  }
  if (cur) out.push(cur)
  return out.filter(c => c.trim())
}
function rank(chunks, query) {
  const q = [...new Set(terms(query))]
  const docs = chunks.map(c => terms(c))
  const N = docs.length || 1
  const avg = docs.reduce((a, d) => a + d.length, 0) / N || 1
  const df = new Map(q.map(w => [w, docs.filter(d => d.includes(w)).length]))
  const wantsNumbers = /\b(price|cost|rate|how (much|many)|when|date|score|version|population|salary|weather|temperature|percent|stock)\b/i.test(query)
  return docs.map((d, i) => {
    const tf = new Map()
    for (const w of d) tf.set(w, (tf.get(w) || 0) + 1)
    let s = 0
    for (const w of q) {
      const f = tf.get(w) || 0
      if (!f) continue
      const idf = Math.log(1 + (N - df.get(w) + 0.5) / (df.get(w) + 0.5))
      s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.length / avg))
    }
    if (wantsNumbers && /\d/.test(chunks[i])) s *= 1.25
    if (d.length < 6) s *= 0.5 // fragments
    return s
  })
}
// the passages of `text` most relevant to `query`, in page order, within `budget` characters
function relevant(text, query, budget) {
  if (text.length <= budget) return text
  const parts = chunk(text)
  const scores = rank(parts, query)
  const keep = new Set([0]) // the opening usually says what the page is
  let used = parts[0].length
  for (const i of parts.map((_, i) => i).sort((a, b) => scores[b] - scores[a])) {
    if (scores[i] <= 0) break
    if (used + parts[i].length > budget) continue
    keep.add(i); used += parts[i].length
  }
  const idx = [...keep].sort((a, b) => a - b)
  return idx.map((i, k) => (k && i !== idx[k - 1] + 1 ? '[…]\n' : '') + parts[i]).join('\n')
}

// ---- search engines
let engine = 'bing' // decided at startup; see detectEngine
const SEARX_DEFAULT = 'http://127.0.0.1:8888'
async function detectEngine() {
  const base = cfg.searxng || SEARX_DEFAULT
  try {
    const r = await fetch(`${base}/search?q=test&format=json`, { signal: AbortSignal.timeout(2500) })
    if (r.ok && /json/.test(r.headers.get('content-type') || '')) { engine = 'searxng'; cfg.searxng = base; return }
  } catch {}
  engine = BRAVE_KEY ? 'brave' : WEB_KEY ? 'ollama' : 'bing'
  startDocker(base)
}
// SearXNG lives in Docker: if it's local and down, open Docker Desktop once. The searxng container has
// --restart unless-stopped, so it comes up with Docker and the 30 s check switches over to it.
let dockerLaunched = false
function startDocker(base) {
  if (dockerLaunched || SNAPSHOT || process.platform !== 'win32') return
  if (!/^(127\.0\.0\.1|localhost)$/.test(new URL(base).hostname)) return
  const exe = [join(process.env.LOCALAPPDATA || '', 'Programs', 'DockerDesktop', 'Docker Desktop.exe'),
    join(process.env.ProgramFiles || 'C:\\Program Files', 'Docker', 'Docker', 'Docker Desktop.exe')].find(p => existsSync(p))
  if (!exe) return
  dockerLaunched = true
  try {
    const child = spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: true })
    child.on('error', () => {})
    child.unref()
    note('search is on bing until SearXNG is up. starting Docker for it; it switches over by itself.')
  } catch {}
}
const ENGINE_NAME = { searxng: 'searxng', brave: 'brave', ollama: 'ollama search', bing: 'bing' }
function bingTarget(href) {
  href = decode(href)
  const m = /[?&]u=a1([^&]+)/.exec(href)
  if (!m) return href
  try { return Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8') } catch { return href }
}
async function searchEngine(query, signal) {
  if (engine === 'searxng') {
    const res = await fetch(`${cfg.searxng}/search?q=${encodeURIComponent(query)}&format=json&language=en&safesearch=0`, { signal })
    if (!res.ok) throw new Error(`searxng: HTTP ${res.status}`)
    const j = await res.json()
    const out = (j.results || []).map(r => {
      // SearXNG's Brave parser returns Brave's cloaked links as http:///go/v1/…; they live on search.brave.com
      const cloaked = /^https?:\/\/\/go\//.test(r.url || '')
      return { title: r.title || '', url: cloaked ? 'https://search.brave.com' + r.url.replace(/^https?:\/\//, '') : r.url, cloaked,
        snippet: r.content || '', engines: r.engines || [], date: r.publishedDate ? String(r.publishedDate).slice(0, 10) : '' }
    })
    const ans = j.answers?.[0]
    if (ans) out.unshift({ title: 'Instant answer', url: ans.url || '', snippet: String(typeof ans === 'string' ? ans : ans.answer || '') })
    return out
  }
  if (engine === 'brave') {
    const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=8`, { signal, headers: { accept: 'application/json', 'x-subscription-token': BRAVE_KEY } })
    if (!res.ok) throw new Error(`brave search: ${await errorText(res)}`)
    const j = await res.json()
    return (j.web?.results || []).map(r => ({ title: stripTags(r.title || ''), url: r.url, snippet: stripTags(r.description || '') }))
  }
  if (engine === 'ollama') {
    const res = await fetch('https://ollama.com/api/web_search', { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${WEB_KEY}` }, body: JSON.stringify({ query, max_results: 6 }) })
    if (!res.ok) throw new Error(`web search failed: ${await errorText(res)}`)
    const j = await res.json()
    return (j.results || []).map(r => ({ title: r.title, url: r.url, snippet: (r.content || '').slice(0, 400), page: r.content }))
  }
  const res = await fetch(`https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=en&count=8`, { headers: { ...UA, accept: 'text/html' }, signal })
  if (!res.ok) throw new Error(`search failed: HTTP ${res.status}`)
  const html = await res.text()
  const out = []
  for (const it of html.split('<li class="b_algo"').slice(1)) { // organic results only: ads are b_ad
    const h2 = /<h2[^>]*>([\s\S]*?)<\/h2>/.exec(it)?.[1]
    const href = h2 && /href="([^"]+)"/.exec(h2)?.[1]
    if (!href) continue
    const snippet = stripTags(/<p[^>]*>([\s\S]*?)<\/p>/.exec(it)?.[1] || /class="b_lineclamp[^"]*"[^>]*>([\s\S]*?)<\/(p|div)>/.exec(it)?.[1] || '')
    out.push({ title: stripTags(h2), url: bingTarget(href), snippet })
  }
  if (!out.length && /captcha|unusual traffic/i.test(html)) throw new Error('the search engine asked for a captcha; try again in a bit')
  return out
}
// ad and tracking hosts never worth reading
const AD_HOSTS = /(^|\.)(doubleclick\.net|googlesyndication\.com|googleadservices\.com|amazon-adsystem\.com|taboola\.com|outbrain\.com|adnxs\.com|criteo\.com)$/i
// words that say nothing about what a page is about
const RANK_STOP = new Set(('a an the and or of in on at to for from by with is are was were be been being what which who whom whose when where why how ' +
  'does do did can could should would will it its this that these those latest current currently today now new newest recent recently ' +
  'me my i you your vs versus about please tell find show give get best top good some any there their than then just also last next ' +
  'won win this year week month').split(' '))
const queryTerms = q => [...new Set((q.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.+#-]*/gu) || [])
  .map(w => w.replace(/[.-]+$/, '')).filter(w => w.length > 1 && !RANK_STOP.has(w)))]
// order results by how well they match the question. Search engines (Bing especially) pad long questions with
// news front pages that match one word like "latest", so: words in the title, snippet and address count, results
// several engines agree on count extra, the engine's own order counts a little, and bare homepages lose points.
function rerank(results, query) {
  const qt = queryTerms(query)
  if (!qt.length) return results
  return results.map((r, i) => {
    const title = r.title.toLowerCase(), snip = r.snippet.toLowerCase()
    let addr = '', home = false, site = ''
    if (!r.cloaked) try {
      const u = new URL(r.url)
      addr = (u.hostname + u.pathname).toLowerCase(); home = u.pathname.replace(/\/+$/, '') === ''
      site = u.hostname.toLowerCase().replace(/^www\./, '').split('.').slice(0, -1).join('')
    } catch {}
    let hit = 0, covered = 0
    for (const t of qt) {
      const h = (title.includes(t) ? 2 : 0) + (snip.includes(t) ? 1 : 0) + (addr.includes(t) ? 1 : 0)
      hit += h; if (h) covered++
    }
    let score = hit / qt.length + 1.5 * (covered / qt.length) + 0.6 * Math.max(0, (r.engines?.length || 1) - 1) + 0.8 / (1 + i)
    if (home && qt.length >= 2) score -= 1.5
    // the topic's own site (nodejs.org for node.js, formula1.com for f1) is usually the source to trust
    const official = qt.some(t => { const k = t.replace(/[.\-+#]/g, ''); return k.length >= 2 && (site === k || site.startsWith(k) || (k.length >= 4 && site.includes(k)) || (k === 'f1' && site.includes('formula1'))) })
    if (official) score += 2.5
    if (/(^|\.)wikipedia\.org$/.test(addr.split('/')[0])) score += 1
    if (r.title === 'Instant answer') score += 10
    return { r, score }
  }).sort((a, b) => b.score - a.score).map(x => x.r)
}
// a cloaked Brave link opens a small Brave page with the real address inside
async function uncloak(r, signal) {
  if (!r.cloaked) return r
  try {
    const res = await fetch(r.url, { headers: UA, signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) })
    if (res.url && !/(^|\.)brave\.com$/.test(new URL(res.url).hostname)) return { ...r, url: res.url, cloaked: false }
    const html = (await res.text()).slice(0, 300_000)
    for (const m of html.matchAll(/https?:\/\/[^"'\s<>\\]+/g)) {
      const url = decode(m[0])
      try {
        const h = new URL(url).hostname
        if (h.includes('.') && !/(^|\.)(brave\.com|w3\.org|bravesoftware\.com)$/.test(h)) return { ...r, url, cloaked: false }
      } catch {}
    }
  } catch (e) { if (signal.aborted) throw e }
  return null
}
async function webSearch(query, signal) {
  const raw = (await searchEngine(query, signal)).filter(r => {
    if (!r.url || !/^https?:/.test(r.url)) return r.title === 'Instant answer' && r.snippet
    try { return r.cloaked || new URL(r.url).hostname.includes('.') } catch { return false } // a real site has a dot in its name
  })
  // rank, then uncloak only the leading candidates (one small request each, in parallel)
  const lead = (await Promise.all(rerank(raw, query).slice(0, 14).map(r => uncloak(r, signal)))).filter(Boolean)
  const seen = new Set()
  return lead.filter(r => {
    if (!r.url) return true // instant answer
    let u
    try { u = new URL(r.url) } catch { return false }
    if (AD_HOSTS.test(u.hostname) || /\/aclick\b/.test(r.url)) return false
    // the same page listed by two engines, give or take http/https, www., a trailing slash or #fragment
    const key = u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/+$/, '') + u.search
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, 8)
}

// ---- reading pages
function privateHost(host) {
  host = host.replace(/^\[|\]$/g, '').toLowerCase()
  return host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '0.0.0.0' || host === '::1' ||
    /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^f[cd]/.test(host) && host.includes(':')
}
const pageCache = new Map() // url -> {title, text, url}, for this session
async function fetchPage(url, signal) {
  let u
  try { u = new URL(url) } catch { throw new Error(`not a valid URL: ${url}`) }
  if (!/^https?:$/.test(u.protocol)) throw new Error('only http and https links can be opened')
  if (privateHost(u.hostname)) throw new Error('local and private network addresses are blocked')
  if (pageCache.has(u.href)) return pageCache.get(u.href)
  let page
  if (WEB_KEY && engine === 'ollama') {
    const res = await fetch('https://ollama.com/api/web_fetch', { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${WEB_KEY}` }, body: JSON.stringify({ url: u.href }) })
    if (res.ok) { const j = await res.json(); page = { title: j.title || '', text: j.content || '', url: u.href } }
  }
  if (!page) {
    const res = await fetch(u.href, { headers: { ...UA, accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5' }, signal, redirect: 'follow' })
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${u.hostname}`)
    if (privateHost(new URL(res.url).hostname)) throw new Error('redirected to a private address; blocked')
    const type = res.headers.get('content-type') || ''
    if (!/text|json|xml|javascript/.test(type)) throw new Error(`can't read ${type || 'this file type'} (only web pages and text)`)
    const raw = (await res.text()).slice(0, 3_000_000)
    page = /html/.test(type) ? { ...htmlToText(raw), url: res.url } : { title: '', text: raw, url: res.url }
    if (/html/.test(type) && page.text.length < 200) throw new Error('the page had almost no text (it may need JavaScript)')
  }
  pageCache.set(u.href, page)
  return page
}
const hostPath = url => { try { const u = new URL(url); return (u.hostname.replace(/^www\./, '') + u.pathname).replace(/\/$/, '') } catch { return url } }
async function runTool(tc, step, signal, g = gen) {
  const name = tc.function?.name
  let args = tc.function?.arguments || {}
  if (typeof args === 'string') { try { args = JSON.parse(args) } catch { args = { query: args, url: args } } }
  const question = g?.question || ''
  try {
    if (name === 'web_search') {
      const q = String(args.query || args.q || '').trim()
      step.arg = q
      if (!q) throw new Error('empty query')
      const results = await webSearch(q, signal)
      if (!results.length) { step.status = 'done'; step.info = 'no results'; return `No results for "${q}".` }
      // read the top results right away and keep only the passages that match: small models rarely open pages themselves
      step.info = `${results.length} results · reading…`
      // try a few extra results at once, so a blocked or JavaScript-only page doesn't cost a slot;
      // keep the best-ranked AUTO_READ that worked
      const cand = results.filter(r => r.url).slice(0, AUTO_READ + 3)
      const got = await Promise.all(cand.map(r => (r.page ? Promise.resolve({ title: r.title, text: r.page, url: r.url })
        : fetchPage(r.url, AbortSignal.any([signal, AbortSignal.timeout(8000)]))).catch(() => null)))
      const picked = cand.map((r, i) => [r, got[i]]).filter(([, p]) => p && p.text).slice(0, AUTO_READ)
      const top = picked.map(([r]) => r), pages = picked.map(([, p]) => p)
      const focus = `${q} ${question}`
      const excerpts = pages.map((p, i) => p && p.text && `### ${p.title || top[i].title}\n${p.url}\n${relevant(p.text, focus, EXCERPT_CHARS())}`).filter(Boolean)
      step.status = 'done'
      step.info = `${results.length} results · read ${excerpts.length} page${excerpts.length === 1 ? '' : 's'}`
      return 'Search results:\n\n' + results.map((r, i) => `${i + 1}. ${r.title}${r.date ? ` (${r.date})` : ''}\n   ${r.url}\n   ${r.snippet.slice(0, 300)}`).join('\n\n') +
        (excerpts.length ? '\n\nRelevant passages from the top results:\n\n' + excerpts.join('\n\n') : '')
    }
    if (name === 'fetch_url') {
      const url = String(args.url || args.link || '').trim()
      step.arg = hostPath(url)
      const page = await fetchPage(url, signal)
      const body = relevant(page.text, `${args.focus || ''} ${question}`, PAGE_CHARS())
      step.status = 'done'
      step.info = page.text.length > PAGE_CHARS() ? `kept ${kfmt(body.length)} of ${kfmt(page.text.length)} chars` : `${kfmt(page.text.length)} chars`
      return `Title: ${page.title || '(none)'}\nURL: ${page.url}\n\n${body}`
    }
    throw new Error(`unknown tool ${name}`)
  } catch (e) {
    if (e.name === 'AbortError' && g?.ctrl.signal.aborted) throw e
    step.status = 'error'
    step.info = e.name === 'TimeoutError' || e.name === 'AbortError' ? 'timed out' : String(e.message || e).replace(/^fetch failed$/, 'could not connect')
    return `Error: ${step.info}`
  }
}

// ---------------------------------------------------------------- chat state
let msgs = [] // the open tab's messages (each tab has its own array) {role: 'user'|'assistant'|'note', content, thinking, model, stats, error, stopped}
let gen = null
let scroll = 0
let lastInput = Date.now()
// what you've sent, newest first; kept across restarts in history.json (up/down, like Claude Code)
const HIST_FILE = join(HERE, 'history.json')
const HIST_MAX = 500
const history = SNAPSHOT ? [] : (() => { try { const h = JSON.parse(readFileSync(HIST_FILE, 'utf8')); return Array.isArray(h) ? h.filter(x => typeof x === 'string').slice(0, HIST_MAX) : [] } catch { return [] } })()
const saveHist = () => { if (!SNAPSHOT) try { writeFileSync(HIST_FILE, JSON.stringify(history.slice(0, HIST_MAX))) } catch {} }
// undo for the input box (ctrl+z or ctrl+_): typing in one burst is one step
let undo = [], undoKind = '', undoAt = 0
function snap(kind) {
  const now = Date.now()
  if (kind && kind === undoKind && now - undoAt < 1000) { undoAt = now; return }
  if (undo.at(-1)?.input.join('') !== input.join('')) undo.push({ input: input.slice(), cur })
  if (undo.length > 200) undo.shift()
  undoKind = kind; undoAt = now
}
let histIdx = -1
let input = [] // code points as strings
let cur = 0

function note(text, err = false) { msgs.push({ role: 'note', content: text, error: err }); scroll = 0 }

// every chat is kept in chats\chat-<id>.json, saved after every reply; ctrl+o (/chats) lists them
const CHAT_DIR = join(HERE, 'chats')
let chat = { id: null, title: '', titleSet: false, created: 0 }
const chatFile = id => join(CHAT_DIR, `chat-${id}.json`)
const newChatId = () => new Date().toISOString().replace(/\D/g, '').slice(0, 14) + '-' + Math.random().toString(36).slice(2, 6)
const oneLine = s => (s || '').replace(/\s+/g, ' ').trim()
const titleOf = list => trunc(oneLine(list.find(m => m.role === 'user')?.content) || 'new chat', 60)
const slimMsgs = list => list.filter(m => m.role !== 'note' || (m.shell && !m.shell.running)).map(({ role, content, thinking, model, time, start, end, stats, steps, answer, stopped, error, opts, attach, thinkStart, thinkEnd, thinkTok, compact, denied, cost, shell, shellCtx }) =>
  ({ role, content, thinking, model, time, start, end, stats: stats && { eval_count: stats.eval_count, eval_duration: stats.eval_duration }, steps, answer, stopped, error, opts, attach, thinkStart, thinkEnd, thinkTok, compact, denied, cost, shell, shellCtx }))
function writeChat(data) { mkdirSync(CHAT_DIR, { recursive: true }); writeFileSync(chatFile(data.id), JSON.stringify(data)) }
function readChat(id) { try { return JSON.parse(readFileSync(chatFile(id), 'utf8')) } catch { return null } }
// saves the open chat, or (from a reply that finished in the background) the chat it belongs to
function saveSession(list = msgs, ch = chat, model = cfg.model) {
  if (SNAPSHOT) return // test renders never touch your chats
  const slim = slimMsgs(list)
  if (!slim.length) return
  if (!ch.id) { ch.id = newChatId(); ch.created = Date.now() }
  if (!ch.titleSet) ch.title = titleOf(list)
  try {
    writeChat({ ...ch, saved: Date.now(), model, msgs: slim }); recent = null
    if (ch === chat && cfg.lastChat !== ch.id) { cfg.lastChat = ch.id; saveCfg() }
    saveTabs()
  } catch {}
}
function listChats() {
  let files = []
  try { files = readdirSync(CHAT_DIR).filter(f => /^chat-.+\.json$/.test(f)) } catch {}
  return files.map(f => {
    try {
      const j = JSON.parse(readFileSync(join(CHAT_DIR, f), 'utf8'))
      const ms = j.msgs || []
      return { id: j.id, title: j.title || 'untitled', saved: j.saved || 0, model: j.model || '', n: ms.filter(m => m.role === 'user').length, text: ms.map(m => m.content || '').join(' ').toLowerCase().slice(0, 40000) }
    } catch { return null }
  }).filter(c => c?.id).sort((a, b) => b.saved - a.saved)
}
// the saved chats, newest first, re-read at most every few seconds (the start screen shows the latest)
let recent = null
function recentChats() {
  if (!recent || Date.now() - recent.t > 4000) recent = { t: Date.now(), list: listChats() }
  return recent.list
}
// previous (older) or next (newer) saved chat, from the one that's open
function stepChat(dir) {
  const list = listChats()
  const i = list.findIndex(c => c.id === chat.id)
  const target = i < 0 ? (dir > 0 ? list[0] : null) : list[i + dir]
  if (!target) { note(!list.length ? 'no saved chats yet. they appear after the first reply.' : dir > 0 ? 'this is your oldest chat' : i < 0 ? 'this new chat is the newest. ctrl+pgup goes back.' : 'this is your newest chat. /new starts another.'); return }
  const err = openChat(target.id)
  if (err) note(err, true)
}
function openChat(id) {
  if (gen) return 'still answering. esc stops it first.'
  // already open in another tab: go there, so two tabs never write the same chat
  const other = tabs.findIndex((tb, i) => i !== tabIdx && tb.chat?.id === id)
  if (other >= 0) { switchTab(other); return '' }
  const j = readChat(id)
  if (!j?.msgs) return "couldn't read that chat"
  const loaded = chatFromFile(j)
  msgs.length = 0; scroll = 0
  msgs.push(...loaded.msgs)
  chat = loaded.chat
  info.ctx = chat.claude?.ctx ?? null
  cfg.lastChat = j.id; saveCfg(); saveTabs()
  const n = j.msgs.filter(m => m.role === 'user').length
  note(`opened “${chat.title}” · ${n} message${n === 1 ? '' : 's'} · last saved ${new Date(j.saved).toLocaleString()}`)
  say(sass(HER.resume, 'welcome back~ ♡')); setMood('happy', 25)
  return ''
}
function newChat() {
  if (gen) gen.ctrl.abort()
  msgs.length = 0; info.ctx = null; scroll = 0
  chat = { id: null, title: '', titleSet: false, created: 0 }
  note('fresh chat ✧'); say(sass(HER.fresh, 'clean slate~ ♡'))
}
function renameChat(id, title) {
  title = trunc(oneLine(title), 80)
  if (!title) return
  if (id === chat.id || !id) { chat.title = title; chat.titleSet = true; saveSession(); return }
  const j = readChat(id)
  if (j) { j.title = title; j.titleSet = true; writeChat(j) }
  recent = null
}
function deleteChat(id) {
  try { unlinkSync(chatFile(id)) } catch {}
  recent = null
  if (cfg.lastChat === id) { cfg.lastChat = ''; saveCfg() }
  if (id === chat.id) { chat = { id: null, title: '', titleSet: false, created: 0 }; if (!gen) { msgs.length = 0; info.ctx = null; scroll = 0 } }
  tabs.forEach((tb, i) => { if (i !== tabIdx && tb.chat?.id === id) Object.assign(tb, { chat: blankChat(), msgs: [], scroll: 0, ctx: null }) })
  saveTabs()
}
// a chat as markdown, for copying or saving
const chatMarkdown = (list, title) => (title ? `# ${title}\n\n` : '') +
  list.filter(m => m.role !== 'note').map(m => m.role === 'user' ? `## you\n\n${m.content}` : `## ${m.model}\n\n${splitThink(m).content}`).join('\n\n') + '\n'
function exportChat(id) {
  const j = !id || id === chat.id ? { title: chat.title || titleOf(msgs), msgs } : readChat(id)
  if (!j?.msgs?.length) return null
  mkdirSync(CHAT_DIR, { recursive: true })
  const slug = (j.title || 'chat').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'chat'
  const file = join(CHAT_DIR, `${slug}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.md`)
  writeFileSync(file, chatMarkdown(j.msgs, j.title))
  return file
}
// the old single-chat file (last-session.json) becomes a normal saved chat
function migrateOldSession() {
  const old = join(CHAT_DIR, 'last-session.json')
  if (!existsSync(old)) return
  try {
    const s = JSON.parse(readFileSync(old, 'utf8'))
    if (s.msgs?.length) {
      const id = new Date(s.saved || Date.now()).toISOString().replace(/\D/g, '').slice(0, 14) + '-old'
      writeChat({ id, title: titleOf(s.msgs), titleSet: false, created: s.saved, saved: s.saved, model: s.msgs.findLast(m => m.model)?.model || '', msgs: s.msgs })
      if (!cfg.lastChat) { cfg.lastChat = id; saveCfg() }
    }
    renameSync(old, join(CHAT_DIR, 'last-session.migrated.json'))
  } catch {}
}

// ---------------------------------------------------------------- tabs
// Tab 1 is always Claude (Claude Code models only, can't be closed); the others chat with your local models.
// Only the open tab lives in the chat globals (msgs, chat, scroll, input…); the rest wait in tabs[].
// Tabs are remembered in config.json (cfg.tabs, cfg.tab); with "open last chat on start" their chats come back too.
const tabs = [] // { kind: 'claude'|'chat', model, msgs, chat, scroll, input, cur, ctx }
let tabIdx = 0
let tabHits = [] // where the tabs are on screen, for clicks: { x0, x1, i } (i = -1 is the + button)
const MAX_TABS = 9
const blankChat = () => ({ id: null, title: '', titleSet: false, created: 0 })
const tabKind = () => tabs[tabIdx]?.kind
// the Claude tab only runs Claude; the other tabs only run local models
const tabAllows = name => !tabs.length || (tabKind() === 'claude' ? isClaude(name) : !isClaude(name))
const localModel = () => [cfg.chatModel, ...info.models.filter(m => !m.claude).map(m => m.name)].find(n => n && !isClaude(n)) || ''
function chatFromFile(j) {
  return {
    msgs: j.msgs.map(m => ({ ...m, trail: [], chunks: 0, steps: m.steps || [] })),
    chat: { id: j.id, title: j.title || '', titleSet: !!j.titleSet, created: j.created || j.saved || Date.now(), ...(j.claude ? { claude: j.claude } : {}) },
  }
}
function makeTab(kind, model, chatId) {
  const tb = { kind, model, msgs: [], chat: blankChat(), scroll: 0, input: [], cur: 0, ctx: null }
  const j = chatId && cfg.resumeOnStart ? readChat(chatId) : null
  if (j?.msgs) { Object.assign(tb, chatFromFile(j)); tb.ctx = tb.chat.claude?.ctx ?? null }
  return tb
}
function saveTabs() {
  if (SNAPSHOT || !tabs.length) return
  cfg.tabs = tabs.map((tb, i) => ({ kind: tb.kind, model: i === tabIdx ? cfg.model : tb.model, chat: (i === tabIdx ? chat : tb.chat)?.id || null, draft: (i === tabIdx ? input : tb.input).join('') || undefined }))
  cfg.tab = tabIdx
  saveCfg()
}
// park the open tab's state in tabs[]
function stashTab() {
  Object.assign(tabs[tabIdx], { msgs, chat, scroll, input, cur, ctx: info.ctx, model: cfg.model, gen })
}
// bring tab i into the chat globals
function loadTab(i) {
  const tb = tabs[i]
  // its model was removed from Ollama since: fall back to one that's there
  const locals = info.models.filter(m => !m.claude)
  if (tb.kind === 'chat' && locals.length && !locals.some(m => m.name === tb.model)) tb.model = locals.some(m => m.name === cfg.chatModel) ? cfg.chatModel : locals[0].name
  tabIdx = i
  msgs = tb.msgs; gen = tb.gen || null; tb.unread = false // a reply still running there comes back with it
  chat = tb.chat; scroll = tb.scroll; input = tb.input; cur = tb.cur; info.ctx = tb.ctx
  histIdx = -1; find = null; pop = null; undo = []
  cfg.model = tb.model
  if (tb.kind === 'claude') cfg.claudeModel = tb.model
  else if (tb.model) cfg.chatModel = tb.model
  saveTabs()
}
function switchTab(i) {
  if (!tabs[i] || i === tabIdx) return
  stashTab(); loadTab(i) // a reply keeps running in the tab you leave
  if (tabs[i].kind === 'claude') say(sass(['claude tab. try not to waste the big brain ♱', 'the expensive one. make it count ✧'], 'claude time~ ✦'))
  else say(sass(['back to the locals. cheap and cheerful ♱', 'home-grown models. cute ✧'], `tab ${i + 1}~ ♡`))
}
function newTab() {
  if (tabs.length >= MAX_TABS) { note(`that's ${MAX_TABS} tabs already. close one first (alt+w).`, true); return }
  const model = localModel()
  stashTab()
  tabs.push(makeTab('chat', model))
  loadTab(tabs.length - 1)
  note(`new tab ✧ ${model ? `chatting with ${model}` : 'no local model yet. /models lists them'} · alt+1–9 switches · alt+w closes`)
}
function closeTab(i = tabIdx) {
  const tb = tabs[i]
  if (!tb) return
  if (tb.kind === 'claude') { note("the claude tab stays put. it's the whole point.", true); return }
  if (i === tabIdx ? gen : tb.gen) { note(`tab ${i + 1} is still answering. esc stops it first.`, true); return }
  if (i === tabIdx) {
    tabs.splice(i, 1)
    loadTab(Math.min(i, tabs.length - 1))
  } else {
    tabs.splice(i, 1)
    if (i < tabIdx) tabIdx--
    saveTabs()
  }
  note(`closed tab ${i + 1} · its chat is still in ctrl+o`)
}
function initTabs() {
  const saved = Array.isArray(cfg.tabs) ? cfg.tabs : []
  if (cfg.model && !isClaude(cfg.model) && !cfg.chatModel) cfg.chatModel = cfg.model
  const sc = saved.find(s => s.kind === 'claude')
  const claudeModel = [sc?.model, cfg.claudeModel, cfg.model].find(isClaude) || 'claude:opus'
  // a half-typed message comes back after a restart
  const withDraft = (tb, s) => { if (typeof s?.draft === 'string' && s.draft) { tb.input = Array.from(s.draft); tb.cur = tb.input.length } return tb }
  tabs.push(withDraft(makeTab('claude', claudeModel, sc?.chat), sc))
  for (const s of saved.filter(s => s.kind !== 'claude').slice(0, MAX_TABS - 1))
    tabs.push(withDraft(makeTab('chat', s.model && !isClaude(s.model) ? s.model : localModel(), s.chat), s))
  if (tabs.length === 1) tabs.push(makeTab('chat', localModel()))
  const first = saved.length ? Math.min(Math.max(0, cfg.tab | 0), tabs.length - 1) : isClaude(cfg.model) ? 0 : 1
  loadTab(first)
  // first run with tabs: keep the old "open last chat on start" behaviour
  if (!saved.length && cfg.resumeOnStart && cfg.lastChat && existsSync(chatFile(cfg.lastChat))) openChat(cfg.lastChat)
}
// the last exchange: index of your last message, its text and options
function lastTurn() {
  const i = msgs.findLastIndex(m => m.role === 'user')
  return i < 0 ? null : { i, text: msgs[i].content, opts: msgs[i].opts || {} }
}
// fenced code blocks in a reply
const codeBlocks = text => [...text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map(m => m[1].replace(/\n$/, ''))

function splitThink(m) {
  // models that put <think>…</think> in the content instead of the thinking field
  if (!m.thinking && m.content.startsWith('<think>')) {
    const end = m.content.indexOf('</think>')
    return end < 0 ? { thinking: m.content.slice(7), content: '' } : { thinking: m.content.slice(7, end), content: m.content.slice(end + 8).replace(/^\s+/, '') }
  }
  return { thinking: m.thinking || '', content: m.content }
}

// the conversation as the model sees it, tool calls and their results included (older results trimmed)
function buildHistory() {
  const out = []
  // memory setting: only your last N messages (and the replies after them) are sent
  let from = 0
  if (cfg.memory > 0) {
    const users = msgs.reduce((a, m, i) => (m.role === 'user' && a.push(i), a), [])
    if (users.length > cfg.memory) from = users[users.length - cfg.memory]
  }
  for (const m of msgs.slice(from)) {
    if (m.role === 'user') {
      const um = { role: 'user', content: (m.shellCtx ? m.shellCtx + '\n\n' : '') + m.content }
      for (const a of m.attach || []) if (a.kind === 'text') um.content += `\n\n--- file: ${a.name}${a.cut ? ' (cut short to fit)' : ''} ---\n${a.text}\n--- end of ${a.name} ---`
      const imgs = (m.attach || []).filter(a => a.kind === 'image' && (caps.get(cfg.model) || []).includes('vision'))
        .map(a => { try { return readFileSync(a.path).toString('base64') } catch { return null } }).filter(Boolean)
      if (imgs.length) um.images = imgs
      out.push(um)
    }
    else if (m.role === 'assistant' && !m.error) {
      for (const tm of m.trail || []) out.push(tm.role === 'tool' ? { ...tm, content: tm.content.slice(0, 1500) } : tm)
      const c = splitThink({ content: m.answer ?? m.content, thinking: m.thinking }).content
      if (c) out.push({ role: 'assistant', content: c })
    }
  }
  return out
}

// sampling settings from the settings panel; null = the model's own default
const SAMPLING = ['temperature', 'top_p', 'top_k', 'repeat_penalty', 'num_predict']
function modelOptions() {
  const o = cfg.ctx ? { num_ctx: cfg.ctx } : {}
  for (const k of SAMPLING) if (cfg[k] != null) o[k] = cfg[k]
  return o
}

// loop guard: small models sometimes repeat the same words or paragraph forever.
// If the end of the reply is one block (with a letter in it) repeated back to back, return
// how many characters to cut so only its first copy stays; 0 = no loop.
function loopCut(text) {
  const s = text.slice(-2400)
  for (let p = 1; p <= 800; p++) {
    const need = Math.max(3 * p, Math.min(160, 10 * p)) // 3 copies of a long block, 10 of a short one like "hello "
    if (need > s.length) break
    if (s.slice(-need, -p) !== s.slice(-need + p)) continue
    const unit = s.slice(-p)
    if (!/\p{L}/u.test(unit)) continue // ----- rules, 0,0,0 arrays and spaces are fine
    let n = need // extend back over every copy, so the cut keeps exactly one
    while (n + p <= s.length && s.slice(-n - p, -n) === unit) n += p
    return n - p
  }
  return 0
}

// some models print a tool call as text instead of making it. Turn those back into real calls.
const TOOL_NAMES = new Set(TOOLS.map(x => x.function.name))
function textToolCalls(text) {
  const calls = []
  let clean = text
  // <tool_call><function=name><parameter=k>v</parameter></function></tool_call>   (closing tags may be missing)
  // <tool_call>{"name": ..., "arguments": {...}}</tool_call>
  clean = clean.replace(/<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/g, (all, body) => {
    const fx = body.match(/<function=([\w.-]+)>([\s\S]*?)(?:<\/function>|$)/)
    if (fx && TOOL_NAMES.has(fx[1])) {
      const args = {}
      for (const m of fx[2].matchAll(/<parameter=([\w.-]+)>\s*([\s\S]*?)\s*(?:<\/parameter>|(?=<parameter=)|$)/g)) args[m[1]] = m[2]
      calls.push({ function: { name: fx[1], arguments: args } }); return ''
    }
    try {
      const j = JSON.parse(body.trim())
      const name = j.name || j.function?.name, args = j.arguments ?? j.parameters ?? j.function?.arguments ?? {}
      if (TOOL_NAMES.has(name)) { calls.push({ function: { name, arguments: typeof args === 'string' ? JSON.parse(args) : args } }); return '' }
    } catch {}
    return all
  })
  return { calls, clean: clean.replace(/\n{3,}/g, '\n\n').trimEnd() }
}

// one streamed reply from the model; returns its text and any tool calls it made
async function streamRound(convo, tools, msg) {
  const llama = isLlama(msg.model)
  let url, body
  if (llama) {
    await ensureLlama(msg.model, msg.g.ctrl.signal)
    url = LLAMA_URL + '/v1/chat/completions'
    body = { messages: toOpenAI(convo), stream: true }
    if (tools) body.tools = TOOLS
    if (cfg.think !== null) body.chat_template_kwargs = { enable_thinking: !!cfg.think }
    for (const k of ['temperature', 'top_p', 'top_k', 'repeat_penalty']) if (cfg[k] != null) body[k] = cfg[k]
    if (cfg.num_predict != null) body.max_tokens = cfg.num_predict
  } else {
    url = OLLAMA + '/api/chat'
    body = { model: msg.model, messages: convo, stream: true }
    if (tools) body.tools = TOOLS
    if (cfg.think !== null) body.think = cfg.think
    const o = modelOptions()
    if (Object.keys(o).length) body.options = o
    if (cfg.keep_alive != null) body.keep_alive = cfg.keep_alive
  }
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: msg.g.ctrl.signal })
  if (!res.ok) {
    const err = await errorText(res)
    throw new Error(typeof err === 'string' ? err : err?.message || JSON.stringify(err))
  }
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = '', content = '', looped = false
  const toolCalls = [], llamaCalls = [] // llama-server streams tool calls in pieces, by index
  // one line of the stream -> ollama's shape: { message: { thinking, content, tool_calls }, done, eval_count, … }
  const parse = line => {
    if (!llama) return JSON.parse(line)
    if (!line.startsWith('data:')) return null
    const data = line.slice(5).trim()
    if (data === '[DONE]') return null
    const c = JSON.parse(data)
    if (c.error) return { error: c.error.message || JSON.stringify(c.error) }
    const ch = c.choices?.[0] || {}, d = ch.delta || {}
    for (const tc of d.tool_calls || []) {
      const slot = llamaCalls[tc.index ?? llamaCalls.length] ||= { name: '', args: '' }
      if (tc.function?.name) slot.name += tc.function.name
      if (tc.function?.arguments) slot.args += tc.function.arguments
    }
    const j = { message: { thinking: d.reasoning_content || '', content: d.content || '' } }
    if (c.timings) Object.assign(j, { done: true, eval_count: c.timings.predicted_n, eval_duration: c.timings.predicted_ms * 1e6, prompt_eval_count: (c.timings.prompt_n || 0) + (c.timings.cache_n || 0) })
    else if (ch.finish_reason && c.usage) Object.assign(j, { done: true, prompt_eval_count: c.usage.prompt_tokens, eval_count: c.usage.completion_tokens })
    return j
  }
  while (!looped) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let nl
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line) continue
      const j = parse(line)
      if (!j) continue
      if (j.error) throw new Error(j.error)
      const m = j.message || {}
      if (m.thinking) {
        if (!msg.thinkStart) msg.thinkStart = Date.now()
        if (msg.g.phase !== 'think') say(about(msg.g, 'thinking') || sass(HER.thinking, '✧ thinking…'))
        msg.thinking += m.thinking
        msg.g.phase = 'think'; lastTokTick = t
      }
      if (m.content) {
        if (!msg.firstTok) msg.firstTok = Date.now()
        if (msg.g.phase !== 'answer') say(about(msg.g, 'answer') || sass(HER.answer, pick(['okay, here goes~', 'got it ♡', 'listen to this~'])))
        if (msg.thinkStart && !msg.thinkEnd) msg.thinkEnd = Date.now()
        if (!content && msg.content && !msg.content.endsWith('\n\n')) msg.content += '\n\n'
        content += m.content
        msg.content += m.content
        msg.chunks++
        msg.g.phase = 'answer'; lastTokTick = t
        if (msg.chunks % 6 === 0) {
          const cut = loopCut(content)
          if (cut) {
            content = content.slice(0, -cut); msg.content = msg.content.slice(0, -cut)
            looped = true; msg.looped = true
            reader.cancel().catch(() => {})
            break
          }
        }
      }
      if (m.tool_calls?.length) toolCalls.push(...m.tool_calls)
      if (j.done) {
        const s = msg.stats
        msg.stats = { ...j, eval_count: (s?.eval_count || 0) + (j.eval_count || 0), eval_duration: (s?.eval_duration || 0) + (j.eval_duration || 0) }
      }
    }
  }
  for (const c of llamaCalls) {
    if (!c?.name) continue
    let args = {}
    try { args = c.args ? JSON.parse(c.args) : {} } catch { args = { query: c.args } }
    toolCalls.push({ function: { name: c.name, arguments: args } })
  }
  if (tools && !toolCalls.length && content.includes('<tool_call>')) {
    const { calls, clean } = textToolCalls(content)
    if (calls.length) {
      msg.content = msg.content.slice(0, msg.content.length - content.length) + clean
      content = clean
      toolCalls.push(...calls)
    }
  }
  return { content, toolCalls }
}

// run tool calls, show them as steps, and add the calls and results to the conversation
async function execCalls(calls, convo, msg, tools, content = '') {
  const am = { role: 'assistant', content, tool_calls: calls }
  const results = []
  for (const tc of calls) {
    const step = { name: tc.function?.name, arg: '', status: 'running', info: '' }
    msg.steps.push(step)
    msg.g.phase = 'tool'
    const a = tc.function?.arguments || {}
    say(step.name === 'web_search' ? about(msg.g, 'search', { query: a.query }) || sass(HER.search, `searching the web~ ⌕`) : about(msg.g, 'reading', { page: hostPath(a.url || '') }) || sass(HER.reading(hostPath(a.url || '') || 'a page'), `reading ${hostPath(a.url || '') || 'a page'}…`))
    const signal = AbortSignal.any([msg.g.ctrl.signal, AbortSignal.timeout(20000)])
    results.push({ role: 'tool', content: await runTool(tc, step, signal, msg.g), tool_name: step.name })
  }
  msg.g.phase = 'wait'
  if (tools) { convo.push(am, ...results); msg.trail.push(am, ...results); return }
  // a model without tool support: hand it the results as part of the question instead
  const last = convo.findLast(m => m.role === 'user')
  if (last) last.content += '\n\n---\nWeb results fetched for this question:\n\n' + results.map(r => r.content).join('\n\n---\n\n')
}

const URL_RE = /\bhttps?:\/\/[^\s<>"'`)\]]+/g

// files in a message: @path, @"path with spaces", or a path dragged into the window ("C:\…\file.txt")
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp)$/i
const TEXT_MAX = () => Math.max(8000, Math.min(120000, ctxTokens() * 4 * 0.5)) // about half the context window
const ATTACH_RE = /(?<!\S)@"([^"]+)"|(?<!\S)@(\S+)|"([A-Za-z]:\\[^"]+)"|(?<![\w@])([A-Za-z]:\\[^\s"]+)/g
function attachPath(m) {
  let raw = (m[1] || m[2] || m[3] || m[4] || '').replace(/[.,;:!?)]+$/, '')
  if (raw.startsWith('~')) raw = os.homedir() + raw.slice(1)
  return { raw, full: /^[A-Za-z]:[\\/]|^[\\/]/.test(raw) ? raw : join(process.cwd(), raw) }
}
function findAttachments(text) {
  const out = [], seen = new Set()
  for (const m of text.matchAll(ATTACH_RE)) {
    const { raw, full } = attachPath(m)
    if (seen.has(full.toLowerCase())) continue
    let st
    try { st = statSync(full) } catch { if (m[2] && /[\\/.]/.test(raw)) out.push({ name: raw, error: 'not found' }); continue }
    if (!st.isFile()) continue
    seen.add(full.toLowerCase())
    const name = basename(full)
    if (IMAGE_EXT.test(full)) { out.push({ name, kind: 'image', path: full, size: st.size }); continue }
    const buf = readFileSync(full)
    if (buf.subarray(0, 4000).includes(0)) { out.push({ name, error: "binary file, can't read it" }); continue }
    let body = buf.toString('utf8')
    const cut = body.length > TEXT_MAX()
    if (cut) body = body.slice(0, TEXT_MAX())
    out.push({ name, kind: 'text', path: full, size: st.size, text: body, cut })
  }
  return out
}
// how many files a draft would attach (for the counter; only checks they exist, remembered per draft)
let filesMemo = { text: null, n: 0 }
function countFiles(text) {
  if (filesMemo.text !== text) {
    let n = 0
    for (const m of text.matchAll(ATTACH_RE)) { try { if (statSync(attachPath(m).full).isFile()) n++ } catch {} }
    filesMemo = { text, n }
  }
  return filesMemo.n
}
const kb = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB')

async function send(text, opts = {}) {
  if (!cfg.model) { note('no model selected. /models lists them, /model <name> picks one.', true); return }
  const attach = findAttachments(text)
  for (const a of attach.filter(a => a.error)) note(`couldn't attach ${a.name}: ${a.error}`, true)
  const files = attach.filter(a => !a.error)
  if (files.some(a => a.kind === 'image') && !(await modelCaps(cfg.model)).includes('vision'))
    note(`${shortModel(cfg.model)} can't see images, so they'll be skipped. try a vision model (qwen4, gemma4, qwen2.5vl).`, true)
  // `!command` output since your last message goes to the model with this one, like Claude Code's bash mode
  const shellCtx = shellContext()
  msgs.push({ role: 'user', content: text, time: Date.now(), opts, ...(files.length ? { attach: files } : {}), ...(shellCtx ? { shellCtx } : {}) })
  const msg = { role: 'assistant', model: cfg.model, content: '', thinking: '', stats: null, start: Date.now(), chunks: 0, steps: [], trail: [] }
  // the reply belongs to this tab, its chat and its message list, even if you switch tabs while it runs
  const tab = tabs[tabIdx], list = msgs, ch = chat, here = () => tabs[tabIdx] === tab || !tab
  const tell = (text, err) => { list.push({ role: 'note', content: text, error: err }); if (here()) scroll = 0 }
  const past = buildHistory()
  msgs.push(msg)
  const g = msg.g = gen = { ctrl: new AbortController(), phase: 'wait', msg, question: text, images: files.filter(a => a.kind === 'image').length, start: Date.now() }
  if (tab) tab.gen = g
  scroll = 0
  say(about(g, 'wait') || sass(HER.wait, pick(['hmm, let me see…', 'on it~', 'thinking ✧', 'one sec ♡'])))
  try {
    if (isClaude(msg.model)) {
      // Claude Code does its own web search, tools and memory; lilith just shows it
      const system = [cfg.sass ? HER_PERSONA : '', cfg.study ? studyPrompt(cfg.study) : '', cfg.system].filter(Boolean).join('\n\n')
      await (opts.ccCommand ? claudeReply(text, msg, system, ch, true) : claudeReply(claudePrompt((shellCtx ? shellCtx + '\n\n' : '') + text, files, past), msg, system, ch))
      msg.answer = msg.content
    } else {
    let tools = cfg.web && (await modelCaps(msg.model)).includes('tools')
    const system = [cfg.sass ? HER_PERSONA : '', cfg.study ? studyPrompt(cfg.study) : '', tools || opts.search ? webPrompt() : '', cfg.system].filter(Boolean).join('\n\n')
    const convo = [...(system ? [{ role: "system", content: system }] : []), ...past]
    // lookups the app does up front, so they happen whatever the model decides:
    // a forced search (/search, ?question, /web always) and any links in the message
    if (cfg.web || opts.search) {
      const pre = []
      const q = opts.search || (cfg.web === 'always' ? opts.query ?? text : '') // query: what to search instead of the message ('' = nothing)
      if (q) pre.push({ function: { name: 'web_search', arguments: { query: q.slice(0, 300) } } })
      for (const url of [...new Set(text.match(URL_RE) || [])].slice(0, 3)) pre.push({ function: { name: 'fetch_url', arguments: { url: url.replace(/[.,;:!?]+$/, '') } } })
      if (pre.length) await execCalls(pre, convo, msg, tools)
    }
    for (let round = 0; ; round++) {
      let r
      try { r = await streamRound(convo, tools && round < 8, msg) }
      catch (e) {
        if (tools && /does not support tools/i.test(e.message)) { caps.set(msg.model, []); tools = false; round--; continue }
        throw e
      }
      if (msg.looped) { msg.answer = r.content; tell(`${shortModel(msg.model)} got stuck repeating itself, so i cut it off. a bigger model loops less.`, true); break }
      if (!r.toolCalls.length || round >= 8) { msg.answer = r.content; break }
      await execCalls(r.toolCalls, convo, msg, true, r.content)
    }
    }
    const s = msg.stats
    if (s?.eval_count && s.eval_duration) {
      info.speed = s.eval_count / (s.eval_duration / 1e9)
      const used = s.ctx ?? (s.prompt_eval_count || 0) + (s.eval_count || 0)
      if (here()) info.ctx = used; else tab.ctx = used
      pushHist(info.speedHist, info.speed, 16)
    }
    // claude: say so once when this chat's context passes 80%
    if (isClaude(msg.model) && s?.ctx && s.window && s.ctx / s.window >= 0.8 && !ch.claude.warned) {
      ch.claude.warned = true
      tell(`context is ${pctStr(s.ctx / s.window)} full (${kfmt(s.ctx)}/${big(s.window)}). claude code compacts it on its own soon, which drops detail. /new starts clean.`, true)
    }
    info.ttft = msg.firstTok ? (msg.firstTok - msg.start) / 1000 : null
    setMood('happy', 35)
    say(msg.steps.length && Math.random() < 0.5 ? about(g, 'doneWeb') || sass(HER.doneWeb, pick(['fresh from the internet~ ♡', 'i looked it up for you ✧'])) : info.speed && Math.random() < 0.3 ? sass(HER.speed(info.speed.toFixed(0)), `${info.speed.toFixed(0)} tok/s, not bad ♱`) : about(g, 'done') || sass(HER.done, pick(['done~ ♡', 'there you go ♡', 'hope that helps~', 'ta-da ✧', 'anything else? ♡'])))
  } catch (e) {
    if (e.name === 'AbortError' && g.ctrl.signal.aborted) { msg.stopped = true; say(about(g, 'stop') || sass(HER.stop, 'okay, stopping~')); setMood('calm', 1) }
    else {
      msg.error = String(e.message || e)
      if (/fetch failed|ECONNREFUSED/.test(msg.error)) {
        if (isLlama(msg.model)) { msg.error = `can't reach llama-server at ${LLAMA_URL}`; stopLlama() }
        else { msg.error = `can't reach ollama at ${OLLAMA}`; info.offline = true }
      }
      if (/does not support thinking/.test(msg.error)) msg.error += ' (try /think auto)'
      say(about(g, 'error') || sass(HER.error, 'something went wrong… ☾'))
      setMood('worried', 60)
    }
  } finally {
    msg.end = Date.now()
    if (cfg.ding && !SNAPSHOT && !msg.stopped && msg.end - msg.start > 15000) process.stdout.write('\x07')
    if (msg.thinkStart && !msg.thinkEnd) msg.thinkEnd = msg.end
    for (const st of msg.steps) if (st.status === 'running') { st.status = 'error'; st.info = 'stopped' }
    if (gen === g) gen = null
    if (tab) tab.gen = null
    refreshPs()
    saveSession(list, ch, msg.model)
    // finished in a tab you're not looking at: say which one
    if (!here() && !msg.stopped) { tab.unread = true; const n = tabs.indexOf(tab) + 1; if (n) say(sass([`tab ${n} finished. go look ♱`, `tab ${n} is done, darling ✧`], `tab ${n} is done~ ♡`)) }
  }
}

// ---------------------------------------------------------------- ! shell mode
// `!git status` runs the command right here (PowerShell on Windows, your $SHELL elsewhere), shows its
// output in the chat, and hands that output to the model with your next message. It never waits on a reply.
const SHELL_KEEP = 20000 // characters of output kept
const SHELL_CTX = 8000 // characters of it the model gets (the end, where errors usually are)
const SHELL_TIMEOUT = 120000
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g
function runShell(cmdline) {
  const list = msgs, ch = chat, model = cfg.model
  const m = { role: 'note', content: `$ ${cmdline}`, shell: { cmd: cmdline, out: '', running: true, start: Date.now() } }
  list.push(m); scroll = 0
  const win = process.platform === 'win32'
  const clean = s => s.replace(ANSI_RE, '').replace(/\r\n?/g, '\n')
  return new Promise(resolve => {
    let p
    try {
      // PowerShell 5.1 writes piped output in the console code page (437, 949…): ask for UTF-8 so non-ASCII text survives
      const psCmd = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Text.Encoding]::UTF8; ' + cmdline
      p = spawn(win ? 'powershell.exe' : process.env.SHELL || 'sh', win ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', psCmd] : ['-c', cmdline], { cwd: process.cwd(), windowsHide: true, env: { ...process.env, NO_COLOR: '1' } })
    } catch (e) { Object.assign(m.shell, { out: String(e.message || e), code: -1, running: false }); resolve(); return }
    // one decoder per stream, so a character split across two chunks isn't mangled
    const reader = () => { const dec = new StringDecoder('utf8'); return d => { const s = dec.write(d); if (s && m.shell.out.length < SHELL_KEEP) { m.shell.out = clean(m.shell.out + s).slice(0, SHELL_KEEP); m.content = `$ ${cmdline}\n${m.shell.out}` } } }
    p.stdout.on('data', reader()); p.stderr.on('data', reader())
    // on Windows p.kill() only ends powershell.exe, and anything it started keeps the pipes open: kill the whole tree
    m.shell.kill = () => {
      m.shell.killed = true
      try { if (win && p.pid) spawn('taskkill', ['/T', '/F', '/PID', String(p.pid)], { windowsHide: true }).on('error', () => {}); else p.kill() } catch {}
    }
    const timer = setTimeout(() => { m.shell.timedOut = true; m.shell.kill() }, SHELL_TIMEOUT)
    let over = false
    const done = code => {
      if (over) return
      over = true; clearTimeout(timer)
      Object.assign(m.shell, { running: false, code: code ?? -1, end: Date.now(), out: m.shell.out.trimEnd() })
      delete m.shell.kill
      m.content = `$ ${cmdline}\n${m.shell.out}`
      saveSession(list, ch, model)
      resolve()
    }
    p.on('error', e => { m.shell.out += (m.shell.out ? '\n' : '') + String(e.message || e); done(-1) })
    p.on('close', done)
    // a grandchild that outlives the shell can still hold the pipes open; don't wait on it forever
    p.on('exit', code => setTimeout(() => { p.stdout.destroy(); p.stderr.destroy(); done(code) }, 1000))
  })
}
// the shell output you haven't sent yet (everything after your last message)
function shellContext(list = msgs) {
  const from = list.findLastIndex(m => m.role === 'user') + 1
  const fence = '```'
  return list.slice(from).filter(m => m.shell && !m.shell.running).map(({ shell: sh }) => {
    const out = sh.out.length > SHELL_CTX ? '…\n' + sh.out.slice(-SHELL_CTX) : sh.out
    const how = sh.code ? ` (exit code ${sh.code}${sh.timedOut ? ', timed out' : ''})` : ''
    return `I ran this in my shell${how}:\n${fence}\n$ ${sh.cmd}\n${out || '(no output)'}\n${fence}`
  }).join('\n\n')
}

// ---------------------------------------------------------------- commands
const COMMANDS = [
  ['/models', 'list your local models'],
  ['/model', '<number|name> switch model'],
  ['/new', 'start a fresh chat (the old one stays in /chats)'],
  ['/tab', '<n|new|close> switch, open or close tabs · tab 1 is claude (alt+1–9, alt+n, alt+w)'],
  ['/usage', 'claude: plan limits (5-hour, 7-day), this chat\'s context and cost (alt+u)'],
  ['/perm', '[bypass|edits|plan|ask] what claude may do without asking'],
  ['/chats', 'your saved chats: open, rename, delete, export (ctrl+o)'],
  ['/rename', '<title> rename this chat'],
  ['/attach', '<file> attach a file or image (or type @path, or drag a file in)'],
  ['/find', '<text> find in this chat (f3 next, shift+f3 back, esc clears)'],
  ['/continue', 'keep going where the last reply stopped'],
  ['/shorter', 'say the last reply again, shorter'],
  ['/simpler', 'explain the last reply more simply'],
  ['/explain', '[what] go deeper on the last reply (or on what you name)'],
  ['/translate', '<language> translate the last reply'],
  ['/tldr', 'one-line summary of the last reply'],
  ['/summarize', 'bullet-point summary of the whole chat'],
  ['/study', '<topic|off> tutor mode: it teaches step by step and checks you understood'],
  ['/teach', '<topic> a lesson from zero, one step at a time'],
  ['/quiz', '[topic] quiz you one question at a time and grade your answers'],
  ['/flashcards', '[topic] question/answer cards from this chat or a topic'],
  ['/notes', 'study notes from this chat (/save keeps them)'],
  ['/settings', 'model, context, memory, temperature, look… (ctrl+s)'],
  ['/system', '<text> set the system prompt (/system off clears it)'],
  ['/think', 'on | off | auto  ask the model to think (thinking models)'],
  ['/search', '<question> search the web first, then answer (or start a message with ?)'],
  ['/web', 'on | always | off  internet tools (always = search every message)'],
  ['/ctx', '[tokens|auto] context window; no value opens the picker (alt+c)'],
  ['/temp', '[0-2|auto] temperature; no value opens the picker (alt+t)'],
  ['/retry', 'ask the last question again (ctrl+r)'],
  ['/edit', 'take back your last message to change it'],
  ['/undo', 'remove your last message and its reply'],
  ['/copy', '[code|all|pick] copy the last reply, its code, the whole chat, or pick a message (ctrl+y)'],
  ['/save', 'save this chat as markdown'],
  ['/resume', 'open your last chat again'],
  ['/prev', 'go back to the previous (older) chat (ctrl+pgup)'],
  ['/next', 'go to the next (newer) chat (ctrl+pgdn)'],
  ['/glass', 'on | off  see-through background'],
  ['/mascot', 'her | classic  pick the mascot'],
  ['/sass', 'on | off  the model answers in her voice too'],
  ['/cursive', 'on | off  italic (slanted) text'],
  ['/mouse', 'toggle mouse wheel scrolling (off = drag selects text)'],
  ['/help', 'show this help'],
  ['/bye', 'say goodbye to her, then close'],
  ['/quit', 'leave right away'],
]
// Claude Code's own slash commands, in the claude tab: /compact, /context, /cost, /init, /review, skills,
// plugin commands… Lilith's commands come first; //name always means Claude Code's version (//model, //help).
// The list comes from Claude Code itself (its init message), so new skills show up on their own.
const ccCommands = () => cfg.claudeCommands || []
function claudeRoute(cmd) {
  if (tabKind() !== 'claude') return null
  if (cmd.startsWith('//')) return 'claude'
  if (cmd === '/clear') return 'clear'
  if (COMMANDS.some(([c]) => c === cmd) || cmd === '/?' || cmd === '/tabs') return null
  const name = cmd.slice(1)
  if ((cfg.claudeTerminalCommands || []).includes(name)) return 'terminal'
  // before Claude has answered once we don't have its list yet: let it try
  return !ccCommands().length || ccCommands().includes(name) ? 'claude' : null
}
async function command(line) {
  const [cmd, ...rest] = line.trim().split(/\s+/)
  const arg = rest.join(' ')
  const route = claudeRoute(cmd)
  if (route === 'clear') return command('/new')
  if (route === 'terminal') { note(`${cmd} only works in the real Claude Code terminal. run \`claude\` and type it there.`, true); return }
  if (route === 'claude') {
    if (gen) { note('still answering. esc stops it first.', true); return }
    return send(line.trim().replace(/^\/\//, '/'), { ccCommand: true })
  }
  switch (cmd) {
    case '/perm': {
      if (!arg) { note([`claude permission mode: ${permName()} (${cfg.claudePerm || 'bypassPermissions'})`, '  bypass  does anything without asking (default)', '  edits   edits files, refuses risky commands', '  plan    only reads and plans, changes nothing', "  ask     refuses anything that needs permission (it can't ask you from here)", '', '/perm <mode> to change it · applies from the next message'].join('\n')); break }
      if (!PERM_MODES[arg]) { note(`no mode "${arg}". bypass, edits, plan or ask.`, true); break }
      cfg.claudePerm = PERM_MODES[arg]; saveCfg()
      note(`claude permission mode: ${arg}${arg === 'bypass' ? ' · no questions asked, careful' : ''}`)
      say(sass(arg === 'bypass' ? ['leash off. try not to regret it ♱', 'full access. bold of you ✧'] : ['fine, a leash. responsible of you ♱', 'safety on. boring, but smart ✧'], 'okay~'))
      break
    }
    case '/help': case '/?':
      note(['commands:', ...COMMANDS.map(([c, d]) => `  ${c.padEnd(8)} ${d}`), '',
        'web: ?question or /search forces a search · pasted links are read automatically',
        'keys: enter send · alt+enter or ctrl+j newline · esc stop reply · pgup/pgdn or wheel scroll',
        '      alt+c context picker · alt+t temperature picker (or click the chips above the input)',
        '      ctrl+o chats · ctrl+pgup/pgdn previous/next chat · ctrl+s settings · ctrl+y copy a message',
        '      alt+1–9 tabs (1 = claude) · alt+n new tab · alt+w close tab · click a tab, middle-click closes it',
        ...(tabKind() === 'claude' ? ['', `claude tab: every claude code command works too (${ccCommands().length || 'all'}: /compact, /context, /cost, /init, /review, your skills…).`,
          "      lilith's own command wins a name clash; //name runs claude code's (//model, //help, //usage). tab completes."] : []),
        '      ctrl+r retry · ctrl+t show/hide thinking · ctrl+g her glasses · ctrl+p pat her · ctrl+c quit'].join('\n'))
      break
    case '/usage': {
      const L = cfg.claudeLimits
      const row = (name, lw) => {
        const n = limitNow(lw)
        if (!n) return `  ${name.padEnd(8)} unknown`
        if (n.reset) return `  ${name.padEnd(8)} reset since the last reply · fresh`
        return `  ${name.padEnd(8)} ${pctStr(n.used).padStart(4)} used · resets in ${untilStr(n.resets)} (${new Date(n.resets * 1000).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })})`
      }
      const { used, max } = claudeCtx()
      const cc = tabKind() === 'claude' ? chat.claude : null
      note(['claude usage:',
        L ? row('5-hour', L.five) : '  plan     no data yet. it shows up after claude answers once.',
        ...(L ? [row('7-day', L.week)] : []),
        ...(L ? [`  status   ${L.status || '?'}${L.overage ? ' · using overage' : ''} · as of ${when(L.t)}`] : []),
        '',
        tabKind() === 'claude'
          ? `this chat: context ${used ? `${kfmt(used)} / ${max ? big(max) : '?'} (${max ? pctStr(used / max) : '?'})` : 'empty'}${cc?.turns ? ` · ${cc.turns} repl${cc.turns === 1 ? 'y' : 'ies'} · ~$${(cc.cost || 0).toFixed(2)} api-equivalent` : ''}`
          : 'this tab runs a local model. alt+1 for the claude tab.',
        '',
        'limits are what claude code reported on its last reply. the $ is what it would cost on the api; your plan covers it.'].join('\n'))
      break
    }
    case '/tab': case '/tabs': {
      if (!arg) { note(['tabs:', ...tabs.map((tb, i) => `  ${i === tabIdx ? '✦' : ' '} ${i + 1}. ${tb.kind === 'claude' ? '[claude] ' : ''}${i === tabIdx ? cfg.model : tb.model || 'no model'} · ${(i === tabIdx ? chat : tb.chat).title || 'new chat'}`), '', '/tab <n> switches · /tab new · /tab close'].join('\n')); break }
      if (arg === 'new') newTab()
      else if (arg === 'close') closeTab()
      else if (/^\d+$/.test(arg) && tabs[+arg - 1]) switchTab(+arg - 1)
      else note(`no tab "${arg}". you have ${tabs.length}.`, true)
      break
    }
    case '/models': {
      await refreshOllama()
      if (!info.models.length) { note('no models installed. try: ollama pull qwen3:8b', true); break }
      const loaded = new Set(info.ps.map(p => p.name))
      note(['your models:', ...info.models.map((m, i) => `  ${String(i + 1).padStart(2)}. ${m.name === cfg.model ? '✦' : ' '} ${m.name}  · ${m.details?.parameter_size || '?'} · ${m.details?.quantization_level || '?'} · ${m.claude ? 'your claude plan' : gb(m.size)}${loaded.has(m.name) ? ' · loaded' : ''}`), '', '/model <number> to switch'].join('\n'))
      break
    }
    case '/model': {
      if (!arg) { note(`current model: ${cfg.model || 'none'} (/models lists them)`); break }
      if (!info.models.length) await refreshOllama()
      const n = parseInt(arg, 10)
      const m = String(n) === arg ? info.models[n - 1] : info.models.find(x => x.name === arg) || info.models.find(x => x.name.toLowerCase().includes(arg.toLowerCase()))
      if (!m) { note(`no model matches "${arg}". /models lists them.`, true); break }
      if (m.name === cfg.model) { note(`already using ${m.name}`); break }
      if (!tabAllows(m.name)) { note(tabKind() === 'claude' ? `this is the claude tab, claude models only. alt+n opens a tab for ${m.name}.` : `claude lives in tab 1 (alt+1). this tab is for local models.`, true); break }
      if (gen) gen.ctrl.abort() // the old model is going away: stop its reply
      cfg.model = m.name; if (tabKind() === 'claude') cfg.claudeModel = m.name; else cfg.chatModel = m.name; saveCfg(); saveTabs()
      say(sass(HER.switched(shortModel(m.name)), `switched to ${shortModel(m.name)} ✧`)); setMood('happy', 25)
      switchModel(m.name)
      break
    }
    case '/new': case '/clear':
      newChat()
      break
    case '/chats':
      openPanel('chats')
      break
    case '/settings': case '/set':
      openPanel('settings')
      break
    case '/rename': {
      if (!arg) { note(`this chat is called “${chat.title || titleOf(msgs)}”. /rename <title> changes it.`); break }
      if (!msgs.some(m => m.role === 'user')) { note('say something first, then name the chat'); break }
      renameChat(chat.id, arg); note(`renamed to “${chat.title}”`)
      break
    }
    case '/system':
      if (!arg) note(cfg.system ? `system prompt: ${cfg.system}` : 'no system prompt. /system <text> sets one.')
      else if (arg === 'off' || arg === 'clear') { cfg.system = ''; saveCfg(); note('system prompt cleared') }
      else { cfg.system = arg; saveCfg(); note(`system prompt set: ${arg}`) }
      break
    case '/search': {
      if (!arg) { note('usage: /search <question>  (or start a message with ?)'); break }
      if (gen) { note('still answering. esc stops it.'); break }
      send(arg, { search: arg })
      break
    }
    case '/web': {
      const a = arg.toLowerCase()
      cfg.web = a === 'on' ? true : a === 'off' ? false : a === 'always' ? 'always' : !cfg.web
      saveCfg()
      const ok = (await modelCaps(cfg.model)).includes('tools')
      note(cfg.web ? `internet ${cfg.web === 'always' ? 'always: every message is searched first, and' : 'on:'} the model can search (${ENGINE_NAME[engine]}) and read pages${ok ? '' : `. ${cfg.model} can't call tools, so pick another model`}` : 'internet off')
      say(cfg.web ? sass(HER.webOn, 'ooh, the internet~ ⌕') : sass(HER.webOff, 'offline mode ☾'))
      break
    }
    case '/temp': case '/temperature': {
      if (!arg) { openPop('temperature'); break }
      const v = parseFloat(arg)
      if (/^(auto|default|off)$/i.test(arg)) cfg.temperature = null
      else if (Number.isFinite(v) && v >= 0 && v <= 2) cfg.temperature = Math.round(v * 100) / 100
      else { note('usage: /temp 0.7  (0 = exact … 2 = wild, auto = model default)', true); break }
      saveCfg(); note(`temperature: ${cfg.temperature ?? 'model default'}`)
      break
    }
    case '/ctx': {
      if (!arg) { openPop('ctx'); break }
      if (!arg) { note(`context window: ${cfg.ctx ? cfg.ctx + ' tokens' : 'model default'}`); break }
      const n = parseInt(arg.replace(/k$/i, '000'), 10)
      cfg.ctx = arg === 'auto' || arg === 'default' ? null : Number.isFinite(n) && n >= 1024 ? n : cfg.ctx
      saveCfg()
      note(`context window: ${cfg.ctx ? cfg.ctx + ' tokens' : 'model default'} (applies on the next message; bigger uses more VRAM)`)
      break
    }
    case '/think': {
      const a = arg.toLowerCase()
      cfg.think = a === 'on' ? true : a === 'off' ? false : a === 'auto' ? null : cfg.think === false ? true : false
      saveCfg()
      note(`thinking: ${cfg.think === null ? 'auto (model default)' : cfg.think ? 'on' : 'off'}`)
      break
    }
    case '/copy': {
      if (/^(pick|msg|message)/i.test(arg)) { openPanel('copy'); break }
      if (/^all/i.test(arg)) {
        if (!msgs.some(m => m.role === 'user')) { note('nothing to copy yet'); break }
        const ok = await copyText(chatMarkdown(msgs, chat.title || titleOf(msgs)))
        note(ok ? 'copied the whole chat as markdown ✧' : 'could not reach the clipboard', !ok)
        break
      }
      const last = [...msgs].reverse().find(m => m.role === 'assistant' && m.content)
      if (!last) { note('nothing to copy yet'); break }
      let text = splitThink(last).content, what = 'the last reply'
      if (/^code/i.test(arg)) {
        const blocks = codeBlocks(text)
        if (!blocks.length) { note('the last reply has no code block'); break }
        text = blocks.at(-1); what = `the code block (${text.split('\n').length} lines)`
      }
      const ok = await copyText(text)
      note(ok ? `copied ${what} ✧` : 'could not reach the clipboard', !ok)
      break
    }
    case '/retry': case '/edit': case '/undo': {
      if (gen) { note('still answering. esc stops it first.'); break }
      const lt = lastTurn()
      if (!lt) { note('nothing to ' + cmd.slice(1) + ' yet'); break }
      msgs.splice(lt.i) // your last message, its reply and anything after
      info.ctx = null; scroll = 0
      if (cmd === '/retry') { say(sass(HER.retry, 'one more try~ ✧')); send(lt.text, lt.opts) }
      else if (cmd === '/edit') { input = Array.from((lt.opts.search ? '?' : '') + lt.text); cur = input.length; say(sass(HER.edit, 'fix it up~ ♡')) }
      else { note('removed your last message and its reply'); saveSession(); say(sass(HER.undo, 'poof~ gone ✧')) }
      break
    }
    case '/attach': {
      if (!arg) { note('usage: /attach <path>  · or put @path in a message, or drag a file into the window'); break }
      const q = /\s/.test(arg) && !arg.startsWith('"') ? `@"${arg}"` : '@' + arg.replace(/^@/, '')
      input = Array.from(q + ' '); cur = input.length
      note('attached on your next message. type your question after it.')
      break
    }
    case '/find': case '/search-chat': {
      if (!arg) { if (find) { find.step = 1; find.jump = true } else note('usage: /find <text>'); break }
      find = { term: arg.toLowerCase(), pos: -1, step: 0, jump: true, count: null }
      break
    }
    case '/continue': case '/shorter': case '/simpler': case '/explain': case '/translate': case '/tldr': case '/summarize': {
      if (gen) { note('still answering. esc stops it first.'); break }
      if (!msgs.some(m => m.role === 'assistant' && m.content)) { note('nothing to follow up on yet'); break }
      if (cmd === '/translate' && !arg) { note('usage: /translate <language>, e.g. /translate hindi'); break }
      const ask = {
        '/continue': 'Continue exactly where you stopped. Do not repeat anything you already wrote.',
        '/shorter': 'Say that again, much shorter. Keep only what matters.',
        '/simpler': "Explain that again more simply, as if I'm new to the topic. Use an example.",
        '/explain': arg ? `Explain this in more detail: ${arg}` : 'Go deeper on your last answer: explain the reasoning and the parts you skipped.',
        '/translate': `Translate your last answer into ${arg}. Reply with only the translation.`,
        '/tldr': 'Give me a one-line TL;DR of your last answer.',
        '/summarize': 'Summarize our whole conversation so far in a few short bullet points: what we covered and what was decided.',
      }[cmd]
      send(ask)
      break
    }
    case '/study': {
      if (!arg) { note(cfg.study ? `studying ${cfg.study}. /teach, /quiz and /flashcards use it. /study off ends it.` : 'usage: /study <topic>, e.g. /study organic chemistry'); break }
      if (arg === 'off' || arg === 'stop') { cfg.study = ''; saveCfg(); note('study mode off'); say(sass(HER.studyOff, 'study break~ ☾')); break }
      cfg.study = arg; saveCfg()
      note(`study mode: ${arg}. the model tutors you now (in every tab). try /teach, /quiz, /flashcards, /notes. /study off ends it.`)
      say(sass(HER.study(arg), `let's learn ${arg} together~ ✧`))
      break
    }
    case '/teach': case '/quiz': case '/flashcards': case '/notes': {
      if (gen) { note('still answering. esc stops it first.'); break }
      const hasChat = msgs.some(m => m.role === 'assistant' && m.content)
      // what it's about: the topic you name, else this chat, else the /study topic
      const about = arg || (hasChat ? 'what we have covered in this conversation' : cfg.study)
      if (cmd === '/teach' && !(arg || cfg.study)) { note('usage: /teach <topic>, e.g. /teach recursion'); break }
      if (cmd === '/notes' && !hasChat) { note('nothing to take notes on yet. chat first, or /teach <topic>'); break }
      if (!about) { note(`usage: ${cmd} <topic>, or use it after chatting about something`); break }
      await send({
        '/teach': `Teach me ${arg || cfg.study} from zero. Start with the single most important idea, explain it simply with an example, then stop and ask me one question to check I understood before moving on. Go one step at a time and wait for my answer each time.`,
        '/quiz': `Quiz me on ${about}. Ask one question at a time and wait for my answer. After each answer, say whether I was right, correct me briefly if not, then ask the next question. Mix easy and harder questions. After 5 questions, give my score and tell me what to review.`,
        '/flashcards': `Make 10 flashcards on ${about}. One per line, exactly in the form "Q: … | A: …". Keep each answer short. Cover the most important facts and ideas, nothing else.`,
        '/notes': `Turn ${arg ? arg + ' as we discussed it' : 'this conversation'} into concise study notes in markdown: a heading per topic, the key ideas as short bullets, important terms in bold with one-line definitions, and a short "remember" list at the end.`,
      }[cmd], { query: cmd === '/notes' ? '' : arg || (hasChat ? '' : cfg.study) }) // /web always searches the topic, not the instructions
      break
    }
    case '/prev': case '/back': case '/previous':
      stepChat(1); break
    case '/next':
      stepChat(-1); break
    case '/resume': {
      if (gen) { note('still answering. esc stops it first.'); break }
      const list = listChats()
      const id = list.find(c => c.id === cfg.lastChat && c.id !== chat.id)?.id || list.find(c => c.id !== chat.id)?.id
      if (!id) { note('no saved chat yet. chats are kept after every reply.'); break }
      const err = openChat(id)
      if (err) note(err, true)
      break
    }
    case '/mascot': {
      const a = arg.toLowerCase()
      cfg.mascot = a === 'classic' || a === 'her' ? a : isHer() ? 'classic' : 'her'
      saveCfg(); fullRedraw = true
      if (!isHer()) placeSparkles(sprite)
      say(isHer() ? 'miss me? obviously ♱' : 'hi again~ ♡')
      break
    }
    case '/cursive': {
      const a = arg.toLowerCase()
      cfg.cursive = a === 'on' ? true : a === 'off' ? false : !cfg.cursive
      saveCfg(); fullRedraw = true
      note(cfg.cursive ? 'italics on: slanted text' : 'italics off: everything upright')
      break
    }
    case '/sass': {
      const a = arg.toLowerCase()
      cfg.sass = a === 'on' ? true : a === 'off' ? false : !cfg.sass
      saveCfg()
      note(cfg.sass ? 'sass on: the model answers in her voice (and swears). /sass off to go polite.' : 'sass off: normal answers')
      say(cfg.sass ? 'oh hell yes. my turn to talk ♱' : 'fine. professional mode. boring.')
      break
    }
    case '/glass': {
      const a = arg.toLowerCase()
      cfg.glass = a === 'on' ? true : a === 'off' ? false : !cfg.glass
      saveCfg(); fullRedraw = true
      note(cfg.glass ? 'glass on: the background is see-through (in the lilith terminal profile)' : 'glass off: solid background')
      break
    }
    case '/save': {
      const file = exportChat(chat.id)
      note(file ? `saved to ${file}` : 'nothing to save yet', !file)
      break
    }
    case '/mouse':
      cfg.mouse = !cfg.mouse; saveCfg(); setMouse()
      note(cfg.mouse ? 'mouse on: the wheel scrolls (hold shift to select text)' : 'mouse off: drag selects text, pgup/pgdn scroll')
      break
    case '/bye': case '/goodbye': case '/gn': {
      if (gen) gen.ctrl.abort()
      saveSession()
      const line = sass(HER.bye, pick(['bye bye~ come back soon ♡', 'see you later~ ♡', 'nap time for me~ ✧']))
      say(line); setMood('patted', 30)
      note(`${line}  · closing…`)
      byeLine = line
      setTimeout(quit, 1800)
      break
    }
    case '/quit': case '/exit': case '/q':
      quit(); break
    default:
      note(`unknown command ${cmd}. /help lists them.`, true)
  }
}
// Unload every other model from memory (frees VRAM for the new one), then load the new one so the first reply is quick.
async function switchModel(name) {
  if (isClaude(name)) { note(`switched to ${name} · runs through Claude Code on your Claude login, with full access to files and commands in ${process.cwd()}`); return }
  if (isLlama(name)) {
    note(`switched to ${name} · starting llama-server and loading it into VRAM (ollama's models are unloaded first)…`)
    try {
      await ensureLlama(name)
      note(`${shortModel(name)} is ready · llama.cpp at ${LLAMA_URL} · ctx ${kfmt(llamaProc?.ctx || cfg.ctx)}`)
    } catch (e) { note(`couldn't load ${name}: ${e.message}`, true) }
    return
  }
  if (stopLlama()) note('stopped llama-server to free its VRAM')
  await refreshPs()
  const old = info.ps.map(p => p.name).filter(n => n !== name)
  const freed = []
  for (const n of old) {
    try { await api('/api/generate', { model: n, keep_alive: 0 }); freed.push(shortModel(n)) } catch {}
  }
  note(`switched to ${name}${freed.length ? ` · unloaded ${freed.join(', ')}` : ''} · loading…`)
  try {
    await api('/api/generate', { model: name, ...(cfg.ctx ? { options: { num_ctx: cfg.ctx } } : {}), ...(cfg.keep_alive != null ? { keep_alive: cfg.keep_alive } : {}) })
    await refreshPs()
    const p = info.ps.find(x => x.name === name)
    const pct = p?.size ? Math.round((p.size_vram / p.size) * 100) : 100
    note(`${shortModel(name)} is ready${pct < 100 ? ` (${pct}% on the GPU, the rest on the CPU, so it will be slower; /ctx 8192 may help)` : ' · 100% GPU'}`)
  } catch (e) {
    note(`couldn't load ${name}: ${e.message}`, true)
  }
}
function copyText(text) {
  return new Promise(res => {
    if (process.platform !== 'win32') return res(false)
    const tmp = join(os.tmpdir(), 'lilith-copy.txt')
    writeFileSync(tmp, text, 'utf8')
    execFile('powershell', ['-NoProfile', '-Command', `Get-Content -Raw -Encoding UTF8 -LiteralPath '${tmp}' | Set-Clipboard`], { windowsHide: true }, err => res(!err))
  })
}

// ---------------------------------------------------------------- panels: chats (ctrl+o), copy (ctrl+y), settings (ctrl+s)
// a panel takes over the chat side until esc. ui = { kind, sel, top, edit?, pick?, confirm?, flash? }
let ui = null
const PANEL_KEYS = { 'ctrl-o': 'chats', 'ctrl-y': 'copy', 'ctrl-s': 'settings' }
function flash(text, err = false) { if (ui) ui.flash = { text, err, until: t + 30 } }
async function copyAndFlash(text, what) {
  const ok = await copyText(text)
  flash(ok ? `copied ${what} ✧` : 'could not reach the clipboard', !ok)
  if (ok) say(sass(HER.done, 'copied~ ♡'))
}

// --- settings
const onOff = v => (v ? 'on' : 'off')
const BOOL = [true, false]
const tok = v => (v >= 1024 && v % 1024 === 0 ? `${v / 1024}k` : String(v))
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
  { key: 'mascot', label: 'Mascot', values: ['her', 'classic'], show: v => v, help: 'lilith or the classic mascot.', apply: () => { fullRedraw = true; if (!isHer()) placeSparkles(sprite) } },
  { key: 'intro', label: 'Startup intro', values: BOOL, show: onOff, help: 'the glitchy LILITH logo when she opens. any key skips it.' },
  { key: 'sass', label: 'Sass', values: BOOL, show: onOff, help: 'the model answers in her voice too (and swears).' },
  { key: 'cursive', label: 'Italic text', values: BOOL, show: onOff, help: 'slanted text in the chat, labels and notes. off = everything upright.', apply: () => { fullRedraw = true } },
  { key: 'glass', label: 'See-through background', values: BOOL, show: onOff, help: 'lets a translucent terminal profile show through.', apply: () => { fullRedraw = true } },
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
    ui.pick = { title: tabKind() === 'claude' ? 'pick a claude model' : 'pick a local model', items, sel: Math.max(0, items.findIndex(x => x.value === cfg.model)), top: 0,
      done: name => { if (name !== cfg.model) { if (gen) gen.ctrl.abort(); cfg.model = name; if (tabKind() === 'claude') cfg.claudeModel = name; else cfg.chatModel = name; saveCfg(); saveTabs(); say(sass(HER.switched(shortModel(name)), `switched to ${shortModel(name)} ✧`)); switchModel(name) } } }
    return
  }
  if (s.text) {
    ui.edit = { label: s.label, buf: Array.from(cfg[s.key] || ''), cur: Array.from(cfg[s.key] || '').length, multi: s.multi,
      done: v => { cfg[s.key] = s.multi ? v.trim() : oneLine(v); saveCfg(); s.apply?.(); flash(`${s.label.toLowerCase()} saved`) } }
    return
  }
  stepSetting(s, 1)
}

// --- copy: every message, newest last
function copyItems() {
  return msgs.filter(m => m.role === 'user' || (m.role === 'assistant' && m.content) || (m.shell && !m.shell.running)).map(m => {
    if (m.shell) return { who: 'shell', user: false, text: m.content, code: m.shell.out ? [m.shell.out] : [], thinking: '' }
    const text = m.role === 'user' ? m.content : splitThink(m).content
    return { who: m.role === 'user' ? 'you' : shortModel(m.model), user: m.role === 'user', text, code: codeBlocks(text), thinking: m.role === 'user' ? '' : splitThink(m).thinking }
  }).filter(x => x.text.trim())
}

// --- chats
const when = ms => {
  const d = new Date(ms), now = new Date()
  if (d.toDateString() === now.toDateString()) return clock(ms)
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
}
function chatView() {
  const f = (ui.filter || '').toLowerCase().trim()
  return f ? ui.list.filter(c => c.title.toLowerCase().includes(f) || c.text.includes(f)) : ui.list
}

function openPanel(kind) {
  if (kind === 'copy') {
    const items = copyItems()
    if (!items.length) { note('nothing to copy yet'); return }
    ui = { kind, items, sel: items.length - 1, top: 0 }
  } else if (kind === 'chats') {
    const list = listChats()
    ui = { kind, list, filter: '', marked: new Set(), sel: Math.max(0, list.findIndex(c => c.id === chat.id)), top: 0 }
  } else ui = { kind, sel: SETTINGS.findIndex(s => s.key), top: 0 }
}
const panelLen = () => !ui ? 0 : ui.pick ? ui.pick.items.length : ui.kind === 'copy' ? ui.items.length : ui.kind === 'chats' ? chatView().length : SETTINGS.length
function moveSel(d, abs = null) {
  const u = ui.pick || ui, n = panelLen()
  if (!n) return
  let s = Math.max(0, Math.min(n - 1, abs ?? u.sel + d))
  if (!ui.pick && ui.kind === 'settings') { // skip the section headings
    const dir = d < 0 ? -1 : 1
    while (SETTINGS[s]?.sec) { s += dir; if (s < 0 || s >= n) { s = u.sel; break } }
  }
  u.sel = s
}

function editKey(k, ch) {
  const e = ui.edit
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
    case 'enter': ui.edit = null; e.done(e.buf.join('')); return
    case 'esc': case 'ctrl-c': ui.edit = null; e.cancel?.(); return
  }
}

function panelKey(k, ch = '') {
  if (k === 'ctrl-l') { fullRedraw = true; return }
  if (ui.edit) return editKey(k, ch)
  if (ui.confirm) { // delete asks twice
    const c = ui.confirm; ui.confirm = null
    if (ch === 'd' || ch === 'y') {
      const ids = c.ids || [c.id]
      for (const id of ids) deleteChat(id)
      ui.marked?.clear(); ui.list = listChats(); moveSel(0)
      flash(c.ids ? `deleted ${ids.length} chats` : `deleted “${c.title}”`)
    } else flash(c.ids ? 'kept them' : 'kept it')
    return
  }
  const n = panelLen(), page = Math.max(3, H - 14)
  switch (k) {
    case 'up': case 'scrollup': moveSel(-1); return
    case 'down': case 'scrolldown': moveSel(1); return
    case 'pgup': moveSel(-page); return
    case 'pgdn': moveSel(page); return
    case 'home': moveSel(1, 0); return
    case 'end': moveSel(-1, n - 1); return
    case 'esc': case 'ctrl-c':
      if (ui.pick) ui.pick = null
      else if (ui.kind === 'chats' && ui.filter) { ui.filter = ''; ui.sel = 0 }
      else if (ui.kind === 'chats' && ui.marked.size) { ui.marked.clear(); flash('unmarked all') }
      else ui = null
      return
  }
  if (ui.pick) {
    if (k === 'enter') { const p = ui.pick; ui.pick = null; p.done(p.items[p.sel].value) }
    return
  }
  const key = k === 'char' ? ch.toLowerCase() : k
  if (ui.kind === 'settings') {
    const s = SETTINGS[ui.sel]
    if (!s || s.sec) return
    if (key === 'left' && s.values) stepSetting(s, -1)
    else if ((key === 'right' || key === ' ') && s.values) stepSetting(s, 1)
    else if (key === 'enter' || key === 'right' || key === ' ') activateSetting(s)
    else if (key === 'r' || key === 'backspace' || key === 'delete') {
      cfg[s.key] = DEFAULTS[s.key]; saveCfg(); s.apply?.(); flash(`${s.label.toLowerCase()} reset to ${s.show(cfg[s.key])}`)
    }
    return
  }
  if (ui.kind === 'copy') {
    const it = ui.items[ui.sel]
    if (!it) return
    if (key === 'enter') copyAndFlash(it.text, `${it.user ? 'your message' : 'the reply'} (${it.text.split('\n').length} lines)`)
    else if (key === 'c') it.code.length ? copyAndFlash(it.code.join('\n\n'), it.code.length > 1 ? `${it.code.length} code blocks` : 'the code block') : flash('no code in this message', true)
    else if (/^[1-9]$/.test(key)) { const b = it.code[+key - 1]; b ? copyAndFlash(b, `code block ${key}`) : flash(`there's no code block ${key}`, true) }
    else if (key === 't') it.thinking ? copyAndFlash(it.thinking, 'the thinking') : flash('no thinking in this message', true)
    else if (key === 'a') copyAndFlash(chatMarkdown(msgs, chat.title || titleOf(msgs)), 'the whole chat as markdown')
    else if (key === 'e' && !it.user) { ui = null; input = Array.from(it.text); cur = input.length } // put it in the input box to quote or edit
    return
  }
  // chats
  const view = chatView(), c = view[ui.sel]
  if (key === 'n') { ui = null; newChat(); return }
  if (key === 'a' && view.length) { // mark everything shown (the search results, if searching); again to unmark
    const all = view.every(v => ui.marked.has(v.id))
    for (const v of view) all ? ui.marked.delete(v.id) : ui.marked.add(v.id)
    flash(all ? 'unmarked all' : `marked ${view.length} chat${view.length === 1 ? '' : 's'} · d deletes them`)
    return
  }
  if (key === 'd' && ui.marked.size) {
    const ids = [...ui.marked].filter(id => ui.list.some(x => x.id === id))
    if (ids.length) { ui.confirm = { ids, title: `${ids.length} chat${ids.length === 1 ? '' : 's'}` }; return }
    ui.marked.clear()
  }
  if (key === '/' || key === 'f') {
    const before = ui.filter
    ui.edit = { label: 'search chats', buf: Array.from(ui.filter), cur: ui.filter.length, change: v => { ui.filter = v; ui.sel = 0 }, done: () => {}, cancel: () => { ui.filter = before; ui.sel = 0 } }
    return
  }
  if (!c) return
  if (key === ' ') { ui.marked.has(c.id) ? ui.marked.delete(c.id) : ui.marked.add(c.id); moveSel(1); return }
  if (key === 'enter') { const err = c.id === chat.id ? '' : openChat(c.id); if (err) flash(err, true); else ui = null }
  else if (key === 'r') ui.edit = { label: 'rename chat', buf: Array.from(c.title), cur: Array.from(c.title).length, done: v => { renameChat(c.id, v); ui.list = listChats(); flash('renamed ✧') } }
  else if (key === 'd') ui.confirm = c
  else if (key === 'e') { const f = exportChat(c.id); flash(f ? `saved ${f.split(/[\\/]/).pop()} in chats\\` : 'nothing to save', !f) }
  else if (key === 'c') { const j = c.id === chat.id ? { msgs, title: chat.title } : readChat(c.id); j?.msgs ? copyAndFlash(chatMarkdown(j.msgs, j.title), 'the chat as markdown') : flash("couldn't read it", true) }
}
function panelClick(y) {
  const i = ui.rowAt?.[y]
  if (i == null) return
  const u = ui.pick || ui
  if (u.sel === i) panelKey('enter'); else u.sel = i
}

// --- drawing
const HL = mix(C.bg, C.rose, 0.2)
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
  const e = ui.edit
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
  if (cy >= top && cy < top + rows && cx < ix + inner) cell(cx, cy, CH[cy * W + cx] || ' ', C.bg, C.rose)
  return top - 2
}
function footer(ix, inner, hint) {
  const f = ui.flash && t < ui.flash.until ? ui.flash : null
  if (ui.confirm) put(ix, H - 2, trunc(ui.confirm.ids ? `delete ${ui.confirm.title}? press d again to delete them, any other key keeps them` : `delete “${ui.confirm.title}”? press d again to delete, any other key keeps it`, inner), C.blood, null, B, ix + inner)
  else put(ix, H - 2, trunc(f ? f.text : hint, inner), f ? (f.err ? C.blood : C.gold) : C.dim, null, f ? IT : 0, ix + inner)
}

function drawPanel(x0) {
  const w = W - x0, inner = w - 4, ix = x0 + 2
  ui.rowAt = {}
  const titles = { chats: ['† chats †', `${ui.list?.length ?? 0} saved`], copy: ['† copy †', `${ui.items?.length ?? 0} messages`], settings: ['† settings †', 'saved as you go'] }
  box(x0, 0, w, H, ...titles[ui.kind])
  let bottom = H - 4
  if (ui.edit) bottom = drawEdit(ix, inner, H - 4)
  if (ui.pick) return drawPick(ix, inner, bottom)
  if (ui.kind === 'chats') drawChats(ix, inner, bottom)
  else if (ui.kind === 'copy') drawCopy(ix, inner, bottom)
  else drawSettings(ix, inner, bottom)
}

function drawPick(ix, inner, bottom) {
  const p = ui.pick
  rule(ix, 2, inner, p.title)
  const y0 = 3, height = bottom - y0 + 1
  const top = keepVisible(p, height, p.items.length)
  p.items.slice(top, top + height).forEach((it, k) => {
    const i = top + k, y = y0 + k
    ui.rowAt[y] = i
    row(ix, y, inner, i === p.sel, (it.value === cfg.model ? '✦ ' : '  ') + it.label, it.meta)
  })
  footer(ix, inner, '↑↓ choose · enter pick · esc back')
}

function drawChats(ix, inner, bottom) {
  const view = chatView()
  const nm = ui.marked.size
  const head = (ui.filter ? `search: “${ui.filter}” · ${view.length} found` : chat.id ? `this chat: ${chat.title}` : 'this chat is new (saved after the first reply)') + (nm ? ` · † ${nm} marked` : '')
  put(ix, 2, trunc(head, inner), nm ? C.blood : ui.filter ? C.gold : C.lav, null, IT, ix + inner)
  rule(ix, 3, inner)
  const y0 = 4, height = bottom - y0 + 1
  if (!view.length) put(ix + 2, y0 + 1, ui.filter ? 'no chat matches. esc clears the search.' : 'no saved chats yet. they appear here after the first reply.', C.dim, null, IT, ix + inner)
  const top = keepVisible(ui, height, view.length)
  view.slice(top, top + height).forEach((c, k) => {
    const i = top + k, y = y0 + k
    ui.rowAt[y] = i
    const meta = `${c.n} msg · ${shortModel(c.model).slice(0, 18)} · ${when(c.saved)}`
    const mk = ui.marked.has(c.id)
    row(ix, y, inner, i === ui.sel, (mk ? '† ' : c.id === chat.id ? '✦ ' : '  ') + c.title, meta, mk ? C.blood : c.id === chat.id ? C.rose : C.ghost)
  })
  if (view.length > height) put(ix + inner - 12, bottom + 1, `${ui.sel + 1}/${view.length}`.padStart(12), C.faint, null, 0, ix + inner)
  footer(ix, inner, nm
    ? `${nm} marked · space mark · a all · d delete marked · esc unmark`
    : 'enter open · space mark · a all · n new · r rename · d delete · / search · e export · c copy · esc close')
}

function drawCopy(ix, inner, bottom) {
  const items = ui.items, it = items[ui.sel]
  const listH = Math.max(3, Math.min(items.length, Math.floor((bottom - 2) * 0.4)))
  const y0 = 2
  const top = keepVisible(ui, listH, items.length)
  items.slice(top, top + listH).forEach((m, k) => {
    const i = top + k, y = y0 + k
    ui.rowAt[y] = i
    const tags = [m.code.length && `${m.code.length} code`, `${m.text.split('\n').length} ln`].filter(Boolean).join(' · ')
    row(ix, y, inner, i === ui.sel, `${m.user ? 'you' : '☾ ' + m.who}: ${oneLine(m.text)}`, tags, m.user ? C.lav : C.ghost)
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
  const s = SETTINGS[ui.sel]
  // help for the selected setting sits above the footer
  const help = wrapCells(toCells(s?.help || '', C.dim, IT), inner - 2).slice(0, 2)
  const helpTop = bottom - help.length + 1
  help.forEach((l, k) => putCells(ix + 2, helpTop + k, l, ix + inner))
  const y0 = 2, height = helpTop - 1 - y0
  const top = keepVisible(ui, height, SETTINGS.length)
  const labelW = Math.min(26, Math.max(16, Math.floor(inner * 0.4)))
  SETTINGS.slice(top, top + height).forEach((it, k) => {
    const i = top + k, y = y0 + k
    if (it.sec) { rule(ix, y, inner, it.sec); return }
    ui.rowAt[y] = i
    const sel = i === ui.sel, bg = sel ? HL : null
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

// ---------------------------------------------------------------- text layout
function toCells(s, fg, at = 0) {
  const out = []
  for (const ch of s) { const w = cw(ch.codePointAt(0)); if (w) out.push({ ch, w, fg, at }) }
  return out
}
// **bold** and `code` inside a line
function inline(s, fg, at) {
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
function wrapCells(cells, width) {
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
const cellsW = cells => cells.reduce((a, c) => a + c.w, 0)
const sp = (fg = C.ghost) => ({ ch: ' ', w: 1, fg, at: 0 })
// ---------------------------------------------------------------- colour swatches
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
const swatchCells = col => [{ ch: ' ', w: 1, fg: col, at: 0 }, { ch: '█', w: 1, fg: col, bg: col, at: 0 }, { ch: '█', w: 1, fg: col, bg: col, at: 0 }]
function withSwatches(cells) {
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
function swatchEnds(inp) {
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
const P = {
  bubble: 0x211b2c, // your messages
  bar: 0x831f42, // accent bar beside replies
  codeHead: 0x261d32, // code block header bar
  quote: 0x574974,
  inputBg: 0x180912,
}
// ---------------------------------------------------------------- syntax colours (code blocks and Claude's edits)
// A small tokenizer, not a parser: comments, strings, numbers, keywords, calls, types and keys get their
// own colour, like Claude Code's previews. Block comments carry over lines through `state`.
const SYN = {
  // Claude Code's own dark syntax theme (Monokai Extended) and its diff colours, read out of the claude binary:
  // keywords and operators pink, storage words (const, function, class…) cyan, functions/types/keys green,
  // strings yellow, numbers purple, comments olive grey, the rest off-white
  // lilith's code blocks: one colour for all code text, no per-keyword highlighting (comments stay italic)
  kw: C.code, storage: C.code, str: C.code, num: C.code, com: C.code, fn: C.code, type: C.code, key: C.code, op: C.code, punct: C.code, plain: C.code, prop: C.code,
  // diff rows: loud. ~70% brighter than the last emerald/crimson (saturation was already maxed), so the text
  // on them is bold white instead of syntax colours, which would drown on a bright background
  // lilith's diffs: wine-red removed, dark-teal added; the exact change gets a brighter word highlight,
  // a rejected edit is dimmed; signs use the error/success text colours
  addBg: 0x123a3a, delBg: 0x4a0f22, addWord: 0x1d6464, delWord: 0x7c1838, addDim: 0x0d2526, delDim: 0x2e0b17,
  addFg: C.teal, delFg: C.blood, diffText: C.code, hunk: C.lav,
}
// Claude Code's dark theme (the UI colours), for the claude tab's spinner, tool dots, modes and shell mode
const CCT = {
  // nyx violet (lilith-colors.txt); the spinner stays rose, per lilith's palette
  accent: 0xb48cff, deep: 0x4b2a7a, orchid: 0xd6a8ff, soft: 0x8f84c9, bone: 0xe8e0f0, night: 0x0b0713, net: 0x7fd1c7,
  claude: C.rose, shimmer: mix(C.rose, C.bright, 0.5), error: 0xff3355, success: 0x7fd1c7, warning: C.gold, inactive: 0x8f84c9, subtle: 0x4b2a7a,
  autoAccept: 0xd6a8ff, planMode: C.lav, permission: 0x8f84c9, bashBorder: C.rose,
}
// its spinner: these glyphs forward then back (the * variant is what it uses outside Ghostty), one every 120ms
const SPIN = (process.env.TERM === 'xterm-ghostty' ? ['·', '✢', '✳', '✶', '✻', '✽'] : ['·', '✢', '*', '✶', '✻', '✽'])
const SPIN_FRAMES = [...SPIN, ...SPIN.slice().reverse()]
const spinGlyph = () => SPIN_FRAMES[Math.floor(Date.now() / 120) % SPIN_FRAMES.length]
// and its verbs, one picked per reply
const SPIN_VERBS = ['Accomplishing', 'Actioning', 'Actualizing', 'Architecting', 'Baking', 'Beaming', "Beboppin'", 'Befuddling', 'Billowing', 'Blanching', 'Bloviating', 'Boogieing', 'Boondoggling', 'Booping', 'Bootstrapping', 'Brewing', 'Bunning', 'Burrowing', 'Calculating', 'Caramelizing', 'Cascading', 'Catapulting', 'Cerebrating', 'Channeling', 'Choreographing', 'Churning', 'Clauding', 'Coalescing', 'Cogitating', 'Combobulating', 'Composing', 'Computing', 'Concocting', 'Considering', 'Contemplating', 'Cooking', 'Crafting', 'Creating', 'Crunching', 'Crystallizing', 'Cultivating', 'Deciphering', 'Deliberating', 'Determining', 'Dilly-dallying', 'Discombobulating', 'Doing', 'Doodling', 'Drizzling', 'Ebbing', 'Effecting', 'Elucidating', 'Embellishing', 'Enchanting', 'Envisioning', 'Fermenting', 'Fiddle-faddling', 'Finagling', 'Flambéing', 'Flibbertigibbeting', 'Flowing', 'Flummoxing', 'Fluttering', 'Forging', 'Forming', 'Frolicking', 'Frosting', 'Gallivanting', 'Galloping', 'Garnishing', 'Generating', 'Gesticulating', 'Germinating', 'Gitifying', 'Grooving', 'Gusting', 'Harmonizing', 'Hashing', 'Hatching', 'Herding', 'Honking', 'Hullaballooing', 'Hyperspacing', 'Ideating', 'Imagining', 'Improvising', 'Incubating', 'Inferring', 'Infusing', 'Ionizing', 'Jitterbugging', 'Julienning', 'Kerfuffling', 'Kneading', 'Leavening', 'Levitating', 'Lollygagging', 'Manifesting', 'Marinating', 'Meandering', 'Metamorphosing', 'Misting', 'Moonwalking', 'Moseying', 'Mulling', 'Mustering', 'Nebulizing', 'Nesting', 'Newspapering', 'Noodling', 'Nucleating', 'Onioning', 'Orbiting', 'Orchestrating', 'Osmosing', 'Perambulating', 'Percolating', 'Perusing', 'Philosophizing', 'Photosynthesizing', 'Polishing', 'Pollinating', 'Pondering', 'Pontificating', 'Pouncing', 'Precipitating', 'Prestidigitating', 'Processing', 'Proofing', 'Propagating', 'Puttering', 'Puzzling', 'Quantumizing', 'Razzle-dazzling', 'Razzmatazzing', 'Recombobulating', 'Reticulating', 'Roosting', 'Ruminating', 'Sautéing', 'Scampering', 'Schlepping', 'Scurrying', 'Seasoning', 'Shenaniganing', 'Shimmying', 'Simmering', 'Skedaddling', 'Sketching', 'Slithering', 'Smooshing', 'Sock-hopping', 'Spelunking', 'Spinning', 'Sprouting', 'Stewing', 'Sublimating', 'Swirling', 'Swooping', 'Symbioting', 'Synthesizing', 'Tempering', 'Thinking', 'Thundering', 'Tinkering', 'Tomfoolering', 'Topsy-turvying', 'Transfiguring', 'Transmogrifying', 'Transmuting', 'Twisting', 'Undulating', 'Unfurling', 'Unraveling', 'Vibing', 'Waddling', 'Wandering', 'Warping', 'Whatchamacalliting', 'Whirlpooling', 'Whirring', 'Whisking', 'Wibbling', 'Working', 'Wrangling', 'Zesting', 'Zigzagging']
// the verb with a brighter glimmer sweeping across it; red creeps in when nothing has arrived for a while
function glimmer(text, base, shine) {
  const chars = Array.from(text), span = chars.length + 6
  const pos = Math.floor(Date.now() / 70) % span - 3
  return chars.map((ch, k) => { const d = Math.abs(k - pos); return { ch, w: cw(ch.codePointAt(0)) || 1, fg: d === 0 ? shine : d === 1 ? mix(base, shine, 0.55) : base, at: 0 } })
}
const LANG_ALIAS = { js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js', javascript: 'js', typescript: 'js', json: 'json', jsonc: 'json',
  py: 'py', python: 'py', sh: 'sh', bash: 'sh', zsh: 'sh', shell: 'sh', console: 'sh', ps1: 'ps', powershell: 'ps', pwsh: 'ps', bat: 'bat', cmd: 'bat',
  rs: 'rust', rust: 'rust', go: 'go', c: 'c', h: 'c', cpp: 'c', cc: 'c', hpp: 'c', 'c++': 'c', java: 'c', cs: 'c', csharp: 'c', kt: 'c', swift: 'c',
  css: 'css', scss: 'css', html: 'html', xml: 'html', svg: 'html', vue: 'html', yaml: 'yaml', yml: 'yaml', toml: 'yaml', ini: 'yaml',
  sql: 'sql', diff: 'diff', patch: 'diff', lua: 'lua', rb: 'rb', ruby: 'rb', php: 'c', md: 'md', markdown: 'md' }
const langOf = s => { const k = String(s || '').toLowerCase().trim().split(/\s+/)[0].replace(/^.*\./, ''); return LANG_ALIAS[k] || '' }
const KW = {
  js: 'const let var function return if else for while do switch case break continue new class extends import from export default async await try catch finally throw typeof instanceof in of this super null undefined true false yield delete void static get set interface type enum implements as',
  py: 'def return if elif else for while in not and or is class import from as try except finally raise with lambda yield pass break continue None True False global nonlocal async await self match case',
  sh: 'if then else elif fi for while do done case esac in function return local export echo cd exit set unset source true false',
  ps: 'function param if elseif else foreach for while do switch return try catch finally throw begin process end in true false null',
  bat: 'echo set if else goto call exit rem for in do not exist errorlevel',
  rust: 'fn let mut const pub struct enum impl trait use mod match if else for while loop return break continue as ref move self Self crate super where async await dyn true false Some None Ok Err',
  go: 'func var const type struct interface package import return if else for range switch case default break continue go defer select map chan nil true false',
  c: 'int char float double void long short unsigned signed bool auto const static struct enum union typedef return if else for while do switch case break continue default sizeof new delete class public private protected virtual override namespace using template typename include define true false null nullptr this var let fun val package import extends implements interface',
  css: 'important',
  sql: 'select from where insert into values update set delete create table drop alter join left right inner outer on group by order having limit as and or not null is in like distinct primary key',
  lua: 'local function return if then else elseif end for while do repeat until in and or not nil true false',
  rb: 'def end if elsif else unless while until for in do return class module self nil true false yield begin rescue ensure require',
  yaml: 'true false null yes no on off', json: 'true false null', html: '', md: '',
}
const KWSET = Object.fromEntries(Object.entries(KW).map(([k, v]) => [k, new Set(v.split(' ').filter(Boolean))]))
const KWSET_CI = { sql: true, bat: true, ps: true }
// Claude Code colours these declaration words cyan (its "_storage" set) and literals purple, not keyword pink
const STORAGE = new Set(['const', 'let', 'var', 'function', 'class', 'type', 'interface', 'enum', 'namespace', 'module', 'def', 'fn', 'func', 'struct', 'trait', 'impl'])
const LITERAL = new Set(['true', 'false', 'null', 'undefined', 'None', 'True', 'False', 'nil', 'nullptr', 'NaN', 'Infinity'])
const syntaxCells = (raw, lang, state = {}) => withSwatches(syntaxTokens(raw, lang, state))
function syntaxTokens(raw, lang, state = {}) {
  const out = []
  const push = (s, fg, at = 0) => { for (const ch of s) { const w = cw(ch.codePointAt(0)); if (w) out.push({ ch, w, fg, at }) } }
  const line = raw.replace(/\t/g, '  ')
  if (!lang || lang === 'md') { push(line, C.code); return out }
  const lineCom = { js: '//', c: '//', rust: '//', go: '//', css: null, py: '#', sh: '#', ps: '#', yaml: '#', rb: '#', sql: '--', lua: '--', bat: null }[lang]
  const block = { js: ['/*', '*/'], c: ['/*', '*/'], rust: ['/*', '*/'], go: ['/*', '*/'], css: ['/*', '*/'], html: ['<!--', '-->'], ps: ['<#', '#>'] }[lang]
  const kws = KWSET[lang] || new Set()
  let i = 0
  while (i < line.length) {
    if (state.inBlock) {
      const end = line.indexOf(block[1], i)
      if (end < 0) { push(line.slice(i), SYN.com, IT); return out }
      push(line.slice(i, end + block[1].length), SYN.com, IT); i = end + block[1].length; state.inBlock = false; continue
    }
    const rest = line.slice(i)
    if (block && rest.startsWith(block[0])) { state.inBlock = true; continue }
    if (lineCom && rest.startsWith(lineCom) && !(lang === 'sh' && i > 0 && /\S/.test(line[i - 1]))) { push(rest, SYN.com, IT); return out }
    if (lang === 'bat' && /^\s*(rem\b|::)/i.test(line) && i === 0) { push(line, SYN.com, IT); return out }
    if (lang === 'html') {
      const tag = /^<\/?[\w:-]+|^\/?>/.exec(rest)
      if (tag) { push(tag[0], SYN.kw); i += tag[0].length; continue }
    }
    const q = rest[0]
    if (q === '"' || q === "'" || q === '`') {
      let k = 1
      while (k < rest.length && rest[k] !== q) k += rest[k] === '\\' ? 2 : 1
      const s = rest.slice(0, k + 1)
      // "key": in JSON/YAML-ish code is a key, not a string
      const isKey = (lang === 'json' || lang === 'js') && /^\s*:/.test(rest.slice(k + 1))
      push(s, isKey ? SYN.key : SYN.str); i += s.length; continue
    }
    const num = /^(0x[\da-f]+|\d[\d_]*(\.\d+)?(e[+-]?\d+)?)\b/i.exec(rest)
    if (num && !/[\w$]/.test(line[i - 1] || '')) { push(num[0], SYN.num); i += num[0].length; continue }
    const id = /^[A-Za-z_$@][\w$-]*/.exec(rest)
    if (id) {
      let w = id[0]
      if (lang !== 'css' && lang !== 'html' && lang !== 'yaml' && lang !== 'sh' && lang !== 'ps') w = w.replace(/-.*$/, '') // a-b is a minus outside css/shells
      const after = line.slice(i + w.length)
      const low = KWSET_CI[lang] ? w.toLowerCase() : w
      let fg = SYN.plain
      if (kws.has(low)) fg = STORAGE.has(low) ? SYN.storage : LITERAL.has(low) ? SYN.num : SYN.kw
      else if (lang === 'yaml' && /^\s*:/.test(after) && !line.slice(0, i).trim().replace(/^-\s*/, '')) fg = SYN.key
      else if (lang === 'css' && /^\s*:/.test(after)) fg = SYN.key
      else if (/^\s*\(/.test(after)) fg = SYN.fn
      else if (/^[A-Z][a-z]/.test(w) && lang !== 'sh') fg = SYN.type
      else if ((lang === 'sh' || lang === 'ps') && /^\$/.test(w)) fg = SYN.prop // variables stay plain in Monokai
      else if (line[i - 1] === '.') fg = SYN.prop
      push(w, fg); i += w.length; continue
    }
    push(rest[0], /[=<>+\-*/%!&|^~?]/.test(rest[0]) ? SYN.op : SYN.punct); i++
  }
  return out
}
// one line of a diff: + green, - red (tinted background), @@ cyan; the code itself still coloured
// span: [from, to) of the exact change, in characters of text; dim: a rejected edit
function diffLine(kind, text, lang, width, span = null, dim = false) {
  const add = kind === '+', del = kind === '-'
  const bg = add ? (dim ? SYN.addDim : SYN.addBg) : del ? (dim ? SYN.delDim : SYN.delBg) : null
  const sign = { ch: kind === ' ' ? ' ' : del ? '−' : kind, w: 1, fg: dim ? C.dim : add ? SYN.addFg : del ? SYN.delFg : C.dim, at: B }
  let body
  if (kind === '@') body = toCells(text, SYN.hunk, IT)
  else if (bg) {
    const word = dim ? null : add ? SYN.addWord : SYN.delWord
    body = []
    Array.from(text).forEach((ch, i) => {
      const hi = word && span && i >= span[0] && i < span[1]
      for (const c of toCells(ch === '\t' ? '  ' : ch, dim ? C.dim : SYN.diffText)) body.push(hi ? { ...c, bg: word } : c)
    })
    body = withSwatches(body)
  } else body = lang ? syntaxCells(text, lang) : withSwatches(toCells(text, SYN.plain))
  return wrapCells([sign, sp(), ...body], width).map(cells => ({ cells, bg }))
}
// the exact change in each removed/added pair: the i-th '-' of a run is paired with the i-th '+' after it, and
// what's between their common prefix and suffix is highlighted (nothing when the whole line changed)
function diffSpans(rows) {
  const spans = rows.map(() => null)
  for (let i = 0; i < rows.length;) {
    if (rows[i][0] !== '-') { i++; continue }
    let d = i; while (d < rows.length && rows[d][0] === '-') d++
    let a = d; while (a < rows.length && rows[a][0] === '+') a++
    for (let k = 0; k < Math.min(d - i, a - d); k++) {
      const o = Array.from(rows[i + k][1]), n = Array.from(rows[d + k][1])
      let p = 0; while (p < o.length && p < n.length && o[p] === n[p]) p++
      let q = 0; while (q < o.length - p && q < n.length - p && o[o.length - 1 - q] === n[n.length - 1 - q]) q++
      if (p + q === 0) continue // nothing in common: the whole line is the change
      spans[i + k] = [p, o.length - q]; spans[d + k] = [p, n.length - q]
    }
    i = a
  }
  return spans
}

// a markdown table (| a | b |), lined up in columns; too wide = the widest columns are cut short
const TABLE_ROW = /^\s*\|.*\|\s*$/
function tableLines(block, width, fg) {
  const split = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())
  const isSep = r => /^[\s|:-]+$/.test(r) && r.includes('-')
  const head = block.length > 1 && isSep(block[1])
  const rows = block.filter(r => !isSep(r)).map(split)
  const n = Math.max(...rows.map(r => r.length))
  const plain = s => s.replace(/\*\*|`/g, '')
  const w = Array.from({ length: n }, (_, i) => Math.max(1, ...rows.map(r => strW(plain(r[i] || '')))))
  const room = width - (n - 1) * 3
  while (w.reduce((a, b) => a + b, 0) > room && Math.max(...w) > 4) w[w.indexOf(Math.max(...w))]--
  const out = []
  rows.forEach((r, ri) => {
    const cells = []
    for (let i = 0; i < n; i++) {
      const txt = trunc(r[i] || '', w[i])
      const c = ri === 0 && head ? toCells(plain(txt), C.rose, B) : inline(txt, fg, 0)
      cells.push(...c, ...toCells(' '.repeat(Math.max(0, w[i] - cellsW(c)))))
      if (i < n - 1) cells.push(...toCells(' │ ', C.faint))
    }
    out.push({ cells })
    if (ri === 0 && head) out.push({ cells: toCells(w.map(x => '─'.repeat(x)).join('─┼─'), C.faint) })
  })
  return out
}
function markdown(text, width, fg) {
  const out = []
  let fence = false, lang = '', st = {}
  const src = text.split('\n')
  for (let li = 0; li < src.length; li++) {
    const raw = src[li]
    if (!fence && TABLE_ROW.test(raw)) {
      const block = []
      while (li < src.length && TABLE_ROW.test(src[li])) block.push(src[li++])
      li--
      out.push(...tableLines(block, width, fg))
      continue
    }
    const f = /^\s*```(.*)$/.exec(raw)
    if (f) {
      if (fence) out.push({ cells: [], bg: C.codebg })
      else {
        out.push({ cells: [sp(), ...toCells('† ', C.rose), ...toCells(f[1].trim() || 'code', C.lav, B | IT)], bg: P.codeHead }, { cells: [], bg: C.codebg })
        lang = langOf(f[1]); st = {}
      }
      fence = !fence
      continue
    }
    if (fence) {
      // diffs: red and green rows; everything else: syntax colours
      if (lang === 'diff') {
        const k = /^(\+\+\+|---)/.test(raw) ? '@' : raw[0] === '+' ? '+' : raw[0] === '-' ? '-' : raw.startsWith('@@') ? '@' : ' '
        for (const l of diffLine(k, k === '@' || k === ' ' ? raw.slice(k === ' ' && raw[0] === ' ' ? 1 : 0) : raw.slice(1), '', width - 2)) out.push({ cells: [sp(), sp(), ...l.cells], bg: l.bg ?? C.codebg })
        continue
      }
      for (const l of wrapCells(syntaxCells(raw, lang, st), width - 2)) out.push({ cells: [sp(), sp(), ...l], bg: C.codebg })
      continue
    }
    let line = raw, lfg = fg, at = cfg.cursive ? IT : 0, prefix = []
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    if (h) {
      const lvl = h[1].length
      const cells = inline(h[2], lvl <= 2 ? C.rose : C.lav, B | IT)
      for (const l of wrapCells([...toCells(lvl === 1 ? '† ' : lvl === 2 ? '‡ ' : '› ', lvl <= 2 ? C.rose : C.lav, B), ...cells], width)) out.push({ cells: l })
      if (lvl <= 2) out.push({ cells: toCells('─'.repeat(Math.min(width, strW(h[2].replace(/\*\*|`/g, '')) + 2)), P.bar) })
      continue
    }
    if (/^\s*(---+|\*\*\*+|___+)\s*$/.test(line)) { out.push({ cells: toCells('· '.repeat(Math.min(Math.floor(width / 2), 16)).trimEnd(), C.faint) }); continue }
    const q = /^\s*>\s?(.*)$/.exec(line)
    if (q) {
      for (const l of wrapCells(inline(q[1], C.lav, IT), width - 2)) out.push({ cells: [{ ch: '┃', w: 1, fg: P.quote, at: 0 }, sp(), ...l] })
      continue
    }
    const b = /^(\s*)[-*+]\s+(.*)$/.exec(line)
    const n = !b && /^(\s*)(\d+)[.)]\s+(.*)$/.exec(line)
    if (b) { prefix = [...toCells(b[1]), ...toCells(b[1].length ? '◦ ' : '• ', C.rose, B)]; line = b[2] }
    else if (n) { prefix = [...toCells(n[1]), ...toCells(`${n[2]}. `, C.rose, B)]; line = n[3] }
    // wrapped list lines hang under the text, not the bullet
    const hang = cellsW(prefix)
    wrapCells(inline(line, lfg, at), width - hang).forEach((l, i) => out.push({ cells: [...(i ? toCells(' '.repeat(hang)) : prefix), ...l] }))
  }
  return out
}
const clock = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const secs = ms => (ms / 1000).toFixed(1) + 's'
const layoutCache = new WeakMap()
function messageLines(m, width) {
  const key = `${width}|${cfg.cursive}|${m.content.length}|${(m.thinking || '').length}|${cfg.showThinking}|${!!m.stats}|${m.error}|${m.stopped}|${m.end}|${m.shell ? `${m.shell.running ? t : 'done'}|${m.shell.code}` : ''}`
  const hit = layoutCache.get(m)
  if (hit && hit.key === key && m !== gen?.msg) return hit.lines
  const L = []
  const inner = width - 2
  // replies: a soft rose bar down the left, content two columns in
  const lead = [{ ch: '▎', w: 1, fg: P.bar, at: 0 }, sp()]
  const indent = l => ({ ...l, lead, x: 2 })
  if (m.shell) {
    // `!command`: the command, then its output on a code background (first 18 lines; ctrl+y copies all of it)
    const sh = m.shell
    const spin = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[t % 10]
    const bad = !sh.running && sh.code
    const tail = sh.running ? ` · running ${secs(Date.now() - sh.start)} · esc stops it` : `${bad ? ` · exit ${sh.code}` : ''}${sh.timedOut ? ' · timed out' : sh.killed ? ' · stopped' : ''} · ${secs((sh.end || Date.now()) - sh.start)}`
    for (const l of wrapCells([...toCells(sh.running ? spin + ' ' : '! ', bad ? C.blood : C.rose, B), ...toCells(sh.cmd, C.bright, B), ...toCells(tail, C.dim, IT)], inner)) L.push({ cells: l })
    const rows = sh.out ? sh.out.split('\n') : []
    const SHOW = 18
    const shown = sh.running ? rows.slice(-SHOW) : rows.slice(0, SHOW)
    for (const raw of shown) for (const l of wrapCells(withSwatches(toCells(raw.replace(/\t/g, '  '), bad ? C.blood : C.ghost)), inner - 4)) L.push({ x: 2, bw: inner - 2, bg: C.codebg, cells: [sp(), sp(), ...l] })
    if (rows.length > SHOW) L.push({ x: 2, cells: toCells(`… ${rows.length - SHOW} ${sh.running ? 'earlier' : 'more'} line${rows.length - SHOW === 1 ? '' : 's'} · ctrl+y copies it all`, C.faint, IT) })
    if (!sh.running) L.push({ x: 2, cells: toCells(!rows.length ? '(no output) · goes to the model with your next message' : 'goes to the model with your next message', C.faint, IT) })
  } else if (m.role === 'note') {
    for (const raw of m.content.split('\n'))
      for (const l of wrapCells(toCells(raw, m.error ? C.blood : C.dim, m.error ? 0 : IT), inner)) L.push({ cells: [{ ch: m.error ? '!' : '·', w: 1, fg: m.error ? C.blood : C.faint, at: 0 }, { ch: ' ', w: 1, fg: C.dim, at: 0 }, ...l] })
  } else if (m.role === 'user') {
    // your message: a rounded bubble on the right
    const maxW = Math.max(16, Math.floor(width * 0.72))
    const body = markdown(m.content, maxW - 4, C.bright)
    const bw = Math.min(maxW, Math.max(8, ...body.map(l => cellsW(l.cells) + 4)))
    const x = width - bw
    const head = [...toCells('you', C.lav, B | IT), ...(m.time ? toCells(' · ' + clock(m.time), C.dim, IT) : [])]
    L.push({ x: width - cellsW(head) - 1, cells: head })
    L.push({ x, cells: toCells('▗' + '▄'.repeat(bw - 2) + '▖', P.bubble) })
    for (const l of body) L.push({ x, bw, bg: P.bubble, cells: [sp(), sp(), ...l.cells] })
    L.push({ x, cells: toCells('▝' + '▀'.repeat(bw - 2) + '▘', P.bubble) })
    for (const a of m.attach || []) {
      const chip = `${a.kind === 'image' ? '◧' : '▤'} ${a.name} · ${kb(a.size)}${a.cut ? ' · cut to fit' : ''}`
      L.push({ x: Math.max(0, width - strW(chip) - 1), cells: toCells(chip, a.kind === 'image' ? C.teal : C.lav) })
    }
  } else {
    const { thinking, content } = splitThink(m)
    const head = [...toCells('☾ ', C.rose, B), ...toCells(shortModel(m.model), C.rose, B | IT)]
    const s = m.stats
    let meta = ''
    if (s?.eval_count && s.eval_duration) meta = `  ${clock(m.start)} · ${(s.eval_count / (s.eval_duration / 1e9)).toFixed(1)} tok/s · ${s.eval_count} tok · ${secs(m.end - m.start)}`
    else if (m === gen?.msg && m.firstTok) {
      const el = (Date.now() - m.firstTok) / 1000
      if (el > 0.3) meta = `  ~${(m.chunks / el).toFixed(0)} tok/s`
    }
    L.push({ cells: [...head, ...toCells(meta, C.dim)] })
    const claude = isClaude(m.model), running = m === gen?.msg
    const thinkTok = m.thinkTok ? ` · ~${kfmt(m.thinkTok)} tokens` : ''
    if (claude && !thinking && m.thinkStart) {
      // Claude often thinks without streaming the text: show how long it thought (and how much), by default
      const dur = secs((m.thinkEnd || Date.now()) - m.thinkStart)
      L.push(indent({ cells: [...toCells('✻ ', CCT.inactive), ...toCells(m.thinkEnd || !running ? `Thought for ${dur}${thinkTok}` : `Thinking… ${dur}${thinkTok}`, CCT.inactive, IT)] }))
    }
    if (thinking) {
      const live = running && !content
      const dur = m.thinkStart ? secs((m.thinkEnd || Date.now()) - m.thinkStart) : ''
      if (claude && !cfg.showThinking && !live) L.push(indent({ cells: [...toCells('✻ ', CCT.inactive), ...toCells(`Thought for ${dur}${thinkTok} (ctrl+t to show thinking)`, CCT.inactive, IT)] }))
      else if (cfg.showThinking || live) {
        const body = live && !cfg.showThinking ? thinking.split('\n').filter(Boolean).slice(-3).join('\n') : thinking
        L.push(indent({ cells: toCells(live ? `┊ thinking… ${dur}` : `┊ thought for ${dur}`, C.dim, IT) }))
        for (const raw of body.split('\n')) for (const l of wrapCells(toCells(raw, C.dim, IT), inner - 2)) L.push(indent({ cells: [{ ch: '┊', w: 1, fg: C.faint, at: 0 }, { ch: ' ', w: 1, fg: C.dim, at: 0 }, ...l] }))
      } else L.push(indent({ cells: toCells(`┊ thought for ${dur} · ctrl+t to read it`, C.dim, IT) }))
    }
    for (const st of m.steps || []) {
      const search = st.name === 'web_search'
      const spin = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[t % 10]
      const icon = st.status === 'running' ? spin : st.status === 'error' ? '✗' : search ? '⌕' : st.tool ? '†' : '↗'
      // a Claude Code tool (Bash, Read, Edit…): its name and what it worked on
      const verb = st.tool ? st.tool : search ? (st.status === 'running' ? 'searching' : 'searched') : st.status === 'running' ? 'reading' : 'read'
      const what = st.tool ? st.arg : search ? `“${st.arg}”` : st.arg || 'a page'
      const tail = st.status === 'running' ? '…' : st.info ? ` · ${st.info}` : ''
      const fg = st.status === 'error' ? C.blood : C.teal
      if (st.tool) {
        // Claude Code's tool line: ⏺ Bash(git status), the dot green when done, red on error, blinking while it runs
        const dot = st.status === 'running' ? (Math.floor(Date.now() / 500) % 2 ? ' ' : '⏺') : '⏺'
        const dfg = st.status === 'error' ? CCT.error : st.status === 'running' ? CCT.inactive : CCT.success
        const info = st.status === 'running' ? '' : st.info ? ` · ${st.info}` : ''
        for (const l of wrapCells([...toCells(dot + ' ', dfg), ...toCells(st.tool, C.bright, B), ...toCells(st.arg ? `(${st.arg})` : '', C.ghost), ...toCells(info, CCT.inactive)], inner)) L.push(indent({ cells: l }))
      } else
      for (const l of wrapCells([...toCells(icon + ' ', fg, B), ...toCells(`${verb} ${what}`, fg), ...toCells(tail, C.dim)], inner)) L.push(indent({ cells: l }))
      // an edit: its diff, red and green like Claude Code
      if (st.diff) {
        const d = st.diff
        L.push(indent({ cells: [...toCells('  ⎿ ', C.faint), ...toCells(st.tool === 'Write' ? `wrote ${d.add} line${d.add === 1 ? '' : 's'}` : `${d.add} added, ${d.del} removed`, C.dim, IT)] }))
        const spans = diffSpans(d.rows), rejected = st.status === 'error'
        d.rows.forEach(([k, s], ri) => { for (const l of diffLine(k, s, d.lang, inner - 4, spans[ri], rejected)) L.push({ ...indent({ cells: [sp(), sp(), sp(), sp(), ...l.cells] }), bg: l.bg, bw: inner }) })
        if (d.more) L.push(indent({ cells: toCells(`    … ${d.more} more line${d.more === 1 ? '' : 's'}`, C.faint, IT) }))
      }
    }
    let status = null
    if (claude && running) {
      // Claude Code's status line: what it's doing, for how long, how many tokens (always on in the claude tab)
      // Claude Code's look: its spinner glyphs, a random verb in claude orange with a glimmer running through it,
      // turning red when nothing has come in for a few seconds (like its stall warning)
      const g = m.g || gen
      const toks = Math.round(m.content.length / 4) + (m.thinkTok || 0)
      m.verb ||= SPIN_VERBS[Math.floor(Math.random() * SPIN_VERBS.length)]
      const sig = m.content.length + (m.thinking || '').length + (m.steps || []).length * 1000 + (m.thinkTok || 0)
      if (m.sig !== sig) { m.sig = sig; m.sigAt = Date.now() }
      const quiet = g.phase === 'tool' ? 0 : Date.now() - (m.sigAt || m.start)
      const stall = Math.max(0, Math.min(1, (quiet - 3000) / 2000))
      const base = mix(CCT.claude, CCT.error, stall), shine = mix(CCT.shimmer, CCT.error, stall)
      const extra = [secs(Date.now() - m.start), toks ? `↓ ${kfmt(toks)} tokens` : '', g.phase === 'think' ? 'thinking' : g.phase === 'tool' && g.tool ? `running ${g.tool}` : '', 'esc to interrupt'].filter(Boolean).join(' · ')
      status = indent({ cells: [...toCells(spinGlyph() + ' ', base, B), ...glimmer(`${m.verb}…`, base, shine), ...toCells(` (${extra})`, CCT.inactive)] })
    } else if (running && !content && !thinking && !(m.steps || []).length) L.push(indent({ cells: toCells('·'.repeat(1 + (Math.floor(t / 4) % 3)), C.rose) }))
    for (const l of markdown(content, inner, C.ghost)) L.push(indent(l))
    if (status) L.push({ cells: [] }, status)
    if (m.compact) L.push(indent({ cells: [...toCells('⇣ ', C.teal, B), ...toCells(`context compacted (${m.compact.trigger}) · ${kfmt(m.compact.pre)} → ${kfmt(m.compact.post)} tokens`, C.teal, IT)] }))
    for (const d of m.denied || []) L.push(indent({ cells: [...toCells('⊘ ', C.gold, B), ...toCells(`refused (/perm ${permName()}): ${d}`, C.gold, IT)] }))
    if (m.stopped) L.push(indent({ cells: toCells('◼ stopped', C.dim, IT) }))
    if (m.error) for (const l of wrapCells(toCells('! ' + m.error, C.blood), inner)) L.push(indent({ cells: l }))
  }
  L.push({ cells: [] })
  layoutCache.set(m, { key, lines: L })
  return L
}

// ---------------------------------------------------------------- drawing
const gb = b => (b / 1024 ** 3).toFixed(1) + ' GB'
const kfmt = n => (n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n))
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
    if (chat.claude?.turns) kv('session', '◇', v(`${chat.claude.turns} repl${chat.claude.turns === 1 ? 'y' : 'ies'}`), v(` · ~$${(chat.claude.cost || 0).toFixed(2)} api-equiv`, C.dim))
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
  } else kv('loaded', '◇', v(gen ? 'loading…' : 'asleep · wakes when you talk', C.dim))
  kv('speed', '◇', v(info.speed ? `${info.speed.toFixed(1)} tok/s ` : '—'), ...(info.speedHist.length > 1 ? spark(info.speedHist, Math.min(8, info.speedHist.length), null) : []), v(info.ttft != null ? ` · ${info.ttft.toFixed(2)}s` : '', C.dim))
  if (info.ctx && cfg.ctx) kv('context', '◇', ...bar(info.ctx / cfg.ctx, bw), v(` ${kfmt(info.ctx)}/${kfmt(cfg.ctx)}`))
  else kv('context', '◇', v('—'), v(cfg.ctx ? ` / ${kfmt(cfg.ctx)} tok` : ' tok', C.dim))
  const noTools = caps.has(cfg.model) && !caps.get(cfg.model).includes('tools')
  kv('web', '◇', cfg.web ? (noTools ? v('on · model has no tools', C.gold) : v(`${cfg.web === 'always' ? 'always' : 'on'} · ${ENGINE_NAME[engine]}`, C.teal)) : v('off', C.dim),
    v(cfg.think === null ? '' : ` · think ${cfg.think ? 'on' : 'off'}`, C.dim))
  if (cfg.study) kv('study', '◇', v(trunc(cfg.study, 28), C.teal))
  kv('chats', '◇', v(`${recentChats().length} saved`), v(chat.id ? ` · “${trunc(chat.title, 22)}”` : ' · new chat', C.dim))
  return rows
}

function drawLeft(lw) {
  box(0, 0, lw, H, '† lilith †', '☾')
  const inner = lw - 4
  let y = 1
  const sx = 2 + Math.floor((inner - portraitW()) / 2)
  drawMascot(sx, y)
  y += portraitRows()
  // her speech line, with how long she's been at it while the reply hasn't started
  const text = speech.slice(0, shown) + (gen && gen.phase !== 'answer' && shown >= speech.length ? elapsed(Date.now() - gen.start) : '')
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
  const drift = (Math.sin(t / 18) + 1) / 2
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
  const spare = H - 3 - y - rows.length - 2 // 2 = the swatch row and the gap above it
  const gaps = spare >= 1 + rows.filter(r => r.section).length
  if (spare >= 1) {
    const tags = isHer() ? TAGLINES : CUTE_TAGLINES
    const tag = `« ${tags[Math.floor(Date.now() / 6e5) % tags.length]} »`
    put(2 + Math.max(0, Math.floor((inner - strW(tag)) / 2)), y, trunc(tag, inner), C.dim, null, IT, avail)
    y++
  }
  for (const r of rows) {
    if (y >= H - 3) break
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
      kx = put(kx, y, r.icon + ' ', mix(C.wine, C.rose, (Math.sin(t / 9 + y * 0.7) + 1) / 2), null, 0, avail)
      kx = put(kx, y, r.k, mix(C.rose, C.lav, 0.35), null, B, avail)
      kx = put(kx, y, ' ' + '·'.repeat(Math.max(1, 8 - r.k.length)) + ' ', C.faint, null, 0, avail)
    } else kx = put(kx, y, '  ┊        ', C.faint, null, 0, avail)
    for (const seg of r.v) kx = put(kx, y, trunc(seg.t, Math.max(1, avail - kx)), seg.fg, seg.bg ?? null, 0, avail)
    y++
  }
  // colour swatches as a row of gems: ⟦ ▀▀ ▀▀ … ⟧
  if (y < H - 2) {
    y = Math.max(y + 1, Math.min(H - 3, y + 1))
    // the claude tab: her lavender palette (the same colours her portrait wears there)
    const sw = tabKind() === 'claude' ? [CCT.deep, CCT.accent, CCT.orchid, CCT.soft, CCT.bone, CCT.error, CCT.net, CCT.night]
      : [C.wine, C.rose, C.lav, C.ghost, C.gold, C.teal, C.code, C.blood]
    let gx = put(2 + Math.max(0, Math.floor((inner - (sw.length * 3 + 3)) / 2)), y, '⟦ ', C.wine, null, 0, avail)
    sw.forEach(c => { gx = put(gx, y, '▀▀', c, mix(c, C.bg, 0.45), 0, avail); gx = put(gx, y, ' ', C.ghost, null, 0, avail) })
    put(gx - 1, y, ' ⟧', C.wine, null, 0, avail)
  }
}

function inputLayout(width, inp = input, at = cur) {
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

function drawRight(x0) {
  if (ui) return drawPanel(x0)
  const w = W - x0
  const mi = modelInfo(cfg.model)
  const params = mi ? `${mi.details?.parameter_size || ''} ${mi.details?.quantization_level || ''}`.trim() : ''
  if (tabs.length) { box(x0, 0, w, H, '', params); drawTabs(x0, w, strW(params) + 4) }
  else box(x0, 0, w, H, `☾ ${shortModel(cfg.model) || 'no model'}`, params)
  const inner = w - 4
  const ix = x0 + 2
  // input area
  const lay = inputLayout(inner - 2)
  const shellMode = input[0] === '!'
  const shownRows = Math.min(5, lay.rows.length)
  const firstRow = Math.max(0, Math.min(lay.cr - shownRows + 1, lay.rows.length - shownRows))
  const inputTop = H - 3 - shownRows
  put(x0, inputTop - 1, '╞' + '═'.repeat(w - 2) + '╡', C.wine)
  chips = []
  let chx = ix
  // claude tab: context and plan meters (click = /usage); other tabs: the ctx and temperature pickers
  for (const key of tabKind() === 'claude' ? ['cctx', 'plan'] : ['ctx', 'temperature']) {
    const t = ` ${chipText[key]()} `
    const on = pop?.key === key
    const custom = key === 'temperature' ? cfg.temperature != null : cfg.ctx !== DEFAULTS.ctx
    const meter = key === 'cctx' ? (claudeCtx().max ? claudeCtx().used / claudeCtx().max : null) : key === 'plan' ? planPeak() : undefined
    const fg = meter !== undefined ? levelColor(meter) : custom ? C.rose : C.lav
    put(chx, inputTop - 1, t, on ? C.bg : fg, on ? C.rose : mix(C.bg, meter !== undefined ? fg : C.lav, 0.12), on ? B : 0)
    chips.push({ x0: chx, x1: chx + strW(t), y: inputTop - 1, key })
    chx += strW(t) + 1
  }
  if (input.length > 0 && input[0] !== '/') {
    const words = input.join('').trim().split(/\s+/).filter(Boolean).length
    const files = countFiles(input.join(''))
    const ct = ` ${files ? `+${files} file${files > 1 ? 's' : ''} · ` : ''}${words} word${words === 1 ? '' : 's'} · ~${Math.ceil(input.length / 4)} tok `
    put(x0 + w - 3 - strW(ct), inputTop - 1, ct, files ? C.teal : C.dim, null, 0, x0 + w - 1)
  }
  for (let y = inputTop; y < inputTop + shownRows; y++) for (let x = x0 + 1; x < x0 + w - 1; x++) cell(x, y, ' ', C.ghost, P.inputBg)
  for (let r = 0; r < shownRows; r++) {
    const y = inputTop + r
    // ! shell mode: the prompt turns Claude Code's bash-mode pink
    if (r === 0) put(ix, y, '❯', shellMode ? CCT.bashBorder : gen ? C.faint : C.rose, null, B)
    putCells(ix + 2, y, lay.rows[firstRow + r] || [], ix + inner)
  }
  if (!input.length) put(ix + 2, inputTop, gen ? 'type to queue the next message · esc stops the reply…' : `whisper to ${shortModel(cfg.model) || 'a model'}… (! runs a shell command · @ attaches a file)`, C.faint, null, IT, ix + inner)
  // cursor: a soft rose block that breathes
  const cy = inputTop + lay.cr - firstRow, cxp = ix + 2 + lay.cc
  if (cy >= inputTop && cy < inputTop + shownRows) {
    const i = cy * W + cxp
    const on = Math.floor(t / 6) % 2 === 0 || Date.now() - lastInput < 600
    if (on && cxp < x0 + w - 1) cell(cxp, cy, CH[i] === ' ' ? ' ' : CH[i], C.bg, C.rose)
  }
  // hint line: command suggestions while typing a slash command
  const hy = H - 2
  const typed = input.join('')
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
    hint = gen ? `${q ? `${q} queued · ↑ edits it · ` : 'enter queues a message · '}esc stop · ctrl+t thinking · pgup/pgdn scroll` : 'enter send · ! shell · @ file · ctrl+o chats · ctrl+s settings · ctrl+y copy · ctrl+z undo · /help'
  }
  let hx = ix
  // claude tab: the permission mode, cycled with shift+tab
  if (tabKind() === 'claude' && !(typed.startsWith('/') && !typed.includes(' ')) && !tok) {
    const pm = permName(), glow = t < permFlash
    const label = `⏵⏵ ${pm === 'bypass' ? 'bypass permissions' : pm === 'edits' ? 'accept edits' : pm === 'plan' ? 'plan mode' : 'ask first'}${glow ? ' (shift+tab to cycle)' : ''}`
    // Claude Code's mode colours: bypass = error red, accept edits = purple, plan = teal, ask = permission blue
    const pfg = pm === 'bypass' ? CCT.error : pm === 'edits' ? CCT.autoAccept : pm === 'plan' ? CCT.planMode : CCT.permission
    hx = put(ix, hy, label, glow ? C.bg : pfg, glow ? pfg : null, B, ix + inner)
    hx = put(hx, hy, ' · ', C.faint, null, 0, ix + inner)
  }
  put(hx, hy, trunc(hint, Math.max(1, inner - (hx - ix))), hfg, null, 0, ix + inner)
  if (find) {
    const fl = find.count == null ? ` ⌕ “${trunc(find.term, 16)}” … ` : find.count ? ` ⌕ “${trunc(find.term, 16)}” ${find.pos + 1}/${find.count} · f3 next · esc ` : ` ⌕ “${trunc(find.term, 16)}” not found · esc `
    const fx = x0 + w - 2 - strW(fl)
    for (let x = fx; x < x0 + w - 1; x++) cell(x, hy, ' ', C.ghost, C.bg)
    put(fx, hy, fl, find.count !== 0 ? C.gold : C.blood, null, 0, x0 + w - 1)
  } else if (scroll > 0) put(x0 + w - 3 - 14, hy, ` ↓ ${scroll} lines `, C.gold, null, 0, x0 + w - 1)
  // messages
  const top = 1, bottom = inputTop - 2
  const height = bottom - top + 1
  const all = []
  for (const m of msgs) for (const l of messageLines(m, inner)) all.push(l)
  // queued messages wait under the reply, dimmed, until it's done
  for (const q of queueOf()) for (const l of wrapCells([...toCells('⏵ queued  ', C.gold, B), ...toCells(oneLine(q), C.dim, IT)], inner - 2).slice(0, 2)) all.push({ x: 2, cells: l })
  const maxScroll = Math.max(0, all.length - height)
  scroll = Math.min(scroll, maxScroll)
  const start = Math.max(0, all.length - height - scroll)
  let view = all.slice(start, start + height)
  if (find?.jump) {
    const hits = []
    all.forEach((l, i) => { if (l.cells.map(c => c.ch).join('').toLowerCase().includes(find.term)) hits.push(i) })
    find.count = hits.length
    if (hits.length) {
      // first jump: the newest match; f3 = older, shift+f3 = newer
      find.pos = find.pos < 0 ? hits.length - 1 : (find.pos - find.step + hits.length) % hits.length
      const want = Math.max(0, hits[find.pos] - Math.floor(height / 2))
      scroll = Math.max(0, Math.min(maxScroll, all.length - height - want))
    } else find.pos = -1
    find.jump = false; find.step = 0
    const st = Math.max(0, all.length - height - scroll)
    view = all.slice(st, st + height)
  }
  view.forEach((l, i) => {
    const y = top + i
    const lx = ix + (l.x || 0)
    if (l.lead) putCells(ix, y, l.lead, ix + inner)
    if (l.bg != null) for (let x = lx; x < Math.min(ix + inner, lx + (l.bw ?? inner - (l.x || 0))); x++) cell(x, y, ' ', C.ghost, l.bg)
    putCells(lx, y, l.cells, ix + inner, l.bg)
  })
  if (find) highlight(ix, top, inner, view.length, find.term)
  popAnchor = { ix, inner, inputTop } // the menu is drawn last, over everything
  // welcome card while nothing has been said yet
  if (!msgs.some(m => m.role !== 'note')) {
    const tips = [['?question', 'search the web, then answer'], ['ctrl+pgup', 'previous chat'], ['ctrl+o', 'all your saved chats'], ['ctrl+s', 'settings: model, context…'], ['ctrl+y', 'copy a message'], ['ctrl+p', 'pat her']]
    const cardW = Math.min(inner, 56)
    const cx = ix + Math.floor((inner - cardW) / 2)
    const prev = recentChats().filter(c => c.id !== chat.id).slice(0, Math.max(0, Math.min(4, height - tips.length - 12)))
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
let welcomeRows = {}

// the tab strip, drawn into the top border of the chat box: ✦ claude first, then your local chats, then +
function drawTabs(x0, w, reserve) {
  tabHits = []
  const maxX = x0 + w - 1 - reserve
  const labels = tabs.map((tb, i) => {
    const model = i === tabIdx ? cfg.model : tb.model
    const title = (i === tabIdx ? chat : tb.chat).title
    const name = tb.kind === 'claude' ? `✦ claude ${(model || '').replace(/^claude:/, '')}` : `${i + 1} ${shortModel(model) || 'no model'}`
    const busy = i === tabIdx ? gen : tb.gen // still answering (maybe in the background): a spinner
    return ` ${busy ? '◐◓◑◒'[Math.floor(t / 3) % 4] + ' ' : tb.unread ? '● ' : ''}${name}${title ? ' · ' + title : ''}`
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
    tabHits.push({ x0: x, x1: end, i })
    x = end + 1
  })
  if (tabs.length < MAX_TABS && x + 3 < maxX) { const end = put(x, 0, ' + ', C.dim, mix(C.bg, C.lav, 0.08), 0, maxX); tabHits.push({ x0: x, x1: end, i: -1 }) }
}

// ---------------------------------------------------------------- quick selectors: context window and temperature
// chips on the rule above the input ("ctx 16k ▾  temp 0.7 ▾"): click one, or alt+c / alt+t, to open a small menu
let popAnchor = null
let pop = null // { key, title, items: [{ value, label, hint }], sel, top }
let chips = [] // where the chips are on screen, for clicks: { x0, x1, y, key }
const CTX_MENU = [
  [null, 'model default', 'usually 4k–8k'], [2048, '2k', 'tiny · fastest'], [4096, '4k', 'short chats'], [8192, '8k', 'everyday'],
  [16384, '16k', 'web pages fit · recommended'], [32768, '32k', 'long chats, big files'], [65536, '64k', 'needs lots of VRAM'], [131072, '128k', 'huge · slow on most GPUs'],
]
const TEMP_MENU = [
  [null, 'model default', 'what the model ships with'], [0, '0', 'exact · same answer every time'], [0.2, '0.2', 'precise · code, facts'],
  [0.4, '0.4', 'focused'], [0.6, '0.6', 'balanced'], [0.7, '0.7', 'balanced, a bit livelier'], [0.8, '0.8', 'chatty'],
  [1, '1.0', 'creative'], [1.2, '1.2', 'very creative'], [1.5, '1.5', 'wild'], [2, '2.0', 'chaos · may ramble'],
]
const chipText = {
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
function planPeak() {
  const L = cfg.claudeLimits
  if (!L) return null
  const xs = [limitNow(L.five)?.used, limitNow(L.week)?.used].filter(x => x != null)
  return xs.length ? Math.max(...xs) : null
}
function openPop(key) {
  if (key === 'cctx' || key === 'plan') { command('/usage'); return }
  if (tabKind() === 'claude') { note("context size and temperature don't apply to claude. claude code picks them. /usage shows what it's using.", false); return }
  const menu = key === 'ctx' ? CTX_MENU : TEMP_MENU
  const items = menu.map(([value, label, hint]) => ({ value, label, hint }))
  // a value set some other way (e.g. /ctx 12000) shows at the top so it isn't lost
  if (!items.some(i => i.value === cfg[key])) items.splice(1, 0, { value: cfg[key], label: key === 'ctx' ? tok(cfg[key]) : String(cfg[key]), hint: 'current (custom)' })
  pop = { key, title: key === 'ctx' ? 'context window' : 'temperature', items, sel: Math.max(0, items.findIndex(i => i.value === cfg[key])), top: 0 }
}
function applyPop() {
  const it = pop.items[pop.sel], key = pop.key
  pop = null
  if (cfg[key] === it.value) return
  cfg[key] = it.value; saveCfg()
  if (key === 'ctx') note(`context window: ${it.value ? tok(it.value) + ' tokens' : 'model default'} (applies on the next message; bigger uses more VRAM)`)
  else note(`temperature: ${it.value == null ? 'model default' : it.value} · ${it.hint}`)
  say(sass(['fine, tweaked. happy now? ♱', 'dial turned. try me ✧', "settings changed. don't break me."], 'tweaked~ ✧'))
}
function popKey(k) {
  const n = pop.items.length
  switch (k) {
    case 'up': case 'scrollup': case 'left': pop.sel = (pop.sel - 1 + n) % n; return true
    case 'down': case 'scrolldown': case 'right': pop.sel = (pop.sel + 1) % n; return true
    case 'home': pop.sel = 0; return true
    case 'end': pop.sel = n - 1; return true
    case 'enter': applyPop(); return true
    case 'esc': case 'ctrl-c': pop = null; return true
    case 'ctxpick': case 'temppick': return false // switch menus
  }
  return true // other keys are swallowed while the menu is open
}
// the menu sits above the input box, under its chip
function drawPop(ix, inner, inputTop) {
  const items = pop.items
  const w = Math.min(inner, 4 + Math.max(...items.map(i => strW(i.label) + strW(i.hint) + 5), strW(pop.title) + 6))
  const h = items.length + 2
  const chip = chips.find(c => c.key === pop.key)
  const x = Math.max(ix - 1, Math.min((chip?.x0 ?? ix) - 1, ix + inner - w))
  const y0 = Math.max(1, inputTop - 1 - h)
  const bg = mix(C.bg, C.lav, 0.1)
  put(x, y0, '╭' + '─'.repeat(w - 2) + '╮', C.rose, bg)
  put(x + 2, y0, ` ${pop.title} `, C.rose, bg, B)
  pop.rows = {}
  items.forEach((it, k) => {
    const y = y0 + 1 + k
    if (y >= inputTop - 1) return
    pop.rows[y] = k
    const sel = k === pop.sel, cur = it.value === cfg[pop.key], rb = sel ? HL : bg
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
  pop.box = { x, y0, w, y1: by }
}

// find in chat
let find = null // { term, pos, count, step, jump }
let permFlash = 0 // the permission mode glows for a moment after shift+tab
function highlight(ix, top, inner, rows, term) {
  const hl = mix(C.bg, C.gold, 0.55)
  for (let y = top; y < top + rows; y++) {
    const xs = [], chars = []
    for (let x = ix; x < ix + inner; x++) { const c = CH[y * W + x]; if (c === '') continue; xs.push(x); chars.push(c) }
    const line = chars.join('').toLowerCase()
    // map string offsets back to cells (a character may be more than one UTF-16 unit)
    const offs = []; let o = 0
    for (const c of chars) { offs.push(o); o += c.length }
    for (let at = line.indexOf(term); at >= 0; at = line.indexOf(term, at + 1)) {
      for (let k = 0; k < chars.length; k++) if (offs[k] >= at && offs[k] < at + term.length) { const i = y * W + xs[k]; BG[i] = hl; FG[i] = C.bright }
    }
  }
}
// ---------------------------------------------------------------- startup intro (any key skips it; settings → Startup intro turns it off)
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
let intro = SNAPSHOT ? (process.env.INTRO ? { t0: Date.now() - +process.env.INTRO } : null) : cfg.intro ? { t0: Date.now() } : null
const nz = (x, y, k = 0) => {
  let h = (x * 374761393 + y * 668265263 + k * 1442695041) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
function drawIntro() {
  const ms = Date.now() - intro.t0
  if (ms >= INTRO_MS) { intro = null; fullRedraw = true; return false }
  const fade = Math.max(0, (ms - (INTRO_MS - INTRO_FADE)) / INTRO_FADE)
  const f = Math.floor(ms / 90)
  const dk = c => mix(c, C.bg, fade)
  const lw = LOGO[0].length, lh = LOGO.length
  const ox = Math.floor((W - lw) / 2), oy = Math.max(1, Math.floor((H - lh) / 2) - 3)
  // twinkling dust
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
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
  if (shown) put(Math.floor((W - strW(INTRO_TAG)) / 2), ty, [...INTRO_TAG].slice(0, shown).join(''), dk(C.lav), null, IT)
  if (ms > 1900) { const h = 'press any key'; put(Math.floor((W - h.length) / 2), Math.min(H - 2, ty + 3), h, dk(C.dim), null) }
  return true
}

function render() {
  clearBuf()
  if (intro && drawIntro()) { flush(); return }
  // left panel width: the biggest portrait that leaves room for the chat and the info block
  const infoNeeded = 27 // speech, name, sections and rows, swatches (the portrait gets the rest; extras only show when there's room)
  const maxLeft = Math.floor(W * 0.42)
  if (isHer()) {
    // biggest scale that fits the width and still shows her down to the shoulders; taller windows show more of her
    const maxRows = Math.max(4, H - infoNeeded)
    const scales = [2, 1, 0.75, 0.5, 0.375]
    const fitsW = s => Math.round(HW * s) + 4 <= maxLeft
    // her face runs from her hairline (row ~8) to her chin (row ~46) in her.json
    const s = scales.find(s => fitsW(s) && (maxRows * 2) / s >= 44) ?? 0.375
    const rows = Math.min(Math.ceil(Math.round(HH * s) / 2), maxRows)
    const seen = (rows * 2) / s // source rows on screen
    // short window: crop around her eyes and mouth instead of showing just the top of her head
    const top = seen >= 44 ? 0 : Math.max(0, Math.round((27 - seen / 2) * s / 2) * 2)
    herView = { s, w: Math.round(HW * s), rows, top }
  } else {
    const fits = SPRITES.filter(s => s.w + 4 <= maxLeft && rowsOf(s) + infoNeeded <= H)
    const want = fits.sort((a, b) => b.w - a.w)[0] || SPRITES[SPRITES.length - 1]
    if (want !== sprite) { sprite = want; placeSparkles(sprite) }
  }
  const lw = Math.max(portraitW(), 40) + 4
  drawLeft(lw)
  drawRight(lw)
  if (pop && !ui && popAnchor) drawPop(popAnchor.ix, popAnchor.inner, popAnchor.inputTop)
  flush()
}

// ---------------------------------------------------------------- input
let enterTimer = null
function insert(text) {
  if (ui) { // a paste while a panel is open goes into its text field, if any
    if (ui.edit) for (const ch of text.replace(/\r\n?/g, '\n')) panelKey(ch === '\n' ? 'newline' : 'char', ch)
    return
  }
  const chars = Array.from(text.replace(/\r\n?/g, '\n'))
  snap(chars.length === 1 && chars[0] !== ' ' && chars[0] !== '\n' ? 'type' : '')
  input.splice(cur, 0, ...chars)
  cur += chars.length
}
// messages you send while a reply is still running wait in the tab's queue and go out, in order, when it's done
const queueOf = () => (tabs[tabIdx] ? (tabs[tabIdx].queue ||= []) : (globalThis.soloQueue ||= []))
function sendText(text) {
  if (text.startsWith('?') && text.length > 1) { const q = text.slice(1).trim(); return send(q, { search: q }) }
  return send(text)
}
// esc on a running reply: whatever was queued comes back into the input box instead of being sent
function unqueue() {
  const q = queueOf()
  if (!q.length) return
  snap('')
  const draft = input.join('')
  input = Array.from([...q, ...(draft ? [draft] : [])].join('\n')); cur = input.length
  q.length = 0
}
function submit() {
  const text = input.join('').trim()
  if (!text) return
  input = []; cur = 0; histIdx = -1; undo = []
  if (history[0] !== text) { history.unshift(text); if (history.length > HIST_MAX) history.length = HIST_MAX }
  saveHist()
  if (text.startsWith('!') && text.length > 1) { runShell(text.slice(1).trim()); return }
  if (text.startsWith('/')) { command(text); return }
  if (gen) { queueOf().push(text); return }
  sendText(text)
}
function key(k, ch = '') {
  lastInput = Date.now()
  if (pop && !ui && popKey(k)) return
  if (k.startsWith('tab:') && !ui?.edit) {
    if (ui) ui = null
    const a = k.slice(4)
    if (a === 'new') newTab()
    else if (a.startsWith('close')) closeTab(a.includes(':') ? +a.split(':')[1] : tabIdx)
    else switchTab(+a)
    return
  }
  if (k === 'ctxpick' || k === 'temppick') { const kk = k === 'ctxpick' ? 'ctx' : 'temperature'; if (pop?.key === kk) pop = null; else if (!ui) openPop(kk); return }
  if (PANEL_KEYS[k]) { const kind = PANEL_KEYS[k]; if (ui?.kind === kind && !ui.edit) ui = null; else if (!ui?.edit) openPanel(kind); return }
  if (ui) { panelKey(k, ch); return }
  if (mood === 'sleepy') { setMood('surprised', 1); say(sass(HER.woke, pick(['huh? i\'m awake! ♡', '*yawns* hi~']))) }
  if (!gen && mood === 'calm') { glance = 'right'; glanceUntil = t + 14 }
  const nlBefore = i => (i > 0 ? input.lastIndexOf('\n', i - 1) : -1) // the newline before position i, or -1
  const word = dir => {
    let i = cur
    if (dir < 0) { while (i > 0 && input[i - 1] === ' ') i--; while (i > 0 && input[i - 1] !== ' ') i-- }
    else { while (i < input.length && input[i] === ' ') i++; while (i < input.length && input[i] !== ' ') i++ }
    return i
  }
  switch (k) {
    case 'enter':
      // a paste that arrives as keystrokes would send line by line: wait a beat, and if more text follows, it was a newline
      clearTimeout(enterTimer)
      enterTimer = setTimeout(() => { enterTimer = null; submit() }, 12)
      return
    case 'newline': insert('\n'); return
    case 'backspace': if (cur > 0) { snap('del'); input.splice(cur - 1, 1); cur-- } return
    case 'delete': if (cur < input.length) { snap('del'); input.splice(cur, 1) } return
    case 'ctrl-k': { // delete to the end of the line
      let e = cur
      while (e < input.length && input[e] !== '\n') e++
      if (e === cur && e < input.length) e++ // at a line end: join the next line
      if (e > cur) { snap(''); input.splice(cur, e - cur) }
      return
    }
    case 'undo': { const u = undo.pop(); if (u) { input = u.input; cur = Math.min(u.cur, input.length); undoKind = '' } return }
    case 'shifttab': { // cycle claude's permission mode, like Claude Code
      if (tabKind() !== 'claude') { note('shift+tab cycles the permission mode in the claude tab (alt+1).'); return }
      const order = ['bypass', 'edits', 'plan', 'ask']
      const next = order[(order.indexOf(permName()) + 1) % order.length]
      cfg.claudePerm = PERM_MODES[next]; saveCfg()
      permFlash = t + 25
      return
    }
    case 'left': cur = Math.max(0, cur - 1); return
    case 'right': cur = Math.min(input.length, cur + 1); return
    case 'wordleft': cur = word(-1); return
    case 'wordright': cur = word(1); return
    case 'home': cur = 0; return
    case 'end': cur = input.length; return
    case 'ctrl-w': { const s = word(-1); if (s < cur) { snap(''); input.splice(s, cur - s); cur = s } return }
    case 'ctrl-u': if (input.length) { snap(''); input = []; cur = 0 } return
    case 'up': {
      // a queued message comes back to edit first (like Claude Code), then your history
      const q = queueOf()
      if (!input.length && histIdx < 0 && q.length) { input = Array.from(q.pop()); cur = input.length; return }
      // in a multi-line draft, up/down move between its lines; at the top line it's history
      const lineStart = nlBefore(cur)
      if (input.includes('\n') && lineStart >= 0) { const col = cur - lineStart - 1, prev = nlBefore(lineStart); cur = Math.min(prev + 1 + col, lineStart); return }
      // (a multi-line entry you're browsing doesn't stop you going further back)
      if (history.length && (histIdx >= 0 || !input.includes('\n'))) { snap('hist'); histIdx = Math.min(history.length - 1, histIdx + 1); input = Array.from(history[histIdx]); cur = input.length }
      return
    }
    case 'down': {
      const next = input.indexOf('\n', cur)
      if (input.includes('\n') && next >= 0) { const ls = nlBefore(cur), col = cur - ls - 1, end = input.indexOf('\n', next + 1); cur = Math.min(next + 1 + col, end < 0 ? input.length : end); return }
      if (histIdx >= 0) { histIdx--; input = histIdx >= 0 ? Array.from(history[histIdx]) : []; cur = input.length }
      return
    }
    case 'pgup': scroll += Math.max(3, H - 12); return
    case 'pgdn': scroll = Math.max(0, scroll - Math.max(3, H - 12)); return
    case 'scrollup': scroll += 3; return
    case 'scrolldown': scroll = Math.max(0, scroll - 3); return
    case 'esc': {
      const sh = msgs.findLast(m => m.shell?.running)
      if (gen) { gen.ctrl.abort(); unqueue() }
      else if (sh) sh.shell.kill?.()
      else if (input.length) { snap(''); input = []; cur = 0 }
      else if (find) find = null
      return
    }
    case 'findnext': if (find) { find.step = 1; find.jump = true } return
    case 'findprev': if (find) { find.step = -1; find.jump = true } return
    case 'chattop': scroll = 1e9; return
    case 'chatbottom': scroll = 0; return
    case 'ctrl-c':
      if (gen) { gen.ctrl.abort(); unqueue() }
      else if (msgs.some(m => m.shell?.running)) msgs.findLast(m => m.shell?.running).shell.kill?.()
      else if (input.length) { snap(''); input = []; cur = 0 }
      else quit()
      return
    case 'ctrl-d': if (!input.length && !gen) quit(); return
    case 'ctrl-t': cfg.showThinking = !cfg.showThinking; saveCfg(); return
    case 'ctrl-g': cfg.glasses = !cfg.glasses; saveCfg(); say(isHer() ? pick(HER.glasses) : cfg.glasses ? 'glasses on~ now i can see your prompts ♱' : 'glasses off~ everything is blurry and cute'); return
    case 'ctrl-p': setMood('patted', 30); say(sass(HER.pat, pick(['ehehe~ ♡', 'h-hey! …do it again ♡', '*happy noises*', 'pat pat~ ♡']))); return
    case 'ctrl-l': fullRedraw = true; return
    case 'ctrl-r': if (!gen) command('/retry'); return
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
function onData(buf) {
  // a key during the intro just skips it (ctrl+c still goes through)
  if (intro) { intro = null; fullRedraw = true; if (!buf.includes(3)) { render(); return } }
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
        const tabAt = (b === 0 || b === 1) && m[4] === 'M' && +m[3] === 1 ? tabHits.find(h => +m[2] - 1 >= h.x0 && +m[2] - 1 < h.x1) : null
        if (b === 64) key('scrollup')
        else if (b === 65) key('scrolldown')
        else if (tabAt) key(tabAt.i < 0 ? 'tab:new' : b === 1 ? `tab:close:${tabAt.i}` : `tab:${tabAt.i}`)
        else if (b === 0 && m[4] === 'M' && !ui && (pop || chips.some(c => c.y === +m[3] - 1 && +m[2] - 1 >= c.x0 && +m[2] - 1 < c.x1))) {
          const mx = +m[2] - 1, my = +m[3] - 1
          const chip = chips.find(c => c.y === my && mx >= c.x0 && mx < c.x1)
          if (chip) { if (pop?.key === chip.key) pop = null; else openPop(chip.key) }
          else if (pop.rows?.[my] != null && mx >= pop.box.x && mx < pop.box.x + pop.box.w) { if (pop.sel === pop.rows[my]) applyPop(); else pop.sel = pop.rows[my] }
          else pop = null
        }
        else if (b === 0 && m[4] === 'M' && ui && !ui.edit) panelClick(+m[3] - 1)
        else if (b === 0 && m[4] === 'M' && !ui && !msgs.some(x => x.role !== 'note') && welcomeRows[+m[3] - 1]) { const err = openChat(welcomeRows[+m[3] - 1]); if (err) note(err, true) }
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
      if (rest[1] === 'u' || rest[1] === 'U') { if (!ui) command('/usage'); i += 2; continue }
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
    if (c === '\t') { if (!ui) completeCommand(); i++; continue }
    const ctrl = { 3: 'ctrl-c', 4: 'ctrl-d', 1: 'home', 5: 'end', 23: 'ctrl-w', 21: 'ctrl-u', 20: 'ctrl-t', 7: 'ctrl-g', 16: 'ctrl-p', 12: 'ctrl-l', 18: 'ctrl-r', 2: 'left', 6: 'right', 14: 'down', 15: 'ctrl-o', 19: 'ctrl-s', 25: 'ctrl-y', 11: 'ctrl-k', 26: 'undo', 31: 'undo' }[code]
    if (ctrl) { key(ctrl); i++; continue }
    if (code < 32) { i++; continue }
    const cp = rest.codePointAt(0)
    const ch = String.fromCodePoint(cp)
    lastInput = Date.now()
    if (pop && !ui) pop = null
    if (ui) key('char', ch); else insert(ch)
    i += ch.length
  }
}
// @path completion, like Claude Code: tab finishes the file or folder name after an @ (relative to where lilith runs)
function atToken() {
  const before = input.slice(0, cur).join('')
  const m = /(?:^|\s)@(?:"([^"]*)|([^\s"]*))$/.exec(before)
  if (!m) return null
  const quoted = m[1] != null, raw = quoted ? m[1] : m[2]
  return { quoted, raw, start: cur - Array.from(raw).length - (quoted ? 1 : 0) } // start: just after the @
}
let pathMemo = { key: null, list: [] }
function pathMatches(raw) {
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
  input.splice(tok.start, cur - tok.start, ...rep)
  cur = tok.start + rep.length
}
function completeCommand() {
  const tok = atToken()
  if (tok) { completePath(tok); return }
  const typed = input.join('')
  if (!typed.startsWith('/') || typed.includes(' ')) return
  const m = allCommands().filter(([c]) => c.startsWith(typed.replace(/^\/\//, '/')))
  // one match: complete it; several: complete as far as they agree
  const pre = m.length ? m.map(([c]) => c).reduce((a, b) => { let k = 0; while (k < a.length && a[k] === b[k]) k++; return a.slice(0, k) }) : ''
  const full = m.length === 1 ? m[0][0] + ' ' : pre.length > typed.length ? pre : ''
  if (full) { input = Array.from((typed.startsWith('//') ? '/' : '') + full); cur = input.length }
}
// lilith's commands, plus Claude Code's in the claude tab
function allCommands() {
  if (tabKind() !== 'claude') return COMMANDS
  const own = new Set(COMMANDS.map(([c]) => c))
  return [...COMMANDS, ['/clear', 'fresh claude session (same as /new)'], ...ccCommands().filter(n => !own.has('/' + n) && n !== 'clear' && !n.startsWith('__')).map(n => ['/' + n, 'claude code'])]
}

// ---------------------------------------------------------------- lifecycle
function setMouse() { process.stdout.write(cfg.mouse ? '\x1b[?1000h\x1b[?1006h' : '\x1b[?1000l\x1b[?1006l') }
let quitting = false
function restore() {
  process.stdout.write('\x1b[?1000l\x1b[?1006l\x1b[?2004l\x1b[?7h\x1b[0m\x1b[?25h\x1b[?1049l')
  try { process.stdin.setRawMode?.(false) } catch {}
}
let byeLine = ''
function quit() {
  if (quitting) return
  quitting = true
  if (gen) gen.ctrl.abort()
  for (const tb of tabs) tb.gen?.ctrl.abort()
  for (const m of msgs) m.shell?.kill?.()
  saveTabs() // with the half-typed messages
  saveCfg()
  restore()
  process.stdout.write((byeLine || 'bye~ ♡') + '\n')
  process.exit(0)
}

function snapshot() {
  // plain-text dump of one frame, for checking the layout without a terminal
  W = +(process.env.COLS || 150); H = +(process.env.ROWS || 44)
  const n = W * H
  CH = new Array(n); FG = new Int32Array(n); BG = new Int32Array(n); AT = new Uint8Array(n)
  pCH = new Array(n).fill(null); pFG = new Int32Array(n); pBG = new Int32Array(n); pAT = new Uint8Array(n)
  process.stdout.write = () => true
  if (process.env.OPEN_CHAT) openChat(process.env.OPEN_CHAT)
  if (process.env.PANEL) openPanel(process.env.PANEL)
  render()
  const lines = []
  for (let y = 0; y < H; y++) lines.push(CH.slice(y * W, y * W + W).join(''))
  // FG=word: the colours of the first row containing word (checks syntax colours without a terminal)
  if (process.env.FG) {
    const y = lines.findLastIndex(l => l.includes(process.env.FG))
    if (y >= 0) { const runs = []; for (let x = 0; x < W; x++) { const i = y * W + x, h = FG[i].toString(16).padStart(6, '0'); if (CH[i] && CH[i] !== ' ') { if (runs.at(-1)?.h === h) runs.at(-1).s += CH[i]; else runs.push({ h, s: CH[i] }) } } process.stderr.write('FG ' + runs.map(r => `${r.s}=${r.h}`).join(' ') + '\n') }
  }
  return lines.join('\n')
}

if (SNAPSHOT) {
  await Promise.all([staticInfo(), sampleGpu(), refreshOllama(true), detectEngine()])
  sampleCpu()
  // TABS=n: open n tabs; TAB=n: start on tab n
  if (process.env.TABS) { initTabs(); while (tabs.length < +process.env.TABS && tabs.length < MAX_TABS) newTab(); switchTab(+(process.env.TAB || 1) - 1) }
  const prompt = process.argv[process.argv.indexOf('--snapshot') + 1]
  // BG=n: send in the open tab, switch to tab n while it answers (BACK=1 switches back before the frame)
  if (prompt && !prompt.startsWith('-') && process.env.BG) {
    const p = send(prompt); switchTab(+process.env.BG - 1)
    const mid = { gen: !!gen, open: tabIdx, bgRunning: !!tabs[0].gen }
    await p
    process.stderr.write(`BG-CHECK ${JSON.stringify({ ...mid, unread: !!tabs[0].unread, otherMsgs: msgs.filter(m => m.role !== 'note').length })}\n`)
    if (process.env.BACK) switchTab(0)
  } else for (const pr of [prompt, process.env.PROMPT2].filter(x => x && !x.startsWith('-'))) { // PROMPT2: a second message after the first
    if (pr.startsWith('/')) await command(pr)
    else if (pr.startsWith('!')) await runShell(pr.slice(1).trim())
    else await (pr.startsWith('?') ? send(pr.slice(1), { search: pr.slice(1) }) : send(pr))
  }
  // INPUT=text: what's typed in the input box (cursor at the end); KEYS=a,b: keys pressed after that (tab, shifttab, undo…)
  if (process.env.INPUT) { input = Array.from(process.env.INPUT); cur = input.length }
  for (const k of (process.env.KEYS || '').split(',').filter(Boolean)) k === 'tab' ? completeCommand() : key(k)
  shown = speech.length
  const out = snapshot()
  process.stderr.write(out + '\n')
  process.exit(0)
}

if (!process.stdin.isTTY) { console.error('lilith needs an interactive terminal (try Windows Terminal).'); process.exit(1) }
process.on('uncaughtException', e => { restore(); console.error(e); process.exit(1) })
process.on('SIGINT', () => key('ctrl-c'))
process.stdout.write('\x1b[?1049h\x1b[?25l\x1b[?7l\x1b[?2004h')
if (process.platform === 'win32') process.stdout.write('\x1b]0;lilith\x07')
setMouse()
process.stdin.setRawMode(true)
process.stdin.resume()
process.stdin.on('data', onData)
process.stdout.on('resize', () => { alloc(); render() })
alloc()
placeSparkles(sprite)
migrateOldSession()
initTabs()
staticInfo()
sampleGpu()
refreshOllama(true)
detectEngine()
setInterval(() => { if (engine !== 'searxng') detectEngine() }, 30000) // picks up SearXNG once Docker has started it
setInterval(sampleCpu, 1500)
setInterval(sampleGpu, 2500)
setInterval(() => { if (info.offline) refreshOllama(); else refreshPs() }, 4000)
// half-typed messages are saved with the tabs a few seconds after they change, so they survive closing the window
let draftsSaved = null
function saveDrafts() {
  if (SNAPSHOT || !tabs.length) return
  const d = JSON.stringify(tabs.map((tb, i) => (i === tabIdx ? input : tb.input).join('')))
  if (draftsSaved !== null && d !== draftsSaved) saveTabs()
  draftsSaved = d
}
let queueBusy = false
setInterval(() => {
  t++
  // the next queued message goes out once the reply before it is done
  if (!gen && !ui && !queueBusy && queueOf().length) { queueBusy = true; Promise.resolve(sendText(queueOf().shift())).finally(() => { queueBusy = false }) }
  if (t % 30 === 0) saveDrafts()
  tickMascot()
  if (shown < speech.length) shown++
  render()
}, 90)
