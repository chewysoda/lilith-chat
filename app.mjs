#!/usr/bin/env node
// lilith: a terminal chat for local Ollama models, with Lilith (or the classic mascot)
// and a neofetch-style system panel. No dependencies; Node 18+ and a truecolor terminal.
import {
  vars, MAX_TABS, SNAPSHOT, alloc, command, completeCommand, detectEngine, engine, info, initTabs, key, migrateOldSession, newTab, onData,
  placeSparkles, queueOf, refreshOllama, refreshPs, render, restore, runShell, sampleCpu, sampleGpu, saveTabs, send, sendText, setMouse, snapshot,
  speech, staticInfo, switchTab, tabIdx, tabs, tickMascot,
} from './tui/index.mjs'

if (SNAPSHOT) {
  await Promise.all([staticInfo(), sampleGpu(), refreshOllama(true), detectEngine()])
  sampleCpu()
  // TABS=n: open n tabs; TAB=n: start on tab n
  if (process.env.TABS) { initTabs(); while (tabs.length < +process.env.TABS && tabs.length < MAX_TABS) newTab(); switchTab(+(process.env.TAB || 1) - 1) }
  const prompt = process.argv[process.argv.indexOf('--snapshot') + 1]
  // BG=n: send in the open tab, switch to tab n while it answers (BACK=1 switches back before the frame)
  if (prompt && !prompt.startsWith('-') && process.env.BG) {
    const p = send(prompt); switchTab(+process.env.BG - 1)
    const mid = { gen: !!vars.gen, open: tabIdx, bgRunning: !!tabs[0].gen }
    await p
    process.stderr.write(`BG-CHECK ${JSON.stringify({ ...mid, unread: !!tabs[0].unread, otherMsgs: vars.msgs.filter(m => m.role !== 'note').length })}\n`)
    if (process.env.BACK) switchTab(0)
  } else for (const pr of [prompt, process.env.PROMPT2].filter(x => x && !x.startsWith('-'))) { // PROMPT2: a second message after the first
    if (pr.startsWith('/')) await command(pr)
    else if (pr.startsWith('!')) await runShell(pr.slice(1).trim())
    else await (pr.startsWith('?') ? send(pr.slice(1), { search: pr.slice(1) }) : send(pr))
  }
  // INPUT=text: what's typed in the input box (cursor at the end); KEYS=a,b: keys pressed after that (tab, shifttab, undo…)
  if (process.env.INPUT) { vars.input = Array.from(process.env.INPUT); vars.cur = vars.input.length }
  for (const k of (process.env.KEYS || '').split(',').filter(Boolean)) k === 'tab' ? completeCommand() : key(k)
  vars.shown = speech.length
  const out = snapshot()
  process.stderr.write(out + '\n')
  process.exit(0)
}

if (!process.stdin.isTTY) { console.error('lilith needs an interactive terminal (try Windows Terminal).'); process.exit(1) }
process.on('uncaughtException', e => { restore(); console.error(e); process.exit(1) })
process.on('SIGINT', () => key('ctrl-c'))
process.stdout.write('\x1b[?1049h\x1b[?25l\x1b[?7l\x1b[?2004h')
if (process.platform === 'win32') process.stdout.write('\x1b]0;lilith\x07')
setMouse()
process.stdin.setRawMode(true)
process.stdin.resume()
process.stdin.on('data', onData)
process.stdout.on('resize', () => { alloc(); render() })
alloc()
placeSparkles(vars.sprite)
migrateOldSession()
initTabs()
staticInfo()
sampleGpu()
refreshOllama(true)
detectEngine()
setInterval(() => { if (engine !== 'searxng') detectEngine() }, 30000) // picks up SearXNG once Docker has started it
setInterval(sampleCpu, 1500)
setInterval(sampleGpu, 2500)
setInterval(() => { if (info.offline) refreshOllama(); else refreshPs() }, 4000)
// half-typed messages are saved with the tabs a few seconds after they change, so they survive closing the window
let draftsSaved = null
function saveDrafts() {
  if (SNAPSHOT || !tabs.length) return
  const d = JSON.stringify(tabs.map((tb, i) => (i === tabIdx ? vars.input : tb.input).join('')))
  if (draftsSaved !== null && d !== draftsSaved) saveTabs()
  draftsSaved = d
}
let queueBusy = false
setInterval(() => {
  vars.t++
  // the next queued message goes out once the reply before it is done
  if (!vars.gen && !vars.ui && !queueBusy && queueOf().length) { queueBusy = true; Promise.resolve(sendText(queueOf().shift())).finally(() => { queueBusy = false }) }
  if (vars.t % 30 === 0) saveDrafts()
  tickMascot()
  if (vars.shown < speech.length) vars.shown++
  render()
}, 90)
