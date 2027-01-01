// chat state
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, unlinkSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import {
  vars, HER, HERE, SNAPSHOT, blankChat, cfg, chatFromFile, info, sass, saveCfg, saveTabs, say, setMood, splitThink, switchTab, tabIdx, tabs, trunc,
} from './index.mjs'

vars.msgs = [] // the open tab's messages (each tab has its own array) {role: 'user'|'assistant'|'note', content, thinking, model, stats, error, stopped}
vars.gen = null
vars.scroll = 0
vars.lastInput = Date.now()
// what you've sent, newest first; kept across restarts in history.json (up/down, like Claude Code)
const HIST_FILE = join(HERE, 'history.json')
export const HIST_MAX = 500
export const history = SNAPSHOT ? [] : (() => { try { const h = JSON.parse(readFileSync(HIST_FILE, 'utf8')); return Array.isArray(h) ? h.filter(x => typeof x === 'string').slice(0, HIST_MAX) : [] } catch { return [] } })()
export const saveHist = () => { if (!SNAPSHOT) try { writeFileSync(HIST_FILE, JSON.stringify(history.slice(0, HIST_MAX))) } catch {} }
// undo for the input box (ctrl+z or ctrl+_): typing in one burst is one step
vars.undo = []; vars.undoKind = ''; let undoAt = 0
export function snap(kind) {
  const now = Date.now()
  if (kind && kind === vars.undoKind && now - undoAt < 1000) { undoAt = now; return }
  if (vars.undo.at(-1)?.input.join('') !== vars.input.join('')) vars.undo.push({ input: vars.input.slice(), cur: vars.cur })
  if (vars.undo.length > 200) vars.undo.shift()
  vars.undoKind = kind; undoAt = now
}
vars.histIdx = -1
vars.input = [] // code points as strings
vars.cur = 0

export function note(text, err = false) { vars.msgs.push({ role: 'note', content: text, error: err }); vars.scroll = 0 }

// every chat is kept in chats\chat-<id>.json, saved after every reply; ctrl+o (/chats) lists them
const CHAT_DIR = join(HERE, 'chats')
vars.chat = { id: null, title: '', titleSet: false, created: 0 }
export const chatFile = id => join(CHAT_DIR, `chat-${id}.json`)
const newChatId = () => new Date().toISOString().replace(/\D/g, '').slice(0, 14) + '-' + Math.random().toString(36).slice(2, 6)
export const oneLine = s => (s || '').replace(/\s+/g, ' ').trim()
export const titleOf = list => trunc(oneLine(list.find(m => m.role === 'user')?.content) || 'new chat', 60)
const slimMsgs = list => list.filter(m => m.role !== 'note' || (m.shell && !m.shell.running)).map(({ role, content, thinking, model, time, start, end, stats, steps, answer, stopped, error, opts, attach, thinkStart, thinkEnd, thinkTok, compact, denied, cost, shell, shellCtx }) =>
  ({ role, content, thinking, model, time, start, end, stats: stats && { eval_count: stats.eval_count, eval_duration: stats.eval_duration }, steps, answer, stopped, error, opts, attach, thinkStart, thinkEnd, thinkTok, compact, denied, cost, shell, shellCtx }))
