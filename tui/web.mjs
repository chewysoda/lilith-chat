// internet tools
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { fetchPublic, UA, htmlToText, stripTags, bingTarget, AD_HOSTS, queryTerms, uncloak, privateHost, hostPath } from '../webcore.mjs'
import { vars, SNAPSHOT, api, cfg, errorText, isClaude, isLlama, kfmt, note } from './index.mjs'

const WEB_KEY = process.env.OLLAMA_API_KEY // Ollama's web search API
const BRAVE_KEY = process.env.BRAVE_API_KEY // Brave Search API (free tier)
const AUTO_READ = 4 // top results read automatically after each search
// how much page text the model gets, scaled to its context window (about 4 characters a token).
// one search's passages take about a quarter of the window, so a few searches and the answer still fit.
export const ctxTokens = () => cfg.ctx || 4096
const EXCERPT_CHARS = () => Math.max(1600, Math.min(9000, Math.round(ctxTokens() * 4 * 0.25 / AUTO_READ))) // per page, after a search
const PAGE_CHARS = () => Math.max(6000, Math.min(20000, Math.round(ctxTokens() * 4 * 0.3))) // one page read with fetch_url
export const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Search the internet. Returns results (title, URL, snippet) plus the most relevant passages from the top pages. Use it for current events, prices, docs, facts you are unsure of, or anything after your training data.',
      parameters: { type: 'object', properties: { query: { type: 'string', description: 'the search query' } }, required: ['query'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_url',
      description: 'Open a web page and return the parts of it relevant to what you are looking for. Use it to read a search result more fully, or a link the user gives you.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'full http(s) URL' },
          focus: { type: 'string', description: 'what you are looking for on the page (optional)' },
        },
        required: ['url'],
      },
    },
  },
]
export const caps = new Map() // model -> capabilities from /api/show
export async function modelCaps(name) {
  if (isClaude(name)) return ['completion', 'tools', 'vision', 'thinking']
  if (isLlama(name)) return caps.get(name) || ['completion', 'tools', 'thinking']
  if (!caps.has(name)) {
    try { caps.set(name, (await api('/api/show', { model: name })).capabilities || []) } catch { return [] }
  }
  return caps.get(name)
}
export function webPrompt() {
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
    '- Keep it tight: no filler, no repeating the question, no generic advice to check elsewhere unless the sources really conflict.'
}

// ---- RAG: split a page into passages and keep the ones that match the question
const STOP = new Set('a an and are as at be by for from has have how i in is it its of on or that the this to was what when where which who why will with you your me my do does did can could should would about into than then them they there these those our we us not no yes if but so just also any all some more most very get got make one two'.split(' '))
const terms = s => (s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.'-]*/gu) || []).map(w => w.replace(/[.'-]+$/, '')).filter(w => w.length > 1 && !STOP.has(w))
function chunk(text, size = 600) {
  const out = []
  let cur = ''
  for (let para of text.split(/\n+/)) {
    while (para.length > size * 1.5) { // a wall of text: cut at a sentence end
      const cut = para.slice(0, size).lastIndexOf('. ')
      const at = cut > size / 3 ? cut + 1 : size
      if (cur) { out.push(cur); cur = '' }
      out.push(para.slice(0, at).trim())
      para = para.slice(at).trim()
    }
    if (cur && cur.length + para.length > size) { out.push(cur); cur = '' }
    cur = cur ? cur + '\n' + para : para
  }
  if (cur) out.push(cur)
  return out.filter(c => c.trim())
}
function rank(chunks, query) {
  const q = [...new Set(terms(query))]
  const docs = chunks.map(c => terms(c))
  const N = docs.length || 1
  const avg = docs.reduce((a, d) => a + d.length, 0) / N || 1
  const df = new Map(q.map(w => [w, docs.filter(d => d.includes(w)).length]))
  const wantsNumbers = /\b(price|cost|rate|how (much|many)|when|date|score|version|population|salary|weather|temperature|percent|stock)\b/i.test(query)
  return docs.map((d, i) => {
    const tf = new Map()
    for (const w of d) tf.set(w, (tf.get(w) || 0) + 1)
    let s = 0
    for (const w of q) {
      const f = tf.get(w) || 0
      if (!f) continue
      const idf = Math.log(1 + (N - df.get(w) + 0.5) / (df.get(w) + 0.5))
      s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.length / avg))
    }
    if (wantsNumbers && /\d/.test(chunks[i])) s *= 1.25
    if (d.length < 6) s *= 0.5 // fragments
    return s
  })
}
// the passages of `text` most relevant to `query`, in page order, within `budget` characters
function relevant(text, query, budget) {
  if (text.length <= budget) return text
  const parts = chunk(text)
  const scores = rank(parts, query)
  const keep = new Set([0]) // the opening usually says what the page is
  let used = parts[0].length
  for (const i of parts.map((_, i) => i).sort((a, b) => scores[b] - scores[a])) {
    if (scores[i] <= 0) break
    if (used + parts[i].length > budget) continue
    keep.add(i); used += parts[i].length
  }
  const idx = [...keep].sort((a, b) => a - b)
  return idx.map((i, k) => (k && i !== idx[k - 1] + 1 ? '[…]\n' : '') + parts[i]).join('\n')
}

