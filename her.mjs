// Her: the pixel-art mascot (her.json, 64x115 cells in 6 colours) and everything that moves on her.
//   - the pink sunburst behind her pulses outward from her head (faster when she's hyped, red when mad)
//   - her star eyes glow, blink, squint and half-close
//   - her mouth moves when the model is talking
//   - mascara tears drip down her cheeks now and then
//   - a sheen slides down her hair, stray pixels twinkle in the rays
//   - she glitches: rows tear sideways and the colours swap, on errors and every so often for fun
import { readFileSync } from 'node:fs'

const DATA = JSON.parse(readFileSync(new URL('./her.json', import.meta.url), 'utf8'))
export const HW = DATA.w, HH = DATA.h
const BASE = DATA.rows.join('')
const PAL = DATA.palette.map(h => parseInt(h.slice(1), 16))
const [NAVY, PINK, PALE, SKY, INDIGO, VIOLET] = [0, 1, 2, 3, 4, 5]
// themes: the same six slots in other colours, plus the animated bits (rays, eyes, tears, blush).
// lavender (the claude tab) was sampled cell by cell from a screenshot of her recoloured in purples.
const THEMES = {
  '': {
    pal: PAL, rayDark: 0x1a0b6e, glint: 0xff4fc0, blush: 0xff5fae,
    ray: { calm: [0x9a005e, 0xff4fc0], worried: [0x8a0018, 0xff2a3c], sleepy: [0x3a1470, 0x6a2aa0] },
    eye: [0xe0058f, 0xffb3e6], eyeMad: [0xd0002a, 0xff4040],
  },
  lavender: {
    pal: [0x111122, 0xaa88ff, 0xeeddee, 0xbb99ff, 0x221155, 0x553399], rayDark: 0x221155, glint: 0xbb88ff, blush: 0xcc88ee,
    ray: { calm: [0x553399, 0xbb88ff], worried: [0x8a0018, 0xff2a3c], sleepy: [0x221155, 0x553399] },
    eye: [0x6644aa, 0xddccff], eyeMad: [0xd0002a, 0xff4040],
  },
}

const mix = (a, b, k) => {
  k = Math.max(0, Math.min(1, k))
  const ch = s => Math.round(((a >> s) & 255) * (1 - k) + ((b >> s) & 255) * k)
  return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}
const rnd = n => Math.floor(Math.random() * n)

// feature boxes, in her.json cell coordinates
const EYES = [{ x0: 19, x1: 28, y0: 24, y1: 28 }, { x0: 36, x1: 46, y0: 25, y1: 29 }]
const MOUTH = { x0: 28, x1: 37, y0: 35, y1: 41 }
const TEARS = [{ x: 23, y0: 28, y1: 32 }, { x: 42, y0: 30, y1: 33 }]
const CHEEKS = [{ x: 27, y: 32 }, { x: 39, y: 32 }]
const HEAD = { x: 32, y: 24 } // where the sunburst comes from
const inBox = (b, x, y) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1
const onFace = (x, y) => ((x - 32) / 14) ** 2 + ((y - 30) / 15) ** 2 < 1

// which background pixels are part of the sunburst (pink rays and the navy between them, outside her hair)
const isRay = new Uint8Array(HW * HH)
{
  // flood the navy/pink background in from the image edge, stopping at hair and body colours
  const seen = isRay, q = []
  const bg = i => BASE[i] === '0' || BASE[i] === '1'
  for (let x = 0; x < HW; x++) for (const y of [0, HH - 1]) { const i = y * HW + x; if (bg(i)) { seen[i] = 1; q.push(i) } }
  for (let y = 0; y < HH; y++) for (const x of [0, HW - 1]) { const i = y * HW + x; if (bg(i) && !seen[i]) { seen[i] = 1; q.push(i) } }
  while (q.length) {
    const i = q.pop(), x = i % HW, y = (i / HW) | 0
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy
      if (nx < 0 || ny < 0 || nx >= HW || ny >= HH) continue
      const j = ny * HW + nx
      if (!seen[j] && bg(j)) { seen[j] = 1; q.push(j) }
    }
  }
}

// ---------------------------------------------------------------- state that lives between frames
let drips = []      // mascara tears on their way down: { x, y, v }
let twinkles = []   // { i, age }
let glitchLeft = 0, glitchRows = new Map(), nextGlitch = 120
export function glitch(frames = 5) { glitchLeft = Math.max(glitchLeft, frames) }