function writeChat(data) { mkdirSync(CHAT_DIR, { recursive: true }); writeFileSync(chatFile(data.id), JSON.stringify(data)) }
export function readChat(id) { try { return JSON.parse(readFileSync(chatFile(id), 'utf8')) } catch { return null } }
// saves the open chat, or (from a reply that finished in the background) the chat it belongs to
export function saveSession(list = vars.msgs, ch = vars.chat, model = cfg.model) {
  if (SNAPSHOT) return // test renders never touch your chats
  const slim = slimMsgs(list)
  if (!slim.length) return
  if (!ch.id) { ch.id = newChatId(); ch.created = Date.now() }
  if (!ch.titleSet) ch.title = titleOf(list)
  try {
    writeChat({ ...ch, saved: Date.now(), model, msgs: slim }); recent = null
    if (ch === vars.chat && cfg.lastChat !== ch.id) { cfg.lastChat = ch.id; saveCfg() }
    saveTabs()
  } catch {}
}
export function listChats() {
  let files = []
  try { files = readdirSync(CHAT_DIR).filter(f => /^chat-.+\.json$/.test(f)) } catch {}
  return files.map(f => {
    try {
      const j = JSON.parse(readFileSync(join(CHAT_DIR, f), 'utf8'))
      const ms = j.msgs || []
      return { id: j.id, title: j.title || 'untitled', saved: j.saved || 0, model: j.model || '', n: ms.filter(m => m.role === 'user').length, text: ms.map(m => m.content || '').join(' ').toLowerCase().slice(0, 40000) }
    } catch { return null }
  }).filter(c => c?.id).sort((a, b) => b.saved - a.saved)
}
// the saved chats, newest first, re-read at most every few seconds (the start screen shows the latest)
let recent = null
export function recentChats() {
  if (!recent || Date.now() - recent.t > 4000) recent = { t: Date.now(), list: listChats() }
  return recent.list
}
// previous (older) or next (newer) saved chat, from the one that's open
export function stepChat(dir) {
  const list = listChats()
  const i = list.findIndex(c => c.id === vars.chat.id)
  const target = i < 0 ? (dir > 0 ? list[0] : null) : list[i + dir]
  if (!target) { note(!list.length ? 'no saved chats yet. they appear after the first reply.' : dir > 0 ? 'this is your oldest chat' : i < 0 ? 'this new chat is the newest. ctrl+pgup goes back.' : 'this is your newest chat. /new starts another.'); return }
  const err = openChat(target.id)
  if (err) note(err, true)
}
export function openChat(id) {
  if (vars.gen) return 'still answering. esc stops it first.'
  // already open in another tab: go there, so two tabs never write the same chat
  const other = tabs.findIndex((tb, i) => i !== tabIdx && tb.chat?.id === id)
  if (other >= 0) { switchTab(other); return '' }
  const j = readChat(id)
  if (!j?.msgs) return "couldn't read that chat"
  const loaded = chatFromFile(j)
  vars.msgs.length = 0; vars.scroll = 0
  vars.msgs.push(...loaded.msgs)
  vars.chat = loaded.chat
  info.ctx = vars.chat.claude?.ctx ?? null
  cfg.lastChat = j.id; saveCfg(); saveTabs()
  const n = j.msgs.filter(m => m.role === 'user').length
  note(`opened “${vars.chat.title}” · ${n} message${n === 1 ? '' : 's'} · last saved ${new Date(j.saved).toLocaleString()}`)
  say(sass(HER.resume, 'welcome back~ ♡')); setMood('happy', 25)
  return ''
}
export function newChat() {
  if (vars.gen) vars.gen.ctrl.abort()
  vars.msgs.length = 0; info.ctx = null; vars.scroll = 0
  vars.chat = { id: null, title: '', titleSet: false, created: 0 }
  note('fresh chat ✧'); say(sass(HER.fresh, 'clean slate~ ♡'))
}
export function renameChat(id, title) {
  title = trunc(oneLine(title), 80)
  if (!title) return
  if (id === vars.chat.id || !id) { vars.chat.title = title; vars.chat.titleSet = true; saveSession(); return }
  const j = readChat(id)
  if (j) { j.title = title; j.titleSet = true; writeChat(j) }
  recent = null
}
export function deleteChat(id) {
  try { unlinkSync(chatFile(id)) } catch {}
  recent = null
  if (cfg.lastChat === id) { cfg.lastChat = ''; saveCfg() }
  if (id === vars.chat.id) { vars.chat = { id: null, title: '', titleSet: false, created: 0 }; if (!vars.gen) { vars.msgs.length = 0; info.ctx = null; vars.scroll = 0 } }
  tabs.forEach((tb, i) => { if (i !== tabIdx && tb.chat?.id === id) Object.assign(tb, { chat: blankChat(), msgs: [], scroll: 0, ctx: null }) })
  saveTabs()
}
// a chat as markdown, for copying or saving
export const chatMarkdown = (list, title) => (title ? `# ${title}\n\n` : '') +
  list.filter(m => m.role !== 'note').map(m => m.role === 'user' ? `## you\n\n${m.content}` : `## ${m.model}\n\n${splitThink(m).content}`).join('\n\n') + '\n'
export function exportChat(id) {
  const j = !id || id === vars.chat.id ? { title: vars.chat.title || titleOf(vars.msgs), msgs: vars.msgs } : readChat(id)
  if (!j?.msgs?.length) return null
  mkdirSync(CHAT_DIR, { recursive: true })
  const slug = (j.title || 'chat').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'chat'
  const file = join(CHAT_DIR, `${slug}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.md`)
  writeFileSync(file, chatMarkdown(j.msgs, j.title))
  return file
}
// the old single-chat file (last-session.json) becomes a normal saved chat
export function migrateOldSession() {
  const old = join(CHAT_DIR, 'last-session.json')
  if (!existsSync(old)) return
  try {
    const s = JSON.parse(readFileSync(old, 'utf8'))
    if (s.msgs?.length) {
      const id = new Date(s.saved || Date.now()).toISOString().replace(/\D/g, '').slice(0, 14) + '-old'
      writeChat({ id, title: titleOf(s.msgs), titleSet: false, created: s.saved, saved: s.saved, model: s.msgs.findLast(m => m.model)?.model || '', msgs: s.msgs })
      if (!cfg.lastChat) { cfg.lastChat = id; saveCfg() }
    }
    renameSync(old, join(CHAT_DIR, 'last-session.migrated.json'))
  } catch {}
}
