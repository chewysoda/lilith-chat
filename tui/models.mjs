// ollama
import { existsSync } from 'node:fs'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { greet } from '../quips.mjs'
import { vars, HER, LLAMA_MODELS, OLLAMA, SNAPSHOT, cfg, chatFile, info, isHer, note, sass, saveCfg, say, setMood, tabAllows, tabKind, tabs } from './index.mjs'

export async function api(path, body) {
  const res = await fetch(OLLAMA + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})
  if (!res.ok) throw new Error(await errorText(res))
  return res.json()
}
export async function errorText(res) {
  const txt = await res.text().catch(() => '')
  try { return JSON.parse(txt).error || txt } catch { return txt || `HTTP ${res.status}` }
}
export async function refreshOllama(first = false) {
  try {
    if (!info.ollama || info.offline) info.ollama = (await api('/api/version')).version
    const tags = await api('/api/tags')
    info.models = [...(tags.models || []).sort((a, b) => a.name.localeCompare(b.name)), ...LLAMA_MODELS, ...CLAUDE_MODELS]
    const wasOffline = info.offline
    info.offline = false
    await refreshPs()
    if (!cfg.model || !info.models.some(m => m.name === cfg.model)) {
      // only models the open tab allows (the Claude tab: Claude; the others: local)
      const pool = info.models.filter(m => tabAllows(m.name))
      const loaded = info.ps.map(p => p.name).find(n => pool.some(m => m.name === n))
      const pref = ['qwen3.5:9b', 'qwen3:8b'].find(n => pool.some(m => m.name === n))
      cfg.model = loaded || pref || pool[0]?.name || ''
      if (tabs.length && cfg.model) { if (tabKind() === 'claude') cfg.claudeModel = cfg.model; else cfg.chatModel = cfg.model }
      saveCfg()
    }
    if (first || wasOffline) {
      note(`connected to ollama v${info.ollama} at ${OLLAMA} · ${info.models.length} models · /help for commands`)
      if (cfg.model) {
        const m = shortModel(cfg.model), recent = cfg.greeted || []
        const hello = greet({ soft: !isHer(), extra: isHer() ? HER.hello(m) : [`hi~ i'm running ${m} for you ♡`], recent })
        cfg.greeted = [hello, ...recent].slice(0, 8); saveCfg()
        say(hello)
      } else say(sass(HER.noModels, 'no models yet… try `ollama pull qwen3:8b`'))
      if (first && cfg.lastChat && existsSync(chatFile(cfg.lastChat)) && !vars.msgs.some(m => m.role === 'user')) note('/resume brings back your last chat')
    }
  } catch {
    if (!info.offline || first) {
      info.offline = true
      if (startOllama()) {
        note(`ollama wasn't running, starting it for you… I'll connect as soon as it's up.`)
        say(sass(HER.waking, 'waking ollama up… ☾'))
      } else {
        note(`can't reach ollama at ${OLLAMA}. start it (ollama serve, or open the Ollama app) and I'll reconnect.`, true)
        say(sass(HER.ollamaDown, "ollama isn't answering… ☾"))
        setMood('worried', 60)
      }
    }
  }
}
// launch a local Ollama once if it isn't running. Prefers the desktop app (keeps its settings
// and tray icon), falls back to `ollama serve`. Left running after lilith closes.
let ollamaLaunched = false
function startOllama() {
  if (ollamaLaunched || SNAPSHOT) return false
  if (!/^(127\.0\.0\.1|localhost|\[::1\])$/.test(new URL(OLLAMA).hostname)) return false
  ollamaLaunched = true
  const dir = join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama')
  const tries = process.platform === 'win32'
    ? [[join(dir, 'ollama app.exe'), []], [join(dir, 'ollama.exe'), ['serve']], ['ollama', ['serve']]]
    : [['ollama', ['serve']]]
  for (const [cmd, args] of tries) {
    if (cmd.includes(dir) && !existsSync(cmd)) continue
    try {
      const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true })
      child.on('error', () => {})
      child.unref()
      return true
    } catch {}
  }
  return false
}
export async function refreshPs() {
  try { info.ps = (await api('/api/ps')).models || [] } catch {}
}
export const modelInfo = name => info.models.find(m => m.name === name)
export const shortModel = n => (n || '').replace(/^hf\.co\/[^/]+\//, '').replace(/-GGUF/i, '')

// ---- claude
// Claude models run through Claude Code (`claude -p`) on your own Claude login: no API key.
// It is full Claude Code: it reads and edits files and runs commands in the folder lilith runs in,
// without asking only after /perm bypass, and searches the web with its own tools.
// Each lilith chat keeps its own Claude conversation (chat.claude.sid) and resumes it every message.
export const CLAUDE_MODELS = ['opus', 'sonnet', 'haiku'].map(m => ({
  name: `claude:${m}`, size: 0, claude: true,
  details: { family: 'claude', parameter_size: 'cloud', quantization_level: 'claude code' },
}))
export const isClaude = n => typeof n === 'string' && n.startsWith('claude:')
export const CLAUDE_BIN = (() => {
  const p = join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude')
  return existsSync(p) ? p : 'claude'
})()
