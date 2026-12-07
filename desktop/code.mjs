// code mode: lilith works inside a project folder. She gets tools to read, write and edit its files (and run
// commands, if you allow it), and the project keeps its own memory in <folder>/.lilith/:
//   history.jsonl  one line per finished task: what was asked, which files changed, what was done
//   notes.md       lasting facts about the project (stack, decisions, conventions), written by you or the model
// Each request is sent with that memory and a map of the files and how they import each other, plus only the
// last couple of exchanges, so a long chat doesn't crowd out or confuse the work.
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, existsSync, readdirSync, statSync, rmSync } from 'node:fs'
import { join, resolve, relative, dirname, extname, basename, sep, parse as parsePath } from 'node:path'
import { spawn } from 'node:child_process'
import os from 'node:os'

const SKIP_DIRS = new Set(['node_modules', '.git', '.lilith', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit', 'target', '__pycache__',
  '.venv', 'venv', 'env', '.gradle', '.idea', '.vscode', 'coverage', '.cache', '.parcel-cache', '.turbo', 'bin', 'obj'])
const TEXT_EXT = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.vue', '.svelte', '.astro', '.html', '.htm', '.css', '.scss', '.sass', '.less',
  '.json', '.md', '.txt', '.py', '.rb', '.php', '.java', '.kt', '.kts', '.c', '.h', '.cpp', '.hpp', '.cc', '.cs', '.go', '.rs', '.swift', '.dart',
  '.lua', '.sh', '.ps1', '.bat', '.cmd', '.sql', '.yml', '.yaml', '.toml', '.ini', '.xml', '.svg', '.gradle', '.env.example', '.gitignore', ''])
const MAX_FILES = 3000
const READ_MAX = 30000

const posix = p => p.split(sep).join('/')
const lines = s => (s.match(/\n/g) || []).length + (s && !s.endsWith('\n') ? 1 : 0)
const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim()

export function checkRoot(root) {
  root = String(root || '').trim().replace(/^"(.*)"$/, '$1')
  if (!root) throw new Error('no project folder picked')
  root = resolve(root)
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error(`no such folder: ${root}`)
  if (parsePath(root).root === root || root.toLowerCase() === os.homedir().toLowerCase()) throw new Error('pick a project folder, not a whole drive or your home folder')
  return root
}
function inside(root, p) {
  const full = resolve(root, String(p || '.').replace(/^[/\\]+/, ''))
  const rel = relative(root, full)
  if (rel.startsWith('..') || resolve(rel) === rel) throw new Error(`${p} is outside the project folder`)
  if (rel.split(sep)[0] === '.git') throw new Error("lilith doesn't touch .git directly. Use git commands instead.")
  return full
}

// ---------------------------------------------------------------- the file map
function walk(root) {
  const out = []
  const go = dir => {
    let ents = []
    try { ents = readdirSync(dir, { withFileTypes: true }) } catch { return }
    ents.sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1))
    for (const e of ents) {
      if (out.length >= MAX_FILES) return
      const full = join(dir, e.name)
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) go(full) }
      else if (e.isFile()) out.push(full)
    }
  }
  go(root)
  return out
}
const isText = f => TEXT_EXT.has(extname(f).toLowerCase()) || /^(readme|license|makefile|dockerfile|procfile)$/i.test(basename(f))

