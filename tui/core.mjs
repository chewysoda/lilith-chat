import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

export const HERE = dirname(dirname(fileURLToPath(import.meta.url)))
export const { PALETTE, TONE, TONE_DIM, SPRITES } = JSON.parse(readFileSync(join(HERE, 'sprites.json'), 'utf8'))
const CFG_FILE = join(HERE, 'config.json')
export const SNAPSHOT = process.argv.includes('--snapshot') // render one frame as plain text and exit (for testing)

function ollamaBase() {
  let h = process.env.OLLAMA_HOST || '127.0.0.1:11434'
  if (!/^https?:\/\//.test(h)) h = 'http://' + h
  const u = new URL(h)
  if (u.hostname === '0.0.0.0') u.hostname = '127.0.0.1'
  if (!u.port) u.port = '11434'
  return u.origin
}
export const OLLAMA = ollamaBase()

// ---- config
export const cfg = { model: '', system: '', think: null, showThinking: false, glasses: true, mouse: true, web: true, ctx: 16384, searxng: '', glass: true, mascot: 'her', sass: false, cursive: false,
  temperature: null, top_p: null, top_k: null, repeat_penalty: null, num_predict: null, keep_alive: null, memory: 0, resumeOnStart: false, lastChat: '', ding: true, intro: true, study: '' }
export const DEFAULTS = { ...cfg }
try { Object.assign(cfg, JSON.parse(readFileSync(CFG_FILE, 'utf8'))) } catch {}
export const saveCfg = () => { if (SNAPSHOT) return; try { writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2)) } catch {} } // test renders never touch config.json

// ---- colors: goth (near-black, crimson, blood rose, bone, violet, her ice cyan)
export const C = {
  bg: 0x08060b, wine: 0x6e1233, rose: 0xe8336f, lav: 0xa58bdc, ghost: 0xe9e1ee, bright: 0xfff7fa,
  dim: 0x7d6e89, faint: 0x34283f, gold: 0xb8995c, teal: 0x7fd6e8, blood: 0xff1f4b, code: 0xc8b6ff, codebg: 0x110b16,
}
export const B = 1, DIM = 2, IT = 4
export const mix = (a, b, k) => {
  const ch = s => Math.round(((a >> s) & 255) * (1 - k) + ((b >> s) & 255) * k)
  return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}

// ---- character width
const WIDE_EMOJI = new Set([0x231a, 0x231b, 0x23f0, 0x23f3, 0x25fd, 0x25fe, 0x2614, 0x2615, 0x267f, 0x2693, 0x26a1, 0x26aa, 0x26ab, 0x26bd, 0x26be, 0x26c4, 0x26c5, 0x26ce, 0x26d4, 0x26ea, 0x26f2, 0x26f3, 0x26f5, 0x26fa, 0x26fd, 0x2705, 0x270a, 0x270b, 0x2728, 0x274c, 0x274e, 0x2757, 0x27b0, 0x27bf, 0x2b1b, 0x2b1c, 0x2b50, 0x2b55])
export function cw(cp) {
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0
  if ((cp >= 0x300 && cp <= 0x36f) || cp === 0x200b || cp === 0x200c || cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f)) return 0
  if (WIDE_EMOJI.has(cp) || (cp >= 0x23e9 && cp <= 0x23ec) || (cp >= 0x2648 && cp <= 0x2653) || (cp >= 0x2753 && cp <= 0x2755) || (cp >= 0x2795 && cp <= 0x2797)) return 2
  if ((cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) || (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f000 && cp <= 0x1faff) || (cp >= 0x20000 && cp <= 0x3fffd)) return 2
  return 1
}
export const strW = s => { let w = 0; for (const ch of s) w += cw(ch.codePointAt(0)); return w }
export function trunc(s, w) {
  if (strW(s) <= w) return s
  let out = '', n = 0
  for (const ch of s) { const k = cw(ch.codePointAt(0)); if (n + k > w - 1) break; out += ch; n += k }
  return out + '…'
}
