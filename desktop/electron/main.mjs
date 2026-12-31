// lilith as a standalone app: Electron hosts the lilith server inside its own process and draws the window itself.
// No browser, no console window, its own taskbar entry. PDFs print with the app's own Chromium.
//   npx electron .                     run it from the repo
//   node desktop/electron/build.mjs    package it as dist\Lilith-win32-x64\Lilith.exe
// The packaged app is a thin shell: it runs the server and UI from the lilith folder named in home.json, so your
// chats, settings and any edits to the code are the same ones the terminal app and `node desktop/server.mjs` use.
import { app, BrowserWindow, Menu, shell, session, dialog } from 'electron'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, dirname, basename, extname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return d } }

// where the lilith folder is: next to this file when run from the repo, or wherever home.json says when packaged
function findHome() {
  const fromFile = readJson(join(HERE, 'home.json'), {}).home
  for (const h of [process.env.LILITH_HOME, fromFile, join(HERE, '..', '..')]) {
    if (h && existsSync(join(h, 'desktop', 'server.mjs'))) return h
  }
  return null
}

// its own port: never attach to a browser-mode server (`node desktop/server.mjs`) that may be running older code
process.env.LILITH_PORT ||= '7479' // 7478 is the phone's remote port (desktop/remote.mjs)
if (process.env.LILITH_PROFILE) app.setPath('userData', process.env.LILITH_PROFILE) // tests: a separate profile and instance lock
app.setAppUserModelId('lilith.desktop')
if (!app.requestSingleInstanceLock()) app.exit(0) // quit() would let the rest of this file start a second server first

let win = null, srv = null, origin = ''
const HOME = findHome()
const ICON = HOME ? join(HOME, 'lilith.ico') : undefined

// ---------------------------------------------------------------- window size and place, kept between runs
const stateFile = () => join(srv?.DATA || app.getPath('userData'), 'window-state.json')
function saveBounds() {
  if (!win || win.isDestroyed()) return
  try { writeFileSync(stateFile(), JSON.stringify({ bounds: win.getNormalBounds(), max: win.isMaximized(), zoom: win.webContents.getZoomFactor() })) } catch {}
}

// ---------------------------------------------------------------- PDF export without Edge
async function printPdf(url) {
  const w = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { sandbox: true, offscreen: false } })
  try {
    await w.loadURL(url)
    // every picture and font, up to 25 s
    await w.webContents.executeJavaScript(`new Promise(done => { const t0 = Date.now(); const ok = () => document.readyState === 'complete' && [...document.images].every(i => i.complete); (function wait() { if (ok() || Date.now() - t0 > 25000) document.fonts.ready.then(() => setTimeout(done, 300)); else setTimeout(wait, 200) })() })`)
    return await w.webContents.printToPDF({
      printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: '<div style="font:9px sans-serif;color:#999;width:100%;text-align:center"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
      margins: { top: 0.5, bottom: 0.6, left: 0.55, right: 0.55 },
    })
  } finally { w.destroy() }
}

// ---------------------------------------------------------------- downloads go straight to Downloads, like a browser would
function uniquePath(dir, name) {
  const ext = extname(name), stem = basename(name, ext)
  let p = join(dir, name), n = 1
  while (existsSync(p)) p = join(dir, `${stem} (${n++})${ext}`)
  return p
}

