// library.mjs: the user's own sources. Paste links and each one becomes an entry:
//   site  a whole website (a bare domain like docs.python.org): web searches prefer it, or search only it
//         (settings), and it can be crawled, reading up to N of its pages into the library
//   page  one page: read once, split into passages and kept, so every question can draw on it
// Saved passages are searched with the same ranking as web pages (BM25, plus an embedding model when there is one).
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { fetchPage, privateHost, chunk, terms, retrieve, hostPath } from './web.mjs'

const SKIP_EXT = /\.(png|jpe?g|gif|webp|svg|ico|pdf|zip|gz|tgz|rar|7z|exe|msi|dmg|mp[34]|webm|mov|avi|wav|ogg|woff2?|ttf|css|js|json|xml|rss|atom)$/i
const SKIP_PATH = /\/(login|signin|signup|register|logout|cart|checkout|account|search|tag|tags|share|print|feed|wp-admin|wp-json)(\/|$)/i

// links and bare domains in any pasted text: "https://a.com/x, b.org and <c.net/docs>"
export function parseLinks(text) {
  const out = []
  for (let tok of String(text).split(/[\s,;]+/)) {
    tok = tok.replace(/^[<("'[]+|[>)"'\].,;:!?]+$/g, '')
    if (!tok) continue
    if (!/^https?:\/\//i.test(tok)) {
      if (!/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]|$)/.test(tok) || /^\d+(\.\d+)*$/.test(tok)) continue // not a domain (or just a number)
      tok = 'https://' + tok
    }
    try {
      const u = new URL(tok)
      if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.') || privateHost(u.hostname)) continue
      u.hash = ''
      out.push(u.href)
    } catch {}
  }
  return [...new Set(out)]
}
const keyOf = url => { try { const u = new URL(url); return hostPath(url).toLowerCase() + u.search } catch { return url } }
const guessKind = url => { try { const u = new URL(url); return u.pathname.replace(/\/+$/, '') === '' && !u.search ? 'site' : 'page' } catch { return 'page' } }

export function createLibrary(DATA, { embed = async () => null, embedModel = async () => null } = {}) {
  const FILE = join(DATA, 'library.json')
  let entries = []
  try { entries = JSON.parse(readFileSync(FILE, 'utf8')).entries || [] } catch {}
  for (const e of entries) if (e.status && e.status !== 'ready' && e.status !== 'error') e.status = e.docs?.length ? 'ready' : 'error' // cut off last run
  const save = () => { // write then rename, so a crash mid-write doesn't lose the library
    writeFileSync(FILE + '.tmp', JSON.stringify({ entries }))
    renameSync(FILE + '.tmp', FILE)
  }
  const byId = id => { const e = entries.find(x => x.id === id); if (!e) throw new Error('no such source'); return e }
  const jobs = new Map() // id -> AbortController, while reading or crawling
  const tokCache = new WeakMap() // doc -> its passages' search terms (kept in memory only, not saved)
  const toksOf = d => { let t = tokCache.get(d); if (!t) { t = d.chunks.map(terms); tokCache.set(d, t) } return t }

  // one page into a doc: its passages, plus their vectors when there's an embedding model
  async function readDoc(url, signal) {
    const page = await fetchPage(url, AbortSignal.any([signal, AbortSignal.timeout(15000)]), { noCache: true })
    const chunks = chunk(page.text)
    if (!chunks.length) throw new Error('no text on the page')
    const doc = { url: page.url, title: page.title || hostPath(page.url), chunks, chars: page.text.length }
    try {
      const vecModel = await embedModel(), v = await embed(chunks, 'doc')
      if (v?.length === chunks.length) { doc.vecs = v.map(x => x.map(n => Math.round(n * 1e4) / 1e4)); doc.vecModel = vecModel }
    } catch {}
    return { doc, links: page.links || [] }
  }
  function run(e, fn) {
    jobs.get(e.id)?.abort()
    const ctrl = new AbortController()
    jobs.set(e.id, ctrl)
    e.error = ''
    fn(ctrl.signal).then(() => { e.status = e.docs.length ? 'ready' : 'error'; if (!e.docs.length && !e.error) e.error = 'nothing could be read' },
      err => { e.status = e.docs.length ? 'ready' : 'error'; e.error = ctrl.signal.aborted ? 'stopped' : String(err.message || err).replace(/^fetch failed$/, 'could not connect') })
      .finally(() => { if (jobs.get(e.id) === ctrl) jobs.delete(e.id); e.updated = Date.now(); e.progress = null; save() })
  }
  // a page entry: read that one page
  function index(e) {
    e.status = 'reading'
    run(e, async signal => {
      const { doc } = await readDoc(e.url, signal)
      e.docs = [doc]; e.title = doc.title
    })
  }
  // a site entry: breadth-first over its own links (same host, under the start address), up to max pages
  function crawl(e, max = 25) {
    e.status = 'crawling'; e.progress = { done: 0, max }
    run(e, async signal => {
      const start = new URL(e.url), base = start.pathname.replace(/[^/]*$/, '')
      const host = start.hostname.replace(/^www\./, '')
      const docs = [], seen = new Set([keyOf(e.url)]), queue = [e.url]
      const inScope = href => {
        try {
          const u = new URL(href)
          return u.hostname.replace(/^www\./, '') === host && u.pathname.startsWith(base) && !SKIP_EXT.test(u.pathname) && !SKIP_PATH.test(u.pathname) && u.search.length < 60
        } catch { return false }
      }
      let failed = 0
      while (queue.length && docs.length < max && !signal.aborted) {
        const batch = queue.splice(0, Math.min(4, max - docs.length))
        const got = await Promise.all(batch.map(u => readDoc(u, signal).catch(() => null)))
        for (const g of got) {
          if (!g) { failed++; continue }
          if (docs.some(d => d.url === g.doc.url)) continue // two links that redirect to one page
          docs.push(g.doc)
          for (const l of g.links) { const k = keyOf(l); if (!seen.has(k) && inScope(l)) { seen.add(k); queue.push(l) } }
        }
        e.progress = { done: docs.length, max }
        e.docs = docs.slice() // searchable as it goes
        if (!e.title && docs[0]) e.title = docs[0].title
      }
      if (!docs.length) throw new Error(failed ? "couldn't read the site (it may block bots or need JavaScript)" : 'no pages found')
    })
  }

  return {
    size: () => entries.reduce((a, e) => a + (e.docs?.length || 0), 0),
    // the sites that searches prefer or stick to: host plus path, e.g. "docs.python.org/3"
    sites: () => entries.filter(e => e.kind === 'site' && e.on !== false).map(e => hostPath(e.url).toLowerCase()),
    list: () => entries.map(e => ({ id: e.id, url: e.url, kind: e.kind, on: e.on !== false, title: e.title || '', status: e.status, error: e.error || '', progress: e.progress || null,
      pages: e.docs?.length || 0, chars: (e.docs || []).reduce((a, d) => a + (d.chars || 0), 0), vectors: (e.docs || []).some(d => d.vecs), added: e.added, updated: e.updated })),
    add(text) {
      const urls = parseLinks(text), added = [], dupes = []
      for (const url of urls) {
        if (entries.some(e => keyOf(e.url) === keyOf(url))) { dupes.push(url); continue }
        const e = { id: randomBytes(5).toString('hex'), url, kind: guessKind(url), on: true, title: '', status: 'ready', docs: [], added: Date.now(), updated: Date.now() }
        entries.push(e); added.push(url)
        if (e.kind === 'page') index(e)
      }
      save()
      return { added, dupes, found: urls.length }
    },
    update(id, patch) {
      const e = byId(id)
      if (patch.kind && patch.kind !== e.kind && ['site', 'page'].includes(patch.kind)) {
        e.kind = patch.kind
        if (e.kind === 'page' && !e.docs.length) index(e)
      }
      if (typeof patch.on === 'boolean') e.on = patch.on
      save()
    },
    refresh(id) { const e = byId(id); if (e.kind === 'site') crawl(e, Math.max(e.docs.length, 10)); else index(e) },
    crawl(id, max) { crawl(byId(id), Math.max(1, Math.min(200, +max || 25))) },
    stop(id) { jobs.get(id)?.abort() },
    remove(id) { jobs.get(id)?.abort(); entries = entries.filter(e => e.id !== id); save() },
    clear() { for (const c of jobs.values()) c.abort(); entries = []; save() },
    // the best saved passages for a query, within budget characters. strict (automatic use on every question): only
    // passages that clearly match, so unrelated questions don't get padded with the user's saved pages.
    async search(query, budget, { strict = false } = {}) {
      const model = await embedModel()
      // vectors from different models can't be compared, even when they are the same size
      const docs = entries.filter(e => e.on !== false).flatMap(e => e.docs || []).map(d => ({ ...d, toks: toksOf(d), vecs: model && d.vecModel === model ? d.vecs : undefined }))
      if (!docs.length) return { text: '', hits: [] }
      let found = await retrieve(docs, query, budget, { fallback: false, minRel: 0.3, bestFirst: true })
      if (strict) {
        const q = [...new Set(terms(query))]
        found = found.filter(x => {
          if (x.sim != null && x.sim >= 0.6) return true
          if (!q.length || !x.score) return false
          const t = new Set(terms(x.text))
          return q.filter(w => t.has(w)).length / q.length >= (q.length <= 2 ? 1 : 0.5)
        })
      }
      return {
        hits: found.map(x => ({ title: x.page.title, url: x.page.url })),
        text: found.map(x => `### ${x.page.title}\n${x.page.url}\n${x.text}`).join('\n\n'),
      }
    },
  }
}
