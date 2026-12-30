// web.mjs: internet search and page reading for the desktop app (lifted from app.mjs's internet tools).
// Search: SearXNG (local) > Brave API > Ollama web search > Bing. Pages are cleaned of junk and only the
// passages relevant to the question are kept (BM25 over chunks).
// cfg.web: the user's search settings (see WEB_DEFAULTS). cfg.embed(texts, 'query'|'doc') gives vectors from a local
// embedding model, or null when there isn't one. cfg.library is the saved-sources library (library.mjs), if any.
const cfg = { searxng: '', ctx: 32768, web: {}, embed: null, library: null }
export function configure(o) { Object.assign(cfg, o) }
export const WEB_DEFAULTS = { depth: 'normal', fresh: '', siteMode: 'prefer', blocked: [], library: true, embed: 'auto' }
const W = () => ({ ...WEB_DEFAULTS, ...cfg.web })
// how hard one web_search works: pages read, spare candidates in case some fail, share of the context window for passages
const DEPTH = { quick: { read: 2, extra: 2, share: 0.15 }, normal: { read: 4, extra: 3, share: 0.25 }, deep: { read: 7, extra: 4, share: 0.35 } }
const depth = () => DEPTH[W().depth] || DEPTH.normal
const mySites = () => cfg.library?.sites() || []
const note = () => {}
const SNAPSHOT = false
const kfmt = n => (n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n))
const oneLine = s => String(s).replace(/\s+/g, ' ').trim()
async function errorText(res) {
  const txt = await res.text().catch(() => '')
  try { return JSON.parse(txt).error || txt } catch { return txt || `HTTP ${res.status}` }
}
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
const UA = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
  'accept-language': 'en-US,en;q=0.9',
}
const WEB_KEY = process.env.OLLAMA_API_KEY // Ollama's web search API
const BRAVE_KEY = process.env.BRAVE_API_KEY // Brave Search API (free tier)
// how much page text the model gets, scaled to its context window (about 4 characters a token).
// one search's passages take a share of the window (by depth), so a few searches and the answer still fit.
const ctxTokens = () => cfg.ctx || 4096
const SEARCH_CHARS = () => Math.max(5000, Math.min(40000, Math.round(ctxTokens() * 4 * depth().share))) // all pages of one search, pooled
const PAGE_CHARS = () => Math.max(6000, Math.min(20000, Math.round(ctxTokens() * 4 * 0.3))) // one page read with fetch_url
export const LIBRARY_CHARS = () => Math.max(2500, Math.min(12000, Math.round(ctxTokens() * 4 * 0.12))) // saved sources, per question
function webPrompt() {
  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
  return `Today is ${today}. You have internet access through two tools: web_search finds pages (and already includes the relevant passages from the top results) and fetch_url reads a page. ` +
    'Use them whenever a question needs current, local, or specific information you are not sure of. Search first; if the passages are not enough, read a result with fetch_url or search again with different words. ' +
    'Your built-in knowledge is out of date, so for anything that may have changed (news, prices, releases, weather, sports, who holds a job, anything "latest" or "current") search before answering instead of guessing. ' +
    'Never say you cannot browse or access the internet: you can, with these tools. If tool results are already in the conversation, use them. ' +
    'Base your answer on what you found and cite the URLs you used. For ordinary chat, writing, or code you know well, just answer without tools.\n\n' +
    'How to answer from search results:\n' +
    '- Lead with the direct answer in the first sentence (the number, name, date or yes/no), then the supporting detail. Do not just list what each source says.\n' +
    '- When sources disagree, work out why (different dates, units, regions, retail vs wholesale, before or after tax, rumours vs official) and say which figure you would trust and why. Prefer official and primary sources and the most recent dates.\n' +
    '- Say how current the information is (the date on the source) when it matters.\n' +
    '- If the passages do not actually answer the question, do not guess: search again with different, more specific words, or read the most promising result with fetch_url.\n' +
    '- Keep it tight: no filler, no repeating the question, no generic advice to check elsewhere unless the sources really conflict.' +
    sitesNote()
}
// what the model should know about the user's own sources (also used for Claude, which searches with its own tools)
function sitesNote(own = true) {
  const w = W(), sites = mySites(), lib = cfg.library?.size() || 0
  let s = ''
  if (sites.length && w.siteMode === 'only') s += `\n\nThe user wants answers from these sites only: ${sites.join(', ')}. ${own ? 'web_search already searches just those.' : 'Search them with site: filters and use only pages from them.'}`
  else if (sites.length && w.siteMode === 'prefer') s += `\n\nThe user trusts these sites most: ${sites.join(', ')}. Prefer them when they cover the question${own ? '' : ' (a site: filter finds them)'}.`
  if (w.blocked.length) s += `\nNever use or cite these sites: ${w.blocked.join(', ')}.`
  if (lib && own) s += `\n\nThe user keeps a library of ${lib} saved page${lib === 1 ? '' : 's'}. search_sources searches it: try it first for questions those pages may cover, and cite their URLs.`
  return s
}

