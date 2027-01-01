// commands
import { writeFileSync } from 'node:fs'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import {
  vars, ENGINE_NAME, HER, LLAMA_URL, PERM_MODES, api, big, cfg, chatMarkdown, claudeCtx, closeTab, codeBlocks, engine, ensureLlama, exportChat, gb,
  info, isClaude, isHer, isLlama, kfmt, lastTurn, limitNow, listChats, llamaProc, modelCaps, newChat, newTab, note, openChat, openPanel, openPop,
  pctStr, permName, pick, placeSparkles, quit, refreshOllama, refreshPs, renameChat, sass, saveCfg, saveSession, saveTabs, say, send, setMood,
  setMouse, shortModel, splitThink, stepChat, stopLlama, switchTab, tabAllows, tabIdx, tabKind, tabs, titleOf, untilStr, when,
} from './index.mjs'

export const COMMANDS = [
  ['/models', 'list your local models'],
  ['/model', '<number|name> switch model'],
  ['/new', 'start a fresh chat (the old one stays in /chats)'],
  ['/tab', '<n|new|close> switch, open or close tabs · tab 1 is claude (alt+1–9, alt+n, alt+w)'],
  ['/usage', 'claude: plan limits (5-hour, 7-day), this chat\'s context and cost (alt+u)'],
  ['/perm', '[bypass|edits|plan|ask] what claude may do without asking'],
  ['/chats', 'your saved chats: open, rename, delete, export (ctrl+o)'],
  ['/rename', '<title> rename this chat'],
  ['/attach', '<file> attach a file or image (or type @path, or drag a file in)'],
  ['/find', '<text> find in this chat (f3 next, shift+f3 back, esc clears)'],
  ['/continue', 'keep going where the last reply stopped'],
  ['/shorter', 'say the last reply again, shorter'],
  ['/simpler', 'explain the last reply more simply'],
  ['/explain', '[what] go deeper on the last reply (or on what you name)'],
  ['/translate', '<language> translate the last reply'],
  ['/tldr', 'one-line summary of the last reply'],
  ['/summarize', 'bullet-point summary of the whole chat'],
  ['/study', '<topic|off> tutor mode: it teaches step by step and checks you understood'],
  ['/teach', '<topic> a lesson from zero, one step at a time'],
  ['/quiz', '[topic] quiz you one question at a time and grade your answers'],
  ['/flashcards', '[topic] question/answer cards from this chat or a topic'],
  ['/notes', 'study notes from this chat (/save keeps them)'],
  ['/settings', 'model, context, memory, temperature, look… (ctrl+s)'],
  ['/system', '<text> set the system prompt (/system off clears it)'],
  ['/think', 'on | off | auto  ask the model to think (thinking models)'],
  ['/search', '<question> search the web first, then answer (or start a message with ?)'],
  ['/web', 'on | always | off  internet tools (always = search every message)'],
  ['/ctx', '[tokens|auto] context window; no value opens the picker (alt+c)'],
  ['/temp', '[0-2|auto] temperature; no value opens the picker (alt+t)'],
  ['/retry', 'ask the last question again (ctrl+r)'],
  ['/edit', 'take back your last message to change it'],
  ['/undo', 'remove your last message and its reply'],
  ['/copy', '[code|all|pick] copy the last reply, its code, the whole chat, or pick a message (ctrl+y)'],
  ['/save', 'save this chat as markdown'],
  ['/resume', 'open your last chat again'],
  ['/prev', 'go back to the previous (older) chat (ctrl+pgup)'],
  ['/next', 'go to the next (newer) chat (ctrl+pgdn)'],
  ['/glass', 'on | off  see-through background'],
  ['/mascot', 'her | classic  pick the mascot'],
  ['/sass', 'on | off  the model answers in her voice too'],
  ['/cursive', 'on | off  italic (slanted) text'],
  ['/mouse', 'toggle mouse wheel scrolling (off = drag selects text)'],
  ['/help', 'show this help'],
  ['/bye', 'say goodbye to her, then close'],
  ['/quit', 'leave right away'],
]
// Claude Code's own slash commands, in the claude tab: /compact, /context, /cost, /init, /review, skills,
// plugin commands… Lilith's commands come first; //name always means Claude Code's version (//model, //help).
// The list comes from Claude Code itself (its init message), so new skills show up on their own.
export const ccCommands = () => cfg.claudeCommands || []
function claudeRoute(cmd) {
  if (tabKind() !== 'claude') return null
  if (cmd.startsWith('//')) return 'claude'
  if (cmd === '/clear') return 'clear'
  if (COMMANDS.some(([c]) => c === cmd) || cmd === '/?' || cmd === '/tabs') return null
  const name = cmd.slice(1)
  if ((cfg.claudeTerminalCommands || []).includes(name)) return 'terminal'
  // before Claude has answered once we don't have its list yet: let it try
  return !ccCommands().length || ccCommands().includes(name) ? 'claude' : null
}
export async function command(line) {
  const [cmd, ...rest] = line.trim().split(/\s+/)
  const arg = rest.join(' ')
  const route = claudeRoute(cmd)
  if (route === 'clear') return command('/new')
  if (route === 'terminal') { note(`${cmd} only works in the real Claude Code terminal. run \`claude\` and type it there.`, true); return }
  if (route === 'claude') {
    if (vars.gen) { note('still answering. esc stops it first.', true); return }
    return send(line.trim().replace(/^\/\//, '/'), { ccCommand: true })
  }
  switch (cmd) {
    case '/perm': {
      if (!arg) { note([`claude permission mode: ${permName()} (${PERM_MODES[permName()]})`, '  bypass  does anything without asking, even if a web page tricks it into it', '  edits   edits files, refuses risky commands', '  plan    only reads and plans, changes nothing', "  ask     searches the web, refuses edits and commands (default; it can't ask you from here)", '', '/perm <mode> to change it · applies from the next message'].join('\n')); break }
      if (!PERM_MODES[arg]) { note(`no mode "${arg}". bypass, edits, plan or ask.`, true); break }
      cfg.claudePerm = PERM_MODES[arg]; saveCfg()
      note(`claude permission mode: ${arg}${arg === 'bypass' ? ' · no questions asked, careful' : ''}`)
      say(sass(arg === 'bypass' ? ['leash off. try not to regret it ♱', 'full access. bold of you ✧'] : ['fine, a leash. responsible of you ♱', 'safety on. boring, but smart ✧'], 'okay~'))
      break
    }
    case '/help': case '/?':
      note(['commands:', ...COMMANDS.map(([c, d]) => `  ${c.padEnd(8)} ${d}`), '',
        'web: ?question or /search forces a search · pasted links are read automatically',
        'keys: enter send · alt+enter or ctrl+j newline · esc stop reply · pgup/pgdn or wheel scroll',
        '      alt+c context picker · alt+t temperature picker (or click the chips above the input)',
        '      ctrl+o chats · ctrl+pgup/pgdn previous/next chat · ctrl+s settings · ctrl+y copy a message',
        '      alt+1–9 tabs (1 = claude) · alt+n new tab · alt+w close tab · click a tab, middle-click closes it',
        ...(tabKind() === 'claude' ? ['', `claude tab: every claude code command works too (${ccCommands().length || 'all'}: /compact, /context, /cost, /init, /review, your skills…).`,
          "      lilith's own command wins a name clash; //name runs claude code's (//model, //help, //usage). tab completes."] : []),
        '      ctrl+r retry · ctrl+t show/hide thinking · ctrl+g her glasses · ctrl+p pat her · ctrl+c quit'].join('\n'))
      break
    case '/usage': {
      const L = cfg.claudeLimits
      const row = (name, lw) => {
        const n = limitNow(lw)
        if (!n) return `  ${name.padEnd(8)} unknown`
        if (n.reset) return `  ${name.padEnd(8)} reset since the last reply · fresh`
        return `  ${name.padEnd(8)} ${pctStr(n.used).padStart(4)} used · resets in ${untilStr(n.resets)} (${new Date(n.resets * 1000).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })})`
      }
      const { used, max } = claudeCtx()
      const cc = tabKind() === 'claude' ? vars.chat.claude : null
      note(['claude usage:',
        L ? row('5-hour', L.five) : '  plan     no data yet. it shows up after claude answers once.',
        ...(L ? [row('7-day', L.week)] : []),
        ...(L ? [`  status   ${L.status || '?'}${L.overage ? ' · using overage' : ''} · as of ${when(L.t)}`] : []),
        '',
        tabKind() === 'claude'
          ? `this chat: context ${used ? `${kfmt(used)} / ${max ? big(max) : '?'} (${max ? pctStr(used / max) : '?'})` : 'empty'}${cc?.turns ? ` · ${cc.turns} repl${cc.turns === 1 ? 'y' : 'ies'} · ~$${(cc.cost || 0).toFixed(2)} api-equivalent` : ''}`
          : 'this tab runs a local model. alt+1 for the claude tab.',
        '',
        'limits are what claude code reported on its last reply. the $ is what it would cost on the api; your plan covers it.'].join('\n'))
      break
    }
    case '/tab': case '/tabs': {
      if (!arg) { note(['tabs:', ...tabs.map((tb, i) => `  ${i === tabIdx ? '✦' : ' '} ${i + 1}. ${tb.kind === 'claude' ? '[claude] ' : ''}${i === tabIdx ? cfg.model : tb.model || 'no model'} · ${(i === tabIdx ? vars.chat : tb.chat).title || 'new chat'}`), '', '/tab <n> switches · /tab new · /tab close'].join('\n')); break }
      if (arg === 'new') newTab()
      else if (arg === 'close') closeTab()
      else if (/^\d+$/.test(arg) && tabs[+arg - 1]) switchTab(+arg - 1)
      else note(`no tab "${arg}". you have ${tabs.length}.`, true)
      break
    }
    case '/models': {
      await refreshOllama()
      if (!info.models.length) { note('no models installed. try: ollama pull qwen3:8b', true); break }
      const loaded = new Set(info.ps.map(p => p.name))
      note(['your models:', ...info.models.map((m, i) => `  ${String(i + 1).padStart(2)}. ${m.name === cfg.model ? '✦' : ' '} ${m.name}  · ${m.details?.parameter_size || '?'} · ${m.details?.quantization_level || '?'} · ${m.claude ? 'your claude plan' : gb(m.size)}${loaded.has(m.name) ? ' · loaded' : ''}`), '', '/model <number> to switch'].join('\n'))
      break
    }
    case '/model': {
      if (!arg) { note(`current model: ${cfg.model || 'none'} (/models lists them)`); break }
      if (!info.models.length) await refreshOllama()
      const n = parseInt(arg, 10)
      const m = String(n) === arg ? info.models[n - 1] : info.models.find(x => x.name === arg) || info.models.find(x => x.name.toLowerCase().includes(arg.toLowerCase()))
      if (!m) { note(`no model matches "${arg}". /models lists them.`, true); break }
      if (m.name === cfg.model) { note(`already using ${m.name}`); break }
      if (!tabAllows(m.name)) { note(tabKind() === 'claude' ? `this is the claude tab, claude models only. alt+n opens a tab for ${m.name}.` : `claude lives in tab 1 (alt+1). this tab is for local models.`, true); break }
      if (vars.gen) vars.gen.ctrl.abort() // the old model is going away: stop its reply
      cfg.model = m.name; if (tabKind() === 'claude') cfg.claudeModel = m.name; else cfg.chatModel = m.name; saveCfg(); saveTabs()
      say(sass(HER.switched(shortModel(m.name)), `switched to ${shortModel(m.name)} ✧`)); setMood('happy', 25)
      switchModel(m.name)
      break
    }
    case '/new': case '/clear':
      newChat()
      break
    case '/chats':
      openPanel('chats')
      break
    case '/settings': case '/set':
      openPanel('settings')
      break
    case '/rename': {
      if (!arg) { note(`this chat is called “${vars.chat.title || titleOf(vars.msgs)}”. /rename <title> changes it.`); break }
      if (!vars.msgs.some(m => m.role === 'user')) { note('say something first, then name the chat'); break }
      renameChat(vars.chat.id, arg); note(`renamed to “${vars.chat.title}”`)
      break
    }
    case '/system':
      if (!arg) note(cfg.system ? `system prompt: ${cfg.system}` : 'no system prompt. /system <text> sets one.')
      else if (arg === 'off' || arg === 'clear') { cfg.system = ''; saveCfg(); note('system prompt cleared') }
      else { cfg.system = arg; saveCfg(); note(`system prompt set: ${arg}`) }
      break
    case '/search': {
      if (!arg) { note('usage: /search <question>  (or start a message with ?)'); break }
      if (vars.gen) { note('still answering. esc stops it.'); break }
      send(arg, { search: arg })
      break
    }
    case '/web': {
      const a = arg.toLowerCase()
      cfg.web = a === 'on' ? true : a === 'off' ? false : a === 'always' ? 'always' : !cfg.web
      saveCfg()
      const ok = (await modelCaps(cfg.model)).includes('tools')
      note(cfg.web ? `internet ${cfg.web === 'always' ? 'always: every message is searched first, and' : 'on:'} the model can search (${ENGINE_NAME[engine]}) and read pages${ok ? '' : `. ${cfg.model} can't call tools, so pick another model`}` : 'internet off')
      say(cfg.web ? sass(HER.webOn, 'ooh, the internet~ ⌕') : sass(HER.webOff, 'offline mode ☾'))
      break
    }
    case '/temp': case '/temperature': {
      if (!arg) { openPop('temperature'); break }
      const v = parseFloat(arg)
      if (/^(auto|default|off)$/i.test(arg)) cfg.temperature = null
      else if (Number.isFinite(v) && v >= 0 && v <= 2) cfg.temperature = Math.round(v * 100) / 100
      else { note('usage: /temp 0.7  (0 = exact … 2 = wild, auto = model default)', true); break }
      saveCfg(); note(`temperature: ${cfg.temperature ?? 'model default'}`)
      break
    }
    case '/ctx': {
      if (!arg) { openPop('ctx'); break }
      if (!arg) { note(`context window: ${cfg.ctx ? cfg.ctx + ' tokens' : 'model default'}`); break }
      const n = parseInt(arg.replace(/k$/i, '000'), 10)
      cfg.ctx = arg === 'auto' || arg === 'default' ? null : Number.isFinite(n) && n >= 1024 ? n : cfg.ctx
      saveCfg()
      note(`context window: ${cfg.ctx ? cfg.ctx + ' tokens' : 'model default'} (applies on the next message; bigger uses more VRAM)`)
      break
    }
    case '/think': {
      const a = arg.toLowerCase()
      cfg.think = a === 'on' ? true : a === 'off' ? false : a === 'auto' ? null : cfg.think === false ? true : false
      saveCfg()
      note(`thinking: ${cfg.think === null ? 'auto (model default)' : cfg.think ? 'on' : 'off'}`)
      break
    }
    case '/copy': {
      if (/^(pick|msg|message)/i.test(arg)) { openPanel('copy'); break }
      if (/^all/i.test(arg)) {
        if (!vars.msgs.some(m => m.role === 'user')) { note('nothing to copy yet'); break }
        const ok = await copyText(chatMarkdown(vars.msgs, vars.chat.title || titleOf(vars.msgs)))
        note(ok ? 'copied the whole chat as markdown ✧' : 'could not reach the clipboard', !ok)
        break
      }
      const last = [...vars.msgs].reverse().find(m => m.role === 'assistant' && m.content)
      if (!last) { note('nothing to copy yet'); break }
      let text = splitThink(last).content, what = 'the last reply'
      if (/^code/i.test(arg)) {
        const blocks = codeBlocks(text)
        if (!blocks.length) { note('the last reply has no code block'); break }
        text = blocks.at(-1); what = `the code block (${text.split('\n').length} lines)`
      }
      const ok = await copyText(text)
      note(ok ? `copied ${what} ✧` : 'could not reach the clipboard', !ok)
      break
    }
    case '/retry': case '/edit': case '/undo': {
      if (vars.gen) { note('still answering. esc stops it first.'); break }
      const lt = lastTurn()
      if (!lt) { note('nothing to ' + cmd.slice(1) + ' yet'); break }
      vars.msgs.splice(lt.i) // your last message, its reply and anything after
      info.ctx = null; vars.scroll = 0
      if (cmd === '/retry') { say(sass(HER.retry, 'one more try~ ✧')); send(lt.text, lt.opts) }
      else if (cmd === '/edit') { vars.input = Array.from((lt.opts.search ? '?' : '') + lt.text); vars.cur = vars.input.length; say(sass(HER.edit, 'fix it up~ ♡')) }
      else { note('removed your last message and its reply'); saveSession(); say(sass(HER.undo, 'poof~ gone ✧')) }
      break
    }
    case '/attach': {
      if (!arg) { note('usage: /attach <path>  · or put @path in a message, or drag a file into the window'); break }
      const q = /\s/.test(arg) && !arg.startsWith('"') ? `@"${arg}"` : '@' + arg.replace(/^@/, '')
      vars.input = Array.from(q + ' '); vars.cur = vars.input.length
      note('attached on your next message. type your question after it.')
      break
    }
    case '/find': case '/search-chat': {
      if (!arg) { if (vars.find) { vars.find.step = 1; vars.find.jump = true } else note('usage: /find <text>'); break }
      vars.find = { term: arg.toLowerCase(), pos: -1, step: 0, jump: true, count: null }
      break
    }
    case '/continue': case '/shorter': case '/simpler': case '/explain': case '/translate': case '/tldr': case '/summarize': {
      if (vars.gen) { note('still answering. esc stops it first.'); break }
      if (!vars.msgs.some(m => m.role === 'assistant' && m.content)) { note('nothing to follow up on yet'); break }
      if (cmd === '/translate' && !arg) { note('usage: /translate <language>, e.g. /translate hindi'); break }
      const ask = {
        '/continue': 'Continue exactly where you stopped. Do not repeat anything you already wrote.',
        '/shorter': 'Say that again, much shorter. Keep only what matters.',
        '/simpler': "Explain that again more simply, as if I'm new to the topic. Use an example.",
        '/explain': arg ? `Explain this in more detail: ${arg}` : 'Go deeper on your last answer: explain the reasoning and the parts you skipped.',
        '/translate': `Translate your last answer into ${arg}. Reply with only the translation.`,
        '/tldr': 'Give me a one-line TL;DR of your last answer.',
        '/summarize': 'Summarize our whole conversation so far in a few short bullet points: what we covered and what was decided.',
      }[cmd]
      send(ask)
      break
    }
    case '/study': {
      if (!arg) { note(cfg.study ? `studying ${cfg.study}. /teach, /quiz and /flashcards use it. /study off ends it.` : 'usage: /study <topic>, e.g. /study organic chemistry'); break }
      if (arg === 'off' || arg === 'stop') { cfg.study = ''; saveCfg(); note('study mode off'); say(sass(HER.studyOff, 'study break~ ☾')); break }
      cfg.study = arg; saveCfg()
      note(`study mode: ${arg}. the model tutors you now (in every tab). try /teach, /quiz, /flashcards, /notes. /study off ends it.`)
      say(sass(HER.study(arg), `let's learn ${arg} together~ ✧`))
      break
    }
    case '/teach': case '/quiz': case '/flashcards': case '/notes': {
      if (vars.gen) { note('still answering. esc stops it first.'); break }
      const hasChat = vars.msgs.some(m => m.role === 'assistant' && m.content)
      // what it's about: the topic you name, else this chat, else the /study topic
      const about = arg || (hasChat ? 'what we have covered in this conversation' : cfg.study)
      if (cmd === '/teach' && !(arg || cfg.study)) { note('usage: /teach <topic>, e.g. /teach recursion'); break }
      if (cmd === '/notes' && !hasChat) { note('nothing to take notes on yet. chat first, or /teach <topic>'); break }
      if (!about) { note(`usage: ${cmd} <topic>, or use it after chatting about something`); break }
      await send({
        '/teach': `Teach me ${arg || cfg.study} from zero. Start with the single most important idea, explain it simply with an example, then stop and ask me one question to check I understood before moving on. Go one step at a time and wait for my answer each time.`,
        '/quiz': `Quiz me on ${about}. Ask one question at a time and wait for my answer. After each answer, say whether I was right, correct me briefly if not, then ask the next question. Mix easy and harder questions. After 5 questions, give my score and tell me what to review.`,
        '/flashcards': `Make 10 flashcards on ${about}. One per line, exactly in the form "Q: … | A: …". Keep each answer short. Cover the most important facts and ideas, nothing else.`,
        '/notes': `Turn ${arg ? arg + ' as we discussed it' : 'this conversation'} into concise study notes in markdown: a heading per topic, the key ideas as short bullets, important terms in bold with one-line definitions, and a short "remember" list at the end.`,
      }[cmd], { query: cmd === '/notes' ? '' : arg || (hasChat ? '' : cfg.study) }) // /web always searches the topic, not the instructions
      break
    }
    case '/prev': case '/back': case '/previous':
      stepChat(1); break
    case '/next':
      stepChat(-1); break
    case '/resume': {
      if (vars.gen) { note('still answering. esc stops it first.'); break }
      const list = listChats()
      const id = list.find(c => c.id === cfg.lastChat && c.id !== vars.chat.id)?.id || list.find(c => c.id !== vars.chat.id)?.id
      if (!id) { note('no saved chat yet. chats are kept after every reply.'); break }
      const err = openChat(id)
      if (err) note(err, true)
      break
    }
    case '/mascot': {
      const a = arg.toLowerCase()
      cfg.mascot = a === 'classic' || a === 'her' ? a : isHer() ? 'classic' : 'her'
      saveCfg(); vars.fullRedraw = true
      if (!isHer()) placeSparkles(vars.sprite)
      say(isHer() ? 'miss me? obviously ♱' : 'hi again~ ♡')
      break
    }
    case '/cursive': {
      const a = arg.toLowerCase()
      cfg.cursive = a === 'on' ? true : a === 'off' ? false : !cfg.cursive
      saveCfg(); vars.fullRedraw = true
      note(cfg.cursive ? 'italics on: slanted text' : 'italics off: everything upright')
      break
    }
    case '/sass': {
      const a = arg.toLowerCase()
      cfg.sass = a === 'on' ? true : a === 'off' ? false : !cfg.sass
      saveCfg()
      note(cfg.sass ? 'sass on: the model answers in her voice (and swears). /sass off to go polite.' : 'sass off: normal answers')
      say(cfg.sass ? 'oh hell yes. my turn to talk ♱' : 'fine. professional mode. boring.')
      break
    }
    case '/glass': {
      const a = arg.toLowerCase()
      cfg.glass = a === 'on' ? true : a === 'off' ? false : !cfg.glass
      saveCfg(); vars.fullRedraw = true
      note(cfg.glass ? 'glass on: the background is see-through (in the lilith terminal profile)' : 'glass off: solid background')
      break
    }
    case '/save': {
      const file = exportChat(vars.chat.id)
      note(file ? `saved to ${file}` : 'nothing to save yet', !file)
      break
    }
    case '/mouse':
      cfg.mouse = !cfg.mouse; saveCfg(); setMouse()
      note(cfg.mouse ? 'mouse on: the wheel scrolls (hold shift to select text)' : 'mouse off: drag selects text, pgup/pgdn scroll')
      break
    case '/bye': case '/goodbye': case '/gn': {
      if (vars.gen) vars.gen.ctrl.abort()
      saveSession()
      const line = sass(HER.bye, pick(['bye bye~ come back soon ♡', 'see you later~ ♡', 'nap time for me~ ✧']))
      say(line); setMood('patted', 30)
      note(`${line}  · closing…`)
      vars.byeLine = line
      setTimeout(quit, 1800)
      break
    }
    case '/quit': case '/exit': case '/q':
      quit(); break
    default:
      note(`unknown command ${cmd}. /help lists them.`, true)
  }
}
// Unload every other model from memory (frees VRAM for the new one), then load the new one so the first reply is quick.
export async function switchModel(name) {
  if (isClaude(name)) { note(`switched to ${name} · runs through Claude Code on your Claude login, with full access to files and commands in ${process.cwd()}`); return }
  if (isLlama(name)) {
    note(`switched to ${name} · starting llama-server and loading it into VRAM (ollama's models are unloaded first)…`)
    try {
      await ensureLlama(name)
      note(`${shortModel(name)} is ready · llama.cpp at ${LLAMA_URL} · ctx ${kfmt(llamaProc?.ctx || cfg.ctx)}`)
    } catch (e) { note(`couldn't load ${name}: ${e.message}`, true) }
    return
  }
  if (stopLlama()) note('stopped llama-server to free its VRAM')
  await refreshPs()
  const old = info.ps.map(p => p.name).filter(n => n !== name)
  const freed = []
  for (const n of old) {
    try { await api('/api/generate', { model: n, keep_alive: 0 }); freed.push(shortModel(n)) } catch {}
  }
  note(`switched to ${name}${freed.length ? ` · unloaded ${freed.join(', ')}` : ''} · loading…`)
  try {
    await api('/api/generate', { model: name, ...(cfg.ctx ? { options: { num_ctx: cfg.ctx } } : {}), ...(cfg.keep_alive != null ? { keep_alive: cfg.keep_alive } : {}) })
    await refreshPs()
    const p = info.ps.find(x => x.name === name)
    const pct = p?.size ? Math.round((p.size_vram / p.size) * 100) : 100
    note(`${shortModel(name)} is ready${pct < 100 ? ` (${pct}% on the GPU, the rest on the CPU, so it will be slower; /ctx 8192 may help)` : ' · 100% GPU'}`)
  } catch (e) {
    note(`couldn't load ${name}: ${e.message}`, true)
  }
}
export function copyText(text) {
  return new Promise(res => {
    if (process.platform !== 'win32') return res(false)
    const tmp = join(os.tmpdir(), 'lilith-copy.txt')
    writeFileSync(tmp, text, 'utf8')
    execFile('powershell', ['-NoProfile', '-Command', `Get-Content -Raw -Encoding UTF8 -LiteralPath '${tmp}' | Set-Clipboard`], { windowsHide: true }, err => res(!err))
  })
}
