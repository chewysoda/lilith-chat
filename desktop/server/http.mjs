// http
import http from 'node:http'
import { readFileSync, writeFileSync, existsSync, readdirSync, unlinkSync, statSync, createReadStream } from 'node:fs'
import { join, extname, resolve, sep } from 'node:path'
import os from 'node:os'
import { runWebTool, engineName, privateHost, UA, webSearch, imageSearch, fetchPage, WEB_DEFAULTS, LIBRARY_CHARS } from '../web.mjs'
import { fetchPublic } from '../../webcore.mjs'
import { checkSettings } from '../settings-check.mjs'
import { remoteConfig, applyRemote, setRemote, remoteRunning, addresses, pairLink, REMOTE_PORT } from '../remote.mjs'
import { jargon } from '../jargon.mjs'
import { checkRoot, projectInfo, writeNotes, clearHistory, pickFolder } from '../code.mjs'
import {
  vars, CHATS, DATA, EXPORTS, ORIGIN, PORT, PUB, ROOT, buildMap, cleanSites, configureAll, embedModel, embedPick, findLocal, handleChat, htmlToPdf,
  imgPath, library, listModels, listen, newId, ollamaUp, readJson, runTask, saveSettings, settings, snip, stopLlama,
} from './index.mjs'

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf' }
const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type }); res.end(type === 'application/json' ? JSON.stringify(body) : body) }
const readBody = (req, limit = 60e6) => new Promise((resolve, reject) => {
  const parts = []; let n = 0
  req.on('data', d => { n += d.length; if (n > limit) { reject(new Error('too big')); req.destroy() } else parts.push(d) })
  req.on('end', () => resolve(Buffer.concat(parts))); req.on('error', reject)
})
const json = async req => JSON.parse((await readBody(req)).toString('utf8') || '{}')
function serveFile(res, file) {
  if (!existsSync(file) || !statSync(file).isFile()) return send(res, 404, { error: 'not found' })
  res.writeHead(200, { 'content-type': MIME[extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-cache' })
  createReadStream(file).pipe(res)
}
// her.mjs (the mascot's animation) runs in the window as-is, with her.json inlined instead of read from disk
function herModule() {
  const src = readFileSync(join(ROOT, 'her.mjs'), 'utf8')
  return src.replace(/^import \{ readFileSync \} from 'node:fs'\s*$/m, '')
    .replace(/const DATA = JSON\.parse\(readFileSync\([^\n]*\)\)/, `const DATA = ${readFileSync(join(ROOT, 'her.json'), 'utf8').trim()}`)
}
const chatList = () => readdirSync(CHATS).filter(f => f.endsWith('.json')).map(f => {
  const c = readJson(join(CHATS, f), null)
  return c && { id: c.id, title: c.title || 'untitled', model: c.model, updated: c.updated || 0, n: (c.messages || []).filter(m => m.role === 'user').length }
}).filter(Boolean).sort((a, b) => b.updated - a.updated)
const safeId = id => { if (!/^[\w-]{4,60}$/.test(id)) throw new Error('bad id'); return id }
const imgCache = new Map()

// scripts only from lilith itself, so text a model or a web page slips into the window can't run as code
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://icons.duckduckgo.com; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
const IMAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox" // an SVG opened by its own address can hold scripts
const PRINT_CSP = "script-src 'none'; object-src 'none'; base-uri 'none'"
function safeHeaders(res, p) {
  if (p.startsWith('/preview/')) return // your own site, shown in your own browser
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('content-security-policy', p === '/api/proxy' || p.startsWith('/img/') ? IMAGE_CSP : p.startsWith('/export/') ? PRINT_CSP : CSP)
}

export let clients = 0; vars.lastSeen = Date.now()
export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, ORIGIN)
  const p = url.pathname
  // only this machine's window: refuse other sites' pages calling the api. The Host check stops DNS rebinding: a page
  // whose domain is pointed at 127.0.0.1 sends its own Host, and browsers leave Origin off plain GETs, so the Origin
  // check alone let such a page read your chats. (The phone port, desktop/remote.mjs, forwards as 127.0.0.1:PORT.)
  const host = String(req.headers.host || '').toLowerCase()
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return send(res, 403, { error: 'forbidden' })
  const origin = req.headers.origin
  if (origin && origin !== ORIGIN && origin !== `http://localhost:${PORT}`) return send(res, 403, { error: 'forbidden' })
  safeHeaders(res, p)
  try {
    let m
    if (p === '/api/ping') return send(res, 200, { lilith: true })
    if (p === '/api/alive') { // the window holds this open; the app quits a little after the last one closes
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      clients++; res.write(': hi\n\n')
      const k = setInterval(() => res.write(': k\n\n'), 15000)
      res.on('close', () => { clearInterval(k); clients--; vars.lastSeen = Date.now() })
      return
    }
    if (p === '/api/state') {
      const models = await listModels()
      if (!settings.model || !models.some(m => m.name === settings.model)) settings.model = models.find(m => m.kind === 'ollama')?.name || models[0]?.name || ''
      return send(res, 200, { settings, models, ollama: ollamaUp, engine: engineName(), chats: chatList(), user: os.userInfo().username })
    }
    if (p === '/api/settings' && req.method === 'POST') {
      const b = await json(req)
      if (req.headers['x-lilith-remote'] === '1') delete b.code // the phone never gets to point code mode at a folder
      const { ok, bad } = checkSettings(b)
      if (bad.length) return send(res, 400, { error: `not saved, bad value for: ${bad.join(', ')}` })
      Object.assign(settings, ok)
      if (b.webcfg) { settings.webcfg = { ...WEB_DEFAULTS, ...b.webcfg, blocked: cleanSites(b.webcfg.blocked) }; embedPick.at = 0 }
      configureAll()
      saveSettings()
      return send(res, 200, settings)
    }
    if (p === '/api/chat' && req.method === 'POST') return handleChat(req, res, await json(req))
    // the phone section in settings. Never reachable from the phone itself: it isn't in remote.mjs's allowlist
    if (p === '/api/remote') {
      if (req.method === 'POST') { setRemote(await json(req)); applyRemote(PORT) }
      const c = remoteConfig()
      return send(res, 200, { enabled: !!c.enabled, running: remoteRunning(), port: REMOTE_PORT, token: c.token, addresses: addresses(), link: pairLink(c) })
    }
    // code mode: the project's memory and map, its notes, forgetting its history, the folder picker
    if (p === '/api/code/project') {
      const root = checkRoot(url.searchParams.get('root') || settings.code.root)
      if (req.method === 'GET') return send(res, 200, projectInfo(root))
      if (req.method === 'POST') { writeNotes(root, (await json(req)).notes); return send(res, 200, projectInfo(root)) }
      if (req.method === 'DELETE') { clearHistory(root); return send(res, 200, projectInfo(root)) }
    }
    if (p === '/api/code/pick' && req.method === 'POST') {
      try { return send(res, 200, { root: await pickFolder(settings.code.root) }) } catch (e) { return send(res, 500, { error: String(e.message || e) }) }
    }
    if ((m = /^\/preview\/(.*)$/.exec(p))) { // the project's website, served as-is so it can be opened from the app
      const root = checkRoot(settings.code.root)
      const file = resolve(root, decodeURIComponent(m[1]) || 'index.html')
      if (!file.startsWith(root + sep) || /[\\/]\.(git|lilith)([\\/]|$)/.test(file.slice(root.length))) return send(res, 403, { error: 'forbidden' })
      return serveFile(res, existsSync(file) && statSync(file).isDirectory() ? join(file, 'index.html') : file)
    }
    if (p === '/api/task' && req.method === 'POST') {
      const ctrl = new AbortController(); res.on('close', () => ctrl.abort())
      try { return send(res, 200, await runTask(await json(req), ctrl.signal)) } catch (e) { return send(res, 500, { error: String(e.message || e) }) }
    }
    if (p === '/api/mapbuild' && req.method === 'POST') { // a mind map, streamed as it grows: lines of JSON
      const ctrl = new AbortController(); res.on('close', () => ctrl.abort())
      const body = await json(req)
      res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-cache' })
      const out = o => { if (!res.writableEnded) res.write(JSON.stringify(o) + '\n') }
      try { out({ done: await buildMap(body, ctrl.signal, out) }) } catch (e) { if (!ctrl.signal.aborted) out({ error: String(e.message || e) }) }
      return res.end()
    }
    if (p === '/api/chats' && req.method === 'GET') return send(res, 200, chatList())
    // your sources: paste links, list them, crawl a site, switch one off, delete
    if (p === '/api/sources') {
      if (req.method === 'GET') return send(res, 200, { entries: library.list(), embedModel: await embedModel(), sites: library.sites().length })
      if (req.method === 'POST') { const r = library.add((await json(req)).text || ''); return send(res, 200, { ...r, entries: library.list() }) }
      if (req.method === 'DELETE') { library.clear(); return send(res, 200, { entries: [] }) }
    }
    if ((m = /^\/api\/sources\/([0-9a-f]{10})(?:\/(crawl|refresh|stop))?$/.exec(p))) {
      const [, id, act] = m
      if (req.method === 'DELETE') library.remove(id)
      else if (act === 'crawl') library.crawl(id, (await json(req)).max)
      else if (act === 'refresh') library.refresh(id)
      else if (act === 'stop') library.stop(id)
      else if (req.method === 'PATCH') library.update(id, await json(req))
      return send(res, 200, { entries: library.list() })
    }
    if (p === '/api/sources/search' && req.method === 'POST') { // try a question against the library (the sources dialog)
      const b = await json(req)
      return send(res, 200, await library.search(String(b.query || ''), LIBRARY_CHARS(), { strict: false }))
    }
    if ((m = /^\/api\/chats\/([\w-]+)$/.exec(p))) {
      const file = join(CHATS, safeId(m[1]) + '.json')
      if (req.method === 'GET') return existsSync(file) ? serveFile(res, file) : send(res, 404, { error: 'no such chat' })
      if (req.method === 'PUT') { const c = await json(req); c.id = m[1]; c.updated = Date.now(); writeFileSync(file, JSON.stringify(c)); return send(res, 200, { ok: true }) }
      if (req.method === 'DELETE') { try { unlinkSync(file) } catch {} return send(res, 200, { ok: true }) }
    }
    if (p === '/api/images' && req.method === 'POST') {
      const type = req.headers['content-type'] || ''
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }[type.split(';')[0]]
      if (!ext) return send(res, 415, { error: 'png, jpeg, webp or gif only' })
      const id = `${newId()}.${ext}`
      writeFileSync(imgPath(id), await readBody(req))
      return send(res, 200, { id })
    }
    if ((m = /^\/img\/([\w.-]+)$/.exec(p))) return serveFile(res, imgPath(m[1]))
    if (p === '/api/snip' && req.method === 'POST') {
      const ctrl = new AbortController(); res.on('close', () => ctrl.abort())
      try { return send(res, 200, await snip(ctrl.signal)) } catch (e) { return send(res, 500, { error: String(e.message || e) }) }
    }
    // direct search: results straight from the search engine (or your own library), no model in between
    if (p === '/api/search') {
      const q = (url.searchParams.get('q') || '').trim(), kind = url.searchParams.get('kind') || 'web'
      if (!q) return send(res, 400, { error: 'empty query' })
      if (kind === 'local') return send(res, 200, { kind, results: findLocal(q) })
      const ctrl = new AbortController(); res.on('close', () => ctrl.abort())
      const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(20000)])
      try {
        if (kind === 'images') return send(res, 200, { kind, engine: engineName(), results: await imageSearch(q, signal) })
        return send(res, 200, { kind: 'web', engine: engineName(), results: await webSearch(q, signal) })
      } catch (e) { return send(res, 502, { error: String(e.message || e) }) }
    }
    if (p === '/api/read') { // a page's readable text, for the reader in the search panel
      try {
        const page = await fetchPage(url.searchParams.get('url') || '', AbortSignal.timeout(20000))
        return send(res, 200, { title: page.title, url: page.url, text: page.text.slice(0, 60000), length: page.text.length })
      } catch (e) { return send(res, 502, { error: String(e.message || e) }) }
    }
    if (p === '/api/listen' && req.method === 'POST') { // streams what it hears as lines of JSON
      const ctrl = new AbortController(); res.on('close', () => ctrl.abort())
      res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-cache' })
      try { const text = await listen(ctrl.signal, t => res.write(JSON.stringify({ part: t }) + '\n')); res.write(JSON.stringify({ text }) + '\n') }
      catch (e) { res.write(JSON.stringify({ error: String(e.message || e) }) + '\n') }
      return res.end()
    }
    if (p === '/api/imagesearch') {
      const step = {}
      await runWebTool({ function: { name: 'image_search', arguments: { query: url.searchParams.get('q') || '' } } }, step, AbortSignal.timeout(15000))
      return send(res, 200, { images: step.images || [], error: step.status === 'error' ? step.info : null })
    }
    if (p === '/api/proxy') { // web images through here: no hotlink blocks, no referrer leaks
      const u = new URL(url.searchParams.get('u') || '')
      if (!/^https?:$/.test(u.protocol) || privateHost(u.hostname)) return send(res, 400, { error: 'bad url' })
      let hit = imgCache.get(u.href)
      if (!hit) {
        const r = await fetchPublic(u.href, { headers: { ...UA, accept: 'image/*' }, signal: AbortSignal.timeout(15000) })
        const type = r.headers.get('content-type') || ''
        if (!r.ok || !/^image\//.test(type)) return send(res, 502, { error: 'not an image' })
        const buf = Buffer.from(await r.arrayBuffer())
        if (buf.length > 20e6) return send(res, 413, { error: 'too big' })
        hit = { type, buf }
        imgCache.set(u.href, hit)
        if (imgCache.size > 200) imgCache.delete(imgCache.keys().next().value)
      }
      res.writeHead(200, { 'content-type': hit.type, 'cache-control': 'max-age=86400' }); return res.end(hit.buf)
    }
    // study things kept as whole lists: flashcard decks, notes, mind maps, study stats
    if ((m = /^\/api\/(decks|notes|maps|stats|folders)$/.exec(p))) {
      const f = join(DATA, m[1] + '.json')
      if (req.method === 'GET') return send(res, 200, readJson(f, m[1] === 'stats' || m[1] === 'folders' ? {} : []))
      if (req.method === 'PUT') { writeFileSync(f, JSON.stringify(await json(req))); return send(res, 200, { ok: true }) }
    }
    if ((m = /^\/api\/jargon\/([a-z]+(?:\/[a-z]+)?)$/.exec(p)) && (req.method === 'GET' || req.method === 'POST')) {
      const body = req.method === 'POST' ? JSON.stringify(await json(req)) : undefined
      if (/^(translate|correct|reverse|eval\/start)$/.test(m[1])) stopLlama() // one GPU: make room
      const r = await jargon(req.method, m[1], url.search, body)
      res.writeHead(r.status, { 'content-type': MIME['.json'] }); return res.end(r.body)
    }
    if (p === '/api/pdf' && req.method === 'POST') {
      const b = await json(req)
      const pdf = await htmlToPdf(String(b.html || ''))
      res.writeHead(200, { 'content-type': 'application/pdf', 'content-length': pdf.length }); return res.end(pdf)
    }
    if ((m = /^\/export\/([\w-]+\.html)$/.exec(p))) return serveFile(res, join(EXPORTS, m[1]))
    if (p === '/her.js') return send(res, 200, herModule(), MIME['.js'])
    if (p === '/quips.js') return send(res, 200, readFileSync(join(ROOT, 'quips.mjs'), 'utf8'), MIME['.js'])
    if (p === '/favicon.ico') return serveFile(res, join(ROOT, 'lilith.ico'))
    const file = join(PUB, p === '/' ? 'index.html' : decodeURIComponent(p))
    if (!file.startsWith(PUB)) return send(res, 403, { error: 'forbidden' })
    if (req.headers['x-lilith-remote'] === '1' && file === join(PUB, 'index.html')) // the phone: hides what only works on the PC itself
      return send(res, 200, readFileSync(file, 'utf8').replace('<body>', '<body class="remote">'), MIME['.html'])
    return serveFile(res, file)
  } catch (e) {
    if (!res.headersSent) send(res, 500, { error: String(e.message || e) })
    else res.end()
  }
})
