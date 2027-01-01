// embeddings: ranking passages by meaning
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { spawn } from 'node:child_process'
import { configure as configureWeb } from '../web.mjs'
import { createLibrary } from '../library.mjs'
import { DATA, LLAMA, LLAMA_URL, OLLAMA, api, modelCaps, settings, term } from './index.mjs'

// Used when an Ollama embedding model is installed (ollama pull nomic-embed-text, or embeddinggemma, bge-m3,
// mxbai-embed-large…) and settings allow it. Without one, ranking is word-based only, which still works.
const EMBED_PREF = ['nomic-embed-text', 'embeddinggemma', 'bge-m3', 'mxbai-embed-large', 'snowflake-arctic-embed', 'granite-embedding', 'all-minilm']
export let embedPick = { name: null, at: 0 }
export async function embedModel() {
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
export const library = createLibrary(DATA, { embed, embedModel })
// blocked sites as the user typed them ("pinterest.com, https://www.quora.com/") -> ["pinterest.com", "quora.com"]
export const cleanSites = v => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[\s,;]+/)).map(s => String(s).trim().toLowerCase()
  .replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, m => m.startsWith('/') ? m.replace(/[?#].*$/, '').replace(/\/+$/, '') : ''))
  .filter(s => /^[\w-]+(\.[\w-]+)+(\/|$)/.test(s)))]
// searxng only at startup: detectEngine fills in the address it finds, and a settings save mustn't wipe it
export const configureAll = () => configureWeb({ ctx: settings.ctx, web: settings.webcfg, embed, library })
configureWeb({ searxng: term.searxng || '' }); configureAll()

export let ollamaUp = false, ollamaLaunched = false
export async function listModels() {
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
export let llamaProc = null
export function stopLlama() { if (llamaProc) { try { llamaProc.child.kill() } catch {} llamaProc = null } }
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
export async function ensureLlama(name, signal) {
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
