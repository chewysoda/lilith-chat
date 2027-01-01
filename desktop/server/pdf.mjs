// pdf export
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, unlinkSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import os from 'node:os'
import { DATA, ORIGIN, findBrowser, newId } from './index.mjs'

// The window sends a finished, print-styled page; a headless Edge opens it from this server (so images,
// snips and math fonts load) and prints it with backgrounds through the DevTools protocol.
export const EXPORTS = join(DATA, 'export')
let pdfRenderer = null // the standalone app prints with its own Chromium: (url) => Promise<Buffer>
export function setPdfRenderer(fn) { pdfRenderer = fn }
const PDF_LIMIT = 60000
function pdfTimeout(work) {
  let t
  const late = new Promise((_, j) => { t = setTimeout(() => j(new Error(`PDF export took longer than ${PDF_LIMIT / 1000} s, so it was stopped. Try again, or export fewer messages.`)), PDF_LIMIT) })
  return Promise.race([work, late]).finally(() => clearTimeout(t))
}
export async function htmlToPdf(html) {
  mkdirSync(EXPORTS, { recursive: true })
  const id = newId() + '.html', file = join(EXPORTS, id)
  writeFileSync(file, html)
  if (pdfRenderer) { try { return await pdfTimeout(pdfRenderer(`${ORIGIN}/export/${id}`)) } finally { try { unlinkSync(file) } catch {} } }
  const b = findBrowser()
  if (!b) { try { unlinkSync(file) } catch {} throw new Error('PDF export needs Edge or Chrome') }
  const profile = mkdtempSync(join(os.tmpdir(), 'lilith-print-')) // one each, so two exports at once can't collide
  const ed = spawn(b, ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', 'about:blank'], { stdio: 'ignore', windowsHide: true })
  const exited = new Promise(r => { ed.once('exit', r); ed.once('error', r) })
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const print = async () => {
    let port
    for (let i = 0; i < 80 && !port; i++) { try { port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim() } catch {} if (!port) await sleep(150) }
    if (!port) throw new Error("headless Edge didn't start")
    let tab
    for (let i = 0; i < 40 && !tab; i++) { try { tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page') } catch {} if (!tab) await sleep(150) }
    if (!tab) throw new Error('headless Edge opened no page to print')
    const ws = new WebSocket(tab.webSocketDebuggerUrl)
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('devtools connection failed')) })
    let n = 0
    const pend = new Map()
    ws.onmessage = e => { const msg = JSON.parse(e.data); if (msg.id && pend.has(msg.id)) { pend.get(msg.id)(msg); pend.delete(msg.id) } }
    const cmd = (method, params = {}) => new Promise((r, j) => { const i = ++n; pend.set(i, x => x.error ? j(new Error(x.error.message)) : r(x.result)); ws.send(JSON.stringify({ id: i, method, params })) })
    await cmd('Page.enable'); await cmd('Runtime.enable')
    await cmd('Page.navigate', { url: `${ORIGIN}/export/${id}` })
    // wait for every picture and font, up to 25 s
    await cmd('Runtime.evaluate', { awaitPromise: true, expression: `new Promise(done => { const t0 = Date.now(); const ok = () => document.readyState === 'complete' && [...document.images].every(i => i.complete); (function w() { if (ok() || Date.now() - t0 > 25000) document.fonts.ready.then(() => setTimeout(done, 300)); else setTimeout(w, 200) })() })` })
    const r = await cmd('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: '<div style="font:9px sans-serif;color:#999;width:100%;text-align:center"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
      marginTop: 0.5, marginBottom: 0.6, marginLeft: 0.55, marginRight: 0.55 })
    ws.close()
    return Buffer.from(r.data, 'base64')
  }
  try { return await pdfTimeout(print()) } finally {
    try { ed.kill() } catch {}
    try { unlinkSync(file) } catch {}
    // Edge holds its profile open for a moment after it's told to quit
    Promise.race([exited, sleep(5000)]).then(() => rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })).catch(() => {})
  }
}
