// starting and stopping the server, and what gets loaded ahead of time
import { detectEngine } from '../web.mjs'
import { applyRemote } from '../remote.mjs'
import { stopJargon } from '../jargon.mjs'
import { vars, HOST, OPEN, ORIGIN, PORT, api, clients, isClaude, isLlama, openWindow, server, settings, stopLlama } from './index.mjs'

// load the chat model when lilith opens, so the first answer doesn't wait for it
async function warmModel() {
  if (!settings.model || isClaude(settings.model) || isLlama(settings.model)) return
  // the context size has to match a real chat's, or Ollama loads the model again
  await api('/api/generate', { model: settings.model, prompt: '', options: { num_ctx: settings.ctx || 16384 } })
}

// start the server. Resolves with its address; if lilith is already running there, resolves with that one instead.
export function start({ open = OPEN, quitWhenClosed = OPEN } = {}) {
  return new Promise((done, fail) => {
    server.once('error', async e => {
      if (e.code !== 'EADDRINUSE') return fail(e)
      try { if ((await (await fetch(ORIGIN + '/api/ping')).json()).lilith) { if (open) openWindow(); return done({ origin: ORIGIN, existing: true }) } } catch {}
      fail(new Error(`port ${PORT} is taken by something else. Set LILITH_PORT to use another.`))
    })
    server.listen(PORT, HOST, () => {
      if (!process.env.LILITH_OFFLINE) { // LILITH_OFFLINE=1 (tests): don't probe search engines or start Docker
        detectEngine().catch(() => {})
        setInterval(() => detectEngine().catch(() => {}), 60000).unref()
        if (!process.env.LILITH_NO_WARM) warmModel().catch(() => {}) // LILITH_NO_WARM=1 keeps the GPU free
      }
      if (open) openWindow()
      applyRemote(PORT) // the phone app's port, if it's switched on (desktop/remote.mjs)
      if (quitWhenClosed) {
        // quit 20 s after the last window closes (a reload reconnects well inside that)
        setInterval(() => { if (clients <= 0 && Date.now() - vars.lastSeen > 20000) { stopLlama(); process.exit(0) } }, 5000)
        vars.lastSeen = Date.now() + 40000 // time for the window to open
      }
      done({ origin: ORIGIN, existing: false })
    })
  })
}
export function stop() { stopLlama(); stopJargon(); try { server.close() } catch {} }
