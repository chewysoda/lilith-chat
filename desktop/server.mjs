#!/usr/bin/env node
// lilith desktop: the chat as its own app window. A small local server (no npm packages) serves the UI in
// desktop/public and talks to Ollama, llama.cpp and Claude Code the same way the terminal app does.
//   node desktop/server.mjs          start it, then open http://127.0.0.1:7477
//   node desktop/server.mjs --open   start it and open it in a browser's app mode (Edge --app); it quits when the window closes
// The standalone app (desktop/electron/main.mjs) imports this file and calls start(): the server then runs inside
// the app's own process and the app draws the window itself.
import http from 'node:http'
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, existsSync, readdirSync, unlinkSync, rmSync, statSync, createReadStream } from 'node:fs'
import { join, dirname, extname, basename, resolve, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import os from 'node:os'
import { randomBytes } from 'node:crypto'
import { TOOL_NAMES, webTools, runWebTool, webPrompt, sitesNote, detectEngine, engineName, configure as configureWeb, privateHost, UA, webSearch, imageSearch, fetchPage, WEB_DEFAULTS, LIBRARY_CHARS } from './web.mjs'
import { fetchPublic } from '../webcore.mjs'
import { createLibrary } from './library.mjs'
import { checkSettings } from './settings-check.mjs'
import { remoteConfig, applyRemote, setRemote, remoteRunning, addresses, pairLink, REMOTE_PORT } from './remote.mjs'
import { jargon, stopJargon } from './jargon.mjs'
import { checkRoot, codeSystem, codeTools, CODE_TOOL_NAMES, runCodeTool, recentMessages, compactConvo, addHistory, summarize, projectInfo, writeNotes, clearHistory, pickFolder } from './code.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = dirname(HERE) // the terminal app's folder: her.mjs, her.json, config.json, llama.json, lilith.ico
const PUB = join(HERE, 'public')
const DATA = process.env.LILITH_DATA || join(HERE, 'data') // LILITH_DATA: another folder, e.g. for tests
const CHATS = join(DATA, 'chats'), IMAGES = join(DATA, 'images')
for (const d of [DATA, CHATS, IMAGES]) mkdirSync(d, { recursive: true })
const PORT = +(process.env.LILITH_PORT || 7477)
const HOST = '127.0.0.1'
const ORIGIN = `http://${HOST}:${PORT}`
const OPEN = process.argv.includes('--open')
const DIRECT = !!process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase() // run with node, not imported

// ---------------------------------------------------------------- settings
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return d } }
const term = readJson(join(ROOT, 'config.json'), {}) // the terminal app's settings: first-run defaults
const SET_FILE = join(DATA, 'settings.json')
const settings = {
  model: term.chatModel || (term.model && !term.model.startsWith('claude:') ? term.model : '') || '',
  web: term.web === 'always' ? 'auto' : term.web === false ? 'off' : 'auto', // off | auto | always
  think: null, showThinking: false, sass: term.sass ?? true, system: '', ctx: term.ctx || 16384, temperature: null,
  study: { topic: term.study || '', style: 'tutor' }, pomodoro: { work: 25, rest: 5 },
  code: { on: false, root: '', run: false, recent: [] }, // code mode: the project folder, and whether it may run commands
  ...readJson(SET_FILE, {}),
}
settings.webcfg = { ...WEB_DEFAULTS, ...(settings.webcfg || {}) } // search depth, freshness, your sites, blocked sites, library, embeddings
const saveSettings = () => writeFileSync(SET_FILE, JSON.stringify(settings, null, 2))

// ---------------------------------------------------------------- models
function ollamaBase() {
  let h = process.env.OLLAMA_HOST || '127.0.0.1:11434'
  if (!/^https?:\/\//.test(h)) h = 'http://' + h
  const u = new URL(h)
  if (u.hostname === '0.0.0.0') u.hostname = '127.0.0.1'
  if (!u.port) u.port = '11434'
  return u.origin
}
const OLLAMA = ollamaBase()
const KEEP = '30m' // how long Ollama keeps the chat model loaded after its last use
async function api(path, body, signal) {
  if (llamaProc && body?.model && /^\/api\/(chat|generate)$/.test(path) && body.keep_alive !== 0) stopLlama() // one GPU: make room
  const res = await fetch(OLLAMA + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(/^\/api\/(chat|generate)$/.test(path) ? { keep_alive: KEEP, ...body } : body), signal } : { signal })
  if (!res.ok) throw new Error(await errorText(res))
  return res.json()
}
async function errorText(res) {
  const txt = await res.text().catch(() => '')
  try { const j = JSON.parse(txt); return typeof j.error === 'string' ? j.error : j.error?.message || txt } catch { return txt || `HTTP ${res.status}` }
}
const isClaude = n => typeof n === 'string' && n.startsWith('claude:')
const isLlama = n => typeof n === 'string' && n.startsWith('llama:')
const CLAUDE_BIN = (() => { const p = join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude'); return existsSync(p) ? p : 'claude' })()
const LLAMA = { server: '', port: 8091, args: [], models: [], ...(term.llama || {}), ...readJson(join(ROOT, 'llama.json'), {}) }
const LLAMA_URL = `http://127.0.0.1:${LLAMA.port}`
const caps = new Map()
async function modelCaps(name) {
  if (isClaude(name)) return ['completion', 'tools', 'vision', 'thinking']
  if (isLlama(name)) return ['completion', 'tools', 'thinking']
  if (!caps.has(name)) { try { caps.set(name, (await api('/api/show', { model: name })).capabilities || []) } catch { return [] } }
  return caps.get(name)
}

// ---------------------------------------------------------------- embeddings: ranking passages by meaning
// Used when an Ollama embedding model is installed (ollama pull nomic-embed-text, or embeddinggemma, bge-m3,
// mxbai-embed-large…) and settings allow it. Without one, ranking is word-based only, which still works.
const EMBED_PREF = ['nomic-embed-text', 'embeddinggemma', 'bge-m3', 'mxbai-embed-large', 'snowflake-arctic-embed', 'granite-embedding', 'all-minilm']
let embedPick = { name: null, at: 0 }
async function embedModel() {
  if (settings.webcfg.embed === 'off') return null
  if (Date.now() - embedPick.at < 60000) return embedPick.name
  embedPick.at = Date.now()
  try {
    const names = ((await api('/api/tags')).models || []).map(m => m.name)
    const emb = []
    for (const n of names) if (/embed|bge|minilm|e5-|gte-/i.test(n) || (await modelCaps(n)).includes('embedding')) emb.push(n)
    const rank = n => { const i = EMBED_PREF.findIndex(p => n.startsWith(p)); return i < 0 ? 99 : i }
    embedPick.name = emb.sort((a, b) => rank(a) - rank(b))[0] || null
  } catch { embedPick.name = null }
  return embedPick.name
}
// nomic-style models want their task named in front of the text
const embedPrefix = (model, kind) => /nomic/.test(model) ? (kind === 'query' ? 'search_query: ' : 'search_document: ') : ''
async function embed(texts, kind = 'doc') {
  const model = await embedModel()
  if (!model || !texts.length) return null
  const out = []
  try {
    for (let i = 0; i < texts.length; i += 64) {
      const input = texts.slice(i, i + 64).map(t => embedPrefix(model, kind) + String(t).slice(0, 4000))
      const r = await api('/api/embed', { model, input, truncate: true, keep_alive: '10m' }, AbortSignal.timeout(60000))
      if (!r.embeddings?.length) return null
      out.push(...r.embeddings)
    }
  } catch { embedPick.at = 0; return null } // try finding a model again next time
  return out
}
const library = createLibrary(DATA, { embed, embedModel })
// blocked sites as the user typed them ("pinterest.com, https://www.quora.com/") -> ["pinterest.com", "quora.com"]
const cleanSites = v => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[\s,;]+/)).map(s => String(s).trim().toLowerCase()
  .replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, m => m.startsWith('/') ? m.replace(/[?#].*$/, '').replace(/\/+$/, '') : ''))
  .filter(s => /^[\w-]+(\.[\w-]+)+(\/|$)/.test(s)))]
// searxng only at startup: detectEngine fills in the address it finds, and a settings save mustn't wipe it
const configureAll = () => configureWeb({ ctx: settings.ctx, web: settings.webcfg, embed, library })
configureWeb({ searxng: term.searxng || '' }); configureAll()

let ollamaUp = false, ollamaLaunched = false
async function listModels() {
  const out = []
  try {
    const tags = await api('/api/tags')
    ollamaUp = true
    const ms = (tags.models || []).sort((a, b) => a.name.localeCompare(b.name))
    const cs = await Promise.all(ms.map(m => modelCaps(m.name)))
    ms.forEach((m, i) => cs[i].includes('embedding') && !cs[i].includes('completion') ? null : out.push({ name: m.name, kind: 'ollama', params: m.details?.parameter_size || '', quant: m.details?.quantization_level || '', family: m.details?.family || '', size: m.size, caps: cs[i] }))
  } catch { ollamaUp = false; startOllama() }
  for (const m of LLAMA.models || []) if (m?.name && m.path) out.push({ name: `llama:${m.name}`, kind: 'llama', params: m.params || '', quant: m.quant || 'gguf', caps: ['completion', 'tools', 'thinking'] })
  for (const m of ['opus', 'sonnet', 'haiku']) out.push({ name: `claude:${m}`, kind: 'claude', params: 'cloud', quant: 'claude code', caps: ['completion', 'tools', 'vision', 'thinking'] })
  return out
}
function startOllama() {
  if (ollamaLaunched || !/^(127\.0\.0\.1|localhost)$/.test(new URL(OLLAMA).hostname)) return
  ollamaLaunched = true
  const dir = join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama')
  for (const [cmd, args] of [[join(dir, 'ollama app.exe'), []], [join(dir, 'ollama.exe'), ['serve']], ['ollama', ['serve']]]) {
    if (cmd.includes(dir) && !existsSync(cmd)) continue
    try { const c = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }); c.on('error', () => {}); c.unref(); return } catch {}
  }
}

