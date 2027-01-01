// mascot
import { herFrame, tickHer, glitch as herGlitch, scaleFrame, HW, HH } from '../her.mjs'
import { quip, slowMarks } from '../quips.mjs'
import { vars, C, PALETTE, SPRITES, TONE, TONE_DIM, cell, cfg, mix, tabKind } from './index.mjs'

const UPPER = '▀', LOWER = '▄', FULL = '█'
const SPARKLE_CHARS = ['·', '✧', '✦', '✧']
const SPARKLE_COLORS = [0xc9b6ff, 0xff8fb8, 0xe8e4f0, 0xfff0b3]
vars.sprite = SPRITES.find(s => s.w === 60) ?? SPRITES[0]
vars.t = 0; let blinkAt = 30, blinkLeft = 0; vars.glance = undefined; vars.glanceUntil = 0
export let mood = 'calm', moodUntil = 0; vars.lastTokTick = -99
let sparkles = [], spots = { near: [], far: [] }
export const rowsOf = s => Math.ceil(s.h / 2) + 1 // one spare row for the idle bob
export const pick = xs => xs[Math.floor(Math.random() * xs.length)]
// the mascot: 'her' (her.mjs, the default) or 'classic' (the original pixel mascot)
export const isHer = () => cfg.mascot !== 'classic'
export const sass = (herLines, classic) => isHer() ? pick(herLines) : classic
// a line about the question this reply answers, in her voice or the gentle one; '' when there's nothing to say about it
export const about = (g, ev, extra) => quip(ev, { text: g?.question, images: g?.images, soft: !isHer(), ...extra })
vars.herView = { s: 1, w: HW, rows: Math.ceil(HH / 2), top: 0 }
export const portraitW = () => isHer() ? vars.herView.w : vars.sprite.w
export const portraitRows = () => isHer() ? vars.herView.rows : rowsOf(vars.sprite)

function face() {
  let eyes = 'open', mouth = 'neutral'
  switch (mood) {
    case 'happy': case 'patted': eyes = 'happy'; mouth = 'smile'; break
    case 'worried': eyes = 'half'; mouth = 'o'; break
    case 'focused': eyes = 'right'; break // she sits on the left: look at the chat
    case 'thinking': eyes = Math.floor(vars.t / 16) % 3 === 0 ? 'left' : 'half'; break
    case 'sleepy': eyes = Math.sin(vars.t / 14) > 0.3 ? 'closed' : 'half'; break
  }
  if (vars.glance && vars.t < vars.glanceUntil && mood === 'calm') eyes = vars.glance
  if (blinkLeft > 0 && eyes !== 'happy') eyes = blinkLeft === 2 ? 'half' : 'closed'
  const rest = mood === 'happy' || mood === 'patted' ? 'smile' : 'neutral'
  const talking = vars.gen && vars.gen.phase === 'answer' && vars.t - vars.lastTokTick < 5
  if (talking) mouth = Math.floor(vars.t / 2) % 2 === 0 ? 'talk' : rest
  return { eyes, mouth }
}

function pixels() {
  const s = vars.sprite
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
    const d = Math.round(amp * k * Math.sin(vars.t / 8 - y / 7))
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
  const cycle = vars.t % 150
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

export function placeSparkles(s) {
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
    case 'thinking': case 'focused': eyes = Math.floor(vars.t / 20) % 2 ? 'half' : 'open'; break
    case 'sleepy': eyes = 'closed'; mouth = 'closed'; break
  }
  if (blinkLeft > 0 && eyes !== 'squint') eyes = blinkLeft === 2 ? 'half' : 'closed'
  const talking = vars.gen && vars.gen.phase === 'answer' && vars.t - vars.lastTokTick < 5
  if (talking) mouth = ['open', 'wide', 'closed', 'open'][Math.floor(vars.t / 2) % 4]
  // in the claude tab she wears her lavender palette
  return { eyes, mouth, mood, theme: tabKind() === 'claude' ? 'lavender' : '' }
}
function drawHer(ox, oy) {
  const { w, h, px } = scaleFrame(herFrame(vars.t, herFace()), vars.herView.s)
  const y0 = vars.herView.top || 0
  for (let r = 0; r < vars.herView.rows && y0 + r * 2 < h; r++)
    for (let x = 0; x < w; x++) {
      const yy = y0 + r * 2
      const top = px[yy * w + x], bot = yy + 1 < h ? px[(yy + 1) * w + x] : undefined
      if (bot === undefined) cell(ox + x, oy + r, UPPER, top, C.bg)
      else if (top === bot) cell(ox + x, oy + r, FULL, top, C.bg)
      else cell(ox + x, oy + r, UPPER, top, bot)
    }
}

