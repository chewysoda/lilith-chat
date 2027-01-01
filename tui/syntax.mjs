// syntax colours (code blocks and Claude's edits)
import {
  vars, B, C, IT, P, cellsW, cfg, cw, inline, isClaude, kb, kfmt, mix, permName, shortModel, sp, splitThink, strW, toCells, trunc, withSwatches,
  wrapCells,
} from './index.mjs'

// A small tokenizer, not a parser: comments, strings, numbers, keywords, calls, types and keys get their
// own colour, like Claude Code's previews. Block comments carry over lines through `state`.
const SYN = {
  // Claude Code's own dark syntax theme (Monokai Extended) and its diff colours, read out of the claude binary:
  // keywords and operators pink, storage words (const, function, class…) cyan, functions/types/keys green,
  // strings yellow, numbers purple, comments olive grey, the rest off-white
  // lilith's code blocks: one colour for all code text, no per-keyword highlighting (comments stay italic)
  kw: C.code, storage: C.code, str: C.code, num: C.code, com: C.code, fn: C.code, type: C.code, key: C.code, op: C.code, punct: C.code, plain: C.code, prop: C.code,
  // diff rows: loud. ~70% brighter than the last emerald/crimson (saturation was already maxed), so the text
  // on them is bold white instead of syntax colours, which would drown on a bright background
  // lilith's diffs: wine-red removed, dark-teal added; the exact change gets a brighter word highlight,
  // a rejected edit is dimmed; signs use the error/success text colours
  addBg: 0x123a3a, delBg: 0x4a0f22, addWord: 0x1d6464, delWord: 0x7c1838, addDim: 0x0d2526, delDim: 0x2e0b17,
  addFg: C.teal, delFg: C.blood, diffText: C.code, hunk: C.lav,
}
// Claude Code's dark theme (the UI colours), for the claude tab's spinner, tool dots, modes and shell mode
export const CCT = {
  // nyx violet (lilith-colors.txt); the spinner stays rose, per lilith's palette
  accent: 0xb48cff, deep: 0x4b2a7a, orchid: 0xd6a8ff, soft: 0x8f84c9, bone: 0xe8e0f0, night: 0x0b0713, net: 0x7fd1c7,
  claude: C.rose, shimmer: mix(C.rose, C.bright, 0.5), error: 0xff3355, success: 0x7fd1c7, warning: C.gold, inactive: 0x8f84c9, subtle: 0x4b2a7a,
  autoAccept: 0xd6a8ff, planMode: C.lav, permission: 0x8f84c9, bashBorder: C.rose,
}
// its spinner: these glyphs forward then back (the * variant is what it uses outside Ghostty), one every 120ms
const SPIN = (process.env.TERM === 'xterm-ghostty' ? ['·', '✢', '✳', '✶', '✻', '✽'] : ['·', '✢', '*', '✶', '✻', '✽'])
const SPIN_FRAMES = [...SPIN, ...SPIN.slice().reverse()]
const spinGlyph = () => SPIN_FRAMES[Math.floor(Date.now() / 120) % SPIN_FRAMES.length]
// and its verbs, one picked per reply
const SPIN_VERBS = ['Accomplishing', 'Actioning', 'Actualizing', 'Architecting', 'Baking', 'Beaming', "Beboppin'", 'Befuddling', 'Billowing', 'Blanching', 'Bloviating', 'Boogieing', 'Boondoggling', 'Booping', 'Bootstrapping', 'Brewing', 'Bunning', 'Burrowing', 'Calculating', 'Caramelizing', 'Cascading', 'Catapulting', 'Cerebrating', 'Channeling', 'Choreographing', 'Churning', 'Clauding', 'Coalescing', 'Cogitating', 'Combobulating', 'Composing', 'Computing', 'Concocting', 'Considering', 'Contemplating', 'Cooking', 'Crafting', 'Creating', 'Crunching', 'Crystallizing', 'Cultivating', 'Deciphering', 'Deliberating', 'Determining', 'Dilly-dallying', 'Discombobulating', 'Doing', 'Doodling', 'Drizzling', 'Ebbing', 'Effecting', 'Elucidating', 'Embellishing', 'Enchanting', 'Envisioning', 'Fermenting', 'Fiddle-faddling', 'Finagling', 'Flambéing', 'Flibbertigibbeting', 'Flowing', 'Flummoxing', 'Fluttering', 'Forging', 'Forming', 'Frolicking', 'Frosting', 'Gallivanting', 'Galloping', 'Garnishing', 'Generating', 'Gesticulating', 'Germinating', 'Gitifying', 'Grooving', 'Gusting', 'Harmonizing', 'Hashing', 'Hatching', 'Herding', 'Honking', 'Hullaballooing', 'Hyperspacing', 'Ideating', 'Imagining', 'Improvising', 'Incubating', 'Inferring', 'Infusing', 'Ionizing', 'Jitterbugging', 'Julienning', 'Kerfuffling', 'Kneading', 'Leavening', 'Levitating', 'Lollygagging', 'Manifesting', 'Marinating', 'Meandering', 'Metamorphosing', 'Misting', 'Moonwalking', 'Moseying', 'Mulling', 'Mustering', 'Nebulizing', 'Nesting', 'Newspapering', 'Noodling', 'Nucleating', 'Onioning', 'Orbiting', 'Orchestrating', 'Osmosing', 'Perambulating', 'Percolating', 'Perusing', 'Philosophizing', 'Photosynthesizing', 'Polishing', 'Pollinating', 'Pondering', 'Pontificating', 'Pouncing', 'Precipitating', 'Prestidigitating', 'Processing', 'Proofing', 'Propagating', 'Puttering', 'Puzzling', 'Quantumizing', 'Razzle-dazzling', 'Razzmatazzing', 'Recombobulating', 'Reticulating', 'Roosting', 'Ruminating', 'Sautéing', 'Scampering', 'Schlepping', 'Scurrying', 'Seasoning', 'Shenaniganing', 'Shimmying', 'Simmering', 'Skedaddling', 'Sketching', 'Slithering', 'Smooshing', 'Sock-hopping', 'Spelunking', 'Spinning', 'Sprouting', 'Stewing', 'Sublimating', 'Swirling', 'Swooping', 'Symbioting', 'Synthesizing', 'Tempering', 'Thinking', 'Thundering', 'Tinkering', 'Tomfoolering', 'Topsy-turvying', 'Transfiguring', 'Transmogrifying', 'Transmuting', 'Twisting', 'Undulating', 'Unfurling', 'Unraveling', 'Vibing', 'Waddling', 'Wandering', 'Warping', 'Whatchamacalliting', 'Whirlpooling', 'Whirring', 'Whisking', 'Wibbling', 'Working', 'Wrangling', 'Zesting', 'Zigzagging']
// the verb with a brighter glimmer sweeping across it; red creeps in when nothing has arrived for a while
function glimmer(text, base, shine) {
  const chars = Array.from(text), span = chars.length + 6
  const pos = Math.floor(Date.now() / 70) % span - 3
  return chars.map((ch, k) => { const d = Math.abs(k - pos); return { ch, w: cw(ch.codePointAt(0)) || 1, fg: d === 0 ? shine : d === 1 ? mix(base, shine, 0.55) : base, at: 0 } })
}
const LANG_ALIAS = { js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js', javascript: 'js', typescript: 'js', json: 'json', jsonc: 'json',
  py: 'py', python: 'py', sh: 'sh', bash: 'sh', zsh: 'sh', shell: 'sh', console: 'sh', ps1: 'ps', powershell: 'ps', pwsh: 'ps', bat: 'bat', cmd: 'bat',
  rs: 'rust', rust: 'rust', go: 'go', c: 'c', h: 'c', cpp: 'c', cc: 'c', hpp: 'c', 'c++': 'c', java: 'c', cs: 'c', csharp: 'c', kt: 'c', swift: 'c',
  css: 'css', scss: 'css', html: 'html', xml: 'html', svg: 'html', vue: 'html', yaml: 'yaml', yml: 'yaml', toml: 'yaml', ini: 'yaml',
  sql: 'sql', diff: 'diff', patch: 'diff', lua: 'lua', rb: 'rb', ruby: 'rb', php: 'c', md: 'md', markdown: 'md' }
