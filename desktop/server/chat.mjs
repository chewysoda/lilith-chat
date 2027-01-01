// chat: one streamed reply
import { readdirSync } from 'node:fs'
import { basename, relative, sep } from 'node:path'
import { spawn } from 'node:child_process'
import { TOOL_NAMES, webTools, runWebTool, webPrompt, sitesNote, LIBRARY_CHARS } from '../web.mjs'
import { checkRoot, codeSystem, codeTools, CODE_TOOL_NAMES, runCodeTool, recentMessages, compactConvo, addHistory, summarize } from '../code.mjs'
import {
  CLAUDE_BIN, DATA, HER_PERSONA, KEEP, LLAMA_URL, OLLAMA, VISUAL_PROMPT, buildConvo, caps, ensureLlama, errorText, fileBlock, imgLabel, imgPath,
  isClaude, isLlama, kfmt, library, loopCut, modelCaps, oneLine, settings, stopLlama, studyPrompt, textToolCalls, toOpenAI,
} from './index.mjs'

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
const CLAUDE_TOOLS = 'Read(./images/**),WebSearch,WebFetch'
// Claude may read its own folder unless told not to, and that's where your chats, settings and phone token are.
// With web access too, a hostile page could ask it to send them somewhere.
export const claudeDenied = () => ['Glob', 'Grep', ...readdirSync(DATA, { withFileTypes: true }).filter(f => f.name !== 'images').map(f => `Read(./${f.name}${f.isDirectory() ? '/**' : ''})`)].join(',')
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
    if (cwd === DATA) args.push('--disallowedTools', claudeDenied())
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

export async function handleChat(req, res, body) {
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

export const MAP_KINDS = ['concept', 'process', 'example', 'formula', 'fact', 'person', 'date', 'cause', 'effect', 'warning']
// The schema doubles as the size limits. Ollama turns it into a grammar: optional children are a free exit (small models
// close the root without a single branch), and unbounded arrays let them run on for minutes. So per level:
// min = children required (0: optional), max = at most this many (0: no deeper level).
const MAP_SIZE = {
  quick:  { min: [3, 2], max: [5, 4, 0], links: 4 },
  normal: { min: [4, 2], max: [7, 5, 4, 0], links: 6 },
  deep:   { min: [5, 3, 1], max: [9, 6, 5, 3], links: 10 },
}
export function mapNode(size, level = 0) {
  const props = { label: { type: 'string' }, note: { type: 'string' }, detail: { type: 'string' }, kind: { type: 'string', enum: MAP_KINDS } }
  const required = ['label', 'note']
  const max = size.max[level] || 0
  if (max) {
    props.children = { type: 'array', maxItems: max, items: mapNode(size, level + 1) }
    if (size.min[level]) { props.children.minItems = size.min[level]; required.push('children') }
  }
  return { type: 'object', properties: props, required }
}
export function mapSchema(detail) {
  const size = MAP_SIZE[detail] || MAP_SIZE.normal
  return { type: 'object', required: ['title', 'root'], properties: {
    title: { type: 'string' }, root: mapNode(size),
    links: { type: 'array', maxItems: size.links, items: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, label: { type: 'string' } }, required: ['from', 'to'] } },
  } }
}