export function drawMascot(ox, oy) {
  if (isHer()) return drawHer(ox, oy)
  const s = vars.sprite
  const rows = rowsOf(s)
  const px = pixels()
  const bob = mood === 'patted' ? (vars.t % 6 < 3 ? 1 : 0) : mood === 'sleepy' ? 1 : Math.sin(vars.t / 9) > 0 ? 0 : 1
  const beat = (Math.sin(vars.t / (mood === 'happy' || mood === 'patted' ? 1.5 : 3)) + 1) / 2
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
    const k = (vars.t + sp.phase) % cycle
    if (k >= 8) continue
    const i = (oy + sp.y) * vars.W + ox + sp.x
    if (vars.CH[i] !== ' ') continue
    cell(ox + sp.x, oy + sp.y, SPARKLE_CHARS[Math.floor(k / 2) % 4], sp.color, C.bg)
  }
}

export function tickMascot() {
  // a long think: she grumbles about it at 12s, 30s, a minute, then every minute
  if (vars.gen && vars.gen.phase !== 'answer') {
    const secs = (Date.now() - vars.gen.start) / 1000, mark = slowMarks(secs)
    if (mark > (vars.gen.slow || 0)) { vars.gen.slow = mark; const l = about(vars.gen, 'slow', { secs }); if (l) say(l) }
  }
  if (isHer()) {
    tickHer(vars.t, mood)
    if (!vars.gen && mood === 'calm' && vars.t - lastSayT > 450 && Date.now() - vars.lastInput > 20_000 && Math.random() < 0.004) say(pick(HER.idle))
  }
  if (blinkLeft > 0) {
    blinkLeft--
    if (blinkLeft === 0) blinkAt = vars.t + 25 + Math.floor(Math.random() * 45)
  } else if (vars.t >= blinkAt) {
    blinkLeft = 3
    if (Math.random() < 0.2) blinkAt = vars.t + 5
  }
  if (vars.t >= moodUntil) {
    if (vars.gen) mood = vars.gen.phase === 'wait' || vars.gen.phase === 'tool' ? 'focused' : vars.gen.phase === 'think' ? 'thinking' : 'calm'
    else if (Date.now() - vars.lastInput > 180_000) {
      if (mood !== 'sleepy') say(sass(HER.sleepy, pick(['zzz… ☾', '*dozes off*', 'wake me when you need me~'])))
      mood = 'sleepy'
    } else mood = 'calm'
  }
  if (mood === 'calm' && !vars.gen && vars.t >= vars.glanceUntil && Math.random() < 0.006) {
    vars.glance = pick(['left', 'right'])
    vars.glanceUntil = vars.t + 12 + Math.floor(Math.random() * 20)
  }
  if (sparkles.length && Math.random() < 0.08) {
    const sp = pick(sparkles)
    const list = spots.near.length && (Math.random() < 0.75 || !spots.far.length) ? spots.near : spots.far
    if (list.length) [sp.x, sp.y] = pick(list)
  }
}
export function setMood(m, ticks) {
  mood = m; moodUntil = vars.t + ticks
  if (m === 'worried') herGlitch(8) // she glitches out when things break
  else if (m === 'surprised') herGlitch(4)
}

// her little status line under the portrait, typed out a letter at a time
export let speech = ''; vars.shown = 0; let lastSayT = 0
export function say(text) { speech = text; vars.shown = 0; lastSayT = vars.t }

// her lines: edgy, sassy, funny, and she swears
export const HER = {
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
export const studyPrompt = topic => `The user is studying ${topic}. Act as their tutor: teach one idea at a time, in small steps, with a concrete example for each. Don't just hand over answers to practice problems: give a hint and let them try first. When they get something wrong, say so plainly, explain why, and let them try again. End most replies with one short question that checks they understood. Keep explanations accurate; if you aren't sure of something, say so.`
// with /sass on, the model answers in her voice too
export const HER_PERSONA = "Your name is Lilith. Answer as Lilith, the mascot of this chat app: an edgy, sassy, funny goth girl with a foul mouth. Be blunt, teasing and sarcastic, and swear casually. Keep the attitude short and still give a correct, complete, genuinely useful answer: the help comes first. Roast the user's choices, never who they are."
