// lilith remote: lets the Android app (or anything holding the pairing token) chat with lilith on this PC.
//
//   node desktop/remote.mjs on       turn it on and print the address and token to type into the phone
//   node desktop/remote.mjs off      turn it off
//   node desktop/remote.mjs pair     print them again
//   node desktop/remote.mjs new      make a new token (the old one stops working)
//
// When it's on, the desktop server opens a second port (7478, or LILITH_REMOTE_PORT) on every network
// interface. It is not the main server: every request needs the token (a Bearer header, or the cookie the
// phone app sets), and only what the phone needs passes through: the app itself, chats, study tools, sources
// and search. Nothing that drives the PC: no snipping, microphone, code mode, project files or shell.
// Use it over Tailscale or your home Wi-Fi; don't forward the port to the internet, since it is plain http.
import http from 'node:http'
import os from 'node:os'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes, timingSafeEqual } from 'node:crypto'

const HERE = dirname(fileURLToPath(import.meta.url))
const DATA = process.env.LILITH_DATA || join(HERE, 'data')
const FILE = join(DATA, 'remote.json')
export const REMOTE_PORT = +(process.env.LILITH_REMOTE_PORT || 7478)

const ALPHA = 'abcdefghjkmnpqrstuvwxyz23456789' // no 0/o, 1/l/i: easy to type on a phone
const newToken = () => [...randomBytes(24)].map(b => ALPHA[b % ALPHA.length]).join('').match(/.{4}/g).join('-')

function load() { try { return JSON.parse(readFileSync(FILE, 'utf8')) } catch { return {} } }
function save(c) { mkdirSync(DATA, { recursive: true }); writeFileSync(FILE, JSON.stringify(c, null, 2)) }
export function remoteConfig() {
  const c = load()
  if (!c.token) { c.token = newToken(); c.enabled ??= false; save(c) }
  return c
}

// the settings dialog's phone switch: turn it on or off, or make a new token (the old one stops working at once)
export function setRemote({ enabled, newToken: fresh } = {}) {
  const c = remoteConfig()
  if (typeof enabled === 'boolean') c.enabled = enabled
  if (fresh) c.token = newToken()
  save(c)
  return c
}
// what the phone app's QR scanner reads: every address, Tailscale first, and the token
export const pairLink = c => `lilith://pair?a=${encodeURIComponent(addresses().map(a => `${a.ip}:${REMOTE_PORT}`).join(','))}&t=${encodeURIComponent(c.token)}`

// what the phone may reach: method + path
const CHAT = /^\/api\/chats\/[\w-]{4,60}$/, SOURCE = /^\/api\/sources(\/[0-9a-f]{10}(\/(crawl|refresh|stop))?)?$/
const ALLOW = [
  ['GET', /^\/(index\.html|app\.js|js\/[a-z]+\.js|style\.css|translate\.js|translate\.css|her\.js|quips\.js|favicon\.ico|manifest\.json)?$/],
  ['GET', /^\/vendor\/([\w-][\w.-]*\/)?[\w-][\w.-]*$/],
  ['GET', /^\/api\/(ping|state|chats|search|read|imagesearch|proxy)$/],
  ['POST', /^\/api\/(chat|images|settings|task|mapbuild|pdf|sources\/search)$/],
  ['GET', CHAT], ['PUT', CHAT], ['DELETE', CHAT],
  ['GET', SOURCE], ['POST', SOURCE], ['PATCH', SOURCE], ['DELETE', SOURCE],
  ['GET', /^\/api\/(decks|notes|maps|stats|folders)$/], ['PUT', /^\/api\/(decks|notes|maps|stats|folders)$/],
  ['GET', /^\/img\/[\w.-]+$/],
  ['GET', /^\/export\/[\w-]+\.html$/],
]
export const allowed = (method, path) => ALLOW.some(([m, re]) => m === method && re.test(path))
const cookieToken = c => /(?:^|;\s*)lilith_token=([^;]+)/.exec(c || '')?.[1]

const norm = t => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '')
function tokenOk(given, token) {
  const a = Buffer.from(norm(given)), b = Buffer.from(norm(token))
  return a.length === b.length && timingSafeEqual(a, b)
}

