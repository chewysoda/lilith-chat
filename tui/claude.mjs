import { spawn } from 'node:child_process'
import { basename } from 'node:path'
import { hostPath } from '../webcore.mjs'
import { vars, C, CLAUDE_BIN, HER, SNAPSHOT, about, cfg, kfmt, langOf, oneLine, pick, sass, saveCfg, say } from './index.mjs'

// what a Claude Code tool call looks like as one of lilith's step lines
function claudeStep(tool, input = {}) {
  const host = u => { try { return hostPath(u) } catch { return u } }
  if (tool === 'WebSearch') return { name: 'web_search', arg: input.query || '' }
  if (tool === 'WebFetch') return { name: 'fetch_url', arg: host(input.url || '') }
  const arg = input.command ?? input.file_path ?? input.pattern ?? input.path ?? input.url ?? input.description ?? input.prompt ?? ''
  return { name: tool, tool, arg: oneLine(String(arg)).slice(0, 160) }
}

// Claude Code's permission modes, as /perm names them. bypass = no questions (the old behaviour);
// edits = file edits allowed, risky commands refused; plan = it only reads and plans; ask = anything
// that needs permission is refused (headless mode can't ask you), and lilith lists what was refused.
export const PERM_MODES = { bypass: 'bypassPermissions', edits: 'acceptEdits', plan: 'plan', ask: 'default' }
export const permName = () => Object.keys(PERM_MODES).find(k => PERM_MODES[k] === cfg.claudePerm) || 'ask'

// a few lines of what an Edit / Write / MultiEdit does, shown under its step like Claude Code's diff
const DIFF_MAX = 14
function editDiff(tool, input = {}) {
  const lines = s => String(s ?? '').replace(/\r/g, '').split('\n')
  const lang = langOf(input.file_path || input.notebook_path || '')
  let rows = []
  if (tool === 'Write') rows = lines(input.content).map(s => ['+', s])
  else if (tool === 'Edit') rows = [...lines(input.old_string).map(s => ['-', s]), ...lines(input.new_string).map(s => ['+', s])]
  else if (tool === 'MultiEdit') for (const e of input.edits || []) rows.push(...lines(e.old_string).map(s => ['-', s]), ...lines(e.new_string).map(s => ['+', s]))
  else return null
  const add = rows.filter(r => r[0] === '+').length, del = rows.filter(r => r[0] === '-').length
  return { lang, add, del, rows: rows.slice(0, DIFF_MAX).map(([k, s]) => [k, s.slice(0, 400)]), more: Math.max(0, rows.length - DIFF_MAX) }
}