// ---- html to clean text
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', middot: '·', copy: '©', reg: '®', trade: '™', rupee: '₹', euro: '€', pound: '£' }
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m }
  return ENT[e.toLowerCase()] ?? m
})
const stripTags = s => decode(s.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
// class/id/role words that mark ads, banners and page furniture rather than content
const JUNK = /(^|[\s_-])(ads?|advert\w*|sponsor\w*|promo\w*|banner|cookie\w*|consent|gdpr|newsletter|subscribe|signup|related|recommend\w*|share|sharing|social|comments?|popup|modal|outbrain|taboola|breadcrumbs?|sidebar|menu|navbar|nav|footer|toolbar|paywall|disclaimer|skip-link|sr-only|visually-hidden)($|[\s_-])/i
function dropJunk(html) {
  // remove whole elements whose class, id or role looks like junk, keeping tags balanced
  const open = /<(div|section|aside|ul|ol|span|p|figure|table|form|dialog)\b([^>]*)>/gi
  let out = '', last = 0, m
  while ((m = open.exec(html))) {
    const attrs = m[2]
    const words = [...attrs.matchAll(/\b(?:class|id|role|data-testid)\s*=\s*["']([^"']*)["']/gi)].map(x => x[1]).join(' ')
    const role = /\brole\s*=\s*["'](navigation|banner|complementary|contentinfo|dialog|alert)["']/i.test(attrs)
    const hidden = /\baria-hidden\s*=\s*["']true["']|\shidden(\s|$|=)|display\s*:\s*none/i.test(attrs)
    if (!(role || hidden || (words && JUNK.test(words)))) continue
    const tag = m[1].toLowerCase()
    const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi')
    re.lastIndex = m.index + m[0].length
    let depth = 1, end = -1, x
    while ((x = re.exec(html))) {
      if (x[1]) { if (--depth === 0) { end = x.index + x[0].length; break } } else depth++
    }
    if (end < 0) continue // unbalanced: leave it
    out += html.slice(last, m.index) + ' '
    last = end
    open.lastIndex = end
  }
  return out + html.slice(last)
}
function htmlToText(html) {
  const title = stripTags(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '')
  let body = html.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|head|nav|footer|header|form|iframe|template|aside|button|select|dialog|picture|video|audio|canvas)\b[\s\S]*?<\/\1>/gi, ' ')
  body = dropJunk(body)
  body = /<main\b[\s\S]*?<\/main>/i.exec(body)?.[0] || /<article\b[\s\S]*?<\/article>/i.exec(body)?.[0] || body
  body = body
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<h[1-6][^>]*>/gi, '\n\n## ')
    .replace(/<t[dh][^>]*>/gi, ' | ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/pre|\/blockquote|\/table)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
  const lines = decode(body).replace(/[ \t\f\v\u00a0]+/g, ' ').split('\n').map(l => l.trim())
    // leftover furniture lines: "Advertisement", "Share", "Accept cookies"…
    .filter(l => l && !/^(##)?[\s•|·–-]*$/.test(l) &&!/^(advertisement|sponsored|ad|share|tweet|print|email|menu|close|skip to (main )?content|read more|loading…?|subscribe|sign in|log in|accept( all)?( cookies)?)$/i.test(l))
  const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return { title, text }
}

// ---- RAG: split pages into passages, rank them against the question, keep the best that fit
const STOP = new Set('a an and are as at be by for from has have how i in is it its of on or that the this to was what when where which who why will with you your me my do does did can could should would about into than then them they there these those our we us not no yes if but so just also any all some more most very get got make one two'.split(' '))
// a light stemmer, so "prices"/"price" and "running"/"run" match. Both sides go through it, so it only has to be consistent.
function stem(w) {
  if (w.length <= 4 || /\d/.test(w)) return w
  if (w.endsWith('ies')) return w.slice(0, -3) + 'y'
  for (const suf of ['ingly', 'edly', 'ing', 'ed', 'ly', 'es', 's']) {
    if (w.endsWith(suf) && w.length - suf.length >= 3 && !(suf === 's' && /(ss|us|is)$/.test(w))) {
      const r = w.slice(0, -suf.length)
      return dropE(/(.)\1$/.test(r) && !/(ll|ss|ff|zz)$/.test(r) ? r.slice(0, -1) : r) // running -> runn -> run
    }
  }
  return dropE(w)
}
// "prices" loses "es" (pric) while "price" keeps its e, so both drop a final e: price, prices, priced -> pric
const dropE = w => w.length > 4 && w.endsWith('e') ? w.slice(0, -1) : w
const words = s => (String(s).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.'+#-]*/gu) || []).map(w => w.replace(/[.'-]+$/, ''))
const terms = s => words(s).filter(w => w.length > 1 && !STOP.has(w)).map(stem)
function chunk(text, size = 600) {
  const out = []
  let cur = ''
  for (let para of String(text).split(/\n+/)) {
    while (para.length > size * 1.5) { // a wall of text: cut at a sentence end
      const cut = para.slice(0, size).lastIndexOf('. ')
      const at = cut > size / 3 ? cut + 1 : size
      if (cur) { out.push(cur); cur = '' }
      out.push(para.slice(0, at).trim())
      para = para.slice(at).trim()
    }
    // a heading starts a new passage, so it stays with the text it introduces
    if (cur && (cur.length + para.length > size || (/^## /.test(para) && cur.length > size / 3))) { out.push(cur); cur = '' }
    cur = cur ? cur + '\n' + para : para
  }
  if (cur) out.push(cur)
  return out.filter(c => c.trim())
}
// BM25 over tokenised passages, plus a bonus for query word pairs that appear side by side ("heat capacity")
function bm25(docs, query, raw = []) {
  const seq = terms(query), q = [...new Set(seq)]
  if (!q.length) return docs.map(() => 0)
  const pairs = new Set(seq.slice(1).map((w, i) => seq[i] + ' ' + w))
  const N = docs.length || 1
  const avg = docs.reduce((a, d) => a + d.length, 0) / N || 1
  const df = new Map(q.map(w => [w, 0]))
  for (const d of docs) for (const w of new Set(d)) if (df.has(w)) df.set(w, df.get(w) + 1)
  const wantsNumbers = /\b(price|cost|rate|how (much|many)|when|date|score|version|population|salary|weather|temperature|percent|stock|year)\b/i.test(query)
  return docs.map((d, i) => {
    const tf = new Map()
    for (const w of d) tf.set(w, (tf.get(w) || 0) + 1)
    let s = 0, hit = 0
    for (const w of q) {
      const f = tf.get(w) || 0
      if (!f) continue
      hit++
      const idf = Math.log(1 + (N - df.get(w) + 0.5) / (df.get(w) + 0.5))
      s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.length / avg))
    }
    if (!s) return 0
    if (pairs.size) { let p = 0; for (let k = 1; k < d.length; k++) if (pairs.has(d[k - 1] + ' ' + d[k])) p++; s += Math.min(p, 3) * 0.6 }
    s *= 0.6 + 0.4 * hit / q.length // passages that cover more of the question beat ones that repeat one word
    if (wantsNumbers && /\d/.test(raw[i] || '')) s *= 1.25
    if (d.length < 6) s *= 0.5 // fragments
    return s
  })
}
const cosine = (a, b) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i] } return d / (Math.sqrt(x * y) || 1) }
// rank passages ({ text, toks?, vec? }) for a query: BM25, then, with an embedding model, the leading candidates
// are re-ordered by meaning as well (reciprocal rank fusion), so a passage that says it in other words still wins.
// Returns [{ k, score, sim }] best first (k = index into passages).
async function rankPassages(passages, query, { pool = 48 } = {}) {
  for (const p of passages) p.toks ||= terms(p.text)
  const scores = bm25(passages.map(p => p.toks), query, passages.map(p => p.text))
  let order = passages.map((_, k) => ({ k, score: scores[k], sim: null })).sort((a, b) => b.score - a.score)
  if (!cfg.embed || W().embed === 'off' || passages.length < 2) return order
  const cand = order.slice(0, pool)
  try {
    const need = cand.filter(c => !passages[c.k].vec)
    const qv = (await cfg.embed([query], 'query'))?.[0]
    const vecs = need.length ? await cfg.embed(need.map(c => passages[c.k].text), 'doc') : []
    if (!qv || !vecs) return order
    need.forEach((c, i) => { passages[c.k].vec = vecs[i] })
    for (const c of cand) c.sim = passages[c.k].vec ? cosine(qv, passages[c.k].vec) : 0
    const bySim = [...cand].sort((a, b) => b.sim - a.sim)
    const rrf = new Map(cand.map((c, i) => [c.k, 1 / (60 + i)]))
    bySim.forEach((c, i) => rrf.set(c.k, rrf.get(c.k) + 1 / (60 + i)))
    cand.sort((a, b) => rrf.get(b.k) - rrf.get(a.k))
    order = [...cand, ...order.slice(pool)]
  } catch {}
  return order
}
// the best passages of several pages within `budget` characters, grouped by page and in page order:
// [{ page, text }]. Ranking is across all pages at once, so a page that answers the question gets more room than
// one that only mentions it; no page takes much more than half the room, and the best hits bring their next
// passage along for context. A page may come pre-chunked ({ chunks, vecs }) from the library.
async function retrieve(pages, query, budget, { fallback = true, minRel = 0.15, bestFirst = false } = {}) {
  const parts = []
  pages.forEach((p, pi) => (p.chunks || chunk(p.text || '')).forEach((text, i) => parts.push({ pi, i, text, vec: p.vecs?.[i], toks: p.toks?.[i] })))
  if (!parts.length) return []
  const all = pi => parts.filter(x => x.pi === pi)
  if (fallback && parts.reduce((a, x) => a + x.text.length, 0) <= budget) return pages.map((page, pi) => ({ page, text: all(pi).map(x => x.text).join('\n'), score: 1 })).filter(x => x.text)
  const order = await rankPassages(parts, query)
  const cap = pages.length > 1 ? budget * 0.55 : budget
  const keep = new Set(), perPage = new Map(), best = new Map()
  let used = 0
  const take = k => {
    const x = parts[k]
    if (keep.has(k) || used + x.text.length > budget || (perPage.get(x.pi) || 0) + x.text.length > cap) return false
    keep.add(k); used += x.text.length; perPage.set(x.pi, (perPage.get(x.pi) || 0) + x.text.length)
    return true
  }
  // passages far weaker than the best one only match a stray word: leave them out rather than fill the room
  const top = order[0]?.score || 0
  const useful = order.filter(o => (o.score > 0 && o.score >= top * minRel) || (o.sim ?? 0) > 0.5)
  for (const o of useful) if (!best.has(parts[o.k].pi)) best.set(parts[o.k].pi, o)
  useful.slice(0, 3).forEach(o => { // the best hits, each with the passage after it (often the rest of the answer)
    if (!take(o.k)) return
    const next = parts[o.k + 1]
    if (next && next.pi === parts[o.k].pi) take(o.k + 1)
  })
  for (const o of useful) take(o.k)
  for (const pi of new Set([...keep].map(k => parts[k].pi))) { // a strong page's opening usually says what (and when) it is
    if ((best.get(pi)?.score || 0) < top * 0.4) continue
    const first = parts.findIndex(x => x.pi === pi)
    if (!keep.has(first) && parts[first].text.length < 700) take(first)
  }
  if (!keep.size && fallback) parts.forEach((x, k) => { if (x.i === 0) take(k) }) // nothing matched: the openings
  const out = pages.map((page, pi) => {
    const mine = [...keep].filter(k => parts[k].pi === pi).sort((a, b) => a - b)
    const b = best.get(pi)
    return { page, score: b?.score || 0, sim: b?.sim ?? null, text: mine.map((k, j) => (j && parts[k].i !== parts[mine[j - 1]].i + 1 ? '[…]\n' : '') + parts[k].text).join('\n') }
  }).filter(x => x.text)
  // web pages stay in search order (it already weighs official sources); the library has no order of its own
  return bestFirst ? out.sort((a, b) => (b.sim ?? 0) + b.score - (a.sim ?? 0) - a.score) : out
}
// the passages of one page's `text` most relevant to `query`, within `budget` characters
async function relevant(text, query, budget) {
  if (text.length <= budget) return text
  return (await retrieve([{ text }], query, budget))[0]?.text || text.slice(0, budget)
}