export const langOf = s => { const k = String(s || '').toLowerCase().trim().split(/\s+/)[0].replace(/^.*\./, ''); return LANG_ALIAS[k] || '' }
const KW = {
  js: 'const let var function return if else for while do switch case break continue new class extends import from export default async await try catch finally throw typeof instanceof in of this super null undefined true false yield delete void static get set interface type enum implements as',
  py: 'def return if elif else for while in not and or is class import from as try except finally raise with lambda yield pass break continue None True False global nonlocal async await self match case',
  sh: 'if then else elif fi for while do done case esac in function return local export echo cd exit set unset source true false',
  ps: 'function param if elseif else foreach for while do switch return try catch finally throw begin process end in true false null',
  bat: 'echo set if else goto call exit rem for in do not exist errorlevel',
  rust: 'fn let mut const pub struct enum impl trait use mod match if else for while loop return break continue as ref move self Self crate super where async await dyn true false Some None Ok Err',
  go: 'func var const type struct interface package import return if else for range switch case default break continue go defer select map chan nil true false',
  c: 'int char float double void long short unsigned signed bool auto const static struct enum union typedef return if else for while do switch case break continue default sizeof new delete class public private protected virtual override namespace using template typename include define true false null nullptr this var let fun val package import extends implements interface',
  css: 'important',
  sql: 'select from where insert into values update set delete create table drop alter join left right inner outer on group by order having limit as and or not null is in like distinct primary key',
  lua: 'local function return if then else elseif end for while do repeat until in and or not nil true false',
  rb: 'def end if elsif else unless while until for in do return class module self nil true false yield begin rescue ensure require',
  yaml: 'true false null yes no on off', json: 'true false null', html: '', md: '',
}
const KWSET = Object.fromEntries(Object.entries(KW).map(([k, v]) => [k, new Set(v.split(' ').filter(Boolean))]))
const KWSET_CI = { sql: true, bat: true, ps: true }
// Claude Code colours these declaration words cyan (its "_storage" set) and literals purple, not keyword pink
const STORAGE = new Set(['const', 'let', 'var', 'function', 'class', 'type', 'interface', 'enum', 'namespace', 'module', 'def', 'fn', 'func', 'struct', 'trait', 'impl'])
const LITERAL = new Set(['true', 'false', 'null', 'undefined', 'None', 'True', 'False', 'nil', 'nullptr', 'NaN', 'Infinity'])
const syntaxCells = (raw, lang, state = {}) => withSwatches(syntaxTokens(raw, lang, state))
function syntaxTokens(raw, lang, state = {}) {
  const out = []
  const push = (s, fg, at = 0) => { for (const ch of s) { const w = cw(ch.codePointAt(0)); if (w) out.push({ ch, w, fg, at }) } }
  const line = raw.replace(/\t/g, '  ')
  if (!lang || lang === 'md') { push(line, C.code); return out }
  const lineCom = { js: '//', c: '//', rust: '//', go: '//', css: null, py: '#', sh: '#', ps: '#', yaml: '#', rb: '#', sql: '--', lua: '--', bat: null }[lang]
  const block = { js: ['/*', '*/'], c: ['/*', '*/'], rust: ['/*', '*/'], go: ['/*', '*/'], css: ['/*', '*/'], html: ['<!--', '-->'], ps: ['<#', '#>'] }[lang]
  const kws = KWSET[lang] || new Set()
  let i = 0
  while (i < line.length) {
    if (state.inBlock) {
      const end = line.indexOf(block[1], i)
      if (end < 0) { push(line.slice(i), SYN.com, IT); return out }
      push(line.slice(i, end + block[1].length), SYN.com, IT); i = end + block[1].length; state.inBlock = false; continue
    }
    const rest = line.slice(i)
    if (block && rest.startsWith(block[0])) { state.inBlock = true; continue }
    if (lineCom && rest.startsWith(lineCom) && !(lang === 'sh' && i > 0 && /\S/.test(line[i - 1]))) { push(rest, SYN.com, IT); return out }
    if (lang === 'bat' && /^\s*(rem\b|::)/i.test(line) && i === 0) { push(line, SYN.com, IT); return out }
    if (lang === 'html') {
      const tag = /^<\/?[\w:-]+|^\/?>/.exec(rest)
      if (tag) { push(tag[0], SYN.kw); i += tag[0].length; continue }
    }
    const q = rest[0]
    if (q === '"' || q === "'" || q === '`') {
      let k = 1
      while (k < rest.length && rest[k] !== q) k += rest[k] === '\\' ? 2 : 1
      const s = rest.slice(0, k + 1)
      // "key": in JSON/YAML-ish code is a key, not a string
      const isKey = (lang === 'json' || lang === 'js') && /^\s*:/.test(rest.slice(k + 1))
      push(s, isKey ? SYN.key : SYN.str); i += s.length; continue
    }
    const num = /^(0x[\da-f]+|\d[\d_]*(\.\d+)?(e[+-]?\d+)?)\b/i.exec(rest)
    if (num && !/[\w$]/.test(line[i - 1] || '')) { push(num[0], SYN.num); i += num[0].length; continue }
    const id = /^[A-Za-z_$@][\w$-]*/.exec(rest)
    if (id) {
      let w = id[0]
      if (lang !== 'css' && lang !== 'html' && lang !== 'yaml' && lang !== 'sh' && lang !== 'ps') w = w.replace(/-.*$/, '') // a-b is a minus outside css/shells
      const after = line.slice(i + w.length)
      const low = KWSET_CI[lang] ? w.toLowerCase() : w
      let fg = SYN.plain
      if (kws.has(low)) fg = STORAGE.has(low) ? SYN.storage : LITERAL.has(low) ? SYN.num : SYN.kw
      else if (lang === 'yaml' && /^\s*:/.test(after) && !line.slice(0, i).trim().replace(/^-\s*/, '')) fg = SYN.key
      else if (lang === 'css' && /^\s*:/.test(after)) fg = SYN.key
      else if (/^\s*\(/.test(after)) fg = SYN.fn
      else if (/^[A-Z][a-z]/.test(w) && lang !== 'sh') fg = SYN.type
      else if ((lang === 'sh' || lang === 'ps') && /^\$/.test(w)) fg = SYN.prop // variables stay plain in Monokai
      else if (line[i - 1] === '.') fg = SYN.prop
      push(w, fg); i += w.length; continue
    }
    push(rest[0], /[=<>+\-*/%!&|^~?]/.test(rest[0]) ? SYN.op : SYN.punct); i++
  }
  return out
}
// one line of a diff: + green, - red (tinted background), @@ cyan; the code itself still coloured
// span: [from, to) of the exact change, in characters of text; dim: a rejected edit
function diffLine(kind, text, lang, width, span = null, dim = false) {
  const add = kind === '+', del = kind === '-'
  const bg = add ? (dim ? SYN.addDim : SYN.addBg) : del ? (dim ? SYN.delDim : SYN.delBg) : null
  const sign = { ch: kind === ' ' ? ' ' : del ? '−' : kind, w: 1, fg: dim ? C.dim : add ? SYN.addFg : del ? SYN.delFg : C.dim, at: B }
  let body
  if (kind === '@') body = toCells(text, SYN.hunk, IT)
  else if (bg) {
    const word = dim ? null : add ? SYN.addWord : SYN.delWord
    body = []
    Array.from(text).forEach((ch, i) => {
      const hi = word && span && i >= span[0] && i < span[1]
      for (const c of toCells(ch === '\t' ? '  ' : ch, dim ? C.dim : SYN.diffText)) body.push(hi ? { ...c, bg: word } : c)
    })
    body = withSwatches(body)
  } else body = lang ? syntaxCells(text, lang) : withSwatches(toCells(text, SYN.plain))
  return wrapCells([sign, sp(), ...body], width).map(cells => ({ cells, bg }))
}
// the exact change in each removed/added pair: the i-th '-' of a run is paired with the i-th '+' after it, and
// what's between their common prefix and suffix is highlighted (nothing when the whole line changed)
function diffSpans(rows) {
  const spans = rows.map(() => null)
  for (let i = 0; i < rows.length;) {
    if (rows[i][0] !== '-') { i++; continue }
    let d = i; while (d < rows.length && rows[d][0] === '-') d++
    let a = d; while (a < rows.length && rows[a][0] === '+') a++
    for (let k = 0; k < Math.min(d - i, a - d); k++) {
      const o = Array.from(rows[i + k][1]), n = Array.from(rows[d + k][1])
      let p = 0; while (p < o.length && p < n.length && o[p] === n[p]) p++
      let q = 0; while (q < o.length - p && q < n.length - p && o[o.length - 1 - q] === n[n.length - 1 - q]) q++
      if (p + q === 0) continue // nothing in common: the whole line is the change
      spans[i + k] = [p, o.length - q]; spans[d + k] = [p, n.length - q]
    }
    i = a
  }
  return spans
}

// a markdown table (| a | b |), lined up in columns; too wide = the widest columns are cut short
const TABLE_ROW = /^\s*\|.*\|\s*$/
function tableLines(block, width, fg) {
  const split = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())
  const isSep = r => /^[\s|:-]+$/.test(r) && r.includes('-')
  const head = block.length > 1 && isSep(block[1])
  const rows = block.filter(r => !isSep(r)).map(split)
  const n = Math.max(...rows.map(r => r.length))
  const plain = s => s.replace(/\*\*|`/g, '')
  const w = Array.from({ length: n }, (_, i) => Math.max(1, ...rows.map(r => strW(plain(r[i] || '')))))
  const room = width - (n - 1) * 3
  while (w.reduce((a, b) => a + b, 0) > room && Math.max(...w) > 4) w[w.indexOf(Math.max(...w))]--
  const out = []
  rows.forEach((r, ri) => {
    const cells = []
    for (let i = 0; i < n; i++) {
      const txt = trunc(r[i] || '', w[i])
      const c = ri === 0 && head ? toCells(plain(txt), C.rose, B) : inline(txt, fg, 0)
      cells.push(...c, ...toCells(' '.repeat(Math.max(0, w[i] - cellsW(c)))))
      if (i < n - 1) cells.push(...toCells(' │ ', C.faint))
    }
    out.push({ cells })
    if (ri === 0 && head) out.push({ cells: toCells(w.map(x => '─'.repeat(x)).join('─┼─'), C.faint) })
  })
  return out
}
function markdown(text, width, fg) {
  const out = []
  let fence = false, lang = '', st = {}
  const src = text.split('\n')
  for (let li = 0; li < src.length; li++) {
    const raw = src[li]
    if (!fence && TABLE_ROW.test(raw)) {
      const block = []
      while (li < src.length && TABLE_ROW.test(src[li])) block.push(src[li++])
      li--
      out.push(...tableLines(block, width, fg))
      continue
    }
    const f = /^\s*```(.*)$/.exec(raw)
    if (f) {
      if (fence) out.push({ cells: [], bg: C.codebg })
      else {
        out.push({ cells: [sp(), ...toCells('† ', C.rose), ...toCells(f[1].trim() || 'code', C.lav, B | IT)], bg: P.codeHead }, { cells: [], bg: C.codebg })
        lang = langOf(f[1]); st = {}
      }
      fence = !fence
      continue
    }
    if (fence) {
      // diffs: red and green rows; everything else: syntax colours
      if (lang === 'diff') {
        const k = /^(\+\+\+|---)/.test(raw) ? '@' : raw[0] === '+' ? '+' : raw[0] === '-' ? '-' : raw.startsWith('@@') ? '@' : ' '
        for (const l of diffLine(k, k === '@' || k === ' ' ? raw.slice(k === ' ' && raw[0] === ' ' ? 1 : 0) : raw.slice(1), '', width - 2)) out.push({ cells: [sp(), sp(), ...l.cells], bg: l.bg ?? C.codebg })
        continue
      }
      for (const l of wrapCells(syntaxCells(raw, lang, st), width - 2)) out.push({ cells: [sp(), sp(), ...l], bg: C.codebg })
      continue
    }
    let line = raw, lfg = fg, at = cfg.cursive ? IT : 0, prefix = []
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    if (h) {
      const lvl = h[1].length
      const cells = inline(h[2], lvl <= 2 ? C.rose : C.lav, B | IT)
      for (const l of wrapCells([...toCells(lvl === 1 ? '† ' : lvl === 2 ? '‡ ' : '› ', lvl <= 2 ? C.rose : C.lav, B), ...cells], width)) out.push({ cells: l })
      if (lvl <= 2) out.push({ cells: toCells('─'.repeat(Math.min(width, strW(h[2].replace(/\*\*|`/g, '')) + 2)), P.bar) })
      continue
    }
    if (/^\s*(---+|\*\*\*+|___+)\s*$/.test(line)) { out.push({ cells: toCells('· '.repeat(Math.min(Math.floor(width / 2), 16)).trimEnd(), C.faint) }); continue }
    const q = /^\s*>\s?(.*)$/.exec(line)
    if (q) {
      for (const l of wrapCells(inline(q[1], C.lav, IT), width - 2)) out.push({ cells: [{ ch: '┃', w: 1, fg: P.quote, at: 0 }, sp(), ...l] })
      continue
    }
    const b = /^(\s*)[-*+]\s+(.*)$/.exec(line)
    const n = !b && /^(\s*)(\d+)[.)]\s+(.*)$/.exec(line)
    if (b) { prefix = [...toCells(b[1]), ...toCells(b[1].length ? '◦ ' : '• ', C.rose, B)]; line = b[2] }
    else if (n) { prefix = [...toCells(n[1]), ...toCells(`${n[2]}. `, C.rose, B)]; line = n[3] }
    // wrapped list lines hang under the text, not the bullet
    const hang = cellsW(prefix)
    wrapCells(inline(line, lfg, at), width - hang).forEach((l, i) => out.push({ cells: [...(i ? toCells(' '.repeat(hang)) : prefix), ...l] }))
  }
  return out
}
export const clock = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const secs = ms => (ms / 1000).toFixed(1) + 's'
const layoutCache = new WeakMap()
export function messageLines(m, width) {
  const key = `${width}|${cfg.cursive}|${m.content.length}|${(m.thinking || '').length}|${cfg.showThinking}|${!!m.stats}|${m.error}|${m.stopped}|${m.end}|${m.shell ? `${m.shell.running ? vars.t : 'done'}|${m.shell.code}` : ''}`
  const hit = layoutCache.get(m)
  if (hit && hit.key === key && m !== vars.gen?.msg) return hit.lines
  const L = []
  const inner = width - 2
  // replies: a soft rose bar down the left, content two columns in
  const lead = [{ ch: '▎', w: 1, fg: P.bar, at: 0 }, sp()]
  const indent = l => ({ ...l, lead, x: 2 })
  if (m.shell) {
    // `!command`: the command, then its output on a code background (first 18 lines; ctrl+y copies all of it)
    const sh = m.shell
    const spin = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[vars.t % 10]
    const bad = !sh.running && sh.code
    const tail = sh.running ? ` · running ${secs(Date.now() - sh.start)} · esc stops it` : `${bad ? ` · exit ${sh.code}` : ''}${sh.timedOut ? ' · timed out' : sh.killed ? ' · stopped' : ''} · ${secs((sh.end || Date.now()) - sh.start)}`
    for (const l of wrapCells([...toCells(sh.running ? spin + ' ' : '! ', bad ? C.blood : C.rose, B), ...toCells(sh.cmd, C.bright, B), ...toCells(tail, C.dim, IT)], inner)) L.push({ cells: l })
    const rows = sh.out ? sh.out.split('\n') : []
    const SHOW = 18
    const shown = sh.running ? rows.slice(-SHOW) : rows.slice(0, SHOW)
    for (const raw of shown) for (const l of wrapCells(withSwatches(toCells(raw.replace(/\t/g, '  '), bad ? C.blood : C.ghost)), inner - 4)) L.push({ x: 2, bw: inner - 2, bg: C.codebg, cells: [sp(), sp(), ...l] })
    if (rows.length > SHOW) L.push({ x: 2, cells: toCells(`… ${rows.length - SHOW} ${sh.running ? 'earlier' : 'more'} line${rows.length - SHOW === 1 ? '' : 's'} · ctrl+y copies it all`, C.faint, IT) })
    if (!sh.running) L.push({ x: 2, cells: toCells(!rows.length ? '(no output) · goes to the model with your next message' : 'goes to the model with your next message', C.faint, IT) })
  } else if (m.role === 'note') {
    for (const raw of m.content.split('\n'))
      for (const l of wrapCells(toCells(raw, m.error ? C.blood : C.dim, m.error ? 0 : IT), inner)) L.push({ cells: [{ ch: m.error ? '!' : '·', w: 1, fg: m.error ? C.blood : C.faint, at: 0 }, { ch: ' ', w: 1, fg: C.dim, at: 0 }, ...l] })
  } else if (m.role === 'user') {
    // your message: a rounded bubble on the right
    const maxW = Math.max(16, Math.floor(width * 0.72))
    const body = markdown(m.content, maxW - 4, C.bright)
    const bw = Math.min(maxW, Math.max(8, ...body.map(l => cellsW(l.cells) + 4)))
    const x = width - bw
    const head = [...toCells('you', C.lav, B | IT), ...(m.time ? toCells(' · ' + clock(m.time), C.dim, IT) : [])]
    L.push({ x: width - cellsW(head) - 1, cells: head })
    L.push({ x, cells: toCells('▗' + '▄'.repeat(bw - 2) + '▖', P.bubble) })
    for (const l of body) L.push({ x, bw, bg: P.bubble, cells: [sp(), sp(), ...l.cells] })
    L.push({ x, cells: toCells('▝' + '▀'.repeat(bw - 2) + '▘', P.bubble) })
    for (const a of m.attach || []) {
      const chip = `${a.kind === 'image' ? '◧' : '▤'} ${a.name} · ${kb(a.size)}${a.cut ? ' · cut to fit' : ''}`
      L.push({ x: Math.max(0, width - strW(chip) - 1), cells: toCells(chip, a.kind === 'image' ? C.teal : C.lav) })
    }
  } else {
    const { thinking, content } = splitThink(m)
    const head = [...toCells('☾ ', C.rose, B), ...toCells(shortModel(m.model), C.rose, B | IT)]
    const s = m.stats
    let meta = ''
    if (s?.eval_count && s.eval_duration) meta = `  ${clock(m.start)} · ${(s.eval_count / (s.eval_duration / 1e9)).toFixed(1)} tok/s · ${s.eval_count} tok · ${secs(m.end - m.start)}`
    else if (m === vars.gen?.msg && m.firstTok) {
      const el = (Date.now() - m.firstTok) / 1000
      if (el > 0.3) meta = `  ~${(m.chunks / el).toFixed(0)} tok/s`
    }
    L.push({ cells: [...head, ...toCells(meta, C.dim)] })
    const claude = isClaude(m.model), running = m === vars.gen?.msg
    const thinkTok = m.thinkTok ? ` · ~${kfmt(m.thinkTok)} tokens` : ''
    if (claude && !thinking && m.thinkStart) {
      // Claude often thinks without streaming the text: show how long it thought (and how much), by default
      const dur = secs((m.thinkEnd || Date.now()) - m.thinkStart)
      L.push(indent({ cells: [...toCells('✻ ', CCT.inactive), ...toCells(m.thinkEnd || !running ? `Thought for ${dur}${thinkTok}` : `Thinking… ${dur}${thinkTok}`, CCT.inactive, IT)] }))
    }
    if (thinking) {
      const live = running && !content
      const dur = m.thinkStart ? secs((m.thinkEnd || Date.now()) - m.thinkStart) : ''
      if (claude && !cfg.showThinking && !live) L.push(indent({ cells: [...toCells('✻ ', CCT.inactive), ...toCells(`Thought for ${dur}${thinkTok} (ctrl+t to show thinking)`, CCT.inactive, IT)] }))
      else if (cfg.showThinking || live) {
        const body = live && !cfg.showThinking ? thinking.split('\n').filter(Boolean).slice(-3).join('\n') : thinking
        L.push(indent({ cells: toCells(live ? `┊ thinking… ${dur}` : `┊ thought for ${dur}`, C.dim, IT) }))
        for (const raw of body.split('\n')) for (const l of wrapCells(toCells(raw, C.dim, IT), inner - 2)) L.push(indent({ cells: [{ ch: '┊', w: 1, fg: C.faint, at: 0 }, { ch: ' ', w: 1, fg: C.dim, at: 0 }, ...l] }))
      } else L.push(indent({ cells: toCells(`┊ thought for ${dur} · ctrl+t to read it`, C.dim, IT) }))
    }
    for (const st of m.steps || []) {
      const search = st.name === 'web_search'
      const spin = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[vars.t % 10]
      const icon = st.status === 'running' ? spin : st.status === 'error' ? '✗' : search ? '⌕' : st.tool ? '†' : '↗'
      // a Claude Code tool (Bash, Read, Edit…): its name and what it worked on
      const verb = st.tool ? st.tool : search ? (st.status === 'running' ? 'searching' : 'searched') : st.status === 'running' ? 'reading' : 'read'
      const what = st.tool ? st.arg : search ? `“${st.arg}”` : st.arg || 'a page'
      const tail = st.status === 'running' ? '…' : st.info ? ` · ${st.info}` : ''
      const fg = st.status === 'error' ? C.blood : C.teal
      if (st.tool) {
        // Claude Code's tool line: ⏺ Bash(git status), the dot green when done, red on error, blinking while it runs
        const dot = st.status === 'running' ? (Math.floor(Date.now() / 500) % 2 ? ' ' : '⏺') : '⏺'
        const dfg = st.status === 'error' ? CCT.error : st.status === 'running' ? CCT.inactive : CCT.success
        const info = st.status === 'running' ? '' : st.info ? ` · ${st.info}` : ''
        for (const l of wrapCells([...toCells(dot + ' ', dfg), ...toCells(st.tool, C.bright, B), ...toCells(st.arg ? `(${st.arg})` : '', C.ghost), ...toCells(info, CCT.inactive)], inner)) L.push(indent({ cells: l }))
      } else
      for (const l of wrapCells([...toCells(icon + ' ', fg, B), ...toCells(`${verb} ${what}`, fg), ...toCells(tail, C.dim)], inner)) L.push(indent({ cells: l }))
      // an edit: its diff, red and green like Claude Code
      if (st.diff) {
        const d = st.diff
        L.push(indent({ cells: [...toCells('  ⎿ ', C.faint), ...toCells(st.tool === 'Write' ? `wrote ${d.add} line${d.add === 1 ? '' : 's'}` : `${d.add} added, ${d.del} removed`, C.dim, IT)] }))
        const spans = diffSpans(d.rows), rejected = st.status === 'error'
        d.rows.forEach(([k, s], ri) => { for (const l of diffLine(k, s, d.lang, inner - 4, spans[ri], rejected)) L.push({ ...indent({ cells: [sp(), sp(), sp(), sp(), ...l.cells] }), bg: l.bg, bw: inner }) })
        if (d.more) L.push(indent({ cells: toCells(`    … ${d.more} more line${d.more === 1 ? '' : 's'}`, C.faint, IT) }))
      }
    }
    let status = null
    if (claude && running) {
      // Claude Code's status line: what it's doing, for how long, how many tokens (always on in the claude tab)
      // Claude Code's look: its spinner glyphs, a random verb in claude orange with a glimmer running through it,
      // turning red when nothing has come in for a few seconds (like its stall warning)
      const g = m.g || vars.gen
      const toks = Math.round(m.content.length / 4) + (m.thinkTok || 0)
      m.verb ||= SPIN_VERBS[Math.floor(Math.random() * SPIN_VERBS.length)]
      const sig = m.content.length + (m.thinking || '').length + (m.steps || []).length * 1000 + (m.thinkTok || 0)
      if (m.sig !== sig) { m.sig = sig; m.sigAt = Date.now() }
      const quiet = g.phase === 'tool' ? 0 : Date.now() - (m.sigAt || m.start)
      const stall = Math.max(0, Math.min(1, (quiet - 3000) / 2000))
      const base = mix(CCT.claude, CCT.error, stall), shine = mix(CCT.shimmer, CCT.error, stall)
      const extra = [secs(Date.now() - m.start), toks ? `↓ ${kfmt(toks)} tokens` : '', g.phase === 'think' ? 'thinking' : g.phase === 'tool' && g.tool ? `running ${g.tool}` : '', 'esc to interrupt'].filter(Boolean).join(' · ')
      status = indent({ cells: [...toCells(spinGlyph() + ' ', base, B), ...glimmer(`${m.verb}…`, base, shine), ...toCells(` (${extra})`, CCT.inactive)] })
    } else if (running && !content && !thinking && !(m.steps || []).length) L.push(indent({ cells: toCells('·'.repeat(1 + (Math.floor(vars.t / 4) % 3)), C.rose) }))
    for (const l of markdown(content, inner, C.ghost)) L.push(indent(l))
    if (status) L.push({ cells: [] }, status)
    if (m.compact) L.push(indent({ cells: [...toCells('⇣ ', C.teal, B), ...toCells(`context compacted (${m.compact.trigger}) · ${kfmt(m.compact.pre)} → ${kfmt(m.compact.post)} tokens`, C.teal, IT)] }))
    for (const d of m.denied || []) L.push(indent({ cells: [...toCells('⊘ ', C.gold, B), ...toCells(`refused (/perm ${permName()}): ${d}`, C.gold, IT)] }))
    if (m.stopped) L.push(indent({ cells: toCells('◼ stopped', C.dim, IT) }))
    if (m.error) for (const l of wrapCells(toCells('! ' + m.error, C.blood), inner)) L.push(indent({ cells: l }))
  }
  L.push({ cells: [] })
  layoutCache.set(m, { key, lines: L })
  return L
}