// llama-server for GGUF models Ollama can't load (same config as the terminal app's llama.json)
let llamaProc = null
function stopLlama() { if (llamaProc) { try { llamaProc.child.kill() } catch {} llamaProc = null } }
process.on('exit', stopLlama)
// llama-server keeps its model in VRAM; left running it starves Ollama (every Ollama model crawls or fails to load).
// Like Ollama's own keep-alive: let it go after 5 idle minutes, never while it's answering.
const LLAMA_IDLE = 5 * 60 * 1000
setInterval(async () => {
  const p = llamaProc
  if (!p?.ready || Date.now() - (p.used || 0) < LLAMA_IDLE) return
  try { const slots = await (await fetch(LLAMA_URL + '/slots', { signal: AbortSignal.timeout(2000) })).json(); if (slots.some?.(x => x.is_processing)) { p.used = Date.now(); return } } catch {}
  if (llamaProc === p) stopLlama()
}, 60000).unref()
async function ensureLlama(name, signal) {
  const m = (LLAMA.models || []).find(x => `llama:${x.name}` === name)
  if (!m) throw new Error(`${name} isn't in llama.json`)
  const ctx = settings.ctx || 8192
  if (!(llamaProc && llamaProc.name === name && llamaProc.ctx === ctx && llamaProc.child.exitCode === null)) {
    stopLlama()
    if (!LLAMA.server || !existsSync(LLAMA.server)) throw new Error(`llama-server not found at ${LLAMA.server || '(llama.json "server" is empty)'}`)
    try { for (const p of (await api('/api/ps')).models || []) await api('/api/generate', { model: p.name, keep_alive: 0 }).catch(() => {}) } catch {}
    const args = ['-m', m.path, '--host', '127.0.0.1', '--port', String(LLAMA.port), '-c', String(ctx), '-ngl', '99', '--jinja', ...(LLAMA.args || []), ...(m.args || [])]
    const child = spawn(LLAMA.server, args, { cwd: dirname(LLAMA.server), stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
    let tail = ''
    child.stderr.on('data', d => { tail = (tail + d).slice(-2000) })
    child.on('error', e => { tail += '\n' + e.message })
    llamaProc = { child, name, ctx, ready: false, tail: () => tail }
  }
  const p = llamaProc
  p.used = Date.now()
  if (p.ready) return
  for (let i = 0; i < 600; i++) {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
    if (p.child.exitCode !== null) { llamaProc = null; throw new Error(`llama-server quit while loading: ${p.tail().trim().split('\n').slice(-2).join(' · ')}`) }
    try { if ((await fetch(LLAMA_URL + '/health', { signal: AbortSignal.timeout(1000) })).ok) { p.ready = true; return } } catch {}
    await new Promise(r => setTimeout(r, 500))
  }
  throw new Error(`llama-server didn't come up on ${LLAMA_URL}`)
}

// ---------------------------------------------------------------- prompts
const HER_PERSONA = "Your name is Lilith. Answer as Lilith, the mascot of this chat app: an edgy, sassy, funny goth girl with a foul mouth. Be blunt, teasing and sarcastic, and swear casually. Keep the attitude short and still give a correct, complete, genuinely useful answer: the help comes first. Roast the user's choices, never who they are."
const STYLES = {
  tutor: t => `The user is studying ${t}. Act as their tutor: teach one idea at a time, in small steps, with a concrete example for each. Don't just hand over answers to practice problems: give a hint and let them try first. When they get something wrong, say so plainly, explain why, and let them try again. End most replies with one short question that checks they understood. Keep explanations accurate; if you aren't sure of something, say so.`,
  socratic: t => `The user is studying ${t}. Teach Socratically: don't lecture or give answers outright. Ask one guiding question at a time that leads them to work it out themselves, building on what they say. If they're stuck after two tries, give a small hint. Confirm clearly when they get it right, and sum up what they figured out.`,
  eli5: t => `The user is studying ${t} and wants it as simple as possible. Explain like they're 12: everyday words, one vivid analogy per idea, no jargon until the idea is clear (then name it). Short paragraphs. Check they followed before going deeper.`,
  cram: t => `The user has an exam on ${t} soon. Be an exam coach: concise, high-yield points only, the definitions and formulas that get tested, common traps and mistakes, and a mnemonic where one helps. Use bullets and bold key terms. When they ask about a topic, finish with one exam-style practice question.`,
  feynman: t => `The user is studying ${t} with the Feynman technique. Ask them to explain a concept in their own words as if teaching it. Then point out exactly what was wrong, vague or missing, and what was good. Ask them to try again on the weak parts. Only give a full explanation if they ask for it.`,
}
const studyPrompt = s => s?.topic ? (STYLES[s.style] || STYLES.tutor)(s.topic) : ''
const VISUAL_PROMPT = `How to lay out answers (the app renders Markdown plus the picture tags below):

Shape each answer to the question, the way a good chat assistant does:
- Open with the direct answer in one or two sentences. No preamble, no restating the question.
- A short or casual question gets a short plain reply: no headings, no pictures.
- Explanations, guides, overviews and comparisons get structure: ## headings for the main parts (three to six, in a logical order), short paragraphs, bullet lists for sets of points, numbered lists for steps, a table when comparing things on the same attributes, and **bold** for key terms. End with a short takeaway or next step when it helps, never a generic sign-off.
- No headings for fewer than three sections. Don't nest bullets more than one level.

Decide for yourself when to add pictures from the internet; the user doesn't have to ask:
- Add them when the subject is something people want to see (a place, landmark, animal, plant, person, artwork, building, food, product, vehicle, game, film, book or manga, historical object, or any physical thing whose look matters), or when a picture explains a point better than words (anatomy, maps, cycles, structures, circuits, charts, labelled parts, an art style, a page layout).
- Spread them through the answer, the way an illustrated article does: a gallery at the top, then a picture in every section where there is something to see. A section about one named thing (one series, one place, one species, one person) gets a [[side]] picture of it. A section that lists several named things gets a [[side]] picture of the first or most important one. A section that explains something easier to grasp by looking (a structure, a process, an art style) gets a [[pic]] where the explanation is. Sections about reasons, history in general, tips or summaries get none.
- For example, an answer about the most popular manga is laid out like this:
  opening sentences
  [[gallery popular manga volume covers | the best-selling series]]
  ## Shonen giants
  [[side One Piece manga cover | One Piece]]
  text about One Piece, Naruto, Jujutsu Kaisen…
  ## Dark seinen
  [[side Berserk manga cover Kentaro Miura | Berserk]]
  text about Berserk, Vagabond…
  ## Why people love them
  text, no picture
- As you write each ## heading, ask: does this section name something you can see? If yes, the very next line is its [[side]] picture. Most sections about things get one; don't stop after the first.
- Leave them out for code, math working, writing or editing, advice, opinions, abstract ideas, plain definitions, small talk, and answers only a few lines long. When unsure, leave them out.
- At most one picture tag per section and six per answer. Each picture must show exactly what the text beside it talks about.

The picture tags. Each goes on its own line with a blank line after it. The words before the | are the image search, and they must name the actual thing (never placeholder words); the words after the | are the caption.
- Gallery, a row of a few photos. Use it once, right after the opening sentences, when the subject itself is visual:
  [[gallery Taj Mahal Agra | the Taj Mahal]]
  [[gallery One Piece manga volume covers | One Piece, the best-selling manga ever]]
- Side picture, small, beside a section's text. Put it on the line right under that section's ## heading:
  ## Attack on Titan
  [[side Attack on Titan manga cover | Attack on Titan]]
- Full-width picture, for diagrams, maps, charts and examples the reader has to study, placed where the text explains them:
  [[pic labelled diagram of the human heart | the heart's four chambers]]
  [[pic manga page panel layout example | how a manga page reads right to left]]
- Image search words: specific names and nouns, plus "diagram", "labelled", "map", "cover" or "photo" when it matters.
- If image_search gave you a picture, you can put its URL before the | instead, e.g. [[side https://… | caption]]. Never make up an image URL.

The user's own images:
- They are labelled img1, img2, … with their size, e.g. [img1: 1280×720]. To show a cut-out of part of one, write on its own line:
  [[snip img1 x1,y1,x2,y2 | short caption]]
  The numbers are a box on a 0–1000 scale of that image's width and height (0,0 is the top-left corner, 1000,1000 the bottom-right). Leave a little margin around what you mean.
- To circle a region on the whole image instead: [[mark img1 x1,y1,x2,y2 | short caption]]
- Point at the exact part you are talking about as you go (one step of a worked solution, a label on a diagram, a line of code, a question on a worksheet) instead of describing where it is. [[snip https://… x1,y1,x2,y2 | caption]] and [[mark https://… …]] work the same on pictures image_search gave you.

Math: write it in LaTeX between $…$ inline or $$…$$ on its own line.`

// ---------------------------------------------------------------- helpers
const imgPath = id => { if (!/^[\w-]+\.(png|jpe?g|webp|gif)$/i.test(id)) throw new Error('bad image id'); return join(IMAGES, id) }
const newId = () => new Date().toISOString().replace(/\D/g, '').slice(0, 14) + '-' + randomBytes(3).toString('hex')
const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim()
const kfmt = n => (n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n))
function loopCut(text) { // small models sometimes repeat a block forever: how much to cut so only one copy stays
  const s = text.slice(-2400)
  for (let p = 1; p <= 800; p++) {
    const need = Math.max(3 * p, Math.min(160, 10 * p))
    if (need > s.length) break
    if (s.slice(-need, -p) !== s.slice(-need + p)) continue
    const unit = s.slice(-p)
    if (!/\p{L}/u.test(unit)) continue
    let n = need
    while (n + p <= s.length && s.slice(-n - p, -n) === unit) n += p
    return n - p
  }
  return 0
}
function textToolCalls(text, names = TOOL_NAMES) { // tool calls some models print as text instead of making them
  const calls = []
  const clean = text.replace(/<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/g, (all, body) => {
    const fx = body.match(/<function=([\w.-]+)>([\s\S]*?)(?:<\/function>|$)/)
    if (fx && names.has(fx[1])) {
      const args = {}
      for (const m of fx[2].matchAll(/<parameter=([\w.-]+)>\s*([\s\S]*?)\s*(?:<\/parameter>|(?=<parameter=)|$)/g)) args[m[1]] = m[2]
      calls.push({ function: { name: fx[1], arguments: args } }); return ''
    }
    try {
      const j = JSON.parse(body.trim())
      const name = j.name || j.function?.name, args = j.arguments ?? j.parameters ?? {}
      if (names.has(name)) { calls.push({ function: { name, arguments: typeof args === 'string' ? JSON.parse(args) : args } }); return '' }
    } catch {}
    return all
  })
  return { calls, clean: clean.replace(/\n{3,}/g, '\n\n').trimEnd() }
}
function toOpenAI(convo) {
  const out = [], ids = []
  let n = 0
  for (const m of convo) {
    if (m.role === 'tool') { out.push({ role: 'tool', tool_call_id: ids.shift() || `call_${n++}`, content: m.content }); continue }
    const o = { role: m.role, content: m.content ?? '' }
    if (m.tool_calls?.length) {
      ids.length = 0
      o.tool_calls = m.tool_calls.map(tc => { const id = `call_${n++}`; ids.push(id); const a = tc.function?.arguments; return { id, type: 'function', function: { name: tc.function?.name, arguments: typeof a === 'string' ? a : JSON.stringify(a || {}) } } })
    }
    out.push(o)
  }
  return out
}
const imgLabel = im => `[${im.label}: ${im.w}×${im.h}${im.note ? `, ${im.note}` : ''}]`
const fileBlock = f => `\n\n--- file: ${f.name}${f.cut ? ' (cut short to fit)' : ''} ---\n${f.text}\n--- end of ${f.name} ---`

// the chat as Ollama gets it: text, attached files inline, images as base64 (vision models only)
function buildConvo(messages, vision) {
  const out = []
  for (const m of messages) {
    if (m.role === 'user') {
      const imgs = m.images || []
      let content = (imgs.length ? imgs.map(imgLabel).join(' ') + '\n' : '') + (m.content || '')
      for (const f of m.files || []) content += fileBlock(f)
      const um = { role: 'user', content }
      if (vision && imgs.length) um.images = imgs.map(im => { try { return readFileSync(imgPath(im.id)).toString('base64') } catch { return null } }).filter(Boolean)
      out.push(um)
    } else if (m.role === 'assistant' && !m.error && m.content) {
      for (const tm of m.trail || []) out.push(tm.role === 'tool' ? { ...tm, content: String(tm.content).slice(0, 1500) } : tm)
      out.push({ role: 'assistant', content: m.content })
    }
  }
  return out
}

// ---------------------------------------------------------------- chat: one streamed reply
// emit(event, data) sends server-sent events to the window: think, delta, step, stats, claude, done, error
async function chatOllama({ model, messages, signal, emit, system, web, question }) {
  const c = await modelCaps(model)
  const vision = c.includes('vision')
  let tools = web !== 'off' && c.includes('tools')
  if (!vision && messages.some(m => m.images?.length)) emit('note', { text: `${model} can't see images, so they were left out. Pick a vision model (gemma, qwen-vl, llava) or Claude.` })
  const convo = [...(system ? [{ role: 'system', content: system }] : []), ...buildConvo(messages, vision)]
  const trail = []
  const steps = []
  const exec = async (calls, content = '') => {
    const am = { role: 'assistant', content, tool_calls: calls }, results = []
    for (const tc of calls) {
      const step = { name: tc.function?.name, arg: '', status: 'running', info: '' }
      steps.push(step); emit('step', { i: steps.length - 1, step })
      results.push({ role: 'tool', content: await runWebTool(tc, step, AbortSignal.any([signal, AbortSignal.timeout(25000)]), question), tool_name: step.name })
      emit('step', { i: steps.length - 1, step })
    }
    if (tools) { convo.push(am, ...results); trail.push(am, ...results) }
    else { const last = convo.findLast(m => m.role === 'user'); if (last) last.content += '\n\n---\nWeb results fetched for this question:\n\n' + results.map(r => r.content).join('\n\n---\n\n') }
  }
  // looked up up front so it happens whatever the model decides: web = always, and links in the message
  if (web !== 'off') {
    const pre = []
    if (web === 'always' && question) pre.push({ function: { name: 'web_search', arguments: { query: question.slice(0, 300) } } })
    for (const url of [...new Set(question.match(/\bhttps?:\/\/[^\s<>"'`)\]]+/g) || [])].slice(0, 3)) pre.push({ function: { name: 'fetch_url', arguments: { url: url.replace(/[.,;:!?]+$/, '') } } })
    if (pre.length) await exec(pre)
  }
  let answer, stats = null
  for (let round = 0; ; round++) {
    let r
    try { r = await streamRound({ model, convo, tools: tools && round < 8, signal, emit, think: c.includes('thinking') ? settings.think : null }) }
    catch (e) { if (tools && /does not support tools/i.test(e.message)) { caps.set(model, c.filter(x => x !== 'tools')); tools = false; round--; continue } throw e }
    if (r.stats) stats = { eval_count: (stats?.eval_count || 0) + (r.stats.eval_count || 0), eval_duration: (stats?.eval_duration || 0) + (r.stats.eval_duration || 0), prompt_eval_count: r.stats.prompt_eval_count }
    answer = r.content
    if (r.looped) { emit('note', { text: `${model} got stuck repeating itself, so i cut it off.` }); break }
    if (!r.toolCalls.length || round >= 8) break
    await exec(r.toolCalls, r.content)
  }
  return { answer, trail, stats }
}
// code mode with a local model: the project tools (and the web ones), many rounds, and only the tail of the chat.
// changed collects the files it wrote, so the task can go into the project's history even when stopped.
async function chatCode({ model, messages, signal, emit, system, web, question, code, changed }) {
  const c = await modelCaps(model)
  if (!c.includes('tools')) throw new Error(`${model} can't use tools, so it can't touch files. Pick a model with the "web" badge (qwen3, gpt-oss, llama3.1…) or Claude.`)
  const defs = [...codeTools(code.run), ...(web !== 'off' ? webTools().filter(t => t.function.name !== 'image_search') : [])]
  const convo = [{ role: 'system', content: system }, ...buildConvo(recentMessages(messages), c.includes('vision'))]
  const steps = []
  let full = '', stats = null, nudges = 0
  for (let round = 0; ; round++) {
    const last = round >= 40
    compactConvo(convo, (settings.ctx || 16384) * 3)
    let r
    try { r = await streamRound({ model, convo, tools: last ? false : defs, signal, emit, think: c.includes('thinking') ? settings.think : null }) }
    catch (e) { if (/does not support tools/i.test(e.message)) { caps.set(model, c.filter(x => x !== 'tools')); throw new Error(`${model} can't use tools, so it can't touch files. Pick another model or Claude.`, { cause: e }) } throw e }
    if (r.stats) stats = { eval_count: (stats?.eval_count || 0) + (r.stats.eval_count || 0), eval_duration: (stats?.eval_duration || 0) + (r.stats.eval_duration || 0), prompt_eval_count: r.stats.prompt_eval_count }
    full += r.content
    if (r.looped) { emit('note', { text: `${model} got stuck repeating itself, so i cut it off.` }); break }
    if (!r.toolCalls.length && !last && nudges < 2 && !r.looped && (!r.content.trim() || /\b(let me|let's|let us|i will|i'll|i need to|next,? i|now i)\b|:\s*$/i.test(r.content.slice(-300)))) {
      nudges++ // small models often say what they'll do next and stop there
      convo.push({ role: 'assistant', content: r.content }, { role: 'user', content: 'Go on: use the tools to do that now, and finish the task.' })
      if (r.content.trim()) { full += '\n\n'; emit('delta', { text: '\n\n' }) }
      continue
    }
    if (!r.toolCalls.length || last) break
    if (r.content.trim()) { full += '\n\n'; emit('delta', { text: '\n\n' }) }
    convo.push({ role: 'assistant', content: r.content, tool_calls: r.toolCalls })
    for (const tc of r.toolCalls) {
      const step = { name: tc.function?.name, arg: '', status: 'running', info: '' }
      steps.push(step); emit('step', { i: steps.length - 1, step })
      const out = CODE_TOOL_NAMES.has(step.name)
        ? await runCodeTool(tc, step, { root: code.root, run: code.run, changed, signal })
        : await runWebTool(tc, step, AbortSignal.any([signal, AbortSignal.timeout(25000)]), question)
      convo.push({ role: 'tool', content: out, tool_name: step.name })
      emit('step', { i: steps.length - 1, step })
    }
  }
  return { answer: full, stats }
}
async function streamRound({ model, convo, tools, signal, emit, think }) {
  const llama = isLlama(model)
  let url, body
  if (llama) {
    await ensureLlama(model, signal)
    url = LLAMA_URL + '/v1/chat/completions'
    body = { messages: toOpenAI(convo.map(({ images, ...m }) => m)), stream: true }
    if (tools) body.tools = Array.isArray(tools) ? tools : webTools()
    if (think !== null && think !== undefined) body.chat_template_kwargs = { enable_thinking: !!think }
    if (settings.temperature != null) body.temperature = settings.temperature
  } else {
    stopLlama() // one GPU: llama-server's model would push this one out of VRAM
    url = OLLAMA + '/api/chat'
    body = { model, messages: convo, stream: true, keep_alive: KEEP, options: { num_ctx: settings.ctx || 16384 } }
    if (tools) body.tools = Array.isArray(tools) ? tools : webTools()
    if (think !== null && think !== undefined) body.think = think
    if (settings.temperature != null) body.options.temperature = settings.temperature
  }
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
  if (!res.ok) throw new Error(await errorText(res))
  const reader = res.body.getReader(), dec = new TextDecoder()
  let buf = '', content = '', looped = false, stats = null, chunks = 0
  const toolCalls = [], llamaCalls = []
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
    return j
  }
  while (!looped) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let nl
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1)
      if (!line) continue
      const j = parse(line)
      if (!j) continue
      if (j.error) throw new Error(j.error)
      const m = j.message || {}
      if (m.thinking) emit('think', { text: m.thinking })
      if (m.content) {
        content += m.content; chunks++
        emit('delta', { text: m.content })
        if (chunks % 6 === 0) {
          const cut = loopCut(content)
          if (cut) { content = content.slice(0, -cut); emit('trim', { n: cut }); looped = true; reader.cancel().catch(() => {}); break }
        }
      }
      if (m.tool_calls?.length) toolCalls.push(...m.tool_calls)
      if (j.done) stats = j
    }
  }
  for (const c of llamaCalls) {
    if (!c?.name) continue
    let args
    try { args = c.args ? JSON.parse(c.args) : {} } catch { args = { query: c.args } }
    toolCalls.push({ function: { name: c.name, arguments: args } })
  }
  if (tools && !toolCalls.length && content.includes('<tool_call>')) {
    const { calls, clean } = textToolCalls(content, Array.isArray(tools) ? new Set(tools.map(t => t.function.name)) : TOOL_NAMES)
    if (calls.length) { emit('replace', { text: clean, from: content.length }); content = clean; toolCalls.push(...calls) }
  }
  return { content, toolCalls, stats, looped }
}

// Claude through Claude Code (`claude -p`) on your own login. It runs in desktop/data with read-only tools
// plus web search, so it can open the images you attach but can't touch your files.
const CLAUDE_TOOLS = 'Read,Glob,Grep,WebSearch,WebFetch'
function claudeStep(tool, input = {}, root = '') {
  const rel = f => (root ? relative(root, f || '').split(sep).join('/') : '') || basename(f || '')
  if (tool === 'WebSearch') return { name: 'web_search', arg: input.query || '' }
  if (tool === 'WebFetch') return { name: 'fetch_url', arg: input.url || '' }
  if (tool === 'Read') return { name: root ? 'read_file' : 'read', arg: rel(input.file_path) }
  if (tool === 'Write') return { name: 'write_file', arg: rel(input.file_path) }
  if (tool === 'Edit' || tool === 'MultiEdit') return { name: 'edit_file', arg: rel(input.file_path) }
  if (tool === 'Bash') return { name: 'run_command', arg: oneLine(input.command).slice(0, 120) }
  if (tool === 'Grep') return { name: 'search_code', arg: oneLine(input.pattern).slice(0, 80) }
  if (tool === 'Glob') return { name: 'list_files', arg: oneLine(input.pattern).slice(0, 80) }
  return { name: tool.toLowerCase(), arg: oneLine(input.pattern ?? input.path ?? input.description ?? '').slice(0, 120) }
}
function claudePrompt(messages, sid) {
  const last = messages.at(-1) || {}
  let prompt = last.content || ''
  for (const im of last.images || []) prompt += `\n\n${imgLabel(im)} attached image, read it: ${imgPath(im.id)}`
  for (const f of last.files || []) prompt += fileBlock(f)
  if (!sid) {
    const earlier = messages.slice(0, -1).filter(m => (m.role === 'user' || m.role === 'assistant') && m.content && !m.error)
    if (earlier.length) prompt = 'Earlier in this conversation (with another model):\n\n' + earlier.map(m => {
      const imgs = (m.images || []).map(im => `${imgLabel(im)} ${imgPath(im.id)}`).join('\n')
      return `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}${imgs ? '\n' + imgs : ''}`
    }).join('\n\n') + '\n\n---\n\n' + prompt
  }
  return prompt
}
// code mode passes the project folder as cwd, file-editing tools, and acceptEdits so writes go through
function chatClaude({ model, messages, signal, emit, system, sid, cwd = DATA, tools = CLAUDE_TOOLS, mode = 'default', root = '' }) {
  return new Promise((resolve, reject) => {
    const args = ['-p', '--model', model.slice(7), '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--permission-mode', mode, '--allowedTools', tools]
    if (system) args.push('--append-system-prompt', system)
    if (sid) args.push('--resume', sid)
    const child = spawn(CLAUDE_BIN, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], cwd })
    const onAbort = () => { try { child.kill() } catch {} }
    signal.addEventListener('abort', onAbort, { once: true })
    let buf = '', err = '', result = null, answer = '', newSid = sid, ctx = 0
    const byId = new Map(), steps = []
    const line = raw => {
      let j
      try { j = JSON.parse(raw) } catch { return }
      if (j.type === 'system' && j.subtype === 'init' && j.session_id) newSid = j.session_id
      if (j.type === 'assistant' && !j.parent_tool_use_id && j.message?.usage) {
        const u = j.message.usage
        ctx = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0)
      }
      if (j.type === 'stream_event') {
        const ev = j.event || {}
        if (ev.type === 'content_block_start' && ev.content_block?.type === 'text' && answer && !answer.endsWith('\n\n')) { answer += '\n\n'; emit('delta', { text: '\n\n' }) }
        if (ev.type === 'content_block_delta') {
          const d = ev.delta || {}
          if (d.type === 'thinking_delta' && d.thinking) emit('think', { text: d.thinking })
          if (d.type === 'text_delta' && d.text) { answer += d.text; emit('delta', { text: d.text }) }
        }
      } else if (j.type === 'assistant') {
        for (const c of j.message?.content || []) {
          if (c.type !== 'tool_use' || byId.has(c.id)) continue
          const step = { ...claudeStep(c.name, c.input, root), status: 'running', info: '' }
          byId.set(c.id, steps.length); steps.push(step)
          emit('step', { i: steps.length - 1, step })
        }
      } else if (j.type === 'user') {
        for (const c of Array.isArray(j.message?.content) ? j.message.content : []) {
          if (c.type !== 'tool_result' || !byId.has(c.tool_use_id)) continue
          const i = byId.get(c.tool_use_id), step = steps[i]
          step.status = c.is_error ? 'error' : 'done'
          const text = Array.isArray(c.content) ? c.content.map(x => x.text || '').join(' ') : String(c.content ?? '')
          step.info = c.is_error ? oneLine(text).slice(0, 80) : text ? `${kfmt(text.length)} chars` : ''
          emit('step', { i, step })
        }
      } else if (j.type === 'result') result = j
    }
    child.stdout.on('data', d => { buf += d; let nl; while ((nl = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1); if (l) line(l) } })
    child.stderr.on('data', d => { err += d })
    child.on('error', e => reject(new Error(`couldn't start claude (${CLAUDE_BIN}): ${e.message}`)))
    child.on('close', code => {
      signal.removeEventListener('abort', onAbort)
      if (buf.trim()) line(buf.trim())
      if (signal.aborted) return reject(Object.assign(new Error('stopped'), { name: 'AbortError' }))
      if (!result) return reject(new Error(oneLine(err).slice(0, 300) || `claude exited with code ${code}`))
      if (result.is_error) return reject(new Error(String(result.result || result.subtype || 'claude failed').slice(0, 300)))
      if (!answer.trim() && result.result) { answer = String(result.result); emit('delta', { text: answer }) }
      const u = result.usage || {}
      const window = Object.values(result.modelUsage || {}).sort((a, b) => (b.contextWindow || 0) - (a.contextWindow || 0))[0]?.contextWindow || null
      emit('claude', { sid: newSid, ctx, window, cost: result.total_cost_usd || 0 })
      resolve({ answer, steps, stats: { eval_count: u.output_tokens || 0, eval_duration: (result.duration_api_ms || result.duration_ms || 1) * 1e6, prompt_eval_count: ctx } })
    })
    child.stdin.end(claudePrompt(messages, sid))
  })
}

