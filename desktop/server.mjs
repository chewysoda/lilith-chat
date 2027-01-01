#!/usr/bin/env node
// lilith desktop: the chat as its own app window. A small local server (no npm packages) serves the UI in
// desktop/public and talks to Ollama, llama.cpp and Claude Code the same way the terminal app does.
//   node desktop/server.mjs          start it, then open http://127.0.0.1:7477
//   node desktop/server.mjs --open   start it and open it in a browser's app mode (Edge --app); it quits when the window closes
// The standalone app (desktop/electron/main.mjs) imports this file and calls start(): the server then runs inside
// the app's own process and the app draws the window itself.
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { start } from './server/index.mjs'

const DIRECT = !!process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase() // run with node, not imported
if (DIRECT) start().then(r => console.log(r.existing ? `lilith is already running at ${r.origin}` : `lilith desktop on ${r.origin}`), e => { console.error(String(e.message || e)); process.exit(1) })

export { start, stop, setPdfRenderer, ORIGIN, DATA } from './server/index.mjs'
