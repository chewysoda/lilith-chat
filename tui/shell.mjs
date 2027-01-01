// ! shell mode
import { spawn } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { vars, cfg, saveSession } from './index.mjs'

// `!git status` runs the command right here (PowerShell on Windows, your $SHELL elsewhere), shows its
// output in the chat, and hands that output to the model with your next message. It never waits on a reply.
const SHELL_KEEP = 20000 // characters of output kept
const SHELL_CTX = 8000 // characters of it the model gets (the end, where errors usually are)
const SHELL_TIMEOUT = 120000
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g
export function runShell(cmdline) {
  const list = vars.msgs, ch = vars.chat, model = cfg.model
  const m = { role: 'note', content: `$ ${cmdline}`, shell: { cmd: cmdline, out: '', running: true, start: Date.now() } }
  list.push(m); vars.scroll = 0
  const win = process.platform === 'win32'
  const clean = s => s.replace(ANSI_RE, '').replace(/\r\n?/g, '\n')
  return new Promise(resolve => {
    let p
    try {
      // PowerShell 5.1 writes piped output in the console code page (437, 949…): ask for UTF-8 so non-ASCII text survives
      const psCmd = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Text.Encoding]::UTF8; ' + cmdline
      p = spawn(win ? 'powershell.exe' : process.env.SHELL || 'sh', win ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', psCmd] : ['-c', cmdline], { cwd: process.cwd(), windowsHide: true, env: { ...process.env, NO_COLOR: '1' } })
    } catch (e) { Object.assign(m.shell, { out: String(e.message || e), code: -1, running: false }); resolve(); return }
    // one decoder per stream, so a character split across two chunks isn't mangled
    const reader = () => { const dec = new StringDecoder('utf8'); return d => { const s = dec.write(d); if (s && m.shell.out.length < SHELL_KEEP) { m.shell.out = clean(m.shell.out + s).slice(0, SHELL_KEEP); m.content = `$ ${cmdline}\n${m.shell.out}` } } }
    p.stdout.on('data', reader()); p.stderr.on('data', reader())
    // on Windows p.kill() only ends powershell.exe, and anything it started keeps the pipes open: kill the whole tree
    m.shell.kill = () => {
      m.shell.killed = true
      try { if (win && p.pid) spawn('taskkill', ['/T', '/F', '/PID', String(p.pid)], { windowsHide: true }).on('error', () => {}); else p.kill() } catch {}
    }
    const timer = setTimeout(() => { m.shell.timedOut = true; m.shell.kill() }, SHELL_TIMEOUT)
    let over = false
    const done = code => {
      if (over) return
      over = true; clearTimeout(timer)
      Object.assign(m.shell, { running: false, code: code ?? -1, end: Date.now(), out: m.shell.out.trimEnd() })
      delete m.shell.kill
      m.content = `$ ${cmdline}\n${m.shell.out}`
      saveSession(list, ch, model)
      resolve()
    }
    p.on('error', e => { m.shell.out += (m.shell.out ? '\n' : '') + String(e.message || e); done(-1) })
    p.on('close', done)
    // a grandchild that outlives the shell can still hold the pipes open; don't wait on it forever
    p.on('exit', code => setTimeout(() => { p.stdout.destroy(); p.stderr.destroy(); done(code) }, 1000))
  })
}
// the shell output you haven't sent yet (everything after your last message)
export function shellContext(list = vars.msgs) {
  const from = list.findLastIndex(m => m.role === 'user') + 1
  const fence = '```'
  return list.slice(from).filter(m => m.shell && !m.shell.running).map(({ shell: sh }) => {
    const out = sh.out.length > SHELL_CTX ? '…\n' + sh.out.slice(-SHELL_CTX) : sh.out
    const how = sh.code ? ` (exit code ${sh.code}${sh.timedOut ? ', timed out' : ''})` : ''
    return `I ran this in my shell${how}:\n${fence}\n$ ${sh.cmd}\n${out || '(no output)'}\n${fence}`
  }).join('\n\n')
}