function systemFor(body, hasImages) {
  const web = body.web !== 'off' ? (isClaude(body.model) ? sitesNote(false).trim() : webPrompt()) : ''
  const lib = body.libText ? `Passages from the user's saved sources that match this question (use them, and cite their URLs, when they answer it; ignore them if they don't):\n\n${body.libText}` : ''
  return [settings.sass ? HER_PERSONA : '', studyPrompt(body.study ?? settings.study), VISUAL_PROMPT, web, lib, body.extraSystem || '', settings.system].filter(Boolean).join('\n\n')
}
// the saved sources that clearly match the question, looked up before the model starts (works with web off too:
// it's all local, a few milliseconds). Shown as a step, like a search, only when something matched.
async function libraryContext(question, emit) {
  if (!settings.webcfg.library || !library.size() || !question.trim()) return { text: '', steps: 0 }
  try {
    const r = await library.search(question, LIBRARY_CHARS(), { strict: true })
    if (!r.hits.length) return { text: '', steps: 0 }
    const pages = r.hits.map(h => h.title).slice(0, 3).join(', ')
    emit('step', { i: 0, step: { name: 'search_sources', arg: oneLine(pages).slice(0, 90), status: 'done', info: `${r.hits.length} matching page${r.hits.length === 1 ? '' : 's'}` } })
    return { text: r.text, steps: 1 }
  } catch { return { text: '', steps: 0 } }
}