// one reply from Claude, streamed into msg like an Ollama reply.
// asCommand: prompt is a Claude Code slash command (/compact, /context, a skill…). Headless mode only
// runs those when they're the -p argument; piped in, they'd reach the model as plain text.
export function claudeReply(prompt, msg, system, ch = vars.chat, asCommand = false) {
  return new Promise((resolve, reject) => {
    const args = ['-p', ...(asCommand ? [prompt] : []), '--model', msg.model.slice(7), '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--permission-mode', PERM_MODES[permName()]]
    if (permName() !== 'bypass') args.push('--allowedTools', 'WebSearch,WebFetch') // headless can't ask, so without this every search is refused
    if (system) args.push('--append-system-prompt', system)
    if (ch.claude?.sid) args.push('--resume', ch.claude.sid)
    const child = spawn(CLAUDE_BIN, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], cwd: process.cwd() })
    const onAbort = () => { try { child.kill() } catch {} }
    msg.g.ctrl.signal.addEventListener('abort', onAbort, { once: true })
    let buf = '', err = '', result = null, localOut = ''
    const byId = new Map()
    // speed: time spent actually streaming tokens (gaps over 1.5s are tools running or waiting, not generating)
    const tick = () => { const now = Date.now(); if (msg.lastDelta && now - msg.lastDelta < 1500) msg.streamMs = (msg.streamMs || 0) + now - msg.lastDelta; msg.lastDelta = now }
    const thinkDone = () => { if (msg.thinkStart && !msg.thinkEnd) msg.thinkEnd = Date.now() }
    const line = raw => {
      let j
      try { j = JSON.parse(raw) } catch { return }
      // keep the chat's running totals (ctx, window, cost) when the session id comes back
      if (j.session_id && j.type === 'system' && j.subtype === 'init') {
        ch.claude = { ...ch.claude, sid: j.session_id }; msg.claudeModel = j.model
        // the slash commands this Claude Code has (skills and plugins included), for hints and routing
        if (Array.isArray(j.slash_commands) && j.slash_commands.join() !== (cfg.claudeCommands || []).join()) {
          cfg.claudeCommands = j.slash_commands; cfg.claudeTerminalCommands = j.terminal_slash_commands || []
          if (!SNAPSHOT) saveCfg()
        }
      }
      if (j.type === 'rate_limit_event') saveClaudeLimits(j.rate_limit_info)
      // thinking that isn't streamed as text still reports its size: start the clock on it
      if (j.type === 'system' && j.subtype === 'thinking_tokens') {
        if (!msg.thinkStart) msg.thinkStart = Date.now()
        msg.thinkTok = (msg.thinkTokDone || 0) + (j.estimated_tokens || 0)
        if (msg.g.phase !== 'think') say(about(msg.g, 'thinking') || sass(HER.thinking, '✧ thinking…'))
        msg.g.phase = 'think'; vars.lastTokTick = vars.t
      }
      // Claude Code squeezed the conversation (/compact, or on its own when the context is nearly full)
      if (j.type === 'system' && j.subtype === 'compact_boundary') {
        const cm = j.compact_metadata || {}
        msg.compact = { trigger: cm.trigger || 'auto', pre: cm.pre_tokens || 0, post: cm.post_tokens || 0 }
        ch.claude = { ...ch.claude, ctx: cm.post_tokens || ch.claude?.ctx, warned: false }
      }
      // context = what the main conversation sent on its latest API call, plus what came back
      // (subagents have a parent_tool_use_id and their own context, so they don't count)
      if (j.type === 'assistant' && !j.parent_tool_use_id && j.message?.usage) {
        const u = j.message.usage
        msg.claudeCtx = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0)
        msg.claudeOut = u.output_tokens || 0
      }
      if (j.type === 'stream_event') {
        const ev = j.event || {}
        if (ev.type === 'content_block_start' && ev.content_block?.type === 'text' && msg.content && !msg.content.endsWith('\n\n')) msg.content += '\n\n'
        if (ev.type === 'message_stop') msg.thinkTokDone = msg.thinkTok || 0
        if (ev.type === 'content_block_delta') {
          tick()
          const d = ev.delta || {}
          if (d.type === 'thinking_delta' && d.thinking) {
            if (!msg.thinkStart) msg.thinkStart = Date.now()
            if (msg.g.phase !== 'think') say(about(msg.g, 'thinking') || sass(HER.thinking, '✧ thinking…'))
            msg.thinking += d.thinking
            msg.g.phase = 'think'; vars.lastTokTick = vars.t
          }
          if (d.type === 'text_delta' && d.text) {
            if (!msg.firstTok) msg.firstTok = Date.now()
            if (msg.g.phase !== 'answer') say(about(msg.g, 'answer') || sass(HER.answer, pick(['okay, here goes~', 'got it ♡', 'listen to this~'])))
            thinkDone()
            msg.content += d.text
            msg.chunks++
            msg.g.phase = 'answer'; vars.lastTokTick = vars.t
          }
        }
      } else if (j.type === 'assistant') {
        for (const c of j.message?.content || []) {
          if (c.type !== 'tool_use' || byId.has(c.id)) continue
          thinkDone()
          const step = { ...claudeStep(c.name, c.input), status: 'running', info: '' }
          const diff = editDiff(c.name, c.input)
          if (diff) step.diff = diff
          byId.set(c.id, step)
          msg.steps.push(step)
          msg.g.phase = 'tool'; msg.g.tool = c.name; vars.lastTokTick = vars.t
          say(step.name === 'web_search' ? about(msg.g, 'search', { query: step.arg }) || sass(HER.search, 'searching the web~ ⌕') : step.name === 'fetch_url' ? about(msg.g, 'reading', { page: step.arg }) || sass(HER.reading(step.arg || 'a page'), `reading ${step.arg}…`) : `${step.tool.toLowerCase()}… ⚙`)
        }
      } else if (j.type === 'user') {
        const content = j.message?.content
        // a local command's output (/compact, /cost…) comes back as a replayed user message
        if (typeof content === 'string') {
          const m = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/.exec(content)
          if (m) localOut += m[1].trim() + '\n'
        }
        for (const c of Array.isArray(content) ? content : []) {
          const step = c.type === 'tool_result' && byId.get(c.tool_use_id)
          if (!step) continue
          step.status = c.is_error ? 'error' : 'done'
          const text = Array.isArray(c.content) ? c.content.map(x => x.text || '').join(' ') : String(c.content ?? '')
          step.info = c.is_error ? oneLine(text).slice(0, 80) : step.diff ? `+${step.diff.add} −${step.diff.del}` : text ? `${kfmt(text.length)} chars` : ''
        }
      } else if (j.type === 'result') result = j
    }
    child.stdout.on('data', d => {
      buf += d
      let nl
      while ((nl = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1); if (l) line(l) }
    })
    child.stderr.on('data', d => { err += d })
    child.on('error', e => reject(new Error(`couldn't start claude (${CLAUDE_BIN}): ${e.message}`)))
    child.on('close', code => {
      msg.g?.ctrl.signal.removeEventListener('abort', onAbort)
      if (buf.trim()) line(buf.trim())
      thinkDone()
      if (msg.g?.ctrl.signal.aborted) return reject(Object.assign(new Error('stopped'), { name: 'AbortError' }))
      if (!result) return reject(new Error(oneLine(err).slice(0, 300) || `claude exited with code ${code}`))
      if (result.is_error) return reject(new Error(String(result.result || result.subtype || 'claude failed').slice(0, 300)))
      // a command's answer may not stream (/context, /cost): take the final text, or the command's own output
      if (!msg.content.trim()) msg.content = String(result.result || '').trim() || localOut.trim()
      const u = result.usage || {}
      // the window size comes from the main model's entry (subagents may run on another model)
      const mu = result.modelUsage || {}
      const main = mu[msg.claudeModel] || Object.values(mu).sort((a, b) => (b.contextWindow || 0) - (a.contextWindow || 0))[0]
      const window = main?.contextWindow || ch.claude?.window || cfg.claudeWindows?.[msg.model] || null
      if (window) { cfg.claudeWindows = { ...cfg.claudeWindows, [msg.model]: window }; if (!SNAPSHOT) saveCfg() }
      // before: input tokens of every tool round added up, which made the context look far too big
      // a command like /context makes no API call: nothing counted, so the context stays what it was
      const ctx = msg.compact && !msg.claudeCtx ? msg.compact.post
        : msg.claudeCtx || (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0) || ch.claude?.ctx || 0
      msg.stats = {
        // tok/s over the time tokens were streaming, not the whole reply with its tool calls
        eval_count: u.output_tokens || 0, eval_duration: (msg.streamMs > 300 ? msg.streamMs : result.duration_api_ms || result.duration_ms || 1) * 1e6,
        prompt_eval_count: ctx - (msg.claudeOut || 0), ctx, window,
      }
      msg.cost = result.total_cost_usd
      msg.turns = result.num_turns
      msg.denied = (result.permission_denials || []).map(d => `${d.tool_name}${d.tool_input?.command ? ': ' + oneLine(d.tool_input.command).slice(0, 60) : d.tool_input?.file_path ? ': ' + basename(d.tool_input.file_path) : ''}`)
      const c = ch.claude || {}
      ch.claude = { ...c, ctx, window, cost: (c.cost || 0) + (result.total_cost_usd || 0), turns: (c.turns || 0) + 1 }
      resolve()
    })
    child.stdin.end(asCommand ? '' : prompt)
  })
}