// a few wrong tokens and that address waits a while
const fails = new Map()
const blocked = ip => { const f = fails.get(ip); return f && f.n >= 8 && Date.now() - f.at < 10 * 60e3 }
const failed = ip => { const f = fails.get(ip) || { n: 0, at: 0 }; if (Date.now() - f.at > 10 * 60e3) f.n = 0; f.n++; f.at = Date.now(); fails.set(ip, f) }

let running = null
export const remoteRunning = () => !!running
// open or close the port to match the config; called at startup and whenever the switch changes
export function applyRemote(localPort) {
  const on = remoteConfig().enabled
  if (on && !running) running = startRemote(localPort)
  if (!on && running) { running.close(); running.closeAllConnections?.(); running = null; console.log('lilith remote: closed') }
}

function startRemote(localPort) {
  const server = http.createServer((req, res) => {
    const { token } = remoteConfig() // read every time, so a new token takes over at once
    const ip = req.socket.remoteAddress || ''
    const deny = (code, error) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error })) }
    if (blocked(ip)) return deny(429, 'too many wrong tokens, wait 10 minutes')
    const auth = /^Bearer (.+)$/i.exec(req.headers.authorization || '')?.[1] || decodeURIComponent(cookieToken(req.headers.cookie) || '')
    if (!tokenOk(auth, token)) { failed(ip); return deny(401, 'wrong token') }
    fails.delete(ip)
    const path = new URL(req.url, 'http://x').pathname
    if (!allowed(req.method, path)) return deny(403, 'not available remotely')

    const headers = { ...req.headers, host: `127.0.0.1:${localPort}` }
    delete headers.authorization; delete headers.cookie; delete headers.origin; delete headers.referer
    headers['x-lilith-remote'] = '1' // the server turns code mode off for these: the phone never gets files or a shell
    const up = http.request({ host: '127.0.0.1', port: localPort, path: req.url, method: req.method, headers }, r => {
      res.writeHead(r.statusCode || 502, r.headers)
      r.pipe(res)
    })
    up.on('error', e => { if (!res.headersSent) deny(502, String(e.message || e)); else res.end() })
    res.on('close', () => up.destroy()) // the phone left: stop the reply on the PC too
    req.pipe(up)
  })
  server.on('error', e => console.error(`lilith remote: couldn't open port ${REMOTE_PORT}: ${e.message}`))
  server.listen(REMOTE_PORT, '0.0.0.0', () => console.log(`lilith remote: listening on port ${REMOTE_PORT}`))
  return server
}

export function addresses() {
  const out = []
  for (const [name, list] of Object.entries(os.networkInterfaces()))
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal && !/vEthernet|WSL|Hyper-V|VirtualBox|VMware|Loopback|docker/i.test(name)) // virtual adapters: no phone can reach those
      out.push({ name, ip: a.address, tailscale: /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a.address) || /tailscale/i.test(name) })
  return out.sort((a, b) => b.tailscale - a.tailscale)
}

function printPairing(c) {
  console.log(`\nlilith remote is ${c.enabled ? 'ON' : 'OFF'}\n`)
  console.log('In the Android app, enter:\n')
  for (const a of addresses()) console.log(`  address  ${a.ip}:${REMOTE_PORT}   ${a.tailscale ? '(Tailscale: works anywhere)' : `(${a.name}: same Wi-Fi only)`}`)
  console.log(`  token    ${c.token}\n`)
  if (!addresses().some(a => a.tailscale)) console.log('Tailscale isn\'t running on this PC. Install it from tailscale.com to reach lilith away from home.\n')
  if (c.enabled) console.log('Restart lilith (desktop app or `npm run web`) if it is already open.\n')
}

const DIRECT = !!process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase()
if (DIRECT) {
  const cmd = process.argv[2] || 'pair'
  const c = remoteConfig()
  if (cmd === 'on') c.enabled = true
  else if (cmd === 'off') c.enabled = false
  else if (cmd === 'new') c.token = newToken()
  else if (cmd !== 'pair') { console.log('usage: node desktop/remote.mjs on | off | pair | new'); process.exit(1) }
  save(c)
  printPairing(c)
}