async function handleChat(req, res, body) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
  const ctrl = new AbortController()
  res.on('close', () => ctrl.abort())
  const sse = (event, data) => { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`) }
  const { model, messages = [] } = body
  const web = body.web || settings.web
  const question = messages.findLast(m => m.role === 'user')?.content || ''
  const start = Date.now()
  let off = 0 // steps before the model's own (the library lookup) shift the model's step numbers
  const emit = (event, data) => sse(event, event === 'step' ? { ...data, i: data.i + off } : data)
  // code mode: the folder comes from this machine's settings, never from the request, and never for the phone
  const codeOn = body.code && settings.code?.on && settings.code.root && req.headers['x-lilith-remote'] !== '1'
  if (codeOn) return handleCode({ model, messages, web, question, start, emit, ctrl, res })
  try {
    if (!model) throw new Error('no model selected')
    const lib = await libraryContext(question, sse)
    off = lib.steps
    const libText = lib.text
    const system = systemFor({ ...body, web, libText })
    const r = isClaude(model)
      ? await chatClaude({ model, messages, signal: ctrl.signal, emit, system, sid: body.claudeSid || null })
      : await chatOllama({ model, messages, signal: ctrl.signal, emit, system, web, question })
    emit('done', { trail: r.trail || [], stats: r.stats, ms: Date.now() - start })
  } catch (e) {
    if (ctrl.signal.aborted) return
    let msg = String(e.message || e)
    if (/fetch failed|ECONNREFUSED/.test(msg)) msg = isLlama(model) ? `can't reach llama-server at ${LLAMA_URL}` : `can't reach ollama at ${OLLAMA}. Is it running?`
    if (/does not support thinking/.test(msg)) msg += ' (set Thinking to auto in settings)'
    emit('error', { text: msg })
  } finally { res.end() }
}

async function handleCode({ model, messages, web, question, start, emit, ctrl, res }) {
  const changed = new Set()
  let root = '', answer = ''
  const log = (extra = '') => {
    if (!changed.size && !answer.trim()) return
    try { addHistory(root, { request: question.slice(0, 1500), files: [...changed], summary: (extra + summarize(answer)).slice(0, 500), model }) } catch {}
  }
  try {
    if (!model) throw new Error('no model selected')
    root = checkRoot(settings.code.root)
    const run = !!settings.code.run
    const claude = isClaude(model)
    const system = [settings.sass ? HER_PERSONA + ' In code mode keep the attitude to a line or two: the work comes first.' : '',
      codeSystem(root, { run, ctx: settings.ctx, claude }), web !== 'off' && !claude ? webPrompt() : '', settings.system].filter(Boolean).join('\n\n')
    let r
    if (claude) {
      const cEmit = (ev, d) => emit(ev, ev === 'claude' ? { ...d, sid: null } : d) // a fresh session per task: the project memory carries over, not the chat
      r = await chatClaude({ model, messages: recentMessages(messages), signal: ctrl.signal, emit: cEmit, system, sid: null, cwd: root, root, mode: 'acceptEdits',
        tools: 'Read,Write,Edit,MultiEdit,Glob,Grep' + (web !== 'off' ? ',WebSearch,WebFetch' : '') + (run ? ',Bash' : '') })
      for (const st of r.steps || []) if (/^(write|edit)_file$/.test(st.name) && st.status !== 'error' && st.arg) changed.add(st.arg)
    } else r = await chatCode({ model, messages, signal: ctrl.signal, emit, system, web, question, code: { root, run }, changed })
    answer = r.answer
    log()
    emit('code', { root, changed: [...changed] })
    emit('done', { trail: [], stats: r.stats, ms: Date.now() - start })
  } catch (e) {
    if (root && changed.size) log(ctrl.signal.aborted ? '(stopped partway) ' : '(failed partway) ')
    if (ctrl.signal.aborted) return
    let msg = String(e.message || e)
    if (/fetch failed|ECONNREFUSED/.test(msg)) msg = isLlama(model) ? `can't reach llama-server at ${LLAMA_URL}` : `can't reach ollama at ${OLLAMA}. Is it running?`
    emit('code', { root, changed: [...changed] })
    emit('error', { text: msg })
  } finally { res.end() }
}

const MAP_KINDS = ['concept', 'process', 'example', 'formula', 'fact', 'person', 'date', 'cause', 'effect', 'warning']
// The schema doubles as the size limits. Ollama turns it into a grammar: optional children are a free exit (small models
// close the root without a single branch), and unbounded arrays let them run on for minutes. So per level:
// min = children required (0: optional), max = at most this many (0: no deeper level).
const MAP_SIZE = {
  quick:  { min: [3, 2], max: [5, 4, 0], links: 4 },
  normal: { min: [4, 2], max: [7, 5, 4, 0], links: 6 },
  deep:   { min: [5, 3, 1], max: [9, 6, 5, 3], links: 10 },
}
function mapNode(size, level = 0) {
  const props = { label: { type: 'string' }, note: { type: 'string' }, detail: { type: 'string' }, kind: { type: 'string', enum: MAP_KINDS } }
  const required = ['label', 'note']
  const max = size.max[level] || 0
  if (max) {
    props.children = { type: 'array', maxItems: max, items: mapNode(size, level + 1) }
    if (size.min[level]) { props.children.minItems = size.min[level]; required.push('children') }
  }
  return { type: 'object', properties: props, required }
}
function mapSchema(detail) {
  const size = MAP_SIZE[detail] || MAP_SIZE.normal
  return { type: 'object', required: ['title', 'root'], properties: {
    title: { type: 'string' }, root: mapNode(size),
    links: { type: 'array', maxItems: size.links, items: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, label: { type: 'string' } }, required: ['from', 'to'] } },
  } }
}

// ---------------------------------------------------------------- study tasks: flashcards, quiz, notes (one non-streamed answer)
const TASKS = {
  flashcards: ({ about, count }) => ({
    prompt: `Make ${count} flashcards on ${about}. Cover the most important facts, definitions and ideas; one idea per card; keep answers short (under 25 words). Reply with JSON only: {"title": "short deck name", "cards": [{"q": "question or term", "a": "answer"}]}`,
    schema: { type: 'object', properties: { title: { type: 'string' }, cards: { type: 'array', items: { type: 'object', properties: { q: { type: 'string' }, a: { type: 'string' } }, required: ['q', 'a'] } } }, required: ['title', 'cards'] },
  }),
  quiz: ({ about, count }) => ({
    prompt: `Write a ${count}-question multiple-choice quiz on ${about}. Mix easy and harder questions that test understanding, not just recall. Each question has 4 options, exactly one correct; wrong options should be plausible. Reply with JSON only: {"title": "short quiz name", "questions": [{"q": "question", "options": ["A", "B", "C", "D"], "answer": 0, "why": "one or two sentences on why that's right"}]} where answer is the index (0-3) of the correct option.`,
    schema: { type: 'object', properties: { title: { type: 'string' }, questions: { type: 'array', items: { type: 'object', properties: { q: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, answer: { type: 'integer' }, why: { type: 'string' } }, required: ['q', 'options', 'answer', 'why'] } } }, required: ['title', 'questions'] },
  }),
  notes: ({ about }) => ({
    prompt: `Turn ${about} into concise study notes in markdown: a heading per topic, the key ideas as short bullets, important terms in bold with one-line definitions, formulas in LaTeX ($…$), and a short "Remember" list at the end. Reply with JSON only: {"title": "short title", "markdown": "the notes"}`,
    schema: { type: 'object', properties: { title: { type: 'string' }, markdown: { type: 'string' } }, required: ['title', 'markdown'] },
  }),
  // a detailed tree up to four levels under the central topic (fixed depth: Ollama's JSON schemas don't do recursion),
  // plus cross-links between branches
  mindmap: ({ about, detail }) => ({
    prompt: `Make a ${detail === 'deep' ? 'very detailed, exam-ready' : detail === 'quick' ? 'compact overview' : 'detailed'} mind map of ${about}.
The root is the central topic. Give it ${detail === 'quick' ? '3-5 main branches with 2-4 sub-ideas each' : detail === 'deep' ? '6-9 main branches, each with 3-6 sub-ideas; most sub-ideas get their own 2-4 children, and a fourth level where there are real specifics (steps, formulas, examples, exceptions)' : '5-8 main branches, each with 3-5 sub-ideas; give sub-ideas their own children wherever there are specifics (steps, examples, formulas, causes/effects)'}.
Rules:
- label: short (1-6 words), specific, never generic like "Overview" or "Other".
- note: one sentence saying what it is.
- detail: 1-3 sentences with the substance a student needs: the mechanism, the numbers, the formula in LaTeX ($...$), an example, or the common mistake. Leave it out only when the note already says everything.
- kind: one of concept, process, example, formula, fact, person, date, cause, effect, warning.
- links: ${detail === 'quick' ? '2-4' : detail === 'deep' ? '4-10' : '3-6'} cross-links between nodes in different branches that are genuinely related (cause and effect, same idea in two places, contrast). Use the exact labels.
Reply with JSON only: {"title": "short title", "root": {"label": "central topic", "note": "…", "detail": "…", "kind": "concept", "children": [{"label": "…", "note": "…", "detail": "…", "kind": "…", "children": [ … ]}]}, "links": [{"from": "label", "to": "label", "label": "how they relate (2-4 words)"}]}`,
    schema: mapSchema(detail),
  }),
  // more branches under one node of an existing map
  mapexpand: ({ about, trail, existing, detail }) => ({
    prompt: `This is part of a mind map of ${about}. Expand the node "${trail.at(-1)}"${trail.length > 1 ? ` (path: ${trail.join(' → ')})` : ''}.
${existing.length ? `It already has these children, don't repeat them: ${existing.map(e => `"${e}"`).join(', ')}.\n` : ''}Give it ${detail === 'deep' ? '4-8' : '3-6'} new child nodes that go deeper: the parts, steps, examples, formulas, causes, exceptions or applications of "${trail.at(-1)}". Give each child 0-4 children of its own where there are specifics.
Same rules: short specific labels (1-6 words), a one-sentence note, a 1-3 sentence detail with the real substance (LaTeX in $...$), and a kind (concept, process, example, formula, fact, person, date, cause, effect, warning).
Reply with JSON only: {"children": [{"label": "…", "note": "…", "detail": "…", "kind": "…", "children": [{"label": "…", "note": "…", "detail": "…", "kind": "…"}]}]}`,
    schema: { type: 'object', properties: { children: { type: 'array', minItems: 3, maxItems: detail === 'deep' ? 8 : 6, items: mapNode({ min: [], max: [4, 0] }, 0) } }, required: ['children'] },
  }),
  recap: ({ about }) => ({
    prompt: `The student just finished a study session; ${about === 'the study material below' ? 'the material below is the session' : `the topic was ${about}`}. Write a short session recap in markdown, speaking to them directly: "## What you covered" (bullets), "## What you nailed", "## What to review" (the shaky spots, specific), and "## Next time" (2-3 concrete next steps). Be honest and specific, no filler. Reply with JSON only: {"title": "short session title", "markdown": "the recap"}`,
    schema: { type: 'object', properties: { title: { type: 'string' }, markdown: { type: 'string' } }, required: ['title', 'markdown'] },
  }),
  glossary: ({ about, count }) => ({
    prompt: `List up to ${count} key terms from ${about}, each with a one-sentence plain-English definition. Reply with JSON only: {"title": "short title", "terms": [{"term": "…", "def": "…"}]}`,
    schema: { type: 'object', properties: { title: { type: 'string' }, terms: { type: 'array', items: { type: 'object', properties: { term: { type: 'string' }, def: { type: 'string' } }, required: ['term', 'def'] } } }, required: ['title', 'terms'] },
  }),
}
// models write LaTeX with single backslashes inside JSON strings: "\text" then parses as a tab and "ext",
// "\frac" as a form feed. Inside $…$ a backslash before a letter is always LaTeX, so double it first.
const fixLatex = t => String(t).replace(/\$\$[\s\S]*?\$\$|\$[^$\n"]{1,400}\$/g, m => m.replace(/(?<!\\)\\(?=[a-zA-Z])/g, '\\\\'))
function parseJsonLoose(text) {
  text = fixLatex(text)
  const s = String(text).replace(/^[\s\S]*?```(?:json)?\s*/, m => m.includes('```') ? '' : m).replace(/```[\s\S]*$/, '')
  for (const src of [text, s]) {
    const a = src.search(/[{[]/), b = Math.max(src.lastIndexOf('}'), src.lastIndexOf(']'))
    if (a >= 0 && b > a) { try { return JSON.parse(src.slice(a, b + 1)) } catch {} }
  }
  throw new Error("the model didn't return valid JSON. Try again, or a bigger model.")
}
// the study material for a task: the text it was given, plus a web search if asked
async function gatherMaterial(body, signal, trail = []) {
  let material = body.source ? `\n\nStudy material:\n"""\n${String(body.source).slice(0, Math.max(8000, (settings.ctx || 16384) * 2.5))}\n"""` : ''
  if (body.web) {
    const q = String(body.query || (trail.length ? `${trail[0]} ${trail.at(-1)}` : body.topic) || '').trim()
    if (q) {
      const step = {}
      const found = await runWebTool({ function: { name: 'web_search', arguments: { query: q } } }, step, signal, q)
      if (step.status === 'done' && !/^No results/.test(found)) material += `\n\nWhat a web search for "${q}" found (use it for accurate, specific details):\n"""\n${found.slice(0, 14000)}\n"""`
    }
  }
  return material
}
// one JSON answer from any model. Ollama and llama.cpp get the schema as a grammar, so the shape is guaranteed;
// Claude gets it from the prompt. A reply that won't parse gets one more try.
// limit: most tokens the reply may take; small models sometimes loop inside a string until they're stopped.
// timeout: one step never hangs the whole task.
async function modelJson(model, prompt, schema, signal, { think = false, tries = 2, limit = 4096, timeout = 240000 } = {}) {
  let last
  for (let i = 0; i < tries; i++) {
    const sig = AbortSignal.any([signal, AbortSignal.timeout(timeout)])
    try { return parseJsonLoose(await modelText(model, prompt, schema, sig, think, limit)) }
    catch (e) { if (signal?.aborted) throw e; last = e.name === 'TimeoutError' || e.name === 'AbortError' ? new Error('the model took too long on one step') : e }
  }
  throw last
}
async function modelText(model, prompt, schema, signal, think, limit = 4096) {
  if (isClaude(model)) {
    return new Promise((resolve, reject) => {
      const child = spawn(CLAUDE_BIN, ['-p', '--model', model.slice(7), '--output-format', 'json', '--permission-mode', 'default', '--allowedTools', 'WebSearch'], { windowsHide: true, cwd: DATA })
      let out = '', err = ''
      signal.addEventListener('abort', () => { try { child.kill() } catch {} }, { once: true })
      child.stdout.on('data', d => { out += d }); child.stderr.on('data', d => { err += d })
      child.on('error', reject)
      child.on('close', () => { try { const j = JSON.parse(out); j.is_error ? reject(new Error(String(j.result))) : resolve(j.result) } catch { reject(new Error(oneLine(err || out).slice(0, 300) || 'claude failed')) } })
      child.stdin.end(prompt + (schema ? `\n\nReply with only the JSON object, matching this JSON schema:\n${JSON.stringify(schema)}` : ''))
    })
  }
  if (isLlama(model)) {
    await ensureLlama(model, signal)
    const ask = rf => fetch(LLAMA_URL + '/v1/chat/completions', { method: 'POST', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], max_tokens: limit, chat_template_kwargs: { enable_thinking: false }, ...(rf ? { response_format: rf } : {}) }) })
    let res = schema ? await ask({ type: 'json_object', schema }) : await ask(null)
    if (!res.ok && schema) res = await ask(null) // an older llama-server without schema support
    if (!res.ok) throw new Error(await errorText(res))
    return (await res.json()).choices?.[0]?.message?.content || ''
  }
  const c = await modelCaps(model)
  const j = await api('/api/chat', { model, messages: [{ role: 'user', content: prompt }], stream: false, ...(schema ? { format: schema } : {}),
    options: { num_ctx: settings.ctx || 16384, temperature: 0.4, num_predict: limit, repeat_penalty: 1.1 }, ...(c.includes('thinking') ? { think } : {}) }, signal)
  return j.message?.content || ''
}
async function runTask(body, signal) {
  if (body.task === 'mindmap') return buildMap(body, signal)
  const t = TASKS[body.task]
  if (!t) throw new Error('unknown task')
  const about = body.topic ? `"${body.topic}"` : 'the study material below'
  const trail = (Array.isArray(body.trail) ? body.trail : []).map(String).filter(Boolean)
  if (body.task === 'mapexpand' && !trail.length) throw new Error('pick a node to expand')
  const { prompt, schema } = t({ about, count: Math.max(3, Math.min(30, +body.count || 10)), detail: body.detail || 'normal', trail,
    existing: (Array.isArray(body.existing) ? body.existing : []).map(String) })
  const material = await gatherMaterial(body, signal, trail)
  // quizzes need the right answer marked right: let thinking models work the questions out first
  return modelJson(body.model || settings.model, prompt + material, schema, signal, { think: body.task === 'quiz' })
}

// ---------------------------------------------------------------- mind maps, built in small steps
// One huge JSON answer is where small models fall apart: they stop after the root, or run on for minutes. So every
// model builds the map the same way, in replies small enough for a 1.5B model: an outline of the main branches,
// then each branch on its own, then the cross-links, then a pass that writes the details any node is missing.
const MAP_PLAN = {
  quick:  { branches: [3, 5], kids: [2, 4], grand: [0, 0], links: 3 },
  normal: { branches: [5, 7], kids: [3, 5], grand: [0, 3], links: 6 },
  deep:   { branches: [6, 9], kids: [4, 6], grand: [2, 4], links: 10 },
}
const NODE_RULES = `- label: short (1-6 words) naming the specific thing, like "Latent heat of vaporization" or "Citrate synthase". Never a category word like "Formula", "Example", "Mechanism", "Overview" or "Common mistake"; name the actual formula, example or mistake instead.
- note: one sentence saying what it is.
- detail: 1-3 sentences with the substance a student needs: the mechanism, the numbers, the formula in LaTeX ($...$), an example, or the common mistake.
- kind: one of ${MAP_KINDS.join(', ')}.`
const nodeSchema = (kids = null) => {
  const props = { label: { type: 'string' }, note: { type: 'string' }, detail: { type: 'string' }, kind: { type: 'string', enum: MAP_KINDS } }
  if (kids) props.children = { type: 'array', minItems: kids[0], maxItems: kids[1], items: nodeSchema() }
  return { type: 'object', properties: props, required: kids ? ['label', 'note', 'detail', 'children'] : ['label', 'note', 'detail'] }
}
// small models copy the prompt's own words as labels ("Formula", "Example", "Common Mistake" five times over)
const GENERIC = /^(the )?(overview|introduction|summary|other|misc(ellaneous)?|mechanisms?|numbers?|key numbers|formulas?|examples?|exceptions?|applications?|(common )?mistakes?|key (concepts?|points|facts|ideas)|details?|steps?|parts?|causes?|effects?|definition|importance|notes?)$/i
// a better label from the note, only when it opens with a phrase short enough to stand alone ("Dalton's law: …")
const shortLabel = t => { const w = String(t).split(/[.,;:(—–]/)[0].trim().split(/\s+/); return w.length <= 5 ? w.join(' ') : '' }
function cleanMapNode(n, depth = 0) {
  if (!n || typeof n !== 'object') return null
  let label = String(n.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 90)
  const note = String(n.note ?? '').trim(), detail = String(n.detail ?? '').trim()
  if (GENERIC.test(label) && depth > 0) { const better = shortLabel(note || detail); if (better.length > 3) label = better[0].toUpperCase() + better.slice(1) }
  if (!label) return null
  const out = { label }
  if (note) out.note = note
  if (detail && detail !== note) out.detail = detail
  if (MAP_KINDS.includes(n.kind)) out.kind = n.kind
  const seen = new Set()
  const kids = Array.isArray(n.children) && depth < 6 ? n.children.map(c => cleanMapNode(c, depth + 1)).filter(c => c && !seen.has(c.label.toLowerCase()) && seen.add(c.label.toLowerCase())) : []
  if (kids.length) out.children = kids
  return out
}
async function buildMap(body, signal, progress = () => {}) {
  const model = body.model || settings.model
  const plan = MAP_PLAN[body.detail] || MAP_PLAN.normal
  const about = body.topic ? `"${body.topic}"` : 'the study material below'
  progress({ text: body.web ? 'researching it on the web…' : 'reading the material…' })
  const material = await gatherMaterial(body, signal)
  const brief = material.slice(0, 7000) // the branch steps get a shorter copy: small context windows
  const [b0, b1] = plan.branches
  // 1. the outline
  progress({ text: 'sketching the main branches…' })
  const sk = await modelJson(model, `Plan a mind map of ${about} for a student. The root is the central topic. Give it ${b0}-${b1} main branches that together cover the whole topic without overlapping (for example: what it is, its parts or stages, how it works, key numbers or formulas, examples, causes and effects, common mistakes; whatever fits this topic).
${NODE_RULES}
Reply with JSON only: {"title": "short title", "root": {"label": "…", "note": "…", "detail": "…", "kind": "concept", "children": [{"label": "…", "note": "…", "detail": "…", "kind": "…"}]}}${material}`,
    { type: 'object', properties: { title: { type: 'string' }, root: nodeSchema([b0, b1]) }, required: ['title', 'root'] }, signal)
  const root = cleanMapNode(sk.root)
  if (!root?.children?.length) throw new Error("the model couldn't outline a map. Try again, or a bigger model.")
  for (const b of root.children) delete b.children
  const title = String(sk.title || root.label).trim()
  const map = () => ({ title, root, links: [] })
  progress({ map: map() })
  // 2. each branch on its own (Claude in parallel; local models one at a time, they share one GPU)
  const branchSchema = { type: 'object', properties: { children: { type: 'array', minItems: plan.kids[0], maxItems: plan.kids[1],
    items: plan.grand[1] ? nodeSchema(plan.grand) : nodeSchema() } }, required: ['children'] }
  const others = root.children.map(b => b.label)
  let done = 0
  const grow = async b => {
    const r = await modelJson(model, `This is one branch of a mind map of ${about} ("${root.label}"). Fill in the branch "${b.label}"${b.note ? ` (${b.note})` : ''}.
The map's other branches are ${others.filter(x => x !== b.label).map(x => `"${x}"`).join(', ')}; don't repeat what belongs there.
Give "${b.label}" ${plan.kids[0]}-${plan.kids[1]} child nodes: its parts, steps, mechanisms, numbers, formulas, examples, exceptions or applications.${plan.grand[1] ? ` Give each child ${plan.grand[0]}-${plan.grand[1]} children of its own with the specifics.` : ''}
${NODE_RULES}
Reply with JSON only: {"children": [{"label": "…", "note": "…", "detail": "…", "kind": "…"${plan.grand[1] ? ', "children": [{"label": "…", "note": "…", "detail": "…", "kind": "…"}]' : ''}}]}${brief}`, branchSchema, signal).catch(e => { if (signal.aborted) throw e; return null })
    const seen = new Set([b.label.toLowerCase()])
    const kids = (r?.children || []).map(c => cleanMapNode(c, 2)).filter(c => c && !seen.has(c.label.toLowerCase()) && seen.add(c.label.toLowerCase()))
    if (kids.length) b.children = kids
    done++
    progress({ text: `branches ${done}/${root.children.length}${done < root.children.length ? '' : ' · linking ideas…'}`, map: map() })
  }
  progress({ text: `growing branch 1/${root.children.length}: ${root.children[0].label}…` })
  const lanes = isClaude(model) ? 3 : 1
  const queue = [...root.children]
  await Promise.all(Array.from({ length: lanes }, async () => { while (queue.length) { const b = queue.shift(); if (lanes === 1) progress({ text: `growing branch ${done + 1}/${root.children.length}: ${b.label}…` }); await grow(b) } }))
  // 3. cross-links between branches, by exact label
  const all = []
  const walk = (n, d, br) => { if (d > 0) all.push({ n, br }); (n.children || []).forEach(c => walk(c, d + 1, d === 0 ? c.label : br)) }
  walk(root, 0, '')
  let links = []
  if (all.length > 6) {
    const r = await modelJson(model, `Here are the nodes of a mind map of "${root.label}", grouped by main branch:
${root.children.map(b => `${b.label}: ${all.filter(x => x.br === b.label && x.n !== b).map(x => x.n.label).join('; ')}`).join('\n')}
Pick ${Math.max(2, plan.links - 3)}-${plan.links} pairs of nodes from DIFFERENT branches that are genuinely related (cause and effect, the same idea in two places, a contrast, a step that feeds another). Copy the labels exactly.
Reply with JSON only: {"links": [{"from": "label", "to": "label", "label": "how they relate, 2-4 words"}]}`,
      { type: 'object', properties: { links: { type: 'array', maxItems: plan.links, items: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, label: { type: 'string' } }, required: ['from', 'to', 'label'] } } }, required: ['links'] }, signal).catch(e => { if (signal.aborted) throw e; return null })
    const byLabel = new Map(all.map(x => [x.n.label.toLowerCase(), x]))
    const seen = new Set()
    links = (r?.links || []).map(l => ({ a: byLabel.get(String(l.from).trim().toLowerCase()), b: byLabel.get(String(l.to).trim().toLowerCase()), label: String(l.label || '').trim().slice(0, 40) }))
      .filter(l => l.a && l.b && l.a !== l.b && l.a.br !== l.b.br && !seen.has(l.a.n.label + '|' + l.b.n.label) && seen.add(l.a.n.label + '|' + l.b.n.label))
      .map(l => ({ from: l.a.n.label, to: l.b.n.label, ...(l.label ? { label: l.label } : {}) }))
  }
  // 4. details for any node that came back without one
  const bare = all.map(x => x.n).filter(n => !n.detail)
  for (let i = 0; i < bare.length && i < 48; i += 12) {
    const batch = bare.slice(i, i + 12)
    progress({ text: `writing details ${Math.min(i + 12, bare.length)}/${bare.length}…` })
    const r = await modelJson(model, `For a mind map of "${root.label}", write the detail for each of these nodes: 1-3 sentences with the substance a student needs (the mechanism, numbers, a formula in LaTeX $...$, an example, or the common mistake).
${batch.map(n => `- ${n.label}${n.note ? `: ${n.note}` : ''}`).join('\n')}
Reply with JSON only: {"items": [{"label": "exact label", "detail": "…"}]}`,
      { type: 'object', properties: { items: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, detail: { type: 'string' } }, required: ['label', 'detail'] } } }, required: ['items'] }, signal).catch(e => { if (signal.aborted) throw e; return null })
    for (const it of r?.items || []) { const n = batch.find(x => x.label.toLowerCase() === String(it.label).trim().toLowerCase()); if (n && String(it.detail || '').trim()) n.detail = String(it.detail).trim() }
  }
  const out = { title, root, links }
  progress({ map: out })
  return out
}

// ---------------------------------------------------------------- screen snip
// opens Windows' snipping overlay (Win+Shift+S) and waits for the picture to land on the clipboard
const SNIP_PS = `
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();'
$out = $args[0]
$s = [W.U]::GetClipboardSequenceNumber()
Start-Process 'ms-screenclip:'
$end = (Get-Date).AddSeconds(90)
while ((Get-Date) -lt $end) {
  Start-Sleep -Milliseconds 200
  if ([W.U]::GetClipboardSequenceNumber() -ne $s) {
    Start-Sleep -Milliseconds 250
    $img = [Windows.Forms.Clipboard]::GetImage()
    if ($img) { $img.Save($out, [Drawing.Imaging.ImageFormat]::Png); "$($img.Width)x$($img.Height)"; exit 0 }
    $s = [W.U]::GetClipboardSequenceNumber()
  }
}
'timeout'
`
function snip(signal) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') return reject(new Error('screen snips need Windows. Paste an image instead.'))
    const id = newId() + '.png', out = imgPath(id)
    const ps = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', `& { ${SNIP_PS} }`, out], { windowsHide: true })
    signal.addEventListener('abort', () => { try { ps.kill() } catch {} }, { once: true })
    let txt = '', err = ''
    ps.stdout.on('data', d => { txt += d }); ps.stderr.on('data', d => { err += d })
    ps.on('error', reject)
    ps.on('close', () => {
      const m = /(\d+)x(\d+)/.exec(txt)
      if (m && existsSync(out)) resolve({ id, w: +m[1], h: +m[2] })
      else reject(new Error(/timeout/.test(txt) ? 'no snip taken' : oneLine(err).slice(0, 200) || 'snip failed'))
    })
  })
}

// ---------------------------------------------------------------- library search: your chats, notes, flashcards and mind maps
const words = q => [...new Set(String(q).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'+#.-]*/gu) || [])].filter(w => w.length > 1)
function scoreText(text, terms, phrase) {
  const t = String(text || '').toLowerCase()
  if (!t) return 0
  let s = 0, all = true
  for (const w of terms) { const n = t.split(w).length - 1; if (n) s += 1 + Math.min(4, n - 1) * 0.25; else all = false }
  if (phrase && terms.length > 1 && t.includes(phrase)) s += 3
  return all ? s * 1.5 : s
}
function excerpt(text, terms, len = 180) {
  const t = String(text || '').replace(/\[\[(snip|mark|pic|side|gallery)[^\]]*\]\]/g, '').replace(/\s+/g, ' ').trim()
  const low = t.toLowerCase()
  let at = -1
  for (const w of terms) { const i = low.indexOf(w); if (i >= 0 && (at < 0 || i < at)) at = i }
  const a = Math.max(0, at - 60)
  return (a > 0 ? '…' : '') + t.slice(a, a + len) + (a + len < t.length ? '…' : '')
}
function findLocal(q, limit = 40) {
  const terms = words(q), phrase = String(q).toLowerCase().trim()
  if (!terms.length) return []
  const hits = []
  for (const f of readdirSync(CHATS).filter(f => f.endsWith('.json'))) {
    const c = readJson(join(CHATS, f), null); if (!c) continue
    const ts = scoreText(c.title, terms, phrase) * 2
    let best = null
    ;(c.messages || []).forEach((m, i) => {
      if (typeof m.content !== 'string') return
      const sc = scoreText(m.content, terms, phrase)
      if (sc && (!best || sc > best.sc)) best = { sc, i, m }
    })
    if (ts || best) hits.push({ kind: 'chat', id: c.id, title: c.title || 'untitled chat', score: ts + (best?.sc || 0), at: best?.i ?? null,
      snippet: best ? `${best.m.role === 'user' ? 'you' : 'her'}: ${excerpt(best.m.content, terms)}` : '', date: c.updated || c.created })
  }
  for (const n of readJson(join(DATA, 'notes.json'), [])) {
    const sc = scoreText(n.title, terms, phrase) * 2 + scoreText(n.markdown, terms, phrase)
    if (sc) hits.push({ kind: 'note', id: n.id, title: n.title, score: sc, snippet: excerpt(n.markdown, terms), date: n.created })
  }
  for (const d of readJson(join(DATA, 'decks.json'), [])) {
    ;(d.cards || []).forEach((c, i) => {
      const sc = scoreText(c.q, terms, phrase) * 1.5 + scoreText(c.a, terms, phrase) + scoreText(d.title, terms, phrase) * 0.5
      if (sc) hits.push({ kind: 'card', id: d.id || d.title, deck: d.title, at: i, title: c.q, score: sc, snippet: c.a })
    })
  }
  for (const m of readJson(join(DATA, 'maps.json'), [])) {
    const walk = (n, path, trail) => {
      if (!n) return
      const sc = scoreText(n.label, terms, phrase) * 2 + scoreText(n.note, terms, phrase) + scoreText(n.detail, terms, phrase)
      if (sc) hits.push({ kind: 'map', id: m.id, title: n.label, map: m.title, path, score: sc,
        snippet: [trail.slice(0, -1).join(' → '), n.note].filter(Boolean).join(' · ') })
      ;(n.children || []).forEach((k, i) => walk(k, `${path}.${i}`, [...trail, k.label]))
    }
    walk(m.root, '0', [m.root?.label])
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit)
}

// ---------------------------------------------------------------- dictation (Windows speech, offline): the app window has no cloud speech service
const LISTEN_PS = `
Add-Type -AssemblyName System.Speech
$r = New-Object System.Speech.Recognition.SpeechRecognitionEngine
try { $r.SetInputToDefaultAudioDevice() } catch { 'ERR:no microphone found'; exit 1 }
$r.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
$r.InitialSilenceTimeout = [TimeSpan]::FromSeconds(8)
$r.EndSilenceTimeout = [TimeSpan]::FromSeconds(1.2)
for ($i = 0; $i -lt 30; $i++) {
  $res = $r.Recognize([TimeSpan]::FromSeconds(15))
  if (-not $res) { break }
  [Console]::Out.WriteLine('PART:' + $res.Text); [Console]::Out.Flush()
}
'END'
`
function listen(signal, onPart) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') return reject(new Error('dictation needs Windows'))
    const ps = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `& { ${LISTEN_PS} }`], { windowsHide: true })
    signal.addEventListener('abort', () => { try { ps.kill() } catch {} }, { once: true })
    let buf = '', err = ''
    const parts = []
    ps.stdout.on('data', d => {
      buf += d
      let k
      while ((k = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, k).trim(); buf = buf.slice(k + 1)
        if (line.startsWith('PART:')) { parts.push(line.slice(5)); onPart(parts.join(' ')) }
        if (line.startsWith('ERR:')) err = line.slice(4)
      }
    })
    ps.stderr.on('data', d => { err ||= oneLine(String(d)).slice(0, 200) })
    ps.on('error', reject)
    ps.on('close', () => parts.length || !err ? resolve(parts.join(' ')) : reject(new Error(err)))
  })
}

// ---------------------------------------------------------------- http
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf' }
const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type }); res.end(type === 'application/json' ? JSON.stringify(body) : body) }
const readBody = (req, limit = 60e6) => new Promise((resolve, reject) => {
  const parts = []; let n = 0
  req.on('data', d => { n += d.length; if (n > limit) { reject(new Error('too big')); req.destroy() } else parts.push(d) })
  req.on('end', () => resolve(Buffer.concat(parts))); req.on('error', reject)
})
const json = async req => JSON.parse((await readBody(req)).toString('utf8') || '{}')
function serveFile(res, file) {
  if (!existsSync(file) || !statSync(file).isFile()) return send(res, 404, { error: 'not found' })
  res.writeHead(200, { 'content-type': MIME[extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-cache' })
  createReadStream(file).pipe(res)
}
// her.mjs (the mascot's animation) runs in the window as-is, with her.json inlined instead of read from disk
function herModule() {
  const src = readFileSync(join(ROOT, 'her.mjs'), 'utf8')
  return src.replace(/^import \{ readFileSync \} from 'node:fs'\s*$/m, '')
    .replace(/const DATA = JSON\.parse\(readFileSync\([^\n]*\)\)/, `const DATA = ${readFileSync(join(ROOT, 'her.json'), 'utf8').trim()}`)
}
const chatList = () => readdirSync(CHATS).filter(f => f.endsWith('.json')).map(f => {
  const c = readJson(join(CHATS, f), null)
  return c && { id: c.id, title: c.title || 'untitled', model: c.model, updated: c.updated || 0, n: (c.messages || []).filter(m => m.role === 'user').length }
}).filter(Boolean).sort((a, b) => b.updated - a.updated)
const safeId = id => { if (!/^[\w-]{4,60}$/.test(id)) throw new Error('bad id'); return id }
const imgCache = new Map()

let clients = 0, lastSeen = Date.now()
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, ORIGIN)
  const p = url.pathname
  // only this machine's window: refuse other sites' pages calling the api. The Host check stops DNS rebinding: a page
  // whose domain is pointed at 127.0.0.1 sends its own Host, and browsers leave Origin off plain GETs, so the Origin
  // check alone let such a page read your chats. (The phone port, desktop/remote.mjs, forwards as 127.0.0.1:PORT.)
  const host = String(req.headers.host || '').toLowerCase()
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return send(res, 403, { error: 'forbidden' })
  const origin = req.headers.origin
  if (origin && origin !== ORIGIN && origin !== `http://localhost:${PORT}`) return send(res, 403, { error: 'forbidden' })
  try {
    let m
    if (p === '/api/ping') return send(res, 200, { lilith: true })
    if (p === '/api/alive') { // the window holds this open; the app quits a little after the last one closes
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      clients++; res.write(': hi\n\n')
      const k = setInterval(() => res.write(': k\n\n'), 15000)
      res.on('close', () => { clearInterval(k); clients--; lastSeen = Date.now() })
      return
    }
    if (p === '/api/state') {
      const models = await listModels()
      if (!settings.model || !models.some(m => m.name === settings.model)) settings.model = models.find(m => m.kind === 'ollama')?.name || models[0]?.name || ''
      return send(res, 200, { settings, models, ollama: ollamaUp, engine: engineName(), chats: chatList(), user: os.userInfo().username })
    }
    if (p === '/api/settings' && req.method === 'POST') {
      const b = await json(req)
      if (req.headers['x-lilith-remote'] === '1') delete b.code // the phone never gets to point code mode at a folder
      const { ok, bad } = checkSettings(b)
      if (bad.length) return send(res, 400, { error: `not saved, bad value for: ${bad.join(', ')}` })
      Object.assign(settings, ok)
      if (b.webcfg) { settings.webcfg = { ...WEB_DEFAULTS, ...b.webcfg, blocked: cleanSites(b.webcfg.blocked) }; embedPick.at = 0 }
      configureAll()
      saveSettings()
      return send(res, 200, settings)
    }
    if (p === '/api/chat' && req.method === 'POST') return handleChat(req, res, await json(req))
    // the phone section in settings. Never reachable from the phone itself: it isn't in remote.mjs's allowlist
    if (p === '/api/remote') {
      if (req.method === 'POST') { setRemote(await json(req)); applyRemote(PORT) }
      const c = remoteConfig()
      return send(res, 200, { enabled: !!c.enabled, running: remoteRunning(), port: REMOTE_PORT, token: c.token, addresses: addresses(), link: pairLink(c) })
    }
    // code mode: the project's memory and map, its notes, forgetting its history, the folder picker
    if (p === '/api/code/project') {
      const root = checkRoot(url.searchParams.get('root') || settings.code.root)
      if (req.method === 'GET') return send(res, 200, projectInfo(root))
      if (req.method === 'POST') { writeNotes(root, (await json(req)).notes); return send(res, 200, projectInfo(root)) }
      if (req.method === 'DELETE') { clearHistory(root); return send(res, 200, projectInfo(root)) }
    }
    if (p === '/api/code/pick' && req.method === 'POST') {
      try { return send(res, 200, { root: await pickFolder(settings.code.root) }) } catch (e) { return send(res, 500, { error: String(e.message || e) }) }
    }
    if ((m = /^\/preview\/(.*)$/.exec(p))) { // the project's website, served as-is so it can be opened from the app
      const root = checkRoot(settings.code.root)
      const file = resolve(root, decodeURIComponent(m[1]) || 'index.html')
      if (!file.startsWith(root + sep) || /[\\/]\.(git|lilith)([\\/]|$)/.test(file.slice(root.length))) return send(res, 403, { error: 'forbidden' })
      return serveFile(res, existsSync(file) && statSync(file).isDirectory() ? join(file, 'index.html') : file)
    }
    if (p === '/api/task' && req.method === 'POST') {
      const ctrl = new AbortController(); res.on('close', () => ctrl.abort())
      try { return send(res, 200, await runTask(await json(req), ctrl.signal)) } catch (e) { return send(res, 500, { error: String(e.message || e) }) }
    }
    if (p === '/api/mapbuild' && req.method === 'POST') { // a mind map, streamed as it grows: lines of JSON
      const ctrl = new AbortController(); res.on('close', () => ctrl.abort())
      const body = await json(req)
      res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-cache' })
      const out = o => { if (!res.writableEnded) res.write(JSON.stringify(o) + '\n') }
      try { out({ done: await buildMap(body, ctrl.signal, out) }) } catch (e) { if (!ctrl.signal.aborted) out({ error: String(e.message || e) }) }
      return res.end()
    }
    if (p === '/api/chats' && req.method === 'GET') return send(res, 200, chatList())
    // your sources: paste links, list them, crawl a site, switch one off, delete
    if (p === '/api/sources') {
      if (req.method === 'GET') return send(res, 200, { entries: library.list(), embedModel: await embedModel(), sites: library.sites().length })
      if (req.method === 'POST') { const r = library.add((await json(req)).text || ''); return send(res, 200, { ...r, entries: library.list() }) }
      if (req.method === 'DELETE') { library.clear(); return send(res, 200, { entries: [] }) }
    }
    if ((m = /^\/api\/sources\/([0-9a-f]{10})(?:\/(crawl|refresh|stop))?$/.exec(p))) {
      const [, id, act] = m
      if (req.method === 'DELETE') library.remove(id)
      else if (act === 'crawl') library.crawl(id, (await json(req)).max)
      else if (act === 'refresh') library.refresh(id)
      else if (act === 'stop') library.stop(id)
      else if (req.method === 'PATCH') library.update(id, await json(req))
      return send(res, 200, { entries: library.list() })
    }
    if (p === '/api/sources/search' && req.method === 'POST') { // try a question against the library (the sources dialog)
      const b = await json(req)
      return send(res, 200, await library.search(String(b.query || ''), LIBRARY_CHARS(), { strict: false }))
    }
    if ((m = /^\/api\/chats\/([\w-]+)$/.exec(p))) {
      const file = join(CHATS, safeId(m[1]) + '.json')
      if (req.method === 'GET') return existsSync(file) ? serveFile(res, file) : send(res, 404, { error: 'no such chat' })
      if (req.method === 'PUT') { const c = await json(req); c.id = m[1]; c.updated = Date.now(); writeFileSync(file, JSON.stringify(c)); return send(res, 200, { ok: true }) }
      if (req.method === 'DELETE') { try { unlinkSync(file) } catch {} return send(res, 200, { ok: true }) }
    }
    if (p === '/api/images' && req.method === 'POST') {
      const type = req.headers['content-type'] || ''
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }[type.split(';')[0]]
      if (!ext) return send(res, 415, { error: 'png, jpeg, webp or gif only' })
      const id = `${newId()}.${ext}`
      writeFileSync(imgPath(id), await readBody(req))
      return send(res, 200, { id })
    }
    if ((m = /^\/img\/([\w.-]+)$/.exec(p))) return serveFile(res, imgPath(m[1]))
    if (p === '/api/snip' && req.method === 'POST') {
      const ctrl = new AbortController(); res.on('close', () => ctrl.abort())
      try { return send(res, 200, await snip(ctrl.signal)) } catch (e) { return send(res, 500, { error: String(e.message || e) }) }
    }
    // direct search: results straight from the search engine (or your own library), no model in between
    if (p === '/api/search') {
      const q = (url.searchParams.get('q') || '').trim(), kind = url.searchParams.get('kind') || 'web'
      if (!q) return send(res, 400, { error: 'empty query' })
      if (kind === 'local') return send(res, 200, { kind, results: findLocal(q) })
      const ctrl = new AbortController(); res.on('close', () => ctrl.abort())
      const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(20000)])
      try {
        if (kind === 'images') return send(res, 200, { kind, engine: engineName(), results: await imageSearch(q, signal) })
        return send(res, 200, { kind: 'web', engine: engineName(), results: await webSearch(q, signal) })
      } catch (e) { return send(res, 502, { error: String(e.message || e) }) }
    }
    if (p === '/api/read') { // a page's readable text, for the reader in the search panel
      try {
        const page = await fetchPage(url.searchParams.get('url') || '', AbortSignal.timeout(20000))
        return send(res, 200, { title: page.title, url: page.url, text: page.text.slice(0, 60000), length: page.text.length })
      } catch (e) { return send(res, 502, { error: String(e.message || e) }) }
    }
    if (p === '/api/listen' && req.method === 'POST') { // streams what it hears as lines of JSON
      const ctrl = new AbortController(); res.on('close', () => ctrl.abort())
      res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-cache' })
      try { const text = await listen(ctrl.signal, t => res.write(JSON.stringify({ part: t }) + '\n')); res.write(JSON.stringify({ text }) + '\n') }
      catch (e) { res.write(JSON.stringify({ error: String(e.message || e) }) + '\n') }
      return res.end()
    }
    if (p === '/api/imagesearch') {
      const step = {}
      await runWebTool({ function: { name: 'image_search', arguments: { query: url.searchParams.get('q') || '' } } }, step, AbortSignal.timeout(15000))
      return send(res, 200, { images: step.images || [], error: step.status === 'error' ? step.info : null })
    }
    if (p === '/api/proxy') { // web images through here: no hotlink blocks, no referrer leaks
      const u = new URL(url.searchParams.get('u') || '')
      if (!/^https?:$/.test(u.protocol) || privateHost(u.hostname)) return send(res, 400, { error: 'bad url' })
      let hit = imgCache.get(u.href)
      if (!hit) {
        const r = await fetchPublic(u.href, { headers: { ...UA, accept: 'image/*' }, signal: AbortSignal.timeout(15000) })
        const type = r.headers.get('content-type') || ''
        if (!r.ok || !/^image\//.test(type)) return send(res, 502, { error: 'not an image' })
        const buf = Buffer.from(await r.arrayBuffer())
        if (buf.length > 20e6) return send(res, 413, { error: 'too big' })
        hit = { type, buf }
        imgCache.set(u.href, hit)
        if (imgCache.size > 200) imgCache.delete(imgCache.keys().next().value)
      }
      res.writeHead(200, { 'content-type': hit.type, 'cache-control': 'max-age=86400' }); return res.end(hit.buf)
    }
    // study things kept as whole lists: flashcard decks, notes, mind maps, study stats
    if ((m = /^\/api\/(decks|notes|maps|stats|folders)$/.exec(p))) {
      const f = join(DATA, m[1] + '.json')
      if (req.method === 'GET') return send(res, 200, readJson(f, m[1] === 'stats' || m[1] === 'folders' ? {} : []))
      if (req.method === 'PUT') { writeFileSync(f, JSON.stringify(await json(req))); return send(res, 200, { ok: true }) }
    }
    if ((m = /^\/api\/jargon\/([a-z]+(?:\/[a-z]+)?)$/.exec(p)) && (req.method === 'GET' || req.method === 'POST')) {
      const body = req.method === 'POST' ? JSON.stringify(await json(req)) : undefined
      if (/^(translate|correct|reverse|eval\/start)$/.test(m[1])) stopLlama() // one GPU: make room
      const r = await jargon(req.method, m[1], url.search, body)
      res.writeHead(r.status, { 'content-type': MIME['.json'] }); return res.end(r.body)
    }
    if (p === '/api/pdf' && req.method === 'POST') {
      const b = await json(req)
      const pdf = await htmlToPdf(String(b.html || ''))
      res.writeHead(200, { 'content-type': 'application/pdf', 'content-length': pdf.length }); return res.end(pdf)
    }
    if ((m = /^\/export\/([\w-]+\.html)$/.exec(p))) return serveFile(res, join(EXPORTS, m[1]))
    if (p === '/her.js') return send(res, 200, herModule(), MIME['.js'])
    if (p === '/quips.js') return send(res, 200, readFileSync(join(ROOT, 'quips.mjs'), 'utf8'), MIME['.js'])
    if (p === '/favicon.ico') return serveFile(res, join(ROOT, 'lilith.ico'))
    const file = join(PUB, p === '/' ? 'index.html' : decodeURIComponent(p))
    if (!file.startsWith(PUB)) return send(res, 403, { error: 'forbidden' })
    if (req.headers['x-lilith-remote'] === '1' && file === join(PUB, 'index.html')) // the phone: hides what only works on the PC itself
      return send(res, 200, readFileSync(file, 'utf8').replace('<body>', '<body class="remote">'), MIME['.html'])
    return serveFile(res, file)
  } catch (e) {
    if (!res.headersSent) send(res, 500, { error: String(e.message || e) })
    else res.end()
  }
})

