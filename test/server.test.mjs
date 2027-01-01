import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import http from 'node:http'

const DATA = mkdtempSync(join(tmpdir(), 'lilith-test-'))
const PORT = 20000 + Math.floor(Math.random() * 20000)
process.env.LILITH_DATA = DATA
process.env.LILITH_PORT = String(PORT)
process.env.LILITH_OFFLINE = '1'
const REMOTE = PORT + 1
process.env.LILITH_REMOTE_PORT = String(REMOTE)
let srv

before(async () => {
  srv = await import('../desktop/server.mjs')
  await srv.start({ open: false, quitWhenClosed: false })
})
after(() => { srv?.stop(); rmSync(DATA, { recursive: true, force: true }) })

// a raw request, so tests can set Host and Origin the way a browser (or an attacker's page) would
function req(method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, method, path, headers }, res => {
      let data = ''; res.setEncoding('utf8')
      res.on('data', d => { data += d }); res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'] || '', body: data }))
    })
    r.on('error', reject)
    if (body !== undefined) r.write(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body))
    r.end()
  })
}
const json = r => JSON.parse(r.body)

test('ping answers', async () => {
  const r = await req('GET', '/api/ping')
  assert.equal(r.status, 200)
  assert.deepEqual(json(r), { lilith: true })
})

test('the page itself is served', async () => {
  const r = await req('GET', '/')
  assert.equal(r.status, 200)
  assert.match(r.type, /text\/html/)
})

test('files outside the public folder are refused', async () => {
  for (const p of ['/../server.mjs', '/..%2fserver.mjs', '/%2e%2e/%2e%2e/config.json']) {
    const r = await req('GET', p)
    assert.ok(r.status === 403 || r.status === 404, `${p} -> ${r.status}`)
    assert.ok(!r.body.includes('createServer'), `${p} leaked server code`)
  }
})

test('a chat can be saved, read, listed and deleted', async () => {
  const id = '20261212-test'
  assert.equal((await req('PUT', `/api/chats/${id}`, { body: { title: 'hello', folder: 'school', messages: [{ role: 'user', content: 'hi' }] } })).status, 200)
  const got = json(await req('GET', `/api/chats/${id}`))
  assert.equal(got.title, 'hello'); assert.equal(got.id, id); assert.equal(got.folder, 'school'); assert.ok(got.updated)
  assert.ok(json(await req('GET', '/api/chats')).some(c => c.id === id), 'listed')
  assert.equal((await req('DELETE', `/api/chats/${id}`)).status, 200)
  assert.equal((await req('GET', `/api/chats/${id}`)).status, 404)
})

test('chat ids that could escape the chats folder are refused', async () => {
  for (const id of ['..', 'a', '..%2f..%2fconfig', 'x'.repeat(61)]) {
    const r = await req('GET', `/api/chats/${id}`)
    assert.notEqual(r.status, 200, id)
  }
})

test('study lists (notes, decks, maps) round-trip', async () => {
  const notes = [{ id: 'n1', title: 'cells', markdown: '# Cells' }]
  assert.equal((await req('PUT', '/api/notes', { body: notes })).status, 200)
  assert.deepEqual(json(await req('GET', '/api/notes')), notes)
  assert.deepEqual(json(await req('GET', '/api/decks')), [])
})

test('only pictures can be uploaded, and image ids are checked', async () => {
  const png = Buffer.from('89504e470d0a1a0a', 'hex')
  const up = await req('POST', '/api/images', { headers: { 'content-type': 'image/png' }, body: png })
  assert.equal(up.status, 200)
  const { id } = json(up)
  assert.match(id, /\.png$/)
  assert.equal((await req('GET', `/img/${id}`)).status, 200)
  assert.equal((await req('POST', '/api/images', { headers: { 'content-type': 'text/html' }, body: '<script>' })).status, 415)
  assert.notEqual((await req('GET', '/img/..%2f..%2fsettings.json')).status, 200)
})

test("another website's page can't call the api", async () => {
  const r = await req('POST', '/api/settings', { headers: { origin: 'https://evil.example.com', 'content-type': 'application/json' }, body: { system: 'pwned' } })
  assert.equal(r.status, 403)
})