// ---- search engines
let engine = 'bing' // decided at startup; see detectEngine
const SEARX_DEFAULT = 'http://127.0.0.1:8888'
async function detectEngine() {
  const base = cfg.searxng || SEARX_DEFAULT
  try {
    const r = await fetch(`${base}/search?q=test&format=json`, { signal: AbortSignal.timeout(8000) }) // slow when its own engines time out
    if (r.ok && /json/.test(r.headers.get('content-type') || '')) { engine = 'searxng'; cfg.searxng = base; return }
  } catch (e) {
    // a slow answer means it's up but one of its engines is stalling; only a refused connection means it's gone
    if (engine === 'searxng' && e?.name === 'TimeoutError') return
  }
  engine = BRAVE_KEY ? 'brave' : WEB_KEY ? 'ollama' : 'bing'
  startDocker(base)
}
// SearXNG lives in Docker: if it's local and down, open Docker Desktop once. The searxng container has
// --restart unless-stopped, so it comes up with Docker and the 30 s check switches over to it.
let dockerLaunched = false
function startDocker(base) {
  if (dockerLaunched || SNAPSHOT || process.platform !== 'win32') return
  if (!/^(127\.0\.0\.1|localhost)$/.test(new URL(base).hostname)) return
  const exe = [join(process.env.LOCALAPPDATA || '', 'Programs', 'DockerDesktop', 'Docker Desktop.exe'),
    join(process.env.ProgramFiles || 'C:\\Program Files', 'Docker', 'Docker', 'Docker Desktop.exe')].find(p => existsSync(p))
  if (!exe) return
  dockerLaunched = true
  try {
    const child = spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: true })
    child.on('error', () => {})
    child.unref()
    note('search is on bing until SearXNG is up. starting Docker for it; it switches over by itself.')
  } catch {}
}
const ENGINE_NAME = { searxng: 'searxng', brave: 'brave', ollama: 'ollama search', bing: 'bing' }
function bingTarget(href) {
  href = decode(href)
  const m = /[?&]u=a1([^&]+)/.exec(href)
  if (!m) return href
  try { return Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8') } catch { return href }
}
// how recent results must be: '' (any time), day, week, month or year. Each engine spells it differently.
const BING_FRESH = { day: 'ez1', week: 'ez2', month: 'ez3' }
async function searchEngine(query, signal) {
  const fresh = W().fresh
  if (engine === 'searxng') {
    const res = await fetch(`${cfg.searxng}/search?q=${encodeURIComponent(query)}&format=json&language=en&safesearch=0${fresh ? `&time_range=${fresh}` : ''}`, { signal })
    if (!res.ok) throw new Error(`searxng: HTTP ${res.status}`)
    const j = await res.json()
    const out = (j.results || []).map(r => {
      // SearXNG's Brave parser returns Brave's cloaked links as http:///go/v1/…; they live on search.brave.com
      const cloaked = /^https?:\/\/\/go\//.test(r.url || '')
      return { title: r.title || '', url: cloaked ? 'https://search.brave.com' + r.url.replace(/^https?:\/\//, '') : r.url, cloaked,
        snippet: r.content || '', engines: r.engines || [], date: r.publishedDate ? String(r.publishedDate).slice(0, 10) : '' }
    })
    const ans = j.answers?.[0]
    if (ans) out.unshift({ title: 'Instant answer', url: ans.url || '', snippet: String(typeof ans === 'string' ? ans : ans.answer || '') })
    return out
  }
  if (engine === 'brave') {
    const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=10${fresh ? `&freshness=p${fresh[0]}` : ''}`, { signal, headers: { accept: 'application/json', 'x-subscription-token': BRAVE_KEY } })
    if (!res.ok) throw new Error(`brave search: ${await errorText(res)}`)
    const j = await res.json()
    return (j.web?.results || []).map(r => ({ title: stripTags(r.title || ''), url: r.url, snippet: stripTags(r.description || '') }))
  }
  if (engine === 'ollama') {
    const res = await fetch('https://ollama.com/api/web_search', { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${WEB_KEY}` }, body: JSON.stringify({ query, max_results: 6 }) })
    if (!res.ok) throw new Error(`web search failed: ${await errorText(res)}`)
    const j = await res.json()
    return (j.results || []).map(r => ({ title: r.title, url: r.url, snippet: (r.content || '').slice(0, 400), page: r.content }))
  }
  const res = await fetch(`https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=en&count=10${BING_FRESH[fresh] ? `&filters=${encodeURIComponent(`ex1:"${BING_FRESH[fresh]}"`)}` : ''}`, { headers: { ...UA, accept: 'text/html' }, signal })
  if (!res.ok) throw new Error(`search failed: HTTP ${res.status}`)
  const html = await res.text()
  const out = []
  for (const it of html.split('<li class="b_algo"').slice(1)) { // organic results only: ads are b_ad
    const h2 = /<h2[^>]*>([\s\S]*?)<\/h2>/.exec(it)?.[1]
    const href = h2 && /href="([^"]+)"/.exec(h2)?.[1]
    if (!href) continue
    const snippet = stripTags(/<p[^>]*>([\s\S]*?)<\/p>/.exec(it)?.[1] || /class="b_lineclamp[^"]*"[^>]*>([\s\S]*?)<\/(p|div)>/.exec(it)?.[1] || '')
    out.push({ title: stripTags(h2), url: bingTarget(href), snippet })
  }
  if (!out.length && /captcha|unusual traffic/i.test(html)) throw new Error('the search engine asked for a captcha; try again in a bit')
  return out
}
// ad and tracking hosts never worth reading
const AD_HOSTS = /(^|\.)(doubleclick\.net|googlesyndication\.com|googleadservices\.com|amazon-adsystem\.com|taboola\.com|outbrain\.com|adnxs\.com|criteo\.com)$/i
// words that say nothing about what a page is about
const RANK_STOP = new Set(('a an the and or of in on at to for from by with is are was were be been being what which who whom whose when where why how ' +
  'does do did can could should would will it its this that these those latest current currently today now new newest recent recently ' +
  'me my i you your vs versus about please tell find show give get best top good some any there their than then just also last next ' +
  'won win this year week month').split(' '))