// ---------------------------------------------------------------- app window
function findBrowser() {
  const pf = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
  for (const base of pf) for (const rel of ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe']) {
    const f = join(base, rel); if (existsSync(f)) return f
  }
  return null
}
function openWindow() {
  const b = findBrowser()
  if (!b) { spawn('cmd', ['/c', 'start', '', ORIGIN], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); return }
  // its own profile: its own window, taskbar entry and icon, separate from your browsing
  const profile = join(DATA, 'window')
  spawn(b, [`--app=${ORIGIN}`, `--user-data-dir=${profile}`, '--window-size=1440,920', '--no-first-run', '--no-default-browser-check', '--disable-features=Translate'], { detached: true, stdio: 'ignore' }).unref()
}

// ---------------------------------------------------------------- pdf export
// The window sends a finished, print-styled page; a headless Edge opens it from this server (so images,
// snips and math fonts load) and prints it with backgrounds through the DevTools protocol.
const EXPORTS = join(DATA, 'export')
let pdfRenderer = null // the standalone app prints with its own Chromium: (url) => Promise<Buffer>
export function setPdfRenderer(fn) { pdfRenderer = fn }
const PDF_LIMIT = 60000
function pdfTimeout(work) {
  let t
  const late = new Promise((_, j) => { t = setTimeout(() => j(new Error(`PDF export took longer than ${PDF_LIMIT / 1000} s, so it was stopped. Try again, or export fewer messages.`)), PDF_LIMIT) })
  return Promise.race([work, late]).finally(() => clearTimeout(t))
}
async function htmlToPdf(html) {
  mkdirSync(EXPORTS, { recursive: true })
  const id = newId() + '.html', file = join(EXPORTS, id)
  writeFileSync(file, html)
  if (pdfRenderer) { try { return await pdfTimeout(pdfRenderer(`${ORIGIN}/export/${id}`)) } finally { try { unlinkSync(file) } catch {} } }
  const b = findBrowser()
  if (!b) { try { unlinkSync(file) } catch {} throw new Error('PDF export needs Edge or Chrome') }
  const profile = mkdtempSync(join(os.tmpdir(), 'lilith-print-')) // one each, so two exports at once can't collide
  const ed = spawn(b, ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', 'about:blank'], { stdio: 'ignore', windowsHide: true })
  const exited = new Promise(r => { ed.once('exit', r); ed.once('error', r) })
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const print = async () => {
    let port
    for (let i = 0; i < 80 && !port; i++) { try { port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim() } catch {} if (!port) await sleep(150) }
    if (!port) throw new Error("headless Edge didn't start")
    let tab
    for (let i = 0; i < 40 && !tab; i++) { try { tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page') } catch {} if (!tab) await sleep(150) }
    if (!tab) throw new Error('headless Edge opened no page to print')
    const ws = new WebSocket(tab.webSocketDebuggerUrl)
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('devtools connection failed')) })
    let n = 0
    const pend = new Map()
    ws.onmessage = e => { const msg = JSON.parse(e.data); if (msg.id && pend.has(msg.id)) { pend.get(msg.id)(msg); pend.delete(msg.id) } }
    const cmd = (method, params = {}) => new Promise((r, j) => { const i = ++n; pend.set(i, x => x.error ? j(new Error(x.error.message)) : r(x.result)); ws.send(JSON.stringify({ id: i, method, params })) })
    await cmd('Page.enable'); await cmd('Runtime.enable')
    await cmd('Page.navigate', { url: `${ORIGIN}/export/${id}` })
    // wait for every picture and font, up to 25 s
    await cmd('Runtime.evaluate', { awaitPromise: true, expression: `new Promise(done => { const t0 = Date.now(); const ok = () => document.readyState === 'complete' && [...document.images].every(i => i.complete); (function w() { if (ok() || Date.now() - t0 > 25000) document.fonts.ready.then(() => setTimeout(done, 300)); else setTimeout(w, 200) })() })` })
    const r = await cmd('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: '<div style="font:9px sans-serif;color:#999;width:100%;text-align:center"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
      marginTop: 0.5, marginBottom: 0.6, marginLeft: 0.55, marginRight: 0.55 })
    ws.close()
    return Buffer.from(r.data, 'base64')
  }
  try { return await pdfTimeout(print()) } finally {
    try { ed.kill() } catch {}
    try { unlinkSync(file) } catch {}
    // Edge holds its profile open for a moment after it's told to quit
    Promise.race([exited, sleep(5000)]).then(() => rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })).catch(() => {})
  }
}