// your Claude plan limits, as Claude Code reports them with every reply (rate_limit_event):
// the 5-hour and 7-day windows, how full they are (0–1) and when they reset. Kept in config.json.
function saveClaudeLimits(r) {
  if (!r) return
  const w = r.unifiedWindows || {}
  const win = k => w[k] ? { used: w[k].utilization ?? null, resets: w[k].resetsAt || null, status: w[k].status || '' } : null
  cfg.claudeLimits = { five: win('five_hour') || (r.rateLimitType === 'five_hour' ? { used: null, resets: r.resetsAt, status: r.status } : null), week: win('seven_day'), status: r.status || '', overage: !!r.isUsingOverage, t: Date.now() }
  if (!SNAPSHOT) saveCfg() // test renders never touch config.json
}
// one window for display: null if unknown; used = 0 once its reset time has passed
export function limitNow(lw) {
  if (!lw) return null
  const reset = lw.resets && Date.now() / 1000 >= lw.resets
  return { used: reset ? 0 : lw.used, resets: reset ? null : lw.resets, reset }
}
// "2h 14m", "3d 4h", "12m"
export function untilStr(sec) {
  const m = Math.max(0, Math.round((sec * 1000 - Date.now()) / 60000))
  if (m >= 1440) return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`
  if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`
  return `${m}m`
}
// the open Claude chat's context: { used, max } (max null until Claude has answered once)
export function claudeCtx() {
  return { used: vars.chat.claude?.ctx || 0, max: vars.chat.claude?.window || cfg.claudeWindows?.[cfg.model] || null }
}
export const big = n => (n >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : kfmt(n)) // 1M instead of 1000.0k
export const pctStr = f => f == null ? '?' : `${Math.round(f * 100)}%`
export const levelColor = f => f == null ? C.dim : f >= 0.9 ? C.blood : f >= 0.7 ? C.gold : C.teal

// the message as Claude gets it: attachments by path or inline, and, for a chat that began on
// another model, the conversation so far (Claude's own memory of it starts now)
export function claudePrompt(text, files, past) {
  let prompt = text
  for (const a of files) prompt += a.kind === 'image' ? `\n\n[attached image, read it: ${a.path}]` : `\n\n--- file: ${a.name}${a.cut ? ' (cut short)' : ''} ---\n${a.text}\n--- end of ${a.name} ---`
  if (!vars.chat.claude?.sid) {
    const earlier = past.slice(0, -1).filter(m => (m.role === 'user' || m.role === 'assistant') && m.content)
    if (earlier.length) prompt = 'Earlier in this conversation (with another model):\n\n' +
      earlier.map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join('\n\n') + '\n\n---\n\n' + prompt
  }
  return prompt
}