const queryTerms = q => [...new Set((q.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.+#-]*/gu) || [])
  .map(w => w.replace(/[.-]+$/, '')).filter(w => w.length > 1 && !RANK_STOP.has(w)))]
// order results by how well they match the question. Search engines (Bing especially) pad long questions with
// news front pages that match one word like "latest", so: words in the title, snippet and address count, results
// several engines agree on count extra, the engine's own order counts a little, and bare homepages lose points.
function rerank(results, query, prefer = []) {
  const qt = queryTerms(query)
  if (!qt.length && !prefer.length) return results
  return results.map((r, i) => {
    const title = r.title.toLowerCase(), snip = r.snippet.toLowerCase()
    let addr = '', home = false, site = ''
    if (!r.cloaked) try {
      const u = new URL(r.url)
      addr = (u.hostname + u.pathname).toLowerCase(); home = u.pathname.replace(/\/+$/, '') === ''
      site = u.hostname.toLowerCase().replace(/^www\./, '').split('.').slice(0, -1).join('')
    } catch {}
    let hit = 0, covered = 0
    for (const t of qt) {
      const h = (title.includes(t) ? 2 : 0) + (snip.includes(t) ? 1 : 0) + (addr.includes(t) ? 1 : 0)
      hit += h; if (h) covered++
    }
    const n = qt.length || 1
    let score = hit / n + 1.5 * (covered / n) + 0.6 * Math.max(0, (r.engines?.length || 1) - 1) + 0.8 / (1 + i)
    if (home && qt.length >= 2) score -= 1.5
    // the topic's own site (nodejs.org for node.js, formula1.com for f1) is usually the source to trust
    const official = qt.some(t => { const k = t.replace(/[.\-+#]/g, ''); return k.length >= 2 && (site === k || site.startsWith(k) || (k.length >= 4 && site.includes(k)) || (k === 'f1' && site.includes('formula1'))) })
    if (official) score += 2.5
    if (/(^|\.)wikipedia\.org$/.test(addr.split('/')[0])) score += 1
    if (r.title === 'Instant answer') score += 10
    // your sites first, but only when the result is on topic: a preferred site's unrelated page is still unrelated
    if (prefer.length && !r.cloaked && covered / n >= 0.5) score += onSites(r.url, prefer) ? 4 : onSites(r.url, prefer.map(siteHost)) ? 3 : 0
    return { r, score }
  }).sort((a, b) => b.score - a.score).map(x => x.r)
}
// a cloaked Brave link opens a small Brave page with the real address inside
async function uncloak(r, signal) {
  if (!r.cloaked) return r
  try {
    const res = await fetch(r.url, { headers: UA, signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) })
    if (res.url && !/(^|\.)brave\.com$/.test(new URL(res.url).hostname)) return { ...r, url: res.url, cloaked: false }
    const html = (await res.text()).slice(0, 300_000)
    for (const m of html.matchAll(/https?:\/\/[^"'\s<>\\]+/g)) {
      const url = decode(m[0])
      try {
        const h = new URL(url).hostname
        if (h.includes('.') && !/(^|\.)(brave\.com|w3\.org|bravesoftware\.com)$/.test(h)) return { ...r, url, cloaked: false }
      } catch {}
    }
  } catch (e) { if (signal.aborted) throw e }
  return null
}
// Wikipedia's own search: never captcha'd, and for studying it's usually the page you want anyway
async function wikiSearch(query, signal) {
  try {
    const r = await fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&utf8=1&srlimit=4&srsearch=${encodeURIComponent(query)}`,
      { headers: { 'user-agent': 'lilith-desktop/0.1 (local study app)' }, signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]) })
    if (!r.ok) return []
    const j = await r.json()
    return (j.query?.search || []).map(x => ({ title: `${x.title} - Wikipedia`, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(x.title.replace(/ /g, '_'))}`,
      snippet: stripTags(x.snippet || ''), engines: ['wikipedia'] }))
  } catch (e) { if (signal?.aborted) throw e; return [] }
}
// how many of the query's words a result mentions: search engines that think you're a bot serve unrelated pages
function coverage(r, qt) {
  const hay = `${r.title} ${r.snippet} ${r.url}`.toLowerCase()
  return qt.filter(t => hay.includes(t) || (t.length > 4 && hay.includes(t.slice(0, -1)))).length / qt.length
}
// a site is a host, maybe with a path: "docs.python.org" or "docs.python.org/3". Subdomains count.
function onSite(url, site) {
  try {
    const u = new URL(url), [host, ...rest] = site.toLowerCase().split('/'), path = rest.length ? '/' + rest.join('/') : ''
    const h = u.hostname.toLowerCase().replace(/^www\./, '')
    return (h === host.replace(/^www\./, '') || h.endsWith('.' + host.replace(/^www\./, ''))) && (!path || u.pathname.toLowerCase().startsWith(path.replace(/\/$/, '')))
  } catch { return false }
}
const onSites = (url, sites) => sites.some(s => onSite(url, s))
// engines ignore a path in site: (site:nodejs.org/docs finds nothing), so searches and filters use the host;
// a path the user gave still ranks its pages first
const siteHost = s => s.split('/')[0]
// one search with the user's site settings applied: "only" searches each of their sites (site:), "prefer" adds one
// search across them and ranks their pages first, blocked sites never come back.
async function webSearch(query, signal) {
  const w = W(), sites = mySites(), only = w.siteMode === 'only' && sites.length > 0
  const hosts = [...new Set(sites.map(siteHost))]
  const prefer = w.siteMode === 'prefer' || only ? sites : []
  const qt = queryTerms(query), need = qt.length >= 3 ? 0.5 : qt.length ? 0.01 : 0
  // chatty questions ("in one short sentence: what does chlorophyll do?") pad the query with filler words, so a
  // result also counts if it names the query's key term: its longest word. Wikipedia gets just the key words.
  const key = [...qt].sort((a, b) => b.length - a.length)[0] || ''
  const keyWords = [...qt].sort((a, b) => b.length - a.length).slice(0, 3).join(' ')
  const one = q => searchEngine(q, signal).catch(e => { if (signal?.aborted) throw e; return [] })
  // one query per site for one or two sites (each gets its best results); more than that share one OR query, so a
  // search costs at most two requests and engines don't start throwing captchas
  const orSites = hs => `${query} (${hs.slice(0, 6).map(h => `site:${h}`).join(' OR ')})`
  const queries = only ? (hosts.length <= 2 ? hosts.map(h => `${query} site:${h}`) : [orSites(hosts)])
    : [query, ...(prefer.length ? [orSites(hosts)] : [])]
  const wantWiki = !only || sites.some(s => /wikipedia\.org/.test(s))
  const [lists, wiki] = await Promise.all([Promise.all(queries.map(one)), wantWiki ? wikiSearch(qt.length > 3 ? keyWords : query, signal) : []])
  // interleave the lists so each site (or the plain search) gets its best results near the top
  const found = []
  for (let i = 0; lists.some(l => i < l.length); i++) for (const l of lists) if (l[i]) found.push(l[i])
  const hasKey = r => key.length >= 6 && `${r.title} ${r.snippet} ${r.url}`.toLowerCase().includes(key)
  const ok = (r, min) => !qt.length || coverage(r, qt) >= min || hasKey(r) || (only && onSites(r.url, hosts))
  const relevant = found.filter(r => r.title === 'Instant answer' || ok(r, need))
  const wikiOk = wiki.filter(r => ok(r, Math.min(need, 0.34)))
  // keep a couple of Wikipedia results in the mix; all of them if the engine gave nothing usable
  const raw = [...relevant, ...(relevant.length >= 4 ? wikiOk.slice(0, 2) : wikiOk)].filter(r => {
    if (!r.url || !/^https?:/.test(r.url)) return r.title === 'Instant answer' && r.snippet
    try { return r.cloaked || new URL(r.url).hostname.includes('.') } catch { return false } // a real site has a dot in its name
  })
  // rank, then uncloak only the leading candidates (one small request each, in parallel)
  const lead = (await Promise.all(rerank(raw, query, prefer).slice(0, 18).map(r => uncloak(r, signal)))).filter(Boolean)
  const seen = new Set()
  return lead.filter(r => {
    if (!r.url) return !only // instant answer
    let u
    try { u = new URL(r.url) } catch { return false }
    if (AD_HOSTS.test(u.hostname) || /\/aclick\b/.test(r.url)) return false
    if (w.blocked.length && onSites(r.url, w.blocked)) return false
    if (only && !onSites(r.url, hosts)) return false // engines ignore site: now and then
    // the same page listed by two engines, give or take http/https, www., a trailing slash or #fragment
    const key = u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/+$/, '') + u.search
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, 10)
}
// ---- reading pages
function privateHost(host) {
  host = host.replace(/^\[|\]$/g, '').toLowerCase()
  if (host === '::') return true
  // IPv4 written as IPv6 ([::ffff:127.0.0.1], which URL normalises to ::ffff:7f00:1): check the IPv4 inside
  const mapped = /^::ffff:(?:([\d.]+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(host)
  if (mapped) host = mapped[1] || [parseInt(mapped[2], 16) >> 8, parseInt(mapped[2], 16) & 255, parseInt(mapped[3], 16) >> 8, parseInt(mapped[3], 16) & 255].join('.')
  return host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '0.0.0.0' || host === '::1' ||
    /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^f[cd]/.test(host) && host.includes(':')
}
// the links on a page, absolute and without #fragments (the library follows them to read a whole site)
function pageLinks(html, base) {
  const out = new Set()
  for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'>]+))/gi)) { // minified pages leave href unquoted
    try { const u = new URL(decode(m[1] || m[2] || m[3]), base); if (/^https?:$/.test(u.protocol)) { u.hash = ''; out.add(u.href) } } catch {}
    if (out.size >= 500) break
  }
  return [...out]
}

const pageCache = new Map() // url -> {title, text, url, links}, for this session
async function fetchPage(url, signal, { noCache = false } = {}) {
  let u
  try { u = new URL(url) } catch { throw new Error(`not a valid URL: ${url}`) }
  if (!/^https?:$/.test(u.protocol)) throw new Error('only http and https links can be opened')
  if (privateHost(u.hostname)) throw new Error('local and private network addresses are blocked')
  if (!noCache && pageCache.has(u.href)) return pageCache.get(u.href)
  if (pageCache.size > 300) pageCache.delete(pageCache.keys().next().value)
  let page
  if (WEB_KEY && engine === 'ollama') {
    const res = await fetch('https://ollama.com/api/web_fetch', { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${WEB_KEY}` }, body: JSON.stringify({ url: u.href }) })
    if (res.ok) { const j = await res.json(); page = { title: j.title || '', text: j.content || '', url: u.href } }
  }
  if (!page) {
    const res = await fetch(u.href, { headers: { ...UA, accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5' }, signal, redirect: 'follow' })
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${u.hostname}`)
    if (privateHost(new URL(res.url).hostname)) throw new Error('redirected to a private address; blocked')
    const type = res.headers.get('content-type') || ''
    if (!/text|json|xml|javascript/.test(type)) throw new Error(`can't read ${type || 'this file type'} (only web pages and text)`)
    const raw = (await res.text()).slice(0, 3_000_000)
    page = /html/.test(type) ? { ...htmlToText(raw), url: res.url, links: pageLinks(raw, res.url) } : { title: '', text: raw, url: res.url }
    if (/html/.test(type) && page.text.length < 200) throw new Error('the page had almost no text (it may need JavaScript)')
  }
  pageCache.set(u.href, page)
  return page
}
const hostPath = url => { try { const u = new URL(url); return (u.hostname.replace(/^www\./, '') + u.pathname).replace(/\/$/, '') } catch { return url } }
async function runTool(tc, step, signal, g = null) {
  const name = tc.function?.name
  let args = tc.function?.arguments || {}
  if (typeof args === 'string') { try { args = JSON.parse(args) } catch { args = { query: args, url: args } } }
  const question = g?.question || ''
  try {
    if (name === 'web_search') {
      const q = String(args.query || args.q || '').trim()
      step.arg = q
      if (!q) throw new Error('empty query')
      const d = depth()
      // deep: the user's own words get a search too, when the model's query says something else
      const alt = W().depth === 'deep' && question && terms(question).join(' ') !== terms(q).join(' ') ? question.slice(0, 200) : ''
      const lists = await Promise.all([webSearch(q, signal), alt ? webSearch(alt, signal).catch(() => []) : []])
      const seen = new Set(), results = []
      for (const r of [...lists[0], ...lists[1].slice(0, 4)]) { const k = r.url || r.title; if (!seen.has(k)) { seen.add(k); results.push(r) } }
      if (!results.length) { step.status = 'done'; step.info = 'no results'; return `No results for "${q}".` }
      // read the top results right away and keep only the passages that match: small models rarely open pages themselves
      step.info = `${results.length} results · reading…`
      // try a few extra results at once, so a blocked or JavaScript-only page doesn't cost a slot;
      // keep the best-ranked ones that worked
      const cand = results.filter(r => r.url).slice(0, d.read + d.extra)
      const got = await Promise.all(cand.map(r => (r.page ? Promise.resolve({ title: r.title, text: r.page, url: r.url })
        : fetchPage(r.url, AbortSignal.any([signal, AbortSignal.timeout(8000)]))).catch(() => null)))
      const picked = cand.map((r, i) => [r, got[i]]).filter(([, p]) => p && p.text).slice(0, d.read)
      const pages = picked.map(([r, p]) => ({ ...p, title: p.title || r.title, date: r.date || '' }))
      // all the pages' passages are ranked together, so the room goes to the pages that actually answer it
      const excerpts = (await retrieve(pages, `${q} ${question}`, SEARCH_CHARS()))
        .map(x => `### ${x.page.title}${x.page.date ? ` (${x.page.date})` : ''}\n${x.page.url}\n${x.text}`)
      step.status = 'done'
      step.info = `${results.length} results · read ${excerpts.length} page${excerpts.length === 1 ? '' : 's'}${W().fresh ? ` · past ${W().fresh}` : ''}`
      return 'Search results:\n\n' + results.map((r, i) => `${i + 1}. ${r.title}${r.date ? ` (${r.date})` : ''}\n   ${r.url}\n   ${r.snippet.slice(0, 300)}`).join('\n\n') +
        (excerpts.length ? '\n\nRelevant passages from the top results:\n\n' + excerpts.join('\n\n') : '')
    }
    if (name === 'fetch_url') {
      const url = String(args.url || args.link || '').trim()
      step.arg = hostPath(url)
      const page = await fetchPage(url, signal)
      const body = await relevant(page.text, `${args.focus || ''} ${question}`, PAGE_CHARS())
      step.status = 'done'
      step.info = page.text.length > PAGE_CHARS() ? `kept ${kfmt(body.length)} of ${kfmt(page.text.length)} chars` : `${kfmt(page.text.length)} chars`
      return `Title: ${page.title || '(none)'}\nURL: ${page.url}\n\n${body}`
    }
    if (name === 'search_sources') {
      const q = String(args.query || args.q || '').trim()
      step.arg = q
      if (!q) throw new Error('empty query')
      if (!cfg.library?.size()) throw new Error('no saved sources yet')
      const r = await cfg.library.search(`${q} ${question}`, LIBRARY_CHARS(), { min: 0 })
      step.status = 'done'
      step.info = r.hits.length ? `${r.hits.length} page${r.hits.length === 1 ? '' : 's'}` : 'nothing matched'
      return r.hits.length ? `From the user's saved sources:\n\n${r.text}` : `Nothing in the saved sources matches "${q}". Try other words, or web_search.`
    }
    throw new Error(`unknown tool ${name}`)
  } catch (e) {
    if (e.name === 'AbortError' && g?.ctrl.signal.aborted) throw e
    step.status = 'error'
    step.info = e.name === 'TimeoutError' || e.name === 'AbortError' ? 'timed out' : String(e.message || e).replace(/^fetch failed$/, 'could not connect')
    return `Error: ${step.info}`
  }
}


// ---- image search: pictures and diagrams the model can show while it explains
async function imageSearch(query, signal) {
  let out = []
  if (engine === 'searxng') {
    try {
      const res = await fetch(`${cfg.searxng}/search?q=${encodeURIComponent(query)}&format=json&categories=images&safesearch=1`, { signal })
      if (res.ok) {
        const j = await res.json()
        out = (j.results || []).filter(r => r.img_src && /^https?:/.test(r.img_src))
          .map(r => ({ title: r.title || '', image: r.img_src, page: r.url || '', size: r.resolution || '' }))
        if (out.length >= 4) return out.slice(0, 8)
      }
    } catch (e) { if (signal?.aborted) throw e }
  }
  // a gallery needs a few pictures: SearXNG sometimes finds only one or two (often off-topic), so Bing tops it up
  let res
  try { res = await fetch(`https://www.bing.com/images/search?q=${encodeURIComponent(query)}&form=HDRSC2&first=1&safeSearch=Moderate`, { headers: { ...UA, accept: 'text/html' }, signal }) }
  catch (e) { if (out.length && !signal?.aborted) return out; throw e }
  if (!res.ok) { if (out.length) return out; throw new Error(`image search failed: HTTP ${res.status}`) }
  const html = await res.text()
  const bing = []
  for (const m of html.matchAll(/\bm="(\{[^"]+\})"/g)) {
    try {
      const j = JSON.parse(decode(m[1]))
      if (j.murl && /^https?:/.test(j.murl)) bing.push({ title: decode(j.t || ''), image: j.murl, page: j.purl || '', size: '' })
    } catch {}
    if (bing.length >= 8) break
  }
  return bing.length ? [...bing, ...out.filter(o => !bing.some(b => b.image === o.image))].slice(0, 8) : out
}

export const TOOLS = [
  { type: 'function', function: { name: 'web_search', description: 'Search the internet. Returns results (title, URL, snippet) plus the most relevant passages from the top pages. Use it for current events, docs, facts you are unsure of, or anything after your training data.', parameters: { type: 'object', properties: { query: { type: 'string', description: 'the search query' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'fetch_url', description: 'Open a web page and return the parts relevant to what you are looking for.', parameters: { type: 'object', properties: { url: { type: 'string', description: 'full http(s) URL' }, focus: { type: 'string', description: 'what you are looking for on the page (optional)' } }, required: ['url'] } } },
  { type: 'function', function: { name: 'image_search', description: 'Find pictures or diagrams on the internet (anatomy diagrams, maps, charts, labelled figures, photos of things). Returns image URLs you can show the user with markdown ![caption](url). Use it when a picture would explain something better than words.', parameters: { type: 'object', properties: { query: { type: 'string', description: 'what the picture should show, e.g. "labelled diagram of a plant cell"' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'search_sources', description: "Search the user's own library of saved web pages (sites and pages they added on purpose). Returns the most relevant passages with their URLs. Try it first for anything those pages may cover.", parameters: { type: 'object', properties: { query: { type: 'string', description: 'what to look for' } }, required: ['query'] } } },
]
export const TOOL_NAMES = new Set(TOOLS.map(t => t.function.name))
// the tools a model gets this turn: search_sources only once there's something saved
export const webTools = () => TOOLS.filter(t => t.function.name !== 'search_sources' || cfg.library?.size())

// run one tool call; step is updated in place ({ name, arg, status, info, images? }) for the UI
export async function runWebTool(tc, step, signal, question = '') {
  const name = tc.function?.name
  if (name !== 'image_search') return runTool(tc, step, signal, { question, ctrl: { signal } })
  let args = tc.function?.arguments || {}
  if (typeof args === 'string') { try { args = JSON.parse(args) } catch { args = { query: args } } }
  const q = String(args.query || args.q || '').trim()
  step.arg = q
  try {
    if (!q) throw new Error('empty query')
    const imgs = await imageSearch(q, signal)
    step.status = 'done'
    step.info = imgs.length ? `${imgs.length} images` : 'no images'
    step.images = imgs.slice(0, 6)
    if (!imgs.length) return `No images found for "${q}".`
    return `Images for "${q}" (show the useful ones in your answer: [[pic <image URL> | short caption]] shows a whole picture, [[snip <image URL> x1,y1,x2,y2 | caption]] cuts out part of it and [[mark <image URL> x1,y1,x2,y2 | caption]] circles part of it (0-1000 boxes). Skip ones whose title doesn't match):\n\n` +
      imgs.map((r, i) => `${i + 1}. ${r.title || '(untitled)'}${r.size ? ` [${r.size}]` : ''}\n   image: ${r.image}\n   from: ${r.page}`).join('\n\n')
  } catch (e) {
    if (signal?.aborted && e.name === 'AbortError') throw e
    step.status = 'error'; step.info = String(e.message || e)
    return `Error: ${step.info}`
  }
}

export { webPrompt, sitesNote, detectEngine, hostPath, fetchPage, privateHost, UA, webSearch, imageSearch, chunk, terms, retrieve, rankPassages, onSites }
// pure helpers, exported for the tests (test/web.test.mjs)
export { htmlToText, rerank, coverage, queryTerms, pageLinks, stem }
export const engineName = () => ENGINE_NAME[engine] || engine