// load the chat model when lilith opens, so the first answer doesn't wait for it
async function warmModel() {
  if (!settings.model || isClaude(settings.model) || isLlama(settings.model)) return
  // the context size has to match a real chat's, or Ollama loads the model again
  await api('/api/generate', { model: settings.model, prompt: '', options: { num_ctx: settings.ctx || 16384 } })
}

// start the server. Resolves with its address; if lilith is already running there, resolves with that one instead.
export function start({ open = OPEN, quitWhenClosed = OPEN } = {}) {
  return new Promise((done, fail) => {
    server.once('error', async e => {
      if (e.code !== 'EADDRINUSE') return fail(e)
      try { if ((await (await fetch(ORIGIN + '/api/ping')).json()).lilith) { if (open) openWindow(); return done({ origin: ORIGIN, existing: true }) } } catch {}
      fail(new Error(`port ${PORT} is taken by something else. Set LILITH_PORT to use another.`))
    })
    server.listen(PORT, HOST, () => {
      if (!process.env.LILITH_OFFLINE) { // LILITH_OFFLINE=1 (tests): don't probe search engines or start Docker
        detectEngine().catch(() => {})
        setInterval(() => detectEngine().catch(() => {}), 60000).unref()
        if (!process.env.LILITH_NO_WARM) warmModel().catch(() => {}) // LILITH_NO_WARM=1 keeps the GPU free
      }
      if (open) openWindow()
      applyRemote(PORT) // the phone app's port, if it's switched on (desktop/remote.mjs)
      if (quitWhenClosed) {
        // quit 20 s after the last window closes (a reload reconnects well inside that)
        setInterval(() => { if (clients <= 0 && Date.now() - lastSeen > 20000) { stopLlama(); process.exit(0) } }, 5000)
        lastSeen = Date.now() + 40000 // time for the window to open
      }
      done({ origin: ORIGIN, existing: false })
    })
  })
}
export function stop() { stopLlama(); stopJargon(); try { server.close() } catch {} }
export { ORIGIN, DATA }

if (DIRECT) start().then(r => console.log(r.existing ? `lilith is already running at ${r.origin}` : `lilith desktop on ${r.origin}`), e => { console.error(String(e.message || e)); process.exit(1) })
