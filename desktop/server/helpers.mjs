// helpers
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { TOOL_NAMES } from '../web.mjs'
import { IMAGES } from './index.mjs'

export const imgPath = id => { if (!/^[\w-]+\.(png|jpe?g|webp|gif)$/i.test(id)) throw new Error('bad image id'); return join(IMAGES, id) }
export const newId = () => new Date().toISOString().replace(/\D/g, '').slice(0, 14) + '-' + randomBytes(3).toString('hex')
export const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim()
export const kfmt = n => (n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n))
export function loopCut(text) { // small models sometimes repeat a block forever: how much to cut so only one copy stays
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
export function textToolCalls(text, names = TOOL_NAMES) { // tool calls some models print as text instead of making them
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
export function toOpenAI(convo) {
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
export const imgLabel = im => `[${im.label}: ${im.w}×${im.h}${im.note ? `, ${im.note}` : ''}]`
export const fileBlock = f => `\n\n--- file: ${f.name}${f.cut ? ' (cut short to fit)' : ''} ---\n${f.text}\n--- end of ${f.name} ---`

// the chat as Ollama gets it: text, attached files inline, images as base64 (vision models only)
export function buildConvo(messages, vision) {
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
