// tabs
import { readFileSync, existsSync, statSync } from 'node:fs'
import os from 'node:os'
import { join, basename } from 'node:path'
import { hostPath } from '../webcore.mjs'
import {
  vars, HER, HER_PERSONA, LLAMA_URL, OLLAMA, SNAPSHOT, TOOLS, about, big, caps, cfg, chatFile, claudePrompt, claudeReply, ctxTokens, ensureLlama,
  errorText, info, isClaude, isLlama, kfmt, modelCaps, note, openChat, pctStr, pick, pushHist, readChat, refreshPs, runTool, sass, saveCfg,
  saveSession, say, setMood, shellContext, shortModel, stopLlama, studyPrompt, toOpenAI, webPrompt,
} from './index.mjs'

// Tab 1 is always Claude (Claude Code models only, can't be closed); the others chat with your local models.
// Only the open tab lives in the chat globals (msgs, chat, scroll, input…); the rest wait in tabs[].
// Tabs are remembered in config.json (cfg.tabs, cfg.tab); with "open last chat on start" their chats come back too.
export const tabs = [] // { kind: 'claude'|'chat', model, msgs, chat, scroll, input, cur, ctx }
export let tabIdx = 0
vars.tabHits = [] // where the tabs are on screen, for clicks: { x0, x1, i } (i = -1 is the + button)
export const MAX_TABS = 9
export const blankChat = () => ({ id: null, title: '', titleSet: false, created: 0 })
export const tabKind = () => tabs[tabIdx]?.kind
// the Claude tab only runs Claude; the other tabs only run local models
export const tabAllows = name => !tabs.length || (tabKind() === 'claude' ? isClaude(name) : !isClaude(name))
const localModel = () => [cfg.chatModel, ...info.models.filter(m => !m.claude).map(m => m.name)].find(n => n && !isClaude(n)) || ''
export function chatFromFile(j) {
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
export function saveTabs() {
  if (SNAPSHOT || !tabs.length) return
  cfg.tabs = tabs.map((tb, i) => ({ kind: tb.kind, model: i === tabIdx ? cfg.model : tb.model, chat: (i === tabIdx ? vars.chat : tb.chat)?.id || null, draft: (i === tabIdx ? vars.input : tb.input).join('') || undefined }))
  cfg.tab = tabIdx
  saveCfg()
}
// park the open tab's state in tabs[]
function stashTab() {
  Object.assign(tabs[tabIdx], { msgs: vars.msgs, chat: vars.chat, scroll: vars.scroll, input: vars.input, cur: vars.cur, ctx: info.ctx, model: cfg.model, gen: vars.gen })
}
// bring tab i into the chat globals
function loadTab(i) {
  const tb = tabs[i]
  // its model was removed from Ollama since: fall back to one that's there
  const locals = info.models.filter(m => !m.claude)
  if (tb.kind === 'chat' && locals.length && !locals.some(m => m.name === tb.model)) tb.model = locals.some(m => m.name === cfg.chatModel) ? cfg.chatModel : locals[0].name
  tabIdx = i
  vars.msgs = tb.msgs; vars.gen = tb.gen || null; tb.unread = false // a reply still running there comes back with it
  vars.chat = tb.chat; vars.scroll = tb.scroll; vars.input = tb.input; vars.cur = tb.cur; info.ctx = tb.ctx
  vars.histIdx = -1; vars.find = null; vars.pop = null; vars.undo = []
  cfg.model = tb.model
  if (tb.kind === 'claude') cfg.claudeModel = tb.model
  else if (tb.model) cfg.chatModel = tb.model
  saveTabs()
}
export function switchTab(i) {
  if (!tabs[i] || i === tabIdx) return
  stashTab(); loadTab(i) // a reply keeps running in the tab you leave
  if (tabs[i].kind === 'claude') say(sass(['claude tab. try not to waste the big brain ♱', 'the expensive one. make it count ✧'], 'claude time~ ✦'))
  else say(sass(['back to the locals. cheap and cheerful ♱', 'home-grown models. cute ✧'], `tab ${i + 1}~ ♡`))
}
export function newTab() {
  if (tabs.length >= MAX_TABS) { note(`that's ${MAX_TABS} tabs already. close one first (alt+w).`, true); return }
  const model = localModel()
  stashTab()
  tabs.push(makeTab('chat', model))
  loadTab(tabs.length - 1)
  note(`new tab ✧ ${model ? `chatting with ${model}` : 'no local model yet. /models lists them'} · alt+1–9 switches · alt+w closes`)
}
export function closeTab(i = tabIdx) {
  const tb = tabs[i]
  if (!tb) return
  if (tb.kind === 'claude') { note("the claude tab stays put. it's the whole point.", true); return }
  if (i === tabIdx ? vars.gen : tb.gen) { note(`tab ${i + 1} is still answering. esc stops it first.`, true); return }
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
export function initTabs() {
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
export function lastTurn() {
  const i = vars.msgs.findLastIndex(m => m.role === 'user')
  return i < 0 ? null : { i, text: vars.msgs[i].content, opts: vars.msgs[i].opts || {} }
}
// fenced code blocks in a reply
export const codeBlocks = text => [...text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map(m => m[1].replace(/\n$/, ''))

export function splitThink(m) {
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
    const users = vars.msgs.reduce((a, m, i) => (m.role === 'user' && a.push(i), a), [])
    if (users.length > cfg.memory) from = users[users.length - cfg.memory]
  }
  for (const m of vars.msgs.slice(from)) {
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
        msg.g.phase = 'think'; vars.lastTokTick = vars.t
      }
      if (m.content) {
        if (!msg.firstTok) msg.firstTok = Date.now()
        if (msg.g.phase !== 'answer') say(about(msg.g, 'answer') || sass(HER.answer, pick(['okay, here goes~', 'got it ♡', 'listen to this~'])))
        if (msg.thinkStart && !msg.thinkEnd) msg.thinkEnd = Date.now()
        if (!content && msg.content && !msg.content.endsWith('\n\n')) msg.content += '\n\n'
        content += m.content
        msg.content += m.content
        msg.chunks++
        msg.g.phase = 'answer'; vars.lastTokTick = vars.t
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
    let args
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
export function countFiles(text) {
  if (filesMemo.text !== text) {
    let n = 0
    for (const m of text.matchAll(ATTACH_RE)) { try { if (statSync(attachPath(m).full).isFile()) n++ } catch {} }
    filesMemo = { text, n }
  }
  return filesMemo.n
}
export const kb = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB')

export async function send(text, opts = {}) {
  if (!cfg.model) { note('no model selected. /models lists them, /model <name> picks one.', true); return }
  const attach = findAttachments(text)
  for (const a of attach.filter(a => a.error)) note(`couldn't attach ${a.name}: ${a.error}`, true)
  const files = attach.filter(a => !a.error)
  if (files.some(a => a.kind === 'image') && !(await modelCaps(cfg.model)).includes('vision'))
    note(`${shortModel(cfg.model)} can't see images, so they'll be skipped. try a vision model (qwen4, gemma4, qwen2.5vl).`, true)
  // `!command` output since your last message goes to the model with this one, like Claude Code's bash mode
  const shellCtx = shellContext()
  vars.msgs.push({ role: 'user', content: text, time: Date.now(), opts, ...(files.length ? { attach: files } : {}), ...(shellCtx ? { shellCtx } : {}) })
  const msg = { role: 'assistant', model: cfg.model, content: '', thinking: '', stats: null, start: Date.now(), chunks: 0, steps: [], trail: [] }
  // the reply belongs to this tab, its chat and its message list, even if you switch tabs while it runs
  const tab = tabs[tabIdx], list = vars.msgs, ch = vars.chat, here = () => tabs[tabIdx] === tab || !tab
  const tell = (text, err) => { list.push({ role: 'note', content: text, error: err }); if (here()) vars.scroll = 0 }
  const past = buildHistory()
  vars.msgs.push(msg)
  const g = msg.g = vars.gen = { ctrl: new AbortController(), phase: 'wait', msg, question: text, images: files.filter(a => a.kind === 'image').length, start: Date.now() }
  if (tab) tab.gen = g
  vars.scroll = 0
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
    if (vars.gen === g) vars.gen = null
    if (tab) tab.gen = null
    refreshPs()
    saveSession(list, ch, msg.model)
    // finished in a tab you're not looking at: say which one
    if (!here() && !msg.stopped) { tab.unread = true; const n = tabs.indexOf(tab) + 1; if (n) say(sass([`tab ${n} finished. go look ♱`, `tab ${n} is done, darling ✧`], `tab ${n} is done~ ♡`)) }
  }
}