const RESOLVE_EXT = ['', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.vue', '.svelte', '.json', '.css', '/index.js', '/index.ts', '/index.tsx', '/index.mjs']
function refsOf(file, src) {
  const ext = extname(file).toLowerCase(), refs = []
  if (/^\.(m?c?[jt]sx?|vue|svelte|astro)$/.test(ext)) {
    for (const m of src.matchAll(/(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*\(?\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g)) refs.push(m[1] || m[2] || m[3])
  }
  if (/^\.(html?|vue|svelte|astro)$/.test(ext)) for (const m of src.matchAll(/\b(?:src|href)\s*=\s*["']([^"'#?]+)/g)) refs.push(m[1])
  if (/^\.(css|scss|sass|less)$/.test(ext)) for (const m of src.matchAll(/@import\s+(?:url\()?\s*['"]?([^'")\s;]+)|url\(\s*['"]?([^'")]+)/g)) refs.push(m[1] || m[2])
  if (ext === '.py') for (const m of src.matchAll(/^\s*(?:from\s+(\.*[\w.]*)\s+import|import\s+([\w.]+))/gm)) refs.push('py:' + (m[1] || m[2]))
  return refs.filter(r => r && !/^(https?:|data:|mailto:|\/\/|#)/.test(r))
}
function defsOf(file, src) {
  const ext = extname(file).toLowerCase(), out = []
  const add = n => { if (n && !out.includes(n)) out.push(n) }
  if (/^\.(m?c?[jt]sx?)$/.test(ext)) {
    for (const m of src.matchAll(/^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function\*?|class)\s+([A-Za-z_$][\w$]*)/gm)) add(m[1])
    for (const m of src.matchAll(/^export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) add(m[1])
  } else if (ext === '.py') for (const m of src.matchAll(/^(?:def|class|async def)\s+(\w+)/gm)) add(m[1])
  else if (/^\.(go|rs|java|kt|cs|swift|dart|rb|php|c|cpp|h|hpp)$/.test(ext)) for (const m of src.matchAll(/^\s*(?:pub\s+)?(?:func|fn|class|struct|interface|enum|def|function)\s+(?:\([^)]*\)\s*)?(\w+)/gm)) add(m[1])
  else if (/^\.html?$/.test(ext)) { const t = /<title>([^<]{1,60})<\/title>/i.exec(src); if (t) add(`"${t[1].trim()}"`) }
  return out.slice(0, 10)
}

export function projectGraph(root) {
  const files = walk(root)
  const rels = files.map(f => posix(relative(root, f)))
  const known = new Set(rels)
  const nodes = []
  for (let i = 0; i < files.length; i++) {
    const f = files[i], rel = rels[i]
    const node = { path: rel, size: 0, lines: 0, deps: [], defs: [] }
    try { node.size = statSync(f).size } catch {}
    if (isText(f) && node.size < 400000) {
      let src = ''
      try { src = readFileSync(f, 'utf8') } catch {}
      node.lines = lines(src)
      node.defs = defsOf(f, src)
      for (const r of refsOf(f, src)) {
        let hit = ''
        if (r.startsWith('py:')) {
          const mod = r.slice(3), dots = /^\.*/.exec(mod)[0].length
          const base = dots ? posix(join(dirname(rel), ...Array(Math.max(0, dots - 1)).fill('..'))) : ''
          const p = posix(join(base, mod.slice(dots).replace(/\./g, '/')))
          hit = [p + '.py', p + '/__init__.py'].find(c => known.has(c.replace(/^\.\//, ''))) || ''
        } else {
          const base = r.startsWith('/') ? r.slice(1) : posix(join(dirname(rel), r))
          if (!r.startsWith('.') && !r.startsWith('/') && !/\.\w+$/.test(r)) continue // a package, not a file
          hit = RESOLVE_EXT.map(e => posix(join(base + e))).find(c => known.has(c)) || ''
        }
        if (hit && hit !== rel && !node.deps.includes(hit)) node.deps.push(hit)
      }
    }
    nodes.push(node)
  }
  const users = new Map()
  for (const n of nodes) for (const d of n.deps) { if (!users.has(d)) users.set(d, []); users.get(d).push(n.path) }
  for (const n of nodes) n.usedBy = users.get(n.path) || []
  return { nodes, truncated: files.length >= MAX_FILES }
}

// the map as the model reads it, cut to fit the budget: files with what they define and what they use
function graphText(g, budget) {
  const line = n => `${n.path}${n.lines ? ` (${n.lines} lines)` : ''}${n.defs.length ? ` defines ${n.defs.join(', ')}` : ''}${n.deps.length ? ` → uses ${n.deps.join(', ')}` : ''}`
  let text = g.nodes.map(line).join('\n')
  if (text.length > budget) { // too big: the files that matter most in full, the rest just listed by folder
    const rank = [...g.nodes].sort((a, b) => (b.usedBy.length + b.deps.length) - (a.usedBy.length + a.deps.length))
    const keep = new Set(), parts = []
    let used = 0
    for (const n of rank) { const l = line(n); if (used + l.length > budget * 0.7) break; keep.add(n.path); used += l.length + 1 }
    parts.push(g.nodes.filter(n => keep.has(n.path)).map(line).join('\n'))
    const dirs = new Map()
    for (const n of g.nodes) if (!keep.has(n.path)) { const d = n.path.includes('/') ? n.path.slice(0, n.path.lastIndexOf('/')) : '.'; dirs.set(d, (dirs.get(d) || 0) + 1) }
    if (dirs.size) parts.push('other files: ' + [...dirs].map(([d, k]) => `${d}/ (${k})`).join(', '))
    text = parts.join('\n').slice(0, budget)
  }
  return text + (g.truncated ? `\n(only the first ${MAX_FILES} files were mapped)` : '')
}

// ---------------------------------------------------------------- memory: history and notes
const memDir = root => join(root, '.lilith')
function ensureMem(root) {
  const d = memDir(root)
  if (!existsSync(d)) {
    mkdirSync(d, { recursive: true })
    writeFileSync(join(d, '.gitignore'), '*\n')
  }
  return d
}
export function readHistory(root, limit = 200) {
  try {
    return readFileSync(join(memDir(root), 'history.jsonl'), 'utf8').split('\n').filter(Boolean).slice(-limit).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  } catch { return [] }
}
export function addHistory(root, entry) { appendFileSync(join(ensureMem(root), 'history.jsonl'), JSON.stringify({ t: Date.now(), ...entry }) + '\n') }
export function clearHistory(root) { rmSync(join(memDir(root), 'history.jsonl'), { force: true }) }
export const readNotes = root => { try { return readFileSync(join(memDir(root), 'notes.md'), 'utf8') } catch { return '' } }
export function writeNotes(root, text) { writeFileSync(join(ensureMem(root), 'notes.md'), String(text || '').trim() + '\n') }

// what the dialog shows: the memory, and the map
export function projectInfo(root) {
  const g = projectGraph(root)
  return { root, name: basename(root), history: readHistory(root, 100).reverse(), notes: readNotes(root), files: g.nodes, truncated: g.truncated,
    preview: g.nodes.find(n => /^(index\.html?|public\/index\.html|src\/index\.html|dist\/index\.html)$/i.test(n.path))?.path || '' }
}

// the summary that goes into the history: the answer without code, cut short
export function summarize(answer) {
  return oneLine(String(answer || '').replace(/```[\s\S]*?(```|$)/g, ' ').replace(/[#*_`>]/g, '')).slice(0, 420)
}

// ---------------------------------------------------------------- the prompt
export function codeSystem(root, { run, ctx = 16384, claude = false }) {
  const budget = Math.max(3000, Math.round(ctx * 4 * 0.22))
  const notes = readNotes(root).trim()
  const hist = readHistory(root, 12)
  const g = projectGraph(root)
  const histText = hist.map(h => `- ${new Date(h.t).toISOString().slice(0, 16).replace('T', ' ')} asked: ${oneLine(h.request).slice(0, 200)}${h.files?.length ? `\n  changed: ${h.files.slice(0, 12).join(', ')}${h.files.length > 12 ? ` (+${h.files.length - 12})` : ''}` : ''}${h.summary ? `\n  result: ${h.summary}` : ''}`).join('\n')
  const tools = claude ? '' : `
Your tools: list_files, read_file, write_file, edit_file, search_code, file_graph, remember${run ? ', run_command' : ''}, and the web tools if you need documentation.`
  return `You are lilith in code mode: a careful software engineer working directly in the user's project folder, ${root}. You build and change software and websites by editing the real files.${tools}

How to work:
- Look before you change: read the files you will touch (and what uses them, see the map below) before editing.
- Prefer small exact edits (edit_file) to rewriting whole files. Write a whole file only when it is new or mostly changing.
- Keep the project's existing style, structure and libraries. Don't add dependencies unless they are needed, and say so when you do.
- For a new website with no other instructions: plain index.html, style.css and script.js, responsive, no build step.
- Finish the job: no placeholder code, no "TODO: implement". If something can't be done, say what and why.
${run ? '- You can run commands in the project folder (installs, builds, tests, git). Run the tests or a build after changes when the project has them, and fix what fails.\n' : '- You can\'t run commands. When something needs running (installs, builds), tell the user the exact command.\n'}- Use remember to save lasting facts about the project (stack, decisions, conventions, how to run it) so later tasks know them. Don't save one-off details.
- The file contents are on disk: in your final reply, don't paste whole files. Say briefly what you changed, file by file, and how to run or see it.
- Only the last couple of messages of the chat are included. The project notes and history below are the memory of earlier work: trust them, and read files when you need details.

## Project notes (.lilith/notes.md)
${notes || '(none yet)'}

## Recent work on this project (oldest first)
${histText || '(nothing yet: this is the first task here)'}

## Files and how they connect
${graphText(g, budget) || '(the folder is empty)'}`
}

// only the tail of the chat goes to the model in code mode: the project memory carries the rest
export function recentMessages(messages, keep = 2) {
  const last = messages.at(-1)
  const earlier = messages.slice(0, -1).filter(m => (m.role === 'user' || m.role === 'assistant') && m.content && !m.error)
  const tail = []
  for (let i = earlier.length - 1, pairs = 0; i >= 0 && pairs < keep; i--) {
    const m = earlier[i]
    tail.unshift(m.role === 'assistant' ? { role: 'assistant', content: m.content.length > 2000 ? m.content.slice(0, 2000) + '\n…' : m.content } : { ...m, images: [], files: [] })
    if (m.role === 'user') pairs++
  }
  if (tail[0]?.role === 'assistant') tail.shift()
  return [...tail, last]
}

// ---------------------------------------------------------------- tools
const fn = (name, description, properties, required = []) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } })
const str = description => ({ type: 'string', description })
export const CODE_TOOLS = [
  fn('list_files', 'List the files and folders in a folder of the project (recursively, skipping node_modules and build output).', { dir: str('folder relative to the project root; "." for the root') }),
  fn('read_file', 'Read a text file of the project, with line numbers. For big files, read a range of lines.', { path: str('file path relative to the project root'), start_line: { type: 'integer', description: 'first line (optional)' }, end_line: { type: 'integer', description: 'last line (optional)' } }, ['path']),
  fn('write_file', 'Create a file, or replace a whole file, with this content. Folders are created as needed.', { path: str('file path relative to the project root'), content: str('the complete file content') }, ['path', 'content']),
  fn('edit_file', 'Change part of a file: replaces old_text, which must appear exactly once in the file (copy it exactly, with its indentation), with new_text.', { path: str('file path relative to the project root'), old_text: str('the exact text to replace'), new_text: str('the text to put there instead'), replace_all: { type: 'boolean', description: 'replace every occurrence instead of exactly one' } }, ['path', 'old_text', 'new_text']),
  fn('search_code', 'Search the project\'s text files for a word or regular expression. Returns matching lines as path:line: text.', { pattern: str('text or regular expression to find'), path: str('limit to this folder or file (optional)') }, ['pattern']),
  fn('file_graph', 'Show how a file connects to the rest of the project: what it imports or links, what imports or links it, and what it defines.', { path: str('file path relative to the project root') }, ['path']),
  fn('remember', 'Save a lasting fact about this project to its notes (stack, a decision, a convention, how to run it), so later tasks know it.', { note: str('one short fact') }, ['note']),
  fn('run_command', 'Run a shell command in the project folder (PowerShell on Windows) and get its output. For installs, builds, tests, git. Not for servers that never exit.', { command: str('the command') }, ['command']),
]
export const CODE_TOOL_NAMES = new Set(CODE_TOOLS.map(t => t.function.name))
export const codeTools = run => CODE_TOOLS.filter(t => run || t.function.name !== 'run_command')

const numbered = (text, from = 1) => text.split('\n').map((l, i) => `${String(from + i).padStart(5)}  ${l}`).join('\n')
function runCommand(root, command, signal) {
  return new Promise(resolvePromise => {
    const win = process.platform === 'win32'
    const child = spawn(win ? 'powershell.exe' : 'sh', win ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command] : ['-c', command], { cwd: root, windowsHide: true, env: { ...process.env, CI: '1', FORCE_COLOR: '0' } })
    let out = ''
    const add = d => { out += d; if (out.length > 200000) out = out.slice(-100000) }
    child.stdout.on('data', add); child.stderr.on('data', add)
    const kill = () => { try { win ? spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }) : child.kill('SIGKILL') } catch {} }
    const timer = setTimeout(() => { out += '\n[stopped after 3 minutes]'; kill() }, 180000)
    signal?.addEventListener('abort', kill, { once: true })
    child.on('error', e => { clearTimeout(timer); resolvePromise({ code: -1, out: String(e.message) }) })
    child.on('close', code => { clearTimeout(timer); signal?.removeEventListener('abort', kill); resolvePromise({ code, out: out.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '') }) })
  })
}

// run one code tool; step ({ name, arg, status, info }) is updated for the UI, changed collects edited files
export async function runCodeTool(tc, step, { root, run, changed, signal }) {
  const name = tc.function?.name
  let a = tc.function?.arguments || {}
  if (typeof a === 'string') { try { a = JSON.parse(a) } catch { a = {} } }
  step.name = name
  try {
    if (name === 'list_files') {
      const dir = inside(root, a.dir || '.')
      step.arg = posix(relative(root, dir)) || '.'
      const all = walk(dir).map(f => posix(relative(root, f)))
      step.status = 'done'; step.info = `${all.length} files`
      return all.length ? all.slice(0, 400).join('\n') + (all.length > 400 ? `\n… and ${all.length - 400} more` : '') : '(empty)'
    }
    if (name === 'read_file') {
      const f = inside(root, a.path); step.arg = posix(relative(root, f))
      if (!existsSync(f)) throw new Error(`${a.path} doesn't exist`)
      if (statSync(f).isDirectory()) throw new Error(`${a.path} is a folder: use list_files`)
      const text = readFileSync(f, 'utf8')
      if (text.includes('\u0000')) throw new Error(`${a.path} is a binary file`)
      const all = text.split('\n')
      const s = Math.max(1, +a.start_line || 1), e = Math.min(all.length, +a.end_line || all.length)
      let body = numbered(all.slice(s - 1, e).join('\n'), s)
      let note = ''
      if (body.length > READ_MAX) { body = body.slice(0, READ_MAX); const shown = body.split('\n').length; note = `\n[cut: showed lines ${s}-${s + shown - 2} of ${all.length}. Read the rest with start_line.]` }
      step.status = 'done'; step.info = `${e - s + 1} of ${all.length} lines`
      return body + note
    }
    if (name === 'write_file') {
      const f = inside(root, a.path); step.arg = posix(relative(root, f))
      const content = String(a.content ?? '')
      const existed = existsSync(f)
      mkdirSync(dirname(f), { recursive: true })
      writeFileSync(f, content)
      changed.add(step.arg)
      step.status = 'done'; step.info = `${existed ? 'rewrote' : 'new'}, ${lines(content)} lines`
      return `${existed ? 'Replaced' : 'Created'} ${step.arg} (${lines(content)} lines).`
    }
    if (name === 'edit_file') {
      const f = inside(root, a.path); step.arg = posix(relative(root, f))
      if (!existsSync(f)) throw new Error(`${a.path} doesn't exist. Use write_file to create it.`)
      const text = readFileSync(f, 'utf8')
      let old = String(a.old_text ?? ''), neu = String(a.new_text ?? '')
      if (!old) throw new Error('old_text is empty')
      const numberedLines = /^(\s*\d+ {2}.*(\r?\n|$))+$/
      if (numberedLines.test(old) && !text.includes(old)) { old = old.replace(/^\s*\d+ {2}/gm, ''); if (numberedLines.test(neu)) neu = neu.replace(/^\s*\d+ {2}/gm, '') }
      const crlf = text.includes('\r\n')
      const fix = s => crlf && !s.includes('\r\n') ? s.replace(/\n/g, '\r\n') : s
      let o = text.includes(old) ? old : fix(old), n = text.includes(old) ? neu : fix(neu)
      let count = text.split(o).length - 1
      if (!count) { // small models drift on indentation and trailing spaces: match line by line, ignoring them, if that's unique
        const fl = text.split(/\r?\n/), ol = old.split(/\r?\n/).map(l => l.trim())
        while (ol.length && !ol[0]) ol.shift()
        while (ol.length && !ol.at(-1)) ol.pop()
        const at = []
        if (ol.length) for (let i = 0; i + ol.length <= fl.length; i++) if (ol.every((l, k) => fl[i + k].trim() === l)) at.push(i)
        if (at.length === 1) { o = fl.slice(at[0], at[0] + ol.length).join(crlf ? '\r\n' : '\n'); n = fix(neu.replace(/^\n+|\n+$/g, '')); count = text.split(o).length - 1 }
      }
      if (!count) throw new Error(`old_text was not found in ${step.arg}. Read the file again and copy the text exactly (without the line numbers).`)
      if (count > 1 && !a.replace_all) throw new Error(`old_text appears ${count} times in ${step.arg}. Include more surrounding lines so it's unique, or set replace_all.`)
      const out = a.replace_all ? text.split(o).join(n) : text.replace(o, () => n)
      writeFileSync(f, out)
      changed.add(step.arg)
      step.status = 'done'; step.info = `${count > 1 ? count + ' places, ' : ''}${lines(o)} → ${lines(n)} lines`
      return `Edited ${step.arg}.`
    }
    if (name === 'search_code') {
      const pat = String(a.pattern || '')
      step.arg = pat.slice(0, 80)
      if (!pat) throw new Error('empty pattern')
      let re
      try { re = new RegExp(pat, 'i') } catch { re = new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }
      const base = inside(root, a.path || '.')
      const files = existsSync(base) && statSync(base).isFile() ? [base] : walk(base)
      const hits = []
      for (const f of files) {
        if (!isText(f) || hits.length >= 80) continue
        let src
        try { if (statSync(f).size > 1e6) continue; src = readFileSync(f, 'utf8') } catch { continue }
        src.split('\n').forEach((l, i) => { if (hits.length < 80 && re.test(l)) hits.push(`${posix(relative(root, f))}:${i + 1}: ${l.trim().slice(0, 200)}`) })
      }
      step.status = 'done'; step.info = `${hits.length}${hits.length >= 80 ? '+' : ''} matches`
      return hits.length ? hits.join('\n') : 'No matches.'
    }
    if (name === 'file_graph') {
      const rel = posix(relative(root, inside(root, a.path))); step.arg = rel
      const n = projectGraph(root).nodes.find(x => x.path === rel)
      if (!n) throw new Error(`${rel} isn't in the project map`)
      step.status = 'done'; step.info = `${n.deps.length} uses · ${n.usedBy.length} used by`
      return `${rel} (${n.lines} lines)\ndefines: ${n.defs.join(', ') || '-'}\nuses: ${n.deps.join(', ') || '-'}\nused by: ${n.usedBy.join(', ') || '-'}`
    }
    if (name === 'remember') {
      const note = oneLine(a.note).slice(0, 400)
      step.arg = note.slice(0, 90)
      if (!note) throw new Error('empty note')
      const cur = readNotes(root).trim()
      if (!cur.toLowerCase().includes(note.toLowerCase())) writeNotes(root, (cur ? cur + '\n' : '') + '- ' + note)
      step.status = 'done'; step.info = 'saved to notes'
      return 'Saved to the project notes.'
    }
    if (name === 'run_command') {
      const cmd = String(a.command || '').trim()
      step.arg = cmd.slice(0, 120)
      if (!run) throw new Error("running commands is off for this project. Tell the user the command to run instead.")
      if (!cmd) throw new Error('empty command')
      const r = await runCommand(root, cmd, signal)
      step.status = r.code === 0 ? 'done' : 'error'; step.info = `exit ${r.code}`
      const out = r.out.trim()
      return `exit code ${r.code}\n${out.length > 8000 ? '…' + out.slice(-8000) : out || '(no output)'}`
    }
    throw new Error(`unknown tool ${name}`)
  } catch (e) {
    if (signal?.aborted && e.name === 'AbortError') throw e
    step.status = 'error'; step.info = oneLine(e.message || e).slice(0, 120)
    return `Error: ${e.message || e}`
  }
}

// a long task piles up tool output: past the budget, older results are swapped for a stub (the files are still on disk)
export function compactConvo(convo, budget) {
  let size = convo.reduce((a, m) => a + String(m.content || '').length + JSON.stringify(m.tool_calls || '').length, 0)
  for (let i = 0; i < convo.length - 6 && size > budget; i++) {
    const m = convo[i]
    if (m.role === 'tool' && m.content.length > 300) {
      size -= m.content.length - 120
      m.content = `[older ${m.tool_name || 'tool'} result removed to save room: ${m.content.slice(0, 60).replace(/\s+/g, ' ')}… run the tool again if you need it]`
    }
  }
}

// the native folder picker (Windows)
const PICK_PS = `
Add-Type -AssemblyName System.Windows.Forms
$f = New-Object System.Windows.Forms.FolderBrowserDialog
$f.Description = 'Pick the project folder for lilith code mode'
$f.ShowNewFolderButton = $true
if ($args[0]) { $f.SelectedPath = $args[0] }
$top = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }
if ($f.ShowDialog($top) -eq 'OK') { [Console]::OutputEncoding = [Text.Encoding]::UTF8; $f.SelectedPath }
`
export function pickFolder(start = '') {
  return new Promise((res, rej) => {
    if (process.platform !== 'win32') return rej(new Error('type the folder path instead'))
    const ps = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', `& { ${PICK_PS} }`, start || ''], { windowsHide: true })
    let out = '', err = ''
    ps.stdout.on('data', d => { out += d }); ps.stderr.on('data', d => { err += d })
    ps.on('error', rej)
    ps.on('close', () => { const p = out.trim(); p ? res(p) : err.trim() ? rej(new Error(oneLine(err).slice(0, 200))) : res('') })
  })
}