test('a DNS-rebinding page (its own Host, no Origin) is refused', async () => {
  // a site whose domain is pointed at 127.0.0.1: same-origin GETs carry its Host and no Origin header
  for (const path of ['/api/chats', '/api/notes', '/api/state']) {
    const r = await req('GET', path, { headers: { host: `evil.example.com:${PORT}` } })
    assert.equal(r.status, 403, path)
  }
})

test('the phone port passes token-holding requests through to the server', async () => {
  const { setRemote, applyRemote } = await import('../desktop/remote.mjs')
  const { token } = setRemote({ enabled: true })
  applyRemote(PORT)
  const phone = (path, t) => fetch(`http://127.0.0.1:${REMOTE}${path}`, { headers: t ? { authorization: `Bearer ${t}` } : {} })
  for (let i = 0; i < 50; i++) { try { await phone('/api/ping', token); break } catch { await new Promise(r => setTimeout(r, 100)) } }
  try {
    const ok = await phone('/api/ping', token)
    assert.equal(ok.status, 200)
    assert.deepEqual(await ok.json(), { lilith: true })
    assert.equal((await phone('/api/chats', token)).status, 200)
    assert.equal((await phone('/api/ping')).status, 401)
    assert.equal((await phone('/api/snip', token)).status, 403) // never anything that drives the PC
  } finally { setRemote({ enabled: false }); applyRemote(PORT) }
})

test('the window itself (localhost or 127.0.0.1) is let through', async () => {
  for (const host of [`127.0.0.1:${PORT}`, `localhost:${PORT}`]) assert.equal((await req('GET', '/api/ping', { headers: { host } })).status, 200, host)
})

test('settings: good values are saved, bad ones are refused and change nothing', async () => {
  const save = body => req('POST', '/api/settings', { body })
  assert.equal(json(await save({ ctx: 8192, temperature: null, webcfg: { depth: 'deep', blocked: 'a.com b.com' } })).ctx, 8192)
  for (const bad of [{ ctx: 'lots' }, { web: 'sometimes' }, { study: 'biology' }, { webcfg: { depth: 7 } }, { pomodoro: null }, { sass: false, ctx: -1 }]) {
    const r = await save(bad)
    assert.equal(r.status, 400, JSON.stringify(bad))
    assert.match(json(r).error, /bad value for/)
  }
  const now = json(await save({ constructor: 1, nonsense: 2 }))
  assert.equal(now.ctx, 8192); assert.equal(now.webcfg.depth, 'deep'); assert.deepEqual(now.webcfg.blocked, ['a.com', 'b.com'])
  assert.ok(!Object.hasOwn(now, 'nonsense') && !Object.hasOwn(now, 'constructor'))
})

test('pages carry a script policy, and images are sandboxed', async () => {
  const headers = path => new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: PORT, path }, r => { r.resume(); resolve(r.headers) }).on('error', reject))
  const page = await headers('/')
  assert.match(page['content-security-policy'], /script-src 'self'/)
  assert.doesNotMatch(page['content-security-policy'], /script-src[^;]*'unsafe-(inline|eval)'/)
  assert.equal(page['x-content-type-options'], 'nosniff')
  for (const p of ['/api/proxy?u=x', '/img/a.svg']) assert.match((await headers(p))['content-security-policy'], /sandbox/, p)
})

test('every script the page loads is served, and the phone may load it too', async () => {
  const { allowed } = await import('../desktop/remote.mjs')
  const seen = new Set(), todo = ['/app.js']
  while (todo.length) {
    const p = todo.pop()
    if (seen.has(p)) continue
    seen.add(p)
    const r = await req('GET', p)
    assert.equal(r.status, 200, p)
    assert.ok(allowed('GET', p), `phone blocked from ${p}`)
    for (const [, from] of r.body.matchAll(/^(?:import|export)\b[^'"]*from '([^']+)'/gm)) if (!from.startsWith('node:')) todo.push(new URL(from, 'http://x' + p).pathname)
  }
  assert.ok(seen.size > 20, `only ${seen.size} scripts found`)
})
