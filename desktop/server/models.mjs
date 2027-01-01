// models
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'
import { ROOT, llamaProc, readJson, stopLlama, term } from './index.mjs'

function ollamaBase() {
  let h = process.env.OLLAMA_HOST || '127.0.0.1:11434'
  if (!/^https?:\/\//.test(h)) h = 'http://' + h
  const u = new URL(h)
  if (u.hostname === '0.0.0.0') u.hostname = '127.0.0.1'
  if (!u.port) u.port = '11434'
  return u.origin
}
export const OLLAMA = ollamaBase()
export const KEEP = '30m' // how long Ollama keeps the chat model loaded after its last use
export async function api(path, body, signal) {
  if (llamaProc && body?.model && /^\/api\/(chat|generate)$/.test(path) && body.keep_alive !== 0) stopLlama() // one GPU: make room
  const res = await fetch(OLLAMA + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(/^\/api\/(chat|generate)$/.test(path) ? { keep_alive: KEEP, ...body } : body), signal } : { signal })
  if (!res.ok) throw new Error(await errorText(res))
  return res.json()
}
export async function errorText(res) {
  const txt = await res.text().catch(() => '')
  try { const j = JSON.parse(txt); return typeof j.error === 'string' ? j.error : j.error?.message || txt } catch { return txt || `HTTP ${res.status}` }
}
export const isClaude = n => typeof n === 'string' && n.startsWith('claude:')
export const isLlama = n => typeof n === 'string' && n.startsWith('llama:')
export const CLAUDE_BIN = (() => { const p = join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude'); return existsSync(p) ? p : 'claude' })()
export const LLAMA = { server: '', port: 8091, args: [], models: [], ...(term.llama || {}), ...readJson(join(ROOT, 'llama.json'), {}) }
export const LLAMA_URL = `http://127.0.0.1:${LLAMA.port}`
export const caps = new Map()
export async function modelCaps(name) {
  if (isClaude(name)) return ['completion', 'tools', 'vision', 'thinking']
  if (isLlama(name)) return ['completion', 'tools', 'thinking']
  if (!caps.has(name)) { try { caps.set(name, (await api('/api/show', { model: name })).capabilities || []) } catch { return [] } }
  return caps.get(name)
}
