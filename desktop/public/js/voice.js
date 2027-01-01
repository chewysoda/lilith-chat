// read aloud, talk instead of typing, focus mode
import { $, PHONE, REMOTE, autosize, input, say, toast } from './index.js'

function plainSpeech(md) {
  return String(md)
    .replace(/```[\s\S]*?```/g, ' (code block) ')
    .replace(/\[\[\s*(?:snip|mark|pic|side|gallery)\s+[^\]|]*\|\s*([^\]]*)\]\]/g, ' ($1) ').replace(/\[\[[^\]]*\]\]/g, ' ')
    .replace(/\$\$[\s\S]+?\$\$/g, ' (formula) ')
    .replace(/\$([^$\n]+)\$/g, (_, t) => t.replace(/\\(frac|cdot|times|pi|sqrt)/g, ' $1 ').replace(/[\\{}^_]/g, ' '))
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#+\s*/gm, '').replace(/[*_`>|#]/g, '').replace(/\s+/g, ' ').trim()
}
export function speak(md, btn) {
  if (PHONE) { // the WebView has no voices: the phone's own text-to-speech reads it
    if (PHONE.speaking()) { PHONE.stopSpeaking(); return }
    PHONE.speak(plainSpeech(md))
    if (btn) { btn.textContent = 'stop reading'; let n = 0; const w = setInterval(() => { if (++n > 3 && !PHONE.speaking()) { clearInterval(w); btn.textContent = 'read aloud' } }, 400) }
    return say('fine, i\'ll read it to you. like a bedtime story ☾')
  }
  if (speechSynthesis.speaking) { speechSynthesis.cancel(); return }
  const u = new SpeechSynthesisUtterance(plainSpeech(md))
  const voices = speechSynthesis.getVoices()
  u.voice = voices.find(v => /Ava|Aria|Jenny|Emma/i.test(v.name) && /en/i.test(v.lang) && /Natural|Online/i.test(v.name)) || voices.find(v => /^en/i.test(v.lang)) || null
  u.rate = 1.05
  if (btn) { btn.textContent = 'stop reading'; u.onend = u.onerror = () => { btn.textContent = 'read aloud' } }
  speechSynthesis.speak(u)
  say('fine, i\'ll read it to you. like a bedtime story ☾')
}
window.speechSynthesis?.getVoices() // loads the list early
let rec = null
export function setupMic() {
  if (REMOTE) return // the phone's keyboard has its own voice typing; the PC's microphone stays the PC's
  if (window.lilithApp?.standalone) return setupDictation()
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition
  if (!SR) return
  $('#micBtn').hidden = false
  $('#micBtn').onclick = () => {
    if (rec) { rec.stop(); return }
    rec = new SR()
    rec.lang = navigator.language || 'en-US'; rec.interimResults = true; rec.continuous = true
    const base = input.value ? input.value.replace(/\s*$/, ' ') : ''
    rec.onresult = e => { input.value = base + [...e.results].map(r => r[0].transcript).join(''); autosize() }
    rec.onerror = e => { if (e.error !== 'aborted' && e.error !== 'no-speech') toast(`mic: ${e.error}`, true) }
    rec.onend = () => { rec = null; $('#micBtn').classList.remove('on'); input.focus() }
    rec.start(); $('#micBtn').classList.add('on'); say("i'm listening. mumble clearly ♱")
  }
}
export let listenCtrl = null
function setupDictation() {
  $('#micBtn').hidden = false
  $('#micBtn').title = 'talk instead of typing (Windows speech recognition; click again to stop)'
  $('#micBtn').onclick = async () => {
    if (listenCtrl) { listenCtrl.abort(); return }
    const ctrl = listenCtrl = new AbortController()
    const base = input.value ? input.value.replace(/\s*$/, ' ') : ''
    $('#micBtn').classList.add('on'); say("i'm listening. mumble clearly ♱")
    try {
      const res = await fetch('/api/listen', { method: 'POST', signal: ctrl.signal })
      const rd = res.body.getReader(), dec = new TextDecoder()
      let buf = ''
      for (;;) {
        const { value, done } = await rd.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        let k
        while ((k = buf.indexOf('\n')) >= 0) {
          const j = JSON.parse(buf.slice(0, k)); buf = buf.slice(k + 1)
          if (j.part) { input.value = base + j.part; autosize() }
          if (j.error) toast(`mic: ${j.error}`, true)
          if (j.text === '' && !input.value.trim()) toast("didn't catch anything. closer to the mic?")
        }
      }
    } catch (e) { if (e.name !== 'AbortError') toast(`mic: ${e.message}`, true) }
    finally { listenCtrl = null; $('#micBtn').classList.remove('on'); input.focus() }
  }
}
// focus mode: the sidebar goes and the study drawer closes; a study tool you open on purpose still shows up
export function toggleFocus(force) {
  const on = typeof force === 'boolean' ? force : !$('#app').classList.contains('focus')
  $('#app').classList.toggle('focus', on)
  $('#focusBtn').classList.toggle('on', on)
  localStorage.setItem('lilith.focus', on ? '1' : '')
  if (on && typeof force !== 'boolean') {
    $('#drawer').hidden = true; $('#drawerBtn').classList.remove('on')
    toast('focus mode · Ctrl . to come back')
  }
  if (typeof force !== 'boolean') input.focus()
}
$('#focusBtn').onclick = () => toggleFocus()
if (localStorage.getItem('lilith.focus')) toggleFocus(true)
$('#helpBtn').onclick = () => $('#helpDlg').showModal()
