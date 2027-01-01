// llama.cpp
import { readFileSync, existsSync, statSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join, dirname } from 'node:path'
import { CLAUDE_MODELS, HERE, api, cfg, info, refreshPs, shortModel } from './index.mjs'

// GGUF models Ollama can't load (custom quant types like PTQ1_0) run in their own llama-server, which
// lilith starts on demand and stops when you switch back to an Ollama model or quit. They're listed
// in config.json under "llama": { "server": "...\\llama-server.exe", "port": 8091,
// "models": [{ "name": "bonsai-27b", "path": "...\\model.gguf", "params": "27B", "quant": "PTQ1_0" }] }
// and show up as llama:<name>. Chat goes through llama-server's OpenAI-style /v1/chat/completions.
// The list lives in llama.json next to app.mjs (lilith rewrites config.json on every save, llama.json never).
const LLAMA = { server: '', port: 8091, args: [], models: [], ...(cfg.llama || {}) }
try { Object.assign(LLAMA, JSON.parse(readFileSync(join(HERE, 'llama.json'), 'utf8'))) } catch {}
export const LLAMA_URL = `http://127.0.0.1:${LLAMA.port}`
export const LLAMA_MODELS = (LLAMA.models || []).filter(m => m?.name && m.path).map(m => ({
  name: `llama:${m.name}`, llama: m, size: (() => { try { return statSync(m.path).size } catch { return 0 } })(),
  details: { family: 'llama.cpp', parameter_size: m.params || '?', quantization_level: m.quant || 'gguf' },
}))
export const isLlama = n => typeof n === 'string' && n.startsWith('llama:')
export let llamaProc = null // { child, name, ctx, ready }
export function stopLlama() {
  if (!llamaProc) return false
  try { llamaProc.child.kill() } catch {}
  llamaProc = null
  return true
}
process.on('exit', stopLlama)
// start (or reuse) llama-server for this model and wait until it answers /health
export async function ensureLlama(name, signal) {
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
export function toOpenAI(convo) {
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