// call once per tick (90 ms)
export function tickHer(t, mood) {
  // tears: more when she's upset, the odd one otherwise
  const sad = mood === 'worried'
  if (Math.random() < (sad ? 0.06 : 0.008)) {
    const tr = TEARS[rnd(TEARS.length)]
    drips.push({ x: tr.x, y: tr.y0, v: 0.25 + Math.random() * 0.2 })
  }
  for (const d of drips) { d.y += d.v; d.v = Math.min(1.2, d.v * 1.07) }
  drips = drips.filter(d => d.y < 70)

  // twinkles in the rays, wild when she's happy
  const rate = mood === 'happy' || mood === 'patted' ? 0.6 : mood === 'sleepy' ? 0 : 0.12
  if (Math.random() < rate) {
    for (let n = 0; n < 40; n++) {
      const i = rnd(HW * Math.round(HH * 0.6))
      if (isRay[i]) { twinkles.push({ i, age: 0 }); break }
    }
  }
  for (const s of twinkles) s.age++
  twinkles = twinkles.filter(s => s.age < 6)

  // glitches: constant when she's mad, a random twitch every 15–40 s otherwise
  if (mood === 'worried' && Math.random() < 0.08) glitch(2 + rnd(3))
  if (t >= nextGlitch) { if (mood !== 'sleepy') glitch(3 + rnd(3)); nextGlitch = t + 170 + rnd(280) }
  if (glitchLeft > 0) {
    glitchLeft--
    glitchRows = new Map()
    const bands = 2 + rnd(4)
    for (let b = 0; b < bands; b++) {
      const y = rnd(HH), h = 1 + rnd(5), dx = (rnd(2) ? 1 : -1) * (1 + rnd(4))
      for (let k = 0; k < h; k++) glitchRows.set(y + k, dx)
    }
  } else glitchRows = new Map()
}

// one frame at native size: an array of 0xRRGGBB, HW*HH long.
// face = { eyes: open|half|closed|squint, mouth: rest|closed|open|wide, mood }
export function herFrame(t, face) {
  const { eyes, mouth, mood } = face
  const TH = THEMES[face.theme] || THEMES['']
  const PAL = TH.pal // shadows the default palette for this frame
  const px = Array.from(BASE, c => +c)
  const at = (x, y) => y * HW + x

  // eyes: the pink is her iris; drop it to close them, darken it to half-close
  for (const b of EYES)
    for (let y = b.y0; y <= b.y1; y++)
      for (let x = b.x0; x <= b.x1; x++) {
        const i = at(x, y)
        if (px[i] !== PINK) continue
        if (eyes === 'closed') px[i] = PALE
        else if (eyes === 'squint') px[i] = y === b.y0 + 1 ? NAVY : PALE
        else if (eyes === 'half' && y <= b.y0 + 2) px[i] = VIOLET
      }

  // mouth: the navy inside her lips is the opening
  if (mouth === 'closed') {
    for (let y = MOUTH.y0; y <= 37; y++) for (let x = MOUTH.x0; x <= MOUTH.x1; x++) if (px[at(x, y)] === NAVY) px[at(x, y)] = VIOLET
    px[at(31, 36)] = NAVY; px[at(32, 36)] = NAVY; px[at(33, 36)] = NAVY; px[at(34, 36)] = NAVY
  } else if (mouth === 'wide') {
    for (let x = 30; x <= 34; x++) px[at(x, 38)] = NAVY
    for (let x = 31; x <= 33; x++) px[at(x, 39)] = NAVY
    px[at(31, 38)] = PINK; px[at(32, 38)] = PINK // a flash of tongue
  }

  // colours
  const [pinkLo, pinkHi] = TH.ray[mood === 'worried' || mood === 'sleepy' ? mood : 'calm']
  const speed = mood === 'happy' || mood === 'patted' ? 0.9 : mood === 'worried' ? 1.2 : mood === 'sleepy' ? 0.12 : 0.35
  const eyeGlow = (Math.sin(t / (mood === 'worried' ? 2 : 5)) + 1) / 2
  const eyeColor = mood === 'worried' ? mix(...TH.eyeMad, eyeGlow) : mix(...TH.eye, eyeGlow * 0.7)
  const sheenY = (t * 0.9) % (HH + 40) - 20 // a light band sliding down her hair
  const out = new Array(HW * HH)
  for (let y = 0; y < HH; y++)
    for (let x = 0; x < HW; x++) {
      const i = at(x, y), p = px[i]
      let c = PAL[p]
      if (isRay[i]) {
        const r = Math.hypot(x - HEAD.x, (y - HEAD.y) * 0.9)
        const wave = (Math.sin(t * speed - r * 0.32) + 1) / 2
        if (p === PINK) c = mix(pinkLo, pinkHi, 0.35 + wave * 0.65)
        else c = mix(PAL[NAVY], TH.rayDark, wave * 0.5)
        if (mood === 'sleepy' && p === PINK) c = mix(c, PAL[NAVY], 0.4)
      } else if (p === PINK && EYES.some(b => inBox(b, x, y))) c = eyeColor
      else if ((p === SKY || p === PALE) && !onFace(x, y)) {
        const k = 1 - Math.abs(y - sheenY - (x - 32) * 0.15) / 3
        if (k > 0) c = mix(c, 0xffffff, k * (p === SKY ? 0.45 : 0.3))
      }
      out[i] = c
    }

  // blush when patted
  if (mood === 'patted')
    for (const ch of CHEEKS)
      for (let dy = 0; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const i = at(ch.x + dx, ch.y + dy)
        if (px[i] === PALE) out[i] = mix(out[i], TH.blush, 0.5 - Math.abs(dx) * 0.15)
      }

  // tears: a dark drop with a pink glint, leaving a wet trail
  for (const d of drips) {
    const y = Math.floor(d.y)
    for (let k = 0; k < 3; k++) {
      const yy = y - k
      if (yy < 0 || yy >= HH) continue
      const i = at(d.x, yy)
      out[i] = k === 0 ? mix(PAL[NAVY], TH.glint, 0.35) : mix(out[i], PAL[NAVY], 0.6 - k * 0.2)
    }
  }

  for (const s of twinkles) {
    const k = 1 - Math.abs(s.age - 2) / 3
    out[s.i] = mix(out[s.i], 0xffffff, k)
  }

  // glitch: tear rows sideways and swap pink for cyan on them
  if (glitchRows.size) {
    for (const [y, dx] of glitchRows) {
      if (y >= HH) continue
      const row = out.slice(y * HW, (y + 1) * HW)
      for (let x = 0; x < HW; x++) {
        let c = row[(x - dx + HW) % HW]
        if (Math.random() < 0.5) c = ((c & 0xff) << 16) | (c & 0x00ff00) | ((c >> 16) & 0xff) // red <-> blue
        out[y * HW + x] = c
      }
    }
  }
  return out
}