// ---- search engines
export let engine = 'bing' // decided at startup; see detectEngine
const SEARX_DEFAULT = 'http://127.0.0.1:8888'
export async function detectEngine() {
  const base = cfg.searxng || SEARX_DEFAULT
  try {
    const r = await fetch(`${base}/search?q=test&format=json`, { signal: AbortSignal.timeout(2500) })
    if (r.ok && /json/.test(r.headers.get('content-type') || '')) { engine = 'searxng'; cfg.searxng = base; return }
  } catch {}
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
export const ENGINE_NAME = { searxng: 'searxng', brave: 'brave', ollama: 'ollama search', bing: 'bing' }
async function searchEngine(query, signal) {
  if (engine === 'searxng') {
    const res = await fetch(`${cfg.searxng}/search?q=${encodeURIComponent(query)}&format=json&language=en&safesearch=0`, { signal })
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
    const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=8`, { signal, headers: { accept: 'application/json', 'x-subscription-token': BRAVE_KEY } })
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
  const res = await fetch(`https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=en&count=8`, { headers: { ...UA, accept: 'text/html' }, signal })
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
// order results by how well they match the question. Search engines (Bing especially) pad long questions with
// news front pages that match one word like "latest", so: words in the title, snippet and address count, results
// several engines agree on count extra, the engine's own order counts a little, and bare homepages lose points.
function rerank(results, query) {
  const qt = queryTerms(query)
  if (!qt.length) return results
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
    let score = hit / qt.length + 1.5 * (covered / qt.length) + 0.6 * Math.max(0, (r.engines?.length || 1) - 1) + 0.8 / (1 + i)
    if (home && qt.length >= 2) score -= 1.5
    // the topic's own site (nodejs.org for node.js, formula1.com for f1) is usually the source to trust
    const official = qt.some(t => { const k = t.replace(/[.\-+#]/g, ''); return k.length >= 2 && (site === k || site.startsWith(k) || (k.length >= 4 && site.includes(k)) || (k === 'f1' && site.includes('formula1'))) })
    if (official) score += 2.5
    if (/(^|\.)wikipedia\.org$/.test(addr.split('/')[0])) score += 1
    if (r.title === 'Instant answer') score += 10
    return { r, score }
  }).sort((a, b) => b.score - a.score).map(x => x.r)
}
async function webSearch(query, signal) {
  const raw = (await searchEngine(query, signal)).filter(r => {
    if (!r.url || !/^https?:/.test(r.url)) return r.title === 'Instant answer' && r.snippet
    try { return r.cloaked || new URL(r.url).hostname.includes('.') } catch { return false } // a real site has a dot in its name
  })
  // rank, then uncloak only the leading candidates (one small request each, in parallel)
  const lead = (await Promise.all(rerank(raw, query).slice(0, 14).map(r => uncloak(r, signal)))).filter(Boolean)
  const seen = new Set()
  return lead.filter(r => {
    if (!r.url) return true // instant answer
    let u
    try { u = new URL(r.url) } catch { return false }
    if (AD_HOSTS.test(u.hostname) || /\/aclick\b/.test(r.url)) return false
    // the same page listed by two engines, give or take http/https, www., a trailing slash or #fragment
    const key = u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/+$/, '') + u.search
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, 8)
}

// ---- reading pages
const pageCache = new Map() // url -> {title, text, url}, for this session
async function fetchPage(url, signal) {
  let u
  try { u = new URL(url) } catch { throw new Error(`not a valid URL: ${url}`) }
  if (!/^https?:$/.test(u.protocol)) throw new Error('only http and https links can be opened')
  if (privateHost(u.hostname)) throw new Error('local and private network addresses are blocked')
  if (pageCache.has(u.href)) return pageCache.get(u.href)
  let page
  if (WEB_KEY && engine === 'ollama') {
    const res = await fetch('https://ollama.com/api/web_fetch', { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${WEB_KEY}` }, body: JSON.stringify({ url: u.href }) })
    if (res.ok) { const j = await res.json(); page = { title: j.title || '', text: j.content || '', url: u.href } }
  }
  if (!page) {
    const res = await fetchPublic(u.href, { headers: { ...UA, accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5' }, signal })
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${u.hostname}`)
    const type = res.headers.get('content-type') || ''
    if (!/text|json|xml|javascript/.test(type)) throw new Error(`can't read ${type || 'this file type'} (only web pages and text)`)
    const raw = (await res.text()).slice(0, 3_000_000)
    page = /html/.test(type) ? { ...htmlToText(raw), url: res.url } : { title: '', text: raw, url: res.url }
    if (/html/.test(type) && page.text.length < 200) throw new Error('the page had almost no text (it may need JavaScript)')
  }
  pageCache.set(u.href, page)
  return page
}
export async function runTool(tc, step, signal, g = vars.gen) {
  const name = tc.function?.name
  let args = tc.function?.arguments || {}
  if (typeof args === 'string') { try { args = JSON.parse(args) } catch { args = { query: args, url: args } } }
  const question = g?.question || ''
  try {
    if (name === 'web_search') {
      const q = String(args.query || args.q || '').trim()
      step.arg = q
      if (!q) throw new Error('empty query')
      const results = await webSearch(q, signal)
      if (!results.length) { step.status = 'done'; step.info = 'no results'; return `No results for "${q}".` }
      // read the top results right away and keep only the passages that match: small models rarely open pages themselves
      step.info = `${results.length} results · reading…`
      // try a few extra results at once, so a blocked or JavaScript-only page doesn't cost a slot;
      // keep the best-ranked AUTO_READ that worked
      const cand = results.filter(r => r.url).slice(0, AUTO_READ + 3)
      const got = await Promise.all(cand.map(r => (r.page ? Promise.resolve({ title: r.title, text: r.page, url: r.url })
        : fetchPage(r.url, AbortSignal.any([signal, AbortSignal.timeout(8000)]))).catch(() => null)))
      const picked = cand.map((r, i) => [r, got[i]]).filter(([, p]) => p && p.text).slice(0, AUTO_READ)
      const top = picked.map(([r]) => r), pages = picked.map(([, p]) => p)
      const focus = `${q} ${question}`
      const excerpts = pages.map((p, i) => p && p.text && `### ${p.title || top[i].title}\n${p.url}\n${relevant(p.text, focus, EXCERPT_CHARS())}`).filter(Boolean)
      step.status = 'done'
      step.info = `${results.length} results · read ${excerpts.length} page${excerpts.length === 1 ? '' : 's'}`
      return 'Search results:\n\n' + results.map((r, i) => `${i + 1}. ${r.title}${r.date ? ` (${r.date})` : ''}\n   ${r.url}\n   ${r.snippet.slice(0, 300)}`).join('\n\n') +
        (excerpts.length ? '\n\nRelevant passages from the top results:\n\n' + excerpts.join('\n\n') : '')
    }
    if (name === 'fetch_url') {
      const url = String(args.url || args.link || '').trim()
      step.arg = hostPath(url)
      const page = await fetchPage(url, signal)
      const body = relevant(page.text, `${args.focus || ''} ${question}`, PAGE_CHARS())
      step.status = 'done'
      step.info = page.text.length > PAGE_CHARS() ? `kept ${kfmt(body.length)} of ${kfmt(page.text.length)} chars` : `${kfmt(page.text.length)} chars`
      return `Title: ${page.title || '(none)'}\nURL: ${page.url}\n\n${body}`
    }
    throw new Error(`unknown tool ${name}`)
  } catch (e) {
    if (e.name === 'AbortError' && g?.ctrl.signal.aborted) throw e
    step.status = 'error'
    step.info = e.name === 'TimeoutError' || e.name === 'AbortError' ? 'timed out' : String(e.message || e).replace(/^fetch failed$/, 'could not connect')
    return `Error: ${step.info}`
  }
}