function createWindow() {
  const st = readJson(stateFile(), {})
  win = new BrowserWindow({
    width: st.bounds?.width || 1440, height: st.bounds?.height || 920, x: st.bounds?.x, y: st.bounds?.y,
    minWidth: 900, minHeight: 600, show: false, title: 'lilith', icon: ICON, backgroundColor: '#0e0a13', autoHideMenuBar: true,
    webPreferences: { preload: join(HERE, 'preload.cjs'), contextIsolation: true, sandbox: true, spellcheck: true },
  })
  win.setMenuBarVisibility(false)
  if (st.max) win.maximize()
  win.once('ready-to-show', () => { win.show(); if (st.zoom) win.webContents.setZoomFactor(st.zoom) })
  for (const ev of ['resize', 'move', 'close']) win.on(ev, saveBounds)
  win.on('closed', () => { win = null })

  // links to the web open in your browser; the app window only ever shows lilith
  const inside = u => u.startsWith(origin + '/')  || u === origin
  const preview = u => u.startsWith(origin + '/preview/') // code mode's site preview: a real browser, with devtools
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^(https?|mailto):/.test(url) && (!inside(url) || preview(url))) shell.openExternal(url); return { action: 'deny' } })
  win.webContents.on('will-navigate', (e, url) => { if (!inside(url)) { e.preventDefault(); if (/^(https?|mailto):/.test(url)) shell.openExternal(url) } })
  // right-click: spelling fixes, copy and paste
  win.webContents.on('context-menu', (_, p) => {
    const items = []
    for (const s of p.dictionarySuggestions.slice(0, 5)) items.push({ label: s, click: () => win.webContents.replaceMisspelling(s) })
    if (p.misspelledWord) items.push({ label: 'add to dictionary', click: () => win.webContents.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, { type: 'separator' })
    if (p.linkURL && /^https?:/.test(p.linkURL) && !inside(p.linkURL)) items.push({ label: 'open link in browser', click: () => shell.openExternal(p.linkURL) }, { type: 'separator' })
    if (p.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' })
    else if (p.selectionText) items.push({ role: 'copy' })
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win })
  })
  win.loadURL(origin + '/')
}

// keys a browser would have (the menu bar itself stays hidden)
function setMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'view', submenu: [
      { role: 'reload', accelerator: 'F5' }, { role: 'forceReload', accelerator: 'Ctrl+F5' }, { role: 'toggleDevTools', accelerator: 'Ctrl+Shift+I' },
      { type: 'separator' }, { role: 'resetZoom', accelerator: 'Ctrl+0' }, { role: 'zoomIn', accelerator: 'Ctrl+=' }, { role: 'zoomIn', accelerator: 'Ctrl+Plus', visible: false }, { role: 'zoomOut', accelerator: 'Ctrl+-' },
      { type: 'separator' }, { role: 'togglefullscreen', accelerator: 'F11' },
    ] },
  ]))
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } else if (origin) createWindow() })
app.on('window-all-closed', () => { srv?.stop?.(); app.quit() })

app.whenReady().then(async () => {
  if (!HOME) {
    dialog.showErrorBox('lilith', "Can't find the lilith folder (desktop\\server.mjs). Set LILITH_HOME, or fix home.json next to the app.")
    return app.quit()
  }
  setMenu()
  try {
    srv = await import(pathToFileURL(join(HOME, 'desktop', 'server.mjs')).href)
    const r = await srv.start({ open: false, quitWhenClosed: false })
    origin = r.origin
    if (!r.existing) srv.setPdfRenderer(printPdf)
  } catch (e) {
    dialog.showErrorBox('lilith', `The lilith server didn't start:\n${e.message || e}`)
    return app.quit()
  }
  // the mic, clipboard and notifications, for lilith's own pages only
  const ours = u => { try { return new URL(u).origin === origin } catch { return false } }
  session.defaultSession.setPermissionRequestHandler((wc, perm, ok) => ok(ours(wc.getURL()) && ['media', 'clipboard-read', 'clipboard-sanitized-write', 'notifications', 'fullscreen'].includes(perm)))
  session.defaultSession.setPermissionCheckHandler((wc, perm, reqOrigin) => ours(reqOrigin || wc?.getURL() || '') && ['media', 'clipboard-read', 'clipboard-sanitized-write', 'notifications', 'fullscreen'].includes(perm))
  session.defaultSession.on('will-download', (_, item) => {
    const dir = app.getPath('downloads'); mkdirSync(dir, { recursive: true })
    item.setSavePath(uniquePath(dir, item.getFilename()))
  })
  createWindow()
  if (process.env.LILITH_SMOKE) { // test hook: a module that drives the window, then quits
    try { await (await import(pathToFileURL(process.env.LILITH_SMOKE).href)).default({ app, win, origin, BrowserWindow }) }
    catch (e) { console.error('smoke failed:', e); app.exit(1) }
  }
})
