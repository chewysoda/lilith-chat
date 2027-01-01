// sending
import { quip } from '/quips.js'
import {
  vars, $, CODE_SAY, HER, S, blankChat, bump, composer, drawChips, drawStatus, input, modelOf, pick, renderLive, renderLog, saveChat, say, setMood,
  shortModel, toast,
} from './index.js'

export function autosize() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, innerHeight * 0.4) + 'px' }
input.addEventListener('input', autosize)
input.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit() }
})
composer.addEventListener('submit', e => { e.preventDefault(); vars.gen ? stop() : submit() })
function submit() {
  const text = input.value.trim()
  if (vars.pending.some(a => a.loading)) return toast('hang on, still adding your files')
  if (!text && !vars.pending.length) return
  if (vars.gen) return toast('still answering. esc stops it')
  input.value = ''; autosize()
  send(text)
}
export async function send(text, { extraSystem = '' } = {}) {
  if (!vars.chat) vars.chat = blankChat()
  if (!S.settings.model) return toast('pick a model first', true)
  const images = [], files = []
  for (const a of vars.pending) {
    if (a.kind === 'image') { vars.chat.imgCount = (vars.chat.imgCount || 0) + 1; images.push({ id: a.id, w: a.w, h: a.h, label: `img${vars.chat.imgCount}`, ...(a.note ? { note: a.note } : {}) }) }
    else files.push({ name: a.name, text: a.text, ...(a.cut ? { cut: true } : {}), ...(a.pdf ? { pages: a.pdf.pages } : {}) })
  }
  vars.pending = []; drawChips()
  const m = modelOf(S.settings.model)
  if (images.length && m && !m.caps.includes('vision')) toast(`${shortModel(m.name)} can't see images. Pick one with the "eyes" badge, or Claude.`, true)
  bump({ msgs: 1 })
  vars.chat.messages.push({ role: 'user', content: text, time: Date.now(), ...(images.length ? { images } : {}), ...(files.length ? { files } : {}) })
  if (!vars.chat.title) vars.chat.title = (text || files[0]?.name || 'snip').replace(/\s+/g, ' ').slice(0, 60)
  await reply({ extraSystem })
}
async function reply({ extraSystem = '' } = {}) {
  const coding = !!S.settings.code?.on
  const msg = { role: 'assistant', model: S.settings.model, content: '', thinking: '', steps: [], time: Date.now(), thinkOpen: !!S.settings.showThinking, ...(coding ? { code: S.settings.code.root } : {}) }
  const history = vars.chat.messages.filter(m => m.role !== 'note').map(({ thinkOpen, thinking, ...m }) => m)
  vars.chat.messages.push(msg)
  renderLog()
  vars.gen = { ctrl: new AbortController(), msg, phase: 'wait', start: Date.now() }
  setSending(true)
  const ask = vars.chat.messages.findLast(m => m.role === 'user') // her lines are about what you asked
  const line = vars.gen.line = (ev, extra) => quip(ev, { text: ask?.content, images: ask?.images?.length, ...extra })
  say(line('wait') || pick(HER.wait))
  let thinkStart = 0
  const isC = modelOf(msg.model)?.kind === 'claude'
  try {
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: vars.gen.ctrl.signal,
      body: JSON.stringify({ model: msg.model, messages: history, web: S.settings.web, study: S.settings.study, extraSystem, claudeSid: isC && !coding ? vars.chat.claude?.sid : null, code: coding }),
    })
    if (!res.ok) throw new Error(await res.text())
    const reader = res.body.getReader(), dec = new TextDecoder()
    let buf = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buf += dec.decode(value, { stream: true })
      let k
      while ((k = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, k); buf = buf.slice(k + 2)
        const ev = /^event: (.+)$/m.exec(block)?.[1], data = /^data: (.*)$/m.exec(block)?.[1]
        if (!ev || data == null) continue
        onEvent(ev, JSON.parse(data))
      }
    }
    function onEvent(ev, d) {
      if (ev === 'think') {
        if (!thinkStart) thinkStart = vars.gen.thinkStart = Date.now()
        if (vars.gen.phase !== 'think') say(line('thinking') || pick(HER.thinking))
        vars.gen.phase = 'think'; msg.thinking += d.text; vars.lastTok = Date.now()
      } else if (ev === 'delta') {
        if (thinkStart && !msg.thinkMs) msg.thinkMs = Date.now() - thinkStart
        if (vars.gen.phase !== 'answer') { say(line('answer') || pick(HER.answer)); msg.thinkOpen = false }
        vars.gen.phase = 'answer'; msg.content += d.text; vars.lastTok = Date.now()
      } else if (ev === 'trim') msg.content = msg.content.slice(0, -d.n)
      else if (ev === 'replace') msg.content = msg.content.slice(0, msg.content.length - d.from) + d.text
      else if (ev === 'step') {
        msg.steps[d.i] = d.step; vars.gen.phase = 'tool'
        if (d.step.status === 'running' && CODE_SAY[d.step.name]) say(CODE_SAY[d.step.name](d.step.arg))
        else if (d.step.status === 'running') {
          const a = d.step.arg || ''
          say(d.step.name === 'image_search' ? line('pics', { query: a }) || pick(HER.pics)
            : d.step.name === 'web_search' ? line('search', { query: a }) || pick(HER.search)
            : d.step.name === 'search_sources' ? line('sources') || 'checking your sources…'
            : line('reading', { page: a }) || `reading ${a || 'a page'}…`)
        }
      } else if (ev === 'note') vars.chat.messages.splice(vars.chat.messages.indexOf(msg), 0, { role: 'note', content: d.text, error: true })
      else if (ev === 'claude') vars.chat.claude = { ...vars.chat.claude, sid: d.sid, ctx: d.ctx, window: d.window || vars.chat.claude?.window, cost: (vars.chat.claude?.cost || 0) + (d.cost || 0) }
      else if (ev === 'code') { msg.changed = d.changed; if (d.changed?.length) say(`touched ${d.changed.length} file${d.changed.length === 1 ? '' : 's'}. check my work ⌨`) }
      else if (ev === 'done') { msg.stats = d.stats; msg.ms = d.ms; if (d.trail?.length) msg.trail = d.trail }
      else if (ev === 'error') msg.error = d.text
      if (ev === 'note') renderLog(); else renderLive()
    }
    const web = msg.steps.some(s => s?.name === 'web_search')
    if (msg.error) { say(line('error') || pick(HER.error)); setMood('worried', 6000) }
    else { say((web && Math.random() < 0.5 && line('doneWeb')) || line('done') || pick(HER.done)); setMood('happy') }
  } catch (e) {
    if (e.name === 'AbortError') { msg.stopped = true; say(line('stop') || pick(HER.stop)) }
    else { msg.error = String(e.message || e); say(line('error') || pick(HER.error)); setMood('worried', 6000) }
  } finally {
    if (thinkStart && !msg.thinkMs) msg.thinkMs = Date.now() - thinkStart
    msg.ms ||= Date.now() - msg.time
    vars.gen = null
    setSending(false)
    renderLog()
    saveChat(true)
    drawStatus()
    if (document.hidden && msg.ms > 12000) ding()
  }
}
export function stop() { vars.gen?.ctrl.abort() }
function setSending(on) { const b = $('#sendBtn'); b.classList.toggle('stop', on); b.title = on ? 'stop (Esc)' : 'send (Enter)' }
export function retry(i) {
  if (vars.gen) return
  vars.chat.messages = vars.chat.messages.slice(0, i).filter((m, k, a) => !(m.role === 'note' && k === a.length - 1))
  if (modelOf(S.settings.model)?.kind === 'claude') vars.chat.claude = { ...vars.chat.claude, sid: null } // its session already holds that answer
  reply()
}
export function editFrom(i) {
  if (vars.gen) return
  const m = vars.chat.messages[i]
  input.value = m.content; autosize(); input.focus()
  vars.pending = (m.images || []).map(im => ({ kind: 'image', id: im.id, w: im.w, h: im.h, url: `/img/${im.id}`, note: im.note }))
    .concat((m.files || []).map(f => ({ kind: 'file', name: f.name, text: f.text, cut: f.cut })))
  vars.chat.imgCount = Math.max(0, (vars.chat.imgCount || 0) - (m.images?.length || 0))
  vars.chat.messages = vars.chat.messages.slice(0, i)
  if (vars.chat.claude) vars.chat.claude.sid = null
  drawChips(); renderLog(); saveChat()
}
export function ding() {
  try { const a = new AudioContext(), o = a.createOscillator(), g = a.createGain(); o.frequency.value = 660; g.gain.setValueAtTime(0.08, a.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.6); o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + 0.6) } catch {}
}