// resample a frame to w x h (area average when shrinking, nearest when growing)
export function scaleFrame(frame, s) {
  if (s === 1) return { w: HW, h: HH, px: frame }
  const w = Math.round(HW * s), h = Math.round(HH * s)
  const out = new Array(w * h)
  if (s > 1) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = frame[Math.floor(y / s) * HW + Math.floor(x / s)]
    return { w, h, px: out }
  }
  // pixel art shrinks badly by averaging (stripes turn to mush), so each output pixel takes the
  // colour that covers most of its box, counting near-identical colours together
  const f = 1 / s
  const near = (a, b) => Math.abs((a >> 16) - (b >> 16)) + Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)) + Math.abs((a & 255) - (b & 255)) < 90
  const cs = [], ws = []
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      cs.length = 0; ws.length = 0
      const fy0 = y * f, fy1 = (y + 1) * f, fx0 = x * f, fx1 = (x + 1) * f
      for (let sy = Math.floor(fy0); sy < Math.min(HH, Math.ceil(fy1)); sy++)
        for (let sx = Math.floor(fx0); sx < Math.min(HW, Math.ceil(fx1)); sx++) {
          const cover = (Math.min(sy + 1, fy1) - Math.max(sy, fy0)) * (Math.min(sx + 1, fx1) - Math.max(sx, fx0))
          cs.push(frame[sy * HW + sx]); ws.push(cover)
        }
      let best = cs[0], bestW = -1
      for (let i = 0; i < cs.length; i++) {
        let sw = 0
        for (let j = 0; j < cs.length; j++) if (near(cs[i], cs[j])) sw += ws[j]
        if (sw > bestW + 1e-9 || (Math.abs(sw - bestW) < 1e-9 && ws[i] > 0.5)) { bestW = sw; best = cs[i] }
      }
      out[y * w + x] = best
    }
  return { w, h, px: out }
}
